// Read-only (new in Zimber ACP 15.2). Where did Codex's input tokens go in a time window: the ACP process (wakes, reports,
// cards, polling, guards) versus product work (reading code, editing, tests and builds)?
// Usage: node tools/acp-overhead.mjs FROM_ISO TO_ISO [--paths]
//   --paths  also lists the 70 biggest threads by input tokens.
// Every tool call is labelled by its purpose; each later model call's input is counted under the last label. Threads are split
// into the coordinator (top level) and workers (ACP tooling, test infrastructure, product), by their agent path.
// Configuration (optional): CODEX_HOME (default ~/.codex), ACP_CODE_DIRS (comma-separated extra folders counted as code reads).
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline'

const FROM = Date.parse(process.argv[2] || ''), TO = Date.parse(process.argv[3] || ''); const LIST = process.argv.includes('--paths')
if (Number.isNaN(FROM) || Number.isNaN(TO)) { console.log('usage: node acp-overhead.mjs FROM_ISO TO_ISO [--paths]'); process.exit(2) }
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const CODE_DIRS = ['src', 'tests?', 'e2e', 'scripts', 'lib', 'app', 'packages', ...(process.env.ACP_CODE_DIRS || '').split(',').filter(Boolean).map(esc)]
const CODE = new RegExp(`(?:${CODE_DIRS.join('|')})[\\\\/]|\\.tsx?\\b|\\.[cm]?js\\b|\\.py\\b`)

const db = new DatabaseSync(path.join(CODEX_HOME, 'state_5.sqlite'), { readOnly: true })
const rows = db.prepare('select id, rollout_path, agent_path, source from threads where updated_at_ms >= ? and created_at_ms <= ?').all(FROM, TO)
// Worker roles by agent path.
const ACP = /acp|wake|round|report|card|order|token|usage|watcher|efficien|supervis|lesson|handback|rule|board|dispatch|heartbeat|monitor|measure|inbox|digest|cost|budget|trim|reconcil|pickup|signal|activity|capacity_alert|phase_progress/i
const INFRA = /slot|heavy|memory|concurren|landing_build|guard|harness|isolat|runner|sandbox|proxy|ports?_|env_|setup|capacity|disk|cleanup|prune/i
// Call purposes, first match wins.
const PURPOSE = [
  ['agent-mgmt', (n) => /^(spawn_agent|send_message|wait_agent|followup_task|list_agents|send_input|close_agent|resume_agent)$/.test(n)],
  ['poll', (n, a) => (n === 'write_stdin' && /"chars":\s*""/.test(a)) || /^(wait|wait_cell|sleep|clock__sleep)$/.test(n) || /functions\.wait|tools\.wait\(|write_stdin\(\{[^}]*chars:\s*''/.test(a)],
  ['edit', (n, a) => n === 'apply_patch' || /\*\*\* (Update|Add) File/.test(a)],
  ['tests/build', (n, a) => /vitest|jest|playwright|pytest|npm(\.cmd)? (run )?test|node --test|\btsc\b|typecheck|run build|next build|next start|eslint|landing-build/.test(a)],
  ['acp-ceremony', (n, a) => /check-collaboration-inbox|round-wake|round-report|round-publish|round-efficiency|order-status|phase-progress|lane-activity|capacity-alert|weekly-usage|codex-acp[\\/]status|secondpc-status|DISPATCH-BOARD|HEAVY-PAUSES|PROGRESS\.md|workstreams[\\/]|lanes?[\\/][^ ]*\.json|OWNER-QUESTIONS|HANDBACK|LESSONS|COORDINATOR-START|WORKER-CARD|TOPIC-INDEX|SESSION-COORDINATION|AGENTS\.md|\.planning[\\/]codex/.test(a)],
  ['harness/guards', (n, a) => /sandbox|isolat|launcher|icacls|FreePhysicalMemory|Win32_OperatingSystem|Get-CimInstance|WorkingSet|gate-slot|heavy-run|Get-Process|tasklist|netstat|Get-NetTCP/i.test(a)],
  ['evidence', (n, a) => /\.deploy-temp|evidence|RESULTS|report\.md|Get-FileHash|sha256|\.planning[\\/]/.test(a)],
  ['git', (n, a) => /\bgit\b/.test(a)],
  ['read-code', (n, a) => CODE.test(a)],
]
const N = {}; const M = {}; const byPath = {}; let totAll = 0, cachedAll = 0, outAll = 0
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', ''); if (!fs.existsSync(p)) continue
  const child = /parent_thread_id/.test(String(r.source || ''))
  const ap = String(r.agent_path || '')
  const role = !child ? 'coordinator' : ACP.test(ap) ? 'acp-tooling worker' : INFRA.test(ap) ? 'test-infra worker' : 'product worker'
  let last = 'start', useRec = null, t = 0
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line.includes('"type"')) continue
    let o; try { o = JSON.parse(line) } catch { continue }
    const ts = Date.parse(o.timestamp || ''); const pl = o.payload || {}
    if (o.type === 'response_item' && (pl.type === 'custom_tool_call' || pl.type === 'function_call')) {
      const n = pl.name || '', a = String(pl.input || pl.arguments || '')
      last = (PURPOSE.find(([, f]) => f(n, a)) || ['other'])[0]; continue
    }
    // Two record formats exist; use whichever the rollout has first, never both.
    let x = null, c = 0, out = 0
    if (o.type === 'token_usage_record' && pl.usage) { if (useRec === false) continue; useRec = true; x = pl.usage.input_tokens; c = pl.usage.cached_input_tokens || 0; out = pl.usage.output_tokens || 0 }
    else if (pl.type === 'token_count' && pl.info?.last_token_usage) { if (useRec === true) continue; useRec = false; x = pl.info.last_token_usage.input_tokens; c = pl.info.last_token_usage.cached_input_tokens || 0; out = pl.info.last_token_usage.output_tokens || 0 }
    if (x == null || !(ts >= FROM && ts <= TO)) continue
    ;(M[role] ??= {})[last] = (M[role][last] || 0) + x; (N[role] ??= {})[last] = (N[role][last] || 0) + 1; totAll += x; cachedAll += c; outAll += out; t += x
  }
  if (t) { const k = role + ' ' + ap.replace('/root/', ''); byPath[k] = (byPath[k] || 0) + t }
}
const f = (v) => (v / 1e6).toFixed(1) + 'M'
console.log(`window ${process.argv[2]}..${process.argv[3]} | input ${f(totAll)} (cached ${totAll ? (cachedAll / totAll * 100).toFixed(1) : '0.0'}%) | output ${f(outAll)}`)
const cols = ['read-code', 'edit', 'tests/build', 'git', 'evidence', 'acp-ceremony', 'agent-mgmt', 'poll', 'harness/guards', 'other', 'start']
console.log('role'.padEnd(20) + 'total'.padStart(9) + cols.map((c) => c.slice(0, 9).padStart(10)).join(''))
for (const [role, m] of Object.entries(M)) { const s = Object.values(m).reduce((a, b) => a + b, 0); console.log(role.padEnd(20) + f(s).padStart(9) + cols.map((c) => f(m[c] || 0).padStart(10)).join('')) }
const colTot = cols.map((c) => Object.values(M).reduce((a, m) => a + (m[c] || 0), 0)); console.log('ALL'.padEnd(20) + f(totAll).padStart(9) + colTot.map((v) => f(v).padStart(10)).join(''))
if (LIST) for (const [k, v] of Object.entries(byPath).sort((a, b) => b[1] - a[1]).slice(0, 70)) console.log(f(v).padStart(8), k)
console.log('--- calls and average context per call (k tokens)')
for (const [role, m] of Object.entries(N)) console.log(role.padEnd(20) + cols.map((c) => (m[c] ? m[c] + '@' + Math.round(M[role][c] / m[c] / 1000) + 'k' : '-').padStart(10)).join(''))
