import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,utimesSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {births,jobAlert,jobRecord,legacyGuards,outstanding,planningJobs,settleLost,settledLine} from './heavy-jobs.mjs'
import {selectWork} from './parallel-work.mjs'
import {frameworkUrl} from './layout.mjs'
const {register}=(await import(frameworkUrl('heavy-detached.cjs'))).default

const when=Date.parse('2026-12-15T17:51:49Z')
const date=ms=>new Date(ms).toISOString()
const attempt=()=>({id:randomUUID(),lane:'626',label:'626-render-local-0123456789-r1',
  supervisorPid:40268,supervisorStartedAt:date(when),ticket:when+'000000-40268'})
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'gate-lost-'))
  const dir=join(root,'.deploy-temp/heavy-completions')
  mkdirSync(dir,{recursive:true})
  t.after(()=>{if (dirname(root)===resolve(tmpdir())) rmSync(root,{recursive:true,force:true})})
  const put=(row,suffix='running.json')=>writeFileSync(join(dir,row.id+'.gate.'+suffix),JSON.stringify(row))
  const scan=owners=>outstanding(root,Date.now(),DatabaseSync,()=>new Map(owners))
  return {root,dir,put,scan,alert:owners=>jobAlert(scan(owners))}
}

test('a backlog of LOST jobs cannot hide live or uncertain owners in the bounded alert',()=>{
  const lost=Array.from({length:71},(_,i)=>({status:'lost',id:'lost-'+i}))
  const unknown={status:'unknown',label:'681-01-types',id:'check',owners:[[47856]]}
  const orphan={status:'orphan',label:'631-scene',id:'live',owners:[[39428]]}
  for (const extra of [[unknown],[orphan],[unknown,orphan]]) {
    const jobs=[...lost,...extra], alert=jobAlert(jobs)
    assert.deepEqual(jobs,[...lost,...extra])
    assert.ok(alert.includes('LIVE ORPHAN '+Number(extra.includes(orphan))+
      ', VERIFY '+Number(extra.includes(unknown))+', LOST 71'))
    if (extra.includes(unknown)) assert.match(alert,/VERIFY 681-01-types check PID 47856, LOST job lost-0/)
    if (extra.includes(orphan)) assert.match(alert,/LIVE ORPHAN 631-scene live PID 39428, (VERIFY|LOST)/)
    assert.equal(alert.match(/LOST job lost-/g).length,16-extra.length)
    assert.ok(alert.includes('+'+(jobs.length-16)+' more | check heavy-completions'))
  }
})

test('a queued gate reporting zero without a child is a failed check, including old frozen writers',t=>{
  const {dir,put}=fixture(t), row={...attempt(),queuedAt:date(when),code:0,outcome:'passed',endedAt:date(when+5000)}
  const read=()=>jobRecord(join(dir,row.id+'.gate.json'),row.id,true,false,when+6000)
  put(row,'json')
  assert.equal(read().outcome,'failed')
  assert.equal(read().code,70)
  put({...row,admittedAt:date(when+500),childPid:98,childAt:date(when+1000)},'json')
  assert.equal(read().outcome,'passed')
})

function heldGate(count=12) {
  const holds=Array.from({length:count},(_,i)=>({
    why:i%2?'is queued behind 12 earlier tickets':'is not at the head of the queue',
    need:1667080192,free:6851629056,
    unmarked:Array.from({length:5},(_,j)=>(when-1)+'000000-'+(44000+j)),
    from:date(when+i*100),to:date(when+i*100+80),times:2,
  }))
  const row={...attempt(),queuedAt:date(when),holds,monitorPid:39428,monitorAt:date(when+2000)}
  assert.ok(Buffer.byteLength(JSON.stringify(row))>2048)
  return row
}

test('gate wait history preserves lane and ownership without using a later same-label exit',t=>{
  const {put,scan}=fixture(t), row={...heldGate(),childPid:40536,childAt:date(when+2500)}
  put(row)
  put({...row,id:randomUUID(),holds:[],admittedAt:date(when+2200),code:0,outcome:'passed',endedAt:date(when+3000)},'json')
  const check=(supervisor,monitor,child)=>scan([[40268,supervisor],[39428,monitor],[40536,child]])
    .map(j=>[j.id,j.lane,j.status])
  assert.deepEqual(check(when,null,null),[])
  assert.deepEqual(check(null,when,null),[[row.id,row.lane,'orphan']])
  assert.deepEqual(check(null,null,when),[[row.id,row.lane,'orphan']])
  assert.deepEqual(check(null,null,undefined),[[row.id,row.lane,'unknown']])
  assert.deepEqual(check(null,null,null),[[row.id,row.lane,'lost']])
  put({...row,holds:[],code:125,outcome:'guard-stop',endedAt:date(when+3000)},'json')
  assert.deepEqual(check(null,null,null),[])
})

test('nine holds on a walk keep the unknown lane',t=>{
  const {put,scan}=fixture(t), row={...heldGate(9),lane:'?',label:'walk-9346-04'}
  put(row)
  assert.deepEqual(scan([[40268,null],[39428,null]]).map(j=>[j.lane,j.status]),[['?','lost']])
})

test('seven historical gate IDs stay independent and the unassigned walk holds machine work',t=>{
  const {put,scan}=fixture(t)
  // Real ID, lane, label and hold counts. Use fixture timestamps and owners for the numeric lanes.
  const known=[
    ['0f49c314-ad3f-4938-95d9-5ab0750beb9a','9700','9700-land-2ea42d5aef-pkg-service-a',12],
    ['1a4d83f4-7b79-4c29-b046-ba8ccc16e123','9340','9340-01-t2-row-files-scene3d',9],
    ['1aa3eae0-f0d2-43ff-9055-aeee9fdbd4ea','681','681-02-types',12],
    ['1c93bf5b-4414-452c-96a7-6a7f9150ef04','9325','9325-07-equal-library',12],
    ['ac3d145f-7c73-4a36-a1c8-82db0d7401e4','9340','9340-01-tsc',12],
    ['e78542cf-9492-4225-b912-463bddf8c76f','9341','9341-01-tsc',12],
    ['ed6ec982-53b2-4b0c-adcb-c7a0e770964a','642','642-02-node-render',12],
  ]
  const team={sessions:[{role:'coord',status:'active'}],limit:3}
  const build=phase=>({phase,id:phase+'-01',area:phase,step:'build',reason:'ready'})
  const control=build('888'), owners=[[40268,null],[39428,null],[29272,null]]
  for (const [id,lane,label,count] of known) {
    const row={...heldGate(count),id,lane,label}
    if (lane==='642') Object.assign(row,{childPid:29272,childAt:date(when+2500)})
    put(row)
  }
  const issues=scan(owners)
  assert.equal(issues.length,7)
  for (const [id,lane,label] of known) {
    const issue=issues.find(j=>j.id===id)
    assert.deepEqual([issue.lane,issue.label,issue.status],[lane,label,'lost'])
    const decision=selectWork([build(lane),control],{...team,issues:[issue]})
    assert.deepEqual(decision.reasons,[lane+'-01 reconcile job'])
    assert.deepEqual(decision.picks,[control])
  }
})

test('acp.71: a job whose launcher died closes itself: no result for a started one, withdrawn for one that never started',t=>{
  const {root,dir,put}=fixture(t), now=Date.now(), at=now-3600000, gone=()=>new Map([[40268,null],[39428,null],[29272,null]])
  const queued={...heldGate(12),id:randomUUID(),lane:'?',label:'walk-9346-04'}
  const started={...heldGate(12),id:randomUUID(),lane:'642',label:'642-02-node-render',admittedAt:date(when+2200),childPid:29272,childAt:date(when+2500)}
  const evidence=join(root,'evidence'), detached={id:randomUUID(),lane:'626',label:'626-types-x',evidence,supervisorPid:40268,supervisorStartedAt:date(when)}
  detached.label='626-types-'+detached.id.slice(0,8)
  mkdirSync(evidence)
  put(queued); put(started)
  writeFileSync(join(dir,detached.id+'.running.json'),JSON.stringify(detached))
  const file=(row,end)=>join(dir,row.id+(row===detached?'':'.gate')+end), json=p=>JSON.parse(readFileSync(p,'utf8'))
  const settle=(probe=gone,clock=now)=>settleLost(root,{now:clock,probe,DatabaseSync})
  assert.deepEqual(settle(),[],'the last sign of life is a moment old')
  for (const row of [queued,started,detached]) utimesSync(file(row,'.running.json'),at/1000,at/1000)
  for (const alive of [new Map([[40268,when],[39428,null],[29272,null]]),new Map([[40268,null],[39428,undefined],[29272,undefined]])])
    assert.ok(!settle(()=>alive).some(j=>j.id===started.id || j.id===queued.id),'a living or unknown process keeps its record')
  assert.deepEqual(new Set(settle().map(j=>[j.label,j.never].join())),new Set(['walk-9346-04,true','642-02-node-render,false']))
  const [q,s,d]=[queued,started,detached].map(row=>json(file(row,'.json')))
  assert.deepEqual([q.outcome,q.code,q.endedAt,q.lost],['withdrawn',143,date(Math.trunc(at)),true])
  assert.deepEqual([s.outcome,s.code,s.reason,d.outcome,d.code],['failed',70,'LAUNCHER_GONE','failed',70])
  assert.equal(json(join(evidence,'result.json')).lost,true)
  assert.deepEqual(outstanding(root,now,DatabaseSync,gone),[])
  assert.equal(jobRecord(file(started,'.json'),started.id,true,false,now).outcome,'failed','the watchers can read it')
  assert.deepEqual(readdirSync(dir).filter(n=>n.includes('running')||n.endsWith('.tmp')||n.endsWith('.lease')),[])
  assert.match(settledLine([{label:'a',at:now,never:true},{label:'b',at:now},{label:'c',at:0}],now),/a \(never started\), b \(no result, start it again\), 1 older than a day/)
})
test('acp.71: a real end record wins over the closing one, and a lost record never blocks the plan of its lane',t=>{
  const {root,dir,put}=fixture(t), now=Date.now(), row={...heldGate(12),lane:'9701',label:'9701-x'}
  put(row); utimesSync(join(dir,row.id+'.gate.running.json'),1,when/1000+9)
  const end={...row,code:1,outcome:'failed',endedAt:date(when+3000)}
  put(end,'json')
  assert.deepEqual(settleLost(root,{now,probe:()=>new Map([[40268,null],[39428,null]]),DatabaseSync}),[])
  assert.equal(JSON.parse(readFileSync(join(dir,row.id+'.gate.json'),'utf8')).code,1)
  rmSync(join(dir,row.id+'.gate.json'))
  put(row); utimesSync(join(dir,row.id+'.gate.running.json'),1,when/1000+9)
  const {issues,settled}=planningJobs(root,undefined,{now,probe:()=>new Map([[40268,null],[39428,null]])})
  assert.deepEqual(issues,[])
  assert.match(settledLine(settled,now),/LOST JOBS closed/)
})


test('626 r1: no finish watcher, no ticket or result, PID 40268 recycled by a different job',t=>{
  const {put,alert}=fixture(t), row=attempt()
  put(row)
  assert.match(alert([[40268,null]]),/LOST 626-render-local-0123456789-r1 .* PID 40268 .*no replay/)
  // Pin moved (gate review fix): a start up to 2 s after the stamp is the same process; it was when+1000.
  assert.match(alert([[40268,when+2001]]),/LOST/)
  assert.equal(alert([[40268,when+1500]]),'')
  assert.equal(alert([[40268,when-500]]),'')
  assert.match(alert([]),/VERIFY/)
  put({...row,code:0,outcome:'passed',endedAt:date(when+5000)},'json')
  assert.equal(alert([[40268,null]]),'')
})

test('631 missing Bash, ticket and slot can still have a live guard or child',t=>{
  const {put,alert}=fixture(t)
  const row={...attempt(),label:'631-suite-4444444444-mxp1vfle',lane:'631',
    supervisorPid:20956,ticket:when+'000000-20956',monitorPid:39428,monitorAt:date(when+2000),
    childPid:40536,childAt:date(when+2500)}
  put(row)
  const orphan=(monitor,child)=>alert([[20956,null],[39428,monitor],[40536,child]])
  assert.match(orphan(when+1500,when+2200),/LIVE ORPHAN 631-suite.*39428\/40536/)
  assert.match(orphan(null,when+2200),/LIVE ORPHAN/)
  assert.match(orphan(null,null),/LOST/)
  put({...row,code:125,outcome:'guard-stop',endedAt:date(when+5000)},'json')
  assert.equal(orphan(null,null),'')
})

test('one dead supervisor and its own gate reconcile as one incident until a matching outcome',t=>{
  const {dir,put,scan}=fixture(t), parent=randomUUID()
  const label='626-render-local-0123456789-'+parent.slice(0,8)
  const owner={id:parent,lane:'626',label}
  const release=register(owner,dir)
  put({...attempt(),parent,label})
  assert.equal(scan([[40268,when]]).length,0)
  release()
  assert.deepEqual(scan([[40268,when]]).map(j=>j.status),['orphan'])
  assert.deepEqual(scan([[40268,null]]).map(j=>[j.status,j.id]),[['lost',parent]])
  writeFileSync(join(dir,parent+'.json'),JSON.stringify({...owner,endedAt:date(Date.now()),code:1,outcome:'failed'}))
  assert.deepEqual(scan([[40268,null]]),[])
})

test('a live 631 guard predating registration is surfaced once even without a Bash claim',t=>{
  const {root}=fixture(t), folder=join(root,'.planning/workstreams/dev')
  mkdirSync(folder,{recursive:true})
  const active={id:randomUUID(),pid:39428,label:'631-suite-4444444444-mxp1vfle',startedAt:date(when)}
  writeFileSync(join(folder,'HEAVY-PAUSES.json'),JSON.stringify({active}))
  const check=(start,busy=[],issues=[])=>legacyGuards(root,{busy:new Set(busy)},issues,when+10000,()=>new Map([[39428,start]]))
  const alert=check(when-500)
  assert.match(jobAlert(alert),/LIVE ORPHAN 631-suite-.*39428/)
  assert.deepEqual(check(when-500,[],alert),[])
  assert.deepEqual(check(when-500,['631']),[])
  // Pin moved (gate review fix): a start up to 2 s after the stamp is the same process; it was when+500.
  assert.deepEqual(check(when+2001),[])
  assert.match(jobAlert(check(when+1500)),/LIVE ORPHAN 631-suite-/)
  assert.deepEqual(check(null),[])
})

test('malformed, incomplete or mismatched evidence needs verification and cannot fabricate a loss',t=>{
  const {dir,put,alert}=fixture(t), row=attempt()
  put({...row,supervisorPid:0})
  put({...attempt(),lane:'624'})
  put({...attempt(),monitorPid:41234})
  const partial=attempt()
  put(partial)
  writeFileSync(join(dir,partial.id+'.gate.json'),'{')
  const wrong=attempt()
  put(wrong)
  put({...wrong,code:0,outcome:'failed',endedAt:date(when+1)},'json')
  const value=alert([[40268,null]])
  assert.match(value,/VERIFY/)
  assert.doesNotMatch(value,/LOST/)
})

test('read-only local start-time probe binds a live process, no command inspection',()=>{
  const now=Date.now(), stamps=births([process.pid])
  assert.ok(stamps.get(process.pid)>0 && stamps.get(process.pid)<=now)
})

test('Windows denied PID needs one precise birth before a reused supervisor releases planning',t=>{
  const {root,dir}=fixture(t), save=(file,data)=>writeFileSync(file,JSON.stringify(data)+'\n')
  const check=probe=>({holds:planningJobs(root,undefined,{now:Date.parse('2026-12-30T14:24:57.322Z'),probe}).issues})
  const job={id:'3496c294-519e-4ed4-af62-38d791184d49',lane:'693',label:'693-02-copies-chat',
    ticket:'1798035896237596200-33076',supervisorPid:33076,supervisorStartedAt:'2026-12-23T14:24:56.490Z',
    queuedAt:'2026-12-23T14:24:56.490Z',monitorPid:35556,monitorAt:'2026-12-23T14:31:50.663Z'}
  save(join(dir,job.id+'.gate.running.json'),job)
  const signal=(id,mode)=>{
    assert.equal(mode,0)
    throw Object.assign(new Error(),{code:id===33076?'EPERM':'ESRCH'})
  }
  const now=Date.parse('2026-12-30T14:24:57.322Z')
  const scan=output=>check(ids=>births(ids,{platform:'win32',signal,now,query:command=>{
    assert.match(command,/Get-CimInstance Win32_Process .*ProcessId=33076/)
    if (output===null) throw Error('CIM failed')
    return output
  }}))
  const reused='33076 1798640258873\r\n'
  assert.deepEqual(scan(reused).holds.map(j=>[j.label,j.status]),[[job.label,'lost']])
  for (const bad of [null,'','33076 0','33077 1798640258873',reused+reused,'33076 '+(now+1)]) {
    const holds=scan(bad).holds
    assert.equal(holds.find(j=>j.id===job.id)?.status,'unknown')
  }
  assert.deepEqual(scan('33076 '+(Date.parse(job.supervisorStartedAt)+2000)).holds,[])
})

test('terminal publication during a liveness scan wins immediately',t=>{
  const {root,put}=fixture(t), row=attempt()
  put(row)
  const events=outstanding(root,Date.now(),DatabaseSync,()=>{
    put({...row,endedAt:date(when+1),code:1,outcome:'failed'},'json')
    return new Map([[40268,null]])
  })
  assert.deepEqual(events,[])
})
