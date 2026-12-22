'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { withMemory, supervise, diskPlan, jobType, peakFor, needFor, partOf, peakKey } = require('./heavy-memory.cjs')

const MiB = 1024 ** 2, GiB = 1024 ** 3, floor = 50 * GiB
const ram = () => 10 * GiB
test('direct Vitest sweep profiles keep generic suites separate and retain measured needs', async t => {
  for (const [name,bytes] of [['owner-fixes',1653366784],['user-media',1357430784]]) {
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
  // The exact owner-fixes sweep keeps its key (always one worker); builds and walks never take a worker part.
  assert.deepEqual(stageHeap('vitest:owner-fixes',['node','node_modules/vitest/vitest.mjs','--maxWorkers=1']),{})
  assert.deepEqual(stageHeap('build',['npx','next','build','--maxWorkers=1']),{})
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
  // 20 Dec: nothing measured runs and the head lacks memory: the next ticket that fits runs; the head keeps its marker.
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

test('acp.26: a 4-digit landing lane (9900) types the owner-fixes and user-media batch rows like a 3-digit lane', () => {
  for (const name of ['owner-fixes','user-media']) {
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

test('acp.30 P1: a node:test row keys by its folder in the tree and its arguments; e2e, walk, build or watch rows do not', t => {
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
  for (const other of [['node','--test','tests/e2e/a.test.mjs'],['node','--test','--watch','a.test.mjs'],
    ['node','--test','landing-build.test.cjs'],['node','a.test.mjs'],['bash','-c','node --test a.test.mjs']])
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

test('some files of a config plan from its whole measured peak, never from whatever generic job ran last', async t => {
  const scripts = { 'test:small': 'vitest run --config vitest.small.config.ts' }
  const part = (...more) => ['npx.cmd','vitest','run','--config','vitest.drafts.config.ts','src/a.test.ts','src/b.test.tsx',...more]
  assert.deepEqual(partOf(part('--reporter=json')), { name: 'drafts', keys: ['vitest:drafts@default'] })
  assert.deepEqual(partOf(part('--maxWorkers=1').map(a => a.replace('drafts','small')), scripts).keys,
    ['test:small@workers1','vitest:small@workers1','test:small','vitest:small@default'])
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
  assert.equal(key('scripts/e2e/a-e2e.test.mjs'), undefined)
  assert.equal(key('scripts/landing-build.test.cjs'), undefined)
  const data = { peaks: { 'node-test:.#aaaaaaaaaa': { bytes: 500 }, 'node-test:.#bbbbbbbbbb': { bytes: 900 }, 'node-test:sub#cccccccccc': { bytes: 5000 } } }
  assert.equal(needFor(peakFor(data,'node-test:.#dddddddddd')), 900)
  assert.equal(needFor(peakFor(data,'node-test:.#aaaaaaaaaa')), 500)
  assert.equal(needFor(peakFor(data,'node-test:other#dddddddddd')), 0)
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
