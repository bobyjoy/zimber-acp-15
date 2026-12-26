'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { run, launch, queueGate, nearestTicket, groupBytes, timedStage, fullTypes, soloCapacity } = require('./heavy-run.cjs')
const { queueOrder } = require('./heavy-priority.cjs')
process.env.LIGHT_RUN_HOME = mkdtempSync(join(tmpdir(), 'no-light-runs-')) // the small runs of this PC are none of these tests' business
process.on('exit', () => rmSync(process.env.LIGHT_RUN_HOME, { recursive: true, force: true }))
const { withMemory: admit, supervise, pauseAlert, jobType, needFor } = require('./heavy-memory.cjs')
// A synthetic setup (ACP_SOLO_LANES in real use): 701-704 and 711 take their full type check alone, 701-703 also their
// whole slowest suite, and every lane with a tree its walk build; 9001 is another checkout whose plain tsc run is its full
// type check. The trees come from the lane cards (laneTrees) in real use; injected here: 701-704 in 801-804, and the
// lanes 711-717 with trees of their own (711 and 712 share 811).
const lanes = {main:'C:/main-repo', parent:'C:/lanes', fullTypes:['701','702','703','704','711'],
  suite:['701','702','703'], walkBuild:true, tsc:{9001:'D:/other-repo'}}
const TREES = new Map([['701',801],['702',802],['703',803],['704',804],['711',811],['712',811],['713',812],['714',813],
  ['715',814],['716',815],['717',816]])
const solo = (ticket,args,cwd,scripts,trees=TREES,config=lanes) => soloCapacity(ticket,args,cwd,scripts,trees,config)
const full = (ticket,argv,cwd,trees=TREES,config=lanes) => fullTypes(ticket,argv,cwd,trees,config)

const shell = process.platform === 'win32'
  ? join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : '/bin/bash'
const boundary = 4 * 1024 ** 3
// Exercise the RAM boundaries independently of the test host's disk.
const withMemory = (root, label, type, command, free, programs, gate) =>
  admit(root, label, type, command, free, programs, gate, {available: () => 100 * 1024 ** 3})

test('record each admitted build stage even on failure, preserving exit and error', async () => {
  const rows = [], log = (...args) => rows.push(args)
  for (const stage of ['compile', 'types', 'generate']) {
    assert.equal(await timedStage('build-' + stage, () => 1, log), 1)
  }
  await assert.rejects(timedStage('build-types', () => { throw Error('failed') }, log), /failed/)
  await timedStage('test:chat', () => 0, log)
  assert.deepEqual(rows.map(row => row[1]), ['compile','types','generate','types'])
  assert.ok(rows.every(([tag,,start,end]) => tag === '[landing-stage]' && start > 0 && end >= start))
})

function ledger(t, data) {
  const root = mkdtempSync(join(tmpdir(), 'shared gate '))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const dev = join(root, '.planning', 'workstreams', 'dev')
  mkdirSync(dev, {recursive:true})
  const file = join(dev, 'HEAVY-PAUSES.json')
  writeFileSync(file, JSON.stringify({ pauses: [], ...data }))
  return { root, load: () => JSON.parse(readFileSync(file)) }
}

test('solo capacity matches only configured lanes’ full original Scenarios sweeps and every lane’s detached walk build', () => {
  const scripts = {'test:scenarios':'vitest run --config vitest.scenarios.config.ts'}
  for (const [lane,tree] of Object.entries({701:801,702:802,703:803,704:804})) {
    const cwd='C:/lanes/acp-lane-'+tree, group='0123456789-mxr41dzp'
    const ticket={lane,label:lane+'-scenarios-'+group}
    const args=['bash','npm.cmd','run','test:scenarios','--','--no-cache','--allowOnly=false',
      '--maxWorkers=1','--testTimeout=240000','--reporter=default','--reporter=json']
    const output='.deploy-temp/'+lane+'-batch-'+group+'/scenarios.json'
    const original=[...args,'--outputFile.json='+output]
    const allowed=lane==='704' ? undefined : 'scenarios'
    assert.equal(solo(ticket,original,cwd,scripts),allowed)
    const detached=cwd+'/.deploy-temp/sweep-0123456789ab'
    const isolated=[...args,'--outputFile.json='+cwd+'/'+output]
    assert.equal(solo(ticket,isolated,detached,scripts),allowed)
    assert.equal(solo(ticket,isolated,detached+'0',scripts),undefined)
    assert.equal(solo(ticket,original,'C:/main-repo',scripts),undefined)
    assert.equal(solo({...ticket,label:ticket.label+'x'},original,cwd,scripts),undefined)
    for (const change of [{'test:scenarios':'echo bad'},{'pretest:scenarios':'echo bad'},{'posttest:scenarios':'echo bad'}])
      assert.equal(solo(ticket,original,cwd,{...scripts,...change}),undefined)
    for (const bad of [[...original,'--watch'],['bash','bash','-c',original.join(' ')],
      original.map(a=>a.replace('test:scenarios','test:scenarios:b')),original.map(a=>a.replace('Workers=1','Workers=2'))])
      assert.equal(solo(ticket,bad,cwd,scripts),undefined)
    const walk={lane,parent:'cccccccc-dddd-4eee-8fff-000000000000',label:lane+'-walk-build-0123456789-cccccccc'}
    const next=['node','--max-old-space-size=12288','node_modules/next/dist/bin/next','build','--experimental-build-mode']
    const stages=['--landing-build','bash','--walk-build',...next,'compile','--next-stage',...next,'generate']
    assert.equal(solo(walk,stages,cwd),'walk-build')
    assert.equal(solo({...walk,label:(lane==='703'?'702':'703')+walk.label.slice(3)},stages,cwd),undefined)
    for (const bad of [[...stages,'--watch'],stages.slice(1),stages.filter(a=>a!=='--walk-build'),
      stages.map(a=>a.replace('next/dist','fake/dist')),stages.slice(0,-1)])
      assert.equal(solo(walk,bad,cwd),undefined)
    assert.equal(solo({...walk,parent:undefined},stages,cwd),undefined)
    assert.equal(solo(walk,stages,detached),undefined)
    assert.equal(solo(walk,stages,'C:/main-repo'),undefined)
    // walkBuild as a list: only the listed lanes' walk builds run alone.
    assert.equal(solo(walk,stages,cwd,undefined,TREES,{...lanes,walkBuild:['703']}),lane==='703'?'walk-build':undefined)
  }
  const parent='cccccccc-dddd-4eee-8fff-000000000000'
  const next=['node','--max-old-space-size=12288','node_modules/next/dist/bin/next','build','--experimental-build-mode']
  const stages=['--landing-build','bash','--walk-build',...next,'compile','--next-stage',...next,'generate']
  // Every other lane's walk build qualifies from its own tree only; its whole sweep never does.
  // reuses the outer scripts map
  for (const [lane,tree] of Object.entries({711:811,712:811,713:812,714:813,715:814,716:815,717:816})) {
    const walk={lane,parent,label:lane+'-walk-build-0123456789-cccccccc'}
    assert.equal(solo(walk,stages,'C:/lanes/acp-lane-'+tree),'walk-build')
    assert.equal(solo(walk,stages,'C:/lanes/acp-lane-802'),undefined)
    const output='.deploy-temp/'+lane+'-batch-0123456789-mxr41dzp/scenarios.json'
    const sweep=['bash','npm.cmd','run','test:scenarios','--','--no-cache','--allowOnly=false','--maxWorkers=1',
      '--testTimeout=240000','--reporter=default','--reporter=json','--outputFile.json='+output]
    assert.equal(solo({lane,label:lane+'-scenarios-0123456789-mxr41dzp'},sweep,'C:/lanes/acp-lane-'+tree,scripts),undefined)
    // the same command on a suite lane does qualify, so the refusal above is the lane rule
    assert.equal(solo({lane:'702',label:'702-scenarios-0123456789-mxr41dzp'},
      sweep.map(x=>x.replace(lane+'-batch','702-batch')),'C:/lanes/acp-lane-802',scripts),'scenarios')
  }
  // A lane without a tree of its own, a real tree outside the list, or a missing label gets nothing.
  assert.equal(solo({lane:'799',parent,label:'799-walk-build-0123456789-cccccccc'},stages,'C:/lanes/acp-lane-799'),undefined)
  assert.equal(solo({lane:'798',parent,label:'798-walk-build-0123456789-cccccccc'},stages,'C:/lanes/acp-lane-899'),undefined)
  assert.equal(solo({lane:'702',parent},stages,'C:/lanes/acp-lane-802'),undefined)
  assert.equal(solo(undefined,stages,'C:/lanes/acp-lane-802'),undefined)
  // Without ACP_SOLO_LANES nothing runs alone, even in a lane's own tree.
  assert.equal(solo({lane:'703',parent,label:'703-walk-build-0123456789-cccccccc'},stages,'C:/lanes/acp-lane-803',
    undefined,TREES,{}),undefined)
})

test('a landing lane listed in suite runs its whole sweep solo in its landing tree only', () => {
  // The tree comes from the landing card (laneTrees); injected here as the cards hold it.
  const trees = new Map([['9101',821],['9102',822]]); trees.landing = ['9101']
  const config = {...lanes, suite:[...lanes.suite,'9101']}
  const scripts = {'test:scenarios':'vitest run --config vitest.scenarios.config.ts'}
  const sweep = lane => ['bash','npm.cmd','run','test:scenarios','--','--no-cache','--allowOnly=false','--maxWorkers=1',
    '--testTimeout=240000','--reporter=default','--reporter=json',
    '--outputFile.json=.deploy-temp/'+lane+'-batch-0123456789-mxr41dzp/scenarios.json']
  const ticket = lane => ({lane,label:lane+'-scenarios-0123456789-mxr41dzp'})
  assert.equal(solo(ticket('9101'),sweep('9101'),'C:/lanes/acp-lane-821',scripts,trees,config),'scenarios')
  // the same label in another tree, or another lane's label in its own tree, gets nothing
  assert.equal(solo(ticket('9101'),sweep('9101'),'C:/lanes/acp-lane-822',scripts,trees,config),undefined)
  assert.equal(solo(ticket('9102'),sweep('9102'),'C:/lanes/acp-lane-822',scripts,trees,config),undefined)
  assert.equal(solo({lane:'9101',label:'9102-scenarios-0123456789-mxr41dzp'},sweep('9101'),
    'C:/lanes/acp-lane-821',scripts,trees,config),undefined)
  // not listed in suite: nothing
  assert.equal(solo(ticket('9101'),sweep('9101'),'C:/lanes/acp-lane-821',scripts,trees,lanes),undefined)
})

test('solo capacity uses 4 GiB when possible and 2 GiB only on shortfall, never without a peak or with peers', async t => {
  const GiB=1024**3
  for (const type of ['test:scenarios','typescript','build-compile','build-generate']) {
    const capacity=type==='test:scenarios'?'scenarios':'walk-build'
    const need=type==='test:scenarios'?7588843520:1100
    const {root,load}=ledger(t,{peaks:{[type]:{bytes:1000,stopped:true},'test:a':{bytes:100}}})
    const gate={capacity,ready:()=>true,enter(){}}
    const attempt=(free,fn=assert.fail)=>withMemory(root,'solo',type,fn,()=>free,()=>'',gate)
    assert.equal(await attempt(need+2*GiB-1),75)
    assert.equal(load().last.refusal.shortfall,1)
    for (const extra of [2*GiB,4*GiB-1,4*GiB]) {
      assert.equal(await attempt(need+extra,async (_,stop)=>{
        assert.equal(stop,extra===4*GiB?4:2)
        assert.equal(load().active.stopGiB,stop)
        assert.equal(load().active.shared,false)
        assert.equal(load().active.need,need)
        assert.equal(await withMemory(root,'peer','test:a',assert.fail,()=>boundary*6),76)
        return 0
      }),0)
    }
    assert.equal(await withMemory(root,'peer','test:a',async ()=>{
      assert.equal(await attempt(boundary*6),76)
      return 0
    },()=>boundary*6),0)
    assert.equal(await withMemory(root,'regular',type,assert.fail,()=>need+4*GiB-1,()=>''),75)
    if (type!=='test:scenarios') {
      const empty=ledger(t,{peaks:{}})
      await assert.rejects(withMemory(empty.root,'empty',type,assert.fail,()=>boundary*6,()=>'',gate),/measured peak/)
    }
  }
})

test('only configured lanes’ pinned full type commands qualify for the solo reserve', () => {
  const id = 'eeeeeeee-ffff-4000-8111-222222222222', parent = 'cccccccc-dddd-4eee-8fff-000000000000'
  const file = '/c/main-repo/.deploy-temp/gate-' + id + '/next-16-typecheck.cjs'
  const next = ['node','--max-old-space-size=12288',file]
  for (const [lane,tree] of Object.entries({701:801,704:804,702:802,703:803,711:811})) {
    const cwd = 'C:\\lanes\\acp-lane-' + tree
    const ticket = {id,lane,parent,label:lane+'-types-0123456789-cccccccc'}
    assert.equal(full(ticket,next,cwd),true)
    assert.equal(full(ticket,[...next.slice(0,2),file.replace('/c/','C:/')],cwd),true)
    assert.equal(full(ticket,['node','--max-old-space-size=6144',file],cwd),true)
    assert.equal(full(ticket,['node','--max-old-space-size=5120',file,'--part','2/3'],cwd),true)
    assert.equal(full(ticket,[...next,'--part','4/3'],cwd),false)
    for (const heap of ['1024','16384','6144MB','']) {
      assert.equal(full(ticket,['node','--max-old-space-size='+heap,file],cwd),false)
    }
    // Without ACP_SOLO_LANES no lane qualifies.
    assert.equal(full(ticket,next,cwd,TREES,{}),false)
    for (const change of [{parent:undefined},{label:lane+'-split-0123456789'},
      {label:lane+'-types-test-cccccccc'},{lane:'705'},{id:parent}]) {
      assert.equal(full({...ticket,...change},next,cwd),false)
    }
    for (const args of [[...next,'--watch'],['bash','-c',next.join(' ')],
      ['npm.cmd','run','test:types','--',file],['node','heavy-tsc-changes.cjs'],
      ['npx.cmd','--no-install','tsc','--noEmit'],[...next.slice(0,2),'other/next-16-typecheck.cjs']]) {
      assert.equal(full(ticket,args,cwd),false)
    }
    assert.equal(full(ticket,next,'C:/main-repo'),false)
    assert.equal(full(undefined,next,cwd),false)
  }
  const engine = {id,lane:'9001',label:'9001-01a-0123456789-tsc'}
  const cwd = 'D:\\other-repo'
  const args = ['npx.cmd','--no-install','tsc','--noEmit']
  assert.equal(full(engine,args,cwd),true)
  assert.equal(full(engine,[...args,'--tsBuildInfoFile','.deploy-temp/9001-01a/green-a.tsbuildinfo'],cwd),true)
  for (const argv of [[...args,'--project','small'],[...args,'--watch'],[...args,'--noCheck'],
    ['npm.cmd','run','test:types'],['bash','-c',args.join(' ')],next]) {
    assert.equal(full(engine,argv,cwd),false)
  }
  assert.equal(full(engine,args,'C:/lanes/acp-lane-802'),false)
  // A lane with a tree that is not a full-type lane gets nothing, even in a full-type lane's tree.
  assert.equal(full({id,lane:'712',parent,label:'712-types-0123456789-cccccccc'},next,'C:\\lanes\\acp-lane-811'),false)
})

test('full types reserve measured need plus 2 GiB and exclude other jobs in both directions', async t => {
  for (const type of ['build-types','typescript']) {
    const {root,load} = ledger(t,{peaks:{[type]:{bytes:1000,stopped:true},'test:a':{bytes:100}}})
    const gate = {fullTypes:true, ready:()=>true, enter:()=>{}}
    const attempt = (free,execute=assert.fail) => withMemory(root,'full',type,execute,()=>free,()=>'',gate)
    const reserve = boundary / 2
    assert.equal(await attempt(reserve + 1099),75)
    assert.equal(load().last.refusal.shortfall,1)
    assert.equal(await attempt(reserve + 1100,async (observe,stop,stats)=>{
      assert.equal(stop,2)
      assert.equal(load().active.shared,false)
      assert.equal(load().active.need,1100)
      assert.equal(stats.minFreeBytes,null)
      assert.equal(await withMemory(root,'suite','test:a',assert.fail,()=>boundary*5),76)
      observe(2000)
      return 0
    }),0)
    assert.equal(load().last.stopGiB,2)
    assert.equal(load().last.typeMemory.sampleCount,0)
    assert.equal(await withMemory(root,'suite','test:a',async ()=>{
      assert.equal(await attempt(boundary*5),76)
      return 0
    },()=>boundary*5),0)
    assert.equal(await withMemory(root,'preflight',type,assert.fail,()=>reserve+2000,()=>''),75)
    assert.equal(load().last.stopGiB,4)
    assert.equal(load().last.typeMemory,undefined)
    const empty = ledger(t,{peaks:{}})
    await assert.rejects(withMemory(empty.root,'full',type,assert.fail,()=>boundary*5,()=>'',gate),/measured peak/)
  }
})

test('full types retain direct guard samples through a stop, with no second memory read',async () => {
  const reserve=boundary/2, stats={minFreeBytes:null,sampleCount:0,maxGapMs:0}
  const values=[reserve+1200,reserve,reserve+100,reserve-1]
  let reads=0
  const code=await run(shell,['bash','-c','sleep 7'],()=>values[reads++],50,undefined,2,undefined,stats)
  assert.equal(code,125)
  assert.equal(reads,4)
  assert.equal(stats.sampleCount,reads)
  assert.equal(stats.minFreeBytes,reserve-1)
  assert.ok(Date.parse(stats.minFreeAt)>0)
  assert.ok(stats.maxGapMs>=40)
})

test('a completed type check reports the lowest actual reading even when memory recovers',async () => {
  const reserve=boundary/2, stats={minFreeBytes:null,sampleCount:0,maxGapMs:0}
  let reads=0
  const code=await run(shell,['bash','-c','sleep 0.6'],()=>++reads===2?reserve:reserve+300,40,undefined,2,undefined,stats)
  assert.equal(code,0)
  assert.ok(reads>2)
  assert.equal(stats.sampleCount,reads)
  assert.equal(stats.minFreeBytes,reserve)
  assert.ok(stats.maxGapMs>0)
})

test('only measured named suites share, with the live floor plus every reserved peak', async t => {
  const peak = {bytes:1000}
  const {root,load} = ledger(t, {peaks:{
    'test:a':{...peak, stopped:true}, 'test:b':peak, 'test:c':peak,
    'test:e2e:window':peak, 'signed-in-walk':peak, build:peak, suite:peak,
  }})
  assert.equal(jobType(false,['npm.cmd','run','test:a','--','--maxWorkers=1']), 'test:a')
  assert.equal(jobType(false,['bash','-c','npm run test:a && next build']), 'build')
  assert.equal(jobType(false,['bash','-c','npm run test:a']), 'suite')
  const never = () => assert.fail('should have stayed queued')
  const free = () => boundary + 5000
  const result = await withMemory(root,'A','test:a',async sample => {
    sample(3000)
    for (const type of ['test:new','suite','build','signed-in-walk','signed-in-walk:next-start','test:e2e:window']) {
      assert.equal(await withMemory(root,'waiter',type,never,free), 76)
    }
    assert.equal(await withMemory(root,'B','test:b',never,() => boundary+2099), 76)
    const rc = await withMemory(root,'B','test:b',async (observe, stop) => {
      assert.equal(stop,4)
      assert.equal(load().peers[0].reserved,1100)
      assert.match(pauseAlert(root),/A stop 4.*B stop 4/)
      assert.equal(await withMemory(root,'C','test:c',never,() => boundary+3099), 76)
      observe(2000)
      return 125
    },() => boundary+2100)
    assert.equal(rc,125)
    assert.equal(load().active.label,'A')
    return 0
  },free)
  assert.equal(result,0)
  assert.equal(load().active,null)
  assert.deepEqual(load().peers,[])
  assert.equal(load().peaks['test:a'].bytes,3000)
  assert.equal(load().peaks['test:b'].stopped,true)
})

test('FIFO head retains exclusive or unmeasured turns and blocks legacy slots even with gaps', async t => {
  const {root,load} = ledger(t, {peaks:{'test:a':{bytes:1000}}})
  const queue = join(root,'queue')
  mkdirSync(queue)
  const ticket = (n,slot) => {
    const path = join(queue,String(n))
    writeFileSync(path,'')
    return queueGate(path,join(root,'slot-'+slot),'job'+n)
  }
  const first = ticket(1,1)
  let second = ticket(2,2)
  const free = () => boundary+5000
  const never = () => assert.fail('started out of turn')
  const enter = (type,gate,fn) => withMemory(root,type,type,fn,free,undefined,gate)
  mkdirSync(join(root,'slot-3'))
  assert.equal(await enter('test:a',first,never),76)
  rmSync(join(root,'slot-3'),{recursive:true})
  assert.equal(await enter('test:a',second,never),76)
  assert.equal(await enter('test:a',first,async () => {
    assert.equal(await enter('test:a',second,async () => 0),0)
    rmSync(join(root,'slot-2'),{recursive:true})
    second = ticket(2,2)
    assert.equal(await enter('build',second,never),76)
    const third = ticket(3,3)
    assert.equal(await enter('test:a',third,never),76)
    assert.ok(existsSync(join(queue,'2')))
    return 0
  }),0)
  rmSync(join(root,'slot-1'),{recursive:true})
  assert.equal(await enter('build',second,async () => {
    assert.equal(await enter('test:a',queueGate(join(queue,'3'),join(root,'slot-1'),'third'),never),76)
    return 76
  }),76)
  assert.match(readFileSync(join(queue,'2'),'utf8'),/^gate-held /)
  rmSync(join(root,'slot-2'),{recursive:true})
  const third = queueGate(join(queue,'3'),join(root,'slot-1'),'third')
  assert.equal(await enter('test:first-run',third,async () => {
    assert.equal(await enter('test:a',ticket(4,2),never),76)
    return 0
  }),0)
  assert.equal(load().active,null)
})

// --wait-until (change A): real queue tickets and gates. 8 GiB free: test:big and
// test:same need 6 + 4 GiB and wait; test:small needs 1 + 4 GiB and fits.
function passQueue(t) {
  const GiB = 1024 ** 3
  const {root,load} = ledger(t,{peaks:{'test:big':{bytes:6*GiB},'test:small':{bytes:GiB},'test:same':{bytes:6*GiB}}})
  const dir = join(root,'queue')
  mkdirSync(dir)
  const base = Date.now() - 6 * 60000 // within heavy-priority's breaker (BREAKER_MS)
  const add = (label,n) => {
    const name = (base+n*60000)+'000000-'+(101+n)
    writeFileSync(join(dir,name),label+' winpid='+(101+n)+' start='+new Date(base+n*60000).toISOString()+' v=3\n')
    return name
  }
  const marker = name => join(root,'.deploy-temp/managed-work/waiting',name+'.json')
  const attempt = (name,label,type,{slot=1,wait,execute=()=>assert.fail(label+' started out of turn'),free=8*GiB}={}) =>
    admit(root,label,type,execute,()=>free,()=>'',queueGate(join(dir,name),join(root,'slot-'+slot),'job '+label,root),
      {available:()=>100*GiB},undefined,wait)
  const minute = () => ({until:Date.now()+60000})
  // Two real unmerged lane refs with cards (711: 3 checks left, 712: 1) and a landing round.
  const rank = () => {
    const git = (...args) => require('node:child_process').execFileSync('git',['-c','core.hooksPath=disabled-hooks',
      '-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],
      {cwd:root,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
    git('init','-q','-b','dev')
    git('commit','--allow-empty','-qm','base')
    git('symbolic-ref','HEAD','refs/heads/711-sample')
    git('commit','--allow-empty','-qm','work')
    const sha = git('rev-parse','HEAD')
    git('worktree','add','-qb','712-sample',join(root,'second'),sha)
    const lanes = join(root,'.planning/workstreams/dev/lanes')
    mkdirSync(lanes,{recursive:true})
    for (const [lane,beforeLanding,tree] of [['711',['sweep','types','walk'],root],['712',['Jobs'],join(root,'second')]])
      writeFileSync(join(lanes,lane+'.json'),JSON.stringify({lane,sha,tree,time:new Date().toISOString(),beforeLanding,
        beforeRelease:['output']}))
    mkdirSync(join(root,'.deploy-temp'),{recursive:true})
    writeFileSync(join(root,'.deploy-temp/round-state.json'),JSON.stringify({landing:{711:{started:1},712:{started:1}}}))
  }
  return {root,load,dir,add,marker,attempt,minute,rank}
}

test('--wait-until: a smaller job that fits passes a far waiter; a waiter that is not smaller, or no waiter, is not passed', async t => {
  const {root,load,dir,add,marker,attempt,minute} = passQueue(t)
  const far = add('724-big',0), small = add('723-small',1), same = add('723-same',2)
  assert.equal(await attempt(far,'724-big','test:big',{wait:minute()}),76)
  assert.equal(JSON.parse(readFileSync(marker(far),'utf8')).need,6*1024**3)
  assert.equal(nearestTicket(dir,root),undefined) // no landing round: no lane is nearest
  assert.equal(await attempt(small,'723-small','test:small',{execute:async () => {
    assert.equal(load().active.label,'723-small')
    assert.match(readFileSync(join(dir,small),'utf8'),/^gate-held /)
    // The waiter still waits beside it, and a job of the waiter's size cannot pass it.
    assert.equal(await attempt(far,'724-big','test:big',{slot:2,wait:minute()}),76)
    assert.ok(existsSync(marker(far)))
    assert.equal(await attempt(same,'723-same','test:same',{slot:2}),76)
    return 0
  }}),0)
  rmSync(join(dir,small)) // gate-slot.sh releases the ticket and the slot at exit
  rmSync(join(root,'slot-1'),{recursive:true})
  // A later ticket with no memory-wait marker holds a small job back for its first minute only: it starts after the waiter
  // ahead of it anyway. WAS: it blocked every pass behind it for good.
  assert.ok(existsSync(marker(same)))
  rmSync(marker(same))
  const fresh = add('723-same',6), behind = add('723-small',7)
  assert.equal(await attempt(behind,'723-small','test:small'),76)
  rmSync(join(dir,fresh))
  assert.equal(await attempt(behind,'723-small','test:small',{execute:async () => 0}),0)
  rmSync(join(dir,behind))
  rmSync(join(root,'slot-1'),{recursive:true})
  rmSync(join(dir,same))
  const next = add('633-small',3)
  const row = JSON.parse(readFileSync(marker(far),'utf8'))
  for (const change of [{at:Date.now()-120000},{until:Date.now()-1},{need:0},{ticket:small}]) {
    writeFileSync(marker(far),JSON.stringify({...row,...change}))
    assert.equal(await attempt(next,'723-small','test:small'),76,JSON.stringify(change))
  }
  rmSync(marker(far))
  assert.equal(await attempt(next,'723-small','test:small'),76)
  writeFileSync(marker(far),JSON.stringify({...row,at:Date.now()}))
  assert.equal(await attempt(next,'723-small','test:small',{execute:async () => 0}),0)
})

test('--wait-until: a smaller job never passes the nearest lane while that lane would fit or a measured job runs, even when it is the oldest ticket', async t => {
  const {root,dir,add,marker,attempt,minute,rank} = passQueue(t)
  const room = 10 * 1024 ** 3 // test:big needs 6 GiB + its 4 GiB reserve: it fits in 10 GiB free, not in 8
  rank()
  const nearest = add('711-big',0), small = add('723-small',1)
  // queueOrder alone cannot show it (the nearest lane is already first); the probe can.
  assert.deepEqual(queueOrder(dir,root),[nearest,small])
  assert.equal(nearestTicket(dir,root),nearest)
  assert.equal(await attempt(nearest,'711-big','test:big',{wait:minute()}),76)
  assert.ok(existsSync(marker(nearest)))
  assert.equal(JSON.parse(readFileSync(marker(nearest),'utf8')).reserveGiB,4)
  assert.equal(await attempt(small,'723-small','test:small',{free:room}),76)
  assert.equal(await attempt(small,'723-small','test:small',{free:room,wait:minute()}),76)
  const decisions = []
  assert.equal(await admit(root,'723-small','test:small',assert.fail,()=>room,()=>'',
    queueGate(join(dir,small),join(root,'slot-1'),'job',root,d=>decisions.push(d)),{available:()=>100*1024**3},undefined,
    {until:Date.now()-1}),75)
  assert.match(decisions[0].reason,/^723-small is queued behind the nearest lane 711-big; --wait-until \S+ passed$/)
  assert.equal(decisions[0].resource,'queue')
  // acp.29: nothing measured runs and the nearest lane cannot fit in 8 GiB: the next ticket that fits runs.
  // While it runs no other ticket passes the nearest lane; once it ends the nearest lane, still first, has the next chance.
  const later = add('723-small',2)
  assert.equal(await attempt(small,'723-small','test:small',{execute:async () => {
    assert.equal(await attempt(later,'723-small','test:small',{slot:2}),76)
    return 0
  }}),0)
  rmSync(join(dir,small)) // gate-slot.sh releases the ticket and the slot at exit
  rmSync(join(root,'slot-1'),{recursive:true})
  assert.ok(existsSync(marker(nearest)))
  assert.equal(await attempt(later,'723-small','test:small',{free:room}),76)
  assert.equal(await attempt(nearest,'711-big','test:big',{free:room,wait:minute(),execute:async () => 0}),0)
  // A nearest lane promoted past a far waiter blocks the pass the same way while it would fit.
  for (const name of [nearest,later]) rmSync(join(dir,name))
  rmSync(join(root,'slot-1'),{recursive:true})
  const far = add('724-big',3), promoted = add('712-big',4), last = add('723-small',5)
  assert.deepEqual(queueOrder(dir,root),[promoted,far,last])
  assert.equal(await attempt(promoted,'712-big','test:big',{wait:minute()}),76)
  assert.equal(await attempt(far,'724-big','test:big',{wait:minute()}),76)
  assert.ok(existsSync(marker(far)))
  assert.equal(await attempt(last,'723-small','test:small',{free:room}),76)
  rmSync(join(dir,promoted))
  rmSync(marker(promoted))
  assert.equal(await attempt(last,'723-small','test:small',{free:room,execute:async () => 0}),0)
})

test('the nearest-lane probe copies the queue under the work folder and removes copies a killed run left', async t => {
  const {root,dir,add} = passQueue(t)
  add('724-big',0)
  const parent = join(root,'.deploy-temp/managed-work/nearest')
  mkdirSync(parent,{recursive:true})
  const ended = spawn(process.execPath,['-e',''],{stdio:'ignore',windowsHide:true})
  await new Promise(resolve => ended.once('exit',resolve))
  const leftover = name => { mkdirSync(join(parent,name)); writeFileSync(join(parent,name,'x'),''); return join(parent,name) }
  const dead = leftover(ended.pid+'-dead'), old = leftover(process.pid+'-old'), fresh = leftover(process.pid+'-fresh')
  const stamp = new Date(Date.now() - 11 * 60000)
  require('node:fs').utimesSync(old, stamp, stamp)
  assert.equal(nearestTicket(dir,root),undefined)
  assert.deepEqual([existsSync(dead),existsSync(old),existsSync(fresh)],[false,false,true])
  assert.deepEqual(require('node:fs').readdirSync(parent),[process.pid+'-fresh'])
})

test('--wait-until: an unaccounted slot or an unreadable ticket ahead is no pass; the passer keeps waiting, the error logged once', async t => {
  const {root,load,dir,add,attempt,minute} = passQueue(t)
  const far = add('724-big',0), odd = add('723-odd',1), small = add('723-small',2)
  rmSync(join(dir,odd))
  assert.equal(await attempt(far,'724-big','test:big',{wait:minute()}),76)
  // A slot no running job accounts for: no pass.
  mkdirSync(join(root,'slot-3'))
  writeFileSync(join(root,'slot-3','owner'),'ghost pid=1 winpid=1 job=00000000-0000-4000-8000-000000000000\n')
  assert.equal(await attempt(small,'723-small','test:small'),76)
  rmSync(join(root,'slot-3'),{recursive:true})
  // A ticket ahead that cannot be read (a folder: EISDIR) is no pass, never a failed job, with or without a wait.
  mkdirSync(join(dir,odd))
  const lines = []
  t.mock.method(console,'error',(...args) => lines.push(args.join(' ')))
  assert.equal(await attempt(small,'723-small','test:small'),76)
  assert.equal(await attempt(small,'723-small','test:small',{wait:minute()}),76)
  const failed = () => lines.filter(line => /^gate-slot: pass check failed, no pass this time: .*EISDIR/.test(line))
  assert.equal(failed().length,1,lines.join('\n'))
  assert.equal(load().last,undefined)
  rmSync(join(dir,odd),{recursive:true})
  // A head whose queue cannot be read (a folder before it) cannot show it is the head: it waits as well.
  const first = add('720-odd',-1)
  rmSync(join(dir,first))
  mkdirSync(join(dir,first))
  assert.equal(await attempt(far,'724-big','test:big',{wait:minute()}),76)
  assert.equal(failed().length,2)
  rmSync(join(dir,first),{recursive:true})
  assert.equal(await attempt(small,'723-small','test:small',{execute:async () => 0}),0)
})

test('--wait-until: a bad time, a time over 12 hours ahead, or a --restartable helper exits 2 with the reason, before any queue work', async t => {
  const { main } = require('./heavy-run.cjs')
  const lines = []
  t.mock.method(console, 'error', (...args) => lines.push(args.join(' ')))
  const at = ms => new Date(Date.now() + ms).toISOString()
  assert.equal(await main(['--wait-until=' + at(13 * 3600000), shell, '-c', 'exit 9']), 2)
  assert.match(lines.at(-1), /^gate-slot: --wait-until \S+ is more than 12 hours ahead; the latest is \S+Z$/)
  assert.equal(await main(['--wait-until=soon', shell, '-c', 'exit 9']), 2)
  assert.match(lines.at(-1), /^gate-slot: --wait-until needs an ISO time with a zone/)
  assert.equal(await main(['--wait-until=' + at(3600000), '--restartable', '1', shell, '-c', 'exit 9']), 2)
  assert.equal(lines.at(-1), 'gate-slot: --wait-until is for queued heavy jobs, not --restartable helpers')
  assert.equal(lines.length, 3)
})

test('separate processes cannot spend the same memory or overwrite a surviving peer', {timeout:15000}, async t => {
  const {root,load} = ledger(t,{peaks:{'test:a':{bytes:1000},'test:b':{bytes:1000},'test:c':{bytes:1000}}})
  const child = name => {
    const proc = spawn(process.execPath,['-e',[
      "const [modulePath, root, name] = process.argv.slice(1)",
      "require(modulePath).withMemory(root,name,'test:'+name,async sample=>{",
      "  sample(2000); process.send('running')",
      "  return await new Promise(resolve=>process.once('message',resolve))",
      "},()=>4*1024**3+2000,undefined,undefined,{available:()=>100*1024**3}).then(code=>{process.send(code);process.disconnect()})"
    ].join('\n'),require.resolve('./heavy-memory.cjs'),root,name],{stdio:['ignore','ignore','inherit','ipc']})
    t.after(() => { if (proc.exitCode === null) proc.kill() })
    const exited = new Promise(resolve => proc.once('exit',resolve))
    const reply = new Promise(resolve => proc.once('message',resolve))
    return {proc,exited,reply}
  }
  const jobs = ['a','b','c'].map(child)
  const replies = await Promise.all(jobs.map(j => j.reply))
  assert.deepEqual(replies.sort(),[76,'running','running'])
  const {active,peers} = load()
  const first = jobs.find(j => j.proc.pid === active.pid)
  first.proc.send(0)
  assert.equal(await first.exited,0)
  assert.equal(load().active.id,peers[0].id)
  const survivor = jobs.find(j => j.proc.pid === peers[0].pid)
  survivor.proc.send(0)
  assert.equal(await survivor.exited,0)
  assert.equal(load().peaks[active.type].bytes,2000)
  assert.equal(load().peaks[peers[0].type].bytes,2000)
  assert.equal(load().active,null)
})

test('reports detect orphan pauses without flagging live secondary holders', t => {
  const {root} = ledger(t, {
    active:{pid:-1,id:'old'}, peers:[{pid:process.pid,id:'live',label:'B',stopGiB:4}],
    pauses:[{job:'old',what:'repair',by:'A'},{job:'live',what:'still paused',by:'B'}]
  })
  assert.equal(pauseAlert(root),'B stop 4 GiB | RESUME REQUIRED repair (A ended)')
})

test('only an explicitly selected signed-in walk shell selects the walk measurement', () => {
  const flag = '--signed-in-walk'
  const interactive = ['bash', '--noprofile', '--norc', '-i']
  assert.equal(launch([flag, shell, ...interactive]).signedInWalk, true)
  assert.equal(launch([flag, shell, ...interactive]).nextStart, false)
  const prod = launch([flag, shell, '--next-start', ...interactive])
  assert.equal(prod.signedInWalk, true)
  assert.equal(prod.nextStart, true)
  assert.deepEqual(prod.stages, [interactive])
  assert.equal(launch([shell, '--next-start', ...interactive]).nextStart, false)
  assert.throws(() => launch([flag, shell, '--other-profile', ...interactive]), /only with bash/)
  assert.equal(launch([shell, ...interactive]).signedInWalk, false)
  for (const command of [['npm', 'test'], ['node', 'next', 'build']]) {
    assert.equal(launch([shell, ...command, flag]).signedInWalk, false)
    assert.throws(() => launch([flag, shell, ...command]), /only with bash/)
    assert.throws(() => launch([flag, shell, '--next-start', ...command]), /only with bash/)
  }
})

test('next start uses a documented fallback until measured and retains every prior walk profile', async t => {
  const type = 'signed-in-walk:next-start'
  const baseline = 13330804736
  const reserve = 2 * 1024 ** 3
  const historical = {
    'signed-in-walk': {bytes:13751357440, stopped:true, label:'713-walk'},
    'signed-in-walk:714-webpack': {bytes:14090854400, stopped:false},
    'test:a': {bytes:1000},
  }
  const prior = [{change:'previous profile'}]
  const {root,load} = ledger(t, {peaks:historical, walkProfileChanges:prior})
  const never = () => assert.fail('walk must stay queued or fail admission')
  const walk = (bytes, fn = never) => withMemory(root,'713',type,fn,() => bytes,() => 'fixture')
  assert.equal(await walk(baseline + reserve - 1),75)
  assert.deepEqual(load().peaks,historical)
  assert.deepEqual(load().walkProfileChanges,prior)
  assert.equal(await walk(baseline + reserve, async (sample,stop) => {
    assert.equal(stop,2)
    assert.equal(load().active.shared,false)
    assert.equal(await withMemory(root,'suite','test:a',never,() => boundary*5),76)
    sample(10000)
    return 125
  }),125)
  const {walkProfileChanges,peaks} = load()
  assert.deepEqual(walkProfileChanges[0],prior[0])
  assert.equal(walkProfileChanges[1].baseline.label,'example-dev-ui-0123456789')
  assert.equal(walkProfileChanges[1].baseline.bytes,baseline)
  assert.deepEqual(peaks,{...historical,[type]:{bytes:10000,stopped:true,label:'713',time:peaks[type].time}})
  assert.equal(await walk(reserve + 10999),75)
  assert.equal(await walk(reserve + 11000,async sample => { sample(8000); return 0 }),0)
  assert.equal(await walk(reserve + 8000,async () => 0),0)
  assert.equal(load().last.need,8000)
  assert.deepEqual(load().walkProfileChanges,walkProfileChanges)
})

test('a later landing stage never waits: its shortfall is a refusal at once, even under --wait-until', async t => {
  const { runStages } = require('./heavy-run.cjs')
  const GiB = 1024 ** 3
  const {root,load} = ledger(t,{peaks:{'build-compile':{bytes:100},'build-types':{bytes:200}}})
  const gate = {name:'1797354600000000000-6060', ready:()=>true, enter(){}}
  const marker = join(root,'.deploy-temp/managed-work/waiting',gate.name+'.json')
  const stages = (free, start) => runStages({root, label:'701-split-0123456789', stages:[['compile'],['types']],
    types:['build-compile','build-types'], gate, wait:{until:Date.now()+60000}, free, disk:{available:()=>100*GiB}, start})
  // 4 GiB + 100 bytes free: the compile stage (100) runs; the type check (200) is 100 bytes short and refused at once.
  let ran = 0
  assert.equal(await stages(() => 4*GiB+100, async () => { ran++; return 0 }), 75)
  assert.equal(ran, 1)
  assert.equal(load().last.label, '701-split-types-0123456789')
  assert.equal(load().last.refusal.resource, 'ram')
  assert.doesNotMatch(load().last.refusal.reason, /wait-until/)
  assert.equal(existsSync(marker), false)
  // The first stage itself still waits for memory.
  assert.equal(await stages(() => 4*GiB+99, () => assert.fail('started')), 76)
  assert.equal(existsSync(marker), true)
})

// Measured: a landing's walk build got its slot for the 1.5 GiB preflight and was refused 0.63 GiB short of the compile.
test('a walk build waits at its first stage until its biggest stage fits', async t => {
  const { runStages } = require('./heavy-run.cjs')
  const GiB = 1024 ** 3
  const {root,load} = ledger(t,{peaks:{typescript:{bytes:GiB},'build-compile':{bytes:6*GiB},'build-generate':{bytes:GiB}}})
  const gate = {name:'1797354600000000000-6161', capacity:'walk-build', ready:()=>true, enter(){}}
  const marker = join(root,'.deploy-temp/managed-work/waiting',gate.name+'.json')
  const ran = [], build = (free, until = Date.now()+60000) => runStages({root, label:'9900-walk-build-0123456789', stages:[['node','scripts/heavy-tsc-changes.cjs'],['compile'],['generate']],
    types:['typescript','build-compile','build-generate'], gate, wait:{until}, free:()=>(typeof free === 'function' ? free() : free)*GiB, disk:{available:()=>100*GiB},
    pollMs:1, start: async stage => { ran.push(stage[0]); return 0 }})
  assert.equal(await build(7.5), 76)
  assert.deepEqual(ran, [])
  assert.ok(JSON.parse(readFileSync(marker,'utf8')).need >= 6*GiB)
  assert.equal(await build(9), 0)
  assert.deepEqual(ran, ['node','compile','generate'])
  assert.equal(load().last.label, '9900-walk-build-generate-0123456789')
  // Memory shrinks during the preflight. The compile keeps the turn and starts when it fits again.
  ran.length = 0
  let looks = 0
  assert.equal(await build(() => ran.length === 1 && ++looks < 20 ? 7.9 : 9), 0)
  assert.ok(looks >= 20)
  assert.deepEqual(ran, ['node','compile','generate'])
  // It never holds the turn past the ticket's own time: then the refusal of before.
  ran.length = 0
  const soon = Date.now() + 1500
  assert.equal(await build(() => ran.length === 1 ? 7.9 : 9, soon), 75)
  assert.ok(Date.now() >= soon)
  assert.deepEqual(ran, ['node'])
  assert.equal(load().last.refusal.resource, 'ram')
})

// Measured: a compile held its turn 14 minutes, saw its memory free, measured 13 MB short a moment later and gave up; the whole build
// with its type check began again.
test('acp.64: a walk build that holds its turn goes on while the gap is under 0.1 GiB or shrinks, to its --wait-until at the latest', async t => {
  const { runStages } = require('./heavy-run.cjs')
  const GiB = 1024 ** 3, MINUTE = 60000
  // The generate stage is the biggest: the turn is let in for it, so the compile needs 6 + 2 GiB though its own need is 1 + 2.
  const {root,load} = ledger(t,{peaks:{typescript:{bytes:GiB},'build-compile':{bytes:GiB},'build-generate':{bytes:6*GiB}}})
  const gate = {name:'1797354600000000000-6262', capacity:'walk-build', ready:()=>true, enter(){}}
  const real = Date.now.bind(Date)
  let later = 0
  t.mock.method(Date,'now',()=>real()+later)
  // free(look) is asked while the compile stage waits; past jumps the clock past the half hour of the hold (or further) at that look.
  const build = async (free, {past, jump = 31*MINUTE} = {}) => {
    const ran = []
    let looks = 0
    later = 0
    const code = await runStages({root, label:'9900-walk-build-0123456789', stages:[['node','scripts/heavy-tsc-changes.cjs'],['compile'],['generate']],
      types:['typescript','build-compile','build-generate'], gate, wait:{until:Date.now()+120*MINUTE}, disk:{available:()=>100*GiB}, pollMs:1,
      free:()=>{ if (ran.length !== 1) return 9*GiB; if (++looks === past) later += jump; return free(looks)*GiB },
      start: async stage => { ran.push(stage[0]); return 0 }})
    return {code, ran:ran.length, looks}
  }
  // The incident: the wait's own look says it fits, the admission measures a little less a moment later.
  assert.equal((await build(n => n < 12 ? 7.95 : 9)).code, 0)
  // Past the half hour, a gap under 0.1 GiB still waits.
  let got = await build(n => n < 30 ? 7.95 : 9, {past:5})
  assert.deepEqual([got.code, got.ran], [0, 3])
  assert.ok(got.looks >= 30)
  // And so does a bigger gap that shrinks.
  got = await build(n => Math.min(9, 6 + n*0.05), {past:5})
  assert.deepEqual([got.code, got.ran], [0, 3])
  // A big gap that stands still ends at the half hour, as before.
  got = await build(n => n < 200 ? 6 : 9, {past:5})
  assert.deepEqual([got.code, got.ran], [75, 1])
  assert.equal(load().last.refusal.resource, 'ram')
  // Nothing holds the turn past the --wait-until of the ticket.
  got = await build(n => n < 200 ? 7.95 : 9, {past:5, jump:180*MINUTE})
  assert.deepEqual([got.code, got.ran], [75, 1])
})

// Measured: both lines of a landing list waited 45 minutes behind a signed-in walk of 53 and ended "never started".
test('acp.64: behind a job nothing runs beside, a job of a list waits past its own --wait-until, to the end of the list at the latest', async t => {
  const GiB = 1024 ** 3
  const {root,load} = ledger(t,{peaks:{'test:a':{bytes:GiB}}})
  const file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  const walk = on => writeFileSync(file,JSON.stringify({...load(), active:on ? {id:'walk', pid:process.pid, label:'walk', type:'signed-in-walk:next-start',
    startedAt:new Date().toISOString(), need:GiB, shared:false} : null}))
  const gate = {name:'1797354600000000000-6363', ready:()=>true, enter(){}}
  const attempt = (wait, free = 20) => admit(root,'a','test:a',async()=>0,()=>free*GiB,()=>'',gate,{available:()=>100*GiB},undefined,wait)
  const over = () => Date.now()-1, list = () => Date.now()+3600000
  walk(true)
  assert.equal(await attempt({until:over()}), 75, 'a job of no list ends at its own time, as before')
  assert.equal(await attempt({until:over(), list:list()}), 76)
  // The walk ends: its own time began again with it, so a moment short of memory is a wait, not the end.
  walk(false)
  assert.equal(await attempt({until:over(), list:list()}, 1), 76)
  assert.equal(await attempt({until:over(), list:list()}), 0)
  walk(true)
  assert.equal(await attempt({until:over(), list:over()}), 75)
})

// Measured: a landing's build ran in another tree than its card names, so without the solo capacity. Its small type check got in
// beside the landing sweep; the compile then found the sweep still running and threw, and the turn was lost.
test('a build takes its turn only when the job in the other slot has ended, died, or its own time is over', async t => {
  const { runStages } = require('./heavy-run.cjs')
  const GiB = 1024 ** 3
  const {root,load} = ledger(t,{peaks:{typescript:{bytes:GiB},'test:sweep':{bytes:GiB},'build-compile':{bytes:GiB},'build-generate':{bytes:GiB}}})
  const queue = join(root,'queue'), ticket = join(queue,'1'), file = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  mkdirSync(queue)
  const ran = []
  const build = (until = Date.now()+60000) => {
    writeFileSync(ticket,'')
    return runStages({root, label:'9900-walk-build-0123456789', stages:[['node','scripts/heavy-tsc-changes.cjs'],['compile'],['generate']],
      types:['typescript','build-compile','build-generate'], gate:queueGate(ticket,join(root,'slot-2'),'job build',root), wait:{until},
      free:()=>12*GiB, disk:{available:()=>100*GiB}, start: async stage => { ran.push(stage[0]); return 0 }})
  }
  const holder = pid => {
    mkdirSync(join(root,'slot-1'))
    writeFileSync(join(root,'slot-1','owner'),'sweep winpid=1 job=sweep\n')
    writeFileSync(file,JSON.stringify({...load(),active:{id:'sweep',pid,label:'9900-sweep',type:'test:sweep',
      startedAt:new Date().toISOString(),need:GiB,shared:true,slot:'slot-1'}}))
  }
  const leave = slot => rmSync(join(root,slot),{recursive:true})
  // It runs on: the build waits, starts nothing, and keeps its place at the head.
  holder(process.pid)
  assert.equal(await build(),76)
  assert.equal(existsSync(join(root,'slot-2')),false)
  // Its own time is over (--wait-hours): refused with the reason.
  assert.equal(await build(Date.now()-1),75)
  assert.match(load().last.refusal.reason,/waits for 1 running job it cannot share with; --wait-until .* passed/)
  assert.deepEqual(ran,[])
  // It ends: every stage runs under the one turn.
  writeFileSync(file,JSON.stringify({...load(),active:null}))
  leave('slot-1')
  assert.equal(await build(),0)
  assert.deepEqual(ran.splice(0),['node','compile','generate'])
  leave('slot-2')
  // It dies: its slot stands until the queue takes it back (gate-slot.sh reclaim_dead), then the build runs.
  holder(require('node:child_process').spawnSync(process.execPath,['-e',''],{windowsHide:true}).pid)
  assert.equal(await build(),76)
  leave('slot-1')
  assert.equal(await build(),0)
  assert.deepEqual(ran,['node','compile','generate'])
})

// Measured: test:kb booked 4.78 GiB at the head and stood still in 7.4 GiB free; one worker is measured at 2.05.
test('measured: a vitest job short of memory runs with one worker when its measured one-worker peak fits', async t => {
  const { runStages, oneWorker } = require('./heavy-run.cjs')
  const { jobType } = require('./heavy-memory.cjs')
  const GiB = 1024 ** 3, lines = []
  t.mock.method(console, 'error', line => lines.push(String(line)))
  const tree = mkdtempSync(join(tmpdir(), 'one-worker-')), before = process.cwd()
  t.after(() => { process.chdir(before); rmSync(tree, { recursive: true, force: true }) })
  writeFileSync(join(tree,'package.json'), JSON.stringify({ scripts: { 'test:kb': 'vitest run --config vitest.kb.config.ts',
    'test:kb:e2e': 'playwright test', 'test:mix': 'node a.mjs && vitest run --config vitest.mix.config.ts' } }))
  process.chdir(tree)
  const npm = ['npm.cmd','run','test:kb'], direct = name => ['npx.cmd','vitest','run','--config','vitest.' + name + '.config.ts']
  const part = [...direct('drafts'),'src/a.test.ts','--reporter=json']
  const go = async (stage, peaks, free, { code = 0, used = GiB, peer, gate, until } = {}) => {
    const { root, load } = ledger(t, { peaks: Object.fromEntries(Object.entries(peaks).map(([key, p]) => [key, { label: key, ...(typeof p === 'number' ? { bytes: p*GiB } : p) }])) })
    let ran, seen
    // busy: the real processor made the leg with a gate wait on a full PC (need NaN, three times in one night)
    const run = () => runStages({ root, label: 'one', stages: [stage], types: [jobType(false, stage)], gate, wait: { until, busy: async () => 0 }, free: () => free*GiB,
      disk: { available: () => 100*GiB }, start: (args, observe) => { ran = args; seen = [load().active, ...(load().peers ?? [])].findLast(job => job?.label === 'one'); observe(used); return code } })
    const exit = peer ? await withMemory(root,'peer','test:peer',run,() => 40*GiB,() => '',undefined,{ available: () => 100*GiB }) : await run()
    return { ran, exit, need: seen?.need / GiB, load }
  }
  const kb = { 'test:kb': 5, 'test:kb@workers1': 2, 'test:peer': 3 }
  lines.length = 0
  const fits = await go(npm, kb, 7.4)
  assert.deepEqual(fits.ran, [...npm,'--','--maxWorkers=1'])
  assert.equal(fits.need, 2, 'books the one-worker peak')
  assert.equal(lines.filter(line => /one worker/.test(line)).length, 1, lines.join('|'))
  assert.match(lines.find(line => /one worker/.test(line)), /one: runs with one worker .*needs 2\.00 GiB.*5\.00/)
  assert.equal(fits.load().peaks['test:kb@workers1'].bytes, GiB, 'recorded under the one-worker key')
  assert.equal(fits.load().peaks['test:kb'].bytes, 5*GiB, 'the default peak is not touched')
  assert.equal(fits.load().runs['test:kb'], undefined)
  assert.equal(fits.load().runs['test:kb@workers1'].length, 1)
  // Enough for the default run: today's run, unchanged.
  const wide = await go(npm, kb, 9)
  assert.deepEqual([wide.ran, wide.need], [npm, 5])
  assert.equal(wide.load().peaks['test:kb'].bytes, GiB)
  // Never over the memory: one worker does not fit either, beside the 4 GiB reserve or a running job's booking.
  assert.deepEqual([(await go(npm, kb, 5.9)).exit, (await go(npm, kb, 5.9)).ran], [75, undefined])
  assert.deepEqual([(await go(npm, kb, 6)).exit, (await go(npm, kb, 6)).need], [0, 2])
  assert.equal((await go(npm, kb, 8.9, { peer: true, gate: { name: '1797354600000000000-6061', ready: () => true, enter() {} } })).ran, undefined, '2 + 3 booked + 4')
  assert.equal((await go(npm, kb, 9, { peer: true, gate: { name: '1797354600000000000-6061', ready: () => true, enter() {} } })).need, 2)
  // No trusted one-worker measurement: today's refusal or wait.
  assert.equal((await go(npm, { 'test:kb': 5 }, 7.4)).ran, undefined)
  for (const lower of [{ stopped: true }, { oom: true }])
    assert.equal((await go(npm, { 'test:kb': 5, 'test:kb@workers1': { bytes: 2*GiB, ...lower } }, 7.4)).ran, undefined)
  // The other forms: a whole config with no script (its bare key), and some files of one, with and without a set of its own.
  const drafts = { 'vitest:drafts@default': 5, 'vitest:drafts': 2 }
  const whole = await go(direct('drafts'), drafts, 7)
  assert.deepEqual([whole.ran, whole.need], [[...direct('drafts'),'--maxWorkers=1'], 2])
  assert.equal(whole.load().peaks['vitest:drafts'].bytes, GiB)
  const some = await go(part, drafts, 7)
  assert.deepEqual([some.ran, some.need], [[...part,'--maxWorkers=1'], 2])
  assert.equal(some.load().peaks['suite@of-drafts'].sets['w1-0'].bytes, GiB, 'its set is the one-worker one')
  assert.equal((await go(part, { 'vitest:drafts@default': 5 }, 7)).ran, undefined)
  const stopped = { bytes: 5*GiB, sets: { 'w1-0': { bytes: GiB, stopped: true, workers: 1, files: 1 } } }
  assert.equal((await go(part, { 'vitest:drafts@default': 5, 'suite@of-drafts': stopped }, 7)).ran, undefined, 'a stopped set is a lower bound')
  // Its own worker count, a script that is not one vitest run, a build: never changed.
  assert.equal(oneWorker('test:kb', [...npm,'--','--maxWorkers=4']), undefined)
  assert.deepEqual(oneWorker('test:kb', [...npm,'--','--reporter=json']).args, [...npm,'--','--reporter=json','--maxWorkers=1'])
  assert.deepEqual(oneWorker('test:kb', direct('kb')).args, [...direct('kb'),'--maxWorkers=1'])
  for (const other of [['npm','run','test:kb:e2e'],['npm','run','test:mix'],['npm','run','test:none'],['npm','--prefix','service-a','test'],
    ['npx','next','build'],['npx','tsc','--noEmit'],[...direct('drafts'),'--pool=forks'],['node','--test','a.test.mjs']])
    assert.equal(oneWorker(jobType(false, other), other), undefined, other.join(' '))
})

test('only explicit walk preparation can omit types from a multi-stage reservation', () => {
  const command = ['--landing-build',shell,'next','build','--experimental-build-mode','compile',
    '--next-stage','node','next-16-typecheck.cjs','--next-stage','next','build','--experimental-build-mode','generate']
  assert.equal(launch(command).stages.length,3)
  const app = command.map(x => x === 'next' ? 'node_modules/next/dist/bin/next' : x)
  assert.deepEqual(launch(app).stages.map(stage => jobType(false, stage)),
    ['typescript', 'build-compile', 'build-types', 'build-generate'])
  // The prepended stage is the light preflight (its own key); the withMemory call takes each stage's key options from stageHeap.
  const { preflight, stageHeap } = require('./heavy-run.cjs')
  assert.equal(preflight(launch(app).stages[0]), true)
  assert.deepEqual(stageHeap('typescript', launch(app).stages[0]), {})
  // acp.34: the form a worker queues, with or without --tests, is the same light preflight, never a whole tsc.
  for (const tail of [[], ['--tests']]) {
    const stage = launch([shell, 'node', 'scripts/framework/heavy-tsc-changes.cjs', ...tail]).stages[0]
    assert.equal(jobType(false, stage), 'typescript')
    assert.equal(preflight(stage), true, stage.join(' '))
    assert.deepEqual(stageHeap('typescript', stage), {})
  }
  for (const other of [['node', 'scripts/framework/heavy-tsc-changes.cjs', '--other'], ['node', 'x.cjs', 'heavy-tsc-changes.cjs'],
    ['npx', 'tsc', '--noEmit'], ['node', '--inspect', 'scripts/framework/heavy-tsc-changes.cjs']])
    assert.deepEqual(stageHeap('typescript', other), {whole: true}, other.join(' '))
  const walk = [...command.slice(0,6), ...command.slice(9)]
  assert.throws(() => launch(walk), /requires compile/)
  walk.splice(2, 0, '--walk-build')
  assert.deepEqual(launch(walk).stages.map(stage => jobType(false, stage)), ['build-compile', 'build-generate'])
  assert.throws(() => launch(walk.slice(0, 7)), /requires compile/)
  assert.throws(() => launch([...walk, '--next-stage', 'node', 'next-16-typecheck.cjs']), /requires compile/)
  assert.throws(() => launch(command.slice(0,-1)),/requires compile/)
  assert.throws(() => launch(['--landing-build',shell,'npm','run','test:media']),/requires compile/)
  assert.equal(launch([shell,'echo','--next-stage']).stages.length,1)
})

test('POSIX samples isolate the owned process group from overlapping peers', () => {
  assert.equal(groupBytes(41,' 41  1024\n   42  99999\n 41    3\n'),1027*1024)
  assert.equal(groupBytes(43,' 41  1024\n   42  99999\n'),0)
})

test('POSIX guard kills a descendant ignoring TERM after its leader exits',
  {skip:process.platform === 'win32'}, async t => {
    const root = mkdtempSync(join(tmpdir(),'heavy-group-'))
    t.after(() => rmSync(root,{recursive:true,force:true}))
    const ready = join(root,'ready')
    const escaped = join(root,'escaped')
    const rc = await run(shell,['bash','-c',
      '(trap "" TERM; touch "$1"; sleep 1; touch "$2") & wait', '_', ready, escaped],
      () => existsSync(ready) ? boundary-1 : boundary, 25)
    assert.equal(rc,125)
    await new Promise(resolve => setTimeout(resolve,1250))
    assert.equal(existsSync(escaped),false)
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
  assert.equal(jobType(false, ['npm','run','test:media']), 'test:media')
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

test('below the floor a small run over its own number goes first, our job goes on; one inside its number, a longer wait or a quarter less stops it as ever', async () => {
  const dir = join(process.env.LIGHT_RUN_HOME, 'light-runs'), named = join(dir, 'gives-way.txt'), place = join(dir, process.pid + '.txt')
  mkdirSync(dir, { recursive: true })
  const go = async (held, free, seconds = 1) => {
    rmSync(named, { force: true }); writeFileSync(place, 'npx vitest run\nasked 1.5 GB in C:/x\nroot 1\nheld 1.20 GB\nheld ' + held + ' GB\n')
    let samples = 0; const at = Date.now()
    const code = await run(shell, ['bash', '-c', 'sleep ' + seconds + '; exit 9'], () => free(++samples), 50)
    return { code, samples, ms: Date.now() - at, named: existsSync(named) && readFileSync(named, 'utf8') }
  }
  const back = n => n < 2 || n > 8 ? boundary : boundary - 1
  const spared = await go('2.80', back)
  assert.deepEqual([spared.code, spared.named], [9, String(process.pid)], 'memory came back')
  const inside = await go('1.40', back)
  assert.deepEqual([inside.code, inside.samples, inside.named], [125, 2, false])
  const long = await go('2.80', () => boundary - 1, 20)
  assert.equal(long.code, 125); assert.ok(long.ms >= 5000 && long.ms < 15000, String(long.ms))
  const hard = await go('2.80', () => boundary * 0.75 - 1, 20)
  assert.deepEqual([hard.code, hard.samples], [125, 1])
  rmSync(dir, { recursive: true, force: true })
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

test('acp.40: the Windows monitor reports the peak and what the job uses now, which falls when the job frees memory',
  { skip: process.platform !== 'win32' }, async () => {
    const seen = [], reals = []
    const code = await run(join(process.env.ProgramFiles, 'Git', 'usr', 'bin', 'bash.exe'), ['node', '-e', `
      const { spawnSync } = require('node:child_process')
      // A child holds 300 MiB for two seconds, then it is gone and this process stays.
      spawnSync(process.execPath, ['-e', 'const b = Buffer.alloc(300 * 2 ** 20, 1); setTimeout(() => b.length, 2000)'])
      setTimeout(() => {}, 2500)
    `], () => boundary, 100, (peak, now, ...real) => { seen.push([peak, now]); reals.push([peak, now, ...real]) })
    assert.equal(code, 0)
    // Beside them the same two in real memory, never above the working sets.
    const [top, use, realTop, realUse] = reals.at(-1)
    assert.ok(realTop > 300 * 2 ** 20 && realTop <= top && realUse > 0 && realUse <= use, reals.at(-1).join(' '))
    assert.ok(realTop - realUse > 250 * 2 ** 20, reals.at(-1).join(' '))
    const whole = seen.filter(([peak, now]) => now > 0)
    assert.ok(whole.length > 5 && whole.every(([peak, now]) => Number.isSafeInteger(now) && peak >= now), JSON.stringify(seen.slice(0, 5)))
    const [peak, now] = whole.at(-1)
    assert.ok(peak > 300 * 2 ** 20, 'peak ' + peak)
    assert.ok(peak - now > 250 * 2 ** 20, 'now ' + now + ' of ' + peak)
  })

// A job is booked by the memory it really holds. heavy-run.ps1 adds up stored lists here ("id private-MiB working-set-MiB"),
// [0] the working sets (all it measured before acp.47), [1] real memory. The code before "Own" only defines the type.
const sampler = readFileSync(join(__dirname, 'heavy-run.ps1'), 'utf8')
const powershell = body => JSON.parse(require('node:child_process').execFileSync(
  join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Command', sampler.slice(0, sampler.indexOf('[Gate.Job]::Own()')) + body], {encoding:'utf8'}))
const sums = lists => powershell("$sums = @(foreach ($list in '" + lists.map(({job, rows}) => job.join(' ') + '|' + rows.join(';')).join("','") + `') {
  $job, $rows = $list -split '\\|'
  $programs = New-Object 'System.Collections.Generic.Dictionary[int,long[]]'
  foreach ($row in $rows -split ';') { $id, $private, $work = $row -split ' '; $programs[[int]$id] = [long[]]@(([long]$private * 1MB), ([long]$work * 1MB)) }
  '[' + (([Gate.Job]::Sum([int[]]($job -split ' '), $programs) | ForEach-Object { $_ / 1MB }) -join ',') + ']'
})
'[' + ($sums -join ',') + ']'`)
test('real memory: shared pages of many browsers count once, not in each of them; page file and ended programs do not count',
  { skip: process.platform !== 'win32' }, () => {
    const many = Array.from({length:370}, (_, i) => 1000 + i)
    const [browsers, node, ended, gone] = sums([
      // Measured: 370 small browsers, 25 GB of working sets. 360 tabs hold 25 MiB of their own; ten main programs hold more.
      {job:many, rows:[...many.map((id, i) => id + (i < 360 ? ' 25 68' : ' 60 95')), '9 4000 4000']},
      // One big node: its memory is its own, so both measures say the same but for the program file.
      {job:[10,11], rows:['10 6100 6140', '11 5 9']},
      // Program 21 has ended and Windows has not cleared it: its working set still names shared pages. 22 lies in the page file.
      {job:[20,21,22], rows:['20 300 340', '21 2 142', '22 2900 10']},
      // 31 ended between the list of the job and the list of the programs; 32 is a program of somebody else.
      {job:[30,31], rows:['30 200 260', '32 900 900']},
    ])
    assert.deepEqual(browsers, [360*68 + 10*95, 360*25 + 10*60])
    assert.deepEqual(node, [6149, 6105])
    assert.deepEqual(ended, [340 + 142 + 10, 300 + 2 + 10])
    assert.deepEqual(gone, [260, 200])
  })
test('real memory: the one list of all programs gives what .NET gives for one of them', { skip: process.platform !== 'win32' }, () => {
  const [id, mine, dotnet, many] = powershell(`
$me = [System.Diagnostics.Process]::GetCurrentProcess()
$all = [Gate.Job]::Programs(); $me.Refresh(); $all = [Gate.Job]::Programs()
$row = $all[$me.Id]
'[{0},[{1},{2}],[{3},{4}],{5}]' -f $me.Id, $row[0], $row[1], $me.PrivateMemorySize64, $me.WorkingSet64, $all.Count`)
  assert.ok(id > 0 && many > 20, 'programs ' + many)
  for (const i of [0,1]) assert.ok(Math.abs(mine[i] - dotnet[i]) < 16 * 2 ** 20 && mine[i] > 2 ** 20, mine + ' / ' + dotnet)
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

// r1: the lane-to-tree map comes from the lane cards (main-repo cards whose tree is a 3-digit lane folder); the landing
// card's lane joins the full-type lanes with landing: true; another repository's card is absent.
test('r1: laneTrees reads the cards; the landing lane takes full types and walk builds in its tree', t => {
  const { laneTrees } = require('./heavy-run.cjs')
  const root = mkdtempSync(join(tmpdir(), 'lane trees '))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  const folder = join(root, '.planning', 'workstreams', 'dev', 'lanes')
  mkdirSync(folder, {recursive:true})
  const card = (lane, row) => writeFileSync(join(folder, lane + '.json'), JSON.stringify({lane, ...row}))
  card('701', {tree:'801', branch:'701-example-lane'})
  card('9101', {tree:'821', track:'landing', branch:'9101-landing-example'})
  // Four-digit trees too.
  card('702', {tree:'D:/lanes/acp-lane-8011', branch:'702-example-lane'})
  card('9001', {tree:'engine', repo:'D:/other-repo', branch:'example/engine-branch-a', home:'example/engine-home'})
  card('9002', {tree:'D:/other-repo-engine'})
  const trees = laneTrees(root)
  assert.deepEqual([...trees], [['701',801],['702',8011],['9101',821]])
  assert.deepEqual(trees.landing, ['9101'])
  assert.equal(trees.has('9001'), false)
  const id = 'eeeeeeee-ffff-4000-8111-222222222222', parent = 'cccccccc-dddd-4eee-8fff-000000000000'
  const file = '/c/main-repo/.deploy-temp/gate-' + id + '/next-16-typecheck.cjs'
  const config = {...lanes, landing:true}
  const types = {id, lane:'9101', parent, label:'9101-types-0123456789-cccccccc'}
  assert.equal(full(types, ['node','--max-old-space-size=12288',file], 'C:\\lanes\\acp-lane-821', trees, config), true)
  assert.equal(full(types, ['node','--max-old-space-size=12288',file], 'C:\\lanes\\acp-lane-801', trees, config), false)
  assert.equal(full({...types, lane:'701', label:'701-types-0123456789-cccccccc'},
    ['node','--max-old-space-size=12288',file], 'C:\\lanes\\acp-lane-801', trees, config), true)
  // Without landing: true the landing card's lane is no full-type lane.
  assert.equal(full(types, ['node','--max-old-space-size=12288',file], 'C:\\lanes\\acp-lane-821', trees, lanes), false)
  const next = ['node','--max-old-space-size=12288','node_modules/next/dist/bin/next','build','--experimental-build-mode']
  const stages = ['--landing-build','bash','--walk-build',...next,'compile','--next-stage',...next,'generate']
  const walk = {lane:'9101', parent, label:'9101-walk-build-0123456789-cccccccc'}
  assert.equal(solo(walk, stages, 'C:/lanes/acp-lane-821', undefined, trees), 'walk-build')
  assert.equal(solo(walk, stages, 'C:/lanes/acp-lane-801', undefined, trees), undefined)
  assert.equal(solo({...walk, lane:'9001', label:'9001-walk-build-0123456789-cccccccc'}, stages,
    'D:/other-repo-engine', undefined, trees), undefined)
})
