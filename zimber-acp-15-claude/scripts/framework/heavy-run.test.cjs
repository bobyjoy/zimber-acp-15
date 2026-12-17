'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { run, launch, queueGate, groupBytes, timedStage, fullTypes, soloCapacity } = require('./heavy-run.cjs')
const { withMemory: admit, supervise, pauseAlert, jobType, needFor } = require('./heavy-memory.cjs')
// A synthetic lane table (ACP_SOLO_LANES in real use): 701-703 run their whole slowest suite alone, 703 also its walk
// build, 704 only its full type check; 9001 is another checkout whose plain tsc run is its full type check.
const lanes = {main:'C:/main-repo', parent:'C:/lanes', trees:{701:'801',702:'802',703:'803',704:'804'},
  suite:['701','702','703'], walkBuild:['703'], tsc:{9001:'D:/other-repo'}}
const solo = (ticket,args,cwd,scripts) => soloCapacity(ticket,args,cwd,scripts,lanes)
const full = (ticket,argv,cwd) => fullTypes(ticket,argv,cwd,lanes)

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

test('solo capacity matches only configured lanes’ full original Blueprints sweeps and detached walk builds', () => {
  const scripts = {'test:blueprints':'vitest run --config vitest.blueprints.config.ts'}
  for (const [lane,tree] of Object.entries({701:801,702:802,703:803,704:804})) {
    const cwd='C:/lanes/acp-lane-'+tree, group='0123456789-mxr41dzp'
    const ticket={lane,label:lane+'-blueprints-'+group}
    const args=['bash','npm.cmd','run','test:blueprints','--','--no-cache','--allowOnly=false',
      '--maxWorkers=1','--testTimeout=240000','--reporter=default','--reporter=json']
    const output='.deploy-temp/'+lane+'-batch-'+group+'/blueprints.json'
    const original=[...args,'--outputFile.json='+output]
    const allowed=lane==='704' ? undefined : 'blueprints'
    assert.equal(solo(ticket,original,cwd,scripts),allowed)
    const detached=cwd+'/.deploy-temp/sweep-0123456789ab'
    const isolated=[...args,'--outputFile.json='+cwd+'/'+output]
    assert.equal(solo(ticket,isolated,detached,scripts),allowed)
    assert.equal(solo(ticket,isolated,detached+'0',scripts),undefined)
    assert.equal(solo(ticket,original,'C:/main-repo',scripts),undefined)
    assert.equal(solo({...ticket,label:ticket.label+'x'},original,cwd,scripts),undefined)
    for (const change of [{'test:blueprints':'echo bad'},{'pretest:blueprints':'echo bad'},{'posttest:blueprints':'echo bad'}])
      assert.equal(solo(ticket,original,cwd,{...scripts,...change}),undefined)
    for (const bad of [[...original,'--watch'],['bash','bash','-c',original.join(' ')],
      original.map(a=>a.replace('test:blueprints','test:blueprints:b')),original.map(a=>a.replace('Workers=1','Workers=2'))])
      assert.equal(solo(ticket,bad,cwd,scripts),undefined)
    const walk={lane,parent:'cccccccc-dddd-4eee-8fff-000000000000',label:lane+'-walk-build-0123456789-cccccccc'}
    const next=['node','--max-old-space-size=12288','node_modules/next/dist/bin/next','build','--experimental-build-mode']
    const stages=['--landing-build','bash','--walk-build',...next,'compile','--next-stage',...next,'generate']
    assert.equal(solo(walk,stages,cwd),lane==='703'?'walk-build':undefined)
    for (const bad of [[...stages,'--watch'],stages.slice(1),stages.filter(a=>a!=='--walk-build'),
      stages.map(a=>a.replace('next/dist','fake/dist')),stages.slice(0,-1)])
      assert.equal(solo(walk,bad,cwd),undefined)
    assert.equal(solo({...walk,parent:undefined},stages,cwd),undefined)
    assert.equal(solo(walk,stages,detached),undefined)
  }
})

test('solo capacity uses 4 GiB when possible and 2 GiB only on shortfall, never without a peak or with peers', async t => {
  const GiB=1024**3
  for (const type of ['test:blueprints','typescript','build-compile','build-generate']) {
    const capacity=type==='test:blueprints'?'blueprints':'walk-build'
    const need=type==='test:blueprints'?7588843520:1100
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
    if (type!=='test:blueprints') {
      const empty=ledger(t,{peaks:{}})
      await assert.rejects(withMemory(empty.root,'empty',type,assert.fail,()=>boundary*6,()=>'',gate),/measured peak/)
    }
  }
})

test('only configured lanes’ pinned full type commands qualify for the solo reserve', () => {
  const id = 'eeeeeeee-ffff-4000-8111-222222222222', parent = 'cccccccc-dddd-4eee-8fff-000000000000'
  const file = '/c/main-repo/.deploy-temp/gate-' + id + '/next-16-typecheck.cjs'
  const next = ['node','--max-old-space-size=12288',file]
  for (const [lane,tree] of Object.entries({701:801,704:804,702:802,703:803})) {
    const cwd = 'C:\\lanes\\acp-lane-' + tree
    const ticket = {id,lane,parent,label:lane+'-types-0123456789-cccccccc'}
    assert.equal(full(ticket,next,cwd),true)
    assert.equal(full(ticket,[...next.slice(0,2),file.replace('/c/','C:/')],cwd),true)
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
    'signed-in-walk': {bytes:13751357440, stopped:true, label:'617-walk'},
    'signed-in-walk:627-webpack': {bytes:14090854400, stopped:false},
    'test:a': {bytes:1000},
  }
  const prior = [{change:'previous profile'}]
  const {root,load} = ledger(t, {peaks:historical, walkProfileChanges:prior})
  const never = () => assert.fail('walk must stay queued or fail admission')
  const walk = (bytes, fn = never) => withMemory(root,'617',type,fn,() => bytes,() => 'fixture')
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
  assert.equal(walkProfileChanges[1].baseline.label,'627-dev-ui-ed61c97f9c')
  assert.equal(walkProfileChanges[1].baseline.bytes,baseline)
  assert.deepEqual(peaks,{...historical,[type]:{bytes:10000,stopped:true,label:'617',time:peaks[type].time}})
  assert.equal(await walk(reserve + 10999),75)
  assert.equal(await walk(reserve + 11000,async sample => { sample(8000); return 0 }),0)
  assert.equal(await walk(reserve + 8000,async () => 0),0)
  assert.equal(load().last.need,8000)
  assert.deepEqual(load().walkProfileChanges,walkProfileChanges)
})

test('only explicit walk preparation can omit types from a multi-stage reservation', () => {
  const command = ['--landing-build',shell,'next','build','--experimental-build-mode','compile',
    '--next-stage','node','next-16-typecheck.cjs','--next-stage','next','build','--experimental-build-mode','generate']
  assert.equal(launch(command).stages.length,3)
  const app = command.map(x => x === 'next' ? 'node_modules/next/dist/bin/next' : x)
  assert.deepEqual(launch(app).stages.map(stage => jobType(false, stage)),
    ['typescript', 'build-compile', 'build-types', 'build-generate'])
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
