import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const COORD = process.env.CODEX_COORDINATOR_THREAD || ''
if (!COORD) { console.log('set CODEX_COORDINATOR_THREAD to the coordinator thread id (or its first characters)'); process.exit(2) }
const FROM = Date.parse(process.argv[2]), TO = Date.parse(process.argv[3])
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const p = String(db.prepare("select rollout_path from threads where id like ?").get(COORD + '%').rollout_path).replace('\\\\?\\', '')
const turns = []; let cur = null
const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
for await (const line of rl) {
  let o; try { o = JSON.parse(line) } catch { continue }
  const ts = Date.parse(o.timestamp); if (!(ts >= FROM && ts <= TO)) continue
  const pl = o.payload || {}
  if (o.type === 'response_item' && pl.type === 'message' && pl.role === 'user') { const t = JSON.stringify(pl.content).replace(/\\n|\s+/g, ' ').slice(0, 1200); cur = { at: new Date(ts + ((process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3)).toISOString().slice(11, 16), t, steps: 0, tok: 0 }; turns.push(cur) }
  if (pl.type === 'token_count' && pl.info?.last_token_usage && cur) { cur.steps++; cur.tok += pl.info.last_token_usage.input_tokens || 0 }
}
for (const t of turns) console.log(t.at, 'local |', String(t.steps).padStart(3), 'steps', (t.tok / 1e6).toFixed(1).padStart(5) + 'M |', t.t)
