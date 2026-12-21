import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const COORD = process.env.CODEX_COORDINATOR_THREAD || ''
if (!COORD) { console.log('set CODEX_COORDINATOR_THREAD to the coordinator thread id (or its first characters)'); process.exit(2) }
const FROM = Date.parse(process.argv[2])
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const p = String(db.prepare("select rollout_path from threads where id like ?").get(COORD + '%').rollout_path).replace('\\\\?\\', '')
let inRound = null
const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
for await (const line of rl) {
  if (!line.includes('"timestamp":"')) continue
  let o; try { o = JSON.parse(line) } catch { continue }
  const ts = Date.parse(o.timestamp); if (ts < FROM) continue
  const pl = o.payload || {}
  if (o.type === 'response_item' && pl.type === 'message' && pl.role === 'user' && /ACP wake/.test(JSON.stringify(pl.content))) { inRound = new Date(ts + ((process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3)).toISOString().slice(11, 16); continue }
  if (inRound && o.type === 'response_item' && /_call_output$/.test(pl.type || '')) {
    const t = (typeof pl.output === 'string' ? pl.output : JSON.stringify(pl.output)).replace(/\\n/g, '\n')
    console.log('=== round', inRound, 'first output (' + t.length + ' chars):'); console.log(t.split('\n').filter(l => l.trim()).slice(0, 14).map(l => '  ' + l.slice(0, 200)).join('\n')); inRound = null
  }
}
