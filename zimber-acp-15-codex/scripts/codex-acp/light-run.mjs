// Small direct test runs outside the heavy queue: at most 3 at once on this PC, one per two cores with much free memory and a processor that is not full, 1 while the queue waits for memory, never into the memory a queued job or a paid live run needs.
// Usage: node light-run.mjs [--first] [--need-gb=1.5] [--wait-min=60] -- command args...
// --first: only for a round of finished plans on its way into the home branch; it goes before the end tests of single plans (measured: a round's
// record run stood behind 27 of them, and every one of those plans waited for that round).
//        node light-run.mjs --status   (one line for the self tick: how many run and wait; LOW LOAD when they wait beside free memory)
// Exit: the command's own code; 75 = it never started (not enough free memory or no place in time); 77 = it gave way to the heavy queue (see watch). Both are neither green nor red.
// Why: direct test runs of several helpers opened 89 test browsers (7 GB); the memory guard then stopped a paid live run.
// A run's memory need is measured, not guessed: a run that held more than it asked for asks for that at its next start (peaks.json beside the places).
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, renameSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPrograms, runsNow, treeOf } from './memory-holders.mjs'

/** The exit code of a run that gave way. */
export const GAVE_WAY = 77

// maxRoomy: with much free memory one run per two processor cores (six here), as long as roomyGb stays free after the start: that is the queue's smallest job and its reserve.
// maxWhileQueueWaits: with jobs waiting and none running, one light run at a time, so that memory can collect for the queue's next job. With three,
// each freed gigabyte went to the next small test and the queue stood still for an hour.
// busyShare: from this share of a busy processor on, more runs only make each other slower (measured: 10 GB free, 96% busy; about a third of the programs started then were waiting jobs that kept looking).
// jobReserveGb stays above the queue guard's own line: the guard stops its running build or test when less than 4 GiB is free.
// The watch on a running command: every watchMs a look at free memory (costs nothing). Its programs are measured (0.33 s of processor time) every calmMs; below lineGb
// every measureMs, and at once when free memory fell by another stepGb. lineGb: the queue's guard stops its job at the first look below 4 GiB. A look and
// a stop take about 3 s; in 99 of 100 such spans of a full night free memory fell by at most about 1 GB (measured over 15 minutes; the worst 4 s: 2 GB).
// giveMs: so long after one run gave way no other one does; Windows needs a while to clear the memory.
// margin: a command that held more than its own number is remembered, for keepDays, and asks for that and a tenth, up to maxLearntGb (more would never start here).
// Why: a run asked for 3 GB and held 14; free memory fell to 0.5 GB, the guard stopped three runs of others, and nobody was told.
export const RULE = { lineGb: 5, stepGb: 0.25, watchMs: 1000, measureMs: 30000, calmMs: 60000, giveMs: 15000, margin: 1.1, keepDays: 14, maxLearntGb: 6, secondLookMs: 20000, longMs: 300000, maxLong: 2, max: 3, maxWhileQueueWaits: 1, maxRoomy: Math.max(3, Math.floor(os.cpus().length / 2)), staleWaitMin: 30, roomyGb: 6.5, busyShare: 0.85, reserveGb: 3, jobReserveGb: 4.5, liveReserveGb: 6, pollMs: 10000 }

/** May a run start now? Pure: free memory in GB, the need, live light runs, what holds the heavy slot ('build' = an app build, 'live' = a live run or walk, 'job' = a test, '' = nothing), tickets waiting in the queue. */
export const placesFor = ({ slot = '', waiting = 0, freeGb = 0, needGb = 0, busy = 0 }) =>
  slot !== 'live' && busy < RULE.busyShare && freeGb - needGb >= RULE.roomyGb ? RULE.maxRoomy : !slot && waiting > 0 ? RULE.maxWhileQueueWaits : RULE.max
export function mayStart({ freeGb, needGb, live, slot = '', waiting = 0, busy = 0 }) {
  if (slot === 'build') return { ok: false, why: 'an app build runs' }
  const max = placesFor({ slot, waiting, freeGb, needGb, busy })
  if (live >= max) return { ok: false, why: `${live} light runs are already going (limit ${max}${max < RULE.max ? ' while the queue waits for memory' : ''})` }
  const keep = slot === 'live' ? RULE.liveReserveGb : slot ? RULE.jobReserveGb : RULE.reserveGb
  if (freeGb < keep + needGb) return { ok: false, why: `${freeGb.toFixed(1)} GB free, ${(keep + needGb).toFixed(1)} needed${slot === 'live' ? ' while a live run or walk runs' : slot ? ' while a queued job runs' : ''}` }
  return { ok: true, why: '' }
}

/** An app build lasts a few minutes and needs all the memory it can get: while it holds a slot no small run starts, --first included; those that run stay.
 * Why: an app build had 12.1 GB free at its start and was stopped below 4 two minutes later, because small runs started beside it; the third that night. */
export const isBuild = (ownerText) => /^\S*-walk-build-|[\s=]--(?:walk-build|landing-build|experimental-build-mode)\b|\bnext build\b|\bnpm(?:\.cmd)? run build\b/.test(ownerText)
export const isLive = (ownerText) => /signed-in-walk|--next-start|-walk/i.test(ownerText)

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
 * and the long ones took under one of 12 cores. Their memory is seen by every start (free memory is looked at each time). */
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
    let seen = 0, need = 0, first = 0
    try { [seen, need, first] = readFileSync(join(dir, f), 'utf8').split(' ').map(Number) } catch { continue }
    if (!(now - seen <= STALE_MS) || !alive(Number(m[2]))) { try { unlinkSync(join(dir, f)) } catch { /* taken away already */ } continue }
    all.push({ at: Number(m[1]), pid: Number(m[2]), need: need || 0, first: first === 1 })
  }
  const me = all.find((w) => w.pid === pid)
  return me ? all.filter((w) => (w.first === me.first ? w.at < me.at || (w.at === me.at && w.pid < pid) : w.first) && (w.need <= me.need || (now - w.at > BIG_WAIT_MS && fits(w.need)))).length : 0
}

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
  const all = Object.fromEntries(Object.entries(readPeaks(file)).filter(([, e]) => now - Date.parse(e.at) <= RULE.keepDays * DAY))
  if (!(all[key]?.gb >= gb)) all[key] = { gb: Math.round(gb * 100) / 100, asked, at: new Date(now).toISOString() }
  const beside = `${file}.${process.pid}.tmp`
  try { writeFileSync(beside, `${JSON.stringify(all, null, 1)}\n`); renameSync(beside, file) } catch { try { unlinkSync(beside) } catch { /* never written */ } }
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
 * (measured: 352 of 372 browsers had ended and still held memory, because Windows found no processor time to clear them). */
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
  if (ages.length && next.ok && longest > 2 && !moved) return `LOW LOAD: small runs wait beside free memory; the line does not move, look at its first waiter\nsmall runs: ${line}`
  if (longest > RULE.staleWaitMin && slot !== 'live') return `HIGH LOAD: small runs wait over ${RULE.staleWaitMin} min; group test files into one run, start no new builder\nsmall runs: ${line}; ${next.why || 'free'}`
  return `small runs: ${line}`
}

export async function main(argv, { home = process.env.LIGHT_RUN_HOME || join(os.homedir(), '.claude'), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), freeGb = () => os.freemem() / 2 ** 30, look = cpuLook, longMs = RULE.longMs, watchMs = RULE.watchMs, list = readPrograms } = {}) {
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
  let needGb = 1.5, waitMin = 60, first = 0
  for (const o of opts) {
    if (o === '--first') { first = 1; continue }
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
  const peaks = join(dir, 'peaks.json'), key = commandKey(cmd, process.cwd()), own = needGb, seen = learnt(peaks, key)
  needGb = askFor(own, seen)
  if (needGb > own) console.error(`light-run: asks for ${needGb.toFixed(1)} GB, not ${own.toFixed(1)}: this command held ${seen.gb.toFixed(1)} GB on ${seen.at.slice(0, 10)}`)
  const end = Date.now() + waitMin * 60000, turn = join(dir, `${Date.now()}-${process.pid}.wait`)
  const leave = () => { try { unlinkSync(turn) } catch { /* already gone */ } }
  for (let told = ''; ;) {
    const gate = join(home, 'gate-slots'), at = { slot: slotHolder(gate), waiting: queueLength(gate), freeGb: freeGb(), needGb, busy: busyNow() }
    writeFileSync(turn, `${Date.now()} ${needGb} ${first}`)
    const inLine = ahead(dir, process.pid, Date.now(), (need) => mayStart({ live: 0, ...at, needGb: need }).ok)
    const s = inLine ? { ok: false, why: `${inLine} small runs are ahead in line` } : mayStart({ live: livePlaces(dir), ...at })
    if (s.ok) {
      writeFileSync(mine, `${cmd.join(' ').replace(/\s+/g, ' ').slice(0, 300)}\nasked ${needGb} GB in ${process.cwd()}\n`)
      if (livePlaces(dir) <= placesFor(at)) { leave(); break }
      unlinkSync(mine) // two took the last place at once: both step back and wait a different time
    } else if (told !== s.why.replace(/^\d+/, '')) { told = s.why.replace(/^\d+/, ''); console.error(`light-run: waiting, ${s.why}`) }
    if (Date.now() >= end) { leave(); console.error(`light-run: NOT STARTED after ${waitMin} min (${s.why || 'no place'}); neither green nor red`); return 75 }
    await sleep(RULE.pollMs + (process.pid % 7) * 700)
  }
  const aside = join(dir, `long-${process.pid}.txt`)
  let eye, eyes
  const step = setInterval(() => { if (existsSync(mine) && longPlaces(dir) < RULE.maxLong) try { renameSync(mine, aside); clearInterval(step); eye?.aside() } catch { /* next time */ } }, longMs)
  step.unref()
  try {
    const code = await new Promise((done) => {
      const win = process.platform === 'win32'
      const q = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)
      const child = win ? spawn(cmd.map(q).join(' '), { stdio: 'inherit', shell: true }) : spawn(cmd[0], cmd.slice(1), { stdio: 'inherit' })
      child.on('error', (e) => { console.error(`light-run: ${e.message}`); done(127) })
      child.on('exit', (code, sig) => done(code ?? (sig ? 143 : 1)))
      // Remembered at once, not at the end: a run that grows too big is often stopped from outside.
      try { appendFileSync(mine, `root ${child.pid}\n`) } catch { /* the other runs do not see this one */ }
      eye = watch({ root: child.pid, freeGb, list, booked: needGb, dir, held: () => slotHolder(join(home, 'gate-slots')), onPeak: (gb) => { if (gb > own) learn(peaks, key, { gb, asked: own }) } })
      eyes = setInterval(eye.look, watchMs)
      eyes.unref()
    })
    clearInterval(eyes)
    const peak = await eye.end(), gave = eye.gave(), next = askFor(own, { gb: peak }).toFixed(1)
    if (gave) console.error(`light-run: GAVE WAY to the heavy queue: held ${gave.gb.toFixed(1)} GB, booked ${needGb.toFixed(1)} GB, ${gave.freeGb.toFixed(1)} GB free; neither green nor red; its next start asks for ${next} GB`)
    else if (peak > own) console.error(`light-run: held ${peak.toFixed(1)} GB, its own number is ${own.toFixed(1)}: the next start of this command asks for ${next} GB`)
    return gave ? GAVE_WAY : code
  } finally { clearInterval(step); for (const f of [mine, aside]) try { unlinkSync(f) } catch { /* already gone */ } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2))
