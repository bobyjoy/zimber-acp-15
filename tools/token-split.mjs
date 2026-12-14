// tools/token-split.mjs — where did the Codex tokens go? (Zimber ACP 15)
//
// Read-only. Classifies every Codex tool call since --from by what it was for, and charges the input tokens of the
// model call that followed it to that purpose. Prints the split overall and per agent (coordinator and workers).
//
//   node tools/token-split.mjs --from 2026-12-14T12:25:00Z [--to 2026-12-14T18:00:00Z] [--db <path to state_5.sqlite>]
//
// Needs Node 22.5+ (node:sqlite). Default database: ~/.codex/state_5.sqlite. Nothing is written anywhere.
// Edit CATS to match your project's commands: the first matching category wins, everything unmatched is "other".
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : dflt }
const FROM = Date.parse(arg('from', new Date(Date.now() - 6 * 3600e3).toISOString()))
const TO = Date.parse(arg('to', new Date().toISOString()))
const DB = arg('db', path.join(os.homedir(), '.codex', 'state_5.sqlite'))
if (!(FROM < TO)) { console.error('usage: --from <ISO time> [--to <ISO time>] [--db <path>]'); process.exit(2) }

const CATS = [
  ['agent-mgmt', (n) => /^(spawn_agent|send_message|wait_agent|followup_task|list_agents|send_input|close_agent)$/.test(n)],
  ['edit', (n, a) => n === 'apply_patch' || /\*\*\* (Update|Add) File/.test(a)],
  ['run-tests', (n, a) => /vitest|jest|playwright|pytest|npm(\.cmd)? (run )?test|node --test|\btsc\b|typecheck|npm(\.cmd)? run build|next build|eslint/.test(a)],
  ['harness/guards', (n, a) => /sandbox|isolat|launcher|icacls|FreePhysicalMemory|Win32_OperatingSystem|Get-CimInstance|WorkingSet|lock|seal|manifest/i.test(a)],
  ['status/evidence', (n, a) => /\.planning[\\/]|STATUS|status\.m?js|report|Get-FileHash|sha256/.test(a)],
  ['git', (n, a) => /\bgit\b/.test(a)],
  ['read-code', (n, a) => /src[\\/]|tests?[\\/]|e2e[\\/]|scripts[\\/]|node_modules/.test(a)],
]

const db = new DatabaseSync(DB, { readOnly: true })
const rows = db.prepare('select id, rollout_path, agent_nickname, source from threads where updated_at_ms >= ?').all(FROM)
const tot = {}; const per = []
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', '')
  if (!fs.existsSync(p)) continue
  const isChild = /parent_thread_id/.test(String(r.source || ''))
  const t = { nick: r.agent_nickname || (isChild ? 'worker-' : 'top-') + r.id.slice(0, 8), cats: {}, calls: 0, tok: 0 }
  let last = null; const starts = {}
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    let o; try { o = JSON.parse(line) } catch { continue }
    const ts = Date.parse(o.timestamp || ''); if (!(ts >= FROM && ts <= TO)) continue
    const pl = o.payload || {}
    if (o.type === 'response_item' && (pl.type === 'custom_tool_call' || pl.type === 'function_call')) {
      const n = pl.name || '', a = String(pl.input || pl.arguments || '')
      const c = (CATS.find(([, f]) => f(n, a)) || ['other'])[0]
      ;(t.cats[c] ??= { n: 0, tok: 0, ms: 0 }).n++; last = c; starts[pl.call_id] = [ts, c]
    }
    if (o.type === 'response_item' && /_call_output$/.test(pl.type || '') && starts[pl.call_id]) {
      const [s, c] = starts[pl.call_id]; t.cats[c].ms += ts - s; delete starts[pl.call_id]
    }
    if (pl.type === 'token_count' && pl.info && pl.info.last_token_usage) {
      const x = pl.info.last_token_usage.input_tokens || 0; t.calls++; t.tok += x; if (last) t.cats[last].tok += x
    }
  }
  if (t.calls) per.push(t)
  for (const [c, v] of Object.entries(t.cats)) { tot[c] ??= { n: 0, tok: 0, ms: 0 }; tot[c].n += v.n; tot[c].tok += v.tok; tot[c].ms += v.ms }
}
const all = Object.values(tot).reduce((s, v) => s + v.tok, 0) || 1
console.log(`${new Date(FROM).toLocaleString()} to ${new Date(TO).toLocaleString()} | input tokens by the purpose of the step before them`)
for (const [c, v] of Object.entries(tot).sort((a, b) => b[1].tok - a[1].tok)) {
  console.log(' ', c.padEnd(16), String(v.n).padStart(5), 'calls', (v.tok / 1e6).toFixed(1).padStart(6) + 'M', (v.tok / all * 100).toFixed(0).padStart(3) + '%', '| tool time', Math.round(v.ms / 60000), 'min')
}
per.sort((a, b) => b.tok - a.tok)
for (const t of per.slice(0, 20)) {
  const top = Object.entries(t.cats).sort((a, b) => b[1].tok - a[1].tok).slice(0, 3).map(([c, v]) => c + ' ' + Math.round(v.tok / t.tok * 100) + '%').join(', ')
  console.log(t.nick.padEnd(16), (t.tok / 1e6).toFixed(1).padStart(6) + 'M', String(t.calls).padStart(4), 'calls |', top)
}
