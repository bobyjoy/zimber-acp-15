import test from 'node:test'
import {frameworkFile} from './layout.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {localGroups, chain, testEnv, checkSweepDisk, ledgerRun} from './sweep-run.mjs'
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

test('the gate keys a sweep run by its worker count and the receipt reads the peak under that key', () => {
  const require = createRequire(import.meta.url)
  const {jobType, peakKey} = require(frameworkFile('heavy-memory.cjs'))
  const {stageHeap} = require(frameworkFile('heavy-run.cjs'))
  const {commands} = localGroups(plan,scripts)
  // The flags main() appends to every sweep command (one worker).
  const keys = commands.map(c => {
    const argv = [...c.args,'--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000','--reporter=default',
      '--reporter=json','--outputFile.json=.deploy-temp/624-batch-abcdef0123-mxr41dzp/'+c.name+'.json']
    const type = jobType(false,argv)
    return [type,peakKey(type,stageHeap(type,argv))]
  })
  assert.deepEqual(keys,[['test:agent','test:agent@workers1'],['test:blueprints:b','test:blueprints:b@workers1'],
    ['vitest:owner-fixes','vitest:owner-fixes'],['test:blueprints','test:blueprints@workers1']])
  const label = '624-agent-abcdef0123-mxr41dzp', peak = {bytes:1000, stopped:false, label}
  const job = {label, type:'test:agent', peakKey:'test:agent@workers1', code:0}
  const command = ['bash','gate',label,'npm.cmd','run','test:agent','--','--maxWorkers=1']
  assert.deepEqual(ledgerRun({peaks:{'test:agent@workers1':peak,'test:agent':{bytes:5,label:'other'}},last:job},'test:agent',label,command),
    {job,peak})
  // Another job's finish overwrote ledger.last: the key still comes from this run's command, so the peak is found.
  const other = {label:'other-job', type:'vitest:owner-fixes', code:0}
  const taken = ledgerRun({peaks:{'test:agent@workers1':peak},last:other},'test:agent',label,command)
  assert.equal(taken.peak,peak)
  assert.equal(taken.job,null)
  // A job without a key part reads its type; another run's job or peak is no receipt.
  assert.equal(ledgerRun({peaks:{'test:agent':peak},last:{label,type:'test:agent'}},'test:agent',label).peak,peak)
  assert.deepEqual(ledgerRun({peaks:{'test:agent@workers1':peak},last:{label:'x'}},'test:agent',label),{job:null,peak:null})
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
