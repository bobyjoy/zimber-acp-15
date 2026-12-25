// Small direct test runs outside the heavy queue: at most 3 at once on this PC, one per two cores with much free memory and a processor that is not full, 1 while the queue waits for memory, never into the memory a queued job or a paid live run needs.
// Usage: node light-run.mjs [--first] [--timed] [--need-gb=1.5] [--wait-min=60] -- command args...
// --first: only for a round of finished plans on its way into the home branch; it goes before the end tests of single plans (measured: a round's
// record run stood behind 27 of them, and every one of those plans waited for that round).
// --timed: a check with a real time limit (a picture service that answers within 170 s): it keeps its full share of the processor, and so does a --first run;
// every other run gets less (calmly).
//        node light-run.mjs --status   (one line for the self tick: how many run and wait; LOW LOAD when they wait beside free memory)
// Exit: the command's own code; 75 = it never started (not enough free memory or no place in time); 77 = it gave way to the heavy queue (see watch). Both are neither green nor red.
// Why: direct test runs of several helpers opened 89 test browsers (7 GB); the memory guard then stopped a paid live run.
// A run's memory need is measured, not guessed: a run that held more than it asked for asks for that at its next start (peaks.json beside the places).
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, renameSync } from 'node:fs'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readPrograms, runsNow, treeOf } from './memory-holders.mjs'
import { createRequire } from 'node:module'

// The queue lives in scripts/framework of a project, beside this folder; in this package it lives in the Claude half.
const gate = ['../framework/heavy-memory.cjs', '../../../zimber-acp-15-claude/scripts/framework/heavy-memory.cjs']
  .map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => existsSync(p))
/** Which commands draw pages in a browser: the heavy queue's own list (acp.52). Without the queue no run is held for the processor. */
const queue = gate ? createRequire(import.meta.url)(gate) : {}
export const drawsPages = queue.drawsPages ?? (() => false)

/** The exit code of a run that gave way. */
export const GAVE_WAY = 77

// maxRoomy: with much free memory one run per two processor cores (six here), as long as roomyGb stays free after the start: that is the queue's smallest job and its reserve.
// maxWhileQueueWaits: with jobs waiting and none running, one light run at a time, so that memory can collect for the queue's next job. With three,
// each freed gigabyte went to the next small test and the queue stood still for an hour.
// busyShare: from this share of a busy processor on, more runs only make each other slower (measured: 10 GB free, 96% busy; about a third of the programs started then were waiting jobs that kept looking).
// A run that draws pages in a browser waits for the processor too, pagesWaitMs at the longest: it needs cores, not memory (measured, see heavy-memory.cjs PAGE_JOBS).
// jobReserveGb stays above the queue guard's own line: the guard stops its running build or test when less than 4 GiB is free.
// The watch on a running command: every watchMs a look at free memory (costs nothing). Its programs are measured (0.33 s of processor time) every calmMs; below lineGb
// every measureMs, and at once when free memory fell by another stepGb. lineGb: the queue's guard stops its job at the first look below 4 GiB. A look and
// a stop take about 3 s; in 99 of 100 such spans of a full night free memory fell by at most about 1 GB (measured over 15 minutes; the worst 4 s: 2 GB).
// giveMs: so long after one run gave way no other one does; Windows needs a while to clear the memory.
// margin: a command that held more than its own number is remembered, for keepDays, and asks for that and a tenth, up to maxLearntGb (more would never start here).
// Why: a run asked for 3 GB and held 14; free memory fell to 0.5 GB, the guard stopped three runs of others, and nobody was told.
export const RULE = { lineGb: 5, stepGb: 0.25, watchMs: 1000, measureMs: 30000, calmMs: 60000, giveMs: 15000, margin: 1.1, keepDays: 14, maxLearntGb: 6, secondLookMs: 20000, longMs: 300000, maxLong: 3, longLine: 20, max: 3, maxWhileQueueWaits: 1, maxRoomy: Math.max(3, Math.floor(os.cpus().length / 2)), staleWaitMin: 30, roomyGb: 6.5, busyShare: queue.FULL_SHARE ?? 0.85, pagesWaitMs: queue.PAGES_WAIT_MS ?? 600000, reserveGb: 3, jobReserveGb: 4.5, liveReserveGb: 6, pollMs: 10000 }

/** May a run start now? Pure: free memory in GB, the need, live light runs, what holds the heavy slot ('build' = an app build, 'live' = a live run or walk, 'job' = a test, '' = nothing), tickets waiting in the queue. */
// buildWaits: an app build is in the queue. It needs the most memory of all (8.4 GB), and a smaller job that passes it holds the slot meanwhile: with three
// runs beside that job the memory never came together, and the landing's build stood still for 20 minutes (measured).
export const placesFor = ({ slot = '', waiting = 0, freeGb = 0, needGb = 0, busy = 0, buildWaits = false }) =>
  buildWaits ? RULE.maxWhileQueueWaits : slot !== 'live' && busy < RULE.busyShare && freeGb - needGb >= RULE.roomyGb ? RULE.maxRoomy : !slot && waiting > 0 ? RULE.maxWhileQueueWaits : RULE.max
/** pages: the run draws pages; cpuWaitMs: so long it has waited for the processor. cpu in the answer: only the processor holds it, so the runs behind it go on. */
export function mayStart({ freeGb, needGb, live, slot = '', waiting = 0, busy = 0, buildWaits = false, pages = false, cpuWaitMs = 0 }) {
  if (slot === 'build') return { ok: false, why: 'an app build runs' }
  const max = placesFor({ slot, waiting, freeGb, needGb, busy, buildWaits })
  if (live >= max) return { ok: false, why: `${live} light runs are already going (limit ${max}${max < RULE.max ? buildWaits ? ' while an app build waits for memory' : ' while the queue waits for memory' : ''})` }
  const keep = slot === 'live' ? RULE.liveReserveGb : slot ? RULE.jobReserveGb : RULE.reserveGb
  if (freeGb < keep + needGb) return { ok: false, why: `${freeGb.toFixed(1)} GB free, ${(keep + needGb).toFixed(1)} needed${slot === 'live' ? ' while a live run or walk runs' : slot ? ' while a queued job runs' : ''}` }
  if (pages && busy >= RULE.busyShare && cpuWaitMs < RULE.pagesWaitMs) return { ok: false, cpu: true, why: `the processor is full and this run draws pages in a browser; it starts after ${RULE.pagesWaitMs / 60000} minutes at the latest` }
  return { ok: true, why: '' }
}

/** An app build lasts a few minutes and needs all the memory it can get: while it holds a slot no small run starts, --first included; those that run stay.
 * Why: an app build had 12.1 GB free at its start and was stopped below 4 two minutes later, because small runs started beside it; the third that night. */
export const isBuild = (ownerText) => /^\S*-walk-build-|[\s=]--(?:walk-build|landing-build|experimental-build-mode)\b|\bnext build\b|\bnpm(?:\.cmd)? run build\b/.test(ownerText)
/** A live run or walk that can buy something. A free look (--free-look, acp.52) buys nothing: it counts as any other job of the queue. */
export const isLive = (ownerText) => /signed-in-walk|--next-start|-walk/i.test(ownerText) && !/\s--free-look\s/.test(ownerText)

const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

/** Live places; a place whose program has ended is given back. */
export function livePlaces(dir) {
  let n = 0
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    const pid = Number(f.split('.')[0])
    if (!pid) continue
    if (alive(pid)) n += 1
    else try { unlinkSync(join(dir, f)) } catch { /* another run took it away */ }
  }
  return n
}

/** Long runs beside the line: a run that lasts over longMs gives its place back to the short ones, at most maxLong at a time.
 * Why: a 19 minute study, a 6 minute batch and a slow tool test held all three places while 70 short tests waited,
 * and the long ones took under one of 12 cores. Their memory is seen by every start (free memory is looked at each time).
 * A landing round (--first) goes aside whatever the number: a landing's render tests, a package test and a judge were the three
 * long ones, the third kept the only place that is left while the queue waits, and 45 short tests stood still for 15 minutes. */
export function longPlaces(dir) {
  let n = 0
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    const m = /^long-(\d+)\.txt$/.exec(f)
    if (!m) continue
    if (alive(Number(m[1]))) n += 1
    else try { unlinkSync(join(dir, f)) } catch { /* another run took it away */ }
  }
  return n
}

/** Waiters ahead of this one: first come, first served. Without an order 30 waiters raced for each place and late ones won.
 * A waiter that has not touched its file for STALE_MS has ended or sleeps: it is passed. A bigger run that
 * does not fit is passed by smaller ones for BIG_WAIT_MS; after that it is next as soon as it fits. It never holds the line while it
 * does not fit: measured, 66 runs stood behind one that missed 0.4 GB, and the 66 waiting programs held over 4 GB themselves. */
export const BIG_WAIT_MS = 1200000
export const STALE_MS = 90000
export function ahead(dir, pid, now = Date.now(), fits = () => true) {
  const all = []
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    const m = /^(\d+)-(\d+)\.wait$/.exec(f)
    if (!m) continue
    let seen = 0, need = 0, first = 0, cpu = false
    try { const row = readFileSync(join(dir, f), 'utf8').split(' '); [seen, need, first] = row.map(Number); cpu = row[5] === 'cpu' } catch { continue }
    if (!(now - seen <= STALE_MS) || !alive(Number(m[2]))) { try { unlinkSync(join(dir, f)) } catch { /* taken away already */ } continue }
    all.push({ at: Number(m[1]), pid: Number(m[2]), need: need || 0, first: first === 1, cpu })
  }
  const me = all.find((w) => w.pid === pid)
  // A run that only the processor holds stands in nobody's way but its own kind's.
  return me ? all.filter((w) => (!w.cpu || me.cpu) && (w.first === me.first ? w.at < me.at || (w.at === me.at && w.pid < pid) : w.first) && (w.need <= me.need || (now - w.at > BIG_WAIT_MS && fits(w.need)))).length : 0
}

/** One command of one folder waits once. Why: in one night 45 runs waited, several of them twice from one helper; each waiting run and its shells hold about
 * 0.1 GB, so the line itself held over 4 GB, and the queue's next job missed 2. */
export const sameRun = (cmd, cwd) => createHash('sha1').update(`${cwd}\n${cmd.join(' ')}`).digest('hex').slice(0, 16)
export const waitsAlready = (dir, mark, folder = '') => (existsSync(dir) ? readdirSync(dir) : []).find((f) => {
  const m = /^\d+-(\d+)\.wait$/.exec(f)
  if (!m || !alive(Number(m[1]))) return false
  try { const [seen, , , its, from] = readFileSync(join(dir, f), 'utf8').split(' '); return (folder ? from === folder : its === mark) && Date.now() - Number(seen) <= STALE_MS } catch { return false }
})

export const slotHolder = (gateDir) => {
  let held = ''
  for (const d of existsSync(gateDir) ? readdirSync(gateDir) : []) {
    if (!d.startsWith('slot-')) continue
    try {
      const owner = readFileSync(join(gateDir, d, 'owner'), 'utf8'), pid = Number(/ winpid=(\d+) /.exec(owner)?.[1])
      if (pid && !alive(pid)) continue // its program has ended: the queue takes the slot back at its next look
      if (isBuild(owner)) return 'build'
      if (isLive(owner)) held = 'live'
      else held ||= 'job'
    } catch { /* the slot was given back */ }
  }
  return held
}

/** Busy share of all processors (0 to 1) between two looks; os.loadavg is always 0 on Windows. */
export const cpuLook = () => os.cpus().reduce((a, c) => { const t = c.times, all = t.user + t.nice + t.sys + t.idle + t.irq; return { all: a.all + all, idle: a.idle + t.idle } }, { all: 0, idle: 0 })
export const busyBetween = (a, b) => (b.all > a.all ? 1 - (b.idle - a.idle) / (b.all - a.all) : 0)

/** An app build waits in the heavy queue (a ticket that runs already says gate-held). */
export const buildInLine = (gateDir) => {
  const dir = join(gateDir, 'queue')
  return (existsSync(dir) ? readdirSync(dir) : []).some((f) => { try { return /-\d+$/.test(f) && isBuild(readFileSync(join(dir, f), 'utf8')) } catch { return false } })
}
/** Tickets waiting in the heavy queue. */
export const queueLength = (gateDir) => { try { return readdirSync(join(gateDir, 'queue')).filter((f) => /-\d+$/.test(f)).length } catch { return 0 } }

const DAY = 86400000
const short = (path) => {
  const last = path.split('/').filter(Boolean).pop() ?? ''
  return /\/(?:temp|tmp)\//i.test(path) && !/\.\w+$/.test(last) ? '*' : last
}
/** One name for the same command in every tree. Pure: the tree's own folder, other absolute folders and temp names are taken out. */
export function commandKey(cmd, cwd = '') {
  const tree = cwd.replaceAll('\\', '/').replace(/\/$/, ''), bash = tree.replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase())
  const text = cmd.map((raw) => {
    let arg = raw.replaceAll('\\', '/')
    for (const t of tree ? [tree, bash] : []) arg = arg.replaceAll(t + '/', '').replaceAll(t, '.')
    const whole = /^(--?[\w-]+=)?((?:[A-Za-z]:)?\/.*)$/s.exec(arg)
    arg = whole ? (whole[1] ?? '') + short(whole[2]) : arg.replace(/(["'])((?:[A-Za-z]:)?\/[^"']*)\1/g, (_, q, path) => q + short(path) + q)
      .replace(/(?<![\w./-])(?:[A-Za-z]:)?\/(?:[^/\s"']+\/)+/g, '')
    return arg.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '*').replace(/\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,}\b/gi, '*').replace(/\d{8,}/g, '*')
  }).join(' ').replace(/\s+/g, ' ')
  return text.length <= 200 ? text : text.slice(0, 180) + ' #' + createHash('sha1').update(text).digest('hex').slice(0, 12)
}
const readPeaks = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} } }
/** What this command held in the last keepDays: { gb, asked, at }, or undefined. */
export function learnt(file, key, now = Date.now()) {
  const e = readPeaks(file)[key]
  return e && now - Date.parse(e.at) <= RULE.keepDays * DAY ? e : undefined
}
/** Keeps the larger peak of a command; a smaller one takes its place when that one is too old. Whole file or nothing: written beside and renamed. */
export function learn(file, key, { gb, asked }, now = Date.now()) {
  keep(file, (all) => { if (!(all[key]?.gb >= gb)) all[key] = { gb: Math.round(gb * 100) / 100, asked, at: new Date(now).toISOString() } }, now)
}
function keep(file, edit, now) {
  const all = Object.fromEntries(Object.entries(readPeaks(file)).filter(([, e]) => now - Date.parse(e.at) <= RULE.keepDays * DAY))
  edit(all)
  const beside = `${file}.${process.pid}.tmp`
  try { writeFileSync(beside, `${JSON.stringify(all, null, 1)}\n`); renameSync(beside, file) } catch { try { unlinkSync(beside) } catch { /* never written */ } }
}
/** A list of files of one vitest config is a new command each time, so its own record is empty. It asks for what lists of its size held: the
 * middle of the last five, by config, worker flag and doubling of the file count; without one of its size, the next smaller size.
 * Why: measured, lists booked at 1.5 GB held 2.8 to 3.1, and the queue's guard stopped two groups that were inside their numbers. 13 lists in
 * 95 minutes held 1.7 to 4.9 GB on 1.5. The middle, not the largest: too high a number would keep the small line waiting. */
export const listOf = (cmd) => { const w = queue.partOf?.(cmd); return w && { name: `list ${w.name} ${w.workers ? 'w' + w.workers : 'd'}-`, size: Math.floor(Math.log2(w.files)) } }
export function listHeld(file, list, now = Date.now()) {
  for (let n = list.size; n >= 0; n--) { const e = learnt(file, list.name + n, now); if (e) return e }
}
export function learnList(file, list, gb, now = Date.now()) {
  const recent = [...(learnt(file, list.name + list.size, now)?.recent ?? []), Math.round(gb * 100) / 100].slice(-5)
  keep(file, (all) => { all[list.name + list.size] = { gb: [...recent].sort((a, b) => a - b)[recent.length >> 1], recent, at: new Date(now).toISOString() } }, now)
}
/** What the next start asks for. Pure: its own number, or the larger measured one as far as such a run can still start. */
export const askFor = (own, seen) => Math.max(own, Math.min((seen?.gb ?? 0) * RULE.margin, RULE.maxLearntGb))

/** Which run gives way: the one furthest over what it booked; none when all are inside. Pure: { pid, askedGb, gb }. */
export const furthest = (runs) => runs.filter((r) => r.gb > r.askedGb).sort((a, b) => b.gb - b.askedGb - (a.gb - a.askedGb) || a.pid - b.pid)[0]
/** The run that gives way now, 0 for none. The first look that finds one writes its id into a file; for giveMs every other look reads that one. */
export function named(dir, pid = 0, now = Date.now()) {
  const file = join(dir, 'gives-way.txt')
  try { if (now - statSync(file).mtimeMs < RULE.giveMs) return Number(readFileSync(file, 'utf8')) } catch { /* nobody is named */ }
  if (!pid) return 0
  try { unlinkSync(file) } catch { /* there was none */ }
  try { writeFileSync(file, String(pid), { flag: 'wx' }); return pid } catch { return 0 }
}

/** Starts a program below normal priority: Windows hands that on to all it starts, from the first moment. This program itself goes back at once: it watches the memory.
 * Why: measured, a check of a picture service with its own limit of 170 s was red three times beside small tests on a full processor, each time in another leg. */
export function calmly(start, { get = os.getPriority, set = os.setPriority } = {}) {
  const was = get(), low = os.constants.priority.PRIORITY_BELOW_NORMAL
  if (was >= low) return start()
  set(0, low)
  try { return start() } finally { set(0, was) }
}

/** Gives these programs less processor than others; one that has ended meanwhile is passed over. Returns how many took it. */
export function lower(pids, set = os.setPriority) {
  let n = 0
  for (const pid of pids) try { set(pid, os.constants.priority.PRIORITY_BELOW_NORMAL); n += 1 } catch { /* ended, or not ours to change */ }
  return n
}

/** Watches the programs that root started, by parent ids and start times.
 * look(): one list of all programs when it is due (see RULE); it keeps the peak. When a slot of the queue is held, memory is short and this run holds more than it
 * booked, it stops its own programs, and nothing else ever; of several such runs only the one furthest over. gave() then says what it held.
 * Why: a small run booked at 3 GB opened a server of 4.4 GB, and the queue's guard stopped two tests of a landing. A wrong booking is paid by who made it.
 * aside(): the run has become a long one; its programs then leave the processor to the short runs and to the clean-up of ended programs
 * (measured: 352 of 372 browsers had ended and still held memory, because Windows found no processor time to clear them).
 * Never for a landing round: a portion that took 4 minutes at normal priority took over 14 once it was lowered behind eight other runs. */
export function watch({ root, freeGb, list = readPrograms, onPeak = () => {}, set, now = Date.now, booked = Infinity, held = () => '', dir = '', kill = (pid) => process.kill(pid, 'SIGKILL') }) {
  const known = new Map(), seen = new Map(), sum = (rows) => rows.reduce((a, p) => a + p.gb, 0), short = () => freeGb() < RULE.lineGb
  let peak = 0, last = now(), lastFree = Infinity, slower = false, going = null, gave = null, over = false
  const read = async () => {
    const at = now(), rows = await list(), mine = treeOf(rows, root, known, seen)
    for (const p of mine) seen.set(p.pid, at)
    return { rows, mine }
  }
  const stop = async (mine) => {
    for (let n = 0; mine.length && n < 3; n++) { // the later lists hold what was started between the list and the stop
      for (const { pid } of mine) { try { kill(pid) } catch { /* ended by itself */ } seen.set(pid, now()) }
      mine = (await read()).mine.filter((p) => !p.ended)
    }
  }
  const measure = async () => {
    try {
      const { rows, mine } = await read(), gb = sum(mine), me = process.pid
      if (slower) { slower = false; lower(mine.filter((p) => !p.ended).map((p) => p.pid), set) }
      if (gb > peak) { peak = gb; onPeak(gb) }
      if (over || !short() || !held()) return
      const others = runsNow({ places: dir, record: '' }).filter((r) => r.root && r.pid !== me).map((r) => ({ ...r, gb: sum(treeOf(rows, r.root)) }))
      if (named(dir, furthest([{ pid: me, askedGb: booked, gb }, ...others])?.pid) === me && gb > booked) { gave = { gb, freeGb: freeGb() }; await stop(mine.filter((p) => !p.ended)) }
    } catch { /* no list this time: the next look tries again */ } finally { going = null }
  }
  const look = () => {
    const free = freeGb(), low = free < RULE.lineGb
    if (!low) lastFree = Infinity
    if (!going && !gave && (now() - last >= (low ? RULE.measureMs : RULE.calmMs) || (low && (free < lastFree - RULE.stepGb || named(dir) === process.pid)))) { last = now(); if (low) lastFree = free; going = measure() }
    return going
  }
  return { look, aside: () => { slower = true; last = -Infinity; return look() }, gave: () => gave, end: async () => { over = true; await going; return peak } }
}

/** The watch's lines. Pure: running, the waiters' ages in minutes, what the next one may do now. A line that wakes the coordinator holds no number that
 * moves (it would be news at each look, every 5 minutes); its numbers stand on the next line. */
export function status({ long = 0, running, ages, freeGb, slot = '', waiting = 0, busy = 0, moved = false }) {
  const longest = ages.length ? Math.max(...ages) : 0, line = `${running}${long ? ` + ${long} long` : ``} run, ${ages.length} wait, the longest ${Math.round(longest)} min, ${freeGb.toFixed(1)} GB free, processor ${Math.round(busy * 100)}% busy`
  if (slot === 'build') return `small runs: ${line}; waits for the app build`
  const next = mayStart({ freeGb, needGb: 1.5, live: running, slot, waiting, busy })
  if (ages.length && next.ok && busy < RULE.busyShare && longest > 2 && !moved) return `LOW LOAD: small runs wait beside free memory; the line does not move, look at its first waiter\nsmall runs: ${line}`
  if (longest > RULE.staleWaitMin && slot !== 'live') return `HIGH LOAD: small runs wait over ${RULE.staleWaitMin} min; group test files into one run, start no new builder\nsmall runs: ${line}; ${next.why || 'free'}`
  return `small runs: ${line}`
}

export async function main(argv, { home = process.env.LIGHT_RUN_HOME || join(os.homedir(), '.claude'), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), freeGb = () => os.freemem() / 2 ** 30, look = cpuLook, left = false, longMs = RULE.longMs, watchMs = RULE.watchMs, list = readPrograms, set } = {}) {
  let before = look()
  await sleep(1500)
  const busyNow = () => { const now = look(), share = busyBetween(before, now); before = now; return share }
  if (argv.length === 1 && argv[0] === '--status') {
    const d = join(home, 'light-runs'), g = join(home, 'gate-slots')
    const waiters = () => { ahead(d, 0); return (existsSync(d) ? readdirSync(d) : []).filter((f) => /^\d+-\d+\.wait$/.test(f)) } // ahead() takes ended waiters away
    const say = (names, moved = false) => status({ long: longPlaces(d), running: livePlaces(d), ages: names.map((f) => (Date.now() - Number(f.split('-')[0])) / 60000), freeGb: freeGb(), slot: slotHolder(g), waiting: queueLength(g), busy: busyNow(), moved })
    const first = waiters()
    let line = say(first)
    if (line.startsWith('LOW LOAD')) {
      // A waiter looks every 10 to 14 s, so a place is often free for a moment. Look again: a line that lost a waiter moves.
      await sleep(RULE.secondLookMs)
      const later = waiters()
      line = say(later, first.some((f) => !later.includes(f)))
    }
    console.log(line)
    return 0
  }
  const cut = argv.indexOf('--')
  const opts = cut < 0 ? argv : argv.slice(0, cut)
  const cmd = cut < 0 ? [] : argv.slice(cut + 1)
  let needGb = 1.5, waitMin = 60, first = 0, timed = false
  for (const o of opts) {
    if (o === '--first') { first = 1; continue }
    if (o === '--timed') { timed = true; continue }
    const m = /^--(need-gb|wait-min)=(\d+(?:\.\d+)?)$/.exec(o)
    if (!m) { console.error(`light-run: unknown option ${o}`); return 2 }
    if (m[1] === 'need-gb') needGb = Number(m[2]); else waitMin = Number(m[2])
  }
  if (!cmd.length) { console.error('light-run: give the command after --'); return 2 }
  // An emptied packages folder makes every test red for a false reason (seen: a git command deleted through a link).
  const packs = join(process.cwd(), 'node_modules')
  if (existsSync(packs) && !readdirSync(packs).length) { console.error('light-run: NOT STARTED, node_modules is empty here; tell the coordinator; neither green nor red'); return 75 }
  const dir = join(home, 'light-runs'), mine = join(dir, `${process.pid}.txt`)
  mkdirSync(dir, { recursive: true })
  const mark = sameRun(cmd, process.cwd()), twin = waitsAlready(dir, mark)
  if (twin) { console.error(`light-run: NOT STARTED, this same command already waits in line from this folder (program ${/-(\d+)\./.exec(twin)[1]}): wait for that one; neither green nor red`); return 75 }
  // A folder's second waiting run, while the line is long: it costs memory and gets nowhere sooner than behind the first.
  const folder = sameRun([], process.cwd()), inLineNow = readdirSync(dir).filter((f) => f.endsWith('.wait')).length
  if (!first && inLineNow > RULE.longLine && waitsAlready(dir, '', folder)) { console.error(`light-run: NOT STARTED, ${inLineNow} runs wait and one of them is from this folder: put the rest into one list for end-batch.mjs, or wait for that one; neither green nor red`); return 75 }
  const peaks = join(dir, 'peaks.json'), key = commandKey(cmd, process.cwd()), own = needGb, lot = listOf(cmd), known = learnt(peaks, key), seen = known ?? (lot && listHeld(peaks, lot))
  needGb = askFor(own, seen)
  if (needGb > own) console.error(`light-run: asks for ${needGb.toFixed(1)} GB, not ${own.toFixed(1)}: ${known ? 'this command' : 'a list of this size'} held ${seen.gb.toFixed(1)} GB on ${seen.at.slice(0, 10)}`)
  const end = Date.now() + waitMin * 60000, turn = join(dir, `${Date.now()}-${process.pid}.wait`)
  const leave = () => { try { unlinkSync(turn) } catch { /* already gone */ } }
  const pages = drawsPages(cmd, process.cwd())
  let cpuSince = 0, cpu = false
  for (let told = ''; ;) {
    const gate = join(home, 'gate-slots'), at = { slot: slotHolder(gate), waiting: queueLength(gate), buildWaits: buildInLine(gate), freeGb: freeGb(), needGb, busy: busyNow(), pages, cpuWaitMs: cpuSince ? Date.now() - cpuSince : 0 }
    writeFileSync(turn, `${Date.now()} ${needGb} ${first} ${mark} ${folder}${cpu ? ' cpu' : ''}`)
    const inLine = ahead(dir, process.pid, Date.now(), (need) => mayStart({ live: 0, ...at, needGb: need, pages: false }).ok)
    const s = inLine ? { ok: false, why: `${inLine} small runs are ahead in line` } : mayStart({ live: livePlaces(dir), ...at })
    cpu = !!s.cpu
    if (cpu) cpuSince ||= Date.now()
    if (s.ok) {
      writeFileSync(mine, `${cmd.join(' ').replace(/\s+/g, ' ').slice(0, 300)}\nasked ${needGb} GB in ${process.cwd()}\n`)
      if (livePlaces(dir) <= placesFor(at)) { leave(); break }
      unlinkSync(mine) // two took the last place at once: both step back and wait a different time
    } else if (told !== s.why.replace(/^\d+/, '')) { told = s.why.replace(/^\d+/, ''); console.error(`light-run: waiting, ${s.why}${inLine > 2 && !left ? '; with a large context do not wait: stop this one, start it again with --leave=LOG, commit, write LOG on the card and hand back' : ''}`) }
    if (Date.now() >= end) { leave(); console.error(`light-run: NOT STARTED after ${waitMin} min (${s.why || 'no place'}); neither green nor red`); return 75 }
    await sleep(RULE.pollMs + (process.pid % 7) * 700)
  }
  const aside = join(dir, `long-${process.pid}.txt`)
  let eye, eyes
  const step = setInterval(() => { if (existsSync(mine) && (first || longPlaces(dir) < RULE.maxLong)) try { renameSync(mine, aside); clearInterval(step); if (!first && !timed) eye?.aside() } catch { /* next time */ } }, longMs)
  step.unref()
  try {
    const code = await new Promise((done) => {
      const win = process.platform === 'win32'
      const q = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)
      const go = () => (win ? spawn(cmd.map(q).join(' '), { stdio: 'inherit', shell: true, windowsHide: true }) : spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' }))
      const child = first || timed ? go() : calmly(go)
      child.on('error', (e) => { console.error(`light-run: ${e.message}`); done(127) })
      child.on('exit', (code, sig) => done(code ?? (sig ? 143 : 1)))
      // Remembered at once, not at the end: a run that grows too big is often stopped from outside.
      try { appendFileSync(mine, `root ${child.pid}\n`) } catch { /* the other runs do not see this one */ }
      eye = watch({ root: child.pid, freeGb, list, set, booked: needGb, dir, held: () => slotHolder(join(home, 'gate-slots')), onPeak: (gb) => {
        if (gb > own) learn(peaks, key, { gb, asked: own })
        // For the queue's guard (heavy-run.cjs overBooked): it lets this run go first when it holds more than it asked for.
        for (const f of [mine, aside]) if (existsSync(f)) try { appendFileSync(f, `held ${gb.toFixed(2)} GB\n`); break } catch { /* moved just now: the next peak says it */ }
      } })
      eyes = setInterval(eye.look, watchMs)
      eyes.unref()
    })
    clearInterval(eyes)
    const peak = await eye.end(), gave = eye.gave(), next = askFor(own, { gb: peak }).toFixed(1)
    if (lot && peak > 0) learnList(peaks, lot, peak)
    if (gave) console.error(`light-run: GAVE WAY to the heavy queue: held ${gave.gb.toFixed(1)} GB, booked ${needGb.toFixed(1)} GB, ${gave.freeGb.toFixed(1)} GB free; neither green nor red; its next start asks for ${next} GB`)
    else if (peak > own) console.error(`light-run: held ${peak.toFixed(1)} GB, its own number is ${own.toFixed(1)}: the next start of this command asks for ${next} GB`)
    return gave ? GAVE_WAY : code
  } finally { clearInterval(step); for (const f of [mine, aside]) try { unlinkSync(f) } catch { /* already gone */ } }
}

/** --leave=LOG: the run goes on without the helper that started it. It writes LOG and then LOG.exit; left.txt names it, so that the coordinator's tick can say when it ended.
 * Why: a helper's short memory lasts 5 minutes; 448 calls of one night read a whole context again after a wait (221 USD of 3,411), and 2,800 more only looked
 * whether a run had ended (141 USD). A run in a helper's background also wakes that helper again, however large it is. */
export async function cli(args, { home = process.env.LIGHT_RUN_HOME || join(os.homedir(), '.claude'), script = fileURLToPath(import.meta.url), run = main } = {}) {
  const cut = args.indexOf('--'), at = args.findIndex((a, n) => (cut < 0 || n < cut) && a.startsWith('--leave='))
  const exitFile = process.env.LIGHT_RUN_EXIT
  if (at < 0) {
    delete process.env.LIGHT_RUN_EXIT // a run inside this run has its own end
    const code = await run(args, { left: !!exitFile })
    if (exitFile) writeFileSync(exitFile, String(code))
    return code
  }
  const log = resolve(args[at].slice(8)), rest = args.filter((_, n) => n !== at)
  if (cut < 0 || !log.endsWith('.log')) { console.error('light-run: --leave wants a path that ends in .log, and the command after --'); return 2 }
  if (!rest.some((a) => a.startsWith('--wait-min='))) rest.unshift('--wait-min=360')
  try { unlinkSync(`${log}.exit`) } catch { /* there was none */ }
  const out = openSync(log, 'w')
  const child = spawn(process.execPath, [script, ...rest], { detached: true, stdio: ['ignore', out, out], windowsHide: true, env: { ...process.env, LIGHT_RUN_EXIT: `${log}.exit` } })
  child.unref(); closeSync(out)
  mkdirSync(join(home, 'light-runs'), { recursive: true }); appendFileSync(join(home, 'light-runs', 'left.txt'), `${log}\n`)
  console.log(`light-run: goes on by itself (program ${child.pid}). Result: ${log}, its end ${log}.exit. Do not wait: commit, write this path on the card, hand back`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await cli(process.argv.slice(2))
