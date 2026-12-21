// Read-only: one Claude session's turns since FROM, grouped by what started them (owner message, checker wake, agent or task
// notice, limit wake), with steps, context sent per step and list cost. node myturns.mjs <session.jsonl> <fromISO>. No contents printed.
import fs from 'node:fs'
import readline from 'node:readline'
const [file, fromIso] = process.argv.slice(2)
const FROM = Date.parse(fromIso), TZ = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3
const hm = t => new Date(t + TZ).toISOString().slice(11, 16)
const turns = []
let cur = null
const seen = new Set()
for await (const line of readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })) {
  let o
  try { o = JSON.parse(line) } catch { continue }
  const ts = Date.parse(o.timestamp || '')
  if (!(ts >= FROM)) continue
  if (o.type === 'user' && !o.isMeta) {
    const c = o.message?.content
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join(' ') : ''
    const isTool = Array.isArray(c) && c.some(b => b.type === 'tool_result')
    if (isTool || !text) continue
    let kind = 'owner message'
    if (text.includes('task-notification') || text.includes('SYSTEM NOTIFICATION')) kind = /tick-watch|checker|digest/i.test(text) ? 'checker wake' : 'agent/task notice'
    else if (text.includes('usage limit')) kind = 'limit wake'
    cur = { at: ts, kind, steps: 0, ctx: 0, usd: 0, first: 0 }
    turns.push(cur)
    continue
  }
  const m = o.message
  if (o.type !== 'assistant' || !m?.usage || !m.id || seen.has(m.id) || !cur) continue
  seen.add(m.id)
  const u = m.usage
  const ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
  cur.steps++
  cur.ctx += ctx
  if (!cur.first) cur.first = ctx
  cur.usd += ((u.input_tokens || 0) * 4 + (u.cache_read_input_tokens || 0) * 0.2 + (u.cache_creation_input_tokens || 0) * 6.4 + (u.output_tokens || 0) * 20) / 1e6
}
const G = {}
for (const t of turns) {
  const g = G[t.kind] ??= { n: 0, steps: 0, ctx: 0, usd: 0 }
  g.n++; g.steps += t.steps; g.ctx += t.ctx; g.usd += t.usd
  console.log(hm(t.at), t.kind.padEnd(18), String(t.steps).padStart(3), 'steps', (t.ctx / 1e6).toFixed(1).padStart(5) + 'M', 'start ' + Math.round(t.first / 1000) + 'k', 'cost ' + t.usd.toFixed(1))
}
const all = Object.values(G).reduce((a, g) => ({ steps: a.steps + g.steps, ctx: a.ctx + g.ctx, usd: a.usd + g.usd }), { steps: 0, ctx: 0, usd: 0 })
for (const [k, g] of Object.entries(G)) console.log(`SUM ${k}: ${g.n} turns, ${g.steps} steps, ${(g.ctx / 1e6).toFixed(1)}M context sent, cost ${g.usd.toFixed(0)} (${Math.round(g.usd / (all.usd || 1) * 100)}%)`)
console.log(`TOTAL ${all.steps} steps, ${(all.ctx / 1e6).toFixed(1)}M sent, avg ${Math.round(all.ctx / Math.max(1, all.steps) / 1000)}k per step, cost ${all.usd.toFixed(0)}`)
