import test from 'node:test'
import assert from 'node:assert/strict'
import {localGroups, chain, testEnv, checkSweepDisk} from './sweep-run.mjs'
import {assess} from './acceptance.mjs'

// The original project's package.json scripts this test needs (a fixture, so the test runs without the app).
const scripts = {'test:blueprints':'vitest run --config vitest.blueprints.config.ts',
  'test:blueprints:b':'vitest run --config vitest.blueprints-b.config.ts','test:agent':'vitest run --config vitest.agent.config.ts'}
const mainPc = id => ({id, mainPcSeconds:10})
const plan = {sets:[mainPc('blueprints'), mainPc('agent+blueprints-b'), mainPc('owner-fixes'),
  {id:'drafts+model-tiers',secondPcSeconds:100}]}

test('chains original local scripts only, preserving whole groups with full Blueprints last', () => {
  const {commands, secondPc} = localGroups(plan,scripts)
  assert.deepEqual(secondPc,['drafts+model-tiers'])
  assert.deepEqual(commands.map(c=>c.type),['test:agent','test:blueprints:b','vitest:owner-fixes','test:blueprints'])
  assert.deepEqual(commands[0].args,['npm.cmd','run','test:agent','--'])
  assert.deepEqual(commands[2].args,['node','node_modules/vitest/vitest.mjs','run','--config','vitest.owner-fixes.config.ts'])
  const [user] = localGroups({sets:[mainPc('user-media')]},scripts).commands
  assert.equal(user.type,'vitest:user-media')
  assert.deepEqual(user.args,['node','node_modules/vitest/vitest.mjs','run','--config','vitest.user-media.config.ts'])
})

test('rejects arbitrary commands, lifecycle hooks and partial or overlapping sets before launching', () => {
  for (const id of ['agent && exit','../other','e2e:window','agent+','blueprints+agent','agent+agent'])
    assert.throws(()=>localGroups({sets:[mainPc(id)]},scripts))
  assert.throws(()=>localGroups({sets:[...plan.sets,mainPc('drafts')]},scripts),/Overlapping/)
  for (const key of ['test:agent','pretest:agent','posttest:agent'])
    assert.throws(()=>localGroups(plan,{...scripts,[key]:'echo changed'}),/original/)
})

test('test credentials replace provider keys and guard overrides block execution', () => {
  assert.deepEqual(testEnv({CODEX_TOOL_CALL_ID:'volatile'}),testEnv({}))
  const env = testEnv({FAL_KEY:'existing',OPENROUTER_API_KEY:'existing'})
  assert.equal(env.TEST_MODE,'true')
  assert.equal(env.NODE_ENV,'test')
  assert.equal(env.FAL_KEY,'test')
  assert.equal(env.OPENROUTER_API_KEY,'test')
  for (const key of ['GATE_SLOTS_DIR','GATE_SLOTS_OFF','BASH_ENV','NODE_OPTIONS','npm_config_offline','WRITE_GOLDEN'])
    assert.throws(()=>testEnv({[key]:'1'}),/Unsafe/)
})

const one = {queued:10,start:20,end:40,peak:{bytes:16},passed:1,exit:0,success:true}
test('preflight uses the live gate budget and a refusal is never ACCEPT work', () => {
  const check = bytes => checkSweepDisk('test:chat', {data:{}, available:()=>bytes, measuredMiB:'4'})
  assert.throws(()=>check(50e9), /disk short/)
  const enough = 50 * 1024 ** 3 + 5 * 1024 ** 2
  assert.throws(()=>check(enough-1), /disk short 1 byte /)
  assert.doesNotThrow(()=>check(enough))
  const denied = {...one,exit:75,job:{disk:{reason:'disk short 4096 bytes'}}}
  assert.throws(()=>chain([{},{}],'group',()=>denied,assert.fail),/disk short 4096 bytes/)
})
test('only development selects sets, both modes reuse complete configs without duplicating ACCEPT time',()=>{
  const ids = ['agent+blueprints-b']
  assert.throws(()=>localGroups(plan,scripts,'--run',ids))
  assert.throws(()=>localGroups(plan,scripts,'--dev',['agent']))
  const {commands} = localGroups(plan,scripts,'--dev',ids)
  assert.deepEqual(commands.map(c=>c.name),['agent','blueprints-b'])
  const calls = [],rows = []
  const run = c=>{calls.push(c.name);return one}
  const hit = c=>c.name==='agent'
  assert.equal(chain(commands,'id',run,row=>rows.push(row),'--dev',hit),0)
  assert.deepEqual(calls,['blueprints-b'])
  assert.equal(rows.length,0)
  assert.equal(chain(commands,'id',run,row=>rows.push(row),undefined,hit),0)
  assert.deepEqual(calls,['blueprints-b','blueprints-b'])
  assert.equal(rows.length,1)
  assert.equal(chain(localGroups(plan,scripts).commands,'id',assert.fail,assert.fail,'--run',()=>true),0)
  assert.equal(chain(commands,'id',()=>({...one,exit:1,success:false}),()=>{},'--run',hit),1)
})
test('records work apart from queue and gaps and retains completed test failures across groups', () => {
  const rows = [], order = []
  const exit = chain([{name:'agent'},{name:'media'}],'run1', ({name})=>{
    order.push(name)
    return name==='agent' ? {...one,exit:1,success:false} : {...one,queued:45,start:60,end:100}
  },row=>rows.push(row))
  assert.deepEqual(order,['agent','media'])
  assert.equal(exit,1)
  assert.deepEqual(assess(1,110,rows).groups,[{span:90,work:60,gap:30}])
})

test('no subsequent group after a resource stop, missing receipt, or setup failure', () => {
  for (const fault of [{peak:null},{exit:125},{peak:{bytes:1,stopped:true}},{exit:75},
    {resumeOwed:true},{passed:0},{success:undefined},{start:null}]) {
    let calls=0
    assert.throws(()=>chain([{},{}],'run2',()=>{calls++;return {...one,...fault}},()=>{}))
    assert.equal(calls,1)
  }
})
