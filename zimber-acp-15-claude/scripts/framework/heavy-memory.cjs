'use strict'

// The ledger remains readable without the writer lock. Helpers own their
// children and retain the command in memory; no replay of commands on disk.
const fs = require('node:fs')
const { join, relative, resolve, dirname } = require('node:path')
const { freemem, cpus } = require('node:os')
const { randomUUID, createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const GiB = 1024 ** 3
const MiB = 1024 ** 2
const diskFloor = 50 * GiB
const WAIT = 76 // Retry from the same FIFO ticket, never retry a started command.
const NEXT_START_WALK = 'signed-in-walk:next-start'
// A completed dev walk measured in the source project's pause ledger (HEAVY-PAUSES.json).
// Budget the entire measured tree until next start has a measurement of its own.
const WALK_BASELINE = Object.freeze({
  bytes: 13330804736, stopped: false, label: 'example-dev-ui-0123456789', time: '2026-12-14T00:00:00.000Z',
})
const stamp = () => new Date().toISOString()
const list = root => join(root, '.planning', 'workstreams', 'dev', 'HEAVY-PAUSES.json')
const registry = root => join(root, '.deploy-temp', 'managed-work')
// A PID alone is not a job: Windows reuses PIDs. A process that started after
// the job (or helper) recorded its start is another program, as births() in
// scripts/codex-acp/heavy-jobs.mjs judges. An unreadable start time cannot
// prove loss, and a row without a start keeps the PID-only check.
const OWN_START = Date.now() - Math.ceil(process.uptime() * 1000)
// Start times come from other clocks (Get-Process, /proc boot time in whole seconds) and the recorded
// stamp is taken just after the start: a process that began up to START_SLACK_MS after it is still that job.
const START_SLACK_MS = 2000
const START_TTL_MS = 30000 // supervise() checks every 250 ms; probe a PID at most this often
const starts = new Map()
function processStarts(pids) {
  const found = new Map()
  try {
    if (process.platform === 'win32') {
      const text = execFileSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command',
          'Get-Process -Id ' + pids.join(',') + ' -ErrorAction SilentlyContinue | ForEach-Object {' +
          'if ($_.StartTime) {Write-Output ("$($_.Id) "+([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds())}}'],
        { windowsHide: true, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
      for (const [, id, at] of text.matchAll(/^(\d+) (\d+)\r?$/gm)) found.set(+id, +at)
    } else {
      const boot = Number(/^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8'))[1]) * 1000
      const hz = Number(execFileSync('getconf', ['CLK_TCK'], { timeout: 1000 }))
      for (const id of pids) {
        const stat = fs.readFileSync('/proc/' + id + '/stat', 'utf8')
        const start = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19])
        if (start > 0 && hz > 0) found.set(id, boot + Math.floor(start * 1000 / hz))
      }
    }
  } catch { /* unknown start: the PID check alone decides */ }
  return found
}
const exists = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}
// One probe for every recorded PID that still exists and has no fresh start time.
function probe(rows) {
  const now = Date.now()
  const pids = [...new Set(rows.filter(row => Date.parse(row?.startedAt) > 0 && row.pid !== process.pid &&
    exists(row.pid)).map(row => row.pid))].filter(pid => !(now - (starts.get(pid)?.at ?? -Infinity) < START_TTL_MS))
  if (!pids.length) return
  const found = processStarts(pids)
  for (const pid of pids) starts.set(pid, { at: now, start: found.get(pid) })
}
function live(row) {
  if (!exists(row?.pid)) return false
  const recorded = Date.parse(row.startedAt)
  if (!(recorded > 0)) return true
  const start = row.pid === process.pid ? OWN_START : starts.get(row.pid)?.start
  return !(start > recorded + START_SLACK_MS)
}
const alive = rows => { probe(rows); return rows.filter(live) }
// Windows refuses to replace or open a file for the moment another program (a reader, an indexer, a virus scan)
// holds it. Such a refusal passes, so it is tried again for up to 3 s; it must not end a job. Others throw at once.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
function patient(action, limit = 3000) {
  for (const end = Date.now() + limit; ;) {
    try { return action() }
    catch (e) { if (!BUSY.has(e.code) || Date.now() >= end) throw e }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
  }
}
const replaceFile = (tmp, path) => patient(() => fs.renameSync(tmp, path))
function read(path, fallback) {
  try { return JSON.parse(patient(() => fs.readFileSync(path, 'utf8'))) }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
}
function write(path, value) {
  const tmp = path + '.' + randomUUID()
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
    replaceFile(tmp, path)
  } finally { fs.rmSync(tmp, { force: true }) }
}
function state(root) {
  return read(list(root), { peaks: {}, pauses: [], active: null })
}

// Use SQLite's process lock (automatically released on exit) only around
// admission and completion. Reload the JSON *under* the lock on each write.
async function locked(root, action) {
  const { DatabaseSync } = require('node:sqlite')
  fs.mkdirSync(registry(root), {recursive:true})
  const db = new DatabaseSync(join(registry(root), 'admission.sqlite'))
  try {
    for (;;) {
      try { db.exec('BEGIN IMMEDIATE'); break }
      catch (error) {
        if (error.errcode !== 5) throw error // SQLITE_BUSY
        await delay(50)
      }
    }
    return await action(state(root))
  } finally { db.close() }
}

// Keep active as the first live job for older readers and legacy solo runs.
function running(data) {
  return alive([data.active, ...(data.peers || [])].filter(Boolean))
}
// The gate's first live holder, or '' when nothing holds it. A job counts as admission counts it (running: its
// PID and start time, START_SLACK_MS). A slot folder counts by gate-slot.sh's reclaim rules: an owner with winpid=
// (read as its sed reads it) while that process lives, judged as a job's PID is against the owner's start=; an
// owner without winpid= until it is 4 hours old; a folder whose owner is not written yet for 60 s. An unreadable
// ledger or owner throws: the caller cannot tell, so it counts the gate as held.
const OWNER_NO_WINPID_MS = 4 * 3600000
const FOLDER_NO_OWNER_MS = 60000
function holder(root, slots) {
  const job = running(state(root))[0]
  if (job) return 'job ' + job.label + ' (' + job.id + ')'
  let names
  try { names = fs.readdirSync(slots).filter(name => /^slot-\d+$/.test(name)).sort() }
  catch (e) { if (e.code === 'ENOENT') return ''; throw e }
  const owners = []
  for (const name of names) {
    const path = join(slots, name), file = join(path, 'owner')
    let text
    try { text = fs.readFileSync(file, 'utf8') }
    catch (e) {
      if (e.code !== 'ENOENT') throw e
      let made
      try { made = fs.statSync(path).mtimeMs } catch (f) { if (f.code === 'ENOENT') continue; throw f }
      if (Date.now() - made <= FOLDER_NO_OWNER_MS) return name + ' (owner not written yet)'
      continue
    }
    const label = text.split(' ')[0]
    const owner = /^.* winpid=(\d*) (?:start=(\S+))?/.exec(text)
    if (owner?.[1]) owners.push({ name, label, pid: Number(owner[1]), startedAt: owner[2] })
    else if (Date.now() - fs.statSync(file).mtimeMs <= OWNER_NO_WINPID_MS) return name + ' ' + label + ' (no winpid)'
  }
  const held = alive(owners)[0]
  return held ? held.name + ' ' + held.label : ''
}
function save(root, data, jobs) {
  data.active = jobs[0] || null
  data.peers = jobs.slice(1)
  write(list(root), data)
}
function helperRows(root) {
  const dir = registry(root)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).map(name => {
    try { return read(join(dir, name), null) } catch { return null }
  }).filter(Boolean)
}
const helpers = root => alive(helperRows(root))
// The start-time probe runs PowerShell on Windows (about 0.3 s). Probe every recorded job and helper
// before taking the admission lock: live() under the lock then reads the cache (START_TTL_MS).
function prewarm(root) {
  try {
    const data = state(root)
    probe([data.active, ...(data.peers || []), ...helperRows(root)].filter(Boolean))
  } catch { /* the locked path probes what it needs */ }
}
function pauseAlert(root) {
  try {
    const data = state(root)
    const active = running(data)
    const orphaned = data.pauses.filter(p => !p.resumedAt && !active.some(job => job.id === p.job))
    const lines = active.map(job => job.label + ' stop ' + job.stopGiB + ' GiB')
    if (orphaned.length) lines.push('RESUME REQUIRED ' +
      orphaned.map(p => p.what + ' (' + p.by + ' ended)').join(', '))
    return lines.join(' | ')
  } catch { return 'RESUME CHECK unavailable: HEAVY-PAUSES.json' }
}
// Original whole-config sweep flags. The output path changes for each batch.
const sweepFlags = ['--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000',
  '--reporter=default','--reporter=json']
function sweepOutput(args) {
  if (args.length === sweepFlags.length + 1 && sweepFlags.every((flag,i) => args[i] === flag) &&
      args.at(-1).startsWith('--outputFile.json=')) return args.at(-1).slice('--outputFile.json='.length)
}
// Flags that change only reports, caching or timeouts, never which tests run or how many run at once.
const reportOnly = arg => /^--(?:reporter|outputFile(?:\.\w+)?)=\S+$/.test(arg) ||
  /^--(?:test|hook)Timeout=\d+$/.test(arg) || ['--no-cache', '--allowOnly=false'].includes(arg)
// The worker count moves the peak: it is a part of the peak key (peakKey workers), never a report flag.
// Any other worker or pool flag (--minWorkers, --pool, --no-file-parallelism, a percentage) leaves the run generic.
const workerFlag = /^--maxWorkers=([1-9]\d{0,2})$/
// A tail of report flags and at most one worker count: that count (0 for none). Anything else: undefined.
function tailWorkers(args) {
  let workers = 0
  for (const arg of args) {
    const count = workerFlag.exec(arg)?.[1]
    if (count && !workers) workers = Number(count)
    else if (!reportOnly(arg)) return
  }
  return workers
}
// The worker count of a command jobType gave a suite key (test:*, npm-test:*), for its peak key.
const workerCount = args => Number(args.map(arg => workerFlag.exec(arg)?.[1]).find(Boolean)) || undefined
// One vitest config run directly is the npm script whose text is exactly that
// run: npx vitest run --config vitest.<n>.config.ts, or node node_modules/vitest/vitest.mjs run
// --config ... (report flags and a worker count allowed). Anything else (a file filter, --watch, a
// changed script) stays generic.
// The whole config of such a run (its file, NAME from vitest.NAME.config.ts, its worker count or 0), else undefined.
function wholeConfig(args) {
  const npx = /^(?:.*[\\/])?npx(?:\.cmd)?$/i.test(args[0])
  const at = npx ? (args[1] === '--no-install' ? 2 : 1) : 0
  if (npx ? args[at] !== 'vitest' : !(args[0] === 'node' && args[1] === 'node_modules/vitest/vitest.mjs')) return
  const [run, flag, config, ...rest] = args.slice(npx ? at + 1 : 2)
  // The plain vitest.config.ts has no NAME: it is unit.
  const name = config === 'vitest.config.ts' ? 'unit' : /^vitest\.([\w.-]+)\.config\.ts$/.exec(config ?? '')?.[1]
  const workers = tailWorkers(rest)
  if (run === 'run' && flag === '--config' && name && workers !== undefined) return { config, name, workers }
}
function scriptFor(args, scripts) {
  const config = wholeConfig(args)?.config
  if (!config) return
  try { scripts ??= JSON.parse(fs.readFileSync(join(process.cwd(), 'package.json'), 'utf8')).scripts } catch { return }
  const names = Object.keys(scripts || {}).filter(name =>
    /^test:[\w:-]+$/.test(name) && scripts[name] === 'vitest run --config ' + config)
  if (names.length === 1) return names[0]
}
// Some files of one vitest config (npx vitest run --config vitest.NAME.config.ts a.test.ts ...; report flags and a worker count
// allowed): never more than the whole config, so the whole one's measured peak bounds it. The generic key held the peak of whatever
// ran last. Returns the peak keys to try, else undefined.
let testFiles
function filesOf(filter) {
  if (/\.test\.tsx?$/.test(filter)) return 1
  try { testFiles ??= execFileSync('git', ['ls-files', '*.test.ts', '*.test.tsx'], { encoding: 'utf8', windowsHide: true, maxBuffer: 2 ** 26 }).split('\n') } catch { testFiles = [] }
  return testFiles.filter(file => file.includes(filter)).length || 1
}
function partOf(args, scripts) {
  // A short name (long-loop) is a file filter too, as for vitest itself: each test file whose path holds it. Measured: three
  // short names keyed as the generic suite, booked 0.76 GiB from an unrelated run and took 5.1, and every unnamed job then booked 5.2.
  const from = args.indexOf('--config') + 2
  const files = args.filter((arg, at) => /^[^-].*\.test\.tsx?$/.test(arg) || (from > 1 && at >= from && /^\w[\w./-]*$/.test(arg)))
  const whole = files.length && wholeConfig(args.filter(arg => !files.includes(arg)))
  if (!whole) return
  const script = scriptFor(args.filter(arg => !files.includes(arg)), scripts)
  // The whole runs' own keys: a script adds @workersN to its name; with no script the bare name is the one-worker run and
  // @default the default run (jobType). Measured: six bug-fixes files with one worker booked the many-worker peak.
  const bare = 'vitest:' + whole.name
  const keys = [whole.workers && script && script + '@workers' + whole.workers, whole.workers === 1 && bare, script, bare + '@default']
  return { name: whole.name, files: files.reduce((sum, file) => sum + filesOf(file), 0), workers: whole.workers, keys: keys.filter(Boolean) }
}
// A selection books its own measurements, not the whole config's peak (bug-fixes selections used 0.46 GiB of a
// 5.86 GiB booking). The key's record (suite@of-NAME) keeps sets: per worker flag and doubling of the file count, the largest
// peak with the largest count. A selection of up to SET_COVERS times a set's count books the largest such peak times
// SET_MARGIN, never over the whole config's peak. A record without sets (no file count) is not trusted.
const SET_COVERS = 1.5, SET_MARGIN = 1.3
function setPeak(record, within) {
  const covering = workers => Object.values(record?.sets ?? {})
    .filter(set => (set.workers || 0) === workers && within.files <= set.files * SET_COVERS && needFor(set))
    .sort((a, b) => needFor(b) - needFor(a))[0]
  // One worker with no record of its own: the default run of as many files bounds it (it never needs more).
  const top = covering(within.workers || 0) ?? (within.workers === 1 ? covering(0) : undefined)
  if (top) return { bytes: Math.ceil(needFor(top) * SET_MARGIN), stopped: false, label: top.label, time: top.time, ...(top.stopped && { lower: true }) }
}
// The sets after a run that exited with code. A guard stop raises: the set never holds less than the run was booked at, so the
// next booking is above it. Any other failed run may raise a set it has, never start one (an early crash measures nothing).
function keptSets(sets, within, code, bytes, planned, label, time) {
  const bucket = (within.workers ? 'w' + within.workers : 'd') + '-' + Math.floor(Math.log2(within.files))
  const old = sets?.[bucket], stopped = code === 125
  if (code !== 0 && !stopped) return old && bytes > old.bytes ? { ...sets, [bucket]: { ...old, bytes, label, time } } : sets
  const run = { bytes: stopped ? Math.max(bytes, Math.ceil((planned || 0) / SET_MARGIN)) : bytes, stopped, label, time }
  const top = needFor(old) > needFor(run) ? old : run
  return { ...sets, [bucket]: { ...top, workers: within.workers, files: Math.max(within.files, old?.files ?? 0) } }
}
// node --test ...: node-test:FOLDER#HASH, FOLDER the run's folder in its tree (its .git parent; . at the root), HASH ten hex
// of the folder and the arguments but report flags, so one row's peak is its own. Undefined for any other command.
const EXCLUSIVE_WORDS = /\b(e2e|playwright|walk|build|watch)\b/i
const SHARED_TYPE = /^(?:test:[\w:-]+|vitest:[\w.-]+|npm-test:[\w-]+(?:\/[\w-]+)*|node-test:[\w./-]+#[0-9a-f]{10})$/
function treeRoot(dir) {
  for (let at = resolve(dir); ;) {
    if (fs.existsSync(join(at, '.git'))) return at
    const up = dirname(at)
    if (up === at) return resolve(dir)
    at = up
  }
}
// A listed test file of a node --test run: a plain path, never a glob or a flag.
const NODE_TEST_FILE = /^[^-*?{[][^*?{[]*\.test\.[cm]?js$/
const inTree = cwd => relative(treeRoot(cwd), resolve(cwd)).replaceAll('\\', '/') || '.'
function nodeTestKey(args, cwd = process.cwd()) {
  // The name of a listed test file says nothing about the run (a file called e2e.test.mjs once made a whole package row a generic
  // suite, which books a stranger's size and runs alone). Only the command itself counts.
  const words = args.filter(arg => !NODE_TEST_FILE.test(arg)).join(' ')
  if (args[0] !== 'node' || args[1] !== '--test' || EXCLUSIVE_WORDS.test(words)) return
  const kept = args.slice(2).filter(arg => !/^--test-reporter(?:-destination)?=/.test(arg))
  const folder = inTree(cwd)
  if (!/^[\w./-]+$/.test(folder)) return
  return 'node-test:' + folder + '#' + createHash('sha1').update(folder + '\0' + kept.join('\0')).digest('hex').slice(0, 10)
}
// A command no rule recognises (type suite: a bash wrapper, a vitest config outside the root) has its own key, suite#HASH: ten
// hex of its folder in the tree and its text without the tree's path, report flags and redirections, so a second run books its
// own size. Measured: they all shared one key, and one 6.32 GiB stranger made every other one book 6.3 GiB.
const REPORT_TEXT = /(^|\s)(?:--(?:reporter|outputFile(?:\.\w+)?|testTimeout|hookTimeout|test-reporter(?:-destination)?)=\S+|\d?>>?\s*\S+)/g
function commandHash(args, cwd = process.cwd()) {
  const root = treeRoot(cwd).replaceAll('\\', '/')
  const text = [root, root.replace(/^([a-z]):/i, (_, drive) => '/' + drive.toLowerCase())]
    .reduce((all, path) => all.replaceAll(path + '/', ''), args.join(' ').replaceAll('\\', '/'))
    .replace(REPORT_TEXT, ' ').replace(/\s+/g, ' ').trim()
  return createHash('sha1').update(inTree(cwd) + '\0' + text).digest('hex').slice(0, 10)
}
// THE RULE: a record made by one command never sizes a different one, except by a named, bounded rule: files of the same config
// (setPeak, plannedPeak), rows of the same test folder or package (nodeRowPeak), one worker for the default run, or this typical
// size: the median completed size of three or more commands of the same kind, which no single record moves far. With fewer it
// is a guess of TYPICAL_GIB, and a job on a guess runs alone.
const TYPICAL_GIB = 2.5
function typicalPeak(data, kind = /^(?:suite|build)#/) {
  const done = Object.keys(data.peaks).filter(key => kind.test(key)).map(key => needFor(completedPeak(data.peaks[key])))
    .filter(Boolean).sort((a, b) => a - b)
  return { bytes: done.length < 3 ? TYPICAL_GIB * GiB : done[done.length >> 1], stopped: false, guess: done.length < 3,
    label: 'typical of ' + done.length + ' commands' }
}
function jobType(walk, args, scripts, cwd = process.cwd()) {
  if (walk) return 'signed-in-walk'
  // Only a named suite launched directly can share. Shell wrappers, browser
  // walks and mixed commands cannot borrow a suite peak from their arguments.
  // After -- only report flags and a worker count keep the key: a file filter or another flag is generic.
  const tail = from => args.length === from || (args[from] === '--' && tailWorkers(args.slice(from + 1)) !== undefined)
  if (/^(?:.*[\\/])?npm(?:\.cmd)?$/i.test(args[0]) && /^(run|run-script)$/.test(args[1]) &&
      /^test:[\w:-]+$/.test(args[2]) && tail(3)) return args[2]
  // A package's own suite (npm --prefix <package folder> test) keeps its own
  // exclusive key, so its peak never becomes the generic suite's need.
  if (/^(?:.*[\\/])?npm(?:\.cmd)?$/i.test(args[0]) && args[1] === '--prefix' && args[3] === 'test' && tail(4)) {
    const pkg = String(args[2]).replace(/^\.\//, '').replace(/\/+$/, '')
    if (/^[\w-]+(?:\/[\w-]+)*$/.test(pkg)) return 'npm-test:' + pkg
  }
  const script = scriptFor(args, scripts)
  if (script) return script
  // These two configs have no npm script (the source project's names; list your own here and in sweep-run.mjs). Keep their
  // own key, separate from generic commands (a package's own suite included) in both directions. Once measured they share
  // like any vitest: row (acp.30 review: the earlier reason was key separation, not peak accuracy; each job's peak is its own
  // process tree since acp.29).
  if (args[0] === 'node' && args[1] === 'node_modules/vitest/vitest.mjs' &&
      args[2] === 'run' && args[3] === '--config') {
    const name = /^vitest\.(bug-fixes|user-media)\.config\.ts$/.exec(args[4])?.[1]
    const output = sweepOutput(args.slice(5))
    if (name && /^(?:.*\/acp-lane-\d{3,4}\/)?\.deploy-temp\/\d{3,4}-batch-[a-f0-9]{10}-[a-z0-9]+\/(bug-fixes|user-media)\.json$/.exec(output)?.[1] === name)
      return 'vitest:' + name
  }
  // acp.30 P1: a whole config with no npm script of its own (evals, drafts, bug-fixes in a track check) keys as
  // vitest:NAME, so it shares once measured; as the generic suite each such row emptied the gate first (review).
  // One key never mixes a default run (stageHeap adds @default) with a one-worker run (the bare key, as in a sweep);
  // another worker count stays generic.
  const whole = wholeConfig(args)
  if (whole && whole.workers <= 1) return 'vitest:' + whole.name
  // acp.30 P1: a node:test row keys by its folder in the tree and a hash of its arguments (no e2e, walk, build or watch).
  const node = nodeTestKey(args, cwd)
  if (node) return node
  // Some files of one config are a suite whatever their names say.
  if (partOf(args, scripts)) return 'suite'
  const words = args.join(' ')
  const mode = /--experimental-build-mode (compile|generate)\b/.exec(words)
  if (mode) return 'build-' + mode[1]
  if (words.includes('next-16-typecheck.cjs')) return 'build-types'
  if (/\bbuild\b/.test(words)) return 'build'
  if (/\btsc\b/.test(words)) return 'typescript'
  return 'suite'
}
// acp.52: the jobs that draw web pages in a browser, by their command: the one list for this gate and for light-run.mjs. Without a graphics
// card a page is drawn by the processor, so on a full one more of them make each other slower, whatever memory is free (measured:
// three of them, 12 cores full, 136 threads waiting, 11 GB of memory free). A live run or walk that can buy something is never on it.
// A project adds its own page commands in ACP_PAGE_JOBS, patterns with ; between them, matched against the folder and the command, for
// example \brenderer\b.*(?:^|[\s/.:-])tests?\b for a package whose tests all draw pages.
const PAGE_JOBS = [
  /\bplaywright\b|\btest:e2e\b/,
  /^(?!.*\bvitest\b).*\b(?:a11y|accessibility)\b/i,
  /[\s/-](?:screenshots?|shots?|looks?)(?:-[\w-]+)?\.(?:[cm]?[jt]s|sh)(?=\s|$)/i, // page shots and looks of our own scripts
  /\s--free-look\s/,
]
const drawsPages = (args, cwd = process.cwd()) => {
  const line = args.join(' ').replaceAll('\\', '/'), placed = cwd.replaceAll('\\', '/') + ' ' + line
  const own = (process.env.ACP_PAGE_JOBS || '').split(';').filter(Boolean).map(source => new RegExp(source))
  return !/\btsc\b/.test(line) && (PAGE_JOBS.some(rule => rule.test(line)) || own.some(rule => rule.test(placed)))
}
// Full: from this busy share of all processors on. PAGES_WAIT_MS: a page job starts then whatever the processor does, so nothing starves.
const FULL_SHARE = 0.85, PAGES_WAIT_MS = 600000
const cpuLook = () => cpus().reduce((sum, { times: t }) => ({ all: sum.all + t.user + t.nice + t.sys + t.idle + t.irq, idle: sum.idle + t.idle }), { all: 0, idle: 0 })
async function busyShare(ms = 2500) {
  const a = cpuLook()
  await delay(ms)
  const b = cpuLook()
  return b.all > a.all ? 1 - (b.idle - a.idle) / (b.all - a.all) : 0
}
function needFor(peak) {
  // An incomplete run measured a lower bound: a guard stop, or a heap-limit exit (oom; one solo type check
  // reached 10.05 GB at a 9216 MiB heap, still growing). Reserve a margin for the next step. It never plans
  // below the last completed peak of its key, kept on its record (completed; see the completion in withMemory).
  if (!Number.isSafeInteger(peak?.bytes) || peak.bytes <= 0) return 0
  if (!(peak.stopped || peak.oom)) return peak.bytes
  const floor = Number.isSafeInteger(peak.completed?.bytes) && peak.completed.bytes > 0 ? peak.completed.bytes : 0
  return Math.max(Math.ceil(peak.bytes * 1.1), floor)
}
// The size a record may lend to another command: a stopped or heap-limited run counts only for its own key.
const completedPeak = peak => peak?.stopped || peak?.oom ? peak.completed && { ...peak.completed, row: peak.row } : peak

// V8 grows its heap lazily up to the ceiling it is given, so 12288 MiB inflates
// the measured peak. A lower --max-old-space-size on the Next type check is a
// declared cap: more collection, or a loud out-of-memory exit, never a pass.
const HEAP_CEILING_MIB = 12288, HEAP_MIN_MIB = 2048
// Non-heap memory of a capped check: young generation, code, native buffers and
// the Bash and PowerShell launcher tree. A start value, to be replaced by a
// measurement: the first capped run's own peak minus its cap.
const HEAP_OVERHEAD_MIB = 1024
// Node exits 134 on its heap limit (_exit on Windows, SIGABRT 128+6 on POSIX).
const OOM_EXIT = 134
const heapExhausted = text => /^FATAL ERROR: .*JavaScript heap out of memory\r?$/m.test(text)
// Only the one-process checker: node --max-old-space-size=<MiB> <next-16-typecheck.cjs> [--part k/n].
function typesRun(args) {
  const [node, heap, file, ...rest] = args
  const mib = Number(/^--max-old-space-size=(\d{4,5})$/.exec(heap)?.[1])
  const split = rest.length === 2 && rest[0] === '--part' && /^([1-9])\/([2-9])$/.exec(rest[1])
  if (node !== 'node' || !(mib >= HEAP_MIN_MIB && mib <= HEAP_CEILING_MIB) || !/next-16-typecheck\.cjs$/.test(file) ||
      (rest.length && !(split && +split[1] <= +split[2]))) return null
  return { capMiB: mib < HEAP_CEILING_MIB ? mib : 0, ...(split && { part: rest[1] }) }
}
// Each cap and part keeps its own measurement. The uncapped whole check keeps its key.
// A whole tsc (every typescript stage but the changed-files preflight, heavy-tsc-changes.cjs) keeps typescript@whole,
// so its ~10 GB never becomes the light preflight's need.
// A suite run with a worker count (--maxWorkers=N) keeps its own key, test:x@workersN, beside the default run's test:x.
const peakKey = (type, { capMiB, part, whole, workers, dflt, within, command, look } = {}) =>
  type + (look ? '@look' : '') + (command ? '#' + command : '') + (within ? '@of-' + within.name : '') + (whole ? '@whole' : '') + (part ? '@part' + part.replace('/', 'of') : '') + (capMiB ? '@cap' + capMiB : '') +
  (workers ? '@workers' + workers : '') + (dflt ? '@default' : '')

// Example baselines: the largest comparable completed whole configs the source project measured (bytes).
// Replace them with your own measurements or empty the table. A larger measured peak in peaks[type] wins.
const sweepBaselines = {
  'vitest:bug-fixes': {bytes:1653366784, stopped:false, label:'example-bug-fixes-0123456789-r1', time:'2026-12-16T00:00:00.000Z'},
  'vitest:user-media': {bytes:1357430784, stopped:false, label:'example-user-media-0123456789-r2', time:'2026-12-17T00:00:00.000Z'},
  'test:scenarios': {bytes:7588843520, stopped:false, label:'example-scenarios-0123456789-r3', time:'2026-12-17T00:00:00.000Z'},
  // That run was a sweep (--maxWorkers=1): its own key since the worker count joined the key.
  'test:scenarios@workers1': {bytes:7588843520, stopped:false, label:'example-scenarios-0123456789-r3', time:'2026-12-17T00:00:00.000Z'},
  // The last complete whole tsc of a large checkout, the measurement the typescript key held before it was split.
  'typescript@whole': {bytes:10472169472, stopped:false, label:'example-tsc-0123456789-r4', time:'2026-12-15T00:00:00.000Z'},
}
// What a node:test row runs: procs, its test file processes at once (--test-concurrency=N or its file count, whichever is
// less), and, when it names plain files, their count and folders (from the tree root). Undefined when procs is unknown: a
// glob or a folder without a concurrency flag, or all files in one process.
function nodeRow(args, cwd = process.cwd()) {
  if (args.some(arg => /^--(?:experimental-)?test-isolation\b/.test(arg))) return
  const limit = Number(args.map(arg => /^--test-concurrency=([1-9]\d{0,2})$/.exec(arg)?.[1]).find(Boolean)) || Infinity
  const files = args.slice(2).filter(arg => !arg.startsWith('-'))
  if (!files.length || !files.every(arg => NODE_TEST_FILE.test(arg)))
    return Number.isFinite(limit) ? { procs: limit } : undefined
  const root = treeRoot(cwd)
  const dirs = [...new Set(files.map(file => relative(root, dirname(resolve(cwd, file))).replaceAll('\\', '/') || '.'))].sort()
  return { procs: Math.min(limit, files.length), files: files.length, dirs }
}
// Two measures of a job's memory, never mixed. data.peaks holds working sets added up (each browser counts the pages it
// shares again: measured: 25 GB for 9.4 in real memory); data.realPeaks holds real memory (heavy-run.ps1 Sum), each record marked
// measure: REAL. A run writes both. A key plans from the new records once one of them measures it (its own, a selection or a node
// row that covers it, the default run for one worker), and exactly as before until then: estimates from other commands
// (typicalPeak, rows of a folder, a last part) and the baselines below stay with the old records, which are complete.
const REAL = 'real'
const realOf = data => ({ ...data, real: true, peaks: Object.fromEntries(Object.entries(data.realPeaks ?? {})
  .filter(([, record]) => record?.measure === REAL)) })
// A node:test row's key hashes its file list, so one new test file makes a new, unmeasured key. It always gets a size:
// 1. The largest measured row that covers it (its folders, up to SET_COVERS times its files, as many processes at once),
//    times SET_MARGIN; of several, one that ran the fewest processes at once (measured: one 4.01 GiB row
//    of the tree root sized every small new file list there, and thirty files at once, 10.08 GiB, sized a single file).
// 2. With a known number of processes: that many times a measured row's peak times SET_MARGIN. The row is the 90th percentile
//    of its folder's rows (from ten rows on that leaves out the largest), else the typical row of all folders (typicalPeak).
// 3. The largest measured row of its folder, else the package's own suite (npm-test:FOLDER), else a guess (typicalPeak).
// 1 and 2 are never over the package's suite. Only completed sizes count: a stopped row or suite sizes its own key alone (seen:
// one file stopped at 10.4 GiB made every other single file of its folder book 13.6 GiB and never start).
// A row with no size held 13 small jobs behind it that day, so it always has one. The live monitor still guards the reserve.
function nodeRowPeak(data, type, row) {
  const ranked = pattern => Object.keys(data.peaks).filter(pattern).map(key => completedPeak(data.peaks[key])).filter(needFor)
    .sort((a, b) => needFor(b) - needFor(a))
  const prefix = type.slice(0, type.indexOf('#') + 1)
  const own = ranked(key => key.startsWith(prefix)), typical = typicalPeak(data, /^node-test:/)
  const suite = [completedPeak(data.peaks['npm-test:' + prefix.slice('node-test:'.length, -1)])].find(needFor)
  const planned = (from, times, cap) => {
    const bytes = Math.ceil(needFor(from) * SET_MARGIN * times)
    return cap && needFor(cap) <= bytes ? cap : { bytes, stopped: false, label: from.label, time: from.time }
  }
  const covers = row?.dirs && ranked(key => key.startsWith('node-test:')).filter(({ row: r }) => r?.dirs && row.files <= r.files * SET_COVERS &&
    row.procs <= r.procs && row.dirs.every(dir => r.dirs.includes(dir))).sort((a, b) => a.row.procs - b.row.procs)[0]
  if (covers) return planned(covers, 1, suite)
  if (data.real) return
  // Several processes at once were always bounded by the largest row of their own folder: they still are.
  if (row && own.length) return planned(own[own.length - Math.ceil(own.length * 0.9)], row.procs, (row.procs > 1 ? own[0] : undefined) ?? suite)
  if (row && !typical.guess) return planned(typical, row.procs, suite)
  return own[0] ?? suite ?? { ...typical, bytes: TYPICAL_GIB * GiB, guess: true }
}
function peakFor(data,type,row) {
  const real = peakIn(realOf(data),type,row)
  return needFor(real) ? real : peakIn(data,type,row)
}
// The same in one measure: data, or the view of its new records (realOf).
function peakIn(data,type,row) {
  const measured = data.peaks[type] ?? (/^node-test:/.test(type) ? nodeRowPeak(data,type,row) : undefined)
  // The newest passed run of a suite replaces its baseline (measured: a suite was slimmed and its old baseline stayed at 7.07 GiB); a
  // red run after it still books no less. Not for a type check: any project's whole tsc has the one key typescript@whole.
  const bytes = data.real ? 'real' : 'bytes'
  const run = /^(?:test|vitest):/.test(type) && sweepBaselines[type] && data.runs?.[type]?.findLast(run => run[bytes])
  const passed = run && { ...run, bytes: run[bytes] }
  // The baselines are working sets: only a passed run in the new measure replaces one there.
  if (data.real && sweepBaselines[type] && !passed) return
  const baseline = passed || sweepBaselines[type]
  return needFor(baseline) > needFor(measured) ? baseline : measured
}

// The peak a job plans from, and where it comes from: own is a measurement under the job's plan key (a cap, a part, a worker
// count), bound a measurement that bounds some files of one config (partOf).
function plannedPeak(data, type, heap) {
  const real = planIn(realOf(data), type, heap)
  return needFor(real.peak) ? { ...real, real: true } : planIn(data, type, heap)
}
function planIn(data, type, heap) {
  const key = peakKey(type, heap)
  // A capped run, a part or a worker count plans from its own measurement once it has one,
  // before that from the whole check or the default run (a cap, if lower).
  const own = key !== type && [peakIn(data,key)].find(needFor) || undefined
  // A default run of a no-script config (no worker flag) never plans from the one-worker sweep rows' peak of the same type.
  // Some files of a config: the first measured whole run bounds them; none measured: the typical size of a command.
  // A config that only ever runs in part has no whole peak: its last measured part stands in, and the live floor guards it.
  // A selection covered by measured selections of its config books from them (setPeak), capped by the whole peak.
  const whole = heap.within && heap.within.keys.map(k => peakIn(data, k)).find(needFor)
  const set = heap.within && setPeak(data.peaks[key], heap.within)
  const bound = heap.within && (set ? (whole && needFor(whole) < needFor(set) ? whole : set)
    : whole ?? (data.real ? undefined : [peakIn(data, key)].find(needFor)))
  // One worker never needs more than the default run of the same suite, whichever of the two was measured on a day with room to
  // spare (measured: test:kb booked 4.85 GiB with one worker and 3.10 with all, and three 35-second runs waited an hour).
  const all = heap.workers === 1 && own && [data.peaks[type]].find(p => needFor(p) && !p.stopped && !p.oom && needFor(p) < needFor(own))
  // In the new measure a record of another key counts only where it is a bound: the default run for one worker.
  const peak = data.real ? (heap.within ? bound : all || (own ?? (key === type || heap.workers === 1 || heap.look ? peakIn(data,type,heap.row) : undefined)))
    : heap.within ? bound ?? typicalPeak(data) : heap.command ? own ?? typicalPeak(data) : heap.dflt ? own : all || (own ?? peakIn(data,type,heap.row))
  return { key, heap, own, bound, peak }
}
// The plan of the same vitest job with one worker (heap.one, heavy-run oneWorker), when the planned one does not fit
// in room bytes and the one-worker run's completed measurement does. A stopped or heap-limited run is a lower bound: no plan.
// With no one-worker measurement plannedPeak falls back to the default run's, which is never less.
function oneWorkerPlan(data, type, heap, plan, room) {
  if (!heap.one || !(needFor(plan.peak) > room)) return
  const one = plannedPeak(data, type, heap.one.heap), need = needFor(one.peak)
  if (need > 0 && need < needFor(plan.peak) && need <= room && !one.peak.stopped && !one.peak.oom && !one.peak.lower) return one
}

// What a plan (plannedPeak, oneWorkerPlan) books, and whether that job may run beside others: one answer for the admission and
// for the shared look at the queue (canStart). It never says more than the admission would: withMemory explains and records.
function sizeOf(data, type, { key, heap, own, bound, peak }, { full, solo } = {}) {
  let need = needFor(peak)
  if (heap.capMiB && !own) need = Math.min(need || Infinity, (heap.capMiB + HEAP_OVERHEAD_MIB) * MiB)
  if (type === NEXT_START_WALK && !need) need = needFor(WALK_BASELINE)
  // acp.30 P1: a measured no-script config (vitest:NAME), package suite (npm-test:PKG) or node:test row shares like a
  // test:NAME suite; unmeasured, or named e2e, playwright, walk, build or watch, it stays exclusive.
  // The changed-files type check (key typescript, never a whole or a landing one) is one small process: 1.4 GiB, under 30 s
  // in 16 runs. As an exclusive head it held the whole queue behind a one-hour suite.
  const light = type === 'typescript' && key === 'typescript' && !full && needFor(data.peaks[type]) > 0
  // Some files of one config (partOf) share too once that config is measured: its whole peak bounds them (measured: a 3.6 GiB
  // selection waited alone for 25 minutes with 10.9 GiB free beside a 1.7 GiB job).
  const look = !!heap.look && needFor(peak) > 0
  const shared = look || !solo && !peak?.guess && (SHARED_TYPE.test(type) || !!bound || light) && !EXCLUSIVE_WORDS.test(type + ' ' + (heap.within?.name ?? '')) && need > 0
  const build = !shared && need > 0 && !peak?.guess && (/^build(?:-|$)/.test(type) || (!!solo && type === 'typescript'))
  return { need, shared, ...(look && { look }), ...(build && { build }) }
}
// acp.52: who may run beside whom. Measured jobs share. A free look (heap.look: a signed-in walk on a production build that buys
// nothing) counts as one of them; an app build may start beside looks and nothing else. Why: measured, looks of 30 to 40 minutes at
// 0.9 GiB held the one place alone. No look starts beside a build, whose next stage would find less memory than the first.
// Beside another job every one of them is admitted with 4 GiB kept free, and the look's own stop stays at 2 GiB: a test or a build
// is stopped before it. A walk without the option (it can buy something) stays alone.
const BESIDE_GIB = 4
const beside = (job, peers) => peers.every(p => p.shared && p.need > 0) && (job.shared || (!!job.build && peers.every(p => p.look)))

// Measured in the source project, allocated outputs in three lanes. Largest suite report + log
// 6.65 MiB, tsbuildinfo 12.05, production .next 488.35. Allow scratch
// copies too. Browser profiles reached 66.25 MiB plus captures and logs.
// One dev walk alone wrote >5,300 MiB in .next/dev from 06:55–06:59 UTC.
function baselineMiB(type) {
  if (type === 'signed-in-walk') return 5500
  if (type === NEXT_START_WALK || /^test:.*\b(e2e|playwright)\b/.test(type)) return 160
  if (type === 'build-types' || type === 'typescript' || type === 'build-generate') return 32
  if (/^test:/.test(type)) return 16
  return 512 // production compile/build or an unclassified exclusive command
}
const SUITE_DISK = /^(?:test|vitest|npm-test|node-test):/, SUITE_DISK_MIB = 1024
function diskFree(root) {
  const {bavail,bsize} = fs.statfsSync(root)
  return bavail * bsize
}
// The queued snapshot owns this calculation. A measured MiB override covers
// the whole remaining command (including split stages), never the floor or peers.
function diskPlan(root, type, {data = state(root), peers = running(data), available = diskFree,
  following = [], measuredMiB = process.env.ACP_DISK_GROWTH_MIB} = {}) {
  function estimate(stage) {
    const prior = data.diskPeaks?.[stage]?.bytes
    // The recorded growth is the whole disk's, so an install or a new worktree beside a suite counted as the suite's own. A suite writes reports and logs, some MiB.
    const learned = !Number.isSafeInteger(prior) ? 0 : SUITE_DISK.test(stage) && !EXCLUSIVE_WORDS.test(stage) ? Math.min(prior, SUITE_DISK_MIB * MiB) : prior
    return Math.max(baselineMiB(stage) * MiB, learned)
  }
  const margin = bytes => Math.ceil(bytes * 1.25)
  const growth = measuredMiB === undefined
    ? margin([type, ...following].reduce((sum, stage) => sum + estimate(stage), 0))
    : margin(Number(measuredMiB) * MiB)
  if (!Number.isSafeInteger(growth) || growth <= 0 ||
      (measuredMiB !== undefined && !/^\d+(?:\.\d+)?$/.test(measuredMiB))) {
    throw Error('Expected a positive measured ACP_DISK_GROWTH_MIB')
  }
  // Host free-space deltas cannot identify what a particular peer has
  // already written. Reserve its full possible remainder, including older
  // pinned jobs whose ledger rows predate the disk field.
  const reserved = peers.reduce((sum, peer) => {
    const bytes = peer.disk?.growth
    return sum + (Number.isSafeInteger(bytes) && bytes > 0 ? bytes : margin(estimate(peer.type)))
  }, 0)
  const required = diskFloor + growth + reserved
  const free = available(root)
  if (!Number.isSafeInteger(free) || free < 0 || !Number.isSafeInteger(required)) {
    throw Error('Cannot determine disk budget')
  }
  const shortfall = Math.max(0, required - free)
  const reason = shortfall ? 'cannot admit ' + type + ' disk short ' + shortfall +
    (shortfall === 1 ? ' byte (' : ' bytes (') + Math.ceil(shortfall / MiB) + ' MiB rounded up). Free ' +
    free + ' bytes, need 50 GiB + ' +
    growth + ' bytes for job + ' + reserved + ' bytes for peers. Replan before retry.' : undefined
  return {free, growth, reserved, measuredMiB, shortfall, reason}
}
function ownerCandidates() {
  if (process.platform !== 'win32') return 'check open apps'
  // Only process names and aggregate memory. No window titles, commands or PID actions.
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object WorkingSet64 -Descending | Select-Object -First 4 | ForEach-Object { $_.ProcessName + ' ' + [math]::Round($_.WorkingSet64/1GB,2) + ' GiB' }"],
    { windowsHide: true, timeout: 5000, encoding: 'utf8' }).trim().split(/\r?\n/).join(', ')
  } catch { return 'visible program measurements unavailable' }
}
async function acknowledged(root, item, paused) {
  const until = Date.now() + 15000
  do {
    const actual = helpers(root).find(h => h.id === item.helper)
    if (!actual) return false
    if (paused ? actual.pausedBy === item.job : !actual.pausedBy) return true
    await delay(250)
  } while (Date.now() < until)
  return false
}

// --wait-until=<ISO time with a zone>, parsed by both entry points. A wait is bounded: a time more
// than WAIT_UNTIL_MAX_MS ahead is refused (gate-slot.sh WAIT_UNTIL_MAX_S holds the same 12 hours).
const WAIT_UNTIL_MAX_MS = 12 * 3600000
function waitUntil(text, now = Date.now()) {
  const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(text) ? Date.parse(text) : NaN
  if (!Number.isFinite(at)) throw Error('--wait-until needs an ISO time with a zone, such as 2026-12-18T21:00:00Z')
  if (at - now > WAIT_UNTIL_MAX_MS) throw Error('--wait-until ' + text + ' is more than ' + WAIT_UNTIL_MAX_MS / 3600000 +
    ' hours ahead; the latest is ' + new Date(now + WAIT_UNTIL_MAX_MS).toISOString())
  return at
}
// acp.47: the gate's own entry (heavy-run.cjs) gives a queued job without --wait-until this long, from its first RAM shortfall as
// the head, before it is refused: an at-once 75 cost an agent a classify-and-resubmit round each time.
const MEMORY_WAIT_MS = 45 * 60000
const HOLD_ON = 'hold on'
function softUntil(root, ticket) {
  try { const row = read(join(waiting(root), ticket + '.json'), undefined); if (row?.ticket === ticket) return row.softUntil } catch { /* none */ }
}
// A queued ticket that waits for memory leaves a marker named after its queue
// ticket (gate-slot.sh checks the head's marker before a pass attempt). A waiter
// re-checks every poll; one silent for a minute, or past its time, is not passed.
const waiting = root => join(registry(root), 'waiting')
const WAITER_FRESH_MS = 60000
// Since when a page job waits for the processor (withMemory).
const cpuFile = (root, ticket) => join(waiting(root), ticket + '.cpu.json')
// acp.64: a ticket's own time as it started again behind a job nothing runs beside.
const listFile = (root, ticket) => join(waiting(root), ticket + '.list.json')
// acp.64: a turn held past its half hour: this little still missing, or a gap that got smaller by SHRINK_STEP within SHRINK_MS, waits on.
const NEARLY_BYTES = 0.1 * 1024 ** 3, SHRINK_STEP = 16 * 1024 ** 2, SHRINK_MS = 5 * 60000
function waiter(root, ticket, own = false) {
  let row
  try { row = read(join(waiting(root), ticket + '.json'), undefined) } catch { return }
  const now = Date.now()
  if (row?.ticket === ticket && Number.isSafeInteger(row.need) && row.need > 0 && row.until > now &&
      (own || now - row.at < WAITER_FRESH_MS)) return row
}
function mark(root, ticket, row) {
  fs.mkdirSync(waiting(root), { recursive: true })
  write(join(waiting(root), ticket + '.json'), row)
}
function unmark(root, ticket) {
  fs.rmSync(join(waiting(root), ticket + '.json'), { force: true })
}
// A pass check that fails (queue order, a ticket read, the nearest-lane probe) is no pass: the ticket keeps
// waiting. Its error is logged once per ticket: the text last logged stays beside its marker.
function passFailed(root, ticket, what, error) {
  const text = 'gate-slot: ' + what + ' failed, no pass this time: ' + (error?.message || String(error))
  const file = typeof ticket === 'string' && ticket ? join(waiting(root), ticket + '.error') : undefined
  try { if (file && fs.readFileSync(file, 'utf8') === text) return } catch { /* not logged yet */ }
  console.error(text)
  if (file) try { fs.mkdirSync(waiting(root), { recursive: true }); fs.writeFileSync(file, text) } catch { /* logged anyway */ }
}
// What pausing the helpers freed last time (helperGain, measured at gainAt) decides whether a
// waiter pauses them again. Helpers resumed a moment ago have not taken their memory back, so a
// new measurement never lowers a kept one; a kept gain is measured afresh after GAIN_TTL_MS.
const GAIN_TTL_MS = 10 * 60000
// Resumed helpers take their memory back over this long after resumedAt: a passer must fit beside it.
const RESUME_SETTLE_MS = 5 * 60000
function keptGain(row, now = Date.now()) {
  if (Number.isSafeInteger(row?.helperGain) && row.helperGain >= 0 && now - row.gainAt < GAIN_TTL_MS)
    return { bytes: row.helperGain, at: row.gainAt }
}
// acp.40: what a running job may still take: its booking less what its process tree uses now. Free memory already lacks what it uses,
// so its whole booking counted that part twice (measured: about 18 and 35 job minutes of waiting). Its monitor writes the
// use here about once a second. The whole booking stays when the job is young (its use still climbs), when its use is unknown or
// old, and once it has used more than it was booked at: that booking is wrong (seen: 2.29 GiB booked, 5.48 used).
const PEER_YOUNG_MS = 60000, USE_FRESH_MS = 10000
const useFile = (root, id) => join(registry(root), 'use', id + '.json')
function noteUse(root, id, row) {
  try {
    fs.mkdirSync(join(registry(root), 'use'), { recursive: true })
    write(useFile(root, id), { id, ...row, at: Date.now() })
  } catch { /* a reader that finds nothing new counts the whole booking */ }
}
// The use is in the measure of the booking (job.measure), or a new, smaller use would leave an old booking half open.
function stillTakes(root, peer, now = Date.now()) {
  const need = peer.need || 0
  let row
  try { row = read(useFile(root, peer.id), undefined) } catch { return need }
  const known = row?.id === peer.id && Number.isSafeInteger(row.now) && row.now > 0 && row.peak <= need &&
    Math.abs(now - row.at) <= USE_FRESH_MS && now - row.since >= PEER_YOUNG_MS
  return known ? Math.max(0, need - row.now) : need
}
// acp.29: would this waiter be admitted now if nothing measured ran? Its need plus the reserve it is admitted with
// alone (reserveGiB in its marker; a marker without it counts 2 GiB, the smallest, so a doubt is no pass), beside
// what pausing helpers frees as its own admission judges it: its kept gain, or, with live helpers and no kept gain,
// possibly enough (it pauses them at its next try), so it counts as fitting.
function fitsAlone(root, w, free) {
  const required = w.need + ([2, 4].includes(w.reserveGiB) ? w.reserveGiB : 2) * GiB
  const now = free()
  if (now >= required) return true
  const gain = keptGain(w)
  if (gain) return now + gain.bytes >= required
  return helpers(root).length > 0
}

// acp.30 backfill (seen in the source project: 15 GB free while small checks queued behind an exclusive head). A head that cannot
// start only because measured jobs run leaves a head marker (TICKET.head.json, kind exclusive: it waits for the gate to
// empty; kind ram: it lacks memory beside them). A measured suite behind it may run now when it fits and its expected
// end (now + the p90 of its own key's completed runs) is no later than the head's earliest start: for an exclusive head
// the last running job's expected end, for a ram head the first one's, each from that job's start + its key's p10 (a
// running job's short runs are the risk, so its low percentile). Unknown run times are no backfill; one backfilled job
// per head at a time, so a wrong estimate costs at most that job's overrun. ACP_GATE_BACKFILL=0 switches it off.
const RUNS_KEPT = 20, RUNS_MIN = 3
const backfillOn = () => process.env.ACP_GATE_BACKFILL !== '0'
// Nearest-rank percentile of a key's completed run times (data.runs[key], newest RUNS_KEPT), or undefined below RUNS_MIN.
function runTime(data, key, p) {
  const ms = (Array.isArray(data.runs?.[key]) ? data.runs[key] : []).map(r => r?.ms)
    .filter(v => Number.isSafeInteger(v) && v > 0).sort((a, b) => a - b)
  if (ms.length < RUNS_MIN) return
  return { ms: ms[Math.max(0, Math.ceil(p * ms.length) - 1)], runs: ms.length }
}
const headFile = (root, ticket) => join(waiting(root), ticket + '.head.json')
// A marker that cannot be written or removed (Windows EPERM, EBUSY) means no marker: it never throws out of the lock.
function headMark(root, ticket, row) {
  try {
    fs.mkdirSync(waiting(root), { recursive: true })
    write(headFile(root, ticket), row)
  } catch (error) { console.error('gate-slot: head marker not written (' + (error?.code || error?.message) + ')') }
}
function headUnmark(root, ticket) {
  try { fs.rmSync(headFile(root, ticket), { force: true }) }
  catch (error) { console.error('gate-slot: head marker not removed (' + (error?.code || error?.message) + ')') }
}
function blockedHead(root, ticket) {
  let row
  try { row = read(headFile(root, ticket), undefined) } catch { return }
  if (row?.ticket === ticket && ['exclusive', 'ram'].includes(row.kind) && Date.now() - row.at < WAITER_FRESH_MS) return row
}
// The backfill record for a job (key: its plan key) behind a blocked head, or undefined when any rule fails.
function backfill(data, job, key, peers, head, now = Date.now()) {
  if (!job.shared || !(job.need > 0) || !peers.length || !peers.every(p => p.shared && p.need > 0)) return
  if (peers.some(p => p.backfilledBehind?.ticket === head.ticket)) return
  // The marker describes the jobs running when it was written: any change of that set and the head tries first.
  const ids = [...peers.map(p => p.id)].sort()
  if (!Array.isArray(head.running) || head.running.length !== ids.length || [...head.running].sort().some((id, i) => id !== ids[i])) return
  const own = runTime(data, key, 0.9)
  if (!own) return
  // A build that heads the queue can start beside a look (beside), so only the other jobs hold it.
  const holding = head.build && peers.some(p => !p.look) ? peers.filter(p => !p.look) : peers
  const ends = []
  for (const p of holding) {
    const low = runTime(data, p.peakKey || p.type, 0.1)
    const start = Date.parse(p.admittedAt || p.startedAt)
    if (!low || !Number.isFinite(start)) return
    ends.push(start + low.ms)
  }
  const headStart = head.kind === 'exclusive' ? Math.max(...ends) : Math.min(...ends)
  const expectedEnd = now + own.ms
  if (expectedEnd > headStart) return
  return { ticket: head.ticket, label: head.label, kind: head.kind, at: new Date(now).toISOString(),
    expectedEnd: new Date(expectedEnd).toISOString(), headStart: new Date(headStart).toISOString(), p90Ms: own.ms,
    runs: own.runs }
}

// acp.45: a ticket behind the head notes what it runs at each try (TICKET.bid.json beside the markers). One ticket's look at the
// queue then answers for all of them which could start now (canStart), so the others need no try of their own to find out: on
// Measured: 70 waiting tickets each started node, git and PowerShell every few seconds and took the whole PC.
const bidFile = (root, ticket) => join(waiting(root), ticket + '.bid.json')
function bid(root, ticket, row) {
  try {
    fs.mkdirSync(waiting(root), { recursive: true })
    write(bidFile(root, ticket), { ticket, at: Date.now(), every: Number(process.env.GATE_PASS_EVERY || 30) * 1000, backfills: backfillOn(), ...row })
  } catch { /* a ticket with no bid tries for itself every 30 s, as before */ }
}
function unbid(root, ticket) {
  try { fs.rmSync(bidFile(root, ticket), { force: true }) } catch { /* gate-slot.sh removes it at the end */ }
}
function bidOf(root, ticket) {
  let row
  try { row = read(bidFile(root, ticket), undefined) } catch { return }
  if (row?.ticket === ticket && typeof row.type === 'string' && row.heap && row.stopGiB > 0) return row
}
// What a bid books now, with today's ledger: its size as the admission works it out beside what runs (held).
function bidSize(data, { type, heap, full, solo, stopGiB }, held, free) {
  const plan = plannedPeak(data, type, heap)
  const by = !full && !solo && oneWorkerPlan(data, type, heap, plan, free() - held - stopGiB * GiB) || plan
  return { ...sizeOf(data, type, by, { full, solo }), key: by.key }
}
// The tickets of a queue that wait for memory: the head by its marker, one behind it by its bid, because it no longer tries just to
// renew a marker: short of memory now is a waiter, as its next try would say. Only while its waiter still touches the ticket.
// Each ticket is read once per call of waiters().
function waiters(root, data, peers, free) {
  const held = peers.reduce((sum, p) => sum + stillTakes(root, p), 0), seen = new Map()
  const find = ticket => {
    const own = bidOf(root, ticket)
    try {
      if (!own?.file || Date.now() - fs.statSync(own.file).mtimeMs > WAITER_FRESH_MS) return waiter(root, ticket)
      const { need } = bidSize(data, own, held, free)
      if (!(need > 0) || free() >= need + held + own.stopGiB * GiB) return
      const { helperGain, gainAt, resumedAt } = waiter(root, ticket, true) ?? {}
      return { ticket, label: own.label, need, reserveGiB: own.reserveGiB, helperGain, gainAt, resumedAt }
    } catch { return waiter(root, ticket) }
  }
  return ticket => { if (!seen.has(ticket)) seen.set(ticket, find(ticket)); return seen.get(ticket) }
}

// May a ticket that is not the head start now? One rule for the admission (withMemory) and for the shared look (canStart).
// A smaller job that fits may pass tickets that wait for memory, never a ticket that is not a waiter, and
// never the nearest lane (by queueOrder) while a measured job runs or while that lane's waiter would fit
// (fitsAlone). acp.29: on an idle gate a nearest waiter that cannot fit keeps its place and the next chance,
// and the next smaller job that fits runs (measured: a 15.5 GiB head held the whole queue for 20 minutes).
// Returns why not, or fill (a backfill record) or passedNearest; rows: the markers of the tickets ahead; takeBack: what
// helpers a waiter resumed a moment ago take back (the largest, as waiters share helpers): the job must fit beside it.
function passRule(root, data, job, key, peers, ahead, { free, nearest, failed, backfills = backfillOn(), waits = waiters(root, data, peers, free) }) {
  // The first ticket also counts by a marker it left while it was not the first: it may be passed until its own try says otherwise.
  const rows = (ahead || []).map((ticket, i) => waits(ticket) || (i ? undefined : waiter(root, ticket)))
  const behind = ahead ? 'is queued behind ' + ahead.length + ' earlier ticket' + (ahead.length > 1 ? 's' : '') :
    'is not at the head of the queue'
  const now = Date.now()
  const takeBack = Math.max(0, ...rows.filter(Boolean).map(w => now - w.resumedAt < RESUME_SETTLE_MS &&
    Number.isSafeInteger(w.helperGain) && w.helperGain > 0 ? w.helperGain : 0))
  // acp.30: a backfill beside the jobs that block the head (backfill() above holds the rules); else the acp.29 pass.
  const blocked = ahead?.length && backfills ? blockedHead(root, ahead[0]) : undefined
  const fill = blocked && backfill(data, job, key, peers, blocked)
  if (fill) return { rows, takeBack, fill }
  // Only the first ticket must be a waiter. A later one with no marker (no size, a size like the head's, an older gate copy)
  // starts after the head anyway, so it holds nothing back once it had a minute to try for itself (measured: 44 of the 78
  // minutes the queue stood still while a small job that fitted waited behind one). The nearest lane is never passed so.
  const settled = (ticket, i) => rows[i] || (i > 0 && Date.now() - Number(/^\d{13}(?=\d{6}-)/.exec(ticket)?.[0]) > WAITER_FRESH_MS)
  if (!ahead || !ahead.every(settled) || !(job.need > 0) || rows.some(w => w && !(job.need < w.need))) return { rows, takeBack, why: behind }
  let first
  try { first = nearest?.() } catch (error) { failed(error); return { rows, takeBack, why: behind } }
  const at = ahead.indexOf(first), near = rows[at]
  if (at >= 0 && !near) return { rows, takeBack, why: 'is queued behind the nearest lane, which does not wait for memory' }
  if (near && (peers.length || fitsAlone(root, near, free))) return { rows, takeBack, why: 'is queued behind the nearest lane ' + near.label }
  return { rows, takeBack, ...(near && { passedNearest: near.label }) }
}

// The tickets behind the head (order: the unreleased tickets, head first) that should try for admission now. A ticket with no
// readable bid is always named. Of the others, those the admission would let in by the same rules, first come first; at most
// CAN_START_MAX a look, because each start changes the answer for the rest and brings the next look at once. One that
// tried within its own pass interval is left out, so a wrong yes never keeps its place. The admission itself decides, under its lock.
const CAN_START_MAX = 3
function canStart(root, order, { free = freemem, nearest, now = Date.now() } = {}) {
  if (order.length < 2) return []
  const data = state(root), peers = running(data), waits = waiters(root, data, peers, free)
  if (!waits(order[0]) && !waiter(root, order[0]) && !blockedHead(root, order[0])) return []
  const held = peers.reduce((sum, p) => sum + stillTakes(root, p), 0)
  let first, asked = false
  const near = () => { if (!asked) { first = nearest?.(); asked = true } return first }
  const names = []
  let picked = 0
  for (const [i, ticket] of order.entries()) {
    if (!i) continue
    const row = bidOf(root, ticket)
    if (!row) { names.push(ticket); continue }
    if (picked >= CAN_START_MAX || (now >= row.at && now - row.at < row.every)) continue
    try {
      const job = bidSize(data, row, held, free), required = job.need + held + (peers.length ? BESIDE_GIB : row.stopGiB) * GiB
      if (peers.length && !beside(job, peers)) continue
      if (free() < required) continue
      let failed = false
      const rule = passRule(root, data, job, job.key, peers, order.slice(0, i),
        { free, nearest: near, failed: () => { failed = true }, backfills: row.backfills !== false, waits })
      if (failed || rule.why || free() < required + rule.takeBack) continue
    } catch { /* cannot tell: its own try can */ }
    names.push(ticket)
    picked++
  }
  return names
}

// wait.until (ms, from --wait-until): a RAM shortfall keeps the queued ticket and
// re-checks at every poll (WAIT) until free RAM fits or the time passes, then
// refuses (75) with the reason. A disk shortfall stays terminal at once.
async function withMemory(root, label, type, execute, free = freemem, programs = ownerCandidates, gate, disk = {}, heap = {},
  wait = {}) {
  const full = gate?.fullTypes === true && (type === 'build-types' || type === 'typescript')
  const solo = (gate?.capacity === 'scenarios' && type === 'test:scenarios') ||
    (gate?.capacity === 'walk-build' && ['typescript','build-compile','build-generate'].includes(type))
  // A job with later stages takes the gate for itself from its first stage on, however small that one is: the next stage cannot start
  // beside a running job (measured: a build let in beside the landing sweep for its type check lost its turn at the compile).
  const alone = solo || !!disk.following?.length
  let stopGiB = full || type === 'signed-in-walk' || type === NEXT_START_WALK ? 2 : 4
  // The reserve this job is admitted with when nothing measured runs (a solo job drops to 2 GiB then), kept in its
  // waiter marker so a passer can judge whether it would fit (fitsAlone).
  const aloneGiB = solo ? 2 : stopGiB
  const job = { id: randomUUID(), pid: process.pid, label, type, startedAt: stamp(), stopGiB }
  let key = peakKey(type, heap)
  if (key !== type) Object.assign(job, { peakKey: key }, heap.capMiB && { capMiB: heap.capMiB }, heap.part && { part: heap.part },
    heap.workers && { workers: heap.workers })
  let until = Number.isFinite(wait?.until) ? wait.until : undefined, soft = false
  let name = until !== undefined && typeof gate?.name === 'string' ? gate.name : undefined
  // peak and booked: working sets, and what the job books in them; real: the same peak in real memory.
  let code = 1, peak = 0, real = 0, booked = 0, registered = false, ran = false
  try {
    prewarm(root)
    // Measured before the lock: nobody waits for these seconds.
    const busy = heap.pages && typeof gate?.name === 'string' ? await (wait?.busy ?? busyShare)() : 0
    // A later stage of a walk build already holds the turn, and the light line starts nothing beside a build: it waits in place
    // until the runs that still go have ended, instead of giving the turn up (measured: refused 0.14 GiB short of the
    // compile, 42 s after its first stage had fitted). The admission below has the last word: short there, the stage comes back
    // here (acp.64: it saw its memory free, measured 13 MB short a moment later and gave the whole build up).
    const holding = solo && Number.isFinite(wait?.holdUntil), firstStopGiB = stopGiB
    let smallest, told = false
    // Half an hour; after that while little is missing or the gap shrinks, and never past the ticket's own time.
    const goesOn = short => {
      const now = Date.now()
      if (!smallest || short < smallest.short - SHRINK_STEP) smallest = { short, at: now }
      return now < wait.holdUntil || now < wait.limit && (short < NEARLY_BYTES || now - smallest.at < SHRINK_MS)
    }
    const tell = short => {
      if (told) return
      told = true
      console.error('gate-slot: ' + label + ' holds its turn and waits for ' + (Math.ceil(short / GiB * 100) / 100).toFixed(2) +
        ' GiB, until ' + new Date(wait.holdUntil).toISOString() + ', and while little is missing or the gap shrinks until ' +
        new Date(wait.limit).toISOString() + ' at the latest')
    }
    const admission = async data => {
      const peers = running(data)
      // acp.64: behind a job that nothing runs beside (a signed-in walk, a build) a job of a list waits as long as that one runs, and its own
      // time starts again, to the end of the list at the latest (measured: both lines of a landing list gave up behind a walk).
      if (wait?.list && name) {
        const file = listFile(root, name)
        if (peers.some(p => !p.shared)) {
          fs.mkdirSync(waiting(root), { recursive: true })
          write(file, { until: Math.min(wait.list, Date.now() + MEMORY_WAIT_MS) })
        }
        try { until = Math.max(until, read(file, { until }).until) } catch { /* a torn file: the ticket's own time */ }
      }
      const head = !gate || gate.ready(peers)
      // Without --wait-until only the head's own memory shortfall gets the default wait: any other turn is as before.
      if (until === undefined && wait?.ms >= 0 && head && typeof gate?.name === 'string') {
        soft = true; name = gate.name
        until = softUntil(root, name) ?? Date.now() + wait.ms
      }
      const late = until !== undefined && Date.now() >= until
      // Not the head: the tickets before it, when every slot is accounted for. An error there is no pass.
      let ahead
      if (!head) try { ahead = gate.pass?.(peers) } catch (error) { passFailed(root, gate.name, 'pass check', error) }
      // Only the head keeps a head marker (acp.30): a ticket that is not the head drops one it left as the head.
      if (typeof gate?.name === 'string') {
        if (!head) headUnmark(root, gate.name)
        if (head) unbid(root, gate.name)
        else bid(root, gate.name, { type, heap: { ...heap, ...(heap.one && { one: { heap: heap.one.heap } }) }, full, solo: alone,
          stopGiB: heap.look ? BESIDE_GIB : stopGiB, reserveGiB: aloneGiB, label, file: gate.file })
      }
      // Why this attempt did not start, for its receipt (heavy-ticket.cjs keeps the last few): a wait nobody can explain comes back.
      const explain = why => gate?.decision?.held?.({ why, need: job.need, free: free(),
        unmarked: (ahead || []).filter(ticket => !waiter(root, ticket) && !bidOf(root, ticket)).slice(0, 5) })
      if (!head && !ahead && until === undefined) { explain('is not at the head of the queue, or a slot has no known owner'); return WAIT }
      function refuse(resource, shortfall, reason) {
        job.refusal = { resource, shortfall, reason, refusedAt: stamp() }
        gate?.decision?.(job.refusal)
        if (typeof gate?.name === 'string') unmark(root, gate.name)
        if (typeof gate?.name === 'string') headUnmark(root, gate.name)
        return 75
      }
      const held = peers.reduce((sum, p) => sum + stillTakes(root, p), 0)
      const keep = (peers.length ? BESIDE_GIB : stopGiB) * GiB
      const plan = plannedPeak(data, type, heap)
      // Short of memory beside what runs, while the same job with one worker fits: that run, from here on (its key, its
      // need, its record). execute() below gets the choice and starts the command with --maxWorkers=1.
      const one = !full && !solo && oneWorkerPlan(data, type, heap, plan, free() - held - keep)
      if (one) {
        ;({ key, heap } = one)
        job.oneWorker = needFor(plan.peak)
        delete job.peakKey
        Object.assign(job, key !== type && { peakKey: key }, heap.workers && { workers: heap.workers })
      }
      const { own, bound, peak, real: measured } = one || plan
      const kept = measured ? data.realPeaks : data.peaks
      if (measured) job.measure = REAL
      else delete job.measure
      // A plan from a baseline, not a measurement under the planning key, prints and records it (the whole tsc's seed too).
      if (heap.within ? bound : own ? own !== kept[key] : peak !== kept[type]) job.baseline = peak
      const size = sizeOf(data, type, one || plan, { full, solo: alone })
      job.need = needFor(peak)
      // A walk build is let in for its biggest stage, not for its small first one: a later stage may not wait, so it would be
      // refused at once (measured: in on 1.5 GiB for the preflight, refused a minute later 0.63 GiB short of the compile's 6.4).
      if ((solo || (size.build && peers.length)) && job.need) job.need = Math.max(job.need, ...(disk.following ?? []).map(stage => needFor(plannedPeak(data, stage, {}).peak) || 0))
      if (full && !job.need) throw Error('Missing measured peak for full types: ' + type)
      if (heap.workers && !own) console.error('gate-slot: ' + key + ' plans from ' + type + ' until it has its own peak')
      if (heap.capMiB && !own) {
        job.need = size.need
        console.error('gate-slot: ' + key + ' plans from its heap cap ' + heap.capMiB + ' MiB + ' + HEAP_OVERHEAD_MIB +
          ' MiB non-heap estimate, or the measured whole check if lower, until it has its own peak')
      }
      if (solo && !job.need) throw Error('Missing measured peak for exclusive job: ' + type)
      if (type === NEXT_START_WALK && !job.need) {
        job.need = size.need
        job.baseline = WALK_BASELINE
      }
      job.shared = size.shared
      if (size.look) job.look = true
      if (size.build) job.build = true
      booked = measured ? sizeOf(data, type, planIn(data, type, heap), { full, solo }).need : job.need
      const short = (extra = 0) => job.need + held + keep + extra - free()
      const more = bytes => 'needs ' + (Math.ceil(bytes / GiB * 100) / 100).toFixed(2) + ' GiB more'
      const deadline = until !== undefined && new Date(until).toISOString()
      // This waiter's own marker from its last attempt: the helper gain it keeps and when its helpers resumed.
      const prior = name ? waiter(root, name, true) : undefined
      let gain = keptGain(prior)
      // Without --wait-until every hold is today's WAIT (and, short of memory, the same marker: a smaller job may pass it,
      // or it blocks every ticket behind it). With it a hold is a WAIT
      // until the deadline (marked as a memory wait when RAM is what it lacks,
      // so a smaller job may pass it), then a refusal with the reason. A turn
      // held by others counts as at least one byte short. A refusal for queue position is resource 'queue'.
      // A held turn that is short comes back to wait; what a helper pause put into the ledger leaves it meanwhile.
      function onHold(short) {
        tell(short)
        if (registered) save(root, data, peers)
        return HOLD_ON
      }
      function hold(why, shortfall, memory, resource = 'ram') {
        explain(why)
        if (holding && memory && goesOn(shortfall)) return onHold(shortfall)
        // acp.30: the head that cannot start only because measured suites run marks itself for a backfill beside them:
        // exclusive (it waits for the gate to empty) or ram (it lacks memory beside them). Any other hold drops it.
        if (head && typeof gate?.name === 'string') {
          if (backfillOn() && !late && peers.length && peers.every(p => p.shared && p.need > 0) && (memory || !job.shared))
            headMark(root, gate.name, { ticket: gate.name, label, type, key, kind: job.shared ? 'ram' : 'exclusive', ...(job.build && { build: true }),
              need: job.need, at: Date.now(), running: peers.map(p => p.id) })
          else headUnmark(root, gate.name)
        }
        // A build's later stage holds the turn beside a look: it is refused here, never sent back to the queue.
        if (until === undefined && !wait?.later) {
          // The marker lives as long as one poll vouches for it; when the ticket gives up is unchanged.
          if (typeof gate?.name === 'string') {
            if (memory) mark(root, gate.name, { ticket: gate.name, label, type, need: job.need, reserveGiB: aloneGiB,
              until: Date.now() + WAITER_FRESH_MS, at: Date.now() })
            else unmark(root, gate.name)
          }
          return WAIT
        }
        // The default wait ends only a memory shortfall: any other hold waits on, and its clock starts again.
        if (!wait?.later && (!late || (soft && !memory))) {
          if (name && memory) {
            if (!prior && resource !== 'processor') console.error('gate-slot: ' + label + ' ' + why + ', waiting until ' + deadline)
            mark(root, name, { ticket: name, label, type, need: job.need, reserveGiB: aloneGiB, until, at: Date.now(),
              ...(soft && { softUntil: until }),
              ...(gain && { helperGain: gain.bytes, gainAt: gain.at }),
              ...(Number.isFinite(prior?.resumedAt) && { resumedAt: prior.resumedAt }) })
          } else if (name) unmark(root, name)
          return WAIT
        }
        const reason = label + ' ' + why + (wait?.later ? '; a later stage of a build never waits in the queue' : '; --wait-until ' + deadline + ' passed')
        console.error('gate-slot: ' + reason)
        const result = refuse(resource, Math.max(1, Math.ceil(shortfall)), reason)
        if (!registered) {
          data.last = { ...job, endedAt: stamp(), code: result }
          save(root, data, peers)
        }
        return result
      }
      let passing = false, takeBack = 0, fill
      if (!head) {
        const rule = passRule(root, data, job, key, peers, ahead, { free, nearest: gate.nearest && (() => gate.nearest()),
          failed: error => passFailed(root, gate.name, 'nearest lane check', error) })
        const extra = rule.rows.reduce((sum, w) => sum + (w?.need || 0), 0)
        if (rule.why) return hold(rule.why, short(extra), short() > 0, 'queue')
        fill = rule.fill
        if (rule.passedNearest) job.passedNearest = rule.passedNearest
        passing = true
        // Helpers a waiter resumed a moment ago take that memory back: fit beside it.
        takeBack = rule.takeBack
        if (takeBack) job.helperTakeBack = takeBack
      }
      if (peers.length && !beside(job, peers))
        return hold('waits for ' + peers.length + ' running job' + (peers.length > 1 ? 's' : '') + ' it cannot share with',
          short(), false)
      // What the running jobs may still take (stillTakes), the full booking of those that have only just started.
      const peersBooked = peers.reduce((sum, p) => sum + p.need, 0)
      job.reserved = held
      // A build with the 2 GiB stop (a landing's whole type check) keeps 4 beside a look, or both would be stopped together.
      if (peers.length && job.build) stopGiB = job.stopGiB = BESIDE_GIB
      let required = job.need + job.reserved + keep + takeBack
      const besideHelpers = takeBack ? ' beside ' + Math.ceil(takeBack / MiB) + ' MiB resumed helpers take back' : ''
      if (peers.length && free() < required)
        return hold(more(required - free()) + ' beside running jobs' + besideHelpers, short(takeBack), true)

      // acp.52: memory is there, the processor may not be. The clock starts at the first such wait and stays with the ticket. The marker
      // is a memory waiter's, so a smaller job may pass.
      if (busy >= FULL_SHARE && !late) {
        const file = cpuFile(root, gate.name)
        let row
        try { row = read(file, undefined) } catch { /* a torn file starts the clock again */ }
        const since = row?.since > 0 ? row.since : Date.now()
        if (Date.now() - since < PAGES_WAIT_MS) {
          const why = 'waits: the processor is full (' + Math.round(busy * 100) + '%) and this job draws pages in a browser; it starts at ' +
            new Date(since + PAGES_WAIT_MS).toISOString() + ' at the latest'
          if (!row?.since) {
            console.error('gate-slot: ' + label + ' ' + why)
            fs.mkdirSync(waiting(root), { recursive: true })
            write(file, { since })
          }
          return hold(why, 1, true, 'processor')
        }
      }

      // Pauses remain exclusive. A helper resuming when its owner finishes
      // must not take memory reserved by another suite. A passer never pauses;
      // a waiter pauses again only when its kept gain would now be enough (or
      // at its deadline), so helpers are not stopped and restarted every poll.
      const jobs = [...peers, job]
      const before = free()
      const pause = !passing && (late || !(gain && before + gain.bytes < required))
      let paused = 0
      for (const helper of pause ? helpers(root).sort((a,b) => b.distance - a.distance) : []) {
        if (free() >= required || peers.length) break
        job.shared = false
        const item = { what: helper.label, by: label, job: job.id, helper: helper.id, pausedAt: stamp() }
        data.pauses.push(item)
        save(root, data, jobs)
        registered = true
        paused++
        if (!await acknowledged(root, item, true)) throw Error('Pause unconfirmed: ' + helper.label)
      }
      job.freeStart = free()
      if (paused) {
        const measured = Math.max(0, job.freeStart - before)
        if (!(gain?.bytes > measured)) gain = { bytes: measured, at: Date.now() }
      }
      if (peers.length && job.freeStart < required)
        return hold(more(required - job.freeStart) + ' beside running jobs' + besideHelpers, short(takeBack), true)
      // Rule: keep 4 GiB whenever it fits after helper pauses. The same
      // chosen floor goes to the live child monitor.
      if (solo && !passing && job.freeStart < required) {
        stopGiB = job.stopGiB = 2
        required = job.need + stopGiB * GiB
      }
      if (gate) job.slot = gate.slot
      // Re-read after the FIFO wait and any helper acknowledgements, under
      // the same admission lock as RAM. A disk refusal is terminal, never WAIT.
      job.disk = diskPlan(root, type, {...disk, data, peers})
      // A RAM wait (and a passer that does not fit) holds before the ledger records it.
      if (!job.disk.shortfall && job.freeStart < required && (passing || (until !== undefined && !late)))
        return hold(more(required - job.freeStart) + besideHelpers, required - job.freeStart, true)
      if (holding && !job.disk.shortfall && job.freeStart < required && goesOn(required - job.freeStart))
        return onHold(required - job.freeStart)
      if (peers.length && !job.disk.shortfall) {
        job.disk.concurrent = true
        for (const peer of peers) if (peer.disk) peer.disk.concurrent = true
      }
      // In the ledger before the lock is released, so a second backfill beside the same head waits (one at a time).
      if (fill) job.backfilledBehind = fill
      save(root, data, jobs)
      registered = true
      if (job.disk.shortfall) {
        console.error('gate-slot: ' + job.disk.reason)
        return refuse('disk', job.disk.shortfall, job.disk.reason)
      }
      if (job.freeStart < required) {
        const reason = label + ' ' + more(required - job.freeStart) + (!late ? '' :
          soft ? '; waited ' + Math.round(wait.ms / 60000) + ' min for memory' : '; --wait-until ' + deadline + ' passed')
        console.error('gate-slot: ' + reason + '. Open programs: ' + programs())
        return refuse('ram', required - job.freeStart, reason)
      }
      if (gate) gate.enter(job)
      if (typeof gate?.name === 'string') unbid(root, gate.name)
      if (heap.pages && typeof gate?.name === 'string') fs.rmSync(cpuFile(root, gate.name), { force: true })
      if (typeof gate?.name === 'string') unmark(root, gate.name)
      if (typeof gate?.name === 'string') headUnmark(root, gate.name)
      if (wait?.list && name) fs.rmSync(listFile(root, name), { force: true })
      job.admittedAt = stamp()
      gate?.decision?.({ admittedAt: job.admittedAt, ...(fill && { backfilledBehind: fill }) })
      if (fill) console.error('gate-slot: ' + label + ' backfills beside the head ' + fill.label + ' (' + fill.kind +
        ' wait): expected end ' + fill.expectedEnd + ' (p90 ' + Math.round(fill.p90Ms / 1000) + ' s of ' + fill.runs +
        ' runs), the head can start at ' + fill.headStart + ' at the earliest')
      if (job.oneWorker) console.error('gate-slot: ' + label + ': runs with one worker (--maxWorkers=1), measured: it needs ' +
        (job.need/GiB).toFixed(2) + ' GiB and fits now; the default run needs ' + (job.oneWorker/GiB).toFixed(2) + ' GiB')
      if (job.passedNearest) console.error('gate-slot: ' + label + ' passes the nearest lane ' + job.passedNearest +
        ': nothing measured runs and that lane cannot fit; it keeps its place and the next chance')
      if (job.baseline) console.error('gate-slot: ' + type + ' planning from completed ' +
        (type === NEXT_START_WALK ? 'dev walk ' : 'sweep ') +
        job.baseline.label + ' (' + job.baseline.bytes + ' bytes, ' + job.baseline.time + ')')
      console.error('gate-slot: ' + type + ' free ' + (job.freeStart/GiB).toFixed(2) + ' GiB, need ' +
        (job.need ? (job.need/GiB).toFixed(2) + ' GiB' : 'first real run') +
        ', peers ' + (job.reserved/GiB).toFixed(2) + ' GiB, reserve ' + (peers.length ? BESIDE_GIB : stopGiB) + ' GiB' +
        (peersBooked > job.reserved ? ', peers booked ' + (peersBooked/GiB).toFixed(2) + ' GiB' : '') +
        ', disk after projected writes ' + ((job.disk.free-job.disk.growth-job.disk.reserved)/GiB).toFixed(2) + ' GiB')
      return 0
    }
    let status
    for (;;) {
      if (holding) {
        const looks = running(state(root)).filter(p => p.look)
        const required = needFor(plannedPeak(state(root), type, heap).peak) + (looks.length ? BESIDE_GIB : 2) * GiB +
          looks.reduce((sum, p) => sum + stillTakes(root, p), 0)
        for (let short; (short = required - free()) > 0 && goesOn(short); await delay(wait.pollMs ?? 5000)) tell(short)
        stopGiB = job.stopGiB = firstStopGiB
      }
      status = await locked(root, admission)
      if (status !== HOLD_ON) break
      await delay(wait.pollMs ?? 5000)
    }
    if (status) return (code = status)
    // Sample at most once per second on the existing guard, plus at exit.
    // Unavailable telemetry after admission must not disable the RAM guard.
    let next = 0, since
    const observeDisk = () => {
      try {
        const remaining = (disk.available || diskFree)(root)
        if (Number.isSafeInteger(remaining) && remaining >= 0)
          job.disk.observed = Math.max(job.disk.observed || 0, job.disk.free - remaining)
      } catch { /* retain the preceding sample */ }
    }
    if (full) job.typeMemory = {minFreeBytes:null, sampleCount:0, maxGapMs:0}
    try {
      code = await execute((bytes, now, realBytes, realNow) => {
        peak = Math.max(peak, bytes || 0)
        real = Math.max(real, realBytes || 0)
        if (Date.now() < next) return
        next = Date.now() + 1000
        const use = job.measure ? { now: realNow, peak: real } : { now, peak }
        if (use.now > 0) noteUse(root, job.id, { ...use, since: since ??= Date.now() })
        observeDisk()
      }, stopGiB, job.typeMemory, !!job.oneWorker)
      ran = true
    } finally {
      observeDisk()
      if (full) console.error('gate-slot: full types RAM ' + JSON.stringify(job.typeMemory))
    }
    return code
  } finally {
    if (registered) prewarm(root)
    try { fs.rmSync(useFile(root, job.id), { force: true }) } catch { /* it grows old and counts for nothing */ }
    if (registered) await locked(root, async data => {
      const current = running(data)
      // Never teach both peers the same host-wide growth. A peer can have
      // arrived and finished between this admission and this completion.
      if (current.find(p => p.id === job.id)?.disk?.concurrent) job.disk.concurrent = true
      if (job.disk?.observed && !job.disk.concurrent) {
        data.diskPeaks ??= {}
        data.diskPeaks[type] = {bytes:job.disk.observed, label, time:stamp()}
      }
      // A heap-limit exit is a failed check. Its peak is still the real size of that capped run.
      if (code === OOM_EXIT && (type === 'build-types' || type === 'typescript')) {
        job.oom = true
        console.error('gate-slot: ' + key + ' ran out of heap (exit ' + code + '): failed, never a pass. ' +
          'Raise the cap or split the check.')
      }
      // What this run teaches the records of one measure (peaks). bytes: its peak, need: what it was booked at, both in that measure.
      const time = stamp()
      const learn = (peaks, bytes, need, mark) => {
        const last = peaks[key]
        const record = { bytes, stopped: code === 125, label, time, ...mark,
          ...(heap.capMiB && { capMiB: heap.capMiB }), ...(job.oom && { oom: true }) }
        // What a node:test row ran sizes other file lists once it completed (nodeRowPeak). A guard stop never records below what
        // the stopped run was booked at. Any other failed run (an early crash measures nothing) never lowers such a record.
        if (heap.row?.dirs && (code === 0 || record.stopped || last?.row)) {
          record.row = heap.row
          if (record.stopped) record.bytes = Math.max(bytes, Math.ceil((need || 0) / SET_MARGIN))
          else if (code !== 0 && last.bytes > bytes) Object.assign(record, { bytes: last.bytes, stopped: last.stopped })
        }
        // A stopped run (or a heap-limit exit) can raise its key's need, never lower it below the last completed
        // peak (one suite completed at 1,330 MiB, then a stop at 961 MiB kept 1,330). A completed run may lower it.
        if (record.stopped || record.oom) {
          const completed = last && !(last.stopped || last.oom) ? last : last?.completed
          if (Number.isSafeInteger(completed?.bytes) && completed.bytes > 0)
            record.completed = { bytes: completed.bytes, label: completed.label, time: completed.time }
        }
        if (heap.within) {
          const sets = keptSets(last?.sets, heap.within, code, bytes, need, label, time)
          if (sets) record.sets = sets
        }
        peaks[key] = record
      }
      // An unrecognised command that failed below its booking measured nothing sure (an early crash): it keeps what it had.
      const sure = code === 0 || code === 125 || !heap.command
      if (peak && (sure || peak > booked)) learn(data.peaks, peak, booked)
      // A stopped run (or a heap-limit exit) measured a lower bound: it raises a booking made in the new measure, and never makes
      // the first record there; it raises the old record, which the job was booked from.
      if (real && (job.measure ? sure || real > job.need : sure && code !== 125 && !job.oom))
        learn(data.realPeaks ??= {}, real, job.measure ? job.need : 0, { measure: REAL })
      if (peak) {
        if (job.baseline && type === NEXT_START_WALK) {
          data.walkProfileChanges ??= []
          data.walkProfileChanges.push({
            time: stamp(), change: 'First measured ' + type + ' using the production build',
            label, planningBasis: 'Completed next dev walk, no savings assumed', baseline: job.baseline,
          })
        }
      }
      // A ticket that paused helpers and still waits for memory is no job yet.
      // acp.30: a run that ended with exit 0 keeps its run time under its
      // plan key, the newest RUNS_KEPT, for backfill estimates. A guard stop, heap exit, signal or throw never counts.
      const ms = Date.now() - Date.parse(job.admittedAt)
      if (ran && code === 0 && Number.isSafeInteger(ms) && ms > 0) {
        data.runs ??= {}
        data.runs[key] = [...(Array.isArray(data.runs[key]) ? data.runs[key] : []), { ms, label, time, ...(peak && { bytes: peak }), ...(real && { real }) }]
          .slice(-RUNS_KEPT)
      }
      if (job.admittedAt || code !== WAIT) data.last = { ...job, endedAt: stamp(), code }
      const peers = current.filter(p => p.id !== job.id)
      save(root, data, peers) // release only our own helpers, including after errors
      const mine = data.pauses.filter(p => p.job === job.id)
      for (const item of mine) {
        if (await acknowledged(root, item, false)) item.resumedAt = stamp()
        else console.error('gate-slot: RESUME REQUIRED ' + item.what)
      }
      if (mine.length) save(root, data, peers)
      // A waiter that paused helpers records when they resumed: for a few minutes a passer fits beside their memory.
      if (name && code === WAIT && !job.admittedAt && mine.some(p => p.resumedAt)) {
        const row = waiter(root, name, true)
        if (row) mark(root, name, { ...row, resumedAt: Date.now() })
      }
    })
  }
}

// The parent alone can stop and restart its own child. If the heavy launcher
// disappears, PID liveness releases the pause even before a coordinator round.
async function supervise(root, label, distance, start) {
  if (!Number.isSafeInteger(distance) || distance < 0) throw Error('Invalid merge distance')
  const item = { id: randomUUID(), label, distance, pid: process.pid, startedAt: stamp() }
  const path = join(registry(root), item.id + '.json')
  fs.mkdirSync(registry(root), {recursive:true})
  let worker
  try {
    for (;;) {
      const data = state(root)
      const active = running(data)
      const pause = data.pauses.find(p => !p.resumedAt && p.helper === item.id && active.some(job => job.id === p.job))
      if (pause && !item.pausedBy) {
        if (worker) { await worker.stop(); worker = null }
        item.pausedBy = pause.job
        write(path, item)
      } else if (!pause && !worker) {
        worker = start()
        item.pausedBy = null
        write(path, item)
      }
      if (worker && worker.done) return worker.code
      await delay(250)
    }
  } finally {
    if (worker && !worker.done) await worker.stop()
    fs.rmSync(path, {force:true})
  }
}

// acp.62: the memory a job of this type books, from what was measured; with one worker when that is less. 0: nothing known.
function plannedNeed(root, type, heap) {
  const data = state(root), plan = plannedPeak(data, type, heap)
  const one = heap.one && oneWorkerPlan(data, type, heap, plan, needFor(plan.peak) - 1)
  return sizeOf(data, type, one || plan).need || 0
}

module.exports = { diskFloor, plannedNeed, withMemory, supervise, pauseAlert, jobType, needFor, peakFor, sweepOutput, NEXT_START_WALK, diskPlan,
  typesRun, peakKey, workerCount, heapExhausted, HEAP_CEILING_MIB, HEAP_OVERHEAD_MIB, OOM_EXIT, waitUntil, waiter, WAITER_FRESH_MS,
  WAIT_UNTIL_MAX_MS, MEMORY_WAIT_MS, holder, START_TTL_MS, runTime, backfill, blockedHead, RUNS_KEPT, RUNS_MIN, canStart, nodeTestKey, nodeRow, partOf, commandHash, stillTakes, noteUse,
  replaceFile, drawsPages, FULL_SHARE, PAGES_WAIT_MS }
