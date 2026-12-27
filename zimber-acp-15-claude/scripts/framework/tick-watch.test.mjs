// tick-watch tests (acp.33). Light: node builtins, temp dirs, fake commands only. Run:
//   node --test --test-concurrency=1 scripts/framework/tick-watch.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./tick-watch.mjs', import.meta.url))
// Package edit (Zimber ACP 16.2): the block under test is this package's example setup (ACP-SETUP.example.md, two folders up
// in the package); in a project without that file, the project's own .planning/ACP-SETUP.md.
const SETUP_FILES = ['../../ACP-SETUP.example.md', '../../.planning/ACP-SETUP.md'].map((p) => fileURLToPath(new URL(p, import.meta.url)))
const REAL_SETUP = readFileSync(SETUP_FILES.find((f) => existsSync(f)) ?? SETUP_FILES[1], 'utf8')
const mod = await import('./tick-watch.mjs').catch(() => null)
const need = () => { assert.ok(mod, 'tick-watch.mjs must exist'); return mod }
const mk = () => mkdtempSync(join(tmpdir(), 'tickwatch-'))
const HOUR = 3600e3
const ISO = (ms) => new Date(ms).toISOString()

function fake(dir, name, body) {
  const f = join(dir, name)
  writeFileSync(f, body)
  return `"${process.execPath}" "${f}"`
}
const printing = (dir, lines, code = 0, name = 'fake.mjs') =>
  fake(dir, name, `console.log(${JSON.stringify(lines.join('\n'))}); process.exit(${code})`)
function nodeRunning(name) {
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${name}*' -and $_.Name -eq 'node.exe' } | Measure-Object).Count`], { encoding: 'utf8' })
    return Number((r.stdout || '0').trim()) > 0
  }
  return spawnSync('pgrep', ['-f', name]).status === 0
}
function cli(args, opts = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 180000, ...opts })
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' }
}
// Waits for the event itself: a loaded PC makes it later, never red. The minutes only end a hang.
async function until(event, what, ms = 180000) {
  for (const end = Date.now() + ms; !event();) { assert.ok(Date.now() < end, 'never came: ' + what); await sleep(100) }
}
const lives = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
const setupFile = (dir, obj) => { const f = join(dir, 'rules.json'); writeFileSync(f, JSON.stringify(obj)); return f }
const RULES = { wake: ['OVER '], ignore: ['^== '], seenHours: 6, maxQuietMinutes: 240, everyMinutes: 30 }

test('w1 wakeSetup: real block, no block, bad json, --rules and flag precedence', () => {
  const { wakeSetup } = need()
  const real = wakeSetup(REAL_SETUP)
  assert.ok(real.wake.length >= 15 && real.ignore.length >= 3) // Was === 3; the project may add a line (703f21c062 did)
  assert.equal(real.seenHours, 6); assert.equal(real.maxQuietMinutes, 240); assert.equal(real.everyMinutes, 30)
  assert.equal(wakeSetup('# nothing here\n'), null)
  assert.throws(() => wakeSetup('## Tick wake rules (acp.33)\n\n```json\n{bad\n```\n'), (e) => !/\n/.test(e.message))
  // CLI: block in the root's setup file, --rules replaces it, flags beat both
  const root = mk(); const state = join(root, 's.json')
  const block = (o) => `## Tick wake rules (acp.33)\n\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\`\n`
  mkdirSync(join(root, '.planning'))
  writeFileSync(join(root, '.planning', 'ACP-SETUP.md'), block({ wake: ['ZZZ'], seenHours: 1 }))
  const cmd = printing(root, ['== t', 'OVER a1 260k (written 3 min ago)'])
  let r = cli(['--cmd', cmd, '--state', state, '--root', root, '--once'])
  assert.equal(r.code, 3, 'block says only ZZZ wakes: ' + r.out + r.err)
  const rf = setupFile(root, { wake: ['OVER '], ignore: [] })
  r = cli(['--cmd', cmd, '--state', join(root, 's2.json'), '--root', root, '--rules', rf, '--once'])
  assert.equal(r.code, 0, '--rules replaces the block')
  // flags beat rules: max-quiet 0 wakes a quiet run
  const quiet = printing(root, ['== t'], 0, 'q.mjs')
  r = cli(['--cmd', quiet, '--state', join(root, 's3.json'), '--root', root, '--rules', rf, '--max-quiet', '0', '--once'])
  assert.equal(r.code, 0); assert.match(r.out, /quiet heartbeat/)
})

test('w2 fingerprint collapses measures and clock times only', () => {
  const { fingerprint } = need()
  assert.equal(fingerprint('OVER acp a1 260k'), fingerprint('OVER acp a1 283k'))
  assert.equal(fingerprint('OVER acp a1 260k (written 3 min ago)'), fingerprint('OVER acp a1 283k (written 12 min ago)'))
  assert.equal(fingerprint('14:05 stuck 2.5 h'), fingerprint('15:35 stuck 9 h'))
  assert.equal(fingerprint('disk free 8.5G'), fingerprint('disk free 7G'))
  assert.equal(fingerprint('ALARM T2 met 26 h ago (26.5 h)'), fingerprint('ALARM T2 met 30 h ago (30.1 h)'))
  assert.notEqual(fingerprint('lane 741 741-02-tsc-end exit 2'), fingerprint('lane 742 742-01-tsc-end exit 2'))
  assert.equal(fingerprint('  a   b  '), 'a b')
  assert.notEqual(fingerprint('disk free 45G'), fingerprint('disk free 2G'), 'a worse band is a new line')
  assert.equal(fingerprint('disk free 45G'), fingerprint('disk free 44G'))
  assert.notEqual(fingerprint('memory free 4.2 GB'), fingerprint('memory free 0.8 GB'))
  assert.notEqual(fingerprint('disk free 980M'), fingerprint('disk free 3G'))
})

test('w3 decide: new wake line, ignore, seen window, prune', () => {
  const { decide, wakeSetup } = need()
  const setup = wakeSetup(REAL_SETUP); const now = Date.UTC(2026, 11, 20, 12, 0)
  const st = {}
  const OVER = 'OVER acp a1 260k (written 3 min ago)'
  let d = decide(['== tick', OVER], st, now, setup)
  assert.equal(d.wake, true); assert.deepEqual(d.newLines, [OVER])
  d = decide([OVER.replace('260', '283'), '-- dev'], st, now + 30 * 60e3, setup)
  assert.equal(d.wake, false, 'seen within 6 h')
  d = decide([OVER], st, now + 6 * HOUR + 1000, setup)
  assert.equal(d.wake, true, 'again after seenHours')
  const st2 = { seen: { old: now - 7 * HOUR, fresh: now - HOUR }, quietSince: now }
  decide([], st2, now, setup)
  assert.ok(!('old' in st2.seen) && 'fresh' in st2.seen)
  d = decide(['   0a1b2c3d4e 3 min ago fix: a guard refused a question LANDED'], {}, now, setup)
  assert.equal(d.wake, false, 'ignore beats wake')
})

test('w3b cleared then returned: a line absent 2 runs wakes again; ALARM clock times collapse', () => {
  const { decide, wakeSetup } = need(); const setup = wakeSetup(REAL_SETUP); const t0 = Date.UTC(2026, 11, 20, 12, 0)
  const st = {}; const L = 'OVER acp a1 260k (written 3 min ago)'
  assert.equal(decide([L], st, t0, setup).wake, true)
  assert.equal(decide([L], st, t0 + 30 * 60e3, setup).wake, false, 'still there: silent')
  assert.equal(decide(['== t'], st, t0 + 60 * 60e3, setup).wake, false, 'absent run 1')
  assert.equal(decide([L], st, t0 + 90 * 60e3, setup).wake, false, 'back after one absent run: same report')
  assert.equal(decide(['== t'], st, t0 + 120 * 60e3, setup).wake, false)
  assert.equal(decide(['== t'], st, t0 + 150 * 60e3, setup).wake, false, 'absent run 2: forgotten')
  assert.equal(decide([L], st, t0 + 180 * 60e3, setup).wake, true, 'returned within seenHours: wakes')
  const a = {}
  const A1 = 'ALARM no plan landed into any track for 4 working hours (last: 2026-12-20 10:00)'
  const A2 = 'ALARM no plan landed into any track for 4 working hours (last: 2026-12-20 13:30)'
  assert.equal(decide([A1], a, t0, setup).wake, true)
  decide(['== t'], a, t0 + 30 * 60e3, setup); decide(['== t'], a, t0 + 60 * 60e3, setup)
  assert.equal(decide([A2], a, t0 + 90 * 60e3, setup).wake, true, 'ALARM after a clear wakes twice')
})

test('w3c banded memory lines are not forgotten when they drift out of the wake pattern', () => {
  const { decide, wakeSetup } = need(); const setup = wakeSetup(REAL_SETUP); const t0 = Date.UTC(2026, 11, 20, 12, 0); const st = {}
  const woke = ['7.9', '8.1', '8.3', '7.8'].map((v, i) => decide(['memory free ' + v + ' GB'], st, t0 + i * 60 * 60e3, setup).wake)
  assert.deepEqual(woke, [true, false, false, false])
})

test('w3d descendantsOf ignores processes older than the spawn, at every level', () => {
  const { descendantsOf } = need(); const T = 1e12
  const table = [
    { pid: 10, ppid: 1, created: T }, // the child itself (not listed as its own descendant)
    { pid: 11, ppid: 10, created: T + 500 }, { pid: 12, ppid: 11, created: T + 900 },
    { pid: 99, ppid: 10, created: T - 60e3 }, // old program whose ppid is the child's pid (reused)
    { pid: 98, ppid: 99, created: T + 100 }, // new, but under an old non-descendant
    { pid: 13, ppid: 10, created: T - 1500 }, // inside the 2 s skew
    { pid: 14, ppid: 12, created: T - 90e3 }, // old under a real descendant
  ]
  assert.deepEqual(descendantsOf(10, table, T), [11, 13, 12])
})

test('w4 quiet clock starts at now and wakes after maxQuietMinutes', () => {
  const { decide } = need(); const now = 1e12; const st = {}
  const setup = { ...RULES }
  let d = decide(['== t'], st, now, setup)
  assert.equal(d.wake, false); assert.equal(st.quietSince, now)
  d = decide(['== t'], st, now + 239 * 60e3, setup); assert.equal(d.wake, false)
  d = decide(['== t'], st, now + 240 * 60e3, setup)
  assert.equal(d.wake, true); assert.equal(d.reason, 'quiet heartbeat')
  d = decide(['== t'], st, now + 241 * 60e3, setup); assert.equal(d.wake, false, 'clock restarted by the wake')
})

test('w5 --once: wake, quiet, failure shapes', () => {
  const d = mk(); const root = mk(); const rf = setupFile(d, RULES)
  const base = (cmd, n) => ['--cmd', cmd, '--state', join(d, `s${n}.json`), '--rules', rf, '--root', root, '--once']
  let r = cli(base(printing(d, ['== t', 'OVER a1 260k (written 3 min ago)']), 1))
  assert.equal(r.code, 0)
  const lines = r.out.trim().split(/\r?\n/)
  assert.ok(lines.includes('OVER a1 260k (written 3 min ago)'))
  assert.ok(lines.some((l) => l.startsWith('tick log: ')))
  assert.match(lines.at(-1), /^restart: .*tick-watch\.mjs.*--state/)
  r = cli(base(printing(d, ['== t', 'all fine']), 2))
  assert.equal(r.code, 3)
  assert.match(readFileSync(join(d, 's2.json.log'), 'utf8'), /heartbeat/)
  r = cli(base(printing(d, [], 1, 'f1.mjs'), 3))
  assert.equal(r.code, 0); assert.match(r.out, /tick command failed: exit 1 \(log .*s3\.json\.log\)/)
  r = cli(base(printing(d, ['== t'], 5, 'f5.mjs'), 4))
  assert.equal(r.code, 0); assert.match(r.out, /tick command failed: exit 5/)
  r = cli(base(printing(d, [], 0, 'f0.mjs'), 5))
  assert.equal(r.code, 0); assert.match(r.out, /tick command failed: empty output/)
  r = cli([...base(fake(d, 'slow743.mjs', 'setTimeout(()=>{},20000)'), 6), '--timeout', '1'])
  assert.equal(r.code, 0); assert.match(r.out, /tick command failed: timeout/)
  assert.ok(!nodeRunning('slow743.mjs'), 'the timed-out tick is killed, not left running')
  r = cli(base(fake(d, 'many.mjs', "for(let i=1;i<=30;i++)console.log('line '+i);process.exit(7)"), 8))
  assert.equal(r.code, 0); assert.match(r.out, /tick command failed: exit 7/)
  assert.ok(r.out.includes('line 30') && r.out.includes('line 11') && !r.out.includes('line 10\n'), 'last 20 stdout lines')
  r = cli(base('this-command-does-not-exist-743', 7))
  assert.equal(r.code, 0); assert.match(r.out, /tick command failed/)
})

test('w6 state survives restarts; live lock needs pid + fresh lastRun + token; --status; stale takeover', () => {
  const d = mk(); const root = mk(); const rf = setupFile(d, RULES); const state = join(d, 's.json')
  const cmd = printing(d, ['OVER a1 260k (written 3 min ago)'])
  const args = ['--cmd', cmd, '--state', state, '--rules', rf, '--root', root, '--once']
  assert.equal(cli(args).code, 0)
  assert.equal(cli(args).code, 3, 'same output stays quiet after a restart')
  assert.ok(!existsSync(state + '.lock'), 'lock removed on clean exit')
  const st = JSON.parse(readFileSync(state, 'utf8'))
  const live = { ...st, pid: process.pid, token: 'tok', lastRun: Date.now(), everyMs: 1800e3, timeoutMs: 600e3 }
  writeFileSync(state, JSON.stringify(live)); writeFileSync(state + '.lock', JSON.stringify({ pid: process.pid, token: 'tok' }))
  let r = cli(args)
  assert.equal(r.code, 2); assert.match(r.err + r.out, new RegExp(`already running pid ${process.pid}`))
  r = cli(['--status', '--state', state])
  assert.equal(r.code, 0); assert.match(r.out, new RegExp(`^alive pid ${process.pid}, last run \\d\\d:\\d\\d`))
  // a live but foreign pid (reused by Windows): old lastRun and a token the lock does not hold reads as dead
  writeFileSync(state, JSON.stringify({ ...live, token: 'wrong', lastRun: Date.now() - 3 * HOUR }))
  r = cli(['--status', '--state', state])
  assert.equal(r.code, 1); assert.match(r.out, /^dead, last run \d\d:\d\d/)
  assert.equal(cli(args).code, 3, 'a stale foreign state is taken over')
  assert.ok(!existsSync(state + '.lock'))
  // fresh lastRun but a wrong token is dead too
  writeFileSync(state, JSON.stringify({ ...live, token: 'wrong' })); writeFileSync(state + '.lock', JSON.stringify({ pid: process.pid, token: 'tok' }))
  assert.equal(cli(['--status', '--state', state]).code, 1)
  assert.equal(cli(args).code, 3, 'wrong token: taken over')
  const dead = spawnSync(process.execPath, ['-e', '0']).pid ?? 99999999
  writeFileSync(state, JSON.stringify({ ...live, pid: dead }))
  assert.equal(cli(['--status', '--state', state]).code, 1)
  assert.equal(cli(args).code, 3, 'a dead pid is taken over')
})

test('w7 rules off wakes every run; bad usage exits 2', () => {
  const d = mk(); const root = mk()
  const cmd = printing(d, ['== t'])
  const args = ['--cmd', cmd, '--state', join(d, 's.json'), '--root', root, '--once']
  for (let i = 0; i < 2; i++) {
    const r = cli(args); assert.equal(r.code, 0); assert.match(r.out, /wake rules off: no setup block/)
  }
  let r = cli([]); assert.equal(r.code, 2); assert.match(r.err, /usage/i)
  r = cli(['--cmd', 'x']); assert.equal(r.code, 2)
  r = cli(['--bogus']); assert.equal(r.code, 2)
  writeFileSync(join(d, 'r0.json'), JSON.stringify({ wake: ['x'], ignore: [], everyMinutes: 0 }))
  r = cli([...args, '--rules', join(d, 'r0.json')]); assert.equal(r.code, 2, 'everyMinutes 0 in rules')
  for (const bad of ['0', '-1', 'x']) { r = cli([...args, '--every', bad]); assert.equal(r.code, 2, '--every ' + bad) }
  r = cli([...args, '--every', '0.5', '--rules', join(d, 'nope.json')]); assert.equal(r.code, 4, 'internal crash exits 4'); assert.match(r.out, /^restart: /m)
})

test('w8 real block over the real line shapes', () => {
  const { decide, wakeSetup } = need(); const setup = wakeSetup(REAL_SETUP); const now = Date.UTC(2026, 11, 20, 12, 0)
  const wakes = [
    'OVER acp a1 260k (written 3 min ago)',
    '14:05 lane 741 741-02-tsc-end exit 2 -> classify it now',
    '   741-02-tsc-end.exit: 1',
    'NEXT LANDING: 741 (oldest first); run track-train.mjs --start',
    'ALARM T2 docs met the landing rule 26 h ago and no landing started',
    'SYNC 741 docs: dev has a landing this track lacks; run track-train.mjs --sync 741',
    'disk free 8.5G', 'disk free 980M', 'memory free 5.2 GB',
    'Error: boom', 'node:internal ERR_MODULE_NOT_FOUND', 'fatal: not a git repository', 'bash: foo: command not found',
    'ls: cannot open: No such file or directory', "Cannot find module 'x'",
    '   second PC: link alive; IDLE since 12-20 21:02 local time (0.3 h); last executor lane 731-07 sent 12-20 19:54; give it work',
    '   DROPPED 9936: tip red twice, left the train',
    '   12-20 18:50 lane 731 731-walk-0a1b2c3d4e-01234567 exit 1 failed -> classify it now (load, base, lane, tool, memory class)',
  ]
  const quiets = [
    '== 14:30 local time self tick', '-- dev', '   0a1b2c3d4e 3 minutes ago fix: a guard refused a question LANDED',
    'agent a2 acp 120k (written 3 min ago)', 'disk free 120G', 'memory free 12.4 GB', '   2 worktrees, 1 merged and clean',
    '   HOLD 9936 Track B: tip red (C:/lanes/acp-lane-track-b/.deploy-temp/track-land-0123456789/receipt.json)',
    '   HOLD 9901 Platform: tip not tested', '{"id":"a","ok":false,"exit":1}',
  ]
  for (const l of wakes) assert.equal(decide([l], {}, now, setup).wake, true, 'should wake: ' + l)
  for (const l of quiets) assert.equal(decide([l], {}, now, setup).wake, false, 'should stay quiet: ' + l)
})

test('w9 loop: --every 0.002 exits 0 on the third run', () => {
  const d = mk(); const root = mk(); const rf = setupFile(d, RULES)
  const counter = join(d, 'n.txt'); writeFileSync(counter, '0')
  const cmd = fake(d, 'cnt.mjs', `import {readFileSync,writeFileSync} from 'node:fs'
const f=${JSON.stringify(counter)}; const n=Number(readFileSync(f,'utf8'))+1; writeFileSync(f,String(n))
console.log(n>=3 ? 'OVER a1 260k (written 3 min ago)' : '== t')`)
  // The end itself shows that --every counts (without it the second run comes after 30 minutes, long past the limit of cli).
  const r = cli(['--cmd', cmd, '--state', join(d, 's.json'), '--rules', rf, '--root', root, '--every', '0.002'])
  assert.equal(r.code, 0, r.out + r.err)
  assert.equal(readFileSync(counter, 'utf8'), '3')
  assert.ok(existsSync(join(d, 's.json.log')))
})

test('w10 a timed-out tick kills its whole tree: the tick and the grandchild are gone', async () => {
  // The tick and its child write their pids and then live until they are killed. A time limit that ran out before both had started
  // (a loaded PC) shows nothing: the same again with a longer one.
  for (const limit of [2, 10, 40, 100]) {
    const d = mk(); const root = mk(); const rf = setupFile(d, RULES); const out = join(d, 'grand.txt'); const own = join(d, 'tick.txt')
    const grand = join(d, 'grand743.mjs')
    const live = (file) => `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(file)},String(process.pid)); setInterval(()=>{},1000)`
    writeFileSync(grand, live(out))
    const tick = fake(d, 'tick743.mjs', `import {spawn} from 'node:child_process'
spawn(process.execPath,[${JSON.stringify(grand)}],{stdio:'ignore'}); ${live(own)}`)
    const r = cli(['--cmd', tick, '--state', join(d, 's.json'), '--rules', rf, '--root', root, '--once', '--timeout', String(limit)])
    assert.equal(r.code, 0); assert.match(r.out, /tick command failed: timeout/)
    const pids = [own, out].map((f) => existsSync(f) ? Number(readFileSync(f, 'utf8')) : 0)
    if (!pids.every(Boolean)) { for (const p of pids) if (p) try { process.kill(p) } catch { /* gone */ } continue }
    try { for (const p of pids) await until(() => !lives(p), 'the end of pid ' + p, 30000) }
    finally { for (const p of pids) try { process.kill(p) } catch { /* gone */ } }
    return
  }
  assert.fail('the tick and its child never both started within 100 s')
})

test('w11 state is written whole (temp + rename): no stray temp files after a run', () => {
  const d = mk(); const root = mk(); const rf = setupFile(d, RULES); const state = join(d, 's.json')
  cli(['--cmd', printing(d, ['== t']), '--state', state, '--rules', rf, '--root', root, '--once'])
  assert.ok(existsSync(state)); assert.ok(!readdirSync(d).some((f) => f.endsWith('.tmp') || f.endsWith('.lock')))
})

test('w12 renameHeld: a target held for a moment is tried again for about 2 s; any other fault, or a longer hold, is thrown', () => {
  const { renameHeld } = need(); assert.ok(renameHeld, 'renameHeld must exist')
  const go = (code, times) => { let n = 0, slept = 0; const opts = { rename: () => { if (++n <= times) throw Object.assign(new Error(code), { code }) }, pause: (ms) => { slept += ms } }
    try { renameHeld('a', 'b', opts); return { n, slept, ok: true } } catch (e) { return { n, slept, ok: false, code: e.code } } }
  assert.deepEqual(go('EPERM', 3), { n: 4, slept: 600, ok: true })
  assert.deepEqual(go('EBUSY', 99), { n: 11, slept: 2000, ok: false, code: 'EBUSY' })
  assert.deepEqual(go('ENOENT', 1), { n: 1, slept: 0, ok: false, code: 'ENOENT' })
  const d = mk(); writeFileSync(join(d, 'a'), 'new'); writeFileSync(join(d, 'b'), 'old'); renameHeld(join(d, 'a'), join(d, 'b'))
  assert.equal(readFileSync(join(d, 'b'), 'utf8'), 'new')
})
