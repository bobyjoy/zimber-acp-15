import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { calmly, learnList, listHeld, listOf, buildInLine, ahead, cli, askFor, busyBetween, commandKey, furthest, GAVE_WAY, isBuild, isLive, learn, learnt, livePlaces, longPlaces, lower, main, mayStart, named, queueLength, RULE, sameRun, slotHolder, status, watch } from './light-run.mjs'

const home = () => mkdtempSync(join(os.tmpdir(), 'light-run-'))
const nosleep = async () => {}

test('l1: memory for the queue is kept: more while a queued job runs, most while a live run goes', () => {
  assert.equal(mayStart({ freeGb: 5, needGb: 1.5, live: 0 }).ok, true)
  assert.equal(mayStart({ freeGb: 4, needGb: 1.5, live: 0 }).ok, false)
  assert.equal(mayStart({ freeGb: 5.8, needGb: 1.5, live: 0, slot: 'job' }).ok, false)
  assert.equal(mayStart({ freeGb: 6.1, needGb: 1.5, live: 0, slot: 'job' }).ok, true)
  assert.equal(mayStart({ freeGb: 7, needGb: 1.5, live: 0, slot: 'live' }).ok, false)
  assert.equal(mayStart({ freeGb: 7, needGb: 1.5, live: RULE.max }).ok, false)
  assert.equal(mayStart({ freeGb: 20, needGb: 1.5, live: RULE.maxRoomy }).ok, false)
  assert.ok(RULE.jobReserveGb > 4, 'the queue guard stops its job below 4 GiB free')
})
test('l7: while the queue waits and nothing runs in it, one light run at a time', () => {
  assert.equal(mayStart({ freeGb: 7, needGb: 1.5, live: 0, waiting: 5 }).ok, true)
  assert.equal(mayStart({ freeGb: 7, needGb: 1.5, live: 1, waiting: 5 }).ok, false)
  assert.equal(mayStart({ freeGb: 7, needGb: 1.5, live: 1, waiting: 5, slot: 'job' }).ok, true)
  assert.equal(mayStart({ freeGb: 7, needGb: 1.5, live: 1, waiting: 0 }).ok, true)
  const g = home()
  assert.equal(queueLength(g), 0)
  mkdirSync(join(g, 'queue')); writeFileSync(join(g, 'queue', '1798045000-101-walk-39384'), ''); writeFileSync(join(g, 'queue', '1798045000-101-walk-39384.bid.json'), '')
  assert.equal(queueLength(g), 1)
})
test('l10: the watch line tells of a line that stands beside free memory, and of long waits', () => {
  assert.match(status({ running: 1, ages: [12, 3], freeGb: 10 }), /^LOW LOAD: small runs wait beside free memory/)
  assert.match(status({ running: 3, ages: [41], freeGb: 5, slot: 'job' }), /^HIGH LOAD: small runs wait over 30 min/)
  assert.match(status({ running: 3, ages: [41], freeGb: 5, slot: 'live' }), /^small runs:/, 'a paid live run may hold them')
  assert.match(status({ running: 3, ages: [1], freeGb: 10 }), /^small runs: 3 run, 1 wait/)
  assert.match(status({ running: 0, ages: [], freeGb: 10 }), /^small runs: 0 run, 0 wait/)
  for (const slot of ['', 'job']) {
    // The watch wakes on a line it has not seen: the numbers that move stand on a second line.
    const at = (ages, freeGb) => status({ running: slot ? 3 : 1, ages, freeGb, slot }).split('\n'), a = at([41], slot ? 5 : 10), b = at([44, 50, 3], slot ? 5.4 : 9)
    assert.equal(a.length, 2); assert.match(a[0], /^(HIGH|LOW) LOAD: /); assert.equal(a[0], b[0])
    assert.match(a[1], /^small runs: \d run, 1 wait, the longest 41 min/); assert.notEqual(a[1], b[1])
  }
})
test('l9: with much free memory six run at once, and the room of the next queued job stays free', () => {
  assert.equal(mayStart({ freeGb: 10, needGb: 1.5, live: 4, waiting: 7 }).ok, true)
  assert.equal(mayStart({ freeGb: 7.9, needGb: 1.5, live: 4, slot: 'job' }).ok, false)
  assert.equal(mayStart({ freeGb: 20, needGb: 1.5, live: 4, slot: 'live' }).ok, false, 'a paid live run keeps the old limit')
})
test('l11: a full processor keeps the limit at three, and the watch names it instead of calling the memory unused', () => {
  assert.equal(mayStart({ freeGb: 10, needGb: 1.5, live: 3, waiting: 7, slot: 'job', busy: 0.96 }).ok, false)
  assert.equal(mayStart({ freeGb: 10, needGb: 1.5, live: 3, waiting: 7, slot: 'job', busy: 0.5 }).ok, true)
  assert.match(status({ running: 3, ages: [12], freeGb: 10, slot: 'job', busy: 0.96 }), /^small runs: 3 run, 1 wait.*processor 96% busy/)
  assert.equal(busyBetween({ all: 100, idle: 50 }, { all: 200, idle: 75 }), 0.75)
  assert.equal(busyBetween({ all: 100, idle: 50 }, { all: 100, idle: 50 }), 0)
})
test('l12: the watch looks twice before it says the line stands: a line that lost a waiter moves', async () => {
  const run = async (between) => {
    const h = home(), d = join(h, 'light-runs'), said = [], log = console.log
    mkdirSync(d, { recursive: true })
    const waiter = join(d, `${Date.now() - 600000}-${process.ppid}.wait`)
    writeFileSync(waiter, String(Date.now()))
    let sleeps = 0
    console.log = (l) => said.push(l)
    try { await main(['--status'], { home: h, freeGb: () => 10, look: () => ({ all: 0, idle: 0 }), sleep: async () => { if (++sleeps === 2) between(waiter, d) } }) } finally { console.log = log }
    return said[0]
  }
  assert.match(await run(() => {}), /^LOW LOAD/)
  assert.match(await run((w, d) => { rmSync(w); writeFileSync(join(d, `${Date.now() - 500000}-${process.ppid}.wait`), String(Date.now())) }), /^small runs: 0 run, 1 wait/)
})
test('l8: first come, first served; an ended or silent waiter is passed', () => {
  const d = home(), now = Date.now(), me = process.pid
  assert.equal(ahead(d, me, now), 0)
  writeFileSync(join(d, `${now - 1000}-${me}.wait`), String(now))
  assert.equal(ahead(d, me, now), 0)
  writeFileSync(join(d, `${now - 9000}-${process.ppid}.wait`), String(now))
  assert.equal(ahead(d, me, now), 1)
  writeFileSync(join(d, `${now - 8000}-999999.wait`), String(now))
  assert.equal(ahead(d, me, now), 1, 'the program 999999 has ended')
  writeFileSync(join(d, `${now - 9000}-${process.ppid}.wait`), String(now - 200000))
  assert.equal(ahead(d, me, now), 0, 'no sign of life for over 90 seconds')
  writeFileSync(join(d, `${now - 9000}-${process.ppid}.wait`), `${now} 4.3`)
  writeFileSync(join(d, `${now - 1000}-${me}.wait`), `${now} 1.5`)
  assert.equal(ahead(d, me, now), 0, 'a smaller run passes a bigger one at first')
  writeFileSync(join(d, `${now - 1300000}-${process.ppid}.wait`), `${now} 4.3`)
  assert.equal(ahead(d, me, now), 1, 'after 20 minutes the bigger one is next')
  assert.equal(ahead(d, me, now, (need) => need < 4), 0, 'but it never holds the line while it does not fit')
  writeFileSync(join(d, `${now - 9000}-${process.ppid}.wait`), `${now} 1.5 0`)
  writeFileSync(join(d, `${now - 1000}-${me}.wait`), `${now} 1.5 1`)
  unlinkSync(join(d, `${now - 1300000}-${process.ppid}.wait`))
  assert.equal(ahead(d, me, now), 0, 'a round on its way into the home branch goes before single plans')
  writeFileSync(join(d, `${now - 9000}-${process.ppid}.wait`), `${now} 1.5 1`)
  assert.equal(ahead(d, me, now), 1, 'two rounds: first come, first served')
  writeFileSync(join(d, `${now - 500}-${process.ppid}.wait`), `${now} 1.5 1`); unlinkSync(join(d, `${now - 9000}-${process.ppid}.wait`)); writeFileSync(join(d, `${now - 1000}-${me}.wait`), `${now} 1.5 0`)
  assert.equal(ahead(d, me, now), 1, 'a single plan lets a later round pass')
  assert.equal(livePlaces(d), 0, 'a waiter holds no place')
})
test('l6: the heavy slot says what holds it', () => {
  const g = home()
  assert.equal(slotHolder(g), '')
  mkdirSync(join(g, 'slot-1')); writeFileSync(join(g, 'slot-1', 'owner'), '104-unit-suite cmd=npx.cmd vitest run')
  assert.equal(slotHolder(g), 'job')
  mkdirSync(join(g, 'slot-2')); writeFileSync(join(g, 'slot-2', 'owner'), '102-03-walk-start cmd=--next-start bash')
  assert.equal(slotHolder(g), 'live')
  mkdirSync(join(g, 'slot-3')); writeFileSync(join(g, 'slot-3', 'owner'), '104-unit-suite cmd=npx.cmd vitest run')
  assert.equal(slotHolder(g), 'live', 'a test beside a walk leaves it a walk')
  const build = (pid) => writeFileSync(join(g, 'slot-4', 'owner'), `101-walk-build-1a2b3c4d5e-c5f0d835 pid=24213 winpid=${pid} start=2026-12-23T20:53:36Z cwd=/c/x cmd=--walk-build node node_modules/next/dist/bin/next build --experimental-build-mode compile`)
  mkdirSync(join(g, 'slot-4')); build(process.pid)
  assert.equal(slotHolder(g), 'build', 'a build beside a walk counts as a build')
  build(999999)
  assert.equal(slotHolder(g), 'live', 'the program of the build has ended: its slot holds nothing back')
  mkdirSync(join(g, 'queue')); writeFileSync(join(g, 'queue', '1798051028122828000-30568'), '101-walk-build-1a2b3c4d5e-c5f0d835 cmd=--walk-build')
  assert.equal(slotHolder(g), 'live', 'a build that only waits holds nothing back')
})
test('l21: beside an app build no small run starts, whatever is free; the watch says what they wait for', async () => {
  for (const o of ['101-walk-build-1a2b3c4d5e-c5f0d835 pid=1 cmd=--walk-build node x', '103-split-a1b2c3d4e5 pid=1 cmd=node --max-old-space-size=12288 node_modules/next/dist/bin/next build --experimental-build-mode generate', 'x pid=1 cmd=--landing-build x', 'x pid=1 cmd=npm run build']) assert.equal(isBuild(o), true, o)
  for (const o of ['102-03-walk-start pid=1 cmd=--next-start bash', '102-walk-a1b2c3d4e5-0a1b2c3d pid=1 cmd=--next-start bash', '104-unit-suite cmd=npx.cmd vitest run src/next/a-walk-build-b.test.ts src/build-generate.test.ts']) assert.equal(isBuild(o), false, o)
  assert.deepEqual(mayStart({ freeGb: 30, needGb: 0.5, live: 0, slot: 'build' }), { ok: false, why: 'an app build runs' })
  const h = home(), said = [], log = console.error, out = join(h, 'ran')
  mkdirSync(join(h, 'gate-slots', 'slot-1'), { recursive: true }); writeFileSync(join(h, 'gate-slots', 'slot-1', 'owner'), `101-walk-build-1a2b3c4d5e-c5f0d835 pid=1 winpid=${process.pid} cmd=--walk-build node x`)
  console.error = (l) => said.push(l)
  try { assert.equal(await main(['--first', '--wait-min=0', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(out)},'x')`], { home: h, sleep: nosleep, freeGb: () => 30 }), 75) } finally { console.error = log }
  assert.match(said.join('\n'), /NOT STARTED after 0 min \(an app build runs\)/)
  assert.equal(readdirSync(h).includes('ran'), false)
  assert.match(status({ running: 1, ages: [12, 41], freeGb: 20, slot: 'build' }), /^small runs: 1 run, 2 wait, .*; waits for the app build$/, 'no alarm: a build is short')
})
test('l2: a walk or live run is known by its owner line; a test run is not', () => {
  assert.equal(isLive('102-03-walk-start pid=1 cmd=--next-start bash'), true)
  assert.equal(isLive('104-unit-suite cmd=npx.cmd vitest run'), false)
  // acp.52: a walk that buys nothing leaves the small runs the same room as a queued test, not a live run's.
  assert.equal(isLive('702-walk-0123 pid=1 cmd=--next-start --free-look bash --noprofile --norc -i'), false)
})
test('l3: the command runs with its own exit code and gives its place back', async () => {
  const h = home()
  assert.equal(await main(['--', process.execPath, '-e', 'process.exit(7)'], { home: h, sleep: nosleep, freeGb: () => 30 }), 7)
  assert.deepEqual(readdirSync(join(h, 'light-runs')), [])
})
test('l4: no memory in time answers 75 and never starts the command', async () => {
  const h = home(), out = join(h, 'ran')
  assert.equal(await main(['--wait-min=0', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(out)},'x')`], { home: h, sleep: nosleep, freeGb: () => 1 }), 75)
  assert.equal(readdirSync(h).includes('ran'), false)
})
test('l5: the place of an ended program is given back; an unknown option is refused', async () => {
  const h = home(), d = join(h, 'light-runs')
  mkdirSync(d); writeFileSync(join(d, '999999.txt'), ''); writeFileSync(join(d, `${process.pid}.txt`), '')
  assert.equal(livePlaces(d), 1)
  assert.equal(await main(['--fast', '--', 'x'], { home: h }), 2)
})
test('l13: a run that lasts long gives its place back to the short ones, at most three at a time; a landing round always', async () => {
  const h = home(), d = join(h, 'light-runs'), code = "setTimeout(() => {}, 1500)"
  const run = main(['--', process.execPath, '-e', code], { home: h, sleep: nosleep, freeGb: () => 30, longMs: 300 })
  await new Promise((r) => setTimeout(r, 150)); assert.equal(livePlaces(d), 1); assert.equal(longPlaces(d), 0)
  await new Promise((r) => setTimeout(r, 700)); assert.equal(livePlaces(d), 0); assert.equal(longPlaces(d), 1)
  assert.equal(await run, 0)
  assert.deepEqual(readdirSync(d), [])
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 9000)'], { stdio: 'ignore' })
  for (const pid of [process.pid, process.ppid, other.pid]) writeFileSync(join(d, `long-${pid}.txt`), '')
  const third = main(['--', process.execPath, '-e', code], { home: h, sleep: nosleep, freeGb: () => 30, longMs: 300 })
  await new Promise((r) => setTimeout(r, 900)); assert.equal(livePlaces(d), 1, 'three long runs are the limit')
  assert.equal(await third, 0)
  const landing = main(['--first', '--', process.execPath, '-e', code], { home: h, sleep: nosleep, freeGb: () => 30, longMs: 300 })
  await new Promise((r) => setTimeout(r, 900)); assert.equal(livePlaces(d), 0, 'a landing round never holds a short place for long')
  assert.equal(await landing, 0); other.kill()
  assert.match(status({ running: 3, long: 2, ages: [1], freeGb: 10 }), /^small runs: 3 \+ 2 long run, 1 wait/)
})
test('l28: the same command of the same folder does not wait twice; another folder or another command may', async () => {
  const h = home(), d = join(h, 'light-runs'), cmd = ['--', process.execPath, '-e', '0']
  mkdirSync(d)
  const wait = join(d, `1-${process.ppid}.wait`), put = (mark) => writeFileSync(wait, `${Date.now()} 1.5 0 ${mark}`)
  put(sameRun(cmd.slice(1), process.cwd()))
  assert.equal(await main(cmd, { home: h, sleep: nosleep, freeGb: () => 30 }), 75)
  assert.deepEqual(readdirSync(d), [`1-${process.ppid}.wait`], 'the one that waits stays')
  for (const mark of [sameRun(cmd.slice(1), 'C:/work/other'), sameRun([process.execPath, '-e', '1'], process.cwd())]) {
    put(mark); unlinkSync(wait) // it got its place meanwhile
    put(mark); assert.notEqual(mark, sameRun(cmd.slice(1), process.cwd()))
  }
  unlinkSync(wait)
  assert.equal(await main(cmd, { home: h, sleep: nosleep, freeGb: () => 30 }), 0)
})
test('l29: while the line is long one folder waits with one run; a landing round is free of it', async () => {
  const h = home(), d = join(h, 'light-runs'), cmd = ['--', process.execPath, '-e', '0'], here = process.cwd()
  mkdirSync(d)
  const fill = (n, folder) => { for (const f of readdirSync(d)) if (f.endsWith('.wait')) unlinkSync(join(d, f))
    for (let i = 0; i < n; i++) writeFileSync(join(d, `${Date.now() + 1e6 + i}-${process.ppid}.wait`), `${Date.now()} 9 0 other${i} ${sameRun([], i ? 'C:/work/x' + i : folder)}`) }
  const opts = { home: h, sleep: nosleep, freeGb: () => 30 }
  fill(RULE.longLine + 1, here)
  assert.equal(await main(cmd, opts), 75)
  assert.equal(await main(['--first', ...cmd], opts), 0, 'a landing round')
  fill(RULE.longLine + 1, 'C:/work/x0')
  assert.equal(await main(cmd, opts), 0, 'this folder had none in line')
  fill(3, here)
  assert.equal(await main(cmd, opts), 0, 'a short line')
})
test('l14: an emptied packages folder starts nothing and is neither green nor red', async () => {
  const h = home(), here = process.cwd(), tree = home()
  mkdirSync(join(tree, 'node_modules'))
  process.chdir(tree)
  try { assert.equal(await main(['--', process.execPath, '-e', '0'], { home: h, sleep: nosleep, freeGb: () => 30 }), 75) } finally { process.chdir(here) }
})

const p = (pid, ppid, at, gb, ended = false) => ({ pid, ppid, at, gb, name: 'x', ended })
test('l15: one command has one name in every tree; another command has another', () => {
  const key = (tree, file) => commandKey(['npm', 'test', '--prefix', 'packages/tool', '--', file], tree)
  assert.equal(key('C:/work/tree-a', 'test/one.test.mjs'), key('C:/work/tree-b', 'test/one.test.mjs'))
  assert.notEqual(key('C:/work/tree-a', 'test/one.test.mjs'), key('C:/work/tree-a', 'test/two.test.mjs'))
  assert.equal(key('C:/work/tree-a', 'C:\\work\\tree-a\\test\\one.test.mjs'), key('C:/work/tree-b', 'test/one.test.mjs'))
  assert.equal(commandKey(['C:\\Program Files\\nodejs\\node.exe', 'C:/My Work/main/scripts/x.mjs', '--out=C:/Users/x/AppData/Local/Temp/run-AbC123', '--label=105-a1b2c3d4e5-1798055679514'], 'C:/work/a'),
    'node.exe x.mjs --out=* --label=105-*-*')
  assert.equal(commandKey(['bash', '-c', 'cd /c/work/tree-a && node "D:/My Work/scripts/x.mjs" D:/other/y.mjs src/a.ts'], 'C:/work/tree-a'), 'bash -c cd . && node "x.mjs" y.mjs src/a.ts')
  const long = (n) => commandKey(['npx', ...Array.from({ length: 60 }, (_, i) => 'src/file-' + i + '.test.ts'), n], '')
  assert.ok(long('a').length <= 200); assert.notEqual(long('a'), long('b'))
})
test('l16: a measured peak is kept for 14 days, the larger one wins, and no half file is left', () => {
  const dir = home(), file = join(dir, 'peaks.json'), day = 86400000, now = Date.parse('2026-12-23T20:00:00Z')
  assert.equal(learnt(file, 'a', now), undefined)
  learn(file, 'a', { gb: 10.123, asked: 3 }, now)
  assert.deepEqual(learnt(file, 'a', now + 13 * day), { gb: 10.12, asked: 3, at: '2026-12-23T20:00:00.000Z' })
  assert.equal(learnt(file, 'a', now + 15 * day), undefined)
  learn(file, 'a', { gb: 5, asked: 3 }, now + day)
  assert.equal(learnt(file, 'a', now + day).gb, 10.12)
  learn(file, 'b', { gb: 5, asked: 3 }, now + 15 * day)
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8'))), ['b'], 'old entries go')
  writeFileSync(file, '{ half'); assert.equal(learnt(file, 'b', now), undefined)
  learn(file, 'c', { gb: 5, asked: 3 }, now)
  assert.deepEqual(readdirSync(dir), ['peaks.json'])
})
test('l17: the next start asks for the larger number, as far as it can still start', () => {
  assert.equal(askFor(3, undefined), 3)
  assert.equal(askFor(3, { gb: 4 }).toFixed(1), '4.4', 'the measured peak and a tenth')
  assert.equal(askFor(3, { gb: 2.8 }).toFixed(2), '3.08')
  assert.equal(askFor(3, { gb: 2 }), 3)
  assert.equal(askFor(3, { gb: 14 }), RULE.maxLearntGb)
  assert.equal(askFor(8, { gb: 14 }), 8, 'its own number is never cut')
})
test('l18: the programs of a run are measured only when memory is short, and at most every 30 seconds', async () => {
  let free = 9, t = 0, lists = 0, rows = [p(5, 1, 10, 0.5), p(6, 5, 11, 2), p(7, 1, 12, 9)]
  const seen = [], w = watch({ root: 5, freeGb: () => free, now: () => t, list: async () => { lists += 1; return rows }, onPeak: (gb) => seen.push(gb), set: () => assert.fail('no program is slowed before the run is a long one') })
  await w.look(); assert.equal(lists, 0)
  free = 2.9; await w.look(); assert.equal(lists, 1)
  t = 29000; await w.look(); assert.equal(lists, 1)
  t = 31000; rows = [p(5, 1, 10, 0.5), p(6, 5, 11, 1)]; await w.look(); assert.equal(lists, 2)
  t = 62000; rows = [p(5, 1, 10, 0.5), p(8, 6, 40, 7)]; await w.look()
  assert.deepEqual(seen, [2.5, 7.5], 'the peak, with a browser whose test program has ended')
  assert.equal(await w.end(), 7.5)
  const deaf = watch({ root: 5, freeGb: () => 1, now: () => t, list: async () => { throw new Error('no list') } })
  await deaf.look(); assert.equal(await deaf.end(), 0)
})
test('l31: a landing round keeps its processor share when it becomes a long run; any other run is lowered', async () => {
  const lowered = async (flags) => {
    const h = mkdtempSync(join(os.tmpdir(), 'light28-')), slowed = [], me = { pid: 0 }
    const list = async () => { const f = readdirSync(join(h, 'light-runs')).map((n) => readFileSync(join(h, 'light-runs', n), 'utf8')).join(' '); me.pid = Number(/root (\d+)/.exec(f)?.[1] ?? 0); return me.pid ? [p(me.pid, process.pid, Date.now(), 0.1)] : [] }
    await main([...flags, '--', process.execPath, '-e', 'setTimeout(() => {}, 1500)'], { home: h, sleep: nosleep, freeGb: () => 30, longMs: 200, list, set: (pid) => slowed.push(pid) })
    return slowed.length
  }
  assert.equal(await lowered(['--first']), 0)
  assert.equal(await lowered(['--timed']), 0)
  assert.ok(await lowered([]) >= 1)
})
test('l38: a small run and all it starts get less of the processor from the first moment; a landing round and a check with a time limit keep theirs', async () => {
  const normal = os.constants.priority.PRIORITY_NORMAL, below = os.constants.priority.PRIORITY_BELOW_NORMAL, was = os.getPriority()
  const code = "const n=require('os').getPriority(),{execFileSync}=require('child_process');require('fs').writeFileSync(process.argv[1],n+' '+execFileSync(process.execPath,['-p','os.getPriority()'],{env:{}}))"
  const got = async (flags) => {
    const h = mkdtempSync(join(os.tmpdir(), 'light38-')), out = join(h, 'said')
    assert.equal(await main([...flags, '--', process.execPath, '-e', code, out], { home: h, sleep: nosleep, freeGb: () => 30 }), 0)
    return readFileSync(out, 'utf8').trim().split(' ').map(Number)
  }
  os.setPriority(normal) // this file itself may run in the small line
  try {
    assert.deepEqual(await got([]), [below, below])
    assert.equal(os.getPriority(), normal, 'the run that watches goes back at once')
    assert.deepEqual(await got(['--first']), [normal, normal])
    assert.deepEqual(await got(['--timed']), [normal, normal])
    assert.throws(() => calmly(() => { throw new Error('no start') }), /no start/)
    assert.equal(os.getPriority(), normal)
  } finally { os.setPriority(was) }
  const set = []
  calmly(() => {}, { get: () => os.constants.priority.PRIORITY_LOW, set: (...a) => set.push(a) })
  assert.deepEqual(set, [], 'never higher than it was')
})
test('l19: a run that became a long one leaves the processor to others: its own living programs only, once', async () => {
  let t = 0
  const slowed = [], rows = [p(5, 1, 10, 0.5), p(6, 5, 11, 1), p(9, 5, 12, 1, true), p(7, 1, 12, 9), p(process.pid, 1, 1, 1)]
  const w = watch({ root: 5, freeGb: () => 20, now: () => t, list: async () => rows, set: (pid, level) => { if (pid === 5) throw new Error('ended'); slowed.push([pid, level]) } })
  await w.aside(); assert.deepEqual(slowed, [[6, os.constants.priority.PRIORITY_BELOW_NORMAL]])
  t = 60000; await w.look(); assert.equal(slowed.length, 1)
  assert.equal(lower([1, 2, 3], (pid) => { if (pid === 2) throw new Error('not ours') }), 2)
})
test('l20: a real run over its number is remembered while it still runs, and its next start asks for more', async () => {
  const h = home(), file = join(h, 'light-runs', 'peaks.json'), said = [], log = console.error
  // The child waits for the record itself (two minutes at most): on a full processor the list of programs takes long.
  const cmd = [process.execPath, '-e', 'const b=Buffer.alloc(2e8,1),e=Date.now()+12e4;const i=setInterval(()=>{if(require("fs").existsSync(process.argv[1])||Date.now()>e){clearInterval(i);process.exit(b[0]+2)}},200)', file]
  let looks = 0
  const run = () => main(['--need-gb=0.1', '--', ...cmd], { home: h, sleep: nosleep, freeGb: () => (looks++ ? 2 : 30), watchMs: 200 }), places = []
  const spy = setInterval(() => { try { places.push(readFileSync(join(h, 'light-runs', `${process.pid}.txt`), 'utf8')) } catch { /* not there now */ } }, 20)
  console.error = (l) => said.push(l)
  try {
    assert.equal(await run(), 3)
    assert.equal(existsSync(file), true)
    looks = 0; assert.equal(await run(), 3)
  } finally { console.error = log; clearInterval(spy) }
  const [entry] = Object.values(JSON.parse(readFileSync(file, 'utf8')))
  assert.ok(entry.gb >= 0.19 && entry.gb < 2 && entry.asked === 0.1, JSON.stringify(entry))
  assert.ok(places.some((p) => /^held 0\.\d\d GB$/m.test(p)), 'the queue\'s guard reads it in the place file')
  assert.match(said[0], /^light-run: held 0\.\d GB, its own number is 0\.1: the next start of this command asks for 0\.\d GB$/)
  assert.match(said[1], /^light-run: asks for 0\.\d GB, not 0\.1: this command held 0\.\d GB on 20\d\d-/)
})
test('l37: a new list of test files asks for what lists of its size held, the middle of the last five; a smaller size counts when there is none, a larger never', () => {
  const file = join(home(), 'peaks.json'), now = Date.parse('2026-12-24T20:00:00Z')
  const cmd = (n, more = []) => ['npx', 'vitest', 'run', '--config', 'vitest.billing.config.ts', ...Array.from({ length: n }, (_, i) => `src/lib/b${i}.test.ts`), ...more]
  for (const gb of [2.9, 1.7, 5, 2.4, 2.8, 2.6]) learnList(file, listOf(cmd(4)), gb, now)
  const held = (c) => listHeld(file, listOf(c), now)?.gb
  assert.deepEqual([held(cmd(7)), held(cmd(20)), held(cmd(3)), held(cmd(5, ['--maxWorkers=1']))], [2.6, 2.6, undefined, undefined])
  assert.equal(listOf(['node', '--test', 'a.test.mjs']), undefined)
  assert.equal(listHeld(file, listOf(cmd(4)), now + 15 * 86400000), undefined, 'kept 14 days')
})
test('l22: of the runs over their booking the furthest one gives way; a run inside its booking never does', () => {
  assert.equal(furthest([{ pid: 1, askedGb: 3, gb: 3 }, { pid: 2, askedGb: 1.5, gb: 0.4 }, { pid: 3, askedGb: undefined, gb: 9 }]), undefined)
  assert.equal(furthest([{ pid: 1, askedGb: 3, gb: 4 }, { pid: 2, askedGb: 1.5, gb: 3 }, { pid: 3, askedGb: 6, gb: 6 }]).pid, 2)
  assert.equal(furthest([{ pid: 8, askedGb: 1, gb: 2 }, { pid: 7, askedGb: 1, gb: 2 }]).pid, 7)
})
test('l23: a file names the one run that gives way; the next one is named only after memory had time to come back', () => {
  const d = home(), file = join(d, 'gives-way.txt')
  assert.equal(named(d), 0); assert.equal(existsSync(file), false, 'asking names nobody')
  assert.equal(named(d, 41), 41); assert.equal(named(d, 42), 41); assert.equal(named(d), 41)
  writeFileSync(file, ''); assert.equal(named(d, 42), 0, 'another run is writing it now')
  const old = new Date(Date.now() - RULE.giveMs - 1000)
  utimesSync(file, old, old); assert.equal(named(d, 42), 42)
  assert.equal(livePlaces(d), 0, 'it holds no place')
})
/** A watch with made-up programs: 5 is the command of this run (booked 3), 50 that of another run (asked 1). */
const yielding = ({ free = 4.6, slot = 'job', gb = 4, other = 0, t = 0 } = {}) => {
  const dir = home(), killed = [], at = { free, slot, t, lists: 0, rows: [p(5, process.pid, 10, 0.5), p(6, 5, 11, gb - 0.5), p(7, 5, 12, 0, true), p(50, 9, 10, other), p(70, 1, 5, 9)] }
  if (other) writeFileSync(join(dir, process.ppid + '.txt'), 'npm test\nasked 1 GB in C:/work/a\nroot 50\n')
  const w = watch({ root: 5, booked: 3, dir, freeGb: () => at.free, held: () => at.slot, now: () => at.t, kill: (pid) => { killed.push(pid); at.rows = at.rows.filter((r) => r.pid !== pid) }, list: async () => { at.lists += 1; return at.rows } })
  return { w, at, killed, dir }
}
test('l24: over its booking, a slot held and memory short: the run stops its own programs; without one of the three it goes on', async () => {
  const one = yielding(); await one.w.look()
  assert.deepEqual(one.killed, [5, 6]); assert.deepEqual(one.w.gave(), { gb: 4, freeGb: 4.6 }); assert.equal(await one.w.end(), 4)
  for (const not of [{ free: RULE.lineGb }, { slot: '' }, { gb: 3 }]) {
    const s = yielding(not); s.at.t = RULE.calmMs; await s.w.look()
    assert.equal(s.at.lists, 1); assert.deepEqual([s.killed, s.w.gave(), readdirSync(s.dir)], [[], null, []], JSON.stringify(not))
  }
  const deaf = yielding(); deaf.at.rows = deaf.at.rows.filter((r) => r.pid > 6); await deaf.w.look(); assert.deepEqual(deaf.killed, [], 'its programs have ended by themselves')
})
test('l25: two runs over: the look of the nearer one names the further one and goes on; the named one looks at once', async () => {
  const s = yielding({ gb: 4, other: 2.5 }); await s.w.look()
  assert.deepEqual(s.killed, []); assert.equal(named(s.dir), process.ppid, 'over by 1.5, this run by 1')
  const far = yielding({ gb: 4, other: 1.5 }); await far.w.look(); assert.deepEqual(far.killed, [5, 6])
  const inside = yielding({ gb: 2, other: 1.5 }); await inside.w.look(); assert.equal(named(inside.dir), process.ppid)
  const told = yielding({ gb: 2 }); await told.w.look(); assert.equal(told.at.lists, 1)
  told.at.rows[1] = p(6, 5, 11, 3.5); told.at.t = 2000; await told.w.look(); assert.equal(told.at.lists, 1, 'it has just looked')
  writeFileSync(join(told.dir, 'gives-way.txt'), String(process.pid)); told.at.t = 4000; await told.w.look(); assert.deepEqual(told.killed, [5, 6])
})
test('l26: while memory falls the next look does not wait; what was started meanwhile is stopped too, a stranger with an old id is not', async () => {
  const s = yielding({ gb: 2 }); await s.w.look(); s.at.t = 2000; s.at.free = 4.6 - RULE.stepGb - 0.01; await s.w.look(); assert.equal(s.at.lists, 2)
  const c = yielding(), kill = [], start = Date.now(); let n = 0
  const lists = [[p(5, 1, 10, 0.5), p(6, 5, 11, 4)], [p(8, 6, start - 1000, 1), p(9, 5, start + 60000, 1), p(5, 1, start + 50000, 1), p(10, 6, start + 60000, 1)], []]
  const w = watch({ root: 5, booked: 3, dir: c.dir, freeGb: () => 4.6, held: () => 'job', kill: (pid) => { kill.push(pid); if (pid === 6) throw new Error('ended') }, list: async () => lists[n++] ?? [] })
  await w.look(); assert.deepEqual(kill, [5, 6, 8])
})
test('l27: a real run over its booking gives way beside a held slot, ends with its own code, and its next start asks for more', async () => {
  const h = home(), said = [], log = console.error, pidFile = join(h, 'pid')
  mkdirSync(join(h, 'gate-slots', 'slot-1'), { recursive: true }); writeFileSync(join(h, 'gate-slots', 'slot-1', 'owner'), '103-land-x pid=1 winpid=' + process.pid + ' cmd=npx vitest run')
  // A shell starts it, it holds 300 MB in a program of its own, and it would go on for two minutes.
  const cmd = [process.execPath, '-e', 'require("child_process").spawn(process.execPath,["-e",`const b=Buffer.alloc(3e8,1);require("fs").writeFileSync(process.argv[1],String(process.pid));setTimeout(()=>b,12e4)`,process.argv[1]],{stdio:"inherit"})', pidFile]
  console.error = (l) => said.push(l)
  let looks = 0, code
  const from = Date.now()
  try { code = await main(['--need-gb=0.1', '--', ...cmd], { home: h, sleep: nosleep, freeGb: () => (looks++ ? 4.7 : 30), watchMs: 200 }) } finally { console.error = log }
  assert.equal(code, GAVE_WAY); assert.ok(Date.now() - from < 100000)
  assert.match(said.at(-1), /^light-run: GAVE WAY to the heavy queue: held 0\.\d GB, booked 0\.1 GB, 4\.7 GB free; neither green nor red; its next start asks for 0\.\d GB$/)
  if (existsSync(pidFile)) assert.throws(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0), 'the program that held the memory has ended')
  const [entry] = Object.values(JSON.parse(readFileSync(join(h, 'light-runs', 'peaks.json'), 'utf8')))
  assert.ok(entry.gb > 0.1 && entry.asked === 0.1, JSON.stringify(entry))
  assert.deepEqual(readdirSync(join(h, 'light-runs')).sort(), ['gives-way.txt', 'peaks.json'], 'its place is given back')
})
test('l32: while an app build waits in the queue one small run goes at a time, also beside the smaller job that passed it', () => {
  const g = join(home(), 'gate-slots'), q = join(g, 'queue')
  assert.equal(buildInLine(g), false)
  mkdirSync(q, { recursive: true }); writeFileSync(join(q, '100-7'), '701-ship-W1 winpid=7 v=3')
  assert.equal(buildInLine(g), false)
  writeFileSync(join(q, '101-8'), '9900-walk-build-2ea42d5aef-789fbf69 winpid=8 v=3')
  assert.equal(buildInLine(g), true)
  const at = { freeGb: 7, needGb: 1.5, waiting: 2, buildWaits: true }
  assert.equal(mayStart({ ...at, live: 0, slot: 'job' }).ok, true)
  assert.deepEqual(mayStart({ ...at, live: 1, slot: 'job' }), { ok: false, why: '1 light runs are already going (limit 1 while an app build waits for memory)' })
  assert.equal(mayStart({ ...at, live: 1, slot: 'live', freeGb: 20 }).ok, false)
  assert.equal(mayStart({ ...at, live: 1, freeGb: 20 }).ok, false, 'much free memory is what the build waits for')
  assert.equal(mayStart({ ...at, live: 1, slot: 'job', buildWaits: false }).ok, true)
})

test('l33: a left run goes on without its helper, writes its log and its end, and names itself for the coordinator', async () => {
  const h = home(), log = join(h, 'run.log'), said = [], was = console.log, home0 = process.env.LIGHT_RUN_HOME
  process.env.LIGHT_RUN_HOME = h; console.log = (l) => said.push(l)
  const from = Date.now()
  try { assert.equal(await cli([`--leave=${log}`, '--need-gb=0', '--', process.execPath, '-e', "setTimeout(()=>{console.log('ran '+(process.env.LIGHT_RUN_EXIT??'clean'));process.exit(3)},1500)"], { home: h }), 0) } finally { console.log = was; if (home0 === undefined) delete process.env.LIGHT_RUN_HOME; else process.env.LIGHT_RUN_HOME = home0 }
  assert.ok(Date.now() - from < 1500, 'the start comes back at once'); assert.match(said[0], /goes on by itself/)
  assert.equal(readFileSync(join(h, 'light-runs', 'left.txt'), 'utf8'), `${log}\n`)
  for (let i = 0; i < 300 && !existsSync(`${log}.exit`); i++) await new Promise((r) => setTimeout(r, 200))
  assert.equal(readFileSync(`${log}.exit`, 'utf8'), '3'); assert.match(readFileSync(log, 'utf8'), /ran clean/)
})
test('l34: a left run needs a log and a command', async () => {
  const was = console.error; console.error = () => {}
  try { assert.equal(await cli(['--leave=out.txt', '--', 'x'], { home: home() }), 2); assert.equal(await cli(['--leave=out.log'], { home: home() }), 2) } finally { console.error = was }
  assert.equal(await cli(['--need-gb=1', '--', 'x', '--leave=no.log'], { home: home(), run: async (a) => a.length }), 4, 'an option after -- belongs to the command')
})
test('l35: no program of a run opens a window (a left run has no console of its own, so Windows would give each one a black window)', () => {
  const starts = readFileSync(new URL('./light-run.mjs', import.meta.url), 'utf8').split('\n').filter((l) => /\bspawn\([^)]/.test(l) && !l.startsWith('import'))
  assert.ok(starts.length >= 2)
  for (const l of starts) assert.match(l, /windowsHide: true/, l.trim())
})
test('l36: a run that draws pages waits for the processor, ten minutes at the longest, and says so; the runs behind it go on', async () => {
  const full = { freeGb: 20, needGb: 1.5, live: 1, busy: RULE.busyShare }
  assert.equal(mayStart(full).ok, true, 'any other run: as before')
  assert.match(mayStart({ ...full, pages: true }).why, /^the processor is full and this run draws pages in a browser/)
  assert.equal(mayStart({ ...full, pages: true, busy: 0.8 }).ok, true)
  assert.equal(mayStart({ ...full, pages: true, cpuWaitMs: 600000 }).ok, true)
  assert.equal(mayStart({ ...full, freeGb: 2, pages: true }).cpu, undefined, 'short of memory it is not the processor that holds it')
  const d = home(), now = Date.now(), wait = (at, pid, cpu) => writeFileSync(join(d, `${at}-${pid}.wait`), `${now} 1.5 0 mark folder${cpu ? ' cpu' : ''}`)
  wait(now - 5000, process.ppid, true); wait(now - 1000, process.pid, false)
  assert.equal(ahead(d, process.pid, now), 0)
  wait(now - 1000, process.pid, true)
  assert.equal(ahead(d, process.pid, now), 1, 'among themselves they keep their order')
  const h = home(), shots = join(h, 'page-shots.mjs'), said = [], old = console.error
  writeFileSync(shots, 'process.exit(6)')
  let n = 0, all = 0, idle = 0
  // Three looks of a full processor, then one at rest.
  const look = () => { all += 100; if (++n > 4) idle += 90; return { all, idle } }
  console.error = (line) => said.push(line)
  try { assert.equal(await main(['--', process.execPath, shots], { home: h, sleep: nosleep, freeGb: () => 20, look }), 6) } finally { console.error = old }
  assert.ok(n > 4)
  assert.equal(said.filter((l) => /waiting, the processor is full/.test(l)).length, 1)
})
