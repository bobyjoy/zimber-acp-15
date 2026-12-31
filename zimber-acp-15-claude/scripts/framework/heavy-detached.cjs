'use strict'

// Written for the source project: a Next.js app with a local Inngest job server, on Windows with Git Bash.
// Adapt command(), supervise() and output() to your app. From main, Node 22.12 or newer:
// node scripts/framework/heavy-detached.cjs build <lane> <SHA> <lane-root> <new-evidence-dir> <app-port> <inngest-port>
// walk-build uses the same arguments for compile + generate, types checks that output separately.
// generate takes one extra argument, the evidence directory of an interrupted split build.
// walk takes a tracked scripts/... .sh/.mjs walk entry point (paths relative to the lane).
// That entry point owns setup and cleanup per the project's local setup guide, within the normal gated shell.
// walk ... --free-look: a look that buys nothing. It shares the PC with measured tests and an app build; without it a walk runs alone.
// walk ... --list=NAME: the list of looks (ACP_WALK_LIST, read by your walk script). The walk is a new process of Windows: a setting written
// before the command never reaches it (measured: the default list ran, with 0 steps, and read as passed).
// walk-build and walk ... --set=NAME=VALUE (repeatable; NEXT_PUBLIC_* or a name in SET_NAMES, never a key): a setting for the build, the app,
// the Inngest program and the walk driver. --preload=PATH: a .cjs file committed in the tree, loaded into the build (NODE_OPTIONS) and into
// the app of a walk (ACP_APP_NODE_OPTIONS). Both stand in the build's record; a walk must name the same ones as its build.
// Optional last argument except for generate on a full SHA: --protected-input=ACP-<lane>-BUILD-<n>-run@<sha256>
// Pin the previously verified build.json in that lane's .deploy-temp directory.
// types takes optional --heap-mib=<2048-12288> (default 12288, the uncapped ceiling) and --part=<k>/<n>
// before it. A part is its own gate job; the check passed only when parts 1..n all passed at one head.
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync, execFileSync } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { freemem } = require('node:os')
const { supported, stageKey, reuseCheck, startCheck, certifyCheck } = require('./heavy-evidence.cjs')
const { gatePassed, linkedGate, nonstart } = require('./heavy-ticket.cjs')
const { replaceFile, typesRun, heapExhausted, HEAP_CEILING_MIB, OOM_EXIT } = require('./heavy-memory.cjs')
const root = path.resolve(__dirname, '../..')
const completions = path.join(root, '.deploy-temp/heavy-completions')
const ledger = path.join(root, '.planning/workstreams/dev/HEAVY-PAUSES.json')
const bash = process.env.ACP_BASH || 'C:/Program Files/Git/bin/bash.exe'
// Ports owned by the owner's own dev server and job server. Override with ACP_RESERVED_PORTS=3000,8288.
const reserved = (process.env.ACP_RESERVED_PORTS || '3000,8288').split(',')
// The source project keeps scripts/framework and scripts/codex-acp side by side. This package ships them in
// zimber-acp-15-claude/ and zimber-acp-15-codex/. ACP_CODEX_ACP_DIR overrides both.
function codexAcp(name) {
  for (const dir of [process.env.ACP_CODEX_ACP_DIR, path.join(__dirname, '../codex-acp'),
    path.join(__dirname, '../../../zimber-acp-15-codex/scripts/codex-acp')]) {
    if (dir && fs.existsSync(path.join(dir, name))) return path.resolve(dir, name)
  }
  throw Error('Missing scripts/codex-acp/' + name + '. Install it next to scripts/framework or set ACP_CODEX_ACP_DIR.')
}
const stamp = () => new Date().toISOString()
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
function atomic(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', flush: true })
  replaceFile(tmp, file)
}
// hint: what refused the start and what to do, in our own words (the only text of an error that is ever printed or stored).
function check(ok, hint) { if (!ok) throw Object.assign(Error('Invalid detached run'), hint && { hint }) }

// The only settings besides NEXT_PUBLIC_* a run may be given: none of them holds a key.
// ACP_BUILD_SETTINGS adds a project's own names, with commas between them.
const SET_NAMES = (process.env.ACP_BUILD_SETTINGS || '').split(',').filter(Boolean)
function setting(arg, set) {
  const [, name, value] = /^--set=([A-Z0-9_]+)=(.+)$/s.exec(arg) ?? []
  check(name, '--set: --set=NAME=VALUE with a name of capitals, digits and _ and a value that is not empty')
  check(SET_NAMES.includes(name) || /^NEXT_PUBLIC_[A-Z0-9_]+$/.test(name), '--set=' + name + ': only NEXT_PUBLIC_ names' + (SET_NAMES.length ? ' and ' + SET_NAMES.join(', ') : '; more in ACP_BUILD_SETTINGS'))
  check(name !== 'NEXT_PUBLIC_APP_URL', '--set=' + name + ': the run sets it itself, from the app port')
  check(!(name in set), '--set=' + name + ': named twice')
  check(!/["\r\n]/.test(value) && !value.endsWith('\\'), '--set=' + name + ': a value without quotes, line ends or a last backslash')
  // the repository's rule for what looks like a key (the handover file's scrub); the value is never printed
  check(require('./handover.mjs').scrub(value) === value, '--set=' + name + ': the value looks like a key. Keys stay in .env.local')
  set[name] = value
}
// The preload's path inside the tree, with forward slashes: NODE_OPTIONS reads a backslash as an escape.
function preloadOf(cwd, given) {
  const full = path.resolve(cwd, given)
  const name = path.relative(cwd, full).replaceAll('\\', '/')
  const no = '--preload: ' + given + ' is not a .cjs file committed in the tree ' + cwd
  check(/^[\w.-]+(\/[\w.-]+)*\.cjs$/.test(name) && !name.startsWith('../') && fs.existsSync(full) && fs.realpathSync.native(full) === full, no)
  try { execFileSync('git', ['cat-file', '-e', 'HEAD:' + name], { cwd, windowsHide: true, stdio: 'ignore' }) }
  catch { check(false, no) }
  return name
}
// What a build was given. Undefined without settings, so that a run without them records and starts as before.
function settingsOf({ set, preload }) {
  if (set || preload) return { ...(set && { set }), ...(preload && { preload }) }
}
function addSettings(job, env) {
  Object.assign(env, job.set)
  if (job.preload) {
    const name = job.mode === 'walk' ? 'ACP_APP_NODE_OPTIONS' : 'NODE_OPTIONS'
    env[name] = [env[name], '--require ' + job.cwd.replaceAll('\\', '/') + '/' + job.preload].filter(Boolean).join(' ')
  }
  return env
}
// A page built with a switch on must not be walked as off, nor the other way round: the walk names what its build was given.
function sameSettings(job) {
  const { cwd } = job
  let built
  try {
    const { evidence } = JSON.parse(regularFile(cwd, pointer))
    check(evidence.startsWith(path.join(cwd, '.deploy-temp') + path.sep))
    const prior = JSON.parse(regularFile(evidence, 'result.json'))
    if (!job.set && !job.preload || prior.buildId === regularFile(cwd, '.next/BUILD_ID').toString().trim()) built = prior.settings
  } catch { /* no record: a build without settings */ }
  const told = s => s ? [...Object.entries(s.set ?? {}).map(([n, v]) => '--set=' + n + '=' + v), ...(s.preload ? ['--preload=' + s.preload] : [])].join(' ') : 'none'
  const asked = told(settingsOf(job))
  check(told(built) === asked, 'Settings: the app build in ' + cwd + ' was made with ' + told(built) + ', the walk names ' + asked +
    '. Give the walk the settings of its walk-build, or build again')
}

// --wait-until=ISO or --wait-hours=N: handed to each gate call, which keeps the ticket queued for memory instead of
// refusing with 75; heavy-detached's label is unchanged, and a smaller job may pass the waiter. At most 12 hours.
function request(given) {
  let waitUntil
  const freeLook = given.includes('--free-look')
  let list, preload
  const set = {}
  const args = given.filter(arg => {
    if (arg === '--free-look') return false
    if (arg.startsWith('--set=')) { setting(arg, set); return false }
    if (arg.startsWith('--preload=')) { check(!preload && arg.length > 10, '--preload: one file'); preload = arg.slice(10); return false }
    if (arg.startsWith('--list=')) { check(!list && /^--list=[a-z0-9-]{1,20}$/.test(arg), '--list: one name of small letters and digits'); list = arg.slice(7); return false }
    const [, kind, value] = /^--wait-(until|hours)=(.+)$/.exec(arg) ?? []
    if (!kind) return true
    const at = kind === 'until' ? Date.parse(value) : Date.now() + Number(value) * 3600000
    check(!waitUntil && at - Date.now() <= 12 * 3600000 && (kind === 'until' ? /^[\d-]+T[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(value) : Number(value) > 0))
    waitUntil = kind === 'until' ? value : new Date(at).toISOString()
    return false
  })
  const flag = '--protected-input='
  const protectedInput = args.at(-1)?.startsWith(flag) ? args.at(-1).slice(flag.length) : undefined
  let [mode, lane, sha, cwd, evidence, app, inngest, extra, ...rest] = protectedInput ? args.slice(0, -1) : args
  check(['build', 'walk-build', 'types', 'generate', 'walk'].includes(mode) && /^\d{3,4}$/.test(lane) && /^[a-f0-9]{10,40}$/.test(sha),
    'Arguments: build|walk-build|types|generate|walk, the lane number, a commit of 10 to 40 characters, tree, new evidence folder, app port, Inngest port')
  check(!freeLook || mode === 'walk', '--free-look: only for walk')
  check(!list || mode === 'walk', '--list: only for walk')
  const names = Object.keys(set).sort()
  check(!names.length && !preload || ['walk-build', 'walk'].includes(mode), '--set and --preload: only for walk-build and walk')
  const options = {}
  if (mode === 'types') {
    for (const arg of [extra, ...rest].filter(a => a !== undefined)) {
      const [, name, value] = /^--(heap-mib|part)=(.+)$/.exec(arg) ?? []
      check(name && !(name in options))
      options[name] = value
    }
    check(typesRun(['node', '--max-old-space-size=' + (options['heap-mib'] ?? HEAP_CEILING_MIB), 'next-16-typecheck.cjs',
      ...(options.part ? ['--part', options.part] : [])]))
    extra = undefined
    rest = []
  }
  const heapMiB = options['heap-mib'] && Number(options['heap-mib']), part = options.part
  check(!rest.length && (['generate', 'walk'].includes(mode) ? extra : extra === undefined))
  check(app !== inngest && [app, inngest].every(p => /^[1-9]\d{3,4}$/.test(p) && +p <= 65535 && !reserved.includes(p)),
    'Ports: give two different free ports, none of ' + reserved.join(', '))
  cwd = fs.realpathSync.native(cwd)
  // Lane worktrees sit next to the main checkout (or in ACP_LANE_PARENT); 501 is the owner's own checkout.
  const parent = path.resolve(process.env.ACP_LANE_PARENT || path.dirname(root))
  check(path.dirname(cwd).toLowerCase() === parent.toLowerCase() && /^acp-lane-(?!501$)\d+$/i.test(path.basename(cwd)))
  evidence = path.resolve(evidence)
  check(evidence.startsWith(path.join(cwd, '.deploy-temp') + path.sep), 'Evidence folder: a new name under the .deploy-temp of the tree')
  check(fs.realpathSync.native(path.dirname(evidence)) === path.dirname(evidence))
  const id = randomUUID()
  const label = [lane, mode === 'build' ? 'split' : mode, sha.slice(0, 10), id.slice(0, 8)].join('-')
  if (mode === 'generate') {
    extra = fs.realpathSync.native(extra)
    check(extra.startsWith(path.join(cwd, '.deploy-temp') + path.sep))
  }
  if (mode === 'walk') check(/^scripts\/[\w/-]+\.(sh|mjs)$/.test(extra))
  if (preload) preload = preloadOf(cwd, preload)
  return { id, label, mode, lane, sha, cwd, evidence, app, inngest, extra, protectedInput, ...(heapMiB && { heapMiB }),
    ...(part && { part }), ...(freeLook && { freeLook }), ...(list && { list }), ...(names.length && { set: Object.fromEntries(names.map(n => [n, set[n]])) }),
    ...(preload && { preload }), ...(waitUntil && { waitUntil }) }
}

function command(job) {
  const { mode, lane, label } = job
  const script = name => path.join(__dirname, name).replaceAll('\\', '/')
  const wait = job.waitUntil ? ['--wait-until=' + job.waitUntil] : []
  if (mode === 'build') return [script('landing-build.sh'), lane, ...wait]
  const node = ['node', '--max-old-space-size=12288']
  const next = [...node, 'node_modules/next/dist/bin/next', 'build', '--experimental-build-mode']
  if (mode === 'walk-build') return [script('gate-slot.sh'), ...wait, '--landing-build', label, '--walk-build',
    ...next, 'compile', '--next-stage', ...next, 'generate']
  // Keep the 12 GiB default ceiling and live guard. Size-optimized GC alone took
  // 3.52s vs 0.69s on the same 2,206-file subset of one lane. A declared --heap-mib
  // cap lowers only this checker's heap: more collection, or a loud OOM failure.
  if (mode === 'types') return [script('gate-slot.sh'), ...wait, label, 'node',
    '--max-old-space-size=' + (job.heapMiB || HEAP_CEILING_MIB), script('next-16-typecheck.cjs'),
    ...(job.part ? ['--part', job.part] : [])]
  if (mode === 'walk') return [script('gate-slot.sh'), ...wait, '--signed-in-walk', label,
    '--next-start', ...(job.freeLook ? ['--free-look'] : []), 'bash', '--noprofile', '--norc', '-i']
  check(mode === 'generate')
  return [script('gate-slot.sh'), ...wait, label, ...next, 'generate']
}

function regularFile(cwd, name) {
  const file = path.join(cwd, name)
  check(fs.lstatSync(file).isFile() && fs.realpathSync.native(file) === file)
  return fs.readFileSync(file)
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Keep secrets out of the evidence. Only the digest of the effective build
// environment (including any lane-local Next overrides) leaves this process.
function buildKey({ cwd, app, inngest }, head, env, node = process.version) {
  const { appVersion, appInput } = require(codexAcp('lane-admission.mjs'))
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'],
    { cwd, windowsHide: true, encoding: 'utf8' }).split('\0')
  const installLog = '.deploy-temp-npm-ci.log'
  check(!untracked.some(file => file && file !== '.deploy-temp-npmci.log' && file !== installLog && appInput(file)))
  const names = Object.keys(env).filter(key => !/^(?:CODEX_|VSCODE_|ACP_(?:COMMAND|WALK_EVIDENCE)$)/i.test(key)).sort()
  const files = ['.env', '.env.local', '.env.production', '.env.production.local'].map(file => {
    const full = path.join(cwd, file)
    return fs.existsSync(full) ? sha256(fs.readFileSync(full)) : null
  })
  // Preserve other checkouts' keys when this independent npm install record is absent.
  if (untracked.includes(installLog)) files.push(sha256(regularFile(cwd, installLog)))
  return sha256(JSON.stringify([appVersion(cwd, head), node, app, inngest, files, names.map(key => [key, env[key]])]))
}

function output(cwd) {
  const load = name => regularFile(cwd, '.next/' + name)
  const buildId = load('BUILD_ID').toString().trim()
  check(buildId.length > 0)
  const files = ['routes-manifest.json', 'build-manifest.json', 'server/app-paths-manifest.json',
    'types/validator.ts', 'types/routes.d.ts']
  const artifacts = sha256(JSON.stringify(files.map(file => {
    const bytes = load(file)
    check(bytes.length)
    return sha256(bytes)
  })))
  return { buildId, artifacts }
}

// The pointer alone is insufficient. Verify the original successful result
// and re-read the local output, including the generated route validator.
const pointer = '.next/acp-walk-build.json'
function reusableBuild({ cwd, buildKey }) {
  try {
    const { id, evidence } = JSON.parse(regularFile(cwd, pointer))
    check(evidence.startsWith(path.join(cwd, '.deploy-temp') + path.sep))
    const prior = JSON.parse(regularFile(evidence, 'result.json'))
    const { buildId, artifacts } = output(cwd)
    check(prior.id === id && prior.code === 0 && prior.outcome === 'passed' &&
      ['walk-build', 'build'].includes(prior.mode) && prior.buildKey === buildKey &&
      prior.buildId === buildId && prior.artifacts === artifacts)
    return { reusedFrom: id, buildId, artifacts }
  } catch { return null }
}

function checkInputs(job, head, env) {
  try {
    const key = buildKey(job, head, { ...env, NODE_OPTIONS:'--max-old-space-size=12288' })
    const build = reusableBuild({ cwd:job.cwd, buildKey:key })
    if (!build || (job.mode === 'types' && build.reusedFrom !== job.reusedFrom)) return {}
    const checkBuild = { ...build, buildKey:key }
    return { checkBuild, checkKey:stageKey(job, head, env, checkBuild, [bash,...command({ ...job,label:'check',waitUntil:undefined })]) }
  } catch { return {} }
}

function verifyCheckout(job) { return checkoutRef(job).head }

function checkoutRef({ cwd, lane, sha, mode, protectedInput }) {
  const opts = { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args], opts)
  const head = git('rev-parse', 'HEAD').trim()
  const branch = git('branch', '--show-current').trim()
  check(head.startsWith(sha), 'Commit: the tree ' + cwd + ' stands at ' + head.slice(0, 10) + ', not at ' + sha.slice(0, 10) +
    '. Start with the commit the tree stands at')
  check(branch.startsWith(lane + '-'), 'Branch: lane ' + lane + ' does not start the name of the branch in ' + cwd + ' (' +
    (branch || 'no branch') + '). Give the lane whose number starts it, or check out its branch')
  if (protectedInput === undefined) {
    try { git('diff', '--quiet', 'HEAD', '--') }
    catch { check(false, 'Changed files: ' + cwd + ' has tracked files with changes (git status). Commit them, then start with the new commit') }
    return { head, branch }
  }
  check(['build', 'walk-build', 'types', 'walk'].includes(mode) && sha === head && require(codexAcp('delivery-alarm.mjs')).appLanes.includes(branch))
  const match = /^(ACP-(\d+)-BUILD-\d+-run)@([a-f0-9]{64})$/.exec(protectedInput)
  check(match && match[2] === lane)
  const bytes = regularFile(cwd, '.deploy-temp/' + match[1] + '/build.json')
  check(sha256(bytes) === match[3])
  const prior = JSON.parse(bytes)
  check(prior.code === 0 && /^[a-f0-9]{40}$/.test(prior.head) && prior.input && typeof prior.input === 'object')
  git('merge-base', '--is-ancestor', prior.head, head)

  // Match every raw status record, including the one historical untracked
  // npm log. No staged edits, additions, deletions or new untracked files.
  const rows = new Set(git('status', '--porcelain=v1', '-z', '-uall', '--no-renames').split('\0'))
  check(rows.delete(''))
  const tracked = []
  for (const [file, hash] of Object.entries(prior.input)) {
    if (file === '.deploy-temp-npmci.log') check(rows.delete('?? ' + file))
    else {
      check(/^\.planning\/phases\/[\w-]+\/[\w-]+-(PLAN|SUMMARY)\.md$/.test(file) ||
        /^\.review-artifacts\/(?:[\w-]+\/)+[\w-]+\.png$/.test(file))
      check(rows.delete(' M ' + file))
      tracked.push(file)
    }
    check(sha256(regularFile(cwd, file)) === hash)
  }
  check(!rows.size && tracked.length)
  // The lane may have advanced since the evidence was written. The tracked
  // base blobs of the protected files must still be identical.
  git('diff', '--quiet', prior.head, head, '--', ...tracked)
  return { head, branch }
}

// Keep numeric Check 0 for registered lanes (including ambiguous ids), cards
// and the separate engine repository. Only an unclaimed id can use Check 0's
// local branch lookup. Never choose between sibling refs by matching a SHA.
function admissionTarget(home, { cwd, lane }, branch) {
  if (lane === '9326') return lane
  const registered = require(codexAcp('delivery-alarm.mjs')).appLanesFrom(home)
    .filter(name => name.split('-')[0] === lane)
  if (registered.length === 1) check(registered[0] === branch,
    'Branch: lane ' + lane + ' names ' + registered[0] + ', but the checkout is on ' + branch)
  if (registered.length) return lane
  // Even an unreadable card or one excluded from appLanes reserves its id.
  const file = path.join(home, '.planning/workstreams/dev/lanes', lane + '.json')
  if (fs.lstatSync(file, { throwIfNoEntry: false })) return lane
  const claimed = require('./heavy-priority.cjs').cards(home)
    .some(card => typeof card.branch === 'string' && card.branch.startsWith(lane + '-'))
  if (claimed) return lane
  const commonDir = dir => fs.realpathSync.native(execFileSync('git',
    ['--no-optional-locks', '--no-replace-objects', 'rev-parse', '--path-format=absolute', '--git-common-dir'],
    { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim())
  check(commonDir(cwd) === commonDir(home), 'Branch: ' + branch + ' must be checked out in the main repository')
  return branch
}

function preflight(job, home = root) {
  const { cwd, evidence, lane, extra, mode } = job
  const opts = { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  const { head, branch } = checkoutRef(job)
  const target = admissionTarget(home, job, branch)
  const own = path.join(home, 'scripts/codex-acp/lane-admission.mjs')
  const admission = spawnSync(process.execPath, [fs.existsSync(own) ? own : codexAcp('lane-admission.mjs'), target, head], { ...opts, cwd: home })
  // Its verdict lines only: a warning of node beside them says nothing.
  const said = ((admission.stdout || '') + '\n' + (admission.stderr || '')).split(/\r?\n/).filter(line => /^(?:PASS|HOLD) /.test(line)).join('\n')
  fs.writeFileSync(path.join(evidence, 'admission.log'), (said && said + '\n') + 'exit ' + admission.status + '\n')
  check(admission.status === 0, 'Lane check (lane-admission.mjs, exit ' + admission.status + '): ' + (said || 'no answer') + '. ' +
    (/Ambiguous lane/.test(said) ? 'Write "branch" with the name of the branch into .planning/workstreams/dev/lanes/' + lane + '.json of the main checkout' :
      'It must say PASS: start with the tip of the branch, after the branch took in its home'))
  if (mode === 'generate') {
    const prior = read(path.join(extra, 'build.json'))
    const gate = read(path.join(extra, 'gate-result.json'))
    check(prior.head === head && prior.node === process.version && gate.compileExit === 0 && gate.typesExit === 0 &&
      gate.last?.type === 'build-generate' && gate.last.code === 0xc0000142 && gate.guardStop === false)
    for (const file of ['BUILD_ID', 'routes-manifest.json', 'build-manifest.json', 'server/app-paths-manifest.json']) {
      const { mtimeMs, size } = fs.statSync(path.join(cwd, '.next', file))
      check(size && mtimeMs >= Date.parse(prior.started) && mtimeMs <= Date.parse(gate.compile.time))
    }
    check(prior.env.includes('NEXT_PUBLIC_APP_URL=http://localhost:' + job.app + ' ') &&
      prior.env.includes('INNGEST_DEV=http://localhost:' + job.inngest + ' ') && prior.env.includes('CIRCLE_NODE_TOTAL=3'))
  }
  if (mode === 'walk') {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', extra], opts)
    check(fs.existsSync(path.join(cwd, '.next/BUILD_ID')), 'No app build in ' + cwd + '. Run walk-build first')
    check(!job.preload || regularFile(cwd, extra).includes('ACP_APP_NODE_OPTIONS'),
      '--preload: ' + extra + ' does not hand ACP_APP_NODE_OPTIONS to its app, so the preload would not be loaded')
    sameSettings(job)
  }
  if (job.protectedInput) verifyCheckout(job)
  return head
}

// A walk's own look at lane, tree, ports and request, before it takes its place in the queue. Only an entry that names ACP_WALK_CHECK has one:
// started with it, it makes the checks at its start and ends with 0 before it starts, books or buys anything. Any other entry waits as before.
// Why: a paid walk waited 7 minutes and ended in one second, because its script did not list the pair of lane and tree.
function walkCheck(job, env = process.env, timeout = 60000) {
  const entry = regularFile(job.cwd, job.extra).toString()
  // a walk script beside it that the entry imports must know the setting too, else that one would start
  const shared = [...entry.matchAll(/'\.\/(walk-[\w-]+\.mjs)'/g)].map(m => m[1])
  if (![entry, ...shared.map(name => regularFile(job.cwd, path.posix.dirname(job.extra) + '/' + name).toString())].every(text => text.includes('ACP_WALK_CHECK'))) return
  const { status, stdout, stderr } = spawnSync(process.execPath, [job.extra], { cwd: job.cwd, env: { ...env, ACP_WALK_CHECK: '1' }, encoding: 'utf8', windowsHide: true, timeout })
  const said = (stdout ?? '') + (stderr ?? '')
  fs.writeFileSync(path.join(job.evidence, 'start-check.log'), said + 'exit ' + status + '\n')
  // The place only: a message may hold a value.
  const at = /^\s+at (?:async )?(?:([\w.]+) \()?file:.*\/([\w.-]+:\d+):\d+\)?$/m.exec(said)
  check(status === 0, 'Walk check: ' + job.extra + ' refuses lane ' + job.lane + ' in ' + job.cwd + (at ? ', ' + (at[1] ? at[1] + ' in ' : '') + at[2] : '') +
    '. It never took a place in the queue; start-check.log in the evidence folder says why')
}

// Git Bash can narrow a Windows startup failure to an 8-bit shell status.
// Only recover a matching, fresh gate result. Keep both codes in the evidence.
function gateResult(job, last, startedAt) {
  const prefix = job.lane + '-split-'
  let labels = [job.label]
  if (job.mode === 'build') labels = ['preflight', 'compile', 'types', 'generate'].map(
    stage => prefix + stage + '-' + job.sha.slice(0, 10))
  if (job.mode === 'walk-build') labels = ['preflight', 'compile', 'generate'].map(
    stage => job.label.replace('-walk-build-', '-walk-build-' + stage + '-'))
  if (labels.includes(last?.label) && Date.parse(last.startedAt) >= Date.parse(startedAt) &&
      Number.isInteger(last.code)) return last
}
// A whole types check that found no memory: say how to run it in parts. Printed only; each part is its own gate job.
function partCommands(job) {
  return [1, 2, 3].map(n => ['node "' + path.join(MAIN, 'scripts', 'framework', 'heavy-detached.cjs').replaceAll('\\', '/') + '" types', job.lane, job.sha,
    '"' + job.cwd + '"', '"' + job.evidence + '-p' + n + '"', job.app, job.inngest, '--part=' + n + '/3 --heap-mib=8192',
    ...(job.protectedInput ? ['--protected-input=' + job.protectedInput] : [])].join(' '))
}
const PARTS_NOTE = 'Part 1 holds all app code. Use three parts: two can run out of heap. ' +
  'The check passed only when all three passed at this commit.'
function completedTicket({ id, label, lane }, destination) {
  try {
    const owner = read(path.join(destination, id + '.running.json'))
    if (owner.id === id && owner.label === label && owner.lane === lane) return linkedGate(owner, destination)
  } catch { /* Missing ticket evidence cannot prove success or excuse a failure. */ }
}
function finish(job, result, destination = completions) {
  const { id, label, lane, evidence } = job
  const { code, outcome } = result
  const marker = { id, label, lane, ...(job.list && { list: job.list }), startedAt: result.startedAt ?? new Date(performance.timeOrigin).toISOString(),
    endedAt: stamp(), code, outcome, ...(job.part && { part: job.part }) }
  if (result.startedAt) {
    const ticket = completedTicket(job, destination)
    if (ticket?.admittedAt) Object.assign(marker, { queuedAt:ticket.queuedAt, admittedAt:ticket.admittedAt })
    else if (nonstart(ticket) && ticket.code === code) {
      const { queuedAt, withdrawnAt, refusedAt, reason, resource, shortfall } = ticket
      Object.assign(marker, { queuedAt, reason, outcome:ticket.outcome },
        withdrawnAt ? { withdrawnAt } : { refusedAt, resource, shortfall })
    }
  }
  if (result.reusedCheck) marker.reusedCheck = result.reusedCheck.id
  const refused = result.refused ?? job.refused
  if (refused) marker.refused = refused
  const next = job.mode === 'types' && !job.part && marker.resource === 'ram' ? [...partCommands(job), PARTS_NOTE] : null
  if (next) fs.appendFileSync(path.join(evidence, 'heavy.log'), next.join('\n') + '\n')
  atomic(path.join(evidence, 'result.json'), { ...result, ...marker, ...(next && { next }) })
  atomic(path.join(destination, id + '.json'), marker)
  return marker
}

// Hold an OS-backed lock for the entire supervision, including preflight and
// both final renames. Process death releases it even when a PID is recycled.
// The watcher opens only this empty local file, read-only, with no busy wait.
function register(job, destination = completions) {
  const { DatabaseSync } = require('node:sqlite')
  const { id, label, lane } = job
  const active = path.join(destination, id + '.running.json')
  const file = path.join(destination, id + '.lease')
  fs.closeSync(fs.openSync(file, 'wx'))
  const lease = new DatabaseSync(file)
  try {
    lease.exec('BEGIN EXCLUSIVE')
    atomic(active, { id, label, lane, evidence: job.evidence, pendingAdmission:true, supervisorPid: process.pid,
      supervisorStartedAt: new Date(performance.timeOrigin).toISOString() })
  } catch (error) { lease.close(); throw error }
  return () => {
    lease.close()
    // On a missing final marker leave the registration for restart recovery.
    if (fs.existsSync(path.join(destination, id + '.json'))) {
      try { fs.unlinkSync(active); fs.unlinkSync(file) } catch { /* terminal wins */ }
    }
  }
}

// A PID is not a receipt. A detached process can disappear between WMI's
// return and this check, or finish and retire its registration concurrently.
function acknowledge(job, status, destination = completions) {
  const { id, label, lane, evidence } = job
  const marker = path.join(destination, id + '.json')
  const active = path.join(destination, id + '.running.json')
  if (status?.kind === 'pid') {
    try {
      const owner = read(active)
      check(owner.id === id && owner.label === label && owner.lane === lane &&
        owner.supervisorPid === status.value && Number.isFinite(Date.parse(owner.supervisorStartedAt)))
      const { DatabaseSync } = require('node:sqlite')
      const db = new DatabaseSync(path.join(destination, id + '.lease'), { readOnly: true })
      try { db.prepare('SELECT count(*) FROM sqlite_schema').get() }
      catch (error) {
        if (error.errcode === 5) return { id, label, supervisorPid: status.value, evidence }
        throw error
      } finally { db.close() }
    } catch { /* Reconcile a simultaneous exit below. */ }
    if (fs.existsSync(marker)) return read(marker)
    if (!fs.existsSync(active)) {
      try { process.kill(status.value, 0) }
      catch (error) {
        if (error.code === 'ESRCH') {
          if (fs.existsSync(marker)) return read(marker)
          if (!fs.existsSync(active)) return finish(job, { code: 126, outcome: 'startup-failed' }, destination)
        }
      }
    }
    throw Error('Supervisor registration not confirmed')
  }
  if (fs.existsSync(marker)) return read(marker)
  if (fs.existsSync(active)) throw Error('Supervisor registered without a confirmed terminal marker')
  return finish(job, { code: status?.value || 126, outcome: 'startup-failed' }, destination)
}

function walkInput(job) {
  const input = path.join(job.evidence, 'walk.stdin')
  const runtime = job.extra.endsWith('.sh') ? 'bash' : 'node'
  // Interactive Bash may exit zero on EOF. Confirm the tracked command itself
  // returned zero before accepting the guard's zero as a completed walk.
  const line = 'if ' + (job.list ? 'ACP_WALK_LIST=' + job.list + ' ' : '') + runtime + ' ' + job.extra + ' </dev/null; then printf "%s" "' + job.id +
    '" > "$ACP_WALK_EVIDENCE/walk.ok" || exit 126; exit 0; else exit $?; fi\n'
  fs.writeFileSync(input, line, { flag: 'wx', flush: true })
  return fs.openSync(input, 'r')
}

async function record(job, executable, args, stdin, env, destination = completions, source = ledger) {
  const { evidence, cwd } = job
  const log = fs.openSync(path.join(evidence, 'heavy.log'), 'wx')
  const owner = { id: job.id, supervisorPid: process.pid, supervisorStartedAt: new Date(performance.timeOrigin).toISOString(),
    startedAt: stamp(), freeStart: freemem() }
  let child
  try {
    child = spawn(executable, args, { cwd, env:{...env,ACP_HEAVY_ID:job.id}, stdio: [stdin, log, log], windowsHide: true })
  } finally { fs.closeSync(log) }
  const result = await new Promise(resolve => {
    child.once('error', error => resolve({ code: error.code === 'ENOENT' ? 127 : 126, outcome: 'startup-failed', error: error.code }))
    child.once('close', (code, signal) => resolve({ code: code ?? 1, shellCode: code, signal }))
    atomic(path.join(evidence, 'owner.json'), { ...owner, childPid: child.pid, childStartedAt: stamp() })
  })
  let gate
  try {
    const state = read(source)
    gate = gateResult(job, state.last, owner.startedAt)
    if (gate && job.checkKey) {
      result.peak = state.peaks[gate.peakKey ?? gate.type]
      result.resumeOwed = state.pauses.some(p=>p.by===job.label && !p.resumedAt)
    }
  } catch { /* retain direct exit */ }
  if (gate?.code) result.code = gate.code
  // supervise pins the gate command before launch. The shared last-job row
  // and a zero Bash status cannot certify this attempt or its build outputs.
  if (job.command && result.code === 0 && !gatePassed(completedTicket(job, destination)))
    Object.assign(result, { code: 70, error: 'GATE_NOT_CONFIRMED' })
  // V8 prints its heap-limit line before it aborts. That check failed, whatever the exit.
  if (job.mode === 'types' && result.code !== 125) {
    let log = ''
    try { log = fs.readFileSync(path.join(evidence, 'heavy.log'), 'utf8') } catch { /* no output */ }
    if (heapExhausted(log)) Object.assign(result, { code: result.code || OOM_EXIT, error: 'OUT_OF_MEMORY',
      heapMiB: job.heapMiB || HEAP_CEILING_MIB })
  }
  if (job.mode === 'walk' && result.code === 0) {
    let ok = false
    try { ok = fs.readFileSync(path.join(evidence, 'walk.ok'), 'utf8') === job.id } catch { /* no proof */ }
    if (!ok) Object.assign(result, { code: 126, outcome: 'startup-failed', error: 'WALK_NOT_CONFIRMED' })
  }
  if ((job.protectedInput || job.buildKey || job.checkKey) && result.code === 0) {
    try {
      const head = verifyCheckout(job)
      if (job.buildKey) check(buildKey(job, head, env) === job.buildKey)
      if (job.checkKey) {
        check(checkInputs(job, head, env).checkKey === job.checkKey)
        Object.assign(result, { mode:job.mode, checkKey:job.checkKey })
      }
    }
    catch { Object.assign(result, { code: 126, error: 'CHECKOUT_CHANGED' }) }
  }
  if (job.buildKey && result.code === 0) {
    try {
      if (job.mode === 'types') {
        const verified = reusableBuild(job)
        check(verified && verified.reusedFrom === job.reusedFrom)
        Object.assign(result, verified)
      } else {
        Object.assign(result, output(cwd))
        atomic(path.join(cwd, pointer), { id: job.id, evidence })
      }
      Object.assign(result, { mode: job.mode, buildKey: job.buildKey }, settingsOf(job) && { settings: settingsOf(job) })
    } catch { Object.assign(result, { code: 126, error: 'BUILD_OUTPUT_UNCONFIRMED' }) }
  }
  result.outcome ??= result.code === 0 ? 'passed' : result.code === 125 ? 'guard-stop' : 'failed'
  const marker = finish(job, { ...result, startedAt: owner.startedAt, gate }, destination)
  if (job.checkKey && result.code === 0) certifyCheck(job)
  return marker
}

async function supervise(job) {
  const { app, inngest, evidence, mode } = job
  const env = process.env
  Object.assign(env, {
    PATH: [path.dirname(process.execPath), 'C:/Program Files/Git/bin', 'C:/Program Files/Git/usr/bin',
      'C:/Program Files/Git/cmd', env.PATH].join(';'),
    TEST_MODE: 'true', NODE_ENV: 'production', INNGEST_DEV_CRONS: '0',
    NEXT_PUBLIC_APP_URL: 'http://localhost:' + app, INNGEST_DEV: 'http://localhost:' + inngest,
    INNGEST_BASE_URL: 'http://localhost:' + inngest, NODE_USE_ENV_PROXY: '1', NO_PROXY: 'localhost,127.0.0.1',
    NEXT_TELEMETRY_DISABLED: '1', CIRCLE_NODE_TOTAL: '3', ACP_WALK_EVIDENCE: evidence,
  })
  if (mode !== 'walk') env.NODE_OPTIONS = '--max-old-space-size=12288'
  addSettings(job, env)
  check(!env.GATE_SLOTS_DIR && !env.GATE_SLOTS_OFF && !env.BASH_ENV)
  const head = preflight(job)
  const args = command(job)
  job.command = [bash, ...args]
  let reuse
  if (['build', 'walk-build', 'types'].includes(mode)) {
    job.buildKey = buildKey(job, head, env)
    if (mode !== 'build') reuse = reusableBuild(job)
    if (mode === 'types' && !reuse) throw Object.assign(Error(), { code: 'MATCHING_WALK_BUILD_REQUIRED',
      hint: 'MATCHING_WALK_BUILD_REQUIRED: no passed app build of this commit with these ports in ' + cwd + '. Run walk-build first, with the same ports' })
    if (reuse) job.reusedFrom = reuse.reusedFrom
  }
  if (supported(job)) {
    Object.assign(job, checkInputs(job, head, env))
    job.reusedCheck = reuseCheck(job)
    if (job.reusedCheck) {
      check(verifyCheckout(job)===head && checkInputs(job, head, env).checkKey===job.checkKey &&
        reuseCheck(job)?.id===job.reusedCheck.id)
    } else startCheck(job)
  }
  if (mode === 'walk' && !job.reusedCheck) {
    try { require(codexAcp('acceptance.mjs')).assertCanWalk(root, job.lane, Date.now(), job) }
    catch (error) { throw Object.assign(error, /^Acceptance pause: /.test(error.message) && { hint: error.message }) }
  }
  atomic(path.join(evidence, 'run.json'), { ...job, head, node: process.version })
  if (job.reusedCheck) {
    return finish(job, { mode, checkKey:job.checkKey, reusedCheck:job.reusedCheck, code:0, outcome:'passed' })
  }
  if (mode === 'walk-build' && reuse) {
    return finish(job, { ...reuse, mode, buildKey: job.buildKey, ...(settingsOf(job) && { settings: settingsOf(job) }), code: 0, outcome: 'passed' })
  }
  if (mode === 'walk') walkCheck(job, env)
  const stdin = mode === 'walk' ? walkInput(job) : 'ignore'
  try { return await record(job, bash, args, stdin, env) }
  finally { if (typeof stdin === 'number') fs.closeSync(stdin) }
}

// Win32_Process creates the hidden supervisor outside the invoking tool's job.
// A new console plus file-backed handles decouples the guarded tree from the terminal.
function detach(commandLine) {
  const ps = [
    "$ErrorActionPreference='Stop'",
    "$startup=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0;CreateFlags=[uint32]16}",
    "$r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$env:ACP_COMMAND;CurrentDirectory=$env:ACP_ROOT;ProcessStartupInformation=$startup}",
    "if($r.ReturnValue -ne 0){Write-Output ('error '+$r.ReturnValue);exit}",
    "$p=Get-Process -Id $r.ProcessId -ErrorAction SilentlyContinue",
    "if(!$p){Write-Output 'error 126';exit}",
    "$null=$p.Handle",
    "if($p.WaitForExit(2000)){Write-Output ('exit '+$p.ExitCode)}else{Write-Output ('pid '+$p.Id)}",
  ].join('\n')
  const answer = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps],
    { windowsHide: true, encoding: 'utf8', env: { ...process.env, ACP_COMMAND: commandLine, ACP_ROOT: root } }).trim()
  const [kind, value] = answer.split(' ')
  check(['error', 'exit', 'pid'].includes(kind) && /^-?\d+$/.test(value))
  return { kind, value: Number(value) >>> 0 }
}

// A start that a check refused: startup.log, the result file and the last line name the check and what to do (measured: only the word
// "preflight" stood there, and four calls were needed to find out that the lane's card had no branch).
function refusal(job, error) {
  job.refused = error?.hint ?? (error?.code ? 'Stopped before the start: ' + error.code :
    'A start check without a text of its own refused; see preflight() and supervise() in heavy-detached.cjs')
  fs.appendFileSync(path.join(job.evidence, 'startup.log'), job.refused + '\n')
}

// Only the main checkout's copy runs jobs. Started from another folder it moves there; another tree's copy says so.
// The hint is our own text: no other error's message is ever printed, it may hold a value from .env.local.
const MAIN = path.resolve(process.env.ACP_MAIN_REPO || root)
function startFolder(from = root) {
  if (from !== MAIN) throw Object.assign(Error(), { hint: 'Start it with the main checkout\'s copy: ' +
    'node "' + path.join(MAIN, 'scripts', 'framework', 'heavy-detached.cjs') + '" ...' })
  if (process.cwd() !== from) process.chdir(from)
}

async function main(args) {
  check(process.platform === 'win32')
  startFolder()
  const supervisor = args[0] === '--supervise'
  const job = supervisor ? request(args.slice(2)) : request(args)
  if (supervisor) {
    check(/^[0-9a-f-]{36}$/.test(args[1]))
    job.label = job.label.slice(0, -8) + args[1].slice(0, 8)
    job.id = args[1]
    const release = register(job)
    try {
      return await supervise(job)
    } catch (error) {
      // If the marker rename failed, preserve the actual result and let the
      // watcher hand back an interruption instead of inventing a new exit.
      if (fs.existsSync(path.join(job.evidence, 'result.json'))) throw error
      refusal(job, error)
      return finish(job, { code: 126, outcome: 'startup-failed' })
    } finally { release() }
  } else {
    check(!process.env.ACP_WALK_LIST || job.list, 'ACP_WALK_LIST before the command does not reach a detached walk. Give --list=' + process.env.ACP_WALK_LIST)
    fs.mkdirSync(completions, { recursive: true })
    check(!fs.existsSync(job.evidence), 'Evidence folder: ' + job.evidence + ' exists already. Give a new name')
    fs.mkdirSync(job.evidence)
  }
  let status
  try {
    const line = [process.execPath, '--env-file=' + path.join(root, '.env.local'), __filename,
      '--supervise', job.id, ...args].map(a => { check(!a.includes('"') && !a.endsWith('\\')); return '"' + a + '"' }).join(' ')
    status = detach(line)
  } catch (error) { refusal(job, error) }
  return acknowledge(job, status)
}
if (require.main === module) main(process.argv.slice(2)).then(result => {
  console.log(JSON.stringify(result))
  process.exitCode = result.code ?? 0
}, error => { console.error(error?.hint ?? 'Cannot start detached job. Verify arguments, checkout and fresh evidence path.'); process.exitCode = 2 })
module.exports = { record, register, acknowledge, walkInput, command, gateResult, detach, request, verifyCheckout,
  buildKey, reusableBuild, checkInputs, startFolder, preflight, refusal, finish, walkCheck,
  preloadOf, addSettings, sameSettings }
