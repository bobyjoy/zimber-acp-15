// Read-only: per-call detail for one Codex thread since FROM. node dig.mjs <thread-id-prefix> <fromISO>
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'
const [pref, fromIso] = process.argv.slice(2); const FROM = Date.parse(fromIso)
const db = new DatabaseSync(path.join(os.homedir(), '.codex', 'state_5.sqlite'), { readOnly: true })
const r = db.prepare("select id, rollout_path, title from threads where id like ?").get(pref + '%')
const p = String(r.rollout_path).replace('\\\\?\\', '')
console.log('thread', r.id, '|', r.title)
const calls = []; const byId = {}; let last = null; let turns = 0; const userMsgs = []
const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
for await (const line of rl) {
  let o; try { o = JSON.parse(line) } catch { continue }
  const ts = Date.parse(o.timestamp || ''); if (!(ts >= FROM)) continue
  const pl = o.payload || {}
  if (o.type === 'response_item' && (pl.type === 'custom_tool_call' || pl.type === 'function_call')) {
    let a = String(pl.input || pl.arguments || ''); try { const j = JSON.parse(a); a = j.command ? [].concat(j.command).join(' ') : (j.cmd || j.message || a) } catch {}
    const c = { ts, name: pl.name, a: String(a).replace(/\s+/g, ' '), out: 0, tok: 0 }; calls.push(c); byId[pl.call_id] = c; last = c
  }
  if (o.type === 'response_item' && /_call_output$/.test(pl.type || '') && byId[pl.call_id]) byId[pl.call_id].out = JSON.stringify(pl.output || '').length
  if (pl.type === 'token_count' && pl.info && pl.info.last_token_usage && last) { last.tok += pl.info.last_token_usage.input_tokens || 0; last.ctx = pl.info.last_token_usage.input_tokens }
  if (o.type === 'event_msg' && pl.type === 'user_message') { turns++; userMsgs.push(new Date(ts).toISOString().slice(11,16) + ' ' + String(pl.message || '').replace(/\s+/g,' ').slice(0, 150)) }
  if (o.type === 'event_msg' && pl.type === 'context_compacted') userMsgs.push(new Date(ts).toISOString().slice(11,16) + ' [COMPACTION]')
}
const tot = calls.reduce((s, c) => s + c.tok, 0)
console.log('calls', calls.length, '| input', (tot/1e6).toFixed(1) + 'M | output bytes', calls.reduce((s,c)=>s+c.out,0), '| user/wake messages', turns)
console.log('-- turn starts (UTC) --'); for (const m of userMsgs) console.log('  ' + m)
// group by a normalized command key
const key = (a) => a.replace(/^.*?powershell(\.exe)?\s+(-\w+\s+)*/i, '').replace(/["']/g, '').slice(0, 90)
const g = {}; for (const c of calls) { const k = c.name + ': ' + key(c.a); (g[k] ??= { n: 0, tok: 0, out: 0 }); g[k].n++; g[k].tok += c.tok; g[k].out += c.out }
console.log('-- top command groups by input tokens --')
for (const [k, v] of Object.entries(g).sort((a, b) => b[1].tok - a[1].tok).slice(0, 25)) console.log(String(v.n).padStart(3), (v.tok/1e6).toFixed(1).padStart(5)+'M', String(Math.round(v.out/1024)).padStart(4)+'KB', k)
console.log('-- biggest outputs --'); for (const c of [...calls].sort((a,b)=>b.out-a.out).slice(0,8)) console.log(String(Math.round(c.out/1024)).padStart(4)+'KB', new Date(c.ts).toISOString().slice(11,16), c.a.slice(0,150))
console.log('-- every call (time, ctx k, out KB, cmd) --'); for (const c of calls) console.log(new Date(c.ts).toISOString().slice(11,19), String(Math.round((c.ctx||0)/1000)).padStart(4)+'k', String(Math.round(c.out/1024)).padStart(3)+'KB', c.name, c.a.slice(0, 170))
