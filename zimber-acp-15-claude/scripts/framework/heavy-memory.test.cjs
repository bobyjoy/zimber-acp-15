'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { withMemory, supervise, diskPlan, jobType, peakFor, needFor, partOf, peakKey, noteUse } = require('./heavy-memory.cjs')

const MiB = 1024 ** 2, GiB = 1024 ** 3, floor = 50 * GiB
const ram = () => 10 * GiB
test('direct Vitest sweep profiles keep generic suites separate and retain measured needs', async t => {
  for (const [name,bytes] of [['bug-fixes',1653366784],['user-media',1357430784]]) {
    const type = 'vitest:'+name
    const args = ['node','node_modules/vitest/vitest.mjs','run','--config','vitest.'+name+'.config.ts',
      '--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000','--reporter=default','--reporter=json']
    const output = '.deploy-temp/701-batch-0123456789-mxr41dzp/'+name+'.json'
    const cmd = [...args,'--outputFile.json='+output]
    assert.equal(jobType(false,cmd),type)
    assert.equal(jobType(false,[...args,'--outputFile.json=C:/lanes/acp-lane-801/'+output]),type)
    assert.equal(jobType(true,cmd),'signed-in-walk')
    for (const other of [['bash','-c',cmd.join(' ')],[...cmd,'src/a.test.ts'],
      cmd.map(arg=>arg.replace('Workers=1','Workers=2')),cmd.map(arg=>arg.replace('vitest.mjs','fake.mjs'))])
      assert.equal(jobType(false,other),'suite')
    // Was 'suite': a one-worker run of a config with no script is that config's own bare key, wherever its report goes.
    assert.equal(jobType(false,args),type)
    assert.equal(jobType(false,cmd.map(arg=>arg.replace('/'+name+'.json','/else.json'))),type)
    assert.equal(jobType(false,cmd.map(arg=>arg.replace('vitest.'+name,'vitest.other'))),'vitest:other')
    const {root,read} = ledger(t)
    const data=read()
    data.peaks.suite={bytes:7434862592,label:'example-suite-0123456789-r1'}
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),JSON.stringify(data))
    assert.equal(needFor(peakFor(data,type)),bytes)
    assert.equal(needFor(peakFor(data,'suite')),7434862592)
    const attempt=(free,fn=assert.fail)=>withMemory(root,name,type,fn,()=>free,()=>'',undefined,{available:()=>floor+GiB})
    assert.equal(await attempt(bytes+4*GiB-1),75)
    assert.equal(read().last.refusal.shortfall,1)
    assert.equal(await attempt(bytes+4*GiB,(sample,stop)=>{
      assert.equal(stop,4)
      // acp.30 P1: a measured no-script config shares like a test:NAME suite.
      assert.equal(read().active.shared,true)
      sample(bytes+100)
      return 125
    }),125)
    assert.deepEqual(read().peaks.suite,data.peaks.suite)
    assert.equal(needFor(peakFor(read(),type)),Math.ceil((bytes+100)*1.1))
  }
})
test('only decisions at admission report a measured shortfall, never WAIT or a child exit',async t=>{
  const {root}=ledger(t), decisions=[]
  const gate={ready:()=>false,enter(){},decision:info=>decisions.push(info)}
  const attempt=(bytes,fn=assert.fail)=>withMemory(root,'A','test:a',fn,()=>bytes,
    ()=>'',gate,{available:()=>floor+GiB})
  assert.equal(await attempt(4*GiB),76)
  assert.deepEqual(decisions,[])
  gate.ready=()=>true
  assert.equal(await attempt(4*GiB+99),75)
  assert.equal(decisions[0].resource,'ram')
  assert.equal(decisions[0].shortfall,1)
  assert.match(decisions[0].reason,/GiB more/)
  assert.ok(Date.parse(decisions[0].refusedAt)>0)
  for(const code of [75,143,125]) {
    assert.equal(await attempt(4*GiB+100,()=>{
      assert.ok(Date.parse(decisions.at(-1).admittedAt)>0)
      assert.equal(decisions.at(-1).refusedAt,undefined)
      return code
    }),code)
  }
})
test('a reused PID (a process started after the job was recorded) reserves no memory', async t => {
  const { spawn } = require('node:child_process')
  const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], {stdio:'ignore', windowsHide:true})
  t.after(() => other.kill())
  await new Promise((resolve, reject) => { other.once('spawn', resolve); other.once('error', reject) })
  const {root,read} = ledger(t)
  const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const record = (pid, startedAt) => fs.writeFileSync(file, JSON.stringify({...read(), peers:[],
    active:{id:'ghost', pid, label:'ghost', type:'test:b', startedAt, need:8*GiB, shared:true, stopGiB:4}}))
  // test:a needs 100 bytes + 4 GiB: it fits alone, never beside the ghost's 8 GiB.
  const attempt = () => withMemory(root,'A','test:a',async () => 0,() => 4*GiB+100,() => '',undefined,
    {available:()=>floor+GiB})
  const anHourAgo = new Date(Date.now() - 3600000).toISOString()
  for (const pid of [other.pid, process.pid]) {
    record(pid, anHourAgo)
    assert.equal(await attempt(), 0, 'pid '+pid+' started after the job it is recorded for')
    assert.equal(read().last.reserved, 0)
  }
  // The same PID recorded after its own start is the job: it keeps its memory.
  record(other.pid, new Date().toISOString())
  assert.equal(await attempt(), 76)
  // A legacy row without a start keeps the PID-only check.
  record(other.pid, undefined)
  assert.equal(await attempt(), 76)
  other.kill()
  await new Promise(resolve => other.once('exit', resolve))
  record(other.pid, new Date().toISOString())
  assert.equal(await attempt(), 0)
})
test('a start up to 2 s after the recorded stamp is still the job; a helper row whose PID a later process took is never paused', async t => {
  const { spawn } = require('node:child_process')
  const { randomUUID } = require('node:crypto')
  const {root,read} = ledger(t)
  const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const ownStart = Date.now() - process.uptime() * 1000
  const record = at => fs.writeFileSync(file, JSON.stringify({...read(), peers:[], active:{id:'self', pid:process.pid, label:'self',
    type:'test:b', startedAt:new Date(at).toISOString(), need:8*GiB, shared:true, stopGiB:4}}))
  const attempt = (execute=async () => 0) => withMemory(root,'A','test:a',execute,() => 4*GiB+100,() => '',undefined,
    {available:()=>floor+GiB})
  // This process started 1 s after the recorded stamp: the same job, its 8 GiB still reserved. 3 s after: another program.
  record(ownStart - 1000)
  assert.equal(await attempt(), 76)
  record(ownStart - 3000)
  assert.equal(await attempt(), 0)
  // A helper row from an hour ago whose PID now belongs to a new process: test:a lacks one byte, and no pause is tried
  // (a live helper would be paused and, never acknowledging, fail the job after 15 s).
  const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], {stdio:'ignore', windowsHide:true})
  t.after(() => other.kill())
  await new Promise((resolve, reject) => { other.once('spawn', resolve); other.once('error', reject) })
  const id = randomUUID()
  fs.writeFileSync(join(root,'.deploy-temp/managed-work',id+'.json'), JSON.stringify({id, label:'ghost-helper', distance:1,
    pid:other.pid, startedAt:new Date(Date.now()-3600000).toISOString(), pausedBy:null}))
  record(ownStart - 3000)
  assert.equal(await withMemory(root,'A','test:a',assert.fail,() => 4*GiB+99,() => '',undefined,{available:()=>floor+GiB}), 75)
  assert.deepEqual(read().pauses, [])
})
test('the start-time probe (PowerShell) runs before the admission lock, never under it', {skip:process.platform !== 'win32'}, async t => {
  const { spawn, spawnSync } = require('node:child_process')
  const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], {stdio:'ignore', windowsHide:true})
  t.after(() => other.kill())
  await new Promise((resolve, reject) => { other.once('spawn', resolve); other.once('error', reject) })
  const {root,read} = ledger(t)
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify({...read(), peers:[],
    active:{id:'peer', pid:other.pid, label:'peer', type:'test:b', startedAt:new Date().toISOString(), need:8*GiB, shared:true, stopGiB:4}}))
  // A fresh process, as gate-slot.sh starts for each attempt: count PowerShell runs inside and outside the lock.
  const script = [
    "const sqlite = require('node:sqlite'), cp = require('node:child_process')",
    "let inLock = false, under = 0, outside = 0",
    "const Base = sqlite.DatabaseSync",
    "sqlite.DatabaseSync = class extends Base {",
    "  exec(sql) { const r = super.exec(sql); if (sql === 'BEGIN IMMEDIATE') inLock = true; return r }",
    "  close() { inLock = false; return super.close() } }",
    "const run = cp.execFileSync",
    "cp.execFileSync = (file, ...rest) => { if (/powershell/i.test(file)) inLock ? under++ : outside++; return run(file, ...rest) }",
    "require(process.argv[1]).withMemory(process.argv[2],'A','test:a',async () => 0,() => 4*1024**3+100,() => '',undefined,",
    "  {available:() => 100*1024**3}).then(code => process.stdout.write(JSON.stringify({code, under, outside})))",
  ].join('\n')
  const r = spawnSync(process.execPath, ['-e', script, require.resolve('./heavy-memory.cjs'), root], {encoding:'utf8', windowsHide:true})
  // The live peer's 8 GiB keeps test:a waiting; its start time was read once, before the lock.
  assert.deepEqual(JSON.parse(r.stdout), {code:76, under:0, outside:1})
})
test('a single config run directly shares the npm script key only when the script is exactly that run', () => {
  const scripts = {'test:kb':'vitest run --config vitest.kb.config.ts', 'test:scenarios:b':'vitest run --config vitest.scenarios-b.config.ts',
    'test:silent':'vitest run --config vitest.silent.config.ts --silent', 'test:two':'vitest run --config vitest.two.config.ts',
    'test:twin':'vitest run --config vitest.two.config.ts'}
  const report = ['--reporter=json','--outputFile=.deploy-temp/x-kb.json','--no-cache','--allowOnly=false','--maxWorkers=1',
    '--testTimeout=240000','--reporter=default','--outputFile.json=.deploy-temp/701-batch-0123456789-mxr41dzp/kb.json']
  for (const launcher of [['npx','vitest'],['npx.cmd','vitest'],['npx','--no-install','vitest'],['node','node_modules/vitest/vitest.mjs']]) {
    assert.equal(jobType(false,[...launcher,'run','--config','vitest.kb.config.ts'],scripts),'test:kb')
    assert.equal(jobType(false,[...launcher,'run','--config','vitest.kb.config.ts',...report],scripts),'test:kb')
    assert.equal(jobType(false,[...launcher,'run','--config','vitest.scenarios-b.config.ts'],scripts),'test:scenarios:b')
    // A worker count keeps the script's type; its peak key gets the count (heavy-run stageHeap, peakKey).
    assert.equal(jobType(false,[...launcher,'run','--config','vitest.kb.config.ts','--maxWorkers=4',...report.slice(0,2)],scripts),
      'test:kb')
    for (const other of [['run','--config','vitest.kb.config.ts','src/a.test.ts'],['run','--config','vitest.kb.config.ts','--watch'],
      ['run','--config','vitest.kb.config.ts','--maxWorkers=50%'],['run','--config','vitest.kb.config.ts','--minWorkers=2'],
      ['run','--config','vitest.kb.config.ts','--maxWorkers=2','--maxWorkers=1'],['run','--config','vitest.kb.config.ts','--pool=forks'],
      ['run','--config','vitest.kb.config.ts','--no-file-parallelism'],['run','--config','vitest.kb.config.ts','--maxWorkers=0'],
      ['run','--config','vitest.kb.config.ts','-t','x'],
      ['watch','--config','vitest.kb.config.ts'],['run','--config','./vitest.kb.config.ts'],['run','vitest.kb.config.ts'],
      ['run','--config','vitest.silent.config.ts','--maxWorkers=2']])
      assert.equal(jobType(false,[...launcher,...other],scripts),'suite',other.join(' '))
    // acp.30 P1: a whole config with no single exact npm script keys as vitest:NAME (report flags allowed, no worker count).
    for (const [other, type] of [[['run','--config','vitest.silent.config.ts'],'vitest:silent'],
      [['run','--config','vitest.silent.config.ts','--maxWorkers=1'],'vitest:silent'], // Was 'suite'
      [['run','--config','vitest.two.config.ts'],'vitest:two'],[['run','--config','vitest.none.config.ts',...report.slice(0,2)],'vitest:none'],
      [['run','--config','vitest.scenarios-x.config.ts'],'vitest:scenarios-x']])
      assert.equal(jobType(false,[...launcher,...other],scripts),type,other.join(' '))
  }
  assert.equal(jobType(false,['npm','run','test:kb','--','--reporter=json'],scripts),'test:kb')
  assert.equal(jobType(false,['npm.cmd','run','test:kb','--','--maxWorkers=1','--no-cache'],scripts),'test:kb')
  // After -- only report flags and one worker count keep the script's key.
  for (const other of [['npm','run','test:kb','--','src/a.test.ts'],['npm','run','test:kb','src/a.test.ts'],
    ['npm','run','test:kb','--','--watch'],['npm','run','test:kb','--','--maxWorkers=1','--maxWorkers=2'],
    ['npm','run','test:kb','--reporter=json'],['npm','run','test:kb','--','-t','x']])
    assert.equal(jobType(false,other,scripts),'suite',other.join(' '))
  for (const other of [['npx','tsx','run','--config','vitest.kb.config.ts'],['node','vitest.mjs','run','--config','vitest.kb.config.ts'],
    ['bash','-c','npx vitest run --config vitest.kb.config.ts']])
    assert.equal(jobType(false,other,scripts),'suite',other.join(' '))
  assert.equal(jobType(false,['npx','vitest','run','--config','vitest.kb.config.ts'],{}),'vitest:kb')
})

test('a worker count is its own peak key: it plans from the default run until measured and never moves it', async t => {
  const { peakKey, workerCount } = require('./heavy-memory.cjs')
  const { stageHeap } = require('./heavy-run.cjs')
  const scripts = {'test:kb':'vitest run --config vitest.kb.config.ts'}
  const direct = ['npx','vitest','run','--config','vitest.kb.config.ts','--maxWorkers=4','--reporter=json']
  assert.deepEqual(stageHeap(jobType(false,direct,scripts),direct),{workers:4})
  assert.equal(peakKey('test:kb',{workers:4}),'test:kb@workers4')
  assert.deepEqual(stageHeap('test:kb',['npm','run','test:kb']),{})
  assert.deepEqual(stageHeap('npm-test:worker-service',['npm','--prefix','worker-service','test','--','--maxWorkers=2']),{workers:2})
  // The exact bug-fixes sweep keeps its key (always one worker); builds and walks never take a worker part.
  assert.deepEqual(stageHeap('vitest:bug-fixes',['node','node_modules/vitest/vitest.mjs','--maxWorkers=1']),{})
  // Every build command has its own size too (the one key build held a knowledge row's).
  assert.deepEqual(Object.keys(stageHeap('build',['npx','next','build','--maxWorkers=1'])),['command'])
  assert.equal(workerCount(['npm','run','test:kb']),undefined)
  const {root,read} = ledger(t)
  const data = read()
  data.peaks['test:kb'] = {bytes:2*GiB, stopped:false, label:'kb-default'}
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  const attempt = (heap, free, execute) => withMemory(root,'kb','test:kb',execute,()=>free,()=>'',undefined,
    {available:()=>floor+GiB},heap)
  // The first one-worker run plans from the default run's 2 GiB, then records its own 1 GiB under its own key.
  assert.equal(await attempt({workers:1}, 6*GiB-1, assert.fail), 75)
  assert.equal(read().last.need, 2*GiB)
  assert.equal(await attempt({workers:1}, 6*GiB, async observe => {
    assert.equal(read().active.peakKey,'test:kb@workers1')
    observe(GiB)
    return 0
  }), 0)
  assert.equal(read().peaks['test:kb@workers1'].bytes, GiB)
  assert.equal(read().last.workers, 1)
  assert.deepEqual(read().peaks['test:kb'], data.peaks['test:kb'])
  // Each plans from its own measurement after that.
  assert.equal(await attempt({workers:1}, 5*GiB, async () => 0), 0)
  assert.equal(read().last.need, GiB)
  assert.equal(await attempt({}, 6*GiB-1, assert.fail), 75)
  assert.equal(read().last.need, 2*GiB)
})

test('a package suite keeps its own exclusive key and cannot move another suite’s need', async t => {
  for (const args of [['npm','--prefix','worker-service','test'],['npm.cmd','--prefix','./worker-service/','test'],
    ['npm','--prefix','worker-service','test','--'],['npm','--prefix','worker-service','test','--','--reporter=json']])
    assert.equal(jobType(false,args),'npm-test:worker-service')
  assert.equal(jobType(false,['npm','--prefix','tools/app','test']),'npm-test:tools/app')
  // A file or any other flag after -- runs part of the suite, or differently: generic.
  for (const args of [['npm','--prefix','../other','test'],['npm','--prefix','worker-service','run','build'],
    ['npm','--prefix','worker-service','test','x'],['npm','--prefix','worker-service','test','--','test/a.test.mjs'],
    ['npm','--prefix','worker-service','test','--','--runInBand']])
    assert.equal(jobType(false,args).startsWith('npm-test:'),false,args.join(' '))
  const {root,read} = ledger(t)
  const scripts = {'test:kb':'vitest run --config vitest.kb.config.ts'}
  const kb = jobType(false,['npx','vitest','run','--config','vitest.kb.config.ts'],scripts)
  const data = read()
  data.peaks.suite = {bytes:2*GiB}
  const small = Math.round(1.44*GiB)
  data.peaks[kb] = {bytes:small}
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  const type = jobType(false,['npm','--prefix','worker-service','test'])
  const code = await withMemory(root,'705-worker-service',type,async (observe, stop) => {
    assert.equal(stop,4)
    assert.equal(read().active.shared,false)
    observe(7434862592)
    return 0
  },ram,()=>'',undefined,{available:()=>floor+GiB})
  assert.equal(code,0)
  assert.equal(read().peaks[type].bytes,7434862592)
  assert.equal(needFor(peakFor(read(),'suite')),2*GiB)
  assert.equal(needFor(peakFor(read(),kb)),small)
  // A suite beside it plans from its own 1.44 GiB, never from the package's 7.4 GB.
  assert.equal(await withMemory(root,'kb',kb,async () => 0,()=>small+4*GiB,()=>'',undefined,{available:()=>floor+GiB}),0)
  assert.equal(read().last.need,small)
})
// --wait-until (change A). test:a needs 100 bytes plus the 4 GiB reserve.
function waitFixture(t) {
  const {root,read} = ledger(t)
  const decisions = []
  const gate = {name:'1797354600000000000-4242', ready:()=>true, enter(){}, decision:d=>decisions.push(d)}
  const marker = join(root,'.deploy-temp/managed-work/waiting',gate.name+'.json')
  const attempt = (free, wait, execute=assert.fail, available=()=>floor+GiB) =>
    withMemory(root,'W','test:a',execute,()=>free,()=>'',gate,{available},undefined,wait)
  return {root,read,decisions,gate,marker,attempt}
}
test('--wait-until: an ISO time with a zone, at most 12 hours ahead', () => {
  const { waitUntil, WAIT_UNTIL_MAX_MS } = require('./heavy-memory.cjs')
  assert.equal(WAIT_UNTIL_MAX_MS, 12 * 3600000)
  const now = Date.parse('2026-12-18T09:00:00Z')
  assert.equal(waitUntil('2026-12-18T21:00:00Z', now), Date.parse('2026-12-18T21:00:00Z'))
  assert.equal(waitUntil('2026-12-18T23:59:59+03:00', now), Date.parse('2026-12-18T20:59:59Z'))
  assert.equal(waitUntil('2026-12-18T08:00Z', now), Date.parse('2026-12-18T08:00:00Z')) // past: refused at the first check
  for (const late of ['2026-12-18T21:00:01Z', '2026-12-19T09:00:00Z', '2027-12-18T09:00:00Z'])
    assert.throws(() => waitUntil(late, now), /^Error: --wait-until \S+ is more than 12 hours ahead; the latest is 2026-12-18T21:00:00\.000Z$/)
  for (const bad of ['soon', '2026-12-18T21:00:00', '2026-12-18 21:00Z', ''])
    assert.throws(() => waitUntil(bad, now), /needs an ISO time with a zone/)
})
test('--wait-until: a RAM shortfall waits on its queued ticket and runs once memory frees', async t => {
  const {read,decisions,marker,attempt} = waitFixture(t)
  const until = Date.now() + 60000
  assert.equal(await attempt(4*GiB+99,{until}),76)
  assert.equal(await attempt(4*GiB+99,{until}),76)
  assert.deepEqual(decisions,[])
  assert.equal(read().last,undefined)
  const row = JSON.parse(fs.readFileSync(marker,'utf8'))
  assert.deepEqual([row.need,row.until,row.label,row.type,row.reserveGiB],[100,until,'W','test:a',4])
  assert.equal(await attempt(4*GiB+100,{until},async (_,stop) => { assert.equal(stop,4); return 0 }),0)
  assert.ok(Date.parse(decisions[0].admittedAt) > 0)
  assert.equal(fs.existsSync(marker),false)
  assert.equal(read().last.code,0)
})
test('--wait-until: the deadline ends the wait with 75 and the reason, a refusal heavy-ticket counts as no start', async t => {
  const {read,decisions,marker,attempt} = waitFixture(t)
  const {nonstart} = require('./heavy-ticket.cjs')
  const until = Date.now() + 400
  const queuedAt = new Date().toISOString()
  assert.equal(await attempt(4*GiB+99,{until}),76)
  assert.ok(fs.existsSync(marker))
  await new Promise(resolve => setTimeout(resolve, until - Date.now() + 20))
  assert.equal(await attempt(4*GiB+99,{until}),75)
  const [refusal] = decisions
  assert.equal(refusal.resource,'ram')
  assert.equal(refusal.shortfall,1)
  assert.match(refusal.reason,/^W needs 0\.01 GiB more; --wait-until \S+ passed$/)
  assert.equal(read().last.refusal.reason,refusal.reason)
  assert.equal(fs.existsSync(marker),false)
  assert.equal(nonstart({...refusal,queuedAt,endedAt:new Date().toISOString(),code:75,outcome:'refused'}),true)
  // A time already past refuses at once.
  assert.equal(await attempt(4*GiB+99,{until:Date.now()-1}),75)
})
test('--wait-until: a disk shortfall stays terminal at once, RAM short or not', async t => {
  const {decisions,marker,attempt} = waitFixture(t)
  const until = Date.now() + 60000
  for (const free of [4*GiB+100, 4*GiB+99]) {
    assert.equal(await attempt(free,{until},assert.fail,()=>floor-1),75)
    assert.equal(decisions.at(-1).resource,'disk')
  }
  assert.equal(fs.existsSync(marker),false)
})
test('no --wait-until: a RAM shortfall without peers still refuses at once, and a job not at the head still waits', async t => {
  const {read,decisions,marker,attempt,gate} = waitFixture(t)
  assert.equal(await attempt(4*GiB+99,{}),75)
  assert.equal(await attempt(4*GiB+99,undefined),75)
  assert.equal(decisions.length,2)
  assert.equal(read().last.refusal.reason,'W needs 0.01 GiB more')
  assert.equal(fs.existsSync(marker),false)
  gate.ready = () => false
  assert.equal(await attempt(4*GiB+100,{}),76)
  // With the flag, a ticket that is not the head waits too, then meets its own deadline.
  assert.equal(await attempt(4*GiB+100,{until:Date.now()+60000}),76)
  assert.equal(await attempt(4*GiB+100,{until:Date.now()-1}),75)
  assert.match(decisions.at(-1).reason,/^W is not at the head of the queue; --wait-until \S+ passed$/)
  assert.equal(decisions.at(-1).shortfall,1)
  // Refused for its queue position, not for memory.
  assert.equal(decisions.at(-1).resource,'queue')
})
test('--wait-until: a waiter pauses helpers again only when the last gain would now be enough', async t => {
  const {root,read} = ledger(t)
  let active = false, done = false
  const helper = supervise(root,'light',1,()=>{
    active = true
    return {get done(){return done},code:0,stop(){active=false}}
  })
  try {
    let base = 4*GiB
    const free = () => base + (active ? 0 : 50)
    const gate = {name:'1797354600000000000-4343', ready:()=>true, enter(){}}
    const attempt = (execute=assert.fail) => withMemory(root,'W','test:a',execute,free,()=>'',gate,
      {available:()=>floor+GiB},undefined,{until:Date.now()+60000})
    while (!active) await new Promise(resolve => setTimeout(resolve, 50))
    // The pause frees 50 bytes, 50 short of 100: WAIT, the helper resumes, the gain is kept.
    assert.equal(await attempt(),76)
    assert.equal(read().pauses.length,1)
    assert.ok(read().pauses[0].resumedAt)
    assert.equal(read().last,undefined)
    const marker = JSON.parse(fs.readFileSync(join(root,'.deploy-temp/managed-work/waiting',gate.name+'.json'),'utf8'))
    assert.equal(marker.helperGain,50)
    // Same memory: no second pause.
    assert.equal(await attempt(),76)
    assert.equal(read().pauses.length,1)
    // 50 more bytes free: the kept gain is now enough, so it pauses and runs.
    base += 50
    assert.equal(await attempt(async () => { assert.equal(active,false); return 0 }),0)
    assert.equal(read().pauses.length,2)
    assert.ok(read().pauses.every(p => p.resumedAt))
  } finally { done = true; await helper }
})
// A helper under supervise() whose running state the test reads (active) and ends (done).
function lightHelper(root) {
  const h = { active: false, done: false }
  h.finished = supervise(root,'light',1,()=>{
    h.active = true
    return {get done(){return h.done},code:0,stop(){h.active=false}}
  })
  h.started = (async () => { while (!h.active) await new Promise(resolve => setTimeout(resolve, 50)) })()
  return h
}
const waitingDir = root => join(root,'.deploy-temp/managed-work/waiting')
function putWaiter(root, ticket, row = {}) {
  fs.mkdirSync(waitingDir(root),{recursive:true})
  fs.writeFileSync(join(waitingDir(root),ticket+'.json'),JSON.stringify({ticket,label:'big',type:'test:b',need:8*GiB,
    until:Date.now()+60000,at:Date.now(),...row}))
}
test('--wait-until: a pause right after a resume never lowers the kept gain, and a kept gain expires after 10 minutes', async t => {
  const {root,read} = ledger(t)
  const h = lightHelper(root)
  try {
    await h.started
    let base = 4*GiB, regrown = true
    // The helper holds 50 bytes while it runs, once it has taken its memory back after a resume.
    const free = () => base + (h.active && regrown ? 0 : 50)
    const gate = {name:'1797354600000000000-4444', ready:()=>true, enter(){}}
    const marker = () => JSON.parse(fs.readFileSync(join(waitingDir(root),gate.name+'.json'),'utf8'))
    const attempt = (execute=assert.fail) => withMemory(root,'W','test:a',execute,free,()=>'',gate,
      {available:()=>floor+GiB},undefined,{until:Date.now()+60000})
    // 1: the pause frees 50 of the 100 it lacks: WAIT; the helper resumes; the gain and the resume are recorded.
    assert.equal(await attempt(),76)
    assert.equal(marker().helperGain,50)
    assert.ok(Date.now() - marker().resumedAt < 10000)
    // 2: just resumed, the helper has not taken its 50 back. The pause frees nothing; the kept 50 stays.
    regrown = false
    assert.equal(await attempt(),76)
    assert.equal(read().pauses.length,2)
    assert.equal(marker().helperGain,50)
    // 3: it has its memory again; 50 short with a 50 gain: no pause. 4: 50 more free: the kept gain is enough.
    regrown = true
    assert.equal(await attempt(),76)
    assert.equal(read().pauses.length,2)
    base += 50
    assert.equal(await attempt(async () => { assert.equal(h.active,false); return 0 }),0)
    assert.equal(read().pauses.length,3)
    // A gain of 0 measured now holds the pauses back; the same gain measured 11 minutes ago is measured afresh.
    base = 4*GiB + 50
    putWaiter(root, gate.name, {label:'W',type:'test:a',need:100,helperGain:0,gainAt:Date.now()})
    assert.equal(await attempt(),76)
    assert.equal(read().pauses.length,3)
    putWaiter(root, gate.name, {label:'W',type:'test:a',need:100,helperGain:0,gainAt:Date.now()-11*60000})
    assert.equal(await attempt(async () => 0),0)
    assert.equal(read().pauses.length,4)
  } finally { h.done = true; await h.finished }
})
test('--wait-until: for 5 minutes after a waiter’s helpers resumed, a passer fits beside the memory they take back', async t => {
  const {root,read} = ledger(t)
  const ahead = '1797354600000000000-4545'
  const gate = {name:'1797354600000000001-4646', ready:()=>false, pass:()=>[ahead], nearest:()=>undefined, enter(){}}
  const attempt = (free, execute=assert.fail) => withMemory(root,'P','test:a',execute,()=>free,()=>'',gate,
    {available:()=>floor+GiB})
  // test:a needs 100 bytes + 4 GiB. The waiter's pauses gave 1 GiB and its helpers resumed just now.
  putWaiter(root, ahead, {helperGain:GiB, gainAt:Date.now(), resumedAt:Date.now()})
  assert.equal(await attempt(4*GiB+100+GiB-1),76)
  assert.equal(read().last,undefined)
  assert.equal(await attempt(4*GiB+100+GiB, async () => 0),0)
  assert.equal(read().last.helperTakeBack,GiB)
  // Six minutes after the resume the helpers hold their memory again: the passer needs only its own.
  putWaiter(root, ahead, {helperGain:GiB, gainAt:Date.now(), resumedAt:Date.now()-6*60000})
  assert.equal(await attempt(4*GiB+100, async () => 0),0)
  assert.equal(read().last.helperTakeBack,undefined)
})
test('acp.29: on an idle gate a smaller job that fits passes a nearest-lane waiter that cannot fit, never one that would fit or while a job runs', async t => {
  const {root,read} = ledger(t)
  const ahead = '1797354600000000000-5252'
  const gate = {name:'1797354600000000001-5353', ready:()=>false, pass:()=>[ahead], nearest:()=>ahead, enter(){}}
  const attempt = (free, execute=assert.fail, label='P') => withMemory(root,label,'test:a',execute,()=>free,()=>'',gate,
    {available:()=>floor+GiB})
  // The nearest lane's waiter needs 8 GiB plus the 4 GiB it keeps alone (12 GiB); test:a needs 100 bytes + 4 GiB.
  putWaiter(root, ahead, {reserveGiB:4})
  // Nothing measured runs and the head lacks memory: the next ticket that fits runs; the head keeps its marker.
  assert.equal(await attempt(12*GiB-1, async () => {
    // While that job runs, another smaller job never passes the nearest lane, however short it is.
    assert.equal(await attempt(12*GiB-1, assert.fail, 'Q'),76)
    return 0
  }),0)
  assert.equal(read().last.passedNearest,'big')
  assert.ok(fs.existsSync(join(waitingDir(root),ahead+'.json')))
  // A head that would fit is never passed: alone, by the helper gain it keeps (it pauses them next), or with live
  // helpers and no kept gain yet.
  assert.equal(await attempt(12*GiB),76)
  putWaiter(root, ahead, {reserveGiB:4, helperGain:GiB, gainAt:Date.now()})
  assert.equal(await attempt(11*GiB),76)
  assert.equal(await attempt(11*GiB-1, async () => 0),0)
  putWaiter(root, ahead, {reserveGiB:4})
  const h = lightHelper(root)
  try {
    await h.started
    assert.equal(await attempt(12*GiB-1),76)
  } finally { h.done = true; await h.finished }
  // A marker without reserveGiB (an older writer) counts the smallest reserve, 2 GiB: a doubt is no pass.
  putWaiter(root, ahead)
  assert.equal(await attempt(10*GiB),76)
  assert.equal(await attempt(10*GiB-1, async () => 0),0)
})

test('a passer never pauses helpers and keeps the 4 GiB reserve; a late waiter pauses whatever its kept gain says', async t => {
  const {root,read} = ledger(t)
  const h = lightHelper(root)
  try {
    await h.started
    const ahead = '1797354600000000000-4747'
    putWaiter(root, ahead, {need:9*GiB})
    const gate = {name:'1797354600000000001-4848', ready:()=>false, pass:()=>[ahead], nearest:()=>undefined, enter(){}}
    const available = {available:()=>floor+GiB}
    // Pausing the helper would free the 50 bytes the passer lacks. A passer never pauses: WAIT.
    const free = () => 4*GiB + 50 + (h.active ? 0 : 50)
    assert.equal(await withMemory(root,'P','test:a',assert.fail,free,()=>'',gate,available),76)
    assert.equal(h.active,true)
    assert.deepEqual(read().pauses,[])
    // Full Scenarios (7,588,843,520 bytes) with 3 GiB beside it: the head runs at a 2 GiB reserve, a passer waits.
    const solo = {...gate, capacity:'scenarios'}, need = 7588843520
    assert.equal(await withMemory(root,'P','test:scenarios',assert.fail,()=>need+3*GiB,()=>'',solo,available),76)
    assert.equal(read().last,undefined)
    solo.ready = () => true
    assert.equal(await withMemory(root,'P','test:scenarios',async (_,stop)=>{ assert.equal(stop,2); return 0 },
      ()=>need+3*GiB,()=>'',solo,available),0)
    // A kept gain of 0 holds a waiter's pauses back, but not at its deadline: its last check pauses and runs.
    const own = {name:'1797354600000000002-4949', ready:()=>true, enter(){}}
    putWaiter(root, own.name, {label:'W',type:'test:a',need:100,helperGain:0,gainAt:Date.now()})
    const lean = () => 4*GiB + (h.active ? 0 : 100), paused = read().pauses.length
    assert.equal(await withMemory(root,'W','test:a',async () => { assert.equal(h.active,false); return 0 },lean,()=>'',own,
      available,undefined,{until:Date.now()-1}),0)
    assert.equal(read().pauses.length,paused+1)
  } finally { h.done = true; await h.finished }
})
test('a pass check or nearest-lane check that throws is no pass: the job keeps waiting and the error is logged once', async t => {
  const {root,read} = ledger(t)
  const ahead = '1797354600000000000-5050'
  putWaiter(root, ahead)
  const lines = []
  t.mock.method(console,'error',(...args) => lines.push(args.join(' ')))
  const gate = {name:'1797354600000000001-5151', ready:()=>false, pass:()=>[ahead], nearest:()=>{ throw Error('git timed out') },
    enter(){}}
  const attempt = (wait, execute=assert.fail) => withMemory(root,'P','test:a',execute,()=>8*GiB,()=>'',gate,
    {available:()=>floor+GiB},undefined,wait)
  assert.equal(await attempt(),76)
  assert.equal(await attempt({until:Date.now()+60000}),76)
  gate.pass = () => { throw Error('EBUSY: queue ticket') }
  assert.equal(await attempt(),76)
  assert.equal(await attempt({until:Date.now()+60000}),76)
  assert.deepEqual(lines.filter(line => /failed, no pass this time/.test(line)),
    ['gate-slot: nearest lane check failed, no pass this time: git timed out',
      'gate-slot: pass check failed, no pass this time: EBUSY: queue ticket'])
  assert.equal(read().last,undefined)
  // Checks that work again let it pass.
  gate.pass = () => [ahead]
  gate.nearest = () => undefined
  assert.equal(await attempt(undefined, async () => 0),0)
})
function ledger(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'disk-gate-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const dir = join(root,'.planning/workstreams/dev')
  fs.mkdirSync(dir,{recursive:true})
  const file = join(dir,'HEAVY-PAUSES.json')
  const peaks = {'test:a':{bytes:100}, 'test:b':{bytes:200}}
  fs.writeFileSync(file, JSON.stringify({peaks, pauses:[]}))
  return {root, read:()=>JSON.parse(fs.readFileSync(file,'utf8'))}
}

test('budget by stage, remaining split stages, measured override and live legacy peers', () => {
  const plan = (type, options) => diskPlan('.', type, {data:{}, available:()=>floor, ...options})
  const suite = plan('test:a').growth
  const compile = plan('build-compile').growth
  const generate = plan('build-generate').growth
  assert.ok(suite > 0 && compile > suite)
  assert.ok(plan('signed-in-walk').growth > plan('signed-in-walk:next-start').growth)
  const split = plan('build-compile',{following:['build-generate']})
  assert.equal(split.shortfall,compile+generate)
  const legacy = {type:'test:a',pid:process.pid}
  const fresh = {...legacy,disk:{growth:50*MiB}}
  assert.ok(plan('test:a',{peers:[{disk:{growth:-GiB}}]}).reserved > 0)
  const options = {data:{active:legacy,peers:[fresh,{...fresh,pid:-1}]}, measuredMiB:'2.5'}
  const {reserved,growth,shortfall} = plan('test:b',options)
  assert.equal(reserved,suite+50*MiB)
  assert.equal(growth,2.5*MiB*1.25)
  assert.equal(shortfall,reserved+growth)
  for (const measuredMiB of ['', 'NaN', '-1', 'Infinity', '0', '1e100', '99MB']) {
    assert.throws(()=>plan('test:a',{measuredMiB}),/ACP_DISK_GROWTH_MIB/)
  }
  assert.throws(()=>plan('test:a',{available:()=>NaN}),/disk budget/)
})

test('record peak scratch usage even after cleanup, without compounding the margin', async t => {
  const {root,read} = ledger(t)
  let free = floor+200*MiB
  const disk = {available:()=>free}
  const code = await withMemory(root,'A','test:a', async observe => {
    free -= 80*MiB
    observe(100)
    free += 79*MiB
    return 0
  },ram,undefined,undefined,disk)
  assert.equal(code,0)
  assert.equal(read().diskPeaks['test:a'].bytes,80*MiB)
  assert.equal(diskPlan(root,'test:a',disk).growth,100*MiB)
  assert.equal(diskPlan(root,'test:b',disk).growth,20*MiB)
})

test('admission reserves every active peer, releases only the denied job and preserves concurrent RAM peaks', async t => {
  const {root,read} = ledger(t)
  let free = floor+10*MiB
  const run = (type,fn) => withMemory(root,type,type,fn,ram,undefined,undefined,
    {available:()=>free, measuredMiB:'4'})
  assert.equal(await run('test:a',async sample=>{
    free--
    assert.equal(await run('test:b',assert.fail),75)
    assert.equal(read().last.disk.shortfall,1)
    assert.equal(read().active.label,'test:a')
    assert.deepEqual(read().peers,[])
    free++
    assert.equal(await run('test:b',async observe=>{
      assert.equal(read().peers[0].disk.reserved,5*MiB)
      free-=MiB
      observe(300)
      return 0
    }),0)
    sample(400)
    return 0
  }),0)
  const state = read()
  assert.equal(state.active,null)
  assert.equal(state.last.disk.concurrent,true)
  assert.equal(state.diskPeaks,undefined)
  assert.equal(state.peaks['test:a'].bytes,400)
  assert.equal(state.peaks['test:b'].bytes,300)
})

// acp.40. test:a runs, booked at 3 GiB; test:b needs 2 GiB. use: what test:a's monitor last wrote (its age in ms, now and peak in
// bytes). Returns the exit code of test:b with that much free, and what admission reserved for test:a.
async function besideUse(t, use, free, needs = [3*GiB, 2*GiB]) {
  const {root,read} = ledger(t), file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), dir = join(root,'.deploy-temp','managed-work','use')
  fs.writeFileSync(file, JSON.stringify({peaks:{'test:a':{bytes:needs[0]},'test:b':{bytes:needs[1]}},pauses:[]}))
  const run = (type, fn, bytes) => withMemory(root,type,type,fn,()=>bytes,()=>'',undefined,{available:()=>floor+GiB})
  let code, reserved
  assert.equal(await run('test:a', async () => {
    const id = read().active.id
    if (use) {
      noteUse(root,id,{now:use.now,peak:use.peak ?? use.now,since:Date.now()-use.age})
      const row = JSON.parse(fs.readFileSync(join(dir,id+'.json'),'utf8'))
      assert.equal(row.id,id)
      if (use.text !== undefined || use.old) fs.writeFileSync(join(dir,id+'.json'), use.text ?? JSON.stringify({...row,at:row.at-use.old}))
    }
    code = await run('test:b', async () => { reserved = read().peers[0].reserved; return 0 }, free)
    return 0
  }, 20*GiB), 0)
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], [], 'a job that ended leaves no use file')
  return {code, reserved}
}
test('acp.40: a running job reserves only what it may still take, so its use is not counted twice', async t => {
  // It uses 2.5 of its 3 GiB: free memory lacks those already, so test:b needs 2 + 0.5 + 4.
  const use = {now:2.5*GiB, age:61000}
  assert.deepEqual(await besideUse(t,use,6.5*GiB),{code:0,reserved:0.5*GiB})
  assert.equal((await besideUse(t,use,6.5*GiB-1)).code,76)
  // Exactly its booking: nothing more to come, never below zero.
  assert.deepEqual(await besideUse(t,{now:3*GiB,age:61000},6*GiB),{code:0,reserved:0})
  // It fell back from its peak: it may climb there again.
  assert.deepEqual(await besideUse(t,{now:GiB,peak:3*GiB,age:61000},8*GiB),{code:0,reserved:2*GiB})
  assert.equal((await besideUse(t,{now:GiB,peak:3*GiB,age:61000},8*GiB-1)).code,76)
})
test('acp.40: the whole booking stays for a young job and for a use that is missing, old or unreadable', async t => {
  for (const use of [undefined, {now:2.5*GiB,age:55000}, {now:2.5*GiB,age:61000,old:11000}, {now:2.5*GiB,age:61000,text:'{"id":'},
    {now:2.5*GiB,age:61000,text:'{}'}, {now:0,age:61000}, {now:NaN,age:61000}]) {
    assert.equal((await besideUse(t,use,9*GiB-1)).code,76,JSON.stringify(use))
    assert.deepEqual(await besideUse(t,use,9*GiB),{code:0,reserved:3*GiB},JSON.stringify(use))
  }
})
test('acp.40: a job that used more than it was booked at keeps its whole booking (723-06-n2: 2.29 GiB booked, 5.48 used)', async t => {
  const booked = Math.round(2.29*GiB), needs = [booked, 2*GiB]
  for (const now of [5.48, 2.4, 1].map(gib => Math.round(gib*GiB))) {
    const use = {now, peak:Math.round(5.48*GiB), age:600000}
    assert.equal((await besideUse(t,use,booked+6*GiB-1,needs)).code,76)
    assert.deepEqual(await besideUse(t,use,booked+6*GiB,needs),{code:0,reserved:booked})
  }
})
test('acp.40: the monitor writes what the job uses now for the others, and its peak stays the ledger record', async t => {
  const {root,read} = ledger(t), dir = join(root,'.deploy-temp','managed-work','use')
  assert.equal(await withMemory(root,'A','test:a',async observe => {
    observe(300,250)
    const name = read().active.id+'.json'
    assert.deepEqual(fs.readdirSync(dir),[name])
    const row = JSON.parse(fs.readFileSync(join(dir,name),'utf8'))
    assert.equal(row.now,250)
    assert.equal(row.peak,300)
    assert.ok(Date.now()-row.since < 5000 && Date.now()-row.at < 5000)
    observe(400,100) // within the same second: the peak counts, no second write
    assert.equal(JSON.parse(fs.readFileSync(join(dir,name),'utf8')).now,250)
    return 0
  },ram,()=>'',undefined,{available:()=>floor+GiB}),0)
  assert.equal(read().peaks['test:a'].bytes,400)
  assert.deepEqual(fs.readdirSync(dir),[])
})

test('after a helper pause recheck disk under admission and automatically resume even on statfs error', async t => {
  const {root,read} = ledger(t)
  let active = false, done = false
  const helper = supervise(root,'light',1,()=>{
    active = true
    return {get done(){return done},code:0,stop(){active=false}}
  })
  try {
    const attempt = readSpace => withMemory(root,'A','test:a',assert.fail,
      ()=>4*GiB+(active ? 0 : 1000), undefined, undefined, {available:readSpace})
    assert.equal(await attempt(()=>active ? floor+GiB : floor-1),75)
    assert.equal(active,true)
    assert.match(read().last.disk.reason,/cannot admit test:a disk short .*50 GiB/)
    await assert.rejects(attempt(()=>{throw Error('statfs failed')}), /statfs failed/)
    assert.equal(active,true)
    assert.equal(read().active,null)
    assert.equal(read().pauses.length,2)
    assert.ok(read().pauses.every(p=>p.resumedAt))
    assert.equal(read().peaks['test:a'].bytes,100)
  } finally { done = true; await helper }
})

// Bounded: if NODE_OPTIONS won over the command line it would stop at 256 MiB and exit 0.
const overflow = 'const a=[];for(let i=0;i<64;i++)a.push(new Array(5e5).fill(i))'
test('a smaller command-line heap cap beats the 12 GiB NODE_OPTIONS and fails loudly on its limit', () => {
  const { spawnSync } = require('node:child_process')
  const { heapExhausted, OOM_EXIT } = require('./heavy-memory.cjs')
  const r = spawnSync(process.execPath, ['--max-old-space-size=32', '-e', overflow], { encoding:'utf8', windowsHide:true,
    env: { ...process.env, NODE_OPTIONS:'--max-old-space-size=12288' } })
  assert.equal(r.status, OOM_EXIT)
  assert.equal(heapExhausted(r.stderr), true)
  assert.equal(heapExhausted('src/a.ts(1,1): error TS2322: FATAL ERROR: JavaScript heap out of memory?'), false)
})

test('a declared heap cap plans from min(whole check, cap + overhead), then from its own key', async t => {
  const { typesRun, peakKey, OOM_EXIT, HEAP_OVERHEAD_MIB } = require('./heavy-memory.cjs')
  const file = '/c/main-repo/.deploy-temp/gate-x/next-16-typecheck.cjs'
  assert.deepEqual(typesRun(['node','--max-old-space-size=6144',file]), {capMiB:6144})
  assert.deepEqual(typesRun(['node','--max-old-space-size=12288',file]), {capMiB:0})
  for (const args of [['node','--max-old-space-size=1024',file],['node','--max-old-space-size=16384',file],
    ['node','--max-old-space-size=6144',file,'--watch'],['node','--max-old-space-size=6144','other.cjs'],
    ['bash','--max-old-space-size=6144',file],['node',file]]) assert.equal(typesRun(args), null)
  assert.equal(peakKey('build-types',{capMiB:6144}), 'build-types@cap6144')
  assert.equal(peakKey('build-types',{capMiB:0}), 'build-types')
  assert.equal(HEAP_OVERHEAD_MIB, 1024)
  const {root,read} = ledger(t)
  const whole = {bytes:10759716864, stopped:false, label:'701-types-0123456789-cccccccc'}
  const data = read()
  data.peaks['build-types'] = whole
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  const gate = {fullTypes:true, ready:()=>true, enter(){}}
  const attempt = (free, execute, heap) => withMemory(root,'701-types',  'build-types', execute, ()=>free, ()=>'', gate,
    {available:()=>floor+GiB}, heap)
  const cap = {capMiB:6144}
  // 6144 + 1024 MiB = 7 GiB need, plus the 2 GiB full-types reserve.
  assert.equal(await attempt(9*GiB-1, assert.fail, cap), 75)
  assert.equal(read().last.need, 7*GiB)
  assert.equal(read().last.refusal.shortfall, 1)
  assert.equal(await attempt(9*GiB, (observe, stop) => {
    assert.equal(stop, 2)
    assert.equal(read().active.peakKey, 'build-types@cap6144')
    observe(6.5*GiB)
    return 0
  }, cap), 0)
  assert.deepEqual(read().peaks['build-types'], whole)
  assert.equal(read().peaks['build-types@cap6144'].bytes, 6.5*GiB)
  assert.equal(read().peaks['build-types@cap6144'].capMiB, 6144)
  assert.equal(read().last.peakKey, 'build-types@cap6144')
  // The next capped run plans from its own number: 6.5 + 2 GiB fits 8.5 GiB free.
  assert.equal(await attempt(8.5*GiB, (observe) => { observe(8*GiB); return OOM_EXIT }, cap), OOM_EXIT)
  assert.equal(read().last.need, 6.5*GiB)
  assert.equal(read().last.oom, true)
  assert.deepEqual(read().peaks['build-types@cap6144'], {...read().peaks['build-types@cap6144'], bytes:8*GiB, oom:true})
  assert.deepEqual(read().peaks['build-types'], whole)
  // A cap above the whole check, and no cap, plan from the measured whole check.
  for (const heap of [{capMiB:11264}, {}, undefined]) {
    assert.equal(await attempt(whole.bytes+2*GiB-1, assert.fail, heap), 75)
    assert.equal(read().last.need, whole.bytes)
  }
  assert.deepEqual(read().peaks['build-types'], whole)
  const empty = ledger(t)
  await assert.rejects(withMemory(empty.root,'701-types','build-types',assert.fail,()=>20*GiB,()=>'',gate,
    {available:()=>floor+GiB}, cap), /measured peak/)
})

test('a whole tsc plans from and records under typescript@whole; the light preflight key never takes its peak', async t => {
  const { peakKey } = require('./heavy-memory.cjs')
  const { preflight, stageHeap } = require('./heavy-run.cjs')
  assert.equal(peakKey('typescript',{whole:true}), 'typescript@whole')
  assert.equal(peakKey('typescript',{}), 'typescript')
  // The exact stage heavy-run prepends is the preflight; every other tsc is whole (a configured checkout's plain tsc, an env prefix).
  assert.equal(preflight([process.execPath,'--max-old-space-size=12288',join(__dirname,'heavy-tsc-changes.cjs')]), true)
  for (const stage of [['npx.cmd','--no-install','tsc','--noEmit'], ['env','NODE_OPTIONS=--max-old-space-size=9216','npx','tsc','--noEmit'],
    ['node','x','heavy-tsc-changes.cjs.bak']]) assert.equal(preflight(stage), false, stage.join(' '))
  // acp.34: the worker form (node, the script, no heap flag) is the light preflight too.
  assert.equal(preflight(['node','heavy-tsc-changes.cjs']), true)
  // The withMemory call takes its key options from stageHeap.
  assert.deepEqual(stageHeap('typescript',[process.execPath,'--max-old-space-size=12288',join(__dirname,'heavy-tsc-changes.cjs')]), {})
  assert.deepEqual(stageHeap('typescript',['npx.cmd','--no-install','tsc','--noEmit']), {whole:true})
  assert.deepEqual(stageHeap('build-types',['node','--max-old-space-size=6144','next-16-typecheck.cjs']), {capMiB:6144})
  assert.deepEqual(stageHeap('build-compile',['npx','tsc']), {})
  const {root,read} = ledger(t)
  const light = {bytes:997715968, stopped:false, label:'702-walk-build-preflight-0123456789-cccccccc'}
  const data = read()
  data.peaks.typescript = light
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  const gate = {fullTypes:true, ready:()=>true, enter(){}}
  const attempt = (free, execute, heap) => withMemory(root,'9001-tsc','typescript', execute, ()=>free, ()=>'', gate,
    {available:()=>floor+GiB}, heap)
  // Before any measurement under its key the whole tsc plans from the seeded whole run, never the light peak.
  const seed = 10472169472
  assert.equal(await attempt(seed+2*GiB-1, assert.fail, {whole:true}), 75)
  assert.equal(read().last.need, seed)
  assert.equal(read().last.baseline.label, 'example-tsc-0123456789-r4')
  assert.equal(await attempt(seed+2*GiB, (observe, stop) => {
    assert.equal(stop, 2)
    assert.equal(read().active.peakKey, 'typescript@whole')
    observe(9*GiB)
    return 0
  }, {whole:true}), 0)
  assert.deepEqual(read().peaks.typescript, light)
  assert.equal(read().peaks['typescript@whole'].bytes, 9*GiB)
  // A measurement below the seed leaves the seed as the floor (larger of baseline and measurement), as for the other baselines.
  assert.equal(await attempt(seed+2*GiB-1, assert.fail, {whole:true}), 75)
  assert.equal(read().last.need, seed)
  // A measurement above the seed takes over, and is no baseline.
  assert.equal(await attempt(seed+2*GiB, (observe) => { observe(11*GiB); return 0 }, {whole:true}), 0)
  assert.equal(await attempt(11*GiB+2*GiB-1, assert.fail, {whole:true}), 75)
  assert.equal(read().last.need, 11*GiB)
  assert.equal(read().last.baseline, undefined)
  // The light preflight still plans from its own measurement.
  assert.equal(await attempt(light.bytes+2*GiB, (observe) => { observe(900*MiB); return 0 }, {}), 0)
  assert.equal(read().last.need, light.bytes)
  assert.equal(read().peaks.typescript.bytes, 900*MiB)
  assert.equal(read().peaks['typescript@whole'].bytes, 11*GiB)
})

test('each part of a split check is its own job: own key, whole-check plan until measured, cap still bounds it', async t => {
  const { typesRun, peakKey } = require('./heavy-memory.cjs')
  const file = 'next-16-typecheck.cjs'
  assert.deepEqual(typesRun(['node','--max-old-space-size=12288',file,'--part','2/3']), {capMiB:0, part:'2/3'})
  assert.deepEqual(typesRun(['node','--max-old-space-size=5120',file,'--part','1/2']), {capMiB:5120, part:'1/2'})
  for (const rest of [['--part'],['--part','3/2'],['--part','1/1'],['--part','0/2'],['--part','1/10'],['--part=1/2'],
    ['--part','1/2','--watch']]) assert.equal(typesRun(['node','--max-old-space-size=12288',file,...rest]), null)
  assert.equal(peakKey('build-types',{capMiB:5120, part:'1/2'}), 'build-types@part1of2@cap5120')
  assert.equal(peakKey('build-types',{capMiB:0, part:'2/2'}), 'build-types@part2of2')
  const {root,read} = ledger(t)
  const whole = {bytes:10*GiB, stopped:false, label:'701-types'}
  const data = read()
  data.peaks['build-types'] = whole
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  const gate = {fullTypes:true, ready:()=>true, enter(){}}
  const attempt = (free, execute, heap) => withMemory(root,'701-types','build-types', execute, ()=>free, ()=>'', gate,
    {available:()=>floor+GiB}, heap)
  assert.equal(await attempt(12*GiB-1, assert.fail, {capMiB:0, part:'2/2'}), 75)
  assert.equal(read().last.need, 10*GiB)
  assert.equal(await attempt(8*GiB, (observe) => { observe(5.5*GiB); return 0 }, {capMiB:5120, part:'1/2'}), 0)
  assert.equal(read().last.need, 6*GiB)
  assert.equal(read().last.part, '1/2')
  assert.equal(read().peaks['build-types@part1of2@cap5120'].bytes, 5.5*GiB)
  assert.equal(await attempt(7.5*GiB, (observe) => { observe(5*GiB); return 0 }, {capMiB:5120, part:'1/2'}), 0)
  assert.equal(read().last.need, 5.5*GiB)
  assert.deepEqual(read().peaks['build-types'], whole)
  assert.equal(read().peaks['build-types@part2of2'], undefined)
})

test('a heap-limit exit is a lower bound: the next run plans with the stopped-run margin, over the whole-tsc seed', () => {
  // A solo type check: exit 134 at a 9216 MiB heap after 10,052,702,208 bytes, below the 10,472,169,472 seed.
  const oom = {bytes:10052702208, stopped:false, label:'9001-01a-0123456789-types-solo', oom:true}
  assert.equal(needFor(oom), Math.ceil(10052702208*1.1))
  assert.equal(needFor({...oom, oom:undefined}), 10052702208)
  assert.equal(needFor({...oom, stopped:true}), Math.ceil(10052702208*1.1))
  const data = {peaks:{'typescript@whole':oom}}
  assert.equal(peakFor(data,'typescript@whole'), oom)
  assert.equal(needFor(peakFor(data,'typescript@whole')), 11057972429)
  // A complete run below the seed still plans from the seed.
  assert.equal(needFor(peakFor({peaks:{'typescript@whole':{...oom, oom:undefined}}},'typescript@whole')), 10472169472)
})

test('a stopped run never lowers its key below the last completed peak; a larger stop raises it; a completed run may lower it', async t => {
  const {root,read} = ledger(t)
  const need = () => needFor(peakFor(read(),'test:media'))
  const run = (mib, code) => withMemory(root,'703-01-media','test:media',async observe => { observe(mib*MiB); return code },
    ram,()=>'',undefined,{available:()=>floor+GiB})
  // One suite: 1,330 MiB completed, then a guard stop after 961 MiB.
  assert.equal(await run(1330, 0), 0)
  const completed = read().peaks['test:media']
  assert.equal(await run(961, 125), 125)
  const stopped = read().peaks['test:media']
  assert.deepEqual([stopped.bytes, stopped.stopped, stopped.label], [961*MiB, true, '703-01-media'])
  assert.deepEqual(stopped.completed, {bytes:1330*MiB, label:completed.label, time:completed.time})
  assert.equal(need(), 1330*MiB)
  // A second, smaller stop keeps the same floor; a heap-limit exit is a lower bound the same way.
  assert.equal(await run(500, 125), 125)
  assert.equal(need(), 1330*MiB)
  assert.equal(needFor({bytes:961*MiB, oom:true, completed:{bytes:1330*MiB}}), 1330*MiB)
  // A larger stopped measurement raises the need, with the 10% margin.
  assert.equal(await run(1300, 125), 125)
  assert.equal(need(), Math.ceil(1300*MiB*1.1))
  assert.equal(read().peaks['test:media'].completed.bytes, 1330*MiB)
  // A completed run may lower it, and then is the floor of the next stop.
  assert.equal(await run(900, 0), 0)
  assert.equal(need(), 900*MiB)
  assert.equal(read().peaks['test:media'].completed, undefined)
  assert.equal(await run(700, 125), 125)
  assert.equal(need(), 900*MiB)
  // A stop with no completed run before it plans from its own measurement plus the margin.
  assert.equal(needFor({bytes:1000, stopped:true}), 1100)
})

test('acp.26: a 4-digit landing lane (9900) types the bug-fixes and user-media batch rows like a 3-digit lane', () => {
  for (const name of ['bug-fixes','user-media']) {
    const args = ['node','node_modules/vitest/vitest.mjs','run','--config','vitest.'+name+'.config.ts',
      '--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000','--reporter=default','--reporter=json']
    for (const lane of ['701','9900']) {
      const output = '.deploy-temp/'+lane+'-batch-0123456789-mxr41dzp/'+name+'.json'
      assert.equal(jobType(false,[...args,'--outputFile.json='+output]),'vitest:'+name,lane)
      assert.equal(jobType(false,[...args,'--outputFile.json=C:/lanes/acp-lane-'+lane+'/'+output]),'vitest:'+name,lane)
    }
  }
})

// acp.30 backfill. Two measured suites run (test:a, test:b, started now); the head ticket waits behind them; a ticket
// behind the head may run beside them only when its own p90 ends before the head could start.
const HEAD = '1797354600000000000-6060'
let liveIds = []
function putHead(root, kind = 'exclusive', ticket = HEAD, running = liveIds) {
  fs.mkdirSync(waitingDir(root),{recursive:true})
  fs.writeFileSync(join(waitingDir(root),ticket+'.head.json'),
    JSON.stringify({ticket,label:'walk-build',type:'build',key:'build',kind,need:0,at:Date.now(),running}))
}
// Run times by key (three runs each), and peaks for the tickets behind the head; peers and the rest of the ledger stay.
function seedRuns(root, runs, count = 3) {
  const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const data = JSON.parse(fs.readFileSync(file,'utf8'))
  data.runs = Object.fromEntries(Object.entries(runs).map(([key, ms]) =>
    [key, Array.from({length:count}, () => ({ms, label:'seed', time:'2026-12-19T00:00:00.000Z'}))]))
  Object.assign(data.peaks, {'test:c':{bytes:300}, 'test:d':{bytes:400}})
  fs.writeFileSync(file, JSON.stringify(data))
}
async function beside(root, inner) {
  const run = (type, fn) => withMemory(root,type,type,fn,ram,()=>'',undefined,{available:()=>floor+GiB})
  assert.equal(await run('test:a', async () => {
    assert.equal(await run('test:b', async () => {
      // The running ids a head marker written now would hold; markers put before the jobs ran take them too.
      const led = JSON.parse(fs.readFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),'utf8'))
      liveIds = [led.active, ...led.peers].filter(Boolean).map(p => p.id)
      for (const f of fs.existsSync(waitingDir(root)) ? fs.readdirSync(waitingDir(root)).filter(n => /\.head\.json$/.test(n)) : []) {
        const p = join(waitingDir(root),f); fs.writeFileSync(p, JSON.stringify({...JSON.parse(fs.readFileSync(p,'utf8')), running: liveIds}))
      }
      await inner(); return 0
    }), 0)
    return 0
  }), 0)
}
function behind(name = '1797354600000000001-6161', decisions = []) {
  return {name, ready:()=>false, pass:()=>[HEAD], nearest:()=>undefined, enter(){}, decision:d=>decisions.push(d)}
}
const attempt = (root, type, execute = assert.fail, gate = behind(), free = ram) =>
  withMemory(root,type.replace(/\W/g,'')+'-job',type,execute,free,()=>'',gate,{available:()=>floor+GiB})

test('acp.30 (a): a measured suite whose p90 ends before both running jobs runs beside an exclusive head', async t => {
  const {root,read} = ledger(t)
  const lines = []
  t.mock.method(console,'error',(...args) => lines.push(args.join(' ')))
  seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000})
  putHead(root)
  const decisions = []
  await beside(root, async () => {
    assert.equal(await attempt(root,'test:c',async () => {
      const row = read().peers.find(p => p.type === 'test:c')
      assert.equal(row.backfilledBehind.ticket,HEAD)
      return 0
    },behind(undefined,decisions)),0)
  })
  const fill = decisions.find(d => d.admittedAt).backfilledBehind
  assert.equal(fill.label,'walk-build')
  assert.equal(fill.kind,'exclusive')
  assert.equal(fill.p90Ms,300000)
  assert.equal(fill.runs,3)
  // The head's earliest start is test:b's (the later) expected end: about 900 s from now, 600 s after the ticket's end.
  const gap = Date.parse(fill.headStart) - Date.parse(fill.expectedEnd)
  assert.ok(gap > 590000 && gap <= 600000, String(gap))
  assert.ok(lines.some(l => /^gate-slot: testc-job backfills beside the head walk-build \(exclusive wait\): expected end \S+ \(p90 300 s of 3 runs\), the head can start at \S+ at the earliest$/.test(l)), lines.join('\n'))
  // Its own run time joins its key's history (the newest 20 are kept).
  const runs = read().runs['test:c']
  assert.equal(runs.length,4)
  assert.equal(runs[3].label,'testc-job')
})

test('acp.30 (b): a ticket whose p90 ends after the head could start waits; a ram head starts at the first expected end', async t => {
  const {root} = ledger(t)
  putHead(root)
  await beside(root, async () => {
    // 1000 s ends after test:b's 900 s: the exclusive head could start first.
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':1000000})
    assert.equal(await attempt(root,'test:c'),76)
    // 800 s ends before test:b but after test:a: a head short of RAM could start when test:a ends.
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':800000})
    putHead(root,'ram')
    assert.equal(await attempt(root,'test:c'),76)
    // The same ticket beside an exclusive head ends in time.
    putHead(root)
    assert.equal(await attempt(root,'test:c',async () => 0),0)
  })
})

test('acp.30 (c): no run history for the ticket or for a running job, or fewer than three runs, is no backfill', async t => {
  const {root} = ledger(t)
  putHead(root)
  await beside(root, async () => {
    seedRuns(root, {'test:a':600000, 'test:b':900000})
    assert.equal(await attempt(root,'test:c'),76)
    seedRuns(root, {'test:a':600000, 'test:c':300000})
    assert.equal(await attempt(root,'test:c'),76)
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000}, 2)
    assert.equal(await attempt(root,'test:c'),76)
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000})
    assert.equal(await attempt(root,'test:c',async () => 0),0)
  })
})

test('acp.30 (d): an exclusive or unmeasured ticket behind the head never backfills', async t => {
  const {root} = ledger(t)
  putHead(root)
  await beside(root, async () => {
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000, 'build':1000, 'test:e2e:x':1000, 'test:z':1000})
    const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
    const data = JSON.parse(fs.readFileSync(file,'utf8'))
    data.peaks['build'] = {bytes:300}
    data.peaks['test:e2e:x'] = {bytes:300}
    fs.writeFileSync(file, JSON.stringify(data))
    assert.equal(await attempt(root,'build'),76)
    assert.equal(await attempt(root,'test:e2e:x'),76)
    assert.equal(await attempt(root,'test:z'),76)
    assert.equal(await attempt(root,'test:c',async () => 0),0)
  })
})

test('acp.30 (e): a second backfill beside the same head waits while the first runs, then may run', async t => {
  const {root} = ledger(t)
  putHead(root)
  await beside(root, async () => {
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000, 'test:d':100000})
    const second = behind('1797354600000000002-6262')
    assert.equal(await attempt(root,'test:c',async () => {
      assert.equal(await attempt(root,'test:d',assert.fail,second),76)
      return 0
    }),0)
    assert.equal(await attempt(root,'test:d',async () => 0,second),0)
  })
})

test('acp.30 (f): ACP_GATE_BACKFILL=0 backfills nothing and leaves no head marker', async t => {
  const {root} = ledger(t)
  const before = process.env.ACP_GATE_BACKFILL
  t.after(() => { if (before === undefined) delete process.env.ACP_GATE_BACKFILL; else process.env.ACP_GATE_BACKFILL = before })
  const head = {name:HEAD, ready:()=>true, enter(){}}
  await beside(root, async () => {
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000})
    process.env.ACP_GATE_BACKFILL = '0'
    assert.equal(await attempt(root,'build',assert.fail,head),76)
    assert.equal(fs.existsSync(join(waitingDir(root),HEAD+'.head.json')),false)
    putHead(root)
    assert.equal(await attempt(root,'test:c'),76)
    delete process.env.ACP_GATE_BACKFILL
    assert.equal(await attempt(root,'test:c',async () => 0),0)
  })
})

test('acp.30: the head marks itself only while measured suites block it, and drops the mark when it starts', async t => {
  const {root} = ledger(t)
  const file = join(waitingDir(root),HEAD+'.head.json')
  const head = {name:HEAD, ready:()=>true, enter(){}}
  const mark = () => JSON.parse(fs.readFileSync(file,'utf8'))
  await beside(root, async () => {
    seedRuns(root, {})
    // An exclusive head waits for the gate to empty.
    assert.equal(await attempt(root,'build',assert.fail,head),76)
    assert.equal(mark().kind,'exclusive')
    assert.equal(mark().ticket,HEAD)
    // A measured suite at the head that lacks memory beside them.
    assert.equal(await attempt(root,'test:d',assert.fail,head,() => 4*GiB),76)
    assert.equal(mark().kind,'ram')
    assert.equal(mark().need,400)
  })
  // Nothing runs: the head starts and its mark goes.
  assert.equal(await attempt(root,'build',async () => {
    assert.equal(fs.existsSync(file),false)
    return 0
  },head),0)
})

test('acp.30 P1: a node:test row keys by its folder in the tree and its arguments; e2e, walk, build or watch commands do not', t => {
  const { nodeTestKey } = require('./heavy-memory.cjs')
  const tree = fs.mkdtempSync(join(tmpdir(), 'node-test-key-'))
  t.after(() => fs.rmSync(tree, {recursive:true, force:true}))
  fs.mkdirSync(join(tree,'.git'))
  fs.mkdirSync(join(tree,'service-a'))
  fs.mkdirSync(join(tree,'service-b'))
  const row = ['node','--test','test/*.test.mjs']
  const keyA = jobType(false,row,{},join(tree,'service-a'))
  assert.match(keyA,/^node-test:service-a#[0-9a-f]{10}$/)
  // The same arguments in another folder are another row; a report flag is not part of the key; other arguments are.
  assert.match(jobType(false,row,{},join(tree,'service-b')),/^node-test:service-b#/)
  assert.equal(jobType(false,[...row,'--test-reporter=tap'],{},join(tree,'service-a')),keyA)
  assert.notEqual(jobType(false,[...row,'--test-concurrency=1'],{},join(tree,'service-a')),keyA)
  assert.match(jobType(false,['node','--test','--test-concurrency=1','scripts/framework/heavy-tsc-changes.test.cjs'],{},tree),
    /^node-test:\.#[0-9a-f]{10}$/)
  for (const other of [['node','--test','tests/e2e/*.test.mjs'],['node','--test','--watch','a.test.mjs'],
    ['node','a.test.mjs'],['bash','-c','node --test a.test.mjs']])
    assert.equal(nodeTestKey(other,tree),undefined,other.join(' '))
})

test('acp.30 P1: a measured vitest:NAME, npm-test:PKG or node:test row runs beside a running suite; unmeasured or e2e waits', async t => {
  const {root,read} = ledger(t)
  const node = 'node-test:service-a#0123456789'
  const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const data = read()
  Object.assign(data.peaks, {'vitest:evals':{bytes:GiB}, 'npm-test:service-a':{bytes:GiB}, [node]:{bytes:GiB},
    'vitest:e2e-chat':{bytes:GiB}})
  fs.writeFileSync(file, JSON.stringify(data))
  const run = (type, fn, free = ram) => withMemory(root,type,type,fn,free,()=>'',undefined,{available:()=>floor+GiB})
  assert.equal(await run('test:a', async () => {
    for (const type of ['vitest:evals','npm-test:service-a',node])
      assert.equal(await run(type, async () => {
        assert.equal(read().peers.find(p => p.type === type).shared,true)
        return 0
      }),0,type)
    // RAM must still fit: its need, the running suite's need and 4 GiB.
    assert.equal(await run('vitest:evals',assert.fail,() => GiB+100+4*GiB-1),76)
    // Unmeasured, or named e2e: exclusive, it waits for the running suite.
    assert.equal(await run('vitest:drafts',assert.fail),76)
    assert.equal(await run('vitest:e2e-chat',assert.fail),76)
    return 0
  }),0)
})

// acp.30 review fixes.
test('acp.30 review 1: a no-worker-flag run of a no-script config keys vitest:NAME@default, runs exclusive once, and never reads or moves the one-worker sweep peak', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const { peakKey } = require('./heavy-memory.cjs')
  const whole = ['npx','vitest','run','--config','vitest.evals.config.ts']
  assert.deepEqual(stageHeap('vitest:evals',whole),{dflt:true})
  assert.deepEqual(stageHeap('vitest:evals',[...whole,'--maxWorkers=1']),{})
  assert.equal(peakKey('vitest:evals',{dflt:true}),'vitest:evals@default')
  assert.equal(peakKey('vitest:evals'),'vitest:evals')
  const {root,read} = ledger(t)
  const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const data = read()
  data.peaks['vitest:evals'] = {bytes:GiB}
  fs.writeFileSync(file, JSON.stringify(data))
  const run = (fn, heap = {dflt:true}) =>
    withMemory(root,'evals','vitest:evals',fn,ram,()=>'',undefined,{available:()=>floor+GiB},heap)
  // Beside a running suite the unmeasured default run waits; the sweep row (own measured key) still shares.
  assert.equal(await withMemory(root,'a','test:a',async () => {
    assert.equal(await run(assert.fail),76)
    assert.equal(await run(async () => 0,{}),0)
    return 0
  },ram,()=>'',undefined,{available:()=>floor+GiB}),0)
  // Alone it runs, exclusive (no need, not shared), and records its own key.
  assert.equal(await run(async sample => {
    const row = read().active
    assert.equal(row.shared,false)
    assert.equal(row.need,0)
    assert.equal(row.peakKey,'vitest:evals@default')
    sample(3*GiB)
    return 0
  }),0)
  assert.equal(read().peaks['vitest:evals@default'].bytes,3*GiB)
  assert.equal(read().peaks['vitest:evals'].bytes,GiB)
})

test('acp.30 review 2: a head marker that cannot be written or removed (EPERM, EBUSY) is no marker: the head waits normally and an admitted job runs', async t => {
  const {root} = ledger(t)
  const lines = []
  t.mock.method(console,'error',(...args) => lines.push(args.join(' ')))
  const head = {name:HEAD, ready:()=>true, enter(){}}
  const rename = fs.renameSync, rm = fs.rmSync
  t.mock.method(fs,'renameSync',(a,b,...r) => { if (/\.head\.json$/.test(String(b))) throw Object.assign(Error('perm'),{code:'EPERM'}); return rename(a,b,...r) })
  await beside(root, async () => {
    seedRuns(root, {})
    assert.equal(await attempt(root,'build',assert.fail,head),76)
  })
  assert.ok(lines.some(l => /head marker not written \(EPERM\)/.test(l)), lines.join('\n'))
  t.mock.method(fs,'rmSync',(p,...r) => { if (/\.head\.json$/.test(String(p))) throw Object.assign(Error('busy'),{code:'EBUSY'}); return rm(p,...r) })
  let ran = false
  assert.equal(await attempt(root,'build',async () => { ran = true; return 0 },head),0)
  assert.equal(ran,true)
  assert.ok(lines.some(l => /head marker not removed \(EBUSY\)/.test(l)), lines.join('\n'))
})

test('acp.30 review 3: a head marker names the jobs running when it was written; a different running set means no backfill before the head tries again', async t => {
  const {root} = ledger(t)
  const head = {name:HEAD, ready:()=>true, enter(){}}
  await beside(root, async () => {
    seedRuns(root, {'test:a':600000, 'test:b':900000, 'test:c':300000})
    // The head itself writes the marker: it lists both running jobs.
    assert.equal(await attempt(root,'build',assert.fail,head),76)
    const file = join(waitingDir(root),HEAD+'.head.json')
    const mark = JSON.parse(fs.readFileSync(file,'utf8'))
    assert.equal(mark.running.length,2)
    assert.equal(await attempt(root,'test:c',async () => 0),0)
    // Job A ended since: the marker is stale for the set that runs now (one job).
    fs.writeFileSync(file, JSON.stringify({...mark, running:[...mark.running, 'ended-job']}))
    assert.equal(await attempt(root,'test:c'),76)
    fs.writeFileSync(file, JSON.stringify({...mark, running:mark.running.slice(0,1)}))
    assert.equal(await attempt(root,'test:c'),76)
    const {running, ...old} = mark
    fs.writeFileSync(file, JSON.stringify(old))
    assert.equal(await attempt(root,'test:c'),76)
  })
})

test('acp.30 review 4: only exit 0 runs join a key run-time history', async t => {
  const {root,read} = ledger(t)
  seedRuns(root, {'test:c':300000})
  const run = code => withMemory(root,'c','test:c',async () => code,ram,()=>'',undefined,{available:()=>floor+GiB})
  assert.equal(await run(1),1)
  assert.equal(read().runs['test:c'].length,3)
  assert.equal(await run(0),0)
  assert.equal(read().runs['test:c'].length,4)
})

test('23 Dec: a short file name is a selection of its config, and one worker never books more than the default run', async t => {
  const pick = (...more) => partOf(['npx','vitest','run','--config','vitest.drafts.config.ts','--maxWorkers=1',...more,'--reporter=json'])
  const short = pick('gate-slot-no-such-file', 'src/a.test.ts')
  assert.deepEqual([short.name, short.files, short.workers], ['drafts', 2, 1], 'a name that matches nothing counts as one file')
  assert.equal(peakKey('suite', { within: short }), 'suite@of-drafts')
  assert.equal(partOf(['npx','vitest','run','--config','vitest.drafts.config.ts','-t','x']), undefined, 'a test name filter is not a file')
  const go = async peaks => {
    const { root, read } = ledger(t); const data = read(); data.peaks = peaks
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    let need
    await withMemory(root,'one','test:c',() => { need = read().active.need; return 0 },() => 12*GiB,() => '',undefined,{available:() => floor+GiB},{workers:1})
    return need
  }
  const one = { bytes: 5*GiB, label: 'one worker' }
  assert.equal(await go({ 'test:c@workers1': one, 'test:c': { bytes: 3*GiB, label: 'all' } }), 3*GiB)
  assert.equal(await go({ 'test:c@workers1': one, 'test:c': { bytes: 3*GiB, stopped: true, label: 'all' } }), 5*GiB, 'a stopped default run bounds nothing')
  assert.equal(await go({ 'test:c@workers1': one, 'test:c': { bytes: 6*GiB, label: 'all' } }), 5*GiB)
})

test('some files of a config plan from its whole measured peak, never from whatever generic job ran last', async t => {
  const scripts = { 'test:small': 'vitest run --config vitest.small.config.ts' }
  const part = (...more) => ['npx.cmd','vitest','run','--config','vitest.drafts.config.ts','src/a.test.ts','src/b.test.tsx',...more]
  assert.deepEqual(partOf(part('--reporter=json')), { name: 'drafts', files: 2, workers: 0, keys: ['vitest:drafts@default'] })
  assert.deepEqual(partOf(part('--maxWorkers=1').map(a => a.replace('drafts','small')), scripts).keys,
    ['test:small@workers1','vitest:small','test:small','vitest:small@default'])
  for (const other of [['npx.cmd','vitest','run','--config','vitest.drafts.config.ts'],part('--watch'),part('--pool=forks'),part('-t','x'),
    ['node','scripts/x.mjs','src/a.test.ts'],['npx.cmd','vitest','run','src/a.test.ts']]) assert.equal(partOf(other), undefined, other.join(' '))
  const within = partOf(part()), key = peakKey('suite', { within }); assert.equal(key, 'suite@of-drafts')
  const go = async (peaks, free) => {
    const { root, read } = ledger(t); const data = read(); data.peaks = peaks
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    let ran = 0, shared
    const code = await withMemory(root,'part','suite',sample => { ran = 1; shared = read().active.shared; sample(GiB/2); return 0 },() => free,() => '',undefined,{available:() => floor+GiB},{within})
    return { code, ran, shared, peaks: read().peaks }
  }
  const suite = { bytes: 5*GiB, label: 'the last generic job' }, whole = { bytes: GiB, label: 'whole drafts' }
  const fits = await go({ suite, 'vitest:drafts@default': whole }, 6*GiB)
  assert.equal(fits.ran, 1, 'planned as 1 GiB beside the reserve')
  assert.equal(fits.peaks.suite.bytes, 5*GiB, 'the generic peak is not overwritten by a small part')
  assert.equal(fits.shared, true, 'a measured part runs beside other measured jobs')
  assert.equal((await go({ suite }, 9*GiB)).shared, false, 'an unmeasured config stays alone')
  assert.equal((await go({ suite }, 6*GiB)).ran, 0, 'no whole peak: the generic one holds')
  assert.equal((await go({ suite, 'vitest:drafts@default': whole }, 4.5*GiB)).ran, 0, 'the bound itself must fit')
  const last = await go({ suite, 'suite@of-drafts': whole }, 6*GiB)
  assert.deepEqual([last.ran, last.shared], [1, true], 'no whole peak: the last measured part of the same config stands in')
  assert.equal(partOf(['npx.cmd','vitest','run','--config','vitest.config.ts','src/a.test.ts']).name, 'unit')
})

test('a measured changed-files type check shares the PC; a whole one, a landing one and an unmeasured one stay alone', async t => {
  const go = async (peaks, gate, heap = {}) => {
    const { root, read } = ledger(t); const data = read(); data.peaks = peaks
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    let shared
    await withMemory(root,'types','typescript',() => { shared = read().active.shared; return 0 },() => 20*GiB,() => '',gate,{available:() => floor+GiB},heap)
    return shared
  }
  const small = { bytes: 1.5*GiB, label: 'types' }
  assert.equal(await go({ typescript: small }), true)
  assert.equal(await go({}), false)
  assert.equal(await go({ typescript: small, 'typescript@whole': { bytes: 9*GiB, label: 'whole' } }, undefined, { whole: true }), false)
  assert.equal(await go({ typescript: small }, { fullTypes: true, ready: () => true, enter() {}, decision() {} }), false)
})

test('a node:test row may name a watch unit file; a new file list plans from its folder', () => {
  const { nodeTestKey } = require('./heavy-memory.cjs')
  const key = (...files) => nodeTestKey(['node','--test','--test-concurrency=1',...files])
  assert.match(key('scripts/codex-acp/capacity-watch.test.mjs','scripts/framework/tick-watch.test.mjs'), /^node-test:/)
  assert.equal(key('--watch','scripts/a.test.mjs'), undefined)
  // Were undefined. Every word counts only in the command, never in the name of a listed file.
  assert.match(key('scripts/e2e/a-e2e.test.mjs'), /^node-test:/)
  assert.match(key('scripts/landing-build.test.cjs'), /^node-test:/)
  assert.equal(key('scripts/e2e/*.test.mjs'), undefined, 'a glob names a group, not a file')
  const data = { peaks: { 'node-test:.#aaaaaaaaaa': { bytes: 500 }, 'node-test:.#bbbbbbbbbb': { bytes: 900 }, 'node-test:sub#cccccccccc': { bytes: 5000 } } }
  assert.equal(needFor(peakFor(data,'node-test:.#dddddddddd')), 900)
  assert.equal(needFor(peakFor(data,'node-test:.#aaaaaaaaaa')), 500)
  // A folder with nothing measured books a guess, so it always has a size, and never a stranger's.
  data.peaks['npm-test:sub'] = { bytes: 7000 }
  data.peaks['test:scenarios'] = { bytes: 9000 }
  assert.equal(needFor(peakFor(data,'node-test:other#dddddddddd')), 2.5*GiB)
  assert.equal(needFor(peakFor({ peaks: {} },'node-test:other#dddddddddd')), 2.5*GiB)
  data.peaks['npm-test:other'] = { bytes: 3000 }
  assert.equal(needFor(peakFor(data,'node-test:other#dddddddddd')), 3000, 'its own package suite')
})

test('files of one config are a suite whatever their names say', () => {
  const run = (...rest) => jobType(false, ['npx.cmd','vitest','run','--config','vitest.assets.config.ts',...rest], {})
  assert.equal(run('src/lib/graph/__tests__/build-graph.test.ts','src/a.test.ts'), 'suite')
  assert.equal(run('src/lib/tsc/changed.test.ts'), 'suite')
  assert.equal(jobType(false, ['npx','next','build'], {}), 'build')
  assert.equal(jobType(false, ['bash','-c','next build && npx vitest run src/build-graph.test.ts'], {}), 'build')
})

test('a suite never plans the disk growth of other work beside it; a build or walk keeps its own record', () => {
  const GiB = 1024 ** 3, data = {diskPeaks:{'test:scenarios':{bytes:10 * GiB},'build-compile':{bytes:3 * GiB},'test:kb:e2e':{bytes:3 * GiB},'test:kb':{bytes:200 * 1024 ** 2}}}
  const growth = type => diskPlan('.', type, {data, peers:[], available:() => 60 * GiB, measuredMiB:undefined}).growth / 1.25
  assert.equal(growth('test:scenarios'), GiB)
  assert.equal(growth('test:kb'), 200 * 1024 ** 2)
  assert.equal(growth('build-compile'), 3 * GiB)
  assert.equal(growth('test:kb:e2e'), 3 * GiB)
})

// A selection of a config books its own measured peak, not the whole config's (bug-fixes 5.86 GiB booked, 0.46 used).
function selections(t, peaks = { 'vitest:drafts@default': { bytes: 5*GiB, label: 'whole drafts' } }) {
  const { root, read } = ledger(t); const data = read(); data.peaks = { ...peaks }
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  const run = async (files, { used = GiB/2, code = 0, workers, free = 20*GiB } = {}) => {
    const args = ['npx.cmd','vitest','run','--config','vitest.drafts.config.ts',
      ...Array.from({length:files}, (_, i) => 'src/f' + i + '.test.ts'), ...(workers ? ['--maxWorkers=1'] : [])]
    let need
    const exit = await withMemory(root,'part','suite',sample => { need = read().active.need; sample(used); return code },
      () => free,() => '',undefined,{available:() => floor+GiB},{within: partOf(args)})
    return { exit, need }
  }
  return { run, read }
}
test('a selection plans from measured selections of its config: up to 1.5 times the files, times 1.3, never over the whole', async t => {
  const { run } = selections(t)
  assert.equal((await run(10, { used: GiB })).need, 5*GiB, 'no record: the whole peak')
  assert.equal((await run(10)).need, Math.ceil(GiB*1.3))
  assert.equal((await run(15)).need, Math.ceil(GiB*1.3), '1.5 times a recorded count is covered by the larger peak kept')
  assert.equal((await run(30)).need, 5*GiB, 'more files than any record covers: the whole peak')
  // Was: 5 GiB, another worker flag is another record. Measured: one worker never needs more than the many-worker run of as many files.
  assert.equal((await run(10, { workers: 1 })).need, Math.ceil(GiB*1.3), 'one worker: bounded by the default record')
  assert.equal((await run(10, { workers: 1 })).need, Math.ceil(GiB/2*1.3), 'its own record once it has one')
})
test('a default selection never books from a one-worker record', async t => {
  const { run } = selections(t)
  await run(10, { workers: 1 })
  assert.equal((await run(10)).need, 5*GiB)
})
test('a selection record never books more than the whole config', async t => {
  const { run } = selections(t)
  await run(4, { used: 4.5*GiB })
  assert.equal((await run(4)).need, 5*GiB)
})
test('the largest peak per doubling of the file count is kept, and a smaller run never lowers it', async t => {
  const { run, read } = selections(t)
  await run(9, { used: GiB })
  await run(15)
  for (const n of [1, 2, 3]) await run(n)
  const sets = read().peaks['suite@of-drafts'].sets
  assert.ok(Object.keys(sets).length <= 3, JSON.stringify(sets))
  assert.equal((await run(9)).need, Math.ceil(GiB*1.3))
  assert.equal((await run(22)).need, Math.ceil(GiB*1.3), 'the bucket covers its largest count, 15')
})
test('a selection the guard stopped raises its record', async t => {
  const { run } = selections(t)
  await run(10, { used: GiB })
  await run(10, { used: GiB/2 })
  const before = (await run(10, { used: GiB/4, code: 125 })).need
  assert.equal(before, Math.ceil(GiB*1.3))
  const after = (await run(10)).need
  assert.ok(after >= Math.ceil(before*1.1), after + ' after a stop at ' + before)
})
test('a stopped selection with no record never books less than it was planned at', async t => {
  const { run } = selections(t)
  await run(10, { used: GiB/4, code: 125 })
  assert.equal((await run(10)).need, 5*GiB)
})
test('an old selection record without a file count is not trusted', async t => {
  const { run } = selections(t, { 'vitest:drafts@default': { bytes: 5*GiB, label: 'whole' }, 'suite@of-drafts': { bytes: GiB, label: 'old' } })
  assert.equal((await run(2)).need, 5*GiB)
})

// A ticket without --wait-until that lacks memory leaves the memory-wait marker too.
test('no --wait-until: a ticket short of memory leaves a marker a smaller job passes; refusing is unchanged', async t => {
  const { root, gate, marker, attempt } = waitFixture(t)
  putWaiter(root, 'unused')
  await withMemory(root,'peer','test:b',async () => {
    gate.ready = () => true
    assert.equal(await attempt(4*GiB+99,{}),76)
    const row = JSON.parse(fs.readFileSync(marker,'utf8'))
    assert.equal(row.need,100)
    const small = { name:'1797354600000000001-5353', ready:()=>false, pass:()=>[gate.name], nearest:()=>undefined, enter(){} }
    const data = JSON.parse(fs.readFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),'utf8'))
    data.peaks['test:c'] = { bytes: 50 }
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    assert.equal(await withMemory(root,'c','test:c',async () => 0,()=>4*GiB+300,()=>'',small,{available:()=>floor+GiB}),0)
    return 0
  },()=>10*GiB,()=>'',undefined,{available:()=>floor+GiB})
  // Alone and still short: refused at once, as before, and the marker goes.
  assert.equal(await attempt(4*GiB+99,{}),75)
  assert.equal(fs.existsSync(marker),false)
})
test('no --wait-until: a ticket that waits for jobs it cannot share leaves no marker', async t => {
  const { root, gate, marker, attempt } = waitFixture(t)
  const data = JSON.parse(fs.readFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),'utf8'))
  data.peaks.build = { bytes: 100 }
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  await withMemory(root,'b','build',async () => {
    gate.ready = () => true
    assert.equal(await attempt(4*GiB+99,{}),76)
    assert.equal(fs.existsSync(marker),false)
    return 0
  },()=>10*GiB,()=>'',undefined,{available:()=>floor+GiB})
})

test('23 Dec (C): an unmeasured node:test row of a package folder plans from the package suite peak and shares', async t => {
  const tree = fs.mkdtempSync(join(tmpdir(), 'node-row-')); t.after(() => fs.rmSync(tree, {recursive:true, force:true}))
  fs.mkdirSync(join(tree,'.git')); fs.mkdirSync(join(tree,'service-a','motion'),{recursive:true})
  const row = jobType(false, ['node','--test','--test-concurrency=1','test/a.test.mjs'], {}, join(tree,'service-a','motion'))
  assert.match(row, /^node-test:service-a\/motion#/)
  const go = async peaks => {
    const { root, read } = ledger(t); const data = read(); data.peaks = peaks
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    let seen
    await withMemory(root,'row',row,() => { seen = read().active; return 0 },() => 20*GiB,() => '',undefined,{available:() => floor+GiB})
    return [seen.need, seen.shared]
  }
  assert.deepEqual(await go({ 'npm-test:service-a/motion': { bytes: 2*GiB, label: 'motion' } }), [2*GiB, true])
  const folder = 'node-test:service-a/motion#0000000000'
  assert.deepEqual(await go({ [folder]: { bytes: GiB, label: 'row' }, 'npm-test:service-a/motion': { bytes: 2*GiB, label: 'motion' } }),
    [GiB, true], 'a measured row of the folder comes first')
  assert.deepEqual(await go({ 'npm-test:service-a': { bytes: 2*GiB, label: 'other package' } }), [2.5*GiB, false],
    'another package never sizes it: a guess, alone')
  assert.deepEqual(await go({}), [2.5*GiB, false])
})

// One node row of 4.01 GiB sized every new small file list of its folder.
test('23 Dec: a new node:test selection books from measured rows of the same test folders; one heavy row never sizes the rest', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const tree = fs.mkdtempSync(join(tmpdir(), 'node-dirs-')); t.after(() => fs.rmSync(tree, {recursive:true, force:true}))
  fs.mkdirSync(join(tree,'.git')); fs.mkdirSync(join(tree,'pkg'))
  const { root, read } = ledger(t), file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const go = async (dir, names, { used = GiB/2, code = 0, cwd = tree, flags = ['--test-concurrency=1'] } = {}) => {
    const args = ['node','--test',...flags,...names.split(' ').map(n => (dir ? dir + '/' : '') + n + '.test.mjs')], type = jobType(false, args, {}, cwd)
    let need
    await withMemory(root,'row',type,sample => { need = read().active.need; sample(used); return code },() => 90*GiB,() => '',undefined,
      {available:() => floor+GiB},stageHeap(type,args,cwd))
    return need / GiB
  }
  const near = (value, want, why) => assert.ok(Math.abs(value - want) < 1e-6, why + ': ' + value + ' not ' + want)
  await go('heavy','a b c',{ used: 4*GiB })
  near(await go('light','a b'), 4*1.3, 'nothing of this test folder yet: the rows of the package')
  near(await go('light','c d'), 0.5*1.3, 'the rows of its own test folder')
  near(await go('light','c e f'), 0.5*1.3, 'three files are covered by a row of two')
  near(await go('light','c e f g h i j'), 4*1.3, 'seven files are not')
  near(await go('heavy','a b d'), 4*1.3, 'a heavy folder stays heavy')
  near(await go('test','a',{ cwd: join(tree,'pkg'), used: 2*GiB }), 0.5*1.3, 'the first row of a package: the typical row')
  near(await go('pkg/test','b'), 2*1.3, 'the same folder from the tree root')
  near(await go('light','x y',{ flags: [] }), 4, 'two processes at once are not covered by one at a time')
  // A stopped row sizes its own list again, never another one. It sized its whole folder.
  await go('light','q r',{ code: 125, used: 3*GiB })
  near(await go('light','s t'), 0.5*1.3, 'the completed rows of the folder')
  near(await go('light','q r'), 3*1.1, 'its own list keeps the stop')
  // A run that measured nothing sizes no other: an early crash, or a guard stop before it grew.
  await go('crash','a',{ code: 1, used: GiB/100 })
  assert.ok(await go('crash','b') > 0.1, 'an early crash')
  await go('crash','b',{ code: 1, used: GiB/100 })
  near(await go('crash','c'), 0.5*1.3, 'a crash never lowers a completed row')
  await go('early','a',{ code: 125, used: GiB/100 })
  assert.ok(await go('early','b') > 0.1, 'a guard stop before it grew')
  // Without a covering row: the 90th percentile, so one heavy row of ten sizes nothing.
  const data = read()
  data.peaks = Object.fromEntries(Array.from({length:10}, (_, i) => ['node-test:.#' + String(i).repeat(10), { bytes: (i ? 0.5 : 4)*GiB, label: 'r' + i }]))
  fs.writeFileSync(file, JSON.stringify(data))
  near(await go('new','a b'), 0.5*1.3, 'the outlier of ten rows')
})

// Six bug-fixes files with one worker booked the many-worker peak (5.86 GiB) though one worker is measured at 1.51.
test('23 Dec: a one-worker selection of a config with no npm script books its one-worker peak; a default one never does', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const go = async (name, peaks, ...rest) => {
    const args = ['npx.cmd','vitest','run','--config','vitest.' + name + '.config.ts','src/a.test.ts','src/b.test.ts',...rest]
    const { root, read } = ledger(t); const data = read(); data.peaks = peaks
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    let need
    await withMemory(root,'part',jobType(false,args,{}),() => { need = read().active.need; return 0 },() => 20*GiB,() => '',undefined,
      {available:() => floor+GiB},stageHeap('suite',args))
    return need
  }
  for (const name of ['bug-fixes','user-media']) {
    const both = { ['vitest:' + name]: { bytes: 2*GiB, label: 'one' }, ['vitest:' + name + '@default']: { bytes: 6*GiB, label: 'many' } }
    assert.equal(await go(name, both, '--maxWorkers=1'), 2*GiB)
    assert.equal(await go(name, both), 6*GiB)
    assert.equal(await go(name, both, '--maxWorkers=3'), 6*GiB, 'another count is bound by the default run')
  }
  assert.equal(await go('drafts', { 'vitest:drafts@default': { bytes: 6*GiB, label: 'many' } }, '--maxWorkers=1'), 6*GiB)
})

// Five service-a files with --test-concurrency=1 booked the whole package suite, 6.49 GiB, and could not start.
test('23 Dec: an unmeasured node:test selection books by the file processes it runs at once, never over its package suite', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const tree = fs.mkdtempSync(join(tmpdir(), 'node-size-')); t.after(() => fs.rmSync(tree, {recursive:true, force:true}))
  fs.mkdirSync(join(tree,'.git')); fs.mkdirSync(join(tree,'service-a'))
  const files = n => Array.from({length:n}, (_, i) => 'test/f' + i + '.test.mjs')
  const go = async (peaks, ...rest) => {
    const args = ['node','--test',...rest], type = jobType(false, args, {}, join(tree,'service-a'))
    const { root, read } = ledger(t); const data = read(); data.peaks = peaks
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
    let seen
    await withMemory(root,'row',type,() => { seen = read().active; return 0 },() => 40*GiB,() => '',undefined,
      {available:() => floor+GiB},stageHeap(type,args,join(tree,'service-a')))
    return [seen.need, seen.shared]
  }
  const suite = { bytes: 6.5*GiB, label: 'package' }, row = { bytes: GiB, label: 'row' }, times = n => [Math.ceil(GiB*1.3*n), true]
  const other = { 'node-test:.#aaaaaaaaaa': row, 'node-test:.#bbbbbbbbbb': { bytes: GiB/2, label: 'less' }, 'node-test:x#eeeeeeeeee': { bytes: 9*GiB, label: 'heavy' }, 'npm-test:service-a': suite }
  assert.deepEqual(await go(other,'--test-concurrency=1',...files(5)), times(1), 'one process at a time: the typical row times 1.3')
  assert.deepEqual(await go(other,...files(1)), times(1), 'one file is one process')
  assert.deepEqual(await go(other,...files(3)), times(3), 'three files at once')
  assert.deepEqual(await go(other,'--test-concurrency=2',...files(9)), times(2))
  assert.deepEqual(await go(other,...files(9)), [6.5*GiB, true], 'never over the package suite')
  assert.deepEqual(await go(other,'test/*.test.mjs'), [6.5*GiB, true], 'a glob has no known count')
  assert.deepEqual(await go(other,'--test-isolation=none','--test-concurrency=1',...files(5)), [6.5*GiB, true], 'all files in one process')
  const own = { ...other, 'node-test:service-a#cccccccccc': { bytes: 2*GiB, label: 'own' } }
  assert.deepEqual(await go(own,'--test-concurrency=1',...files(5)), [Math.ceil(2*GiB*1.3), true], 'the row of its own folder first')
  const stop = { bytes: 10.4*GiB, stopped: true, label: '723-04-end', row: { procs: 1, files: 1, dirs: ['service-a/test'] } }
  assert.deepEqual(await go({ ...other, 'node-test:service-a#dddddddddd': stop },'--test-concurrency=1',...files(1)), times(1),
    'a stopped row sizes no other list')
  assert.deepEqual(await go({ ...other, 'node-test:service-a#dddddddddd': { ...stop, completed: { bytes: 2*GiB, label: 'before' } } },
    '--test-concurrency=1',...files(1)), [Math.ceil(2*GiB*1.3), true], 'its last completed size does')
  // Thirty files at once took 10.08 GiB, and then one file booked the package suite.
  const at = (procs, files, gib) => ({ bytes: gib*GiB, label: 'p' + procs, row: { procs, files, dirs: ['service-a/test'] } })
  const wide = { 'node-test:service-a#1111111111': at(30, 30, 10), 'npm-test:service-a': suite }
  assert.deepEqual(await go({ ...wide, 'node-test:service-a#2222222222': at(1, 5, 1) },...files(1)), times(1),
    'the covering row with the fewest processes at once')
  assert.deepEqual(await go({ ...wide, 'node-test:service-a#2222222222': at(1, 5, 1) },...files(9)), [6.5*GiB, true], 'nine at once need the wide one')
  assert.deepEqual(await go({ ...other, 'npm-test:service-a': { ...suite, bytes: GiB, stopped: true } },...files(3)), times(3),
    'a stopped package suite is no upper bound')
  assert.deepEqual(await go({ 'npm-test:sub': suite },'--test-concurrency=1',...files(5)), [2.5*GiB, false], 'no row anywhere: a guess, alone')
})


// 723-04-mem0 (6.32 GiB, a bash wrapper) held the one generic key, and every other unrecognised command booked it.
test('23 Dec: an unrecognised command keeps its own size; its first run books a typical one, never the last stranger', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const { root, read } = ledger(t), file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const tree = fs.mkdtempSync(join(tmpdir(), 'line-')); t.after(() => fs.rmSync(tree, {recursive:true, force:true}))
  fs.mkdirSync(join(tree,'.git'))
  const old = { bytes: 6.32*GiB, stopped: false, label: '723-04-mem0' }
  fs.writeFileSync(file, JSON.stringify({ peaks: { suite: old }, pauses: [] }))
  const go = async (args, { used = GiB, code = 0 } = {}) => {
    const type = jobType(false, args, {}, tree)
    assert.equal(type, 'suite', args.join(' '))
    let seen
    await withMemory(root,'job',type,sample => { seen = read().active; sample(used); return code },() => 40*GiB,() => '',undefined,
      {available:() => floor+GiB},stageHeap(type,args,tree))
    assert.equal(seen.shared, false, 'an unrecognised command still runs alone')
    return seen.need / GiB
  }
  const bash = ['bash','-c','cd service-a && node --test test/slide.test.mjs > .deploy-temp/723-04/mem0.log 2>&1']
  const sel = n => ['npx','vitest','run','--config','.deploy-temp/9337-04b/vitest.sel.config.ts','src/a.test.ts','--maxWorkers=1',
    '--no-file-parallelism','--reporter=json','--outputFile=.deploy-temp/9337-04b/' + n + '.json']
  const quote = ['npx','vitest','run','--config','vitest.user-media.config.ts','src/lib/user-media/__tests__/quote-charge.9334.test.ts',
    '--maxWorkers=1','--no-file-parallelism']
  assert.equal(await go(bash, { used: 6*GiB }), 2.5, 'the old generic size is not used')
  assert.equal(await go(sel('before'), { used: 0.5*GiB }), 2.5, 'nor the last stranger')
  assert.equal(await go(sel('after')), 0.5, 'the second run books its own size, whatever its report is called')
  assert.equal(await go(['bash','-c',bash[2].replace('mem0','mem1')]), 6, 'so does the wrapper, whatever its log is called')
  assert.equal(await go(['bash',tree.replaceAll('\\','/') + '/x.sh'], { used: 0.75*GiB }), 2.5)
  assert.equal(await go(['bash','x.sh']), 0.75, 'the tree folder is no part of the command')
  // Three completed sizes (1, 1 and 1 GiB by now): the median. A stop, or an early crash, is none.
  await go(sel('big').map(a => a.replace('src/a','src/b')), { used: 9*GiB, code: 125 })
  await go(sel('big').map(a => a.replace('src/a','src/c')), { used: GiB/100, code: 1 })
  assert.equal(await go(quote, { used: GiB/100, code: 1 }), 1)
  assert.equal(await go(quote, { used: 3*GiB, code: 1 }), 1, 'a crash that measured nothing is no size')
  assert.equal(await go(quote), 3, 'a failed run that grew past its booking is')
  assert.deepEqual(read().peaks.suite, old)
})

test('23 Dec: a selection of a config with no measurement books the typical size, not the last stranger', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const args = ['npx.cmd','vitest','run','--config','vitest.drafts.config.ts','src/a.test.ts']
  const { root, read } = ledger(t); const data = read(); data.peaks = { suite: { bytes: 6.32*GiB, label: '723-04-mem0' } }
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  let need
  await withMemory(root,'part','suite',() => { need = read().active.need; return 0 },() => 40*GiB,() => '',undefined,
    {available:() => floor+GiB},stageHeap('suite',args))
  assert.equal(need, 2.5*GiB)
})

// The whole row of one package fell to the generic key for one file name, and a knowledge row to the build key.
test('23 Dec: a word in the name of a listed test file never makes a node:test row generic', () => {
  const type = (...files) => jobType(false, ['node','--test','--test-concurrency=1',...files], {})
  assert.match(type('test/engine.test.mjs','test/e2e.test.mjs','test/encode.test.mjs'), /^node-test:/)
  assert.match(type('knowledge/scripts/lib/build.test.mjs'), /^node-test:/)
  assert.equal(type('--watch','test/engine.test.mjs'), 'suite')
})

// An old baseline of test:scenarios (7.07 GiB) outlived the slimming of its largest file.
test('23 Dec: a newer passed run of a suite replaces its baseline; a red run or a whole tsc does not', async t => {
  const { root, read } = ledger(t)
  const go = async (type, heap, used, code = 0) => {
    let need
    await withMemory(root,'job',type,sample => { need = read().active.need; sample(used); return code },() => 40*GiB,() => '',undefined,
      {available:() => floor+GiB},heap)
    return need
  }
  for (const heap of [{}, { workers: 1 }]) {
    assert.equal(await go('test:scenarios',heap,GiB/2,1), 7588843520)
    assert.equal(await go('test:scenarios',heap,3*GiB), 7588843520, 'a red run measured no whole suite')
    assert.equal(await go('test:scenarios',heap,GiB/2,1), 3*GiB, 'the passed run')
    assert.equal(await go('test:scenarios',heap,4*GiB), 3*GiB, 'and a red one after it never books less')
    const data = read(); data.peaks = {}; data.runs = {}
    fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), JSON.stringify(data))
  }
  // typescript@whole is any whole tsc: a small project's (633-02b-tsc, 0.64 GiB in 8 s) says nothing about the app's.
  assert.equal(await go('typescript',{ whole: true },0.64*GiB), 10472169472)
  assert.equal(await go('typescript',{ whole: true },0.64*GiB), 10472169472)
})

test('23 Dec: a ticket with no memory marker between the waiting head and a small job does not hold that job back', async t => {
  const {root} = ledger(t)
  const old = s => String(Date.now() - s * 1000) + '000000-', head = old(600) + '7680', between = old(120) + '18016'
  let nearest, ahead = [head, between]
  const seen = [], decision = Object.assign(() => {}, { held: row => seen.push(row) })
  const gate = {name:old(60) + '20324', ready:()=>false, pass:()=>ahead, nearest:()=>nearest, enter(){}, decision}
  const attempt = (free, execute=assert.fail) => withMemory(root,'P','test:a',execute,()=>free,()=>'',gate,{available:()=>floor+GiB})
  const ran = async () => 0
  // 13 GB free, the head lacked memory, a ticket of an older gate copy (no size, no marker) stood second, and a
  // 0.69 GiB job behind it waited 12 minutes. The same stood still at 03:51, 04:34 and 06:47 behind an unmeasured or same-size ticket.
  putWaiter(root, head, {reserveGiB:4})
  assert.equal(await attempt(11*GiB, ran),0)
  // It never passes when the head itself has no fresh marker, when the ticket between is the nearest lane, or when it came under a
  // minute ago and may still try for itself; and it needs its own memory and reserve as before.
  nearest = between
  assert.equal(await attempt(11*GiB),76)
  nearest = undefined
  ahead = [head, old(20) + '18016']
  assert.equal(await attempt(11*GiB),76)
  ahead = [between, head]
  assert.equal(await attempt(11*GiB),76)
  ahead = [head, between]
  assert.equal(await attempt(4*GiB+99),76)
  // Each hold says why, with what it needed and what was free, and names a ticket ahead without a marker.
  assert.equal(seen.length,4)
  assert.match(seen[0].why,/nearest lane/)
  assert.deepEqual([seen[0].need, seen[0].free, seen[0].unmarked],[100, 11*GiB, [between]])
  assert.match(seen[3].why,/GiB more/)
})

// Five faults of one night had one root, and each was fixed where it showed. This is the rule itself.
test('a heavy record of one command never changes what a different command books', async t => {
  const { stageHeap } = require('./heavy-run.cjs')
  const tree = fs.mkdtempSync(join(tmpdir(), 'apart-')); t.after(() => fs.rmSync(tree, {recursive:true, force:true}))
  fs.mkdirSync(join(tree,'.git')); fs.mkdirSync(join(tree,'pkg'))
  const commands = {
    wrapper: ['bash','-c','node --test pkg/x.test.mjs'], script: ['bash','measure.sh'],
    outside: ['npx','vitest','run','--config','.deploy-temp/a/vitest.sel.config.ts','src/a.test.ts'],
    build: ['npm','run','build'], 'other build': ['node','scripts/build-cards.mjs'],
    files: ['npx','vitest','run','--config','vitest.scene3d.config.ts','src/a.test.ts'],
    'other config': ['npx','vitest','run','--config','vitest.motion.config.ts','src/a.test.ts'],
    row: ['node','--test','pkg/test/a.test.mjs'], 'other row': ['node','--test','scripts/b.test.mjs'],
    'package row': ['node','--test','test/*.test.mjs'],
  }
  const run = async (root, name, used) => {
    const args = commands[name], cwd = name === 'package row' ? join(tree,'pkg') : tree, type = jobType(false, args, {}, cwd)
    let need
    await withMemory(root,name,type,sample => {
      need = JSON.parse(fs.readFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),'utf8')).active.need
      sample(used); return 0
    },() => 90*GiB,() => '',undefined,{available:() => floor+GiB},stageHeap(type,args,cwd))
    return need
  }
  for (const heavy of Object.keys(commands)) for (const other of Object.keys(commands)) {
    // Rows of one tree root share a folder rule of their own (nodeRowPeak), so that pair is left out.
    if (heavy === other || /^(other )?row$/.test(heavy) && /^(other )?row$/.test(other)) continue
    const { root } = ledger(t), file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
    fs.writeFileSync(file, JSON.stringify({ peaks: {}, pauses: [] }))
    const before = await run(root, other, GiB)
    fs.writeFileSync(file, JSON.stringify({ peaks: {}, pauses: [] }))
    await run(root, heavy, 9*GiB)
    assert.equal(await run(root, other, GiB), before, heavy + ' sizes ' + other)
    assert.equal(before, 2.5*GiB, other + ' has a size')
  }
})

test('a shared file another program holds for a moment is replaced a little later, and the job goes on', async t => {
  const { replaceFile } = require('./heavy-memory.cjs')
  const dir = fs.mkdtempSync(join(tmpdir(), 'heavy-replace-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'HEAVY-PAUSES.json'), tmp = file + '.new'
  fs.writeFileSync(file, 'old'); fs.writeFileSync(tmp, 'new')
  const real = fs.renameSync
  const refuse = (code, times) => {
    let left = times
    return t.mock.method(fs, 'renameSync', (...args) => {
      if (left-- > 0) throw Object.assign(Error(code), { code })
      return real(...args)
    })
  }
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    fs.writeFileSync(tmp, code)
    const mock = refuse(code, 3)
    replaceFile(tmp, file)
    assert.equal(mock.mock.callCount(), 4)
    assert.equal(fs.readFileSync(file, 'utf8'), code)
    mock.mock.restore()
  }
  // Any other fault is real: once, and out.
  fs.writeFileSync(tmp, 'x')
  const mock = refuse('ENOSPC', 9)
  assert.throws(() => replaceFile(tmp, file), { code: 'ENOSPC' })
  assert.equal(mock.mock.callCount(), 1)
  mock.mock.restore()
  // No tool of the queue replaces a shared file without it (heavy-priority.cjs drops a status it cannot write).
  for (const tool of ['heavy-memory', 'heavy-ticket', 'heavy-evidence', 'heavy-detached']) {
    const direct = fs.readFileSync(join(__dirname, tool + '.cjs'), 'utf8').match(/renameSync\(/g) || []
    assert.equal(direct.length, tool === 'heavy-memory' ? 1 : 0, tool)
  }
})

// acp.45: one look at the queue answers for every waiting ticket (canStart) from the bid each left at its first try.
const { canStart } = require('./heavy-memory.cjs')
function queueOf(t, root, every = '0') {
  const old = process.env.GATE_PASS_EVERY
  process.env.GATE_PASS_EVERY = every
  t.after(() => { if (old === undefined) delete process.env.GATE_PASS_EVERY; else process.env.GATE_PASS_EVERY = old })
  const dir = join(root,'queue')
  fs.mkdirSync(dir,{recursive:true})
  const seed = peaks => {
    const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'), data = JSON.parse(fs.readFileSync(file,'utf8'))
    Object.assign(data.peaks, peaks)
    fs.writeFileSync(file, JSON.stringify(data))
  }
  // One try of a waiting ticket behind ahead, as gate-slot.sh starts it.
  const tryIt = (name, type, free, ahead, nearest, execute = async () => 0) => {
    fs.writeFileSync(join(dir,name),'x winpid=1 v=3\n')
    return withMemory(root,name,type,execute,() => free,()=>'',
      {name, file:join(dir,name), ready:()=>false, pass:()=>ahead, nearest:()=>nearest, enter(){}},{available:()=>floor+GiB})
  }
  return {seed, tryIt, dir}
}
const nth = n => '179735460000000000' + n + '-700' + n

test('acp.45 (a): the look names a ticket exactly when its own try would be admitted', async t => {
  const {root} = ledger(t), {seed, tryIt} = queueOf(t, root)
  seed({'test:c':{bytes:3*GiB}, 'test:b':{bytes:20*GiB}})
  const me = nth(2)
  let yes = 0, no = 0
  const agree = async (what, free, nearest) => {
    assert.equal(await tryIt(me,'test:c',4*GiB,[HEAD]),76) // leaves its bid
    const named = canStart(root,[HEAD,me],{free:()=>free,nearest:()=>nearest}).includes(me)
    const code = await tryIt(me,'test:c',free,[HEAD],nearest)
    assert.equal(named, code === 0, what)
    if (named) yes++; else no++
  }
  await agree('no marker of the head: nobody passes', 9*GiB)
  putWaiter(root,HEAD,{reserveGiB:4})
  await agree('fits beside the reserve', 7*GiB)
  await agree('one byte short', 7*GiB-1)
  await agree('the nearest lane cannot fit', 11*GiB, HEAD)
  await agree('the nearest lane would fit', 12*GiB, HEAD)
  putWaiter(root,HEAD,{reserveGiB:4, helperGain:2*GiB, gainAt:Date.now(), resumedAt:Date.now()})
  await agree('helpers take memory back', 8*GiB)
  await agree('fits beside what helpers take back', 9*GiB)
  putWaiter(root,HEAD,{reserveGiB:4, need:2*GiB})
  await agree('not smaller than the waiter', 9*GiB)
  fs.rmSync(join(waitingDir(root),HEAD+'.json'))
  seed({'test:b':{bytes:200}})
  await beside(root, async () => {
    seedRuns(root,{'test:a':600000,'test:b':900000,'test:c':300000}); putHead(root)
    await agree('a backfill that ends in time', ram())
    seedRuns(root,{'test:a':600000,'test:b':900000,'test:c':1000000}); putHead(root)
    await agree('a backfill that ends too late', ram())
  })
  assert.ok(yes >= 4 && no >= 5, yes+' yes, '+no+' no')
})

test('acp.45 (b): the nearest lane behind the head stays a memory waiter without renewing its marker, while its waiter lives', async t => {
  const {root} = ledger(t), {seed, tryIt, dir} = queueOf(t, root)
  seed({'test:c':{bytes:3*GiB}, 'test:d':{bytes:6*GiB}})
  putWaiter(root,HEAD,{reserveGiB:4})
  const near = nth(2), me = nth(3)
  assert.equal(await tryIt(near,'test:d',4*GiB,[HEAD]),76)
  assert.equal(await tryIt(me,'test:c',4*GiB,[HEAD,near]),76)
  const marker = join(waitingDir(root),near+'.json'), row = JSON.parse(fs.readFileSync(marker,'utf8'))
  fs.writeFileSync(marker,JSON.stringify({...row, at:Date.now()-120000, until:Date.now()-60000}))
  const look = () => canStart(root,[HEAD,near,me],{free:()=>8*GiB,nearest:()=>near})
  assert.deepEqual(look(),[me])
  // Its ticket was not touched for over a minute: it counts for nothing, as an old marker does.
  const past = new Date(Date.now()-90000)
  fs.utimesSync(join(dir,near),past,past)
  assert.deepEqual(look(),[])
  const now = new Date()
  fs.utimesSync(join(dir,near),now,now)
  assert.equal(await tryIt(me,'test:c',8*GiB,[HEAD,near],near),0)
})

test('acp.45 (c): a ticket without a bid is always named; at most three others a look, first come first, none that just tried', async t => {
  const {root} = ledger(t), {seed, tryIt} = queueOf(t, root)
  seed({'test:c':{bytes:GiB}})
  putWaiter(root,HEAD,{reserveGiB:4})
  const all = [2,3,4,5,6].map(nth)
  for (const name of all) assert.equal(await tryIt(name,'test:c',4*GiB,[HEAD]),76)
  const look = () => canStart(root,[HEAD,...all,nth(7)],{free:()=>9*GiB})
  assert.deepEqual(look(),[...all.slice(0,3),nth(7)])
  process.env.GATE_PASS_EVERY = '30'
  assert.equal(await tryIt(all[0],'test:c',4*GiB,[HEAD]),76)
  assert.deepEqual(look(),[...all.slice(1,4),nth(7)])
  assert.deepEqual(canStart(root,[HEAD],{free:()=>9*GiB}),[])
  // An admitted ticket leaves no bid.
  assert.equal(await tryIt(all[1],'test:c',9*GiB,[HEAD]),0)
  assert.equal(fs.existsSync(join(waitingDir(root),all[1]+'.bid.json')),false)
})

test('no --wait-until, the gate entry\'s default wait (acp.47): the head waits for memory for the bound from its first shortfall, then 75', async t => {
  const {marker,attempt,decisions} = waitFixture(t)
  const wait = {ms:4000}, kept = () => JSON.parse(fs.readFileSync(marker,'utf8')).softUntil
  assert.equal(await attempt(4*GiB+99,wait),76)
  const until = kept()
  assert.equal(await attempt(4*GiB+99,wait),76)
  assert.equal(kept(),until,'the clock starts at the first shortfall')
  await new Promise(resolve => setTimeout(resolve, until - Date.now() + 20))
  assert.equal(await attempt(4*GiB+99,wait),75)
  assert.match(decisions.at(-1).reason,/^W needs 0\.01 GiB more; waited \d+ min for memory$/)
  assert.equal(fs.existsSync(marker),false)
})

// Real memory beside the working sets. A run reports (peak, now, real peak, real now); heavy-run.ps1 makes the four numbers.
function measures(t, data) {
  const {root,read} = ledger(t), file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  fs.writeFileSync(file, JSON.stringify({pauses:[], ...data}))
  const run = (type, bytes, {code = 0, free = 40*GiB, heap = {}, during} = {}) => withMemory(root,type,type,async observe => {
    const {need, measure, reserved} = [read().active, ...(read().peers ?? [])].findLast(job => job.label === type)
    run.job = {need:need/GiB, measure, reserved:reserved/GiB}
    observe(...bytes.map(gib => Math.round(gib*GiB)))
    await during?.()
    return code
  },()=>free,()=>'',undefined,{available:()=>floor+GiB},heap)
  return {root, read, run}
}
const gib = record => record?.bytes / GiB
test('real memory: an old record books as before until a run of the label is measured anew, then the new one wins at once', async t => {
  const old = {bytes:25*GiB,label:'old',time:'2026-12-23T18:00:00.000Z',stopped:false}
  const {read,run} = measures(t,{peaks:{'test:kb':old}})
  assert.equal(needFor(peakFor(read(),'test:kb')),25*GiB)
  assert.equal(await run('test:kb',[25,25,9.5,9.5]),0)
  assert.deepEqual(run.job,{need:25,measure:undefined,reserved:0})
  // The old measure keeps its own record: never deleted, never compared with the new one.
  assert.equal(gib(read().peaks['test:kb']),25)
  assert.equal(read().peaks['test:kb'].measure,undefined)
  assert.equal(gib(read().realPeaks['test:kb']),9.5)
  assert.equal(read().realPeaks['test:kb'].measure,'real')
  assert.equal(needFor(peakFor(read(),'test:kb')),9.5*GiB)
  assert.equal(await run('test:kb',[24,24,10,10],{free:13.5*GiB}),0,'25 GiB would not fit')
  assert.deepEqual(run.job,{need:9.5,measure:'real',reserved:0})
  assert.deepEqual([gib(read().peaks['test:kb']),gib(read().realPeaks['test:kb'])],[24,10])
  assert.deepEqual(read().runs['test:kb'].map(r => [r.bytes/GiB,r.real/GiB]),[[25,9.5],[24,10]])
  // A record without the mark is no new record, wherever it stands.
  assert.equal(needFor(peakFor({peaks:{a:{bytes:9}},realPeaks:{a:{bytes:3}}},'a')),9)
})
test('real memory: a running job is compared in the measure it was booked in', async t => {
  // It uses its whole old booking (8 of 8 GiB), 3 GiB in real memory: nothing more to come, as before. Booked anew at 4 it may take 1.
  for (const [data,reserved] of [[{peaks:{'test:a':{bytes:8*GiB},'test:b':{bytes:GiB}}},0],
    [{peaks:{'test:a':{bytes:8*GiB},'test:b':{bytes:GiB}},realPeaks:{'test:a':{bytes:4*GiB,measure:'real'}}},1]]) {
    const {root,read,run} = measures(t,data)
    const use = join(root,'.deploy-temp','managed-work','use')
    assert.equal(await run('test:a',[8,8,3,3],{during: async () => {
      const file = join(use,read().active.id+'.json'), row = JSON.parse(fs.readFileSync(file,'utf8'))
      fs.writeFileSync(file,JSON.stringify({...row,since:row.since-61000}))
      assert.equal(await run('test:b',[1,1,1,1]),0)
    }}),0)
    assert.equal(run.job.reserved,reserved)
  }
})
test('real memory: a stopped run raises the record it was booked from, and is never the first new one', async t => {
  const {read,run} = measures(t,{peaks:{'test:a':{bytes:8*GiB}}})
  assert.equal(await run('test:a',[9,9,3,3],{code:125}),125)
  assert.equal(read().realPeaks,undefined)
  assert.equal(needFor(peakFor(read(),'test:a')),Math.ceil(9*GiB*1.1))
  assert.equal(await run('test:a',[8,8,3,3]),0)
  assert.equal(needFor(peakFor(read(),'test:a')),3*GiB)
  // Booked anew, stopped above that: 10% over what it held, and never under the last completed peak.
  assert.equal(await run('test:a',[9,9,5,5],{code:125}),125)
  assert.equal(run.job.measure,'real')
  assert.equal(needFor(peakFor(read(),'test:a')),Math.ceil(5*GiB*1.1))
  assert.equal(await run('test:a',[2,2,1,1],{code:125}),125)
  assert.equal(needFor(peakFor(read(),'test:a')),3*GiB)
  // An unrecognised command that crashed early measured nothing sure, in either measure.
  const heap = {command:'0123456789'}
  assert.equal(await run('suite',[0.2,0.2,0.1,0.1],{code:1,heap}),1)
  assert.deepEqual([read().peaks['suite#0123456789'],read().realPeaks['suite#0123456789']],[undefined,undefined])
})
test('real memory: a selection books from the new sets once one covers it, with the same margin', async t => {
  const within = (files,workers = 0) => ({within:{name:'kb',keys:['test:kb'],files,workers}})
  const {read,run} = measures(t,{peaks:{'suite@of-kb':{bytes:6*GiB,sets:{'d-3':{bytes:6*GiB,workers:0,files:10}}}}})
  assert.equal(await run('suite',[6,6,2,2],{heap:within(10)}),0)
  assert.equal(run.job.need.toFixed(2),'7.80')
  assert.equal(await run('suite',[6,6,2,2],{heap:within(10)}),0)
  assert.deepEqual([run.job.need.toFixed(2),run.job.measure],['2.60','real'])
  // 20 files: no new set covers them, so the old records answer as before (6 GiB, the last part).
  assert.equal(await run('suite',[6,6,2,2],{heap:within(20)}),0)
  assert.deepEqual([run.job.need,run.job.measure],[6,undefined])
  assert.equal(read().peaks['suite@of-kb'].sets['d-3'].bytes,6*GiB)
})
test('real memory: what no new record measures is planned from the old records, exactly as before', () => {
  const real = bytes => ({bytes,measure:'real'}), row = {procs:4,files:4,dirs:['scripts']}
  const peaks = {'typescript':{bytes:1.5*GiB},'test:x':{bytes:5*GiB},'node-test:scripts#aaaaaaaaaa':{bytes:GiB,row:{procs:1,files:1,dirs:['scripts']}}}
  const small = {'typescript':real(GiB),'test:scenarios':real(GiB),'suite#1111111111':real(MiB),'suite#2222222222':real(MiB),
    'suite#3333333333':real(MiB),'node-test:scripts#bbbbbbbbbb':real(MiB)}
  for (const [key,at] of [['typescript@whole'],['test:scenarios'],['test:x'],['node-test:scripts#cccccccccc',row],['test:never']])
    assert.deepEqual(peakFor({peaks,realPeaks:small},key,at),peakFor({peaks},key,at),key)
  assert.equal(peakFor({peaks,realPeaks:small},'typescript').bytes,GiB)
  // A passed run in the new measure replaces a baseline there; a red one after it books no less.
  assert.equal(peakFor({peaks,realPeaks:small,runs:{'test:scenarios':[{bytes:4*GiB,real:3*GiB}]}},'test:scenarios').bytes,3*GiB)
  // A new row that covers a new file list sizes it, with the margin.
  const covered = {...small,'node-test:scripts#dddddddddd':{...real(0.5*GiB),row}}
  assert.equal(peakFor({peaks,realPeaks:covered},'node-test:scripts#cccccccccc',row).bytes,Math.ceil(0.5*GiB*1.3))
})
