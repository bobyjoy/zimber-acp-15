'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { run, launch } = require('./heavy-run.cjs')
const { withMemory, supervise, pauseAlert, jobType, needFor } = require('./heavy-memory.cjs')

const shell = process.platform === 'win32'
  ? join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : '/bin/bash'
const boundary = 4 * 1024 ** 3

test('only an explicitly selected signed-in walk shell selects the walk measurement', () => {
  const flag = '--signed-in-walk'
  const interactive = ['bash', '--noprofile', '--norc', '-i']
  assert.equal(launch([flag, shell, ...interactive]).signedInWalk, true)
  assert.equal(launch([shell, ...interactive]).signedInWalk, false)
  for (const command of [['npm', 'test'], ['node', 'next', 'build']]) {
    assert.equal(launch([shell, ...command, flag]).signedInWalk, false)
    assert.throws(() => launch([flag, shell, ...command]), /only with bash/)
  }
})

test('admission adds the job stop to its measured peak and passes that stop to the monitor', async t => {
  const root = mkdtempSync(join(tmpdir(), 'walk-admission-'))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const dev = join(root, '.planning', 'workstreams', 'dev')
  mkdirSync(dev, {recursive:true})
  const file = join(dev, 'HEAVY-PAUSES.json')
  const MiB = 1024 ** 2
  const walk = 'signed-in-walk'
  const peak = {bytes: 10504 * MiB, stopped: false}
  writeFileSync(file, JSON.stringify({peaks:{[walk]:peak, build:peak, suite:peak}, pauses:[]}))
  for (const [type, free, expected] of [
    [walk, 12.6 * 1024, 0], [walk, 12 * 1024, 75],
    [walk, 12552, 0], [walk, 12552 - 1/MiB, 75],
    ['build', 12552, 75], ['suite', 12552, 75],
    ['build', 14600, 0], ['suite', 14600, 0],
  ]) {
    let started = false
    const result = await withMemory(root, 'fixture', type, async (_, stopGiB) => {
      started = true
      assert.equal(stopGiB, type === walk ? 2 : 4)
      return 0
    }, () => free * MiB, () => 'fixture')
    assert.equal(result, expected)
    assert.equal(started, expected === 0)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).last.stopGiB, type === walk ? 2 : 4)
  }
})

test('walk has its own peak and stops one byte below 2 GiB', async () => {
  assert.equal(jobType(true, ['bash']), 'signed-in-walk')
  assert.equal(jobType(false, ['npm','run','test:motion']), 'test:motion')
  assert.equal(needFor({bytes:1000,stopped:true}),1100)
  let samples = 0
  const code = await run(shell, ['bash', '-c', 'sleep 7; exit 9'],
    () => ++samples < 6 ? boundary / 2 : boundary / 2 - 1, 50, undefined, 2)
  assert.equal(code, 125)
  assert.equal(samples, 6)
})

test('pause furthest first and resume on pass, failure and guard stop', async t => {
  const root = mkdtempSync(join(tmpdir(), 'managed-test-'))
  const dev = join(root,'.planning','workstreams','dev')
  mkdirSync(dev, {recursive:true})
  const file=join(dev,'HEAVY-PAUSES.json')
  const load=()=>JSON.parse(readFileSync(file,'utf8'))
  const running=new Set()
  let end=false
  const jobs=[1,5].map(n=>supervise(root,'worker'+n,n,()=>{
    running.add(n)
    return {get done(){return end},code:0,stop(){running.delete(n)}}
  }))
  t.after(async()=>{end=true; await Promise.all(jobs); rmSync(root,{recursive:true,force:true})})
  const free=()=>boundary+(2-running.size)*2000
  await withMemory(root,'first','test',async sample=>{sample(1000);return 0},free)
  for (const code of [0,1,125]) {
    const result=await withMemory(root,'test'+code,'test',async sample=>{
      assert.deepEqual([...running],[1])
      sample(1000)
      return code
    },free)
    assert.equal(result,code)
    assert.equal(running.size,2)
    assert.ok(load().pauses.at(-1).resumedAt)
    assert.equal(pauseAlert(root),'')
  }
  const data=load()
  delete data.pauses[0].resumedAt
  writeFileSync(file,JSON.stringify(data))
  assert.match(pauseAlert(root),/RESUME REQUIRED worker5/)
})

test('exactly 4 GiB preserves arguments, starts the command and passes its exit code', async () => {
  let samples = 0
  const code = await run(shell, ['bash', '-c', '[[ "$1" == "a b" ]] || exit 3; sleep 0.3; exit 19', '_', 'a b'],
    () => { samples++; return boundary }, 20)
  assert.ok(samples > 0)
  assert.equal(code, 19)
})

test('stop an owned running test below 4 GiB, without touching unrelated processes', async () => {
  let samples = 0
  const code = await run(shell, ['bash', '-c', 'sleep 7; exit 9'],
    () => ++samples < 6 ? boundary : boundary - 1, 50)
  assert.equal(code, 125)
  assert.equal(samples, 6)
})

test('Windows cutoff stops live Node and keeps its arguments literal',
  { skip: process.platform !== 'win32' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'heavy job '))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const ready = join(dir, 'ready')
    const args = ['', 'a b', 'a "quoted" word', 'a\\\\"b', 'tail\\', '$x && $(echo hi)', 'тест']
    const code = await run(join(process.env.ProgramFiles, 'Git', 'usr', 'bin', 'bash.exe'), [
      'node', '-e', `
        const fs = require('node:fs')
        const [, ready, ...args] = process.argv
        fs.writeFileSync(ready + '.tmp', JSON.stringify({ pid: process.pid, args, cwd: process.cwd() }))
        fs.renameSync(ready + '.tmp', ready)
        setTimeout(() => {}, 8000)
      `, ready, ...args
    ], () => existsSync(ready) ? boundary - 1 : boundary, 25)
    assert.equal(code, 125)
    const record = JSON.parse(readFileSync(ready))
    assert.deepEqual(record.args, args)
    assert.equal(record.cwd, process.cwd())
    assert.throws(() => process.kill(record.pid, 0), { code: 'ESRCH' })
  })

test('Windows cutoff reaches an orphan below nested Bash and offline npx, leaving a peer alive',
  { skip: process.platform !== 'win32' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'heavy job '))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'work.cjs')
    const ready = join(dir, 'ready')
    writeFileSync(file, `
      const { spawn, execFileSync } = require('node:child_process')
      if (process.argv[2] === 'bridge') {
        const worker = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'],
          { detached: true, stdio: 'ignore' })
        worker.unref()
        console.log(worker.pid)
      } else {
        const pid = execFileSync(process.execPath, [__filename, 'bridge'])
        process.kill(Number(pid), 0)
        const ready = require('node:path').join(__dirname, 'ready')
        require('node:fs').writeFileSync(ready + '.tmp', pid)
        require('node:fs').renameSync(ready + '.tmp', ready)
        setTimeout(() => {}, 8000)
      }
    `)
    const peer = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: 'ignore' })
    t.after(() => peer.kill())
    const code = await run(shell, ['bash', '-c', 'npx --offline --call "node \\"$1\\""', '_', file],
      () => existsSync(ready) ? boundary - 1 : boundary, 25)
    assert.equal(code, 125)
    assert.equal(process.kill(peer.pid, 0), true)
    const pid = Number(readFileSync(ready))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  })
