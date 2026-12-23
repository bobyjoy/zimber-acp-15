'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const { once } = require('node:events')
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, relative, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { queueOrder, BREAKER_MS, STATUS, HELD } = require('./heavy-priority.cjs')
const { queueGate, nearestTicket } = require('./heavy-run.cjs')
const shell = process.platform === 'win32' ? join(process.env.ProgramFiles,'Git','bin','bash.exe') : '/bin/bash'
// A gate copy: heavy-priority.cjs reads holders through heavy-memory.cjs beside it (the snapshot copies both).
const copyGate = folder => { for (const name of ['heavy-priority.cjs','heavy-memory.cjs']) copyFileSync(join(__dirname,name),join(folder,name)) }
// This process's start, as heavy-memory.cjs takes it for its own PID.
const ownStart = Date.now() - process.uptime()*1000
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'acp slot priority '))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const temp = join(root,'.deploy-temp'), dir = join(root,'queue')
  mkdirSync(temp)
  mkdirSync(dir)
  const save = data => writeFileSync(join(temp,'round-state.json'),JSON.stringify({landing:data}))
  // Tickets arrive minutes ago: inside the breaker (BREAKER_MS), so priority still counts.
  const now = Date.now() - 5*60000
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
    const held = add('721-running',0), paused = add('721-'+kind,1), next = add('722-kb',2)
    const marker = 'gate-held '+'a'.repeat(36)+'\n'
    writeFileSync(join(dir,held),marker)
    const aside = {since:123,waiting:true,yield:true,ahead:['722']}
    save({721:{aside},722:{started:1}})
    assert.deepEqual(order(),[held,next,paused])
    assert.equal(gate(paused).ready([]),false)
    assert.equal(gate(next).ready([]),true)
    save({721:{aside:{...aside,waiting:false,returned:124}},722:{started:1}})
    assert.equal(gate(next).ready([]),true)
    assert.equal(readFileSync(join(dir,held),'utf8'),marker)
    if (kind!=='walk') return
    // Exercise the real measured Bash look (one ticket takes it for all) without using a live
    // gate, starting a job, or touching the production memory ledger.
    const gateFile = join(__dirname,'gate-slot.sh')
    execFileSync(shell,['-n',gateFile],{windowsHide:true})
    const script = readFileSync(gateFile,'utf8')
    const block = script.slice(script.indexOf('  tick() {'),script.indexOf('  # Not the head: try anyway'))
    assert.match(block,/\n  take_look\(\) \{/)
    const folder = join(root,'scripts/framework')
    mkdirSync(folder,{recursive:true})
    copyGate(folder)
    for (const name of ['heavy-ticket.cjs','heavy-run.cjs']) copyFileSync(join(__dirname,name),join(folder,name))
    const selected = join(folder,'order.sh')
    writeFileSync(selected,'main() {\n  MAX=measured; DIR="$PWD"; look="$DIR/look"; frozen="$DIR/scripts/framework"; POLL=5; stale=45; mywin=1\n'+
      '  waiting_dir=""; ticket="$DIR/queue/'+paused+'"; alive_win() { return 0; }\n'+block+'  take_look; cat "$look"\n}\nmain\n')
    const output = execFileSync(shell,[selected],{cwd:root,windowsHide:true,encoding:'utf8'})
    // The held ticket is no head; the closer one is, before the paused one that came first.
    assert.equal(output.replace(/^\d+ /,'').split(' ')[0],next)
    assert.match(output,/ \.\r?\n$/)
    // The order it was taken from, as every ticket of an older copy still works it out for itself.
    assert.deepEqual(require('./heavy-run.cjs').look(dir,root).split('\n'),['',held,next,paused])
  })
}

test('bound overtaking by ticket time and keep ordinary, unknown and released turns FIFO',t=>{
  const {temp,add,save,order} = fixture(t)
  const a=add('721-walk',0), b=add('721-types',1), c=add('723-compare',2), d=add('722-check',31)
  assert.deepEqual(order(),[a,b,c,d])
  const aside={since:10,yield:true,ahead:['722']}
  save({721:{aside},722:{first:1},723:{}})
  assert.deepEqual(order(),[a,b,c,d])
  save({721:{aside},723:{started:1}})
  assert.deepEqual(order(),[c,a,b,d])
  save({721:{aside:{...aside,yield:false}},723:{started:1}})
  assert.deepEqual(order(),[a,b,c,d])
  writeFileSync(join(temp,'acceptance-721.jsonl'),JSON.stringify({kind:'cause',episode:{...aside,since:20}}))
  assert.deepEqual(order(),[c,a,b,d])
  save({721:{closed:true,aside},723:{started:1}})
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
  copyGate(frozen)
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

// The card shapes: an app lane names its tree by number (sweep-run maps
// 801 to <lane parent>/acp-lane-801), a lane of another repository names that
// repository, its exact branch and its home branch (lanes/712.json and 9001.json here).
function shaped(t) {
  const f=fixture(t), {root,save}=f
  const run=cwd=>(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],
    {cwd,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  const git=run(root)
  git('init','-q','-b','dev')
  git('commit','--allow-empty','-qm','base')
  git('symbolic-ref','HEAD','refs/heads/711-far-lane')
  git('commit','--allow-empty','-qm','far')
  const far=git('rev-parse','HEAD')
  const tree=join(root,'acp-lane-801')
  git('worktree','add','-qb','712-02-example',tree,'dev')
  const lane=run(tree)
  lane('commit','--allow-empty','-qm','near')
  const near=lane('rev-parse','HEAD')
  const lanes=join(root,'.planning/workstreams/dev/lanes')
  mkdirSync(lanes,{recursive:true})
  const write=(id,row)=>writeFileSync(join(lanes,id+'.json'),JSON.stringify({lane:id,
    state:'READY TO LAND, landing gates running',tests:'goldens 199/199',blocker:'',next:'Full gates, then land on local dev.',
    mergeReady:false,time:new Date().toISOString(),question:'',beforeRelease:['service deploy'],
    landingDecision:'Gates running.',...row},null,2))
  write('711',{tree:root,sha:far,candidateSha:far,beforeLanding:['Full sweep','Walk build','Whole types']})
  write('712',{tree:'801',sha:near,candidateSha:near,beforeLanding:['Full sweep (main PC + second PC) green']})
  save({711:{started:1},712:{started:1}})
  return {...f,run,git,lane,tree,far,near,write}
}

test('an app card naming its tree by number beats a farther lane, even arriving second',t=>{
  const {add,order,write,root,far}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  assert.deepEqual(order(),[second,first])
  write('711',{tree:root,sha:far,beforeLanding:['Walk build']}) // a tie keeps arrival order
  assert.deepEqual(order(),[first,second])
})

test('a short tree that matches no folder or two folders gives no turn',t=>{
  const {add,order,write,git,root,near}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  assert.deepEqual(order(),[second,first])
  write('712',{tree:'802',sha:near,beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[first,second])
  write('712',{tree:'801',sha:near,beforeLanding:['Full sweep']})
  git('worktree','add','-q','--detach',join(root,'old-801'),'dev')
  assert.deepEqual(order(),[first,second])
})

test('a stale sha, a moved tip or a merged branch behind a short tree gives no turn',t=>{
  const {add,order,write,git,lane,near}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  write('712',{tree:'801',sha:'b'.repeat(40),beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[first,second])
  write('712',{tree:'801',sha:near,beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[second,first])
  lane('commit','--allow-empty','-qm','moved tip')
  assert.deepEqual(order(),[first,second])
  write('712',{tree:'801',sha:lane('rev-parse','HEAD'),beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[second,first])
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','branch','-f','dev','712-02-example')
  assert.deepEqual(order(),[first,second])
})

test('a card from another repository verifies its exact branch, home and tree there',t=>{
  const {add,order,write,run,root}=shaped(t)
  const other=join(root,'other')
  mkdirSync(other)
  const og=run(other)
  og('init','-q','-b','example/other-home')
  og('commit','--allow-empty','-qm','base')
  const engine=join(root,'other-engine')
  og('worktree','add','-qb','example/engine-branch-a',engine,'example/other-home')
  const eg=run(engine)
  eg('commit','--allow-empty','-qm','scale')
  const tip=eg('rev-parse','HEAD')
  const card={tree:'engine',sha:tip,candidateSha:tip,blockerOwner:'other project',
    landingBlocker:{check:'01a in flight',owner:'other project',at:new Date().toISOString()},
    landingDecision:'HOLD: 01a Task 3 evidence open',beforeLanding:['Task 4 whole check']}
  write('9001',card)
  const first=add('711-kb',1), second=add('9001-01a-t4-check',2)
  assert.deepEqual(order(),[first,second]) // no repo: its branch is not 9001-* in this repository
  const home={repo:other,branch:'example/engine-branch-a',home:'example/other-home'}
  write('9001',{...card,...home})
  assert.deepEqual(order(),[second,first])
  for (const extra of [{branch:undefined},{home:undefined},{repo:'other'},{branch:'claude/*'},{branch:'--all'},
    {home:'example/engine-branch-a'},{branch:'example/other-home'},{repo:root},{tree:'media'},
    {sha:'c'.repeat(40)}]) {
    write('9001',{...card,...home,...extra})
    assert.deepEqual(order(),[first,second],JSON.stringify(extra))
  }
  write('9001',{...card,...home})
  assert.deepEqual(order(),[second,first])
  og('merge','-q','--ff-only','example/engine-branch-a')
  assert.deepEqual(order(),[first,second]) // merged into its home
})

test('only a v=3 queue ticket is ranked; the owner line and older formats stay barriers',t=>{
  const {add,order,dir}=shaped(t)
  const first=add('711-kb',1)
  const at=n=>(Date.now()-5*60000+n*60000)+'000000-'+(4240+n)
  const owner=at(2)
  writeFileSync(join(dir,owner),'712-media winpid=4242 start=2026-12-18T06:57:13Z v=3\n')
  assert.deepEqual(order(),[owner,first])
  for (const body of ['712-media pid=2961 winpid=4242 start=2026-12-18T06:57:13Z cwd=/c/other-engine cmd=npx vitest run --config x\n',
    '712-media winpid=4242 start=2026-12-18T06:57:13Z\n','712-media winpid=4242 start=2026-12-18T06:57:13Z cwd=/c/x\n',
    '712-media pid=2961 winpid=4242 cwd=/c/x\n','712-media winpid=99 start=2026-12-18T06:57:13Z v=3\n',
    'coordinator-sweep winpid=4242 start=2026-12-18T06:57:13Z v=3\n','712-media winpid=4242 start=soon v=3\n','incomplete']) {
    writeFileSync(join(dir,owner),body)
    const next=at(3)
    writeFileSync(join(dir,next),'712-walk winpid=4243 start=2026-12-18T06:58:13Z v=3\n')
    assert.deepEqual(order(),[first,owner,next],body)
    rmSync(join(dir,next))
  }
})

// Item 1 (deadlock): another tree's frozen gate has no landing round and orders by
// arrival; the main checkout's copy orders by priority. Each sees the other's
// ticket as head. The breaker gives the order back to arrival for every copy.
test('two gate copies, one ordering by arrival, agree on the head once the breaker passes',t=>{
  const {root,dir}=shaped(t)
  const copy=folder=>{
    const frozen=join(folder,'.deploy-temp','gate-aaaaaaaa-0000-0000-0000-000000000000')
    mkdirSync(frozen,{recursive:true})
    copyGate(frozen)
    return join(frozen,'heavy-priority.cjs')
  }
  const foreign=mkdtempSync(join(tmpdir(),'acp other tree '))
  t.after(()=>rmSync(foreign,{recursive:true,force:true}))
  const mainCopy=copy(root), otherCopy=copy(foreign)
  const head=file=>execFileSync(process.execPath,[file,dir],{windowsHide:true,encoding:'utf8'}).split(/\r?\n/)[0]
  const ticket=(label,ageMs,pid)=>{
    const at=Date.now()-ageMs, name=at+'000000-'+pid
    writeFileSync(join(dir,name),label+' winpid='+pid+' start='+new Date(at).toISOString()+' v=3\n')
    return name
  }
  // The main checkout's waiter arrived first; the nearer lane waits in the other tree.
  let mine=ticket('711-kb',BREAKER_MS-60000,301), theirs=ticket('712-media',BREAKER_MS-120000,302)
  const admitted=()=>[[mine,head(mainCopy)],[theirs,head(otherCopy)]].filter(([own,h])=>own===h).map(([own])=>own)
  assert.equal(head(mainCopy),theirs)
  assert.equal(head(otherCopy),mine)
  assert.deepEqual(admitted(),[]) // inside the breaker: neither waiter is its own head
  rmSync(join(dir,mine)); rmSync(join(dir,theirs))
  // The clock starts at the first look that found the slot free (the looks above), never at the ticket time:
  // say that look was 11 min ago, in the record both copies share.
  writeFileSync(join(root,'.deploy-temp',HELD),JSON.stringify({slots:resolve(dirname(dir)),freeSince:Date.now()-BREAKER_MS-60000}))
  mine=ticket('711-kb',BREAKER_MS+120000,301); theirs=ticket('712-media',BREAKER_MS+60000,302)
  assert.equal(head(mainCopy),mine)
  assert.equal(head(otherCopy),mine)
  assert.deepEqual(admitted(),[mine]) // past it: both copies name one head, and it goes
  const status=JSON.parse(readFileSync(join(root,'.deploy-temp',STATUS),'utf8'))
  assert.equal(status.order,'arrival')
  assert.match(status.reason,/^breaker: .* \(lane 712\) waited 11 min unadmitted/)
  assert.equal(JSON.parse(readFileSync(join(root,'.deploy-temp',HELD),'utf8')).heldAt,undefined) // nothing ever held the slot
})

// The breaker counts only a stall: time the slot stands free. A holder as the gate records one: the
// ledger's job row and slot-1's owner line (gate-slot.sh's format, job= as heavy-run.cjs writes it).
const JOB = '0b0b0b0b-0000-4000-8000-000000000001'
function hold(root, pid, startedAt, {job = true, slot = true} = {}) {
  const ledger = join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')
  mkdirSync(dirname(ledger),{recursive:true})
  writeFileSync(ledger,JSON.stringify({peaks:{},pauses:[],peers:[],active:job ? {id:JOB,pid,label:'9999-scenarios',
    type:'test:scenarios',startedAt,slot:'slot-1'} : null}))
  rmSync(join(root,'slot-1'),{recursive:true,force:true})
  if (!slot) return
  mkdirSync(join(root,'slot-1'))
  writeFileSync(join(root,'slot-1/owner'),'9999-scenarios pid=4242 winpid='+pid+' start='+startedAt+
    ' cwd=/c/x cmd=npx vitest run --config vitest.scenarios.config.ts job='+JOB+'\n')
}
const iso = ms => new Date(ms).toISOString()
const status = root => JSON.parse(readFileSync(join(root,'.deploy-temp',STATUS),'utf8'))
// The clock moves by the test; tickets and cards keep their real times.
function clock(t) {
  const start = Date.now(), at = {now:start}
  t.mock.method(Date,'now',() => at.now)
  return (min, sec = 0) => { at.now = start + min*60000 + sec*1000 }
}
const breaker = /^breaker: .* \(lane 712\) waited 11 min unadmitted with the slot free \(limit 10 min\); arrival order$/

test('a live holder of the slot for 70 minutes never trips the breaker, by its job or by its slot owner',t=>{
  const {root,add,order}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  hold(root,process.pid,iso(ownStart-1000)) // stamped 1 s before this process began: inside the 2 s slack
  const at=clock(t)
  const slots=[]
  for (const min of [1,11,30]) {
    at(min)
    assert.deepEqual(order(),[second,first],min+' min')
    assert.equal(status(root).order,'priority')
    slots.push(status(root).slot)
  }
  hold(root,process.pid,iso(ownStart-1000),{job:false}) // no ledger row: gate-slot.sh's owner holds it
  at(70)
  assert.deepEqual(order(),[second,first])
  slots.push(status(root).slot)
  assert.deepEqual(slots,[...Array(3).fill('held by job 9999-scenarios ('+JOB+')'),'held by slot-1 9999-scenarios'])
  assert.equal(JSON.parse(readFileSync(join(root,'.deploy-temp',HELD),'utf8')).heldAt,Date.now())
})

test('a slot free for 10 minutes trips the breaker, counted from when its holder left, not from the ticket time',t=>{
  const {root,add,order}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  hold(root,process.pid,iso(ownStart-1000))
  const at=clock(t)
  at(1); assert.deepEqual(order(),[second,first])
  at(70); assert.deepEqual(order(),[second,first])
  hold(root,process.pid,iso(ownStart-1000),{job:false,slot:false}) // the job ended: no ledger row, no slot folder
  at(70,6); assert.deepEqual(order(),[second,first]) // seen within 30 s: still counted held
  at(79); assert.deepEqual(order(),[second,first])
  assert.equal(status(root).slot,'free for 540 s')
  at(81); assert.deepEqual(order(),[first,second])
  assert.equal(status(root).order,'arrival')
  assert.match(status(root).reason,breaker)
})

test('a ticket queued 60 minutes ago, first seen with the slot free: the breaker trips 10 minutes after that first look',t=>{
  const {root,add,order}=shaped(t)
  const first=add('711-kb',0), second=add('712-media',1)
  const at=clock(t) // the tickets are 60 min old when priority first looks; no holder was ever recorded
  at(60); assert.deepEqual(order(),[second,first]) // the first look: free for 0 s, never 60 min
  assert.equal(status(root).slot,'free for 0 s')
  assert.equal(status(root).order,'priority')
  at(69,59); assert.deepEqual(order(),[second,first])
  at(70); assert.deepEqual(order(),[second,first]) // exactly the limit: not over it
  at(71); assert.deepEqual(order(),[first,second])
  assert.equal(status(root).order,'arrival')
  assert.match(status(root).reason,breaker)
})

test('a holder that died frees the slot from its death: its process exited',async t=>{
  const {root,add,order}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  const stamp=iso(Date.now())
  const child=spawn(process.execPath,['-e','setTimeout(()=>{},600000)'],{stdio:'ignore',windowsHide:true})
  t.after(()=>child.kill())
  await once(child,'spawn')
  hold(root,child.pid,stamp)
  const at=clock(t)
  at(60); assert.deepEqual(order(),[second,first]) // an hour behind a live job: priority stands
  assert.match(status(root).slot,/^held by job 9999-scenarios \(/)
  const gone=once(child,'exit')
  child.kill()
  await gone
  const exists=pid => { try { process.kill(pid,0); return true } catch (e) { return e.code === 'EPERM' } }
  for (let i=0; i<40 && exists(child.pid); i++) await delay(50)
  assert.equal(exists(child.pid),false)
  at(69); assert.deepEqual(order(),[second,first])
  assert.equal(status(root).slot,'free for 540 s')
  at(71); assert.deepEqual(order(),[first,second])
  assert.match(status(root).reason,breaker)
})

test('a holder that died frees the slot from its death: its PID now runs a program begun over 2 s after its stamp',t=>{
  const {root,add,order}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  hold(root,process.pid,iso(ownStart-1000))
  const at=clock(t)
  at(60); assert.deepEqual(order(),[second,first])
  hold(root,process.pid,iso(ownStart-5000)) // the PID's process began 5 s after the stamp: another program
  at(60,6); assert.deepEqual(order(),[second,first]) // seen within 30 s: still counted held
  at(69); assert.deepEqual(order(),[second,first])
  assert.equal(status(root).slot,'free for 540 s')
  at(71); assert.deepEqual(order(),[first,second])
  assert.match(status(root).reason,breaker)
})

test('the nearest-lane probe judges the breaker on the real queue slots, not on its copy folder',t=>{
  const {root,add,dir}=shaped(t)
  add('711-kb',1); const second=add('712-media',2)
  hold(root,process.pid,iso(ownStart-1000),{job:false}) // only slot-1's owner holds it
  const at=clock(t)
  at(70)
  assert.equal(nearestTicket(dir,root),second)
})

// Item 2: a card from any repository whose sha is already in the main checkout's dev.
test('a card whose sha is already in the main dev earns no turn, from another repository too',t=>{
  const {add,order,write,run,root}=shaped(t)
  const other=join(root,'clone')
  run(root)('clone','-q','--no-checkout',root,other)
  const og=run(other)
  const base=og('rev-parse','refs/remotes/origin/dev')
  og('checkout','-q','--orphan','example/scale-home')
  og('commit','--allow-empty','-qm','unrelated home')
  og('checkout','-q','-b','example/scale-branch',base)
  const first=add('711-kb',1), second=add('9001-scale',2)
  const card={lane:'9001',repo:other,branch:'example/scale-branch',home:'example/scale-home',tree:other,sha:base,
    beforeLanding:['Task 4 check']}
  write('9001',card)
  assert.deepEqual(order(),[first,second]) // base is dev's tip in the main checkout
  og('commit','--allow-empty','-qm','new work')
  write('9001',{...card,sha:og('rev-parse','HEAD')})
  assert.deepEqual(order(),[second,first]) // the same card on a sha the main checkout does not hold
})

test('a card naming the main repository needs a <lane>- branch and home dev',t=>{
  const {add,order,write,root,tree,near,far}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  const card={tree:'801',sha:near,repo:root,branch:'712-02-example',home:'dev',beforeLanding:['Full sweep']}
  write('712',card)
  assert.deepEqual(order(),[second,first])
  for (const extra of [{home:'711-far-lane'},{repo:tree,home:'711-far-lane'},
    {branch:'711-far-lane',sha:far,tree:root,home:'712-02-example'}]) {
    write('712',{...card,...extra})
    assert.deepEqual(order(),[first,second],JSON.stringify(extra))
  }
})

// Item 3: a relative tree with a slash resolved against whatever folder the waiter ran in.
test('a relative tree path gives no turn; a full path or a bare short id does',t=>{
  const {add,order,write,tree,near}=shaped(t)
  const first=add('711-kb',1), second=add('712-media',2)
  const rel=relative(process.cwd(),tree)
  assert.ok(/[\\/]/.test(rel) && !require('node:path').isAbsolute(rel),rel)
  write('712',{tree:rel,sha:near,beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[first,second])
  for (const ok of [tree,'801']) {
    write('712',{tree:ok,sha:near,beforeLanding:['Full sweep']})
    assert.deepEqual(order(),[second,first],ok)
  }
})

// Item 5: every unverified card says why in one status file, rewritten each poll, never on stderr.
test('every waiting lane has its card verdict in the status file, rewritten on each ordering',t=>{
  const {root,add,order,write,dir,near}=shaped(t)
  const file=join(root,'.deploy-temp',STATUS)
  const read=()=>JSON.parse(readFileSync(file,'utf8'))
  const card=name=>read().tickets.find(r=>r.name===name).card
  const first=add('711-kb',1), second=add('712-media',2), third=add('713-types',3)
  assert.deepEqual(order(),[second,first,third])
  assert.equal(read().order,'priority')
  assert.match(card(second),/^verified: 1 landing checks left/)
  assert.equal(card(third),'no lane card')
  write('712',{tree:'801',sha:'b'.repeat(40),beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[first,second,third])
  assert.equal(read().order,'arrival')
  assert.equal(card(second),'sha is not the tip of the unmerged branch')
  write('712',{tree:'sub/801',sha:near,beforeLanding:['Full sweep']})
  order()
  assert.equal(card(second),'tree is neither a full path nor a bare short id')
  writeFileSync(join(dir,third),'713-types winpid=104 start=2026-12-18T06:57:13Z\n')
  order()
  assert.equal(card(third),'barrier: not a v=3 queue ticket')
  rmSync(join(root,'.deploy-temp/round-state.json'))
  const cli=join(root,'.deploy-temp','gate-bbbbbbbb-0000-0000-0000-000000000000')
  mkdirSync(cli)
  copyGate(cli)
  const run=require('node:child_process').spawnSync(process.execPath,['--no-warnings',join(cli,'heavy-priority.cjs'),dir],
    {windowsHide:true,encoding:'utf8'})
  assert.equal(run.status,0)
  assert.equal(run.stderr,'')
  assert.match(read().reason,/^no readable landing round in /)
  assert.ok(existsSync(file))
})

// A lane card's home (absent = dev) is where its landing is looked for; track cards
// (a track field) may name a branch without the <id>- prefix; a phase card's home is dev or the
// branch of a track card whose own home is dev.
function homed(t) {
  const f=shaped(t), {root,git,run,write,near}=f
  git('branch','9202-track-a','dev')
  const track=join(root,'acp-lane-820')
  git('worktree','add','-q',track,'9202-track-a')
  const trackSha=run(track)('rev-parse','HEAD')
  write('9202',{tree:track,sha:trackSha,branch:'9202-track-a',track:'track-a',beforeLanding:['Daily landing']})
  return {...f,track,trackGit:run(track),near}
}

test('p1: a card whose sha is merged into its home 9202-track-a (not into dev) earns no turn',t=>{
  const {add,order,write,trackGit,near}=homed(t)
  const first=add('711-kb',1), second=add('712-media',2)
  write('712',{tree:'801',sha:near,home:'9202-track-a',beforeLanding:['Full sweep']})
  trackGit('-c','user.name=Fixture','-c','user.email=test@example.invalid','merge','-q','--no-ff','-m','land 712',near)
  assert.deepEqual(order(),[first,second])
})

test('p2: the same card with its sha in neither its home nor dev ranks (guard)',t=>{
  const {add,order,write,near}=homed(t)
  const first=add('711-kb',1), second=add('712-media',2)
  write('712',{tree:'801',sha:near,home:'9202-track-a',beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[second,first])
})

test('p3: a track card 9205 on branch side-site ranks a 9205-labelled ticket',t=>{
  const {add,order,write,git,run,root}=shaped(t)
  const site=join(root,'acp-lane-site')
  git('worktree','add','-qb','side-site',site,'dev')
  const sg=run(site)
  sg('commit','--allow-empty','-qm','site work')
  write('9205',{tree:site,sha:sg('rev-parse','HEAD'),branch:'side-site',track:'site',beforeLanding:['Walk']})
  const first=add('711-kb',1), second=add('9205-walk',2)
  assert.deepEqual(order(),[second,first])
})

test('p4: a phase card whose home names no dev-homed track card is refused; a dev-homed track branch is accepted',t=>{
  const {add,order,write,root,near}=homed(t)
  const first=add('711-kb',1), second=add('712-media',2)
  write('712',{tree:'801',sha:near,home:'nowhere-track',beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[first,second])
  write('9299',{tree:'801',sha:near,branch:'9299-nested',track:'nested',home:'9202-track-a',beforeLanding:['x']})
  write('712',{tree:'801',sha:near,home:'9299-nested',beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[first,second]) // that track's own home is not dev
  write('712',{tree:'801',sha:near,repo:root,branch:'712-02-example',home:'9202-track-a',beforeLanding:['Full sweep']})
  assert.deepEqual(order(),[second,first]) // a main-repo card homed on a dev-homed track
})

test('p5: homeOf, treeOf, cards and trackCards read the card fields',t=>{
  const {homeOf,treeOf,cards,trackCards,readCard}=require('./heavy-priority.cjs')
  const {root,track}=homed(t)
  assert.equal(homeOf({}),'dev')
  assert.equal(homeOf(undefined),'dev')
  assert.equal(homeOf({home:'a/../b'}),'dev')
  assert.equal(homeOf({home:'--all'}),'dev')
  assert.equal(homeOf({home:'9202-track-a'}),'9202-track-a')
  // A 3-digit tree is acp-lane-<id> in ACP_LANE_PARENT, by default the main checkout's parent.
  const parent=process.env.ACP_LANE_PARENT
  try {
    delete process.env.ACP_LANE_PARENT
    assert.equal(treeOf({lane:'701',tree:'803'},root),resolve(dirname(root),'acp-lane-803').replaceAll('\\','/'))
    process.env.ACP_LANE_PARENT=join(root,'lanes')
    assert.equal(treeOf({lane:'712',tree:'801'},root),resolve(root,'lanes','acp-lane-801').replaceAll('\\','/'))
  } finally { if (parent===undefined) delete process.env.ACP_LANE_PARENT; else process.env.ACP_LANE_PARENT=parent }
  assert.equal(treeOf({lane:'9202',tree:track},root),track.replaceAll('\\','/'))
  assert.equal(treeOf({lane:'1',tree:'nothing-here'},root),null)
  assert.equal(treeOf({lane:'1',tree:'sub/801'},root),null)
  assert.deepEqual(cards(root).map(c=>c.lane),['711','712','9202'])
  assert.deepEqual(trackCards(root).map(c=>c.lane),['9202'])
  assert.equal(readCard(root,'9202').branch,'9202-track-a')
  assert.equal(readCard(root,'9203'),null)
})

// acp.28: track-land runs (track-land.mjs --run) carry no beforeLanding checks on their cards; they rank among
// themselves by the rows left in their plan.json, fewest first, then arrival.
function tracked(t) {
  const f=fixture(t), {root,save}=f
  save({})
  const lanes=join(root,'.planning/workstreams/dev/lanes')
  mkdirSync(lanes,{recursive:true})
  const card=(id,extra={})=>writeFileSync(join(lanes,id+'.json'),JSON.stringify({lane:id,beforeLanding:[],beforeRelease:[],...extra}))
  // A run of lane id at sha with n rows that run, and one none row that runs nothing; finished(k) writes the row
  // files of its first k rows as track-land does (<name>-<stamp>.json and .log).
  const run=(id,sha,n)=>{
    const tree=join(root,'acp-lane-'+id), dir=join(tree,'.deploy-temp','track-land-'+sha.slice(0,10))
    card(id,{tree,sha,branch:id+'-work',home:'9202-track-a'})
    mkdirSync(dir,{recursive:true})
    const configs=Array.from({length:n},(_,i)=>({config:'vitest.c'+i+'.config.ts',name:'c'+i,mode:i%2 ? 'files' : 'whole'}))
    configs.splice(1,0,{config:'vitest.idle.config.ts',name:'idle',mode:'none'})
    const plan=join(dir,'plan.json')
    writeFileSync(plan,JSON.stringify({lane:id,sha,configs}))
    const finished=k=>{ for (let i=0;i<k;i++) for (const ext of ['json','log']) writeFileSync(join(dir,'c'+i+'-mxaaaaaa.'+ext),'{}') }
    return {dir,plan,label:i=>id+'-reach-'+sha.slice(0,10)+'-c'+i,finished}
  }
  const verdict=name=>status(root).tickets.find(r=>r.name===name).card
  return {...f,card,run,verdict}
}

test('track-land: a run with 2 rows left goes before one with 20 left, though it arrived second; a tie keeps arrival',t=>{
  const {add,order,run,verdict,root}=tracked(t)
  const long=run('731','a'.repeat(40),20), near=run('738','b'.repeat(40),20)
  near.finished(18)
  const first=add(long.label(0),1), second=add(near.label(18),2)
  assert.deepEqual(order(),[second,first])
  assert.equal(status(root).order,'priority')
  assert.match(status(root).reason,/^track-land run of lane 738 \(.*, 2 rows left\) goes before /)
  assert.equal(verdict(first),'track-land: 20 of 20 rows left')
  assert.equal(verdict(second),'track-land: 2 of 20 rows left')
  const tie=add(long.label(18),3) // the same lane's later row: 2 left, arrived after the 738 ticket
  assert.deepEqual(order(),[second,first,tie])
  assert.match(status(root).reason,/^track-land run of lane 738 /) // the first of the tied runs moves; the tie keeps arrival
})

// A run files one row at a time, so each of its 38 rows joined the end of the queue behind every small lane
// test that arrived while the row before it ran. A row keeps the place its run took when it started (at in plan.json).
test('track-land: a later row goes before tickets that arrived after its run started, never before earlier ones',t=>{
  const {add,order,run,verdict,root}=tracked(t)
  const long=run('631','a'.repeat(40),20)
  const early=add('644-sync-scenarios',1), late=add('658-02-after-node',2), row=add(long.label(3),3)
  const started=at=>writeFileSync(long.plan,JSON.stringify({...JSON.parse(readFileSync(long.plan,'utf8')),at}))
  assert.deepEqual(order(),[early,late,row]) // a plan without a start time: arrival, as before
  const ms=name=>Number(/^\d{13}/.exec(name)[0])
  assert.ok(ms(early)<ms(late))
  started(new Date(ms(early)).toISOString())
  assert.deepEqual(order(),[early,row,late])
  assert.equal(status(root).order,'priority')
  assert.equal(verdict(row),'track-land: 17 of 20 rows left')
  started('not a time')
  assert.deepEqual(order(),[early,late,row])
})

test('track-land: a run whose plan cannot be read is not ranked, says why and never throws; arrival order stands',t=>{
  const {add,order,run,card,verdict,root}=tracked(t)
  const a=run('731','a'.repeat(40),20), b=run('738','b'.repeat(40),20)
  const first=add(a.label(0),1), second=add(b.label(18),2)
  const broken=[
    [()=>writeFileSync(b.plan,'{"lane":"738",'),/^track-land: no readable plan .*\/track-land-bbbbbbbbbb\/plan\.json$/],
    [()=>{ rmSync(b.plan); mkdirSync(b.plan) },/^track-land: plan\.json is not a plain file under 8 MiB$/],
    [()=>{ rmSync(b.plan,{recursive:true}) },/^track-land: no readable plan /],
    [()=>writeFileSync(b.plan,JSON.stringify({lane:'738',sha:'c'.repeat(40),configs:[]})),/another lane or sha/],
    [()=>writeFileSync(b.plan,JSON.stringify({lane:'731',sha:'b'.repeat(40),configs:[]})),/another lane or sha/],
    [()=>writeFileSync(b.plan,JSON.stringify({lane:'738',sha:'b'.repeat(40),configs:{}})),/lists no rows/],
    [()=>writeFileSync(b.plan,JSON.stringify({lane:'738',sha:'b'.repeat(40),configs:[{name:'c0',mode:'whole'}]})),
      /^track-land: row c18 is not a row of the plan$/],
    [()=>card('738',{tree:'sub/738'}),/^track-land: the tree of card 738 is not found$/],
    [()=>rmSync(join(root,'.planning/workstreams/dev/lanes/738.json')),/^track-land: no lane card$/],
  ]
  for (const [i,[breakIt,why]] of broken.entries()) {
    rmSync(b.plan,{recursive:true,force:true}); run('738','b'.repeat(40),20) // restore, then break one thing; the first run's own plan stays readable
    writeFileSync(a.plan,'not json') // neither run is ranked: arrival order
    breakIt()
    assert.deepEqual(order(),[first,second],String(i))
    assert.match(verdict(second),why,String(i))
    assert.match(verdict(first),/^track-land: no readable plan /)
    assert.equal(status(root).order,'arrival')
    assert.equal(status(root).reason,'no lane verified nearer than the arrival head')
  }
  // A ranked run goes before one that cannot be ranked (it counts as the farthest), like a verified card.
  run('738','b'.repeat(40),20)
  assert.deepEqual(order(),[second,first])
})

test('track-land: the winner never passes a ticket ahead of every run nor a ticket of the landing lane',t=>{
  const {add,order,run,card,dir,root}=tracked(t)
  card('9900',{track:'landing',tree:join(root,'acp-lane-823'),branch:'9900-landing-example',home:'dev'})
  const long=run('731','a'.repeat(40),20), near=run('738','b'.repeat(40),20)
  near.finished(18)
  const other=add('9001-03e-propose',1), far=add(long.label(0),2), short=add(near.label(18),3)
  assert.deepEqual(order(),[other,short,far]) // the other kind keeps the head; the runs swap behind it
  for (const name of [other,far,short]) rmSync(join(dir,name))
  const before=add(long.label(0),4), sweep=add('9900-sweep-0123456789-mxvbe9v6',5), after=add(near.label(18),6)
  assert.deepEqual(order(),[before,sweep,after]) // the short run never passes the landing sweep
  assert.equal(status(root).reason,'the track-land run with the fewest rows left already leads the track-land runs')
  rmSync(join(dir,before))
  const behind=add(long.label(0),7)
  assert.deepEqual(order(),[sweep,after,behind])
})

test('walk-pause in dev acp_off: a stepped-aside lane keeps its arrival priority',t=>{
  const {root,add,save,order} = fixture(t)
  const g = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,
    GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@t',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@t'}})
  const a=add('721-walk',0), b=add('721-types',1), c=add('723-compare',2), d=add('722-check',31)
  save({721:{aside:{since:10,yield:true,ahead:['722']}},723:{started:1}})
  assert.deepEqual(order(),[c,a,b,d])
  g('init','-q','-b','dev'); g('commit','-q','--allow-empty','-m','base')
  mkdirSync(join(root,'.planning'))
  writeFileSync(join(root,'.planning/config.json'),JSON.stringify({acp_off:['walk-pause']}))
  g('add','--','.planning/config.json'); g('commit','-q','-m','off','--','.planning/config.json')
  assert.deepEqual(order(),[a,b,c,d])
})
