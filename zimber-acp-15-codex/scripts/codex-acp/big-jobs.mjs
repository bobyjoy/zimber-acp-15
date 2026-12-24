// Which kind of big job held the one queue, and who waited behind it (acp.52). Read-only.
// Usage: node scripts/codex-acp/big-jobs.mjs [FROM-ISO [TO-ISO]]   the last 24 hours without times: one table per kind, one per track
//        node scripts/codex-acp/big-jobs.mjs --tick                 for the self tick: at most one line in 6 hours, nothing when all is well
// Why: looks at the app held the place alone for 30 to 40 minutes for days, at 0.9 of 32 GB, and no report said which kind of job the
// others waited for: the owner had to ask. The tick now asks the three questions itself.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inRange } from './owner-report.mjs'

const HOUR = 3600000
/** hours: the tick looks at so much time, and speaks at most once in it. waited: hours others waited behind one kind. lost: share of the jobs without a result, from leastJobs on. */
export const RULE = { hours: 6, waited: 2, lost: 0.25, leastJobs: 8 }

/** The kind of a job by its label, first match. A project's own kinds stand before these: "jobKinds" in .planning/acp-limits.json,
 * [["name", "pattern"], ...], for example [["video tests", "video"]]. */
export const KINDS = [
  ['app build', /walk-build|-split-/], ['other build', /build/], ['live run', /live/], ['look at the app', /walk|look/], ['type check', /types|tsc/],
  ['landing tests', /land|sweep/],
]
export const kindOf = (label, own = []) => [...own.map(([name, rule]) => [name, new RegExp(rule, 'i')]), ...KINDS].find(([, rule]) => rule.test(label))?.[0] ?? 'other tests'
/** The track of a label by its phase number (OWNER-REPORT.json, tracks). */
export function trackOf(label, tracks = []) {
  const phase = /^(\d{3,4})/.exec(label)?.[1]
  return tracks.find((t) => t.phases?.some((range) => inRange(phase ?? '', range)))?.name ?? 'other'
}

/** The big queue's jobs that ended between from and to, each once: a job leaves up to three records (its own, the gate's and its starter's), seconds apart. */
export function readJobs(dir, from, to) {
  const jobs = []
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    if (!f.endsWith('.json') || f.endsWith('.running.json')) continue
    let j
    try { if (statSync(join(dir, f)).mtimeMs < from) continue; j = JSON.parse(readFileSync(join(dir, f), 'utf8')) } catch { continue }
    const queued = Date.parse(j.queuedAt || j.startedAt), start = Date.parse(j.admittedAt) || 0, end = Date.parse(j.endedAt)
    if (!j.label || !queued || !end || end < from || end > to) continue
    const twin = jobs.find((x) => x.label === j.label && Math.abs((x.start || x.queued) - (start || queued)) < 20000)
    if (twin) { twin.queued = Math.min(twin.queued, queued); continue }
    jobs.push({ label: j.label, queued, start, end, code: j.code })
  }
  return jobs
}
/** Refused (75), stopped by the memory guard (125), withdrawn (143) or never let in: the time gave no answer. */
export const noResult = (job) => !job.start || [75, 125, 143].includes(job.code)

/** Per group: jobs, hours run, longest in minutes, hours others waited while one of it ran, jobs without a result. Pure. */
export function count(jobs, group) {
  const by = {}
  const of = (name) => (by[name] ??= { jobs: 0, hours: 0, longest: 0, waited: 0, lost: 0 })
  for (const x of jobs) {
    const o = of(group(x.label)), ran = x.start ? (x.end - x.start) / HOUR : 0, until = x.start || x.end
    o.jobs++; o.hours += ran; o.longest = Math.max(o.longest, ran * 60)
    if (noResult(x)) o.lost++
    if (until - x.queued < 60000) continue
    // Behind one kind each moment of a wait counts once, however many jobs of that kind ran.
    const held = {}
    for (const y of jobs) if (y !== x && y.start && Math.min(until, y.end) > Math.max(x.queued, y.start)) (held[group(y.label)] ??= []).push([Math.max(x.queued, y.start), Math.min(until, y.end)])
    for (const [name, spans] of Object.entries(held)) {
      let at = 0
      for (const [a, b] of spans.sort((p, q) => p[0] - q[0])) { if (b > at) of(name).waited += (b - Math.max(a, at)) / HOUR; at = Math.max(at, b) }
    }
  }
  return by
}
export function table(title, by) {
  const row = (name, ...cells) => name.padEnd(24) + cells.map((c, i) => String(c).padStart([5, 8, 13, 24, 15][i])).join('')
  return [row(title, 'jobs', 'hours', 'longest min', 'others waited behind h', 'without result'),
    ...Object.entries(by).sort((a, b) => b[1].hours - a[1].hours).map(([name, o]) => row(name, o.jobs, o.hours.toFixed(1), o.longest.toFixed(0), o.waited.toFixed(1), o.lost))].join('\n')
}
/** The tick's one line, or '' when nothing is over its limit. Pure. */
export function warning(jobs, own = []) {
  const by = count(jobs, (label) => kindOf(label, own)), lost = jobs.filter(noResult).length, why = []
  const [name, worst] = Object.entries(by).sort((a, b) => b[1].waited - a[1].waited)[0] ?? []
  if (worst?.waited > RULE.waited) why.push(`others waited ${worst.waited.toFixed(1)} h behind ${worst.jobs} jobs of the kind "${name}" (longest ${worst.longest.toFixed(0)} min)`)
  if (jobs.length >= RULE.leastJobs && lost > jobs.length * RULE.lost) why.push(`${lost} of ${jobs.length} big jobs ended without a result`)
  return why.length ? `BIG JOBS, last ${RULE.hours} h: ${why.join('; ')}. Answer three questions: is it needed at all, must it be whole, may it share its place? Table: node scripts/codex-acp/big-jobs.mjs` : ''
}

export function main(argv, { root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), now = Date.now(), log = console.log } = {}) {
  const dir = join(root, '.deploy-temp/heavy-completions')
  let own = []
  try { own = JSON.parse(readFileSync(join(root, '.planning/acp-limits.json'), 'utf8')).jobKinds ?? [] } catch { /* no settings: the general kinds */ }
  if (argv[0] === '--tick') {
    const said = join(root, '.deploy-temp/tick-watch/big-jobs-said.txt')
    let last = 0
    try { last = Number(readFileSync(said, 'utf8')) || 0 } catch { /* never said */ }
    if (now - last < RULE.hours * HOUR) return 0
    const line = warning(readJobs(dir, now - RULE.hours * HOUR, now), own)
    if (line) { log(line); mkdirSync(dirname(said), { recursive: true }); writeFileSync(said, `${now}\n`) }
    return 0
  }
  const from = argv[0] ? Date.parse(argv[0]) : now - 24 * HOUR, to = argv[1] ? Date.parse(argv[1]) : now
  if (!(from < to) || argv.length > 2) { console.error('usage: node scripts/codex-acp/big-jobs.mjs [FROM-ISO [TO-ISO]] | --tick'); return 2 }
  const jobs = readJobs(dir, from, to)
  let tracks = []
  try { tracks = JSON.parse(readFileSync(join(root, '.planning/workstreams/dev/OWNER-REPORT.json'), 'utf8')).tracks } catch { /* no tracks named */ }
  log(table('kind', count(jobs, (label) => kindOf(label, own))) + '\n\n' + table('track', count(jobs, (label) => trackOf(label, tracks))))
  return 0
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2))
