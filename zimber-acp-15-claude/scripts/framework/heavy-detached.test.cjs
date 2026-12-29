'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
process.env.ACP_BUILD_SETTINGS = 'CLOSED_COPIES'
const { tmpdir } = require('node:os')
const { createHash, randomUUID } = require('node:crypto')
const { spawn, spawnSync, execFileSync } = require('node:child_process')
const { record, register, acknowledge, walkInput, command, gateResult, detach, verifyCheckout, request, startFolder,
  buildKey, reusableBuild, checkInputs, preflight, refusal, finish, walkCheck } = require('./heavy-detached.cjs')
const base = { label: '617-generate', mode: 'generate', lane: '617', sha: '0a1b2c3d4e' }

function isolated(t) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), 'acp detached '))
  t.after(() => {
    if (path.dirname(cwd) === path.resolve(tmpdir())) fs.rmSync(cwd, { recursive: true, force: true })
  })
  const evidence = path.join(cwd, 'evidence')
  const destination = path.join(cwd, 'markers')
  fs.mkdirSync(evidence)
  fs.mkdirSync(destination)
  const id = randomUUID()
  return { job: { ...base, id, cwd, evidence }, destination }
}

function laneCheckout(t) {
  const { job, destination } = isolated(t)
  const { cwd } = job
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.git/no-hooks', ...args],
  { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const digest = value => createHash('sha256').update(value).digest('hex')
  const write = (file, value) => {
    const full = path.join(cwd, file)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, value)
    return digest(value)
  }
  const plan = '.planning/phases/626-example/626-04-PLAN.md'
  const image = '.review-artifacts/187/before.png'
  const log = '.deploy-temp-npmci.log'
  git('init', '-b', '626-example-lane')
  write('.gitignore', '/evidence/\n/markers/\n/.deploy-temp/\n/.next/\n/.env.local\n')
  for (const file of [plan, image, 'app.js']) write(file, 'original')
  git('add', '--', '.gitignore', plan, image, 'app.js')
  git('commit', '-qm', 'base')
  const head = git('rev-parse', 'HEAD')
  const input = { [plan]: write(plan, 'plan'), [image]: write(image, 'image'), [log]: write(log, 'log') }
  const pin = (overrides = {}) => {
    const dir = 'ACP-626-BUILD-1-run'
    const hash = write('.deploy-temp/' + dir + '/build.json', JSON.stringify({ head, code: 0, input, ...overrides }))
    return dir + '@' + hash
  }
  Object.assign(job, { mode: 'build', lane: '626', sha: head, protectedInput: pin() })
  return { job, git, write, plan, input, pin, destination }
}

test('only opt-in builds, types and walk accept the exact historical file set on a newer lane tip', t => {
  const { job, git, write, plan } = laneCheckout(t)
  write('app.js', 'committed change')
  git('commit', '-qm', 'advance the lane', '--', 'app.js')
  assert.throws(() => verifyCheckout(job))
  job.sha = git('rev-parse', 'HEAD')
  assert.equal(verifyCheckout(job), job.sha)
  assert.equal(verifyCheckout({ ...job, mode: 'walk' }), job.sha)
  assert.equal(verifyCheckout({ ...job, mode: 'walk-build' }), job.sha)
  assert.equal(verifyCheckout({ ...job, mode: 'types' }), job.sha)
  assert.throws(() => verifyCheckout({ ...job, protectedInput: undefined }))
  assert.throws(() => verifyCheckout({ ...job, mode: 'generate' }))
  write(plan, 'plan changed')
  assert.throws(() => verifyCheckout(job))
  write(plan, 'plan')
  git('add', '--', plan)
  assert.throws(() => verifyCheckout(job))
})

test('the receipt cannot authorize app inputs, new files, redirects or a different branch', t => {
  const { job, git, write, input, pin } = laneCheckout(t)
  assert.throws(() => verifyCheckout({ ...job, protectedInput: '../' + job.protectedInput }))
  const different = pin({ code: 1 })
  assert.throws(() => verifyCheckout(job)) // Same path, changed receipt.
  assert.throws(() => verifyCheckout({ ...job, protectedInput: different }))
  job.protectedInput = pin()
  git('branch', '-m', '626-other')
  assert.throws(() => verifyCheckout(job))
  git('branch', '-m', '626-example-lane')
  assert.equal(verifyCheckout(job), job.sha)
  const app = write('app.js', 'dirty')
  assert.throws(() => verifyCheckout(job))
  assert.throws(() => verifyCheckout({ ...job, protectedInput: pin({ input: { ...input, 'app.js': app } }) }))
  write('app.js', 'original')
  job.protectedInput = pin()
  write('untracked.js', 'unknown')
  assert.throws(() => verifyCheckout(job))
})

test('successful child cannot pass after a protected input changed during the job', async t => {
  const { job, plan, destination } = laneCheckout(t)
  verifyCheckout(job)
  const marker = await record(job, process.execPath,
    ['-e', 'require("node:fs").appendFileSync(process.argv[1],"changed")', plan],
    'ignore', process.env, destination, path.join(job.cwd, 'markers/no-ledger'))
  const result = JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json')))
  assert.equal(result.shellCode, 0)
  assert.equal(marker.outcome, 'failed')
  assert.equal(marker.code, 126)
})

test('only a matching registered supervisor holding its lease can acknowledge a PID', t => {
  const { job, destination } = isolated(t)
  const pid = { kind: 'pid', value: process.pid }
  assert.throws(() => acknowledge(job, pid, destination), /not confirmed/)
  const release = register(job, destination)
  try {
    assert.equal(acknowledge(job, pid, destination).supervisorPid, process.pid)
    assert.throws(() => acknowledge({ ...job, lane: '628' }, pid, destination), /not confirmed/)
  } finally { release() }
  assert.throws(() => acknowledge(job, pid, destination), /not confirmed/)
})

test('death before registration persists both startup failure and completion instead of returning a PID', t => {
  const { job, destination } = isolated(t)
  const early = spawnSync(process.execPath, ['-e', 'process.exit(41)'], { windowsHide: true })
  assert.equal(early.status, 41)
  const result = acknowledge(job, { kind: 'pid', value: early.pid }, destination)
  assert.equal(result.outcome, 'startup-failed')
  assert.equal(JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json'))).code, 126)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(destination, job.id + '.json'))), result)
})

for (const code of [null, 0, 37]) {
  test('interactive walk requires command proof for ' + (code === null ? 'empty stdin' : 'exit ' + code), async t => {
    const { job, destination } = isolated(t)
    const { cwd, evidence } = job
    Object.assign(job, { mode: 'walk', extra: 'scripts/test.mjs' })
    fs.mkdirSync(path.join(cwd, 'scripts'))
    fs.writeFileSync(path.join(cwd, job.extra), 'process.exitCode = ' + (code ?? 0))
    const shell = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash'
    const stdin = code === null ? 'ignore' : walkInput(job)
    try {
      const marker = await record(job, shell, ['--noprofile', '--norc', '-i'], stdin,
        { ...process.env, ACP_WALK_EVIDENCE: evidence }, destination, path.join(cwd, 'no-ledger'))
      assert.equal(marker.code, code ?? 126)
      assert.equal(marker.outcome, code === null ? 'startup-failed' : code ? 'failed' : 'passed')
      if (code === null) {
        const result = JSON.parse(fs.readFileSync(path.join(evidence, 'result.json')))
        assert.equal(result.shellCode, 0)
        assert.equal(result.error, 'WALK_NOT_CONFIRMED')
      }
    } finally { if (typeof stdin === 'number') fs.closeSync(stdin) }
  })
}

for (const ran of [false,true]) test('a detached command needs its own confirmed gate, child ran = ' + ran, async t => {
  const { job, destination } = isolated(t)
  job.command = ['bash', ...command(job)]
  const release = register(job, destination)
  try {
    const active = path.join(destination, job.id + '.running.json'), gateId = randomUUID()
    fs.writeFileSync(active, JSON.stringify({ ...JSON.parse(fs.readFileSync(active)), gateId }))
    const now = new Date().toISOString()
    fs.writeFileSync(path.join(destination, gateId + '.gate.json'), JSON.stringify({ id: gateId, parent: job.id,
      lane: job.lane, label: job.label, queuedAt: now, endedAt: now, code: 0, outcome: 'passed',
      ...(ran && { admittedAt: now, childAt: now, childPid: 234 }) }))
    const marker = await record(job, process.execPath, ['-e', ''], 'ignore', process.env, destination, path.join(job.cwd, 'no-ledger'))
    assert.equal(marker.code, ran ? 0 : 70)
    assert.equal(marker.outcome, ran ? 'passed' : 'failed')
    const result = JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json')))
    assert.equal(result.shellCode, 0)
    assert.equal(result.error, ran ? undefined : 'GATE_NOT_CONFIRMED')
  } finally { release() }
})

test('a part marker names its part, so it never reads as the whole check', async t => {
  const { job, destination } = isolated(t)
  Object.assign(job, { mode: 'types', label: '617-types', part: '2/3' })
  const marker = await record(job, process.execPath, ['-e', ''], 'ignore', process.env, destination,
    path.join(job.cwd, 'no-ledger'))
  assert.equal(marker.code, 0)
  assert.equal(marker.part, '2/3')
  assert.equal(JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json'), 'utf8')).part, '2/3')
})

for (const code of [0, 37, 127]) {
  test('private evidence and one atomic marker for ' + (code === 127 ? 'missing executable' : 'exit ' + code), async t => {
    const { job, destination } = isolated(t)
    const { id, cwd, evidence } = job
    const release = register(job, destination)
    assert.ok(fs.existsSync(path.join(destination, id + '.running.json')))
    const marker = await record(job, code === 127 ? path.join(cwd, 'absent') : process.execPath,
      ['-e', 'console.log("private output"); console.error("private error"); process.exitCode=' + code],
      'ignore', process.env, destination, path.join(cwd, 'no-ledger'))
    release()
    assert.deepEqual(fs.readdirSync(destination), [id + '.json'])
    const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.deepEqual(json(path.join(destination, id + '.json')), marker)
    assert.equal(marker.code, code)
    assert.equal(marker.outcome, code === 0 ? 'passed' : code === 127 ? 'startup-failed' : 'failed')
    assert.deepEqual(Object.keys(marker).sort(), ['code', 'endedAt', 'id', 'label', 'lane', 'outcome', 'startedAt'])
    assert.equal(json(path.join(evidence, 'result.json')).code, code)
    const owner = json(path.join(evidence, 'owner.json'))
    assert.equal(marker.startedAt, owner.startedAt)
    assert.equal(owner.supervisorPid, process.pid)
    assert.ok(Date.parse(owner.supervisorStartedAt))
    if (code !== 127) {
      assert.ok(owner.childPid && Date.parse(owner.childStartedAt))
      assert.match(fs.readFileSync(path.join(evidence, 'heavy.log'), 'utf8'), /private output[\s\S]*private error/)
    }
  })
}

// Bounded: a lost cap stops at 256 MiB and exits 0, which the test rejects.
const overflow = 'const a=[];for(let i=0;i<64;i++)a.push(new Array(5e5).fill(i))'
for (const [name, args] of [['a real capped heap limit', ['--max-old-space-size=32', '-e', overflow]],
  ['a heap-limit line with exit 0', ['-e', 'console.error("FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory")']]]) {
  test('types: ' + name + ' is recorded as out of memory and never passes', async t => {
    const { job, destination } = isolated(t)
    Object.assign(job, { mode: 'types', label: '617-types', heapMiB: 6144 })
    const marker = await record(job, process.execPath, args, 'ignore', process.env, destination,
      path.join(job.cwd, 'no-ledger'))
    assert.equal(marker.code, 134)
    assert.equal(marker.outcome, 'failed')
    const result = JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json'), 'utf8'))
    assert.equal(result.error, 'OUT_OF_MEMORY')
    assert.equal(result.heapMiB, 6144)
  })
}

test('types takes a declared heap cap on its own checker only', () => {
  const { typesRun } = require('./heavy-memory.cjs')
  const [, label, ...capped] = command({ ...base, mode: 'types', heapMiB: 6144 })
  assert.equal(label, base.label)
  assert.deepEqual(capped.slice(0, 2), ['node', '--max-old-space-size=6144'])
  assert.deepEqual(typesRun(capped), { capMiB: 6144 })
  assert.deepEqual(typesRun(command({ ...base, mode: 'types' }).slice(2)), { capMiB: 0 })
  const part = command({ ...base, mode: 'types', heapMiB: 5120, part: '2/3' }).slice(2)
  assert.deepEqual(part.slice(-2), ['--part', '2/3'])
  assert.deepEqual(typesRun(part), { capMiB: 5120, part: '2/3' })
  assert.equal(command({ ...base, mode: 'walk-build', heapMiB: 6144 }).filter(arg => arg === '--max-old-space-size=12288').length, 2)
})

test('preserves the full Windows status only from the right job', () => {
  const start = new Date().toISOString()
  const last = { label: base.label, code: 0xc0000142, startedAt: start }
  assert.equal(gateResult(base, last, start).code, 3221225794)
  assert.equal(gateResult(base, { ...last, label: 'other' }, start), undefined)
  assert.equal(gateResult(base, last, new Date(Date.parse(start) + 1).toISOString()), undefined)
})

test('build, generate and signed-in walk use the existing exclusive routes', () => {
  const [gate, ...args] = command(base)
  assert.match(gate, /\/framework\/gate-slot.sh$/)
  assert.deepEqual(args.slice(-3), ['build', '--experimental-build-mode', 'generate'])
  assert.match(command({ ...base, mode: 'build' })[0], /\/framework\/landing-build.sh$/)
  assert.deepEqual(command({ ...base, mode: 'walk' }), [gate, '--signed-in-walk', base.label,
    '--next-start', 'bash', '--noprofile', '--norc', '-i'])
  assert.deepEqual(command({ ...base, mode: 'walk', freeLook: true }), [gate, '--signed-in-walk', base.label,
    '--next-start', '--free-look', 'bash', '--noprofile', '--norc', '-i'])
})

test('walk preparation uses guarded compile + generate, with a separate full Next types command', () => {
  const { launch } = require('./heavy-run.cjs')
  const job = { ...base, mode: 'walk-build', label: '617-walk-build-0a1b2c3d4e-abcdef12' }
  const [gate, flag, label, ...args] = command(job)
  assert.match(gate, /\/framework\/gate-slot.sh$/)
  assert.equal(flag, '--landing-build')
  assert.equal(label, job.label)
  const [early, ...stages] = launch([flag, 'bash', ...args]).stages
  assert.equal(path.basename(early.at(-1)), 'heavy-tsc-changes.cjs')
  assert.deepEqual(stages.map(stage => stage.at(-1)), ['compile', 'generate'])
  const startedAt = new Date().toISOString()
  for (const stage of ['preflight', 'compile', 'generate']) {
    const last = { label: label.replace('-build-', '-build-' + stage + '-'), code: 125, startedAt }
    assert.equal(gateResult(job, last, startedAt), last)
  }
  const types = command({ ...job, mode: 'types', label: '617-types' })
  assert.deepEqual(types.slice(0, -1), [gate, '617-types', 'node', '--max-old-space-size=12288'])
  assert.match(types.at(-1), /\/framework\/next-16-typecheck.cjs$/)
})

test('split landing uses the same full checker and Node heap as independent types', () => {
  const [file] = command({ ...base, mode: 'build' })
  execFileSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
    ['-n', file], { windowsHide: true })
  const body = fs.readFileSync(file, 'utf8')
  const [, , ...types] = command({ ...base, mode: 'types' })
  const invocation = [...types.slice(0, -1), '"$framework/' + path.basename(types.at(-1)) + '"'].join(' ')
  const middle = body.indexOf('--next-stage ' + invocation)
  const first = body.indexOf('--experimental-build-mode compile')
  assert.ok(first > 0 && first < middle && middle < body.indexOf('--experimental-build-mode generate'))
})

test('build key includes the root npm-ci receipt and still rejects other unknown inputs', t => {
  const { job, write } = laneCheckout(t)
  const key = () => buildKey(job, job.sha, {})
  const without = key()
  const file = '.deploy-temp-npm-ci.log'
  write(file, 'install one')
  const first = key()
  assert.match(first, /^[a-f0-9]{64}$/)
  assert.notEqual(first, without)
  assert.equal(key(), first)
  write(file, 'install two')
  assert.notEqual(key(), first)
  write('other/' + file, 'another receipt')
  assert.throws(key, /Invalid detached run/)
})

test('reuse needs a passed result and the exact local app, environment, manifests and generated types', async t => {
  const { job, git, write } = laneCheckout(t)
  // The stage key lists untracked files outside .deploy-temp, so markers and ledger live under it.
  const destination = path.join(job.cwd, '.deploy-temp', 'markers')
  fs.mkdirSync(destination)
  const env = { ...process.env, ACP_WALK_EVIDENCE: 'first', NEXT_PUBLIC_FLAG: 'one' }
  Object.assign(job, { mode: 'walk-build', app: '3123', inngest: '8123',
    evidence: path.join(job.cwd, '.deploy-temp', 'result') })
  fs.mkdirSync(job.evidence)
  job.buildKey = buildKey(job, job.sha, env)
  assert.equal(reusableBuild(job), null)
  write('.next/BUILD_ID', 'output')
  for (const file of ['routes-manifest.json', 'build-manifest.json', 'server/app-paths-manifest.json',
    'types/validator.ts', 'types/routes.d.ts']) write('.next/' + file, 'content')
  assert.equal(reusableBuild(job), null)
  const marker = await record(job, process.execPath, ['-e', 'process.exitCode=0'], 'ignore', env, destination,
    path.join(job.cwd, 'no-ledger'))
  assert.equal(marker.code, 0)
  assert.equal(reusableBuild(job).reusedFrom, job.id)
  assert.equal(buildKey(job, job.sha, { ...env, ACP_WALK_EVIDENCE: 'second' }), job.buildKey)
  for (const key of [buildKey(job, job.sha, env, 'other node'),
    buildKey({ ...job, app: '3124' }, job.sha, env), buildKey({ ...job, inngest: '8124' }, job.sha, env),
    buildKey(job, job.sha, { ...env, NEXT_PUBLIC_FLAG: 'two' })]) {
    assert.equal(reusableBuild({ ...job, buildKey: key }), null)
  }
  write('scripts/framework/change.cjs', 'framework change')
  git('add', '--', 'scripts/framework/change.cjs')
  git('commit', '-qm', 'framework', '--', 'scripts/framework/change.cjs')
  assert.equal(buildKey(job, git('rev-parse', 'HEAD'), env), job.buildKey)
  write('app.js', 'changed')
  git('commit', '-qm', 'app', '--', 'app.js')
  assert.notEqual(buildKey(job, git('rev-parse', 'HEAD'), env), job.buildKey)
  write('.env.local', 'NEXT_PUBLIC_FLAG=changed')
  assert.notEqual(buildKey(job, job.sha, env), job.buildKey)
  for (const file of ['BUILD_ID', 'types/validator.ts', 'build-manifest.json']) {
    write('.next/' + file, 'different')
    assert.equal(reusableBuild(job), null)
    write('.next/' + file, file === 'BUILD_ID' ? 'output' : 'content')
  }
  assert.equal(reusableBuild(job).buildId, 'output')
  const result = JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json')))
  write('.deploy-temp/result/result.json', JSON.stringify({ ...result, code: 125 }))
  assert.equal(reusableBuild(job), null)
})

test('a types job survives Next rewriting next-env.d.ts to a standard form, but not any other change', async t => {
  const { job, git, write } = laneCheckout(t)
  // The stage key lists untracked files outside .deploy-temp, so markers and ledger live under it.
  const destination = path.join(job.cwd, '.deploy-temp', 'markers')
  fs.mkdirSync(destination, { recursive: true })
  const env = { ...process.env, ACP_WALK_EVIDENCE: 'first', NODE_OPTIONS: '--max-old-space-size=12288' }
  const two = '/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n'
  const built = two + 'import "./.next/types/routes.d.ts";\n\n// NOTE: This file should not be edited\n'
  for (const file of ['.package-lock.json', 'next/package.json', 'typescript/lib/typescript.js',
    'next/dist/lib/typescript/runTypeCheck.js']) write('node_modules/' + file, 'x')
  write('.gitignore', '/evidence/\n/markers/\n/.deploy-temp/\n/.next/\n/.env.local\n/node_modules/\n/next-env.d.ts\n')
  git('commit', '-qm', 'ignore', '--', '.gitignore')
  job.sha = git('rev-parse', 'HEAD')
  write('.next/BUILD_ID', 'output')
  for (const file of ['routes-manifest.json', 'build-manifest.json', 'server/app-paths-manifest.json',
    'types/validator.ts', 'types/routes.d.ts']) write('.next/' + file, 'content')
  write('next-env.d.ts', two)
  Object.assign(job, { mode: 'walk-build', app: '3123', inngest: '8123', evidence: path.join(job.cwd, '.deploy-temp', 'walk') })
  fs.mkdirSync(job.evidence)
  job.buildKey = buildKey(job, job.sha, env)
  const walk = await record(job, process.execPath, ['-e', 'process.exitCode=0'], 'ignore', env, destination,
    path.join(job.cwd, '.deploy-temp', 'no-ledger'))
  assert.equal(walk.code, 0)
  const run = async (child) => {
    const id = randomUUID(), evidence = path.join(job.cwd, '.deploy-temp', 'types-' + id.slice(0, 6))
    fs.mkdirSync(evidence)
    const typed = { ...job, id, evidence, mode: 'types', label: '626-types-' + id.slice(0, 6) }
    delete typed.buildKey
    const build = reusableBuild(job)
    typed.reusedFrom = build.reusedFrom
    typed.buildKey = buildKey(job, job.sha, env)
    Object.assign(typed, checkInputs(typed, job.sha, env))
    assert.match(typed.checkKey, /^[a-f0-9]{64}$/)
    return record(typed, process.execPath, ['-e', child], 'ignore', env, destination, path.join(job.cwd, '.deploy-temp', 'no-ledger'))
  }
  const rewrite = text => "require('fs').writeFileSync('next-env.d.ts'," + JSON.stringify(text) + ')'
  assert.equal((await run(rewrite(built))).code, 0)
  write('next-env.d.ts', two)
  assert.equal((await run(rewrite(built.replace(/\n/g, '\r\n')))).code, 0)
  write('next-env.d.ts', two)
  const bad = await run(rewrite(two + 'declare const extra: number\n'))
  assert.equal(bad.code, 126)
  write('next-env.d.ts', two)
  const edit = await run("require('fs').appendFileSync('app.js','changed')")
  assert.equal(edit.code, 126)
})

test('hidden WMI launch returns early nonzero status', { skip: process.platform !== 'win32' }, () => {
  assert.deepEqual(detach('"' + process.execPath + '" -e "setTimeout(()=>process.exit(41),300)"'), { kind: 'exit', value: 41 })
})

// Exercise the real Check 0 in a private repository. No supervisor, queue or build.
function admissionCheckout(t) {
  const { job, git, write, plan } = laneCheckout(t)
  for (const file of [plan, '.review-artifacts/187/before.png']) write(file, 'original')
  const codex = [process.env.ACP_CODEX_ACP_DIR, path.join(__dirname, '../codex-acp'),
    path.join(__dirname, '../../../zimber-acp-15-codex/scripts/codex-acp')].find(dir => dir && fs.existsSync(path.join(dir, 'lane-admission.mjs')))
  for (const name of ['lane-admission.mjs', 'delivery-alarm.mjs', 'layout.mjs']) write('scripts/codex-acp/' + name, fs.readFileSync(path.join(codex, name)))
  for (const name of ['heavy-priority.cjs', 'heavy-memory.cjs']) write('scripts/framework/' + name, fs.readFileSync(path.join(__dirname, name)))
  git('branch', 'dev')
  git('branch', '1100-sibling')
  git('branch', '-m', '1100-example-lane')
  Object.assign(job, { mode: 'walk-build', lane: '1100', protectedInput: undefined })
  const start = () => preflight(job, job.cwd)
  const log = () => fs.readFileSync(path.join(job.evidence, 'admission.log'), 'utf8')
  const card = (lane, branch) => write('.planning/workstreams/dev/lanes/' + lane + '.json', JSON.stringify({ lane, branch }))
  return { job, git, write, start, log, card }
}

test('detached Check 0 uses the exact verified branch for an unregistered lane with sibling refs', t => {
  const { job, git, write, start, log } = admissionCheckout(t)
  assert.equal(start(), job.sha)
  assert.match(log(), /^PASS check 0 lane 1100-example-lane .* behind=0 /)
  assert.equal(job.lane, '1100')
  write('app.js', 'moved')
  assert.throws(start, { hint: /^Changed files:/ })
  git('commit', '-qm', 'next', '--', 'app.js')
  assert.throws(start, { hint: /^Commit:/ })
  git('branch', '-f', 'dev')
  git('switch', '-q', '1100-sibling')
  assert.throws(start, { hint: /HOLD check 0 lane 1100-sibling .* behind=1 / })
})

test('detached Check 0 never substitutes the checkout for a registered or card-owned lane', t => {
  const { job, start, log, card, write } = admissionCheckout(t)
  card('1100', '1100-example-lane')
  assert.equal(start(), job.sha)
  assert.match(log(), /^PASS check 0 lane 1100 \(1100-example-lane\)/)
  card('1100', '1100-sibling') // Same SHA, different registered branch.
  assert.throws(start, { hint: /1100-sibling/ })
  card('1100', 'track-example')
  assert.throws(start, { hint: /HOLD check 0/ })
  write('.planning/workstreams/dev/lanes/1100.json', '{')
  assert.throws(start, { hint: /HOLD check 0/ })
})

test('detached Check 0 cannot take an unlisted id from another repository or another card', t => {
  const { job, git, start, card } = admissionCheckout(t)
  const copy = path.join(job.evidence, 'other')
  git('clone', '--quiet', '--no-hardlinks', '.', copy)
  assert.throws(() => preflight({ ...job, cwd: copy }, job.cwd), { hint: /repository/ })
  card('9911', '1100-example-lane')
  assert.throws(start, { hint: /HOLD check 0/ })
})

// Measured: the result file and startup.log held only the word "preflight"; the lane number fitted two branches and the card had no branch.
test('a refused start names the check that refused and what to do, in the result file and in the last line', t => {
  const { job, git, write, destination } = laneCheckout(t)
  const home = path.join(job.cwd, 'evidence', 'home'), lane = path.join(home, 'scripts/codex-acp/lane-admission.mjs')
  fs.mkdirSync(path.dirname(lane), { recursive: true })
  const answer = (line, code) => fs.writeFileSync(lane, 'console.error("(node:1) Warning: noise");console.error(' +
    JSON.stringify(line) + ');process.exitCode=' + code)
  const refused = change => {
    const run = { ...job, protectedInput: undefined, ...change }
    try { preflight(run, home) } catch (error) { refusal(run, error) }
    const last = finish(run, { code: 126, outcome: 'startup-failed' }, destination)
    assert.equal(JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json'))).refused, last.refused)
    assert.ok(fs.readFileSync(path.join(job.evidence, 'startup.log'), 'utf8').endsWith(last.refused + '\n'))
    return last.refused
  }
  assert.match(refused({}), /^Changed files: .*Commit them/)
  for (const file of ['.planning/phases/626-example/626-04-PLAN.md', '.review-artifacts/187/before.png']) write(file, 'original')
  assert.match(refused({ sha: '0123456789' }), /^Commit: the tree .* stands at [a-f0-9]{10}, not at 0123456789/)
  assert.match(refused({ lane: '9700' }), /^Branch: lane 9700 does not start the name of the branch in .*\(626-example-lane\)/)
  answer('HOLD check 0. Ambiguous lane 626: name the branch, one of 626-a, 626-b', 2)
  assert.equal(refused({}), 'Lane check (lane-admission.mjs, exit 2): HOLD check 0. Ambiguous lane 626: name the branch, one of 626-a, 626-b. ' +
    'Write "branch" with the name of the branch into .planning/workstreams/dev/lanes/626.json of the main checkout')
  answer('HOLD check 0 lane 626 tested=a tip=a dev=b behind=3', 1)
  assert.match(refused({}), /^Lane check .* behind=3\. It must say PASS/)
  answer('PASS check 0 lane 626', 0)
  assert.equal(preflight({ ...job, protectedInput: undefined }, home), git('rev-parse', 'HEAD'))
  assert.match(refused({ mode: 'walk', extra: 'app.js' }), /^No app build in .*Run walk-build first/)
})

test('a foreign copy names the start to use; the main copy moves to its own folder', t => {
  const { job } = isolated(t)
  const framework = path.join(job.cwd, 'scripts', 'framework')
  fs.mkdirSync(framework, { recursive: true })
  for (const name of fs.readdirSync(__dirname).filter(n => n.endsWith('.cjs') && !n.includes('.test.'))) {
    fs.copyFileSync(path.join(__dirname, name), path.join(framework, name))
  }
  const run = spawnSync(process.execPath, [path.join(framework, 'heavy-detached.cjs'), 'types'], { cwd: job.cwd, encoding: 'utf8', env: { ...process.env, ACP_MAIN_REPO: path.join(__dirname, '..', '..') } })
  assert.equal(run.status, 2)
  assert.match(run.stderr, /Start it with the main checkout's copy: node ".*heavy-detached\.cjs"/)
  const moved = []
  t.mock.method(process, 'chdir', dir => moved.push(dir))
  const main = path.resolve(process.env.ACP_MAIN_REPO || path.join(__dirname, '..', '..'))
  startFolder(main)
  assert.deepEqual(moved, process.cwd() === main ? [] : [main])
})

test('a refused whole types job prints the three part commands; a refused part prints none', async t => {
  for (const part of [undefined, '2/3']) {
    const { job, destination } = isolated(t)
    Object.assign(job, { mode: 'types', lane: '120', label: '120-types', app: '3111', inngest: '8111', ...(part && { part }) })
    const release = register(job, destination)
    const running = path.join(destination, job.id + '.running.json')
    const owner = JSON.parse(fs.readFileSync(running, 'utf8')), gateId = randomUUID()
    fs.writeFileSync(running, JSON.stringify({ ...owner, gateId }))
    const at = new Date().toISOString(), later = new Date(Date.now() + 60000).toISOString()
    fs.writeFileSync(path.join(destination, gateId + '.gate.json'), JSON.stringify({ id: gateId, parent: job.id,
      lane: '120', label: '120-types', queuedAt: at, refusedAt: later, endedAt: later, outcome: 'refused', code: 75,
      resource: 'ram', shortfall: 1, reason: 'no memory' }))
    await record(job, process.execPath, ['-e', 'process.exitCode=75'], 'ignore', process.env, destination,
      path.join(job.cwd, 'no-ledger'))
    release()
    const result = JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json'), 'utf8'))
    assert.equal(result.resource, 'ram')
    const log = fs.readFileSync(path.join(job.evidence, 'heavy.log'), 'utf8')
    if (part) { assert.equal(result.next, undefined); assert.doesNotMatch(log, /--part=/); continue }
    assert.equal(result.next.length, 4)
    for (const n of [1, 2, 3]) {
      assert.equal(result.next[n - 1], 'node "' + path.resolve(process.env.ACP_MAIN_REPO || path.join(__dirname, '..', '..'), 'scripts', 'framework', 'heavy-detached.cjs').replaceAll('\\', '/') + '" types 120 ' + job.sha + ' "' +
        job.cwd + '" "' + job.evidence + '-p' + n + '" 3111 8111 --part=' + n + '/3 --heap-mib=8192')
    }
    assert.match(result.next[3], /passed only when all three passed/)
    assert.ok(log.includes(result.next.join('\n')))
  }
})

test('--wait-until and --wait-hours reach every gate call; without them nothing changes', t => {
  t.mock.method(fs.realpathSync, 'native', file => path.resolve(file))
  const cwd = path.resolve(process.env.ACP_LANE_PARENT || path.join(__dirname, '..', '..', '..'), 'acp-lane-999')
  const args = mode => [mode, '999', '4b2a70e2c0', cwd, path.join(cwd, '.deploy-temp', 'e'), '3111', '8111']
  const soon = new Date(Date.now() + 3600000).toISOString()
  const plain = request(args('walk-build'))
  assert.ok(!('waitUntil' in plain))
  for (const mode of ['build', 'walk-build', 'types']) {
    const without = command({ ...plain, mode }), job = { ...request([...args(mode), '--wait-until=' + soon]), label: plain.label }
    const waiting = command(job)
    assert.equal(job.waitUntil, soon)
    assert.deepEqual(waiting.filter(a => a !== '--wait-until=' + soon), without, mode)
    assert.equal(waiting[1 + (mode === 'build')], '--wait-until=' + soon, mode)
  }
  const hours = Date.parse(request([...args('walk-build'), '--wait-hours=2']).waitUntil) - Date.now()
  assert.ok(hours > 7190000 && hours <= 7200000, String(hours))
  for (const bad of ['--wait-hours=13', '--wait-hours=0', '--wait-until=soon', '--wait-hours=x']) {
    assert.throws(() => request([...args('walk-build'), bad]), /Invalid detached run/, bad)
  }
  // landing-build.sh hands its second argument to its one gate call, and nothing without it.
  const dir = isolated(t).job.cwd
  fs.copyFileSync(path.join(__dirname, 'landing-build.sh'), path.join(dir, 'landing-build.sh'))
  fs.writeFileSync(path.join(dir, 'gate-slot.sh'), 'printf "%s\\n" "$@"\n')
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x', '--allow-empty'], { cwd: dir })
  const passed = (...extra) => execFileSync('C:/Program Files/Git/bin/bash.exe',
    [path.join(dir, 'landing-build.sh').replaceAll('\\', '/'), '999', ...extra], { cwd: dir, encoding: 'utf8' }).split('\n')
  assert.equal(passed()[0], '--landing-build')
  assert.deepEqual(passed('--wait-until=' + soon).slice(0, 2), ['--wait-until=' + soon, '--landing-build'])
})

// The real gate on a fixture queue (as gate-slot.test.sh g21 and g24): the arguments heavy-detached builds for a
// walk build keep its label, leave a waiting marker, and a job that fits passes it.
test('a waiting walk build keeps its label and lets a job that fits pass it',
  { skip: process.platform !== 'win32', timeout: 120000 }, async t => {
  const repo = isolated(t).job.cwd, framework = path.join(repo, 'scripts', 'framework')
  fs.mkdirSync(framework, { recursive: true })
  fs.mkdirSync(path.join(repo, '.planning', 'workstreams', 'dev'), { recursive: true })
  for (const name of ['heavy-memory.cjs', 'heavy-run.cjs', 'heavy-run.ps1', 'heavy-priority.cjs', 'heavy-ticket.cjs',
    'heavy-tsc-changes.cjs', 'next-16-typecheck.cjs']) fs.copyFileSync(path.join(__dirname, name), path.join(framework, name))
  fs.writeFileSync(path.join(framework, 'gate-slot.sh'), fs.readFileSync(path.join(__dirname, 'gate-slot.sh'), 'utf8')
    .replaceAll('${HOME}/.claude/gate-slots', './test-slots'))
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ private: true, scripts: { 'test:d': 'node mark.cjs d' } }))
  fs.writeFileSync(path.join(repo, 'mark.cjs'), "require('node:fs').writeFileSync(process.argv[2] + '.ran', '')\n")
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(ACP_|GATE_)/.test(key)))
  Object.assign(env, { GATE_SLOTS_DIR: './test-slots', GATE_SLOTS_MAX: '1' })
  const bash = 'C:/Program Files/Git/bin/bash.exe', opts = { cwd: repo, env, encoding: 'utf8', windowsHide: true }
  const small = () => spawnSync(bash, ['scripts/framework/gate-slot.sh', '999-small', 'npm', 'run', 'test:d'], { ...opts, timeout: 40000 })
  assert.equal(small().status, 0)
  const ledger = path.join(repo, '.planning/workstreams/dev/HEAVY-PAUSES.json')
  const data = JSON.parse(fs.readFileSync(ledger, 'utf8'))
  data.peaks['test:d'] = { bytes: 1000, label: 'fixture' }
  for (const stage of ['compile', 'types', 'generate']) data.peaks['build-' + stage] = { bytes: 2 ** 40, label: 'fixture' }
  fs.writeFileSync(ledger, JSON.stringify(data))
  const label = '999-walk-build-4b2a70e2c0-abcdef12'
  const waitUntil = new Date(Date.now() + 30000).toISOString()
  const head = command({ ...base, mode: 'walk-build', lane: '999', label, waitUntil }).slice(1, 4)
  assert.deepEqual(head, ['--wait-until=' + waitUntil, '--landing-build', label])
  const stage = (name, flag) => ['node', 'mark.cjs', name, ...flag]
  const waiter = spawn(bash, ['scripts/framework/gate-slot.sh', ...head,
    ...stage('compile', ['--experimental-build-mode', 'compile']), '--next-stage', ...stage('types', ['next-16-typecheck.cjs']),
    '--next-stage', ...stage('generate', ['--experimental-build-mode', 'generate'])], { ...opts, stdio: 'ignore' })
  const ended = new Promise(resolve => waiter.once('close', resolve))
  const markers = path.join(repo, '.deploy-temp/managed-work/waiting')
  for (let i = 0; i < 200 && !(fs.existsSync(markers) && fs.readdirSync(markers).length); i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(fs.readdirSync(markers).length, 'the walk build waits with a marker')
  fs.rmSync(path.join(repo, 'd.ran'))
  const passer = small()
  assert.equal(passer.status, 0, passer.stderr)
  assert.ok(fs.existsSync(path.join(repo, 'd.ran')))
  assert.equal(waiter.exitCode, null, 'the walk build is still waiting')
  assert.equal(await ended, 75)
  assert.ok(!fs.existsSync(path.join(repo, 'compile.ran')))
  const receipts = path.join(repo, '.deploy-temp/heavy-completions')
  const row = fs.readdirSync(receipts).filter(n => n.endsWith('.gate.json'))
    .map(n => JSON.parse(fs.readFileSync(path.join(receipts, n), 'utf8'))).find(r => r.label === label)
  assert.match(row.reason, /--wait-until \S+ passed$/)
})

test('--list names the looks of a walk in the walk\'s own line; only for walk, one plain name (measured: a setting before the command was lost)', t => {
  const { job } = isolated(t)
  const line = list => {
    const file = path.join(job.evidence, 'walk.stdin')
    fs.rmSync(file, { force: true })
    const fd = walkInput({ ...job, mode: 'walk', extra: 'scripts/test.mjs', ...(list && { list }) })
    fs.closeSync(fd)
    return fs.readFileSync(file, 'utf8')
  }
  assert.match(line('691'), /^if ACP_WALK_LIST=691 node scripts\/test\.mjs <\/dev\/null; then /)
  assert.match(line(), /^if node scripts\/test\.mjs /)
  for (const bad of ['--list=', '--list=6 1', '--list=$(x)', '--list=a;b'])
    assert.throws(() => request(['walk', '9700', 'a'.repeat(40), 'C:/x', 'C:/y', '3712', '8712', 'scripts/a.mjs', bad]))
  assert.throws(() => request(['types', '9700', 'a'.repeat(40), 'C:/x', 'C:/y', '3712', '8712', '--list=691']), e => /--list: only for walk/.test(e.hint))
})

test('--set and --preload: names, values and modes are checked; without them the request and the start are as before', t => {
  const { preloadOf, addSettings } = require('./heavy-detached.cjs')
  t.mock.method(fs.realpathSync, 'native', file => path.resolve(file))
  const cwd = path.join(process.env.ACP_LANE_PARENT || path.resolve(__dirname, '../../..'), 'acp-lane-999')
  const args = mode => [mode, '999', '4b2a70e2c0', cwd, path.join(cwd, '.deploy-temp', 'e'), '3111', '8111',
    ...(mode === 'walk' ? ['scripts/a.mjs'] : [])]
  const plain = request(args('walk-build'))
  assert.ok(!('set' in plain) && !('preload' in plain))
  const env = { NODE_OPTIONS: '--max-old-space-size=12288', A: '1' }
  assert.deepEqual(addSettings(plain, { ...env }), env)
  const given = ['--set=NEXT_PUBLIC_PRIVATE_FILES=on', '--set=CLOSED_COPIES=C:/x/copies.json']
  for (const mode of ['walk-build', 'walk']) {
    const job = request([...args(mode), ...given])
    assert.deepEqual(job.set, { CLOSED_COPIES: 'C:/x/copies.json', NEXT_PUBLIC_PRIVATE_FILES: 'on' })
    assert.equal(addSettings(job, {}).NEXT_PUBLIC_PRIVATE_FILES, 'on')
    assert.deepEqual(command({ ...job, label: 'l' }), command({ ...request(args(mode)), label: 'l' }))
  }
  const refused = (bad, said, mode = 'walk-build') => assert.throws(() => request([...args(mode), ...bad]),
    e => said.test(e.hint), bad.join(' '))
  refused(['--set=NODE_OPTIONS=x'], /only NEXT_PUBLIC_/)
  refused(['--set=SUPABASE_SERVICE_ROLE_KEY=x'], /only NEXT_PUBLIC_/)
  refused(['--set=NEXT_PUBLIC_x=1'], /--set=NAME=VALUE/)
  refused(['--set=NEXT_PUBLIC_A='], /--set=NAME=VALUE/)
  refused(['--set=NEXT_PUBLIC_APP_URL=http://localhost:1'], /sets it itself/)
  refused([given[0], given[0]], /named twice/)
  for (const value of ['a"b', 'a\nb', 'C:\\x\\']) refused(['--set=NEXT_PUBLIC_A=' + value], /without quotes/)
  for (const value of ['sk-abcdefghijklmnop123456', 'eyJabcdefghijklmnopqrstuvwxyz', 'https://x.example/?token=abc'])
    assert.throws(() => request([...args('walk-build'), '--set=NEXT_PUBLIC_A=' + value]),
      e => /looks like a key/.test(e.hint) && !e.hint.includes(value))
  for (const mode of ['build', 'types']) refused([given[0]], /only for walk-build and walk/, mode)
  refused(['--preload=a.cjs', '--preload=b.cjs'], /one file/)
  assert.equal(typeof preloadOf, 'function')
})

test('--preload is a committed .cjs of the tree and is added to what NODE_OPTIONS holds, for a walk only to the app', t => {
  const { preloadOf, addSettings } = require('./heavy-detached.cjs')
  const { job: { cwd }, git, write } = laneCheckout(t)
  write('scripts/closed.cjs', '')
  write('scripts/esm.mjs', '')
  git('add', '--', 'scripts')
  const no = name => assert.throws(() => preloadOf(cwd, name), e => /not a \.cjs file committed in the tree/.test(e.hint), name)
  no('scripts/closed.cjs')
  git('commit', '-qm', 'preload', '--', 'scripts')
  write('scripts/untracked.cjs', '')
  const real = fs.realpathSync.native(cwd)
  assert.equal(preloadOf(real, 'scripts/closed.cjs'), 'scripts/closed.cjs')
  assert.equal(preloadOf(real, path.join(real, 'scripts', 'closed.cjs')), 'scripts/closed.cjs')
  for (const bad of ['scripts/untracked.cjs', 'scripts/esm.mjs', 'scripts/none.cjs', '../closed.cjs', __filename]) no(bad)
  const at = { cwd: 'C:\\acp-lane-999', preload: 'scripts/closed.cjs' }
  const option = '--require C:/acp-lane-999/scripts/closed.cjs'
  assert.equal(addSettings({ ...at, mode: 'walk-build' }, { NODE_OPTIONS: '--max-old-space-size=12288' }).NODE_OPTIONS,
    '--max-old-space-size=12288 ' + option)
  const walk = addSettings({ ...at, mode: 'walk' }, { NODE_OPTIONS: '--own', ACP_APP_NODE_OPTIONS: '--before' })
  assert.deepEqual(walk, { NODE_OPTIONS: '--own', ACP_APP_NODE_OPTIONS: '--before ' + option })
})

test('a walk names the settings its app build was made with, both ways', async t => {
  const { sameSettings } = require('./heavy-detached.cjs')
  const { job: { cwd }, write } = laneCheckout(t)
  const real = fs.realpathSync.native(cwd)
  const set = { NEXT_PUBLIC_PRIVATE_FILES: 'on' }, preload = 'scripts/closed.cjs'
  const plain = { cwd: real, mode: 'walk' }, on = { ...plain, set, preload }
  const differs = (job, said) => assert.throws(() => sameSettings(job), e => said.test(e.hint))
  sameSettings(plain) // a build without a record, as before
  differs(on, /made with none, the walk names --set=NEXT_PUBLIC_PRIVATE_FILES=on --preload=scripts\/closed\.cjs/)
  const built = settings => {
    write('.next/BUILD_ID', 'b1')
    write('.next/acp-walk-build.json', JSON.stringify({ id: 'x', evidence: path.join(real, '.deploy-temp', 'e') }))
    write('.deploy-temp/e/result.json', JSON.stringify({ id: 'x', buildId: 'b1', ...(settings && { settings }) }))
  }
  built()
  sameSettings(plain)
  differs(on, /made with none/)
  built({ set, preload })
  sameSettings(on)
  differs(plain, /made with --set=NEXT_PUBLIC_PRIVATE_FILES=on .* the walk names none/)
  differs({ ...on, set: { NEXT_PUBLIC_PRIVATE_FILES: 'off' } }, /build again/)
  differs({ ...on, preload: undefined }, /build again/)
  write('.next/BUILD_ID', 'b2') // another build than the recorded one does not carry its settings
  differs(on, /made with none/)
})

test('a passed app build records its settings in its result, and the walk is held to that record', async t => {
  const { sameSettings } = require('./heavy-detached.cjs')
  const { job, write } = laneCheckout(t)
  const destination = path.join(job.cwd, '.deploy-temp', 'markers')
  fs.mkdirSync(destination, { recursive: true })
  const set = { NEXT_PUBLIC_PRIVATE_FILES: 'on' }
  const env = { ...process.env, ...set }
  Object.assign(job, { mode: 'walk-build', app: '3123', inngest: '8123', set,
    cwd: fs.realpathSync.native(job.cwd) })
  job.evidence = path.join(job.cwd, '.deploy-temp', 'result')
  fs.mkdirSync(job.evidence)
  job.buildKey = buildKey(job, job.sha, env)
  for (const file of ['BUILD_ID', 'routes-manifest.json', 'build-manifest.json', 'server/app-paths-manifest.json',
    'types/validator.ts', 'types/routes.d.ts']) write('.next/' + file, 'content')
  const marker = await record(job, process.execPath, ['-e', 'process.exitCode=0'], 'ignore', env, destination,
    path.join(job.cwd, 'no-ledger'))
  assert.equal(marker.code, 0)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(job.evidence, 'result.json'))).settings, { set })
  sameSettings({ ...job, mode: 'walk' })
  assert.throws(() => sameSettings({ cwd: job.cwd, mode: 'walk' }), e => /the walk names none/.test(e.hint))
})

test('a walk is asked before it queues: a refusal names the place and no value; an entry without its own check is never started for it (measured)', t => {
  const cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'walk-check-')))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  fs.mkdirSync(path.join(cwd, 'scripts'))
  const put = (name, text) => fs.writeFileSync(path.join(cwd, 'scripts', name), text)
  const job = extra => ({ cwd, evidence: cwd, lane: '9702', extra: 'scripts/' + extra })
  const ran = "import { writeFileSync } from 'node:fs'\nwriteFileSync('ran', '1')\n"
  put('plain.mjs', ran); put('walk-shared.mjs', 'export {}\n'); put('half.mjs', "// ACP_WALK_CHECK\nawait import('./walk-shared.mjs')\n" + ran)
  for (const entry of ['plain.mjs', 'half.mjs']) walkCheck(job(entry))
  assert.equal(fs.existsSync(path.join(cwd, 'ran')), false, 'it would have been a walk outside the queue')
  put('good.mjs', "if (process.env.ACP_WALK_CHECK !== '1') process.exit(3)\n")
  walkCheck(job('good.mjs'))
  put('bad.mjs', "function lanes() { throw new Error('secret-value') }\nif (process.env.ACP_WALK_CHECK) lanes()\n")
  assert.throws(() => walkCheck(job('bad.mjs')), e => /refuses lane 9702 in .*, lanes in bad\.mjs:1\. It never took/.test(e.hint) && !e.hint.includes('secret'))
  assert.match(fs.readFileSync(path.join(cwd, 'start-check.log'), 'utf8'), /secret-value[^]*exit 1/)
})

