'use strict'

// The ledger remains readable without the writer lock. Helpers own their
// children and retain the command in memory; no replay of commands on disk.
const fs = require('node:fs')
const { join, relative, resolve, dirname } = require('node:path')
const { freemem } = require('node:os')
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
function read(path, fallback) {
  try { return JSON.parse(fs.readFileSync(path, 'utf8')) }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
}
function write(path, value) {
  const tmp = path + '.' + randomUUID()
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
    fs.renameSync(tmp, path)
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
function partOf(args, scripts) {
  const files = args.filter(arg => /^[^-].*\.test\.tsx?$/.test(arg))
  const whole = files.length && wholeConfig(args.filter(arg => !files.includes(arg)))
  if (!whole) return
  const script = scriptFor(args.filter(arg => !files.includes(arg)), scripts)
  const bases = [script && [script, script], ['vitest:' + whole.name, 'vitest:' + whole.name + '@default']].filter(Boolean)
  return { name: whole.name, keys: [...(whole.workers ? bases.map(([type]) => type + '@workers' + whole.workers) : []), ...bases.map(([, key]) => key)] }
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
function nodeTestKey(args, cwd = process.cwd()) {
  // watch is a flag; in a unit test's file name it says nothing. The other words still count in a file name.
  const words = args.map(arg => /\.test\.[cm]?js$/.test(arg) ? arg.replace(/\bwatch\b/gi, '') : arg).join(' ')
  if (args[0] !== 'node' || args[1] !== '--test' || EXCLUSIVE_WORDS.test(words)) return
  const kept = args.slice(2).filter(arg => !/^--test-reporter(?:-destination)?=/.test(arg))
  const folder = relative(treeRoot(cwd), resolve(cwd)).replaceAll('\\', '/') || '.'
  if (!/^[\w./-]+$/.test(folder)) return
  return 'node-test:' + folder + '#' + createHash('sha1').update(folder + '\0' + kept.join('\0')).digest('hex').slice(0, 10)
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
    const name = /^vitest\.(owner-fixes|user-media)\.config\.ts$/.exec(args[4])?.[1]
    const output = sweepOutput(args.slice(5))
    if (name && /^(?:.*\/acp-lane-\d{3,4}\/)?\.deploy-temp\/\d{3,4}-batch-[a-f0-9]{10}-[a-z0-9]+\/(owner-fixes|user-media)\.json$/.exec(output)?.[1] === name)
      return 'vitest:' + name
  }
  // acp.30 P1: a whole config with no npm script of its own (evals, drafts, owner-fixes in a track check) keys as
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
function needFor(peak) {
  // An incomplete run measured a lower bound: a guard stop, or a heap-limit exit (oom; one solo type check
  // reached 10.05 GB at a 9216 MiB heap, still growing). Reserve a margin for the next step. It never plans
  // below the last completed peak of its key, kept on its record (completed; see the completion in withMemory).
  if (!Number.isSafeInteger(peak?.bytes) || peak.bytes <= 0) return 0
  if (!(peak.stopped || peak.oom)) return peak.bytes
  const floor = Number.isSafeInteger(peak.completed?.bytes) && peak.completed.bytes > 0 ? peak.completed.bytes : 0
  return Math.max(Math.ceil(peak.bytes * 1.1), floor)
}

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
const peakKey = (type, { capMiB, part, whole, workers, dflt, within } = {}) =>
  type + (within ? '@of-' + within.name : '') + (whole ? '@whole' : '') + (part ? '@part' + part.replace('/', 'of') : '') + (capMiB ? '@cap' + capMiB : '') +
  (workers ? '@workers' + workers : '') + (dflt ? '@default' : '')

// Example baselines: the largest comparable completed whole configs the source project measured (bytes).
// Replace them with your own measurements or empty the table. A larger measured peak in peaks[type] wins.
const sweepBaselines = {
  'vitest:owner-fixes': {bytes:1653366784, stopped:false, label:'example-owner-fixes-0123456789-r1', time:'2026-12-16T00:00:00.000Z'},
  'vitest:user-media': {bytes:1357430784, stopped:false, label:'example-user-media-0123456789-r2', time:'2026-12-17T00:00:00.000Z'},
  'test:scenarios': {bytes:7588843520, stopped:false, label:'example-scenarios-0123456789-r3', time:'2026-12-17T00:00:00.000Z'},
  // That run was a sweep (--maxWorkers=1): its own key since the worker count joined the key.
  'test:scenarios@workers1': {bytes:7588843520, stopped:false, label:'example-scenarios-0123456789-r3', time:'2026-12-17T00:00:00.000Z'},
  // The last complete whole tsc of a large checkout, the measurement the typescript key held before it was split.
  'typescript@whole': {bytes:10472169472, stopped:false, label:'example-tsc-0123456789-r4', time:'2026-12-15T00:00:00.000Z'},
}
function peakFor(data,type) {
  // A node:test row's key hashes its file list, so one new test file makes a new, unmeasured key: plan it from the largest
  // measured row of the same folder. The live monitor still guards the reserve.
  const measured = data.peaks[type] ?? (/^node-test:/.test(type) ? Object.keys(data.peaks)
    .filter(key => key.startsWith(type.slice(0, type.indexOf('#') + 1))).map(key => data.peaks[key])
    .sort((a, b) => needFor(b) - needFor(a))[0] : undefined)
  const baseline = sweepBaselines[type]
  return needFor(baseline) > needFor(measured) ? baseline : measured
}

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
// A queued ticket that waits for memory leaves a marker named after its queue
// ticket (gate-slot.sh checks the head's marker before a pass attempt). A waiter
// re-checks every poll; one silent for a minute, or past its time, is not passed.
const waiting = root => join(registry(root), 'waiting')
const WAITER_FRESH_MS = 60000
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
  const ends = []
  for (const p of peers) {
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

// wait.until (ms, from --wait-until): a RAM shortfall keeps the queued ticket and
// re-checks at every poll (WAIT) until free RAM fits or the time passes, then
// refuses (75) with the reason. A disk shortfall stays terminal at once.
async function withMemory(root, label, type, execute, free = freemem, programs = ownerCandidates, gate, disk = {}, heap = {},
  wait = {}) {
  const full = gate?.fullTypes === true && (type === 'build-types' || type === 'typescript')
  const solo = (gate?.capacity === 'scenarios' && type === 'test:scenarios') ||
    (gate?.capacity === 'walk-build' && ['typescript','build-compile','build-generate'].includes(type))
  let stopGiB = full || type === 'signed-in-walk' || type === NEXT_START_WALK ? 2 : 4
  // The reserve this job is admitted with when nothing measured runs (a solo job drops to 2 GiB then), kept in its
  // waiter marker so a passer can judge whether it would fit (fitsAlone).
  const aloneGiB = solo ? 2 : stopGiB
  const job = { id: randomUUID(), pid: process.pid, label, type, startedAt: stamp(), stopGiB }
  const key = peakKey(type, heap)
  if (key !== type) Object.assign(job, { peakKey: key }, heap.capMiB && { capMiB: heap.capMiB }, heap.part && { part: heap.part },
    heap.workers && { workers: heap.workers })
  const until = Number.isFinite(wait?.until) ? wait.until : undefined
  const name = until !== undefined && typeof gate?.name === 'string' ? gate.name : undefined
  let code = 1, peak = 0, registered = false, ran = false
  try {
    prewarm(root)
    const status = await locked(root, async data => {
      const peers = running(data)
      const late = until !== undefined && Date.now() >= until
      const head = !gate || gate.ready(peers)
      // Not the head: the tickets before it, when every slot is accounted for. An error there is no pass.
      let ahead
      if (!head) try { ahead = gate.pass?.(peers) } catch (error) { passFailed(root, gate.name, 'pass check', error) }
      // Only the head keeps a head marker (acp.30): a ticket that is not the head drops one it left as the head.
      if (!head && typeof gate?.name === 'string') headUnmark(root, gate.name)
      if (!head && !ahead && until === undefined) return WAIT
      function refuse(resource, shortfall, reason) {
        job.refusal = { resource, shortfall, reason, refusedAt: stamp() }
        gate?.decision?.(job.refusal)
        if (name) unmark(root, name)
        if (typeof gate?.name === 'string') headUnmark(root, gate.name)
        return 75
      }
      // A capped run, a part or a worker count plans from its own measurement once it has one,
      // before that from the whole check or the default run (a cap, if lower).
      const own = key !== type && needFor(peakFor(data,key)) ? peakFor(data,key) : undefined
      // A default run of a no-script config (no worker flag) never plans from the one-worker sweep rows' peak of the same type.
      // Some files of a config: the first measured whole run bounds them; none measured: the generic suite's peak.
      // A config that only ever runs in part has no whole peak: its last measured part stands in, and the live floor guards it.
      const bound = heap.within && [...heap.within.keys, peakKey(type, { within: heap.within })].map(k => peakFor(data, k)).find(needFor)
      const peak = heap.within ? bound ?? peakFor(data, type) : heap.dflt ? own : own ?? peakFor(data,type)
      // A plan from a baseline, not a measurement under the planning key, prints and records it (the whole tsc's seed too).
      if (heap.within ? bound : own ? own !== data.peaks[key] : peak !== data.peaks[type]) job.baseline = peak
      job.need = needFor(peak)
      if (full && !job.need) throw Error('Missing measured peak for full types: ' + type)
      if (heap.workers && !own) console.error('gate-slot: ' + key + ' plans from ' + type + ' until it has its own peak')
      if (heap.capMiB && !own) {
        job.need = Math.min(job.need || Infinity, (heap.capMiB + HEAP_OVERHEAD_MIB) * MiB)
        console.error('gate-slot: ' + key + ' plans from its heap cap ' + heap.capMiB + ' MiB + ' + HEAP_OVERHEAD_MIB +
          ' MiB non-heap estimate, or the measured whole check if lower, until it has its own peak')
      }
      if (solo && !job.need) throw Error('Missing measured peak for exclusive job: ' + type)
      if (type === NEXT_START_WALK && !job.need) {
        job.need = needFor(WALK_BASELINE)
        job.baseline = WALK_BASELINE
      }
      // acp.30 P1: a measured no-script config (vitest:NAME), package suite (npm-test:PKG) or node:test row shares like a
      // test:NAME suite; unmeasured, or named e2e, playwright, walk, build or watch, it stays exclusive.
      // The changed-files type check (key typescript, never a whole or a landing one) is one small process: 1.4 GiB, under 30 s
      // in 16 runs. As an exclusive head it held the whole queue behind a one-hour suite.
      const light = type === 'typescript' && key === 'typescript' && !full && needFor(data.peaks[type]) > 0
      // Some files of one config (partOf) share too once that config is measured: its whole peak bounds them.
      job.shared = !solo && (SHARED_TYPE.test(type) || !!bound || light) && !EXCLUSIVE_WORDS.test(type + ' ' + (heap.within?.name ?? '')) && job.need > 0
      const held = peers.reduce((sum, p) => sum + (p.need || 0), 0)
      const short = (extra = 0) => job.need + held + stopGiB * GiB + extra - free()
      const more = bytes => 'needs ' + (Math.ceil(bytes / GiB * 100) / 100).toFixed(2) + ' GiB more'
      const deadline = until !== undefined && new Date(until).toISOString()
      // This waiter's own marker from its last attempt: the helper gain it keeps and when its helpers resumed.
      const prior = name ? waiter(root, name, true) : undefined
      let gain = keptGain(prior)
      // Without --wait-until every hold is today's WAIT. With it a hold is a WAIT
      // until the deadline (marked as a memory wait when RAM is what it lacks,
      // so a smaller job may pass it), then a refusal with the reason. A turn
      // held by others counts as at least one byte short. A refusal for queue position is resource 'queue'.
      function hold(why, shortfall, memory, resource = 'ram') {
        // acp.30: the head that cannot start only because measured suites run marks itself for a backfill beside them:
        // exclusive (it waits for the gate to empty) or ram (it lacks memory beside them). Any other hold drops it.
        if (head && typeof gate?.name === 'string') {
          if (backfillOn() && !late && peers.length && peers.every(p => p.shared && p.need > 0) && (memory || !job.shared))
            headMark(root, gate.name, { ticket: gate.name, label, type, key, kind: job.shared ? 'ram' : 'exclusive',
              need: job.need, at: Date.now(), running: peers.map(p => p.id) })
          else headUnmark(root, gate.name)
        }
        if (until === undefined) return WAIT
        if (!late) {
          if (name && memory) {
            if (!prior) console.error('gate-slot: ' + label + ' ' + why + ', waiting until ' + deadline)
            mark(root, name, { ticket: name, label, type, need: job.need, reserveGiB: aloneGiB, until, at: Date.now(),
              ...(gain && { helperGain: gain.bytes, gainAt: gain.at }),
              ...(Number.isFinite(prior?.resumedAt) && { resumedAt: prior.resumedAt }) })
          } else if (name) unmark(root, name)
          return WAIT
        }
        const reason = label + ' ' + why + '; --wait-until ' + deadline + ' passed'
        console.error('gate-slot: ' + reason)
        const result = refuse(resource, Math.max(1, Math.ceil(shortfall)), reason)
        if (!registered) {
          data.last = { ...job, endedAt: stamp(), code: result }
          save(root, data, peers)
        }
        return result
      }
      // A smaller job that fits may pass tickets that wait for memory, never a ticket that is not a waiter, and
      // never the nearest lane (by queueOrder) while a measured job runs or while that lane's waiter would fit
      // (fitsAlone). acp.29: on an idle gate a nearest waiter that cannot fit keeps its place and the next chance,
      // and the next smaller job that fits runs.
      let passing = false, takeBack = 0, fill
      if (!head) {
        const rows = (ahead || []).map(ticket => waiter(root, ticket))
        const extra = rows.reduce((sum, w) => sum + (w?.need || 0), 0)
        const behind = ahead ? 'is queued behind ' + ahead.length + ' earlier ticket' + (ahead.length > 1 ? 's' : '') :
          'is not at the head of the queue'
        // acp.30: a backfill beside the jobs that block the head (backfill() above holds the rules); else the acp.29 pass.
        const blocked = ahead?.length && backfillOn() ? blockedHead(root, ahead[0]) : undefined
        fill = blocked && backfill(data, job, key, peers, blocked)
        if (!fill) {
          if (!ahead || !rows.every(Boolean) || !(job.need > 0) || rows.some(w => !(job.need < w.need)))
            return hold(behind, short(extra), short() > 0, 'queue')
          let nearest
          try { nearest = gate.nearest?.() } catch (error) {
            passFailed(root, gate.name, 'nearest lane check', error)
            return hold(behind, short(extra), short() > 0, 'queue')
          }
          const near = rows.find(w => w.ticket === nearest)
          if (near && (peers.length || fitsAlone(root, near, free)))
            return hold('is queued behind the nearest lane ' + near.label, short(extra), short() > 0, 'queue')
          if (near) job.passedNearest = near.label
        }
        passing = true
        // Helpers a waiter resumed a moment ago take that memory back: fit beside it (the largest, as they share helpers).
        const now = Date.now()
        takeBack = Math.max(0, ...rows.filter(Boolean).map(w => now - w.resumedAt < RESUME_SETTLE_MS &&
          Number.isSafeInteger(w.helperGain) && w.helperGain > 0 ? w.helperGain : 0))
        if (takeBack) job.helperTakeBack = takeBack
      }
      // The monitor records a peak, not current usage. Reserve the full
      // remaining worst case even for peers which have only just spawned.
      if (peers.length && (!job.shared || peers.some(p => !p.shared || !p.need)))
        return hold('waits for ' + peers.length + ' running job' + (peers.length > 1 ? 's' : '') + ' it cannot share with',
          short(), false)
      job.reserved = peers.reduce((sum, p) => sum + p.need, 0)
      let required = job.need + job.reserved + stopGiB * GiB + takeBack
      const besideHelpers = takeBack ? ' beside ' + Math.ceil(takeBack / MiB) + ' MiB resumed helpers take back' : ''
      if (peers.length && free() < required)
        return hold(more(required - free()) + ' beside running jobs' + besideHelpers, short(takeBack), true)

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
        const reason = label + ' ' + more(required - job.freeStart) + (late ? '; --wait-until ' + deadline + ' passed' : '')
        console.error('gate-slot: ' + reason + '. Open programs: ' + programs())
        return refuse('ram', required - job.freeStart, reason)
      }
      if (gate) gate.enter(job)
      if (name) unmark(root, name)
      if (typeof gate?.name === 'string') headUnmark(root, gate.name)
      job.admittedAt = stamp()
      gate?.decision?.({ admittedAt: job.admittedAt, ...(fill && { backfilledBehind: fill }) })
      if (fill) console.error('gate-slot: ' + label + ' backfills beside the head ' + fill.label + ' (' + fill.kind +
        ' wait): expected end ' + fill.expectedEnd + ' (p90 ' + Math.round(fill.p90Ms / 1000) + ' s of ' + fill.runs +
        ' runs), the head can start at ' + fill.headStart + ' at the earliest')
      if (job.passedNearest) console.error('gate-slot: ' + label + ' passes the nearest lane ' + job.passedNearest +
        ': nothing measured runs and that lane cannot fit; it keeps its place and the next chance')
      if (job.baseline) console.error('gate-slot: ' + type + ' planning from completed ' +
        (type === NEXT_START_WALK ? 'dev walk ' : 'sweep ') +
        job.baseline.label + ' (' + job.baseline.bytes + ' bytes, ' + job.baseline.time + ')')
      console.error('gate-slot: ' + type + ' free ' + (job.freeStart/GiB).toFixed(2) + ' GiB, need ' +
        (job.need ? (job.need/GiB).toFixed(2) + ' GiB' : 'first real run') +
        ', peers ' + (job.reserved/GiB).toFixed(2) + ' GiB, reserve ' + stopGiB + ' GiB' +
        ', disk after projected writes ' + ((job.disk.free-job.disk.growth-job.disk.reserved)/GiB).toFixed(2) + ' GiB')
      return 0
    })
    if (status) return (code = status)
    // Sample at most once per second on the existing guard, plus at exit.
    // Unavailable telemetry after admission must not disable the RAM guard.
    let next = 0
    const observeDisk = () => {
      try {
        const remaining = (disk.available || diskFree)(root)
        if (Number.isSafeInteger(remaining) && remaining >= 0)
          job.disk.observed = Math.max(job.disk.observed || 0, job.disk.free - remaining)
      } catch { /* retain the preceding sample */ }
    }
    if (full) job.typeMemory = {minFreeBytes:null, sampleCount:0, maxGapMs:0}
    try {
      code = await execute(bytes => {
        peak = Math.max(peak, bytes || 0)
        if (Date.now() >= next) { next = Date.now() + 1000; observeDisk() }
      }, stopGiB, job.typeMemory)
      ran = true
    } finally {
      observeDisk()
      if (full) console.error('gate-slot: full types RAM ' + JSON.stringify(job.typeMemory))
    }
    return code
  } finally {
    if (registered) prewarm(root)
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
      if (peak) {
        const last = data.peaks[key]
        const record = { bytes: peak, stopped: code === 125, label, time: stamp(),
          ...(heap.capMiB && { capMiB: heap.capMiB }), ...(job.oom && { oom: true }) }
        // A stopped run (or a heap-limit exit) can raise its key's need, never lower it below the last completed
        // peak (one suite completed at 1,330 MiB, then a stop at 961 MiB kept 1,330). A completed run may lower it.
        if (record.stopped || record.oom) {
          const completed = last && !(last.stopped || last.oom) ? last : last?.completed
          if (Number.isSafeInteger(completed?.bytes) && completed.bytes > 0)
            record.completed = { bytes: completed.bytes, label: completed.label, time: completed.time }
        }
        data.peaks[key] = record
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
        data.runs[key] = [...(Array.isArray(data.runs[key]) ? data.runs[key] : []), { ms, label, time: stamp() }]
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

module.exports = { withMemory, supervise, pauseAlert, jobType, needFor, peakFor, sweepOutput, NEXT_START_WALK, diskPlan,
  typesRun, peakKey, workerCount, heapExhausted, HEAP_CEILING_MIB, HEAP_OVERHEAD_MIB, OOM_EXIT, waitUntil, waiter, WAITER_FRESH_MS,
  WAIT_UNTIL_MAX_MS, holder, START_TTL_MS, runTime, backfill, blockedHead, RUNS_KEPT, RUNS_MIN, nodeTestKey, partOf }
