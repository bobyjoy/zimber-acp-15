'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { queueOrder } = require('./heavy-priority.cjs')
const { queueGate } = require('./heavy-run.cjs')
const shell = process.platform === 'win32' ? join(process.env.ProgramFiles,'Git','bin','bash.exe') : '/bin/bash'
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'acp slot priority '))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const temp = join(root,'.deploy-temp'), dir = join(root,'queue')
  mkdirSync(temp)
  mkdirSync(dir)
  const save = data => writeFileSync(join(temp,'round-state.json'),JSON.stringify({landing:data}))
  const now = 1797354600000
  const add = (label,n) => {
    const name = (now+n*60000)+'000000-'+(101+n)
    writeFileSync(join(dir,name),label+' winpid='+(101+n)+' start='+new Date(now+n*60000).toISOString()+' v=3\n')
    return name
  }
  const gate = name => queueGate(join(dir,name),join(root,'slot-1'),'job',root)
  return {root,temp,dir,add,save,gate,order:()=>queueOrder(dir,root)}
}

for (const kind of ['test-media','split','walk-build','types','walk']) {
  test('closer ticket passes '+kind+' through Bash and the locked gate, even after diagnosis',t=>{
    const {root,dir,add,save,gate,order} = fixture(t)
    const held = add('617-running',0), paused = add('617-'+kind,1), next = add('626-kb',2)
    const marker = 'gate-held '+'a'.repeat(36)+'\n'
    writeFileSync(join(dir,held),marker)
    const aside = {since:123,waiting:true,yield:true,ahead:['626']}
    save({617:{aside},626:{started:1}})
    assert.deepEqual(order(),[held,next,paused])
    assert.equal(gate(paused).ready([]),false)
    assert.equal(gate(next).ready([]),true)
    save({617:{aside:{...aside,waiting:false,returned:124}},626:{started:1}})
    assert.equal(gate(next).ready([]),true)
    assert.equal(readFileSync(join(dir,held),'utf8'),marker)
    if (kind!=='walk') return
    // Exercise the real measured Bash ordering branch without using a live
    // gate, starting a job, or touching the production memory ledger.
    const gateFile = join(__dirname,'gate-slot.sh')
    execFileSync(shell,['-n',gateFile],{windowsHide:true})
    const script = readFileSync(gateFile,'utf8')
    assert.match(script,/for t in \$\(ticket_order\); do/)
    const block = script.slice(script.indexOf('  local priority'),script.indexOf('  waited=0'))
    const folder = join(root,'scripts/framework')
    mkdirSync(folder,{recursive:true})
    copyFileSync(join(__dirname,'heavy-priority.cjs'),join(folder,'heavy-priority.cjs'))
    const selected = join(folder,'order.sh')
    writeFileSync(selected,'main() {\n  MAX=measured; DIR="$PWD"\n'+block+'  ticket_order\n}\nmain\n')
    const output = execFileSync(shell,[selected],{cwd:root,windowsHide:true,encoding:'utf8'})
    assert.deepEqual(output.trim().split(/\r?\n/),[held,next,paused])
  })
}

test('bound overtaking by ticket time and keep ordinary, unknown and released turns FIFO',t=>{
  const {temp,add,save,order} = fixture(t)
  const a=add('617-walk',0), b=add('617-types',1), c=add('632-compare',2), d=add('626-check',31)
  assert.deepEqual(order(),[a,b,c,d])
  const aside={since:10,yield:true,ahead:['626']}
  save({617:{aside},626:{first:1},632:{}})
  assert.deepEqual(order(),[a,b,c,d])
  save({617:{aside},632:{started:1}})
  assert.deepEqual(order(),[c,a,b,d])
  save({617:{aside:{...aside,yield:false}},632:{started:1}})
  assert.deepEqual(order(),[a,b,c,d])
  writeFileSync(join(temp,'acceptance-617.jsonl'),JSON.stringify({kind:'cause',episode:{...aside,since:20}}))
  assert.deepEqual(order(),[c,a,b,d])
  save({617:{closed:true,aside},632:{started:1}})
  assert.deepEqual(order(),[a,b,c,d])
})

// Two real unmerged local refs and no external checkout, live ticket or launch.
function ranked(t) {
  const f=fixture(t), {root,save}=f
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],
    {cwd:root,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  git('init','-q','-b','dev')
  git('commit','--allow-empty','-qm','base')
  git('symbolic-ref','HEAD','refs/heads/711-sample')
  git('commit','--allow-empty','-qm','work')
  const sha=git('rev-parse','HEAD')
  git('worktree','add','-qb','712-sample',join(root,'second'),sha)
  const lanes=join(root,'.planning/workstreams/dev/lanes')
  mkdirSync(lanes,{recursive:true})
  const write=(lane,beforeLanding,extra={})=>writeFileSync(join(lanes,lane+'.json'),JSON.stringify({
    lane,sha,time:new Date().toISOString(),tree:lane==='711'?root:join(root,'second'),
    beforeLanding,beforeRelease:['output','probe'],...extra
  }))
  save({711:{started:1},712:{started:1}})
  write('711',['sweep','types','walk'])
  write('712',['Jobs'])
  return {...f,sha,write,git}
}

test('nearest exclusive drains the main PC, even beyond the old window, then admits before more suites',t=>{
  const {root,dir,add,gate,order,sha,write}=ranked(t)
  const held=add('711-running',0), suite=add('711-kb',1)
  const walk=add('712-walk-'+sha.slice(0,10)+'-12345678',42), later=add('711-agent',43)
  const marker='gate-held '+'a'.repeat(36)+'\n'
  writeFileSync(join(dir,held),marker)
  assert.deepEqual(order(),[held,walk,suite,later])
  assert.equal(gate(suite).ready([]),false)
  assert.equal(gate(later).ready([]),false)
  assert.equal(gate(walk).ready([]),true)
  assert.equal(readFileSync(join(dir,held),'utf8'),marker)
  write('711',['types'],{beforeRelease:[]})
  assert.deepEqual(order(),[held,suite,walk,later]) // tie, irrespective of release work
  write('711',['types','walk'])
  assert.equal(gate(suite).ready([]),false) // re-evaluate at the lock
  const frozen=join(root,'.deploy-temp/gate-123')
  mkdirSync(frozen)
  copyFileSync(join(__dirname,'heavy-priority.cjs'),join(frozen,'heavy-priority.cjs'))
  assert.deepEqual(execFileSync(process.execPath,[join(frozen,'heavy-priority.cjs'),dir],
    {cwd:root,windowsHide:true,encoding:'utf8'}).split(/\r?\n/),[held,walk,suite,later])
  mkdirSync(join(root,'slot-1'))
  writeFileSync(join(root,'slot-1/owner'),'in-flight job=running\n')
  const refill=queueGate(join(dir,later),join(root,'slot-2'),'more',root)
  assert.equal(refill.ready([{slot:'slot-1',id:'running'}]),false)
  rmSync(join(dir,suite))
  assert.equal(refill.ready([{slot:'slot-1',id:'running'}]),false)
  assert.equal(readFileSync(join(root,'slot-1/owner'),'utf8'),'in-flight job=running\n')
})

test('stale or invalid declarations, completed lanes and step-aside cannot buy priority',t=>{
  const {add,order,write,save,git}=ranked(t)
  const old=add('711-split',1), next=add('712-types',2)
  assert.deepEqual(order(),[next,old])
  for (const extra of [{sha:'a'.repeat(40)},{time:'bad'},{time:'2999-01-01T00:00:00Z'},{lane:'711'},
    {tree:'elsewhere'},{beforeLanding:[]},{beforeLanding:[' ']},{beforeRelease:['Jobs']}]) {
    write('712',['Jobs'],extra)
    assert.deepEqual(order(),[old,next])
  }
  write('712',['Jobs'])
  for (const entry of [{closed:true},{aside:{waiting:true,yield:true}},{aside:{waiting:false,yield:true}}]) {
    save({711:{started:1},712:entry})
    assert.deepEqual(order(),[old,next])
  }
  save({711:{started:1},712:{started:1}})
  git('-C','second','commit','--allow-empty','-qm','moved tip')
  assert.deepEqual(order(),[old,next])
})

test('a ticket for the previous tip or an unreadable ticket cannot jump a known queue',t=>{
  const {add,order,dir}=ranked(t)
  const first=add('711-kb',1), stale=add('712-walk-0000000000-12345678',2)
  assert.deepEqual(order(),[first,stale])
  writeFileSync(join(dir,stale),'incomplete')
  const next=add('712-walk',3)
  assert.deepEqual(order(),[first,stale,next])
})
