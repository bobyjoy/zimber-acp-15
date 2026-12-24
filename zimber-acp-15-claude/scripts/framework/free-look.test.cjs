'use strict'
// acp.52: a free look at the running app (a signed-in walk that buys nothing, --free-look) shares the PC with measured tests, and an app
// build may run beside it. Why: measured, looks of 30 to 40 minutes at 0.9 GiB held the one big place alone.
// Run: node --test scripts/framework/free-look.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { withMemory, NEXT_START_WALK, canStart, backfill } = require('./heavy-memory.cjs')
const { launch, queueGate, runStages, stageHeap } = require('./heavy-run.cjs')
const GiB = 1024 ** 3
const LOOK = {look:true}
const DISK = {available:()=>200*GiB}
const never = () => assert.fail('started')
const PEAKS = {[NEXT_START_WALK]:{bytes:GiB,label:'walk'}, 'test:a':{bytes:2*GiB,label:'a'}, typescript:{bytes:GiB,label:'pre'},
  'build-compile':{bytes:6*GiB,label:'c'}, 'build-generate':{bytes:3*GiB,label:'g'}}

function setup(t, peaks = PEAKS) {
  const root = fs.mkdtempSync(join(tmpdir(), 'free-look-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const dir = join(root, '.planning/workstreams/dev'), file = join(dir, 'HEAVY-PAUSES.json')
  fs.mkdirSync(dir, {recursive:true})
  fs.mkdirSync(join(root, 'queue'))
  fs.writeFileSync(file, JSON.stringify({peaks, pauses:[]}))
  const load = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  const run = (type, free, execute = never, heap = {}) =>
    withMemory(root, type + '-job', type, execute, () => free * GiB, () => '', undefined, DISK, heap)
  let n = 0
  const held = []
  // An app build as the walk build queues it: three stages under one turn. free: a number, or a function of the stage that asks.
  const build = (free, {started = [], onStage = () => {}, wait = {}} = {}) => {
    const ticket = join(root, 'queue', String(++n))
    fs.writeFileSync(ticket, '')
    return runStages({root, label:'102-walk-build-0123456789', stages:[['node','scripts/heavy-tsc-changes.cjs'],['compile'],['generate']],
      types:['typescript','build-compile','build-generate'], gate:Object.assign(queueGate(ticket, join(root, 'slot-' + (n + 10)), 'job build', root, Object.assign(() => {}, {held:row => { held.push(row.why) }})), {capacity:'walk-build'}),
      wait, free:() => (typeof free === 'function' ? free(started.length) : free) * GiB, disk:DISK, pollMs:5,
      start:async (stage, observe, stopGiB) => { started.push(stage[0].replace('node','pre') + ' ' + stopGiB); await onStage(stage[0]); return 0 }})
  }
  return {root, load, run, build, held}
}
// A look that holds a slot of the queue, as queueGate enters it.
const inSlot = (root, name) => {
  const ticket = join(root, 'queue', '0-' + name)
  fs.writeFileSync(ticket, '')
  return queueGate(ticket, join(root, 'slot-1'), 'job ' + name, root)
}

test('a measured test starts beside a free look when free memory covers its need, the look and 4 GiB; not a byte less', async t => {
  const {run, load} = setup(t)
  assert.equal(await run(NEXT_START_WALK, 20, async (observe, stopGiB) => {
    assert.equal(stopGiB, 2, 'the look stops last')
    assert.equal(load().active.shared, true)
    assert.equal(await run('test:a', 6.99), 76)
    assert.equal(await run('test:a', 7, async (o, stop) => { assert.equal(stop, 4, 'the test stops first'); return 0 }), 0)
    return 0
  }, LOOK), 0)
})

test('a free look starts beside a running test with the 4 GiB reserve, and alone as before', async t => {
  const {run} = setup(t)
  assert.equal(await run('test:a', 20, async () => {
    assert.equal(await run(NEXT_START_WALK, 6.99, never, LOOK), 76)
    return run(NEXT_START_WALK, 7, async (o, stop) => { assert.equal(stop, 2); return 0 }, LOOK)
  }), 0)
  assert.equal(await run(NEXT_START_WALK, 3, async () => 0, LOOK), 0)
})

test('without the option a walk stays alone: beside a free look, a test or another walk nothing changes', async t => {
  const {run, load} = setup(t)
  assert.equal(await run(NEXT_START_WALK, 60, async () => {
    assert.equal(await run(NEXT_START_WALK, 60), 76, 'a walk that can buy never starts beside a free look')
    return 0
  }, LOOK), 0)
  assert.equal(await run(NEXT_START_WALK, 60, async () => {
    assert.equal(load().active.shared, false)
    assert.equal(await run('test:a', 60), 76)
    assert.equal(await run(NEXT_START_WALK, 60, never, LOOK), 76)
    return 0
  }), 0)
})

test('a free look with no measured walk stays alone; its own size never moves the record of a walk that can buy', async t => {
  const bare = setup(t, {'test:a':PEAKS['test:a']})
  assert.equal(await bare.run('test:a', 60, async () => { assert.equal(await bare.run(NEXT_START_WALK, 60, never, LOOK), 76); return 0 }), 0)
  const {run, load} = setup(t)
  assert.equal(await run(NEXT_START_WALK, 20, async observe => { observe(3e8); return 0 }, LOOK), 0)
  assert.equal(load().peaks[NEXT_START_WALK].bytes, GiB)
  assert.equal(load().peaks[NEXT_START_WALK + '@look'].bytes, 3e8)
})

test('an app build runs beside a free look when its biggest stage, the look and 4 GiB fit; never with the 2 GiB reserve', async t => {
  const {root, load, run, build, held} = setup(t)
  const look = execute => withMemory(root, 'look', NEXT_START_WALK, execute, () => 20 * GiB, () => '', inSlot(root, 'look'), DISK, LOOK)
  const started = []
  assert.equal(await look(async () => {
    fs.rmSync(join(root, 'queue', '0-look'), {force:true})
    assert.equal(await build(10.99, {started}), 76)
    assert.deepEqual(held, ['needs 0.01 GiB more beside running jobs'])
    assert.deepEqual(started, [])
    fs.rmSync(join(root, 'queue', '1'), {force:true})
    assert.equal(await build(11, {started, onStage: async () => {
      assert.equal(load().active.look, true)
      assert.equal(await run('test:a', 60), 76, 'no test beside a build')
      assert.equal(await run(NEXT_START_WALK, 60, never, LOOK), 76, 'no look starts beside a build: its next stage could not start')
    }}), 0)
    return 0
  }), 0)
  assert.deepEqual(started, ['pre 4', 'compile 4', 'generate 4'])
})

test('a later stage of a build short of memory beside a look waits in place or is refused; it never goes back to the queue', async t => {
  const {root, build, load} = setup(t)
  const look = execute => withMemory(root, 'look', NEXT_START_WALK, execute, () => 20 * GiB, () => '', inSlot(root, 'look'), DISK, LOOK)
  await look(async () => {
    fs.rmSync(join(root, 'queue', '0-look'), {force:true})
    const started = []
    assert.equal(await build(ran => ran ? 10 : 12, {started}), 75)
    assert.deepEqual(started, ['pre 4'])
    assert.equal(load().active.label, 'look')
    fs.rmSync(join(root, 'slot-11'), {recursive:true})
    fs.rmSync(join(root, 'queue', '1'))
    // With a time to wait (--wait-hours) it keeps the turn until the memory is back: 6 + 1 + 4 GiB.
    const again = []
    let looks = 0
    assert.equal(await build(ran => ran === 1 && ++looks < 5 ? 10.99 : 12, {started:again, wait:{until:Date.now() + 60000}}), 0)
    assert.deepEqual(again, ['pre 4', 'compile 4', 'generate 4'])
    assert.ok(looks >= 5)
    return 0
  })
})

test('a build beside a test and a look waits for the test, and a small test may not hold it until the look ends', async t => {
  const {load, run, root} = setup(t)
  const file = join(root, '.planning/workstreams/dev/HEAVY-PAUSES.json')
  const runs = ms => Array.from({length:3}, () => ({ms, label:'seed'}))
  fs.writeFileSync(file, JSON.stringify({...load(), runs:{'test:a':runs(60000), 'test:b':runs(300000), [NEXT_START_WALK + '@look']:runs(1800000)},
    peaks:{...PEAKS, 'test:b':{bytes:GiB}}}))
  await run(NEXT_START_WALK, 60, async () => run('test:a', 60, async () => {
    const peers = [load().active, ...load().peers], job = {shared:true, need:GiB}
    const head = build => ({ticket:'h', label:'b', kind:'exclusive', at:Date.now(), running:peers.map(p => p.id), ...(build && {build})})
    assert.ok(backfill(load(), job, 'test:b', peers, head(false)), 'any other head waits for the look anyway')
    assert.equal(backfill(load(), job, 'test:b', peers, head(true)), undefined)
    return 0
  }), LOOK)
})

test('the shared look at the queue names a free look and a build that may start beside a running look, and no walk that can buy', async t => {
  const {root, run} = setup(t)
  const waiting = join(root, '.deploy-temp/managed-work/waiting')
  await run(NEXT_START_WALK, 60, async () => {
    fs.mkdirSync(waiting, {recursive:true})
    const now = Date.now(), names = ['big', 'look', 'build', 'walk'].map((n, i) => (now - 90000 + i) + '000000-' + (i + 1))
    fs.writeFileSync(join(waiting, names[0] + '.json'), JSON.stringify({ticket:names[0], label:'big', need:50*GiB, at:now, until:now+60000}))
    const bid = (name, row) => {
      const ticket = join(root, 'queue', name)
      fs.writeFileSync(ticket, '')
      fs.writeFileSync(join(waiting, name + '.bid.json'), JSON.stringify({ticket:name, heap:{}, full:false, solo:false, stopGiB:4, reserveGiB:4,
        label:name, file:ticket, at:0, every:0, ...row}))
    }
    bid(names[1], {type:NEXT_START_WALK, heap:LOOK})
    bid(names[2], {type:'build-compile', solo:true})
    bid(names[3], {type:NEXT_START_WALK, stopGiB:2})
    assert.deepEqual(canStart(root, names, {free:() => 40*GiB}), [names[1], names[2]])
    return 0
  }, LOOK)
})

test('the option stands only after --signed-in-walk and --next-start, and reaches the plan key', () => {
  const shell = ['bash','--noprofile','--norc','-i']
  const got = launch(['--signed-in-walk','sh','--next-start','--free-look',...shell])
  assert.equal(got.freeLook, true)
  assert.deepEqual(got.argv, shell)
  assert.equal(launch(['--signed-in-walk','sh','--next-start',...shell]).freeLook, false)
  for (const args of [['--signed-in-walk','sh','--free-look',...shell], ['--signed-in-walk','sh','--free-look','--next-start',...shell]])
    assert.throws(() => launch(args), /--signed-in-walk/)
  assert.equal(launch(['sh','--free-look','npm.cmd','test']).freeLook, false)
  assert.equal(stageHeap(NEXT_START_WALK, shell).look, undefined)
})
