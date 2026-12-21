// Read-only: Claude usage per local day since FROM across all ~/.claude/projects/**/*.jsonl (dedupe by message.id). No contents printed.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import readline from 'node:readline'
const FROM = Date.parse(process.argv[2]), TZ = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3
const root = path.join(os.homedir(), '.claude', 'projects'); const files = []
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.jsonl') && fs.statSync(p).mtimeMs >= FROM) files.push(p) } }
walk(root)
const seen = new Map(); const D = {}
for (const f of files) {
  const proj = path.relative(root, f).split(path.sep)[0]; const sub = /subagents|agent-/.test(f)
  const rl = readline.createInterface({ input: fs.createReadStream(f, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.includes('"usage"')) continue
    let o; try { o = JSON.parse(line) } catch { continue }
    const ts = Date.parse(o.timestamp || ''); if (!(ts >= FROM)) continue
    const m = o.message; if (!m?.usage || !m.id) continue
    const key = m.id + '|' + f
    const u = m.usage, prev = seen.get(key)
    if (prev) { prev.out = Math.max(prev.out, u.output_tokens || 0); continue }
    const rec = { day: new Date(ts + TZ).toISOString().slice(5, 10), proj, sub, inp: u.input_tokens || 0, cr: u.cache_read_input_tokens || 0, cw: u.cache_creation_input_tokens || 0, out: u.output_tokens || 0, model: m.model || '' }
    seen.set(key, rec)
  }
}
for (const r of seen.values()) {
  const d = D[r.day] ??= { turns: 0, cr: 0, cw: 0, inp: 0, out: 0, main: 0, subs: 0, usd: 0, projs: {} }
  const opus = /opus/.test(r.model), pin = opus ? 4 : 3, pout = opus ? 20 : 15
  const usd = (r.inp * pin + r.cr * pin * 0.05 + r.cw * pin * 1.6 + r.out * pout) / 1e6
  d.turns++; d.cr += r.cr; d.cw += r.cw; d.inp += r.inp; d.out += r.out; d.usd += usd; r.sub ? d.subs += r.cr + r.cw + r.inp : d.main += r.cr + r.cw + r.inp
  d.projs[r.proj] = (d.projs[r.proj] || 0) + usd
}
console.log('files', files.length)
console.log('day   | turns | cache-read  cache-write  fresh-in  output | main-ctx subagent-ctx | list cost (approx, in price units) | top projects by cost')
for (const k of Object.keys(D).sort()) { const d = D[k]; const tp = Object.entries(d.projs).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, v]) => p.replace(/^c--|^C--/, '').slice(0, 26) + ' ' + v.toFixed(0)).join(', ')
  console.log(k, '|', String(d.turns).padStart(5), '|', (d.cr / 1e6).toFixed(0).padStart(6) + 'M', (d.cw / 1e6).toFixed(1).padStart(7) + 'M', (d.inp / 1e6).toFixed(2).padStart(6) + 'M', (d.out / 1e6).toFixed(2).padStart(6) + 'M', '|', (d.main / 1e6).toFixed(0).padStart(5) + 'M', (d.subs / 1e6).toFixed(0).padStart(5) + 'M', '|', d.usd.toFixed(0).padStart(6), '|', tp) }
