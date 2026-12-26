#!/usr/bin/env node
// The owner's progress table: every track, and how many plans are in it, wait to join, are being built or have not started.
// The self tick runs --due; its line wakes the coordinator, who posts the table.
// Usage: node scripts/codex-acp/owner-report.mjs            print the table with the change since the last one sent
//        node scripts/codex-acp/owner-report.mjs --sent     the same, and note it as sent
//        node scripts/codex-acp/owner-report.mjs --due      one line when a table is due, else nothing
// Settings: .planning/workstreams/dev/OWNER-REPORT.json (tracks with their branches and phases, hours between tables, other repositories).
// A plan is known by its files on the branches: SUMMARY on the home branch (dev, or `landed` in the settings) = landed; on a track branch = in the track; on any other branch =
// waits to join; only a PROGRESS card = being built; only a PLAN = not started. A phase no track names is printed: give it one.
// A plan in the settings' list "closed" ended without landing: it counts nowhere. One summary for two plans (759-07-08) counts for both.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { frameworkUrl } from './layout.mjs'
const { plansOf } = await import(frameworkUrl('plan-tracker.mjs'))

// The name before -PLAN, -SUMMARY or -PROGRESS: one plan (750-01a), or several that share one summary (759-07-08).
const FILE = /\.planning\/phases\/[^/]+\/((\d+)-(?:\d{2}[a-z]?(?:-\d{2}[a-z]?)+|\d+[a-z]?))-(PLAN|SUMMARY|PROGRESS)\.md$/

/** Reads [{ branch, files }] into the state of every plan. Pure. */
export function planStates(branches, tracks, { landed = 'dev', from = 0, skip = [], replaced = [], closed = [] } = {}) {
  const seen = new Map()
  for (const { branch, files } of branches) for (const f of files) {
    const m = FILE.exec(f)
    if (!m || Number(m[2]) < from || skip.includes(m[2])) continue
    for (const id of plansOf(m[1], closed)) {
      if (!seen.has(id)) seen.set(id, { id, phase: m[2], PLAN: new Set(), SUMMARY: new Set(), PROGRESS: new Set() })
      seen.get(id)[m[3]].add(branch)
    }
  }
  // A card of a part (12-02a) without a plan file of its own is work on its parent plan: it counts only through the parent.
  for (const [id, p] of seen) { const parent = /[a-z]$/.test(id) && !p.PLAN.size && !p.SUMMARY.size && seen.get(id.slice(0, -1)); if (parent && (parent.PLAN.size || parent.SUMMARY.size)) { for (const b of p.PROGRESS) parent.PROGRESS.add(b); seen.delete(id) } }
  // A plan another plan replaced is no open work; with a summary it still counts as what it became.
  for (const id of replaced) if (seen.has(id) && !seen.get(id).SUMMARY.size) seen.delete(id)
  // A plan split into letters is done when every letter has its summary: the letters count, not the whole plan an old branch still holds.
  for (const [id, p] of seen) if (!p.SUMMARY.size && seen.has(id + 'a')) { const parts = [...seen.values()].filter((q) => q.id.slice(0, -1) === id && /[a-z]$/.test(q.id)); if (parts.every((q) => q.SUMMARY.size)) seen.delete(id) }
  return [...seen.values()].map((p) => {
    // One joined round may hold the plans of several tracks: a plan on any of their branches is joined, and the track that names the phase counts it.
    const joined = tracks.find((t) => t.branches.some((b) => p.SUMMARY.has(b))), own = tracks.find((t) => t.phases.some((r) => inRange(p.phase, r))) ?? joined
    const state = p.SUMMARY.has(landed) ? 'landed' : joined ? 'joined' : p.SUMMARY.size ? 'finished' : p.PROGRESS.size ? 'building' : 'open'
    return { id: p.id, phase: p.phase, track: own?.name ?? '', state }
  })
}

/** '650' or '650-660'. */
export function inRange(phase, range) {
  const [a, b = a] = String(range).split('-').map(Number)
  return Number(phase) >= a && Number(phase) <= b
}

/** The ids of the plans whose file on REV says "> SUPERSEDED". */
export function replacedPlans(git, rev = 'dev') {
  let out = ''
  try { out = git(['grep', '-l', '-E', '^> (\\*\\*)?SUPERSEDED', rev, '--', '.planning/phases/*-PLAN.md']) } catch { /* no such plan: git grep ends with 1 */ }
  return out.split('\n').map((l) => FILE.exec(l)?.[1]).filter(Boolean)
}

/** Counts per track, and the phases that no track names. Pure. */
export function count(plans, tracks) {
  const rows = tracks.map((t) => {
    const mine = plans.filter((p) => p.track === t.name), n = (s) => mine.filter((p) => p.state === s).length
    return t.fixed ? { name: t.name, ...t.fixed, note: t.note ?? '' } : { name: t.name, joined: n('joined'), finished: n('finished'), building: n('building'), open: n('open'), note: t.note ?? '' }
  })
  return { rows, landed: plans.filter((p) => p.state === 'landed').length, nameless: [...new Set(plans.filter((p) => !p.track && p.state !== 'landed').map((p) => p.phase))] }
}

const KEYS = ['joined', 'finished', 'building', 'open']
export function table(now, last) {
  const was = (name) => last?.rows?.find((r) => r.name === name), sign = (n) => (n > 0 ? ` (+${n})` : n < 0 ? ` (${n})` : '')
  const out = ['| Track | In the track | Finished, waiting to join | Being built | Not started | Status |', '|---|---|---|---|---|---|']
  for (const r of now.rows) out.push(`| ${r.name} | ${KEYS.map((k) => `${r[k]}${was(r.name) ? sign(r[k] - was(r.name)[k]) : ''}`).join(' | ')} | ${r.note} |`)
  const sum = (o, k) => o.rows.reduce((a, r) => a + r[k], 0)
  out.push('', `Totals: in dev ${now.landed}${last ? sign(now.landed - last.landed) : ''}, ${KEYS.map((k) => `${k} ${sum(now, k)}${last ? sign(sum(now, k) - sum(last, k)) : ''}`).join(', ')}`)
  if (now.nameless.length) out.push(`NO TRACK NAMED for phase ${now.nameless.join(', ')}: add it to a track in OWNER-REPORT.json`)
  return out.join('\n')
}

/** Is a table due? After the hours, in the owner's day, or when dev took in plans since the last one. Pure. */
export function due({ last, landed, now, everyHours = 3, day = [9, 24] }) {
  const h = new Date(now).getHours()
  if (h < day[0] || h >= day[1]) return ''
  if (!last) return 'no table was sent yet'
  if (landed > last.landed) return `${landed - last.landed} plans landed in dev since the last table`
  const hours = (now - last.at) / 3600e3
  return hours >= everyHours ? `the last table is ${hours.toFixed(1)} h old` : ''
}

export function main(argv, { root = process.cwd(), now = Date.now(), log = console.log } = {}) {
  const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 3e8, windowsHide: true })
  const setup = JSON.parse(readFileSync(join(root, '.planning/workstreams/dev/OWNER-REPORT.json'), 'utf8'))
  const stateFile = resolve(root, setup.state ?? '.deploy-temp/owner-report-last.json')
  const last = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null
  if (argv[0] === '--due') {
    const home = setup.landed ?? 'dev'
    const files = git(root, ['ls-tree', '-r', '--name-only', home, '--', '.planning/phases']).split('\n')
    const landed = count(planStates([{ branch: home, files }], setup.tracks, setup), setup.tracks).landed
    const why = due({ last, landed, now, ...setup.due })
    if (why) log(`LOOK owner report due: ${why}; run owner-report.mjs --sent and post the table with one line of status per track`)
    return 0
  }
  const branches = []
  for (const repo of [root, ...(setup.otherRepos ?? [])]) {
    if (!existsSync(repo)) continue
    const names = git(repo, ['for-each-ref', '--format=%(refname:short) %(committerdate:unix)', 'refs/heads']).trim().split('\n').map((l) => l.split(' ')).filter((r) => Number(r[1]) * 1000 > now - (setup.recentDays ?? 8) * 86400e3).map((r) => r[0])
    if (repo === root && !names.includes(setup.landed ?? 'dev')) names.push(setup.landed ?? 'dev')
    // Another repository has a dev or a main of its own: only this one's dev means landed.
    for (const b of names) branches.push({ branch: repo === root ? b : `other:${b}`, files: git(repo, ['ls-tree', '-r', '--name-only', b, '--', '.planning/phases']).split('\n') })
  }
  const here = count(planStates(branches, setup.tracks, { ...setup, replaced: replacedPlans((a) => git(root, a)) }), setup.tracks)
  log(table(here, last))
  if (argv[0] === '--sent') writeFileSync(stateFile, JSON.stringify({ at: now, ...here }, null, 1))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2))
