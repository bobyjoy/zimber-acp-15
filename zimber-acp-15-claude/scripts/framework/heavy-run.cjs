'use strict'

// The queue orders admission. Each admitted command gets its own live monitor.
const { spawn, execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { existsSync, readFileSync, rmSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, utimesSync, statSync, unlinkSync } = require('node:fs')
const { freemem, homedir, tmpdir } = require('node:os')
const { join, resolve, basename, dirname } = require('node:path')
const { nodeRow, partOf, commandHash, withMemory, canStart, drawsPages, supervise, jobType, plannedNeed, sweepOutput, typesRun, waitUntil, workerCount, NEXT_START_WALK, MEMORY_WAIT_MS } =
  require('./heavy-memory.cjs')
const { queueOrder, cards, treeOf } = require('./heavy-priority.cjs')

function spawnJob(shell, args, env) {
  const options = { stdio: 'inherit', env, windowsHide: true }
  if (process.platform !== 'win32') return spawn(shell, args, { ...options, detached: true })

  // ProcessStartInfo takes a Windows command line. Match Node's quoting for
  // backslashes before a quote or the end of an argument. Never eval user input.
  env.ACP_JOB_SHELL = shell
  env.ACP_JOB_ARGS = args.map(a => '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"').join(' ')
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = readFileSync(join(__dirname, 'heavy-run.ps1'), 'utf8')
  return spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], options)
}

// POSIX launches each command in its own process group. Count only the
// resident memory of that group, never host-wide deltas from unrelated jobs.
function groupBytes(pid, rows) {
  let bytes = 0
  for (const row of rows.split('\n')) {
    const [group,rss] = row.trim().split(/\s+/).map(Number)
    if (group === pid && rss > 0) bytes += rss * 1024
  }
  return bytes
}
function stopGroup(pid, signal) {
  try { process.kill(-pid, signal) } catch (e) {
    if (e.code !== 'ESRCH') console.error('gate-slot: check owned job cleanup', pid)
  }
}
// Free memory is below the guard's floor. Is it a run of the small line (codex-acp/light-run.mjs) that holds more than it asked for? Then that one gives
// way: it is named in gives-way.txt, stops its own programs within about 2 s, and our job goes on when memory is back above the floor. Read from
// files, no list of programs. Why: measured, two groups were stopped inside their numbers, while a list booked at 1.5 GB held 2.8.
const LIGHT = () => join(process.env.LIGHT_RUN_HOME || join(homedir(), '.claude'), 'light-runs')
function overBooked(dir = LIGHT(), now = Date.now()) {
  const file = join(dir, 'gives-way.txt'), living = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
  try { if (now - statSync(file).mtimeMs < 15000) return Number(readFileSync(file, 'utf8')) } catch { /* nobody is named */ }
  let worst
  try {
    for (const name of readdirSync(dir)) {
      const pid = Number(/^(?:long-)?(\d+)\.txt$/.exec(name)?.[1])
      if (!pid) continue
      const text = readFileSync(join(dir, name), 'utf8'), asked = Number(/^asked ([\d.]+) GB/m.exec(text)?.[1]), held = Number([...text.matchAll(/^held ([\d.]+) GB$/gm)].at(-1)?.[1])
      if (held > asked && !(worst?.over >= held - asked) && living(pid)) worst = { pid, over: held - asked }
    }
    if (!worst) return 0
    try { unlinkSync(file) } catch { /* there was none */ }
    writeFileSync(file, String(worst.pid), { flag: 'wx' })
  } catch { /* a run has just ended, or another guard named one */ }
  return worst?.pid ?? 0
}
// So long the guard waits for that run, and never while a quarter of the floor is gone too.
const GIVE_WAY_MS = 5000, HARD_SHARE = 0.75
function run(shell, argv, free = freemem, interval = 250, observe = () => {}, stopGiB = 4, onChild, stats) {
  const win = process.platform === 'win32'
  const env = { ...process.env }
  delete env.ACP_GATE_LABEL
  if (env.ACP_PREV_ARG_CONV) env.MSYS2_ARG_CONV_EXCL = env.ACP_PREV_ARG_CONV
  else delete env.MSYS2_ARG_CONV_EXCL
  delete env.ACP_PREV_ARG_CONV
  // PowerShell compiles the Job bindings on startup. Sample only after it has started Bash.
  const ready = win && join(tmpdir(), 'gate-slot-' + randomUUID())
  if (win) env.ACP_JOB_READY = ready
  // Keep the command and its arguments separate, including literal shell characters.
  const child = spawnJob(shell, ['-c', '"$@"', 'gate-slot', ...argv], env)
  // Never abandon a running tree or its memory guard on a receipt I/O error.
  try { if (child.pid) onChild?.(child.pid) }
  catch { console.error('gate-slot: child identity write failed, verify receipt') }
  function sample() {
    if (!win) {
      try {
        const rows = execFileSync('ps', ['-A', '-o', 'pgid=,rss='], { encoding:'utf8', timeout:1000 })
        const bytes = groupBytes(child.pid, rows)
        observe(bytes, bytes)
      } catch { /* a missing sample must not disable the live free-memory guard */ }
      return
    }
    // "PEAK NOW" (heavy-run.ps1). A half-written file reads smaller, never larger.
    try { observe(...readFileSync(ready, 'utf8').split(' ').map(Number)) } catch { /* between samples */ }
  }
  return new Promise((resolve, reject) => {
    let stopped = false
    let started = !win
    let low = 0, other = 0
    let escalation
    // Include launcher readiness and the final wait for exit in the longest gap.
    let last = performance.now()
    function gap() {
      const now = performance.now()
      stats.maxGapMs = Math.max(stats.maxGapMs, Math.ceil(now - last))
      last = now
    }
    const timer = setInterval(() => {
      if (stopped || !child.pid || child.exitCode !== null || child.signalCode !== null) return
      if (!started) {
        if (!existsSync(ready)) return
        started = true
      }
      sample()
      const available = free()
      if (stats) {
        gap()
        stats.sampleCount++
        if (stats.minFreeBytes === null || available < stats.minFreeBytes) {
          stats.minFreeBytes = available
          stats.minFreeAt = new Date().toISOString()
        }
      }
      if (!(available < stopGiB * 1024 ** 3)) { low = 0; return }
      if (!low) {
        low = Date.now(); other = overBooked()
        if (other) console.error('gate-slot: free RAM below ' + stopGiB + ' GiB, small run ' + other + ' holds more than it asked for and gives way first')
      }
      if (other && available >= stopGiB * HARD_SHARE * 1024 ** 3 && Date.now() - low < GIVE_WAY_MS) return
      stopped = true
      console.error('gate-slot: free RAM below ' + stopGiB + ' GiB, stopping owned job', child.pid)
      if (win) {
        // Closing the launcher's sole Job handle also stops detached descendants.
        child.kill()
      } else {
        stopGroup(child.pid, 'SIGTERM')
        escalation = setTimeout(() => stopGroup(child.pid, 'SIGKILL'), 2000)
      }
    }, interval)
    child.once('error', error => { clearInterval(timer); reject(error) })
    child.once('close', code => {
      clearInterval(timer)
      clearTimeout(escalation)
      if (stats) gap()
      // The leader may exit on TERM while a descendant ignores it.
      if (!win && stopped) stopGroup(child.pid, 'SIGKILL')
      sample()
      if (win) rmSync(ready, { force: true })
      resolve(stopped ? 125 : (code ?? 1))
    })
  })
}

// Only an explicitly selected interactive shell may use the walk's 2 GiB stop.
// gate-slot.sh --signed-in-walk <label> --next-start bash --noprofile --norc -i
// The optional flag belongs to the launcher. Only use it with a production build.
// --next-start --free-look: a look that buys nothing (nothing that costs money). It shares the PC like a measured test (heavy-memory.cjs beside).
function launch(args) {
  const signedInWalk = args[0] === '--signed-in-walk'
  const build = args[0] === '--landing-build'
  const [shell, ...argv] = args.slice(signedInWalk || build ? 1 : 0)
  // Walk preparation uses the same exclusive reservation and build guards.
  // An ordinary landing must still include the middle type-check stage.
  const walkBuild = build && argv[0] === '--walk-build'
  if (walkBuild) argv.shift()
  const nextStart = signedInWalk && argv[0] === '--next-start'
  if (nextStart) argv.shift()
  const freeLook = nextStart && argv[0] === '--free-look'
  if (freeLook) argv.shift()
  if (signedInWalk && (argv.length !== 4 || argv[0] !== 'bash' ||
      argv[1] !== '--noprofile' || argv[2] !== '--norc' || argv[3] !== '-i')) {
    throw new Error('Use --signed-in-walk only with bash --noprofile --norc -i (before it at most --next-start, then --free-look)')
  }
  const stages = [[]]
  for (const arg of argv) {
    if (build && arg === '--next-stage') stages.push([])
    else stages.at(-1).push(arg)
  }
  if (build) {
    const expected = walkBuild ? 'build-compile,build-generate' : 'build-compile,build-types,build-generate'
    if (stages.map(stage => jobType(false, stage)).join() !== expected) {
      throw Error(walkBuild ? 'Walk build requires compile and generate in order' :
        'Landing build requires compile, type check and generate in order')
    }
    // Both launchers use the lane's installed Next CLI. Keep this early
    // check inside the same reservation, with its own peak and live guard.
    if (stages[0].includes('node_modules/next/dist/bin/next')) {
      stages.unshift([process.execPath, '--max-old-space-size=12288', join(__dirname, 'heavy-tsc-changes.cjs')])
    }
  }
  return { shell, argv, signedInWalk, nextStart, freeLook, stages }
}

function startHelper(shell, argv) {
  const env = { ...process.env }
  delete env.MSYS2_ARG_CONV_EXCL
  delete env.ACP_GATE_LABEL
  const ready = join(tmpdir(), 'gate-helper-' + randomUUID())
  env.ACP_JOB_READY = ready
  const child = spawnJob(shell, ['-c', '"$@"', 'gate-helper', ...argv], env)
  const helper = { done: false }
  let escalation
  const closed = new Promise(resolve => {
    child.on('error', () => { helper.code = 1 })
    child.once('close', code => {
      if (escalation) {
        clearTimeout(escalation)
        stopGroup(child.pid, 'SIGKILL')
      }
      helper.done = true
      helper.code = code ?? 1
      rmSync(ready, {force:true})
      resolve()
    })
  })
  helper.stop = () => {
    if (child.pid && !helper.done) {
      if (process.platform === 'win32') child.kill()
      else if (!escalation) {
        stopGroup(child.pid, 'SIGTERM')
        escalation = setTimeout(() => stopGroup(child.pid, 'SIGKILL'), 2000)
      }
    }
    return closed
  }
  return helper
}

// nearest() is internal to heavy-priority.cjs. Ask queueOrder itself, unchanged:
// in a copy of the queue a probe ticket sorts first and its lane (000) has no
// card, so queueOrder moves only the nearest lane ahead of it. Nothing moved:
// no lane is nearest (no landing round, or no verified card).
const PROBE = '0000000000000000000-1'
// The copy sits under the ledger's work folder, named by PID. A copy that a killed process left
// (its PID gone, or older than ten minutes) is removed by the next run.
const NEAREST_COPY_MAX_MS = 10 * 60000
function nearestTicket(dir, root) {
  const parent = join(root, '.deploy-temp', 'managed-work', 'nearest')
  mkdirSync(parent, { recursive: true })
  for (const name of readdirSync(parent)) {
    const pid = Number(/^(\d+)-/.exec(name)?.[1])
    let stale = !(pid > 0)
    if (!stale) try { process.kill(pid, 0) } catch (e) { stale = e.code === 'ESRCH' }
    try { stale ||= Date.now() - statSync(join(parent, name)).mtimeMs > NEAREST_COPY_MAX_MS } catch { continue }
    if (stale) rmSync(join(parent, name), { recursive: true, force: true })
  }
  const copy = mkdtempSync(join(parent, process.pid + '-'))
  try {
    for (const name of readdirSync(dir)) {
      try { writeFileSync(join(copy, name), readFileSync(join(dir, name))) } catch { /* a ticket that just left */ }
    }
    writeFileSync(join(copy, PROBE), '000-probe winpid=1 start=2000-01-01T00:00:00Z v=3\n')
    // A probe copy: never the status file; the breaker reads the real queue's slots.
    const first = queueOrder(copy, root, false, dirname(resolve(dir)))[0]
    return first === PROBE ? undefined : first
  } finally { rmSync(copy, { recursive: true, force: true }) }
}

// The old four-slot launcher understands neither the ledger nor exclusivity.
// Leave a live, non-expiring ticket in its path until Bash releases the slot.
function queueGate(ticket, candidate, owner, root, decision) {
  const dir = dirname(candidate)
  const ownerFile = join(candidate,'owner')
  let reservation, order
  // The unreleased tickets before this one in queue order (none: the head).
  function queued() {
    const ahead = []
    for (const name of queueOrder(dirname(ticket),root)) {
      if (name === basename(ticket)) return ahead
      try {
        if (!/^gate-held [a-f0-9-]{36}\n$/.test(readFileSync(join(dirname(ticket),name),'utf8'))) ahead.push(name)
      } catch (e) { if (e.code !== 'ENOENT') throw e }
    }
  }
  // Worked out once per attempt (queueOrder can run git): ready() starts it afresh, pass() reuses it.
  function before() {
    if (!order) try { order = { ahead: queued() } } catch (error) { order = { error } }
    if (order.error) throw order.error
    return order.ahead
  }
  // Every slot belongs to a live peer, and this ticket's candidate is free.
  function accounted(peers) {
    const slots = readdirSync(dir).filter(name => /^slot-\d+$/.test(name))
    if (slots.length !== peers.length || slots.includes(basename(candidate))) return false
    return slots.every(name => {
      const peer = peers.find(p => p.slot === name)
      if (!peer) return false
      try { return readFileSync(join(dir, name, 'owner'), 'utf8').endsWith(' job=' + peer.id + '\n') }
      catch { return false }
    })
  }
  return {
    slot: basename(candidate),
    name: basename(ticket),
    file: resolve(ticket),
    decision,
    ready(peers) {
      if (reservation) {
        // Between a build's stages only a look it started beside may run, in a slot of its own.
        const slots = readdirSync(dir).filter(name => /^slot-\d+$/.test(name) && !peers.some(p => p.look && p.slot === name))
        if (peers.some(p => !p.look) || slots.length !== 1 || slots[0] !== this.slot ||
            readFileSync(ticket,'utf8') !== 'gate-held ' + reservation + '\n' ||
            !readFileSync(ownerFile,'utf8').endsWith(' job=' + reservation + '\n')) {
          throw Error('Lost exclusive landing reservation')
        }
        return true
      }
      order = undefined
      // An unreadable queue cannot show this ticket is the head: wait. pass() reports the error once.
      try { if (before()?.length !== 0) return false } catch { return false }
      return accounted(peers)
    },
    // Not the head: the tickets ahead, for heavy-memory to check that each one
    // waits for memory. Undefined for the head or with a slot unaccounted for.
    // An error is thrown to heavy-memory, which counts it as no pass.
    pass(peers) {
      if (reservation) return
      const ahead = before()
      if (ahead?.length && accounted(peers)) return ahead
    },
    nearest: () => nearestTicket(dirname(ticket), root),
    enter(job) {
      if (reservation) return
      // ready() chose the head under this same lock. A new ticket during
      // a helper pause must not displace a job already granted the turn.
      if (!existsSync(ticket)) throw Error('Lost queue ticket before admission')
      mkdirSync(candidate)
      reservation = job.id
      writeFileSync(ownerFile, owner + ' job=' + reservation + '\n', { flag: 'wx' })
      writeFileSync(ticket, 'gate-held ' + reservation + '\n')
      // The shared look names this ticket as the head: the next waiter takes a new one at once (gate-slot.sh).
      try { rmSync(join(dir, 'look'), { force: true }) } catch { /* it is old within one poll */ }
      console.error('gate-slot: ' + job.label + ' got ' + this.slot)
    },
  }
}

// acp.45: one look at the queue for every waiting ticket (gate-slot.sh takes it once per poll): the order, and which tickets
// behind the head should try for admission now (heavy-memory canStart), by the rules those tries would meet.
function look(dir, root) {
  const order = queueOrder(dir, root)
  const waiting = order.filter(name => {
    try { return !/^gate-held [a-f0-9-]{36}\n$/.test(readFileSync(join(dir, name), 'utf8')) } catch { return false }
  })
  let tries = '*'
  try { tries = canStart(root, waiting, { nearest: () => nearestTicket(dir, root) }).join(' ') }
  catch (e) { console.error('gate-slot: cannot tell who may pass (' + (e?.message ?? e) + '); each ticket tries for itself') }
  return [tries, ...order].join('\n')
}

// Emit inside the admission callback so queue time is not charged to a stage.
// Each line survives later stages overwriting the shared ledger's last job.
async function timedStage(type, execute, log = console.error) {
  if (!/^build-(compile|types|generate)$/.test(type)) return execute()
  const start = Date.now()
  try { return await execute() }
  finally { log('[landing-stage]', type.slice(6), start, Date.now()) }
}

// Exclusive jobs with a smaller memory reserve. A configured lane's exact full type check runs alone with a 2 GiB
// reserve. Its exact whole sweep of the slowest suite (`test:scenarios` in the source project) or its detached walk
// build runs alone and drops to 2 GiB only when 4 GiB will not fit. Configure lanes in ACP_SOLO_LANES, a JSON object.
// The default grants nothing:
//   {"fullTypes":["<lane>"],"landing":true,"suite":["<lane>"],"walkBuild":["<lane>"] or true,
//    "tsc":{"<lane>":"<absolute checkout>"},"trees":{"<lane>":"<tree>"}}
// A lane's tree comes from its lane card (laneTrees below); its folder is acp-lane-<tree> in ACP_LANE_PARENT (default:
// the parent of the main checkout, ACP_MAIN_REPO, default this checkout). fullTypes: lanes whose full Next type check,
// pinned in the gate's ticket folder, runs alone in their own tree; landing: true adds the lanes of the landing card
// (track "landing"). suite: lanes whose whole sweep runs alone. walkBuild: lanes whose walk build runs alone (true: every
// lane with a tree). tsc: other checkouts whose plain `npx tsc --noEmit` is the full type check. trees (the older
// shape): lane -> tree for a lane without a lane card; such a lane also takes the full type check.
// Check the original argument vector, never a 'tsc' substring, suite name or label alone.
const nativePath = path => path.replaceAll('\\','/').replace(/^(?:\/c|c:)\//i,'C:/')
// The changed-files preflight heavy-run prepends (launch); every other typescript stage is a whole tsc.
// acp.34: also the form a worker queues (node scripts/framework/heavy-tsc-changes.cjs [--tests], ACP-SETUP's changed-files
// check), which planned as a whole tsc (typescript@whole, about 14 GiB) and waited hours for a seconds-long check.
const preflight = stage => {
  const at = stage.findIndex(arg => /(?:^|[\\/])heavy-tsc-changes\.cjs$/.test(arg))
  if (at < 1 || at > 2 || !/(?:^|[\\/])node(?:\.exe)?$/i.test(stage[0])) return false
  if (at === 2 && !/^--max-old-space-size=\d{3,5}$/.test(stage[1])) return false
  const rest = stage.slice(at + 1)
  return rest.length === 0 || (rest.length === 1 && rest[0] === '--tests')
}
// A stage's plan key options: a declared types run (cap, part), a whole tsc (its own key), a suite's worker
// count (--maxWorkers=N, its own key), what a node:test row runs (nodeRow, no part of its key), some files of one config
// (partOf), the hash of an unrecognised or build command (commandHash, its own key), else none.
const stageHeap = (type, stage, cwd) =>
  (type === 'build-types' && typesRun(stage)) || (type === 'typescript' && !preflight(stage) && {whole: true}) ||
  (/^(?:test|npm-test):/.test(type) && workerCount(stage) && {workers: workerCount(stage)}) ||
  (/^vitest:/.test(type) && !workerCount(stage) && {dflt: true}) ||
  (/^node-test:/.test(type) && nodeRow(stage, cwd) && {row: nodeRow(stage, cwd)}) ||
  (type === 'suite' && (partOf(stage) ? {within: partOf(stage)} : {command: commandHash(stage, cwd)})) ||
  (type === 'build' && {command: commandHash(stage, cwd)}) || {}
// The same vitest job with one worker, for a gate short of memory (heavy-memory oneWorkerPlan): its command and plan key
// options. Only one whole vitest config, its npm script, or some files of one, with no worker flag of its own; any other
// command (a script that is more than one vitest run, a package suite, a build) has none.
function oneWorker(type, stage) {
  const npm = /^test:/.test(type) && /^(?:.*[\\/])?npm(?:\.cmd)?$/i.test(stage[0])
  if (npm) {
    try {
      const { scripts } = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
      if (!/^vitest run --config vitest\.(?:[\w.-]+\.)?config\.ts$/.test(scripts?.[type] ?? '')) return
    } catch { return }
  } else if (!/^(?:test|vitest):/.test(type) && !(type === 'suite' && partOf(stage))) return
  if (workerCount(stage)) return
  const args = [...stage, ...(npm && !stage.includes('--') ? ['--'] : []), '--maxWorkers=1']
  const heap = stageHeap(type, args)
  // The new command must be the same job in the gate's eyes, with exactly one worker.
  if (jobType(false, args) === type && (heap.workers ?? heap.within?.workers ?? (heap.dflt ? 0 : 1)) === 1) return { args, heap }
}

function soloConfig(env = process.env) {
  if (!env.ACP_SOLO_LANES) return {}
  const config = JSON.parse(env.ACP_SOLO_LANES)
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('ACP_SOLO_LANES must be a JSON object')
  return config
}
function soloLanes(config = {}) {
  const main = nativePath(config.main ?? process.env.ACP_MAIN_REPO ?? resolve(__dirname, '../..')).replace(/\/+$/, '')
  const parent = nativePath(config.parent ?? process.env.ACP_LANE_PARENT ?? dirname(main)).replace(/\/+$/, '')
  const list = value => Array.isArray(value) ? value.map(String) : []
  const trees = new Map(Object.entries(config.trees ?? {}).map(([lane, tree]) => [lane, String(tree)]))
  return { main, folder: tree => parent + '/acp-lane-' + tree, trees,
    fullTypes: [...list(config.fullTypes), ...trees.keys()], landing: config.landing === true,
    suite: list(config.suite), walkBuild: config.walkBuild === true || list(config.walkBuild),
    tsc: new Map(Object.entries(config.tsc ?? {}).map(([lane, dir]) => [lane, nativePath(String(dir)).replace(/\/+$/, '')])) }
}
// A lane's tree: its lane card's (trees, from laneTrees), else the configured one.
const treeFor = (lanes, trees, lane) => trees.has(lane) ? trees.get(lane) : lanes.trees.get(lane)

// trees: the lane cards' map (laneTrees), read when a configured lane needs it.
function fullTypes(ticket, argv, cwd = process.cwd(), trees, config = soloConfig()) {
  if (!ticket) return false
  const lanes = soloLanes(config)
  const {lane, label, parent, id} = ticket
  if (lanes.tsc.has(lane)) {
    return nativePath(cwd) === lanes.tsc.get(lane) &&
      argv[0] === 'npx.cmd' && argv[1] === '--no-install' && argv[2] === 'tsc' && argv[3] === '--noEmit' &&
      (argv.length === 4 || (argv.length === 6 && argv[4] === '--tsBuildInfoFile' &&
        /^\.deploy-temp\/[\w/-]+\.tsbuildinfo$/.test(nativePath(argv[5]))))
  }
  if (!lanes.fullTypes.length && !lanes.landing) return false
  trees ??= laneTrees(lanes.main)
  const tree = treeFor(lanes, trees, lane)
  // The heap flag is the 12288 MiB default or a declared lower cap (typesRun).
  return (lanes.fullTypes.includes(lane) || lanes.landing && !!trees.landing?.includes(lane)) && tree !== undefined &&
    nativePath(cwd) === lanes.folder(tree) &&
    !!parent && /^\d{3,4}-types-[a-f0-9]{10}-[a-f0-9]{8}$/.test(label) &&
    label.startsWith(lane+'-') && label.endsWith('-'+parent.slice(0,8)) && !!typesRun(argv) &&
    nativePath(argv[2]) === lanes.main + '/.deploy-temp/gate-' + id + '/next-16-typecheck.cjs'
}

// No label, job type or optional flag alone grants a smaller reserve.
// Match the shared sweep or detached launcher exactly. A new or moved tree is a lane card edit.
function soloCapacity(ticket,args,cwd=process.cwd(),scripts,trees,config=soloConfig()) {
  const {lane,label,parent} = ticket || {}
  const lanes = soloLanes(config)
  if (!lanes.suite.length && !(lanes.walkBuild === true || lanes.walkBuild.length)) return
  trees ??= laneTrees(lanes.main)
  const tree = treeFor(lanes, trees, lane)
  if (tree === undefined || typeof label !== 'string') return
  const assigned = lanes.folder(tree)
  const here = nativePath(cwd)
  if (args[0] === '--landing-build') {
    if (!(lanes.walkBuild === true || lanes.walkBuild.includes(lane)) || here !== assigned || !parent ||
        !label.startsWith(lane+'-walk-build-') ||
        !/^\d{3,4}-walk-build-[a-f0-9]{10}-[a-f0-9]{8}$/.test(label) || !label.endsWith('-'+parent.slice(0,8))) return
    const next = ['node','--max-old-space-size=12288','node_modules/next/dist/bin/next','build','--experimental-build-mode']
    const expected = ['--walk-build',...next,'compile','--next-stage',...next,'generate']
    if (args.length === expected.length + 2 && expected.every((arg,i) => args[i+2] === arg)) return 'walk-build'
    return
  }
  if (!lanes.suite.includes(lane)) return
  const group = /^(\d{3,4})-scenarios-([a-f0-9]{10}-[a-z0-9]+)$/.exec(label)
  if (group?.[1] !== lane || args[1] !== 'npm.cmd' || args[2] !== 'run' ||
      args[3] !== 'test:scenarios' || args[4] !== '--') return
  const isolated = here !== assigned
  if (isolated && (here.slice(0,-2) !== assigned+'/.deploy-temp/sweep-'+group[2].slice(0,10) ||
      !/[a-f0-9]{2}$/.test(here))) return
  const output = (isolated ? assigned+'/' : '') + '.deploy-temp/'+lane+'-batch-'+group[2]+'/scenarios.json'
  if (sweepOutput(args.slice(5)) !== output) return
  scripts ??= JSON.parse(readFileSync(join(cwd,'package.json'),'utf8')).scripts
  if (scripts['test:scenarios'] === 'vitest run --config vitest.scenarios.config.ts' &&
      !scripts['pretest:scenarios'] && !scripts['posttest:scenarios']) return 'scenarios'
}

// acp.64: the end of a whole list of gate jobs (landing-carry sets it). Read once and taken out, so that no command the gate runs inherits it.
const LIST_UNTIL = Date.parse(process.env.ACP_GATE_LIST_UNTIL)
delete process.env.ACP_GATE_LIST_UNTIL
async function main(args, onChild, decision, ticket) {
  const root = resolve(__dirname, '../..')
  const label = (process.env.ACP_GATE_LABEL || 'heavy').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0,100)
  // --wait-until=<ISO time>: a RAM shortfall before admission waits (exit 76 to
  // gate-slot.sh, which keeps the ticket and polls) until that time, then 75.
  // A bad time (none, no zone, more than 12 hours ahead) is a usage error: 2, as in gate-slot.sh.
  let wait = { ms: MEMORY_WAIT_MS }
  if (/^--wait-until=/.test(args[0] ?? '')) {
    const text = args[0].slice('--wait-until='.length)
    args = args.slice(1)
    try {
      wait = { until: waitUntil(text) }
      if (args[0] === '--restartable') throw Error('--wait-until is for queued heavy jobs, not --restartable helpers')
    } catch (error) {
      console.error('gate-slot: ' + error.message)
      return 2
    }
  }
  if (wait.until !== undefined && LIST_UNTIL > Date.now()) wait.list = LIST_UNTIL
  if (args[0] === '--restartable') {
    const [,distance,shell,...argv] = args
    return supervise(root,label,Number(distance),()=>startHelper(shell,argv))
  }
  const { shell, argv, signedInWalk, nextStart, freeLook, stages } = launch(args)
  if (nextStart && (!process.env.ACP_GATE_LABEL || !process.env.ACP_GATE_TICKET)) {
    throw Error('A next start walk requires the shared exclusive slot')
  }
  if (stages.length > 1 && !process.env.ACP_GATE_TICKET) throw Error('Missing landing reservation')
  if (!process.env.ACP_GATE_LABEL) return run(shell, argv)
  const { ACP_GATE_TICKET, ACP_GATE_CANDIDATE, ACP_GATE_OWNER } = process.env
  for (const key of ['ACP_GATE_TICKET', 'ACP_GATE_CANDIDATE', 'ACP_GATE_OWNER']) delete process.env[key]
  const gate = ACP_GATE_TICKET && queueGate(ACP_GATE_TICKET, ACP_GATE_CANDIDATE, ACP_GATE_OWNER, root, decision)
  let tscLane = false
  if (gate && ticket?.label === label) {
    const config = soloConfig()
    if (stages.length === 1) gate.fullTypes = fullTypes(ticket, argv, process.cwd(), undefined, config)
    gate.capacity = soloCapacity(ticket, args, process.cwd(), undefined, undefined, config)
    tscLane = soloLanes(config).tsc.has(ticket.lane)
  }
  // The head may wait for a helper to acknowledge a pause while Bash is
  // waiting on this process. Keep its ticket from appearing abandoned.
  const heartbeat = gate && setInterval(() => {
    const now = new Date()
    try { utimesSync(ACP_GATE_TICKET, now, now) } catch { clearInterval(heartbeat) }
  }, 1000)
  try {
    // A build-info path can contain the word "build". Only classify the
    // exact solo command here, keeping the prior peak key for each checker.
    const types = gate?.fullTypes ? [tscLane ? 'typescript' : 'build-types'] :
      stages.map(stage => nextStart ? NEXT_START_WALK : jobType(signedInWalk, stage))
    return await runStages({ root, label, stages, types, gate, wait, look: freeLook, start: (stage, observe, stopGiB, stats) => {
      if (stats) ticket.typeMemory = stats
      return run(shell, stage, freemem, 250, observe, stopGiB, onChild, stats)
    } })
  } finally { clearInterval(heartbeat) }
}
// acp.62: what a waiting job will ask for, before its first try: the biggest of its stages, as the admission plans them.
function planned(root, args) {
  const { signedInWalk, nextStart, stages } = launch(args)
  const types = stages.map(stage => nextStart ? NEXT_START_WALK : jobType(signedInWalk, stage))
  const sizes = stages.map((stage, i) => {
    const one = oneWorker(types[i], stage)
    return plannedNeed(root, types[i], { ...stageHeap(types[i], stage), ...(one && { one }) })
  })
  const big = sizes.indexOf(Math.max(...sizes))
  return { need: sizes[big], type: types[big] }
}
// Each stage is its own gate job under one reservation. Only the first may wait (--wait-until):
// a later stage holds the exclusive turn, so a shortfall there is a refusal at once, never a wait. Only a walk build's later
// stage waits in place while it keeps the turn: half an hour, and longer while little is missing (heavy-memory.cjs holdUntil, limit).
const HOLD_MS = 30 * 60000
async function runStages({ root, label, stages, types, gate, wait = {}, look, start, free = freemem, disk = {}, pollMs }) {
  for (const [index, stage] of stages.entries()) {
    const type = types[index]
    const suffix = type === 'typescript' ? 'preflight' : type.slice(6)
    const name = stages.length > 1 ? label.replace(/-(split|walk-build)-/, '$&' + suffix + '-') : label
    const one = oneWorker(type, stage)
    const code = await withMemory(root, name, type,
      (observe, stopGiB, stats, single) => timedStage(type, () => start(single ? one.args : stage, observe, stopGiB, stats)),
      free, undefined, gate, {...disk, following: types.slice(index + 1)},
      {...stageHeap(type, stage), ...(one && {one}), ...(look && {look}), ...((look || drawsPages(stage)) && {pages: true})}, !index ? wait :
        { later: true, ...(wait.until !== undefined && { holdUntil: Math.min(wait.until, Date.now() + HOLD_MS), limit: wait.until, pollMs }) })
    if (code) return code
  }
  return 0
}
if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code },
    err => { console.error('gate-slot: command failed', err.message); process.exitCode = 1 })
}
module.exports = { planned, main, look, run, overBooked, launch, startHelper, queueGate, nearestTicket, groupBytes, timedStage, fullTypes, soloCapacity, preflight,
  stageHeap, oneWorker, runStages }
// The lane-to-tree map comes from the lane cards (heavy-priority.cjs cards, treeOf): lane -> tree number for
// each main-repository card (no repo field) whose tree is a 3- or 4-digit lane folder (acp-lane-<NNN>, as treeOf
// places it); any other card is skipped. trees.landing lists the lanes of the landing card (track 'landing').
function laneTrees(root, list = cards(root)) {
  const trees = new Map(), landing = []
  for (const card of list) {
    if (card.repo !== undefined) continue
    // Four digits too: a lane in a four-digit tree must get the reserve of a build that runs alone.
    const tree = /(?:^|\/)acp-lane-(\d{3,4})$/i.exec(treeOf(card, root) ?? '')?.[1]
    if (!tree) continue
    trees.set(card.lane, Number(tree))
    if (card.track === 'landing') landing.push(card.lane)
  }
  trees.landing = landing
  return trees
}
module.exports.laneTrees = laneTrees
