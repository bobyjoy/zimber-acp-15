import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const COORD = process.env.CODEX_COORDINATOR_THREAD || ''
if (!COORD) { console.log('set CODEX_COORDINATOR_THREAD to the coordinator thread id (or its first characters)'); process.exit(2) }
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const r = db.prepare("select rollout_path from threads where id like ?").get(COORD + '%')
const p = String(r.rollout_path).replace('\\\\?\\', ''); const FROM = Date.now() - 90 * 60e3
const calls = {}; const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
for await (const line of rl) { if (!line.includes('"timestamp":"')) continue; let o; try { o = JSON.parse(line) } catch { continue }
  const ts = Date.parse(o.timestamp); if (ts < FROM) continue; const pl = o.payload || {}
  if (pl.type === 'function_call' || pl.type === 'custom_tool_call') calls[pl.call_id] = String(pl.arguments || pl.input || '')
  if ((pl.type === 'function_call_output' || pl.type === 'custom_tool_call_output')) { const a = calls[pl.call_id] || ''; const out = typeof pl.output === 'string' ? pl.output : JSON.stringify(pl.output)
    if (/--round/.test(a) || /missing heartbeat/.test(out)) console.log(new Date(ts + ((process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3)).toISOString().slice(11, 16), 'len', out.length, /--round/.test(a) ? 'ROUNDCALL' : '', /missing heartbeat/.test(out) ? 'MISSING-HB' : '', /WAKE NOT ARMED/.test(out) ? 'NOTARMED' : '', a.slice(0, 90).replace(/\s+/g, ' ')) } }
