// Two lines for the self tick, read-only.
// HIGH LOAD: the processor is full and many jobs wait. A waiter that asks every few seconds costs processor time, so a long queue can
//   use up the machine that should run its jobs; a watch of memory and disk alone names the wrong limit.
// LOW LOAD: only while the setup file holds an Unlimited line whose time has not passed: fewer helpers work than it asks for.
//   - Unlimited: until 2030-01-01T18:00:00Z, least busy helpers 6 (the owner's words)
// Settings: ACP_MAIN_REPO (default: the current folder), GATE_SLOTS_DIR (default ~/.claude/gate-slots), ACP_CLAUDE_PROJECTS
// (default ~/.claude/projects), ACP_HIGH_LOAD_CPU (95 percent), ACP_HIGH_LOAD_WAITING (25 jobs).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { cpus, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const list = (d) => { try { return readdirSync(d) } catch { return [] } }
const read = (f) => { try { return readFileSync(f, 'utf8') } catch { return '' } }
const running = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

/** Waiting tickets whose program still runs, and those whose program has ended. A gate-held ticket is a running job. */
export function countTickets(texts, alive = running) {
  const n = { live: 0, ended: 0 }
  for (const t of texts) {
    if (!t || t.startsWith('gate-held')) continue
    const pid = Number(/\bwinpid=(\d+)/.exec(t)?.[1] ?? /\bpid=(\d+)/.exec(t)?.[1])
    if (pid) n[alive(pid) ? 'live' : 'ended']++
  }
  return n
}
export function highLoadLine({ busy, live, ended, cpu = 95, waiting = 25 }) {
  return busy >= cpu && live + ended > waiting
    ? `HIGH LOAD: the processor is full and more than ${waiting} jobs wait; end wide runs and tickets of ended runs before starting more (now ${busy}%, ${live} waiting, ${ended} ended)`
    : `processor ${busy}%, waiting jobs ${live}, tickets of ended runs ${ended}`
}
/** '' when the mode is off. A line that cannot be read is said, never taken as off. */
export function lowLoadLine({ setup, helpers, now = Date.now() }) {
  const line = /^- Unlimited:.*$/m.exec(setup)?.[0]
  if (!line) return ''
  const m = /^- Unlimited: until (\S+?),? least busy helpers (\d+)/.exec(line), until = m ? Date.parse(m[1]) : NaN
  if (!m || Number.isNaN(until)) return 'Error: the Unlimited line of the setup file needs "until <ISO time>, least busy helpers <N>"'
  if (now > until) return 'unlimited mode has ended: the phase cap is back; delete its line'
  return helpers < Number(m[2]) ? `LOW LOAD: fewer than ${m[2]} helpers busy; start the next ready jobs (now ${helpers})` : `helpers busy ${helpers}, minimum ${m[2]}`
}
/** Helpers of this repository's sessions that wrote in the last 6 minutes. */
export function busyHelpers(projects, repo, now = Date.now()) {
  const slug = resolve(repo).replace(/[^A-Za-z0-9]/g, '-').toLowerCase()
  let n = 0
  for (const p of list(projects)) if (p.toLowerCase() === slug) for (const s of list(join(projects, p))) {
    const d = join(projects, p, s, 'subagents')
    for (const f of list(d)) if (f.endsWith('.jsonl')) { try { if (now - statSync(join(d, f)).mtimeMs < 360000) n++ } catch { /* gone meanwhile */ } }
  }
  return n
}
const sum = () => cpus().reduce(([idle, all], c) => [idle + c.times.idle, all + Object.values(c.times).reduce((x, y) => x + y, 0)], [0, 0])

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.env.ACP_MAIN_REPO || process.cwd(), queue = join(process.env.GATE_SLOTS_DIR || join(homedir(), '.claude', 'gate-slots'), 'queue')
  const low = lowLoadLine({ setup: read(join(repo, '.planning', 'ACP-SETUP.md')), helpers: busyHelpers(process.env.ACP_CLAUDE_PROJECTS || join(homedir(), '.claude', 'projects'), repo) })
  if (low) console.log(low)
  const a = sum()
  await new Promise((done) => setTimeout(done, 5000))
  const b = sum(), busy = Math.round(100 - (100 * (b[0] - a[0])) / (b[1] - a[1]))
  console.log(highLoadLine({ busy, ...countTickets(list(queue).map((f) => read(join(queue, f)))),
    cpu: Number(process.env.ACP_HIGH_LOAD_CPU) || 95, waiting: Number(process.env.ACP_HIGH_LOAD_WAITING) || 25 }))
}
