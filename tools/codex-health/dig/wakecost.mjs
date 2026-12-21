// Read-only: every "ACP wake" round in the coordinator chat since FROM: start, steps, input, chat size; summary by size class.
import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const COORD = process.env.CODEX_COORDINATOR_THREAD || ''
if (!COORD) { console.log('set CODEX_COORDINATOR_THREAD to the coordinator thread id (or its first characters)'); process.exit(2) }
const FROM = Date.parse(process.argv[2] || new Date(Date.now() - 6 * 3600e3).toISOString()), TZ = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const p = String(db.prepare("select rollout_path from threads where id like ?").get(COORD + '%').rollout_path).replace('\\\\?\\', '')
const R = []; let cur = null
for await (const line of readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })) {
  if (!line.includes('"timestamp":"')) continue; let o; try { o = JSON.parse(line) } catch { continue }
  const ts = Date.parse(o.timestamp); if (ts < FROM) continue; const pl = o.payload || {}
  if (o.type === 'response_item' && pl.type === 'message' && pl.role === 'user') { const t = JSON.stringify(pl.content); cur = { at: ts, wake: /ACP wake/.test(t), steps: 0, tok: 0, ctx: 0 }; R.push(cur) }
  if (pl.type === 'token_count' && pl.info?.last_token_usage && cur) { const x = pl.info.last_token_usage.input_tokens || 0; if (x) { cur.steps++; cur.tok += x; cur.ctx = cur.ctx || x } }
}
const hm = t => new Date(t + TZ).toISOString().slice(11, 16), M = x => (x / 1e6).toFixed(1)
const W = R.filter(r => r.wake), O = R.filter(r => !r.wake)
for (const r of R) console.log(r.wake ? "WAKE " : "OWNER", hm(r.at), String(r.steps).padStart(3), 'steps', M(r.tok).padStart(5) + 'M', 'chat', Math.round(r.ctx / 1000) + 'k')
const cls = (n, f) => { const a = W.filter(f); return `${n}: ${a.length} rounds, ${M(a.reduce((s, r) => s + r.tok, 0))}M` }
const hrs = (Date.now() - FROM) / 3600e3
console.log(`SUMMARY ${W.length} wake rounds in ${hrs.toFixed(1)} h (${(W.length / hrs).toFixed(1)}/h) | ${cls('quiet <=3 steps', r => r.steps <= 3)} | ${cls('middle 4-8', r => r.steps > 3 && r.steps <= 8)} | ${cls('full >8', r => r.steps > 8)} | owner/note turns ${O.length}, ${M(O.reduce((s, r) => s + r.tok, 0))}M`)
