// Prints one line when the coordinator on the other side (Codex) has stopped working. Read-only, no model call.
// Why: the other coordinator once stood idle for a night while the monitor only reported it. The self tick runs this script,
// so the line wakes the monitor, which wakes the coordinator (peer-monitor.md, "A stalled coordinator").
// Settings: ACP_MAIN_REPO (default: the current folder), the thread id line "stall-guard thread: ID" in .planning/ACP-SETUP.md,
// ACP_MONITOR_PREFIX (folders under ~/.codex that hold the monitor's traces, default claude-side-check-).
// Usage: node tools/codex-health/self-tick/stall-guard.mjs [--root DIR] [--thread ID] [--sessions DIR] [--minutes 45]
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { freemem, homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

const filled = (text, name) => {
  const m = String(text || '').match(new RegExp(`^\\W*${name}:[ \\t]*(.*)$`, 'mi'))
  return m && m[1].trim() && !m[1].trim().startsWith('(') ? m[1].trim() : ''
}

/** Codex coordinates when its handover is filled in, already effective, and newer than a filled-in handback. */
export function codexCoordinates({ over, overAt, back, backAt, now }) {
  const ready = (t) => {
    const at = Date.parse(filled(t, 'Effective'))
    return !!filled(t, "Owner's word") && !Number.isNaN(at) && at <= now
  }
  if (!overAt || !ready(over)) return false
  return !(backAt > overAt && ready(back))
}

/** The line to print, or '' when nothing is wrong. A new band every 30 minutes makes the line new again for the waker. */
export function stallLine({ coordinates, lastWrite, now, minutes = 45 }) {
  if (!coordinates) return ''
  if (!lastWrite) return 'CODEX STALLED: he coordinates but his chat file was not found -> check it now [idle band 0]'
  const idle = (now - lastWrite) / 60e3
  if (idle < minutes) return ''
  return `CODEX STALLED: he coordinates but wrote nothing for ${(idle / 60).toFixed(1)} h -> wake him now, then find the cause [idle band ${Math.floor(idle / 30)}]`
}

/** While Codex is only the monitor: his half-hour timer leaves a trace each time, a finding or not. No trace = nobody checks. */
export function monitorLine({ coordinates, lastTrace, now, minutes = 75 }) {
  if (coordinates) return ''
  const idle = lastTrace ? (now - lastTrace) / 60e3 : Infinity
  if (idle < minutes) return ''
  const since = lastTrace ? `for ${(idle / 60).toFixed(1)} h` : 'at all'
  return `MONITOR SILENT: no trace of Codex's 30-minute check ${since} -> wake his chat once, then look for the first trace [band ${lastTrace ? Math.floor(idle / 240) : 0}]`
}

/** Jobs wait while nothing measured runs: one ticket holds the queue while memory is free. */
export function gateLine({ tickets, running, now, minutes = 10 }) {
  if (running || !tickets.length) return ''
  const oldest = tickets.reduce((a, b) => (b.at < a.at ? b : a))
  const idle = (now - oldest.at) / 60e3
  if (idle < minutes) return ''
  return `GATE STUCK: ${tickets.length} job(s) wait and none runs, the oldest ${oldest.label} -> read why the first one waits, withdraw or rerun it [band ${Math.floor(idle / 15)}]`
}

/** The gate's ledger: one `active` job and the `peers` beside it. */
export const runningJobs = (ledger) => (ledger.active ? 1 : 0) + (ledger.peers?.length || 0)

/** Free memory and few helpers: ready work is not started. The coordinator is woken instead of the owner finding it. */
export function capacityLine({ coordinates, helpers, freeGB, now, least = 3, room = 8 }) {
  if (coordinates || helpers >= least || freeGB < room) return ''
  return `CAPACITY FREE: ${helpers} helper(s) at work, ${freeGB.toFixed(0)} GB free -> start the next ready plan, merge or planning, or note why none is ready [band ${Math.floor(now / 1800e3) % 48}]`
}

/** The queue's tickets: a file named TIME-PID whose first word is the label and whose start= is the time it began to wait. */
export function readTickets(dir) {
  try {
    return readdirSync(dir).map((n) => { try { return readFileSync(join(dir, n), 'utf8') } catch { return '' } })
      .map((t) => ({ label: t.split(' ')[0], at: Date.parse((t.match(/start=(\S+)/) || [])[1]) })).filter((t) => t.label && t.at)
  } catch { return [] }
}

/** Helpers of any session of this project that wrote to their transcript in the last minutes. */
export function helpersAtWork(dir, now, minutes = 15) {
  let n = 0
  try {
    for (const s of readdirSync(dir)) try {
      for (const f of readdirSync(join(dir, s, 'subagents'))) if (f.endsWith('.jsonl') && now - statSync(join(dir, s, 'subagents', f)).mtimeMs < minutes * 60e3) n++
    } catch { /* a session without helpers */ }
  } catch { /* absent */ }
  return n
}

/** Every folder a version of the half-hour check has used: PREFIX plus a suffix. */
export function monitorDirs(base, prefix = process.env.ACP_MONITOR_PREFIX || 'claude-side-check-') {
  try { return readdirSync(base).filter((n) => n.startsWith(prefix)).map((n) => join(base, n)) } catch { return [] }
}

/** The newest write among the timer's own files and the monitor's notes. */
export function lastTraceOf(dirs, pattern) {
  let best = 0
  for (const dir of dirs) try {
    for (const name of readdirSync(dir)) if (pattern.test(name)) best = Math.max(best, statSync(join(dir, name)).mtimeMs)
  } catch { /* absent */ }
  return best
}

export function lastWriteOf(dir, thread) {
  let best = 0
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return 0 }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) best = Math.max(best, lastWriteOf(p, thread))
    else if (e.name.includes(thread)) best = Math.max(best, statSync(p).mtimeMs)
  }
  return best
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d }
  const root = arg('root', process.env.ACP_MAIN_REPO || process.cwd())
  const git = (...a) => { try { return execFileSync('git', ['--no-optional-locks', '-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return '' } }
  const doc = (f) => ({ text: git('show', 'dev:.planning/' + f), at: Number(git('log', '-1', '--format=%ct', 'dev', '--', '.planning/' + f)) || 0 })
  const over = doc('HANDOVER-TO-CODEX.md'), back = doc('HANDBACK-TO-CLAUDE.md')
  const now = Date.now()
  let thread = arg('thread', '')
  if (!thread) try { thread = (readFileSync(join(root, '.planning/ACP-SETUP.md'), 'utf8').match(/stall-guard thread: ([0-9a-f-]{8,})/) || [])[1] || '' } catch {}
  const coordinates = codexCoordinates({ over: over.text, overAt: over.at, back: back.text, backAt: back.at, now })
  const lastWrite = coordinates && thread ? lastWriteOf(arg('sessions', join(homedir(), '.codex/sessions')), thread) : 0
  const line = stallLine({ coordinates, lastWrite, now, minutes: Number(arg('minutes', 45)) })
  console.log('-- coordinator: ' + (coordinates ? 'Codex' : 'Claude') + (line ? '' : ', no stall'))
  if (line) console.log('   ' + line)
  const silent = monitorLine({ coordinates, now, lastTrace: lastTraceOf([...monitorDirs(arg('monitors', join(homedir(), '.codex'))), join(root, 'Codex out')], /^(timer\.log|snapshot-\d+\.json)$|MONITOR/) })
  if (silent) console.log('   ' + silent)
  let running = 1
  try { running = runningJobs(JSON.parse(readFileSync(join(root, '.planning/workstreams/dev/HEAVY-PAUSES.json'), 'utf8'))) } catch { /* unreadable: no alarm */ }
  const stuck = gateLine({ tickets: readTickets(arg('queue', join(homedir(), '.claude/gate-slots/queue'))), running, now })
  if (stuck) console.log('   ' + stuck)
  const project = join(homedir(), '.claude/projects', root.replace(/[^A-Za-z0-9]/g, '-'))
  const room = capacityLine({ coordinates, helpers: helpersAtWork(arg('helpers', project), now), freeGB: freemem() / 2 ** 30, now })
  if (room) console.log('   ' + room)
}
