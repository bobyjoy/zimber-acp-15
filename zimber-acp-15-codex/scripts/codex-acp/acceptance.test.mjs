import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,utimesSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {assess,assertCanWalk,agentStats,acceptanceReport,evidence} from './acceptance.mjs'
import {localClaims} from './lane-activity.mjs'
const first=Date.parse('2026-12-15T11:39:57Z'), m=60000
const walk=n=>({kind:'walk',start:first+(n-1)*m,end:first+n*m})
test('ACCEPT counts a verified open ticket only through its last observation, once across overlapping receipts',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-queue-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'.deploy-temp'))
  mkdirSync(join(root,'queue'))
  const queued=Date.parse('2026-12-15T16:47:31Z'), now=queued+32*m
  const ticket=(lane,pid,start,at,stamp=start)=>{
    const file=join(root,'queue',start+'000000-'+pid)
    writeFileSync(file,lane+'-kb-impact winpid='+pid+' start='+new Date(stamp).toISOString().replace('.000Z','Z')+' v=3\n')
    utimesSync(file,at/1000,at/1000)
  }
  ticket('626',401,queued,now)
  ticket('626',402,queued+10*m,now)
  ticket('624',403,queued,now-18000)
  ticket('624',404,queued,now)
  ticket('624',405,queued,now,queued-m)
  ticket('624',406,queued,now,now+m)
  const held=join(root,'queue',queued+'000000-407')
  writeFileSync(held,'gate-held 11111111-2222-4333-8444-555555555555\n')
  utimesSync(held,now/1000,now/1000)
  writeFileSync(join(root,'.deploy-temp/acceptance-626.jsonl'),[
    {kind:'slot',start:queued,end:queued+3*m},{kind:'merge',start:queued+5*m,end:queued+7*m}
  ].map(row=>JSON.stringify(row)).join('\n'))
  const landing={626:{started:queued-m},624:{started:queued-m}}
  const claims=localClaims(root,now,p=>p!==404)
  assert.deepEqual(claims.tickets.map(t=>t.lane),['626','626'])
  const report=acceptanceReport(root,{claims,phases:{rows:[]}},landing,{},now)
  assert.match(report,/626 33m [^|]+slot\/round\/worker\/decision\/unknown 30\/0\/0\/0\/1/)
  assert.equal(landing[624].timing.today.slot,0)
  ticket('626',401,queued,now+4*m)
  const next={626:{started:queued-m}}
  acceptanceReport(root,{claims:localClaims(root,now+4*m,()=>true),phases:{rows:[]}},next,{landing},now+3*m)
  assert.equal(next[626].timing.today.slot,33*m)
  const after={626:{started:queued-m}}
  acceptanceReport(root,{phases:{rows:[]}},after,{landing:next},now+10*m)
  assert.equal(after[626].timing.today.slot,33*m)
  assert.equal(after[626].timing.today.unknown,8*m)
})
test('prep starts the pause without a ready record or snapshot and preserves the ready target',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-prep-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'.deploy-temp'))
  const file=join(root,'.deploy-temp/acceptance-617.jsonl')
  const now=first+181*m, ready=now-m, landing={617:{first:ready}}
  const start=JSON.stringify({kind:'start',end:first})
  writeFileSync(file,start)
  assert.throws(()=>assertCanWalk(root,617,now),/Acceptance pause/)
  const text=acceptanceReport(root,{phases:{rows:[]}},landing,{},now)
  assert.match(text,/617 181m .*STOP/)
  assert.equal(landing[617].first,ready)
  assert.equal(landing[617].started,first)
  writeFileSync(file,start+'\n'+JSON.stringify({kind:'cause',end:now-1,cause:'bad mount',change:'read earlier'}))
  assertCanWalk(root,617,now)
})
test('parallel groups, nested stages, agents and wait do not double count or hide between-step gaps',()=>{
  const row=(kind,a,b)=>({kind,start:first+a*m,end:first+b*m})
  const rows=[row('sweep',0,40),row('sweep',20,60),row('sweep',122,144),row('build',150,180),
    row('types',152,177),row('agent',0,200),row('wait',90,110),row('compare',178,190)]
  const a=assess(first,first+200*m,rows)
  assert.deepEqual(a.groups,[{span:144*m,work:82*m,gap:62*m}])
  assert.equal(a.active,122*m)
  assert.equal(a.between,68*m)
  assert.equal(a.uncovered,78*m)
  assert.equal(a.unstaged,5*m)
  assert.equal(a.walks,0)
})
test('recover legacy owner/result, split stage times, separate phone control and ignore reused output',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-legacy-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const lane='626', end=first+30*m
  for(const [id,mode] of [['old','build'],['new','build'],['phone-vs-12345678-r1','walk'],['reuse','walk-build'],
    ['cached-walk','walk'],['cached-types','types']]){
    const dir=join(root,'.deploy-temp','L626-'+id)
    mkdirSync(dir,{recursive:true})
    const save=(file,data)=>writeFileSync(join(dir,file),JSON.stringify(data))
    save('run.json',{lane,id,mode,reusedFrom:id==='reuse'?'new':undefined,
      reusedCheck:id.startsWith('cached-')?{id:'source'}:undefined})
    save('owner.json',{id,startedAt:new Date(first)})
    save('result.json',{id,endedAt:new Date(end),gate:id==='old'?{type:'build-types',startedAt:new Date(first+2*m),endedAt:new Date(end)}:null})
    if(id==='new') writeFileSync(join(dir,'heavy.log'),'[landing-stage] compile '+first+' '+(first+2*m))
  }
  const rows=evidence(root,lane,0,end,[{id:lane,job:'old',end},{id:lane,job:'reuse',end}],[{id:lane,path:root}])
  const a=assess(first,end,rows)
  assert.equal(a.builds,2)
  assert.equal(a.sums.compile,2*m)
  assert.equal(a.sums.types,28*m)
  assert.equal(a.sums.compare,30*m)
  assert.equal(a.walks,0)
  assert.equal(a.active,30*m)
})
test('hours, rounds, diagnosis and change are independent of SHA and the size alert',()=>{
  assert.equal(assess(first,first+119*m,[],1).slow,false)
  assert.equal(assess(first,first+120*m,[],50).slow,true)
  assert.equal(assess(first,first+120*m,[],undefined).slow,false)
  assert.equal(assess(first,first+180*m,[],500).hold,true)
  assert.equal(assess(first,first+179*m,[walk(1),walk(2)]).hold,false)
  const rows=[walk(1),walk(2),walk(3)]
  assert.equal(assess(first,first+3*m,rows).hold,true)
  rows.push({kind:'cause',end:first+4*m,cause:'Bad selector',change:'Use stable role'})
  assert.equal(assess(first,first+5*m,rows).hold,false)
  assert.equal(assess(first,first+6*m,[...rows,walk(5)]).hold,true)
  assert.equal(assess(first,first+181*m,rows).hold,true)
})
test('walk admission reads fresh markers, deduplicates running jobs and isolates lanes',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-accept-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=join(root,'.deploy-temp'), jobs=join(dir,'heavy-completions')
  mkdirSync(jobs,{recursive:true})
  const put=(name,data)=>writeFileSync(join(dir,name),JSON.stringify(data))
  const landing={617:{first},624:{first}}
  const now=first+30*m
  put('round-state.json',{landing})
  for(const n of [1,2,3]){
    const id=String(n).repeat(36)
    const r={id,lane:'617',label:'617-walk-0123456789-abcdefgh',startedAt:new Date(first+n*m),endedAt:new Date(first+(n+1)*m)}
    put('heavy-completions/'+id+'.json',r)
    put('heavy-completions/'+id+'.running.json',{...r,supervisorStartedAt:r.startedAt})
  }
  assert.throws(()=>assertCanWalk(root,617,now),/Acceptance pause/)
  assertCanWalk(root,624,now)
  const text=acceptanceReport(root,{phases:{rows:[]},sessions:[]},landing,{},now)
  assert.match(text,/617 30m .*3 walks .*STOP/)
  put('acceptance-617.jsonl',{kind:'cause',end:now-1,cause:'faulty comparison',change:'use corrected comparison'})
  assertCanWalk(root,'617',now)
})
test('bounded lane attribution excludes other lanes and clips active spans',()=>{
  const db=new DatabaseSync(':memory:')
  db.exec("CREATE TABLE threads(agent_path,created_at,updated_at,tokens_used); INSERT INTO threads VALUES ('/root/review617',1,21,30),('/root/compare617',4,7,10),('/root/test6170',1,2,500),('/root/old617',0,1,700)")
  assert.deepEqual(agentStats(db,'617',1000,10000),{agent:12000,compare:3000,count:2,tokens:40})
  db.close()
})
