import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const r = db.prepare("select rollout_path from threads where id like ?").get(process.argv[2] + '%')
const p = String(r.rollout_path).replace('\\\\?\\', '')
const FROM = Date.parse(process.argv[3])
let peak = 0, waiting = false, rows = [], cur = null
const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
for await (const line of rl) {
  let o; try { o = JSON.parse(line) } catch { continue }
  const pl = o.payload || {}; const ts = Date.parse(o.timestamp)
  if (pl.type === 'token_count' && pl.info?.last_token_usage) {
    const x = pl.info.last_token_usage.input_tokens || 0
    if (x === 0) { waiting = true; continue }
    if (waiting || (peak && x < peak - 50000)) { if (ts >= FROM) { cur = { t: new Date(ts).toISOString().slice(5, 16), before: Math.round(peak / 1000), after: Math.round(x / 1000), steps150: null, n: 0 }; rows.push(cur) } waiting = false }
    peak = x; if (cur) { cur.n++; if (cur.steps150 === null && x >= 150000) cur.steps150 = cur.n }
  }
}
for (const c of rows) console.log(c.t, 'UTC |', c.before + 'k -> ' + c.after + 'k | back above 150k after', c.steps150, 'steps')
console.log('now', Math.round(peak / 1000) + 'k')
