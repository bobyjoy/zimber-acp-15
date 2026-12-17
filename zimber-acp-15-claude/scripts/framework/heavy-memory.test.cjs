'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { withMemory, supervise, diskPlan, jobType, peakFor, needFor } = require('./heavy-memory.cjs')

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
    for (const other of [args,['bash','-c',cmd.join(' ')],[...cmd,'src/a.test.ts'],
      cmd.map(arg=>arg.replace('Workers=1','Workers=2')), cmd.map(arg=>arg.replace('vitest.'+name,'vitest.other')),
      cmd.map(arg=>arg.replace('/'+name+'.json','/else.json')),cmd.map(arg=>arg.replace('vitest.mjs','fake.mjs'))])
      assert.equal(jobType(false,other),'suite')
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
      assert.equal(read().active.shared,false)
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
