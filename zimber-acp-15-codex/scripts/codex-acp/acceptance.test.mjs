import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,utimesSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {arrivalFor} from './round-report.mjs'
import {landingSummary,homeArrival} from './landing-time.mjs'
import {dayStart,lastGreen,stepAside} from './step-aside.mjs'
import {assess,assertCanWalk,agentStats,acceptanceReport,currentPolicy,evidence} from './acceptance.mjs'
import {localClaims} from './lane-activity.mjs'
const first=Date.parse('2026-12-15T11:39:57Z'), m=60000
const walk=n=>({kind:'walk',start:first+(n-1)*m,end:first+n*m})
test('only a fully verified remote sweep advances the same per-config token clock as local runs',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-remote-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const id='624', sha='a'.repeat(40), tree='b'.repeat(40), key=id+'-sets-'+sha.slice(0,10)+'-r3'
  const dir=join(root,'.deploy-temp',key.replace('-sets-','-sweep-')), job='20261215-143957-codex-'+key
  mkdirSync(dir,{recursive:true})
  const iso=n=>new Date(first+n*m).toISOString(), now=first+7*m
  const script='1'.repeat(64), pack='2'.repeat(64), manifest='3'.repeat(64)
  const keys={images:'4'.repeat(64),evals:'5'.repeat(64)}, expected={images:['one.ts'],evals:['two.ts']}
  const inventory={}, rows=[]
  let log='VERIFIED lane='+id+' sha='+sha+' inputs=12 manifest='+manifest+'\r\n'
  for(const [i,name] of Object.keys(keys).entries()) {
    const cfg='vitest.'+name+'.config.ts', files=expected[name], passed=1-i
    inventory[name]={cfg,files}
    const start=first+(2*i+1)*m,end=start+m,reportHash=String(6+i).repeat(64)
    const command='node node_modules/vitest/vitest.mjs run --config '+cfg+' --no-cache --allowOnly=false --maxWorkers=1 --testTimeout=240000 --reporter=json --outputFile=D:/work/'+key+'/'+name+'.report.json TEST_MODE=true NODE_ENV=test'
    rows.push({name,key:keys[name],command,start,end,exit:0,pid:901+i,stopped:true,children:0,ramStop:false,
      entryMiB:4600,minMiB:4470,peakMiB:240,reportHash,passed,failed:0,skipped:i,files:1})
    log+=['STARTED_AT '+name+' '+iso(2*i+1),'START '+key+' '+name+' HEAD='+sha+' RAMMiB=4700 DiskGiB=9',
      'COMMAND '+command,'VITEST_EXIT=0 PID='+(901+i)+' STOPPED=True','FREE_MIN_MiB=4470 PEAKMiB=240 CHILDREN=0 RAM_STOP=False',
      'SKIPPED '+i+' TODO=0','TOTAL '+passed+'/1 failures=0 SHA256='+reportHash+' HEAD='+sha,
      'FILE '+name+' '+files[0]+' assertions=1 passed='+passed,'ENDED_AT '+name+' '+iso(2*i+2),
      'RESULT '+name+' exit=0 count=1 passed='+passed+' files=1 missingOrFailed=0',''].join('\r\n')
  }
  log+='ACP-END '+key+' HEAD='+sha+' exit=0\r\n'
  writeFileSync(join(root,job+'.out.txt'),log)
  writeFileSync(join(root,job+'.exit'),'0')
  const proof={
    manifest:{key,sha,tree,manifest,keys,count:12,scriptHash:script,pkg:pack,guardMiB:4096,
      floors:{images:4600,evals:4600},pending:{'two.ts':1}},
    inventory:{sha,tree,inventory,remote:2,remoteFiles:2},expected,
    dispatch:{job,sha,tree,time:iso(0),script,pkg:pack},'observer-end':{job,at:iso(6),exit:0},
    receipt:{job,sha,tree,script,pack,manifest,at:iso(5),submitted:iso(0),log:join(root,job+'.out.txt'),
      logHash:createHash('sha256').update(log).digest('hex'),completed:true,success:true,exit:0,groups:2,
      files:2,passed:1,failed:0,skipped:1,minFreeMiB:4470,missing:[],issues:[],rows}
  }
  const scan=(mutate=()=>{},head=sha,until=now)=>{
    const copy=structuredClone(proof)
    mutate(copy)
    for(const [name,value] of Object.entries(copy)) writeFileSync(join(dir,name+'.json'),JSON.stringify(value))
    return evidence(root,id,0,until,[],[{path:root,id,head}],root)
  }
  const passes=scan(), green=lastGreen(passes,now)
  assert.equal(green,rows[0].end)
  assert.deepEqual(passes.map(r=>r.check),['images-'+sha])
  assert.equal(lastGreen([...passes,{kind:'suite',check:'images-'+sha,outcome:'passed',end:first+m}],now),first+m)
  assert.equal(lastGreen(passes,now+24*60*m),dayStart(now+24*60*m))
  const previous={n:6,waiting:true,since:first+5*m,causeAt:first+6*m,ahead:['625'],green:first,spent:70_000_000}
  const replay=(extra,tokens)=>stepAside({first,previous,now,rows:passes.concat(extra),green,tokens})
  assert.equal(replay([],0).waiting,true)
  const vote={kind:'approve',causeAt:previous.causeAt,reviewer:'independent',end:now-1}
  assert.equal(replay(vote,0).via,'independent yes')
  assert.equal(replay(vote,70_000_000).n,7)
  assert.equal(scan(undefined,'a'.repeat(39)+'b').length,0)
  assert.equal(scan(undefined,sha,first+6*m-1).length,0)
  for(const bad of [
    p=>p['observer-end']=null,p=>p['observer-end'].exit=1,p=>p['observer-end'].job+='x',
    p=>p.dispatch.tree=sha,p=>p.manifest.pkg=script,p=>p.manifest.keys.evals=keys.images,
    p=>p.expected.images=['other.ts'],p=>p.receipt.rows.pop(),p=>p.receipt.rows[1]=p.receipt.rows[0],
    p=>p.receipt.success=false,p=>p.receipt.completed=false,p=>p.receipt.missing.push('other'),
    p=>p.receipt.files++,p=>p.receipt.passed++,p=>p.receipt.logHash=pack,
    p=>p.receipt.rows[1].children=1,p=>p.receipt.rows[1].stopped=false,p=>p.receipt.rows[1].ramStop=true,
    p=>p.receipt.rows[1].exit=1,p=>p.receipt.rows[1].failed=1,p=>p.receipt.rows[0].end++,
    p=>p.receipt.rows[0].reportHash=script,p=>p.receipt.rows[0].command+=' --testNamePattern=fewer'
  ]) assert.equal(scan(bad).length,0,String(bad))
  writeFileSync(join(root,job+'.exit'),'1')
  assert.equal(scan().length,0)
})
test('withdrawals and refusals are slot waits, including lane evidence after a return',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-admission-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=join(root,'.deploy-temp'), jobs=join(dir,'heavy-completions')
  mkdirSync(jobs,{recursive:true})
  const lane='726', now=first+30*m, iso=n=>new Date(first+n*m).toISOString()
  const aside={n:5,since:first,waiting:false,returned:first+3*m,ahead:[]}
  const prior={landing:{726:{first,aside}}}
  const put=(name,data)=>writeFileSync(join(dir,name),JSON.stringify(data))
  put('round-state.json',prior)
  const receipt=(n,start,end,extra)=>{
    const id=String(n).repeat(36), label=lane+'-walk-1111111111-'+id.slice(0,8)
    const row={id,lane,label,startedAt:iso(start),endedAt:iso(end),...extra}
    put('heavy-completions/'+id+'.json',row)
    put('heavy-completions/'+id+'.running.json',{id,lane,label,supervisorStartedAt:iso(start)})
    const folder='L626-'+id
    mkdirSync(join(dir,folder))
    put(folder+'/run.json',{id,lane,label,mode:'walk'})
    put(folder+'/owner.json',{id,startedAt:iso(start)})
    put(folder+'/result.json',row)
  }
  // Both legacy codes remain failures. Only subsequent explicit nonstarts are exempt.
  receipt(1,0,1,{outcome:'failed',code:143})
  receipt(2,1,2,{outcome:'failed',code:75})
  receipt(3,3,15,{queuedAt:iso(3),withdrawnAt:iso(15),outcome:'withdrawn',code:143,reason:'SIGTERM'})
  for(const [n,resource] of [[4,'disk'],[5,'ram']]) {
    const end=n*5
    receipt(n,end-5,end,{queuedAt:iso(end-5),refusedAt:iso(end),outcome:'refused',code:75,
      resource,shortfall:1,reason:'cannot admit'})
  }
  const before=currentPolicy(root,lane,now)
  assert.equal(before.aside.n,5)
  assert.equal(before.aside.waiting,false)
  assertCanWalk(root,lane,now)
  const landing={726:{first}}
  const report=acceptanceReport(root,{phases:{rows:[]}},landing,prior,now)
  assert.match(report,/2 walks active 2 .*slot\/round\/worker\/decision\/unknown 22\//)
  const scan=markers=>assess(first,now,evidence(root,lane,0,now,markers,[{id:lane,path:root}]))
  for(const rows of [before.rows,[]]) assert.equal(scan(rows).walks,2)
  for(const [n,code] of [[6,75],[7,143],[8,125]]) {
    receipt(n,25,30,{queuedAt:iso(25),admittedAt:iso(29),outcome:code===125?'guard-stop':'failed',code})
  }
  const after=currentPolicy(root,lane,now)
  assert.equal(after.aside.n,6)
  assert.equal(after.aside.waiting,true)
  for(const rows of [after.rows,[]]) {
    const a=scan(rows)
    assert.equal(a.walks,5)
    assert.equal(a.sums.walk,3*m)
  }
  const changed={726:{first}}
  acceptanceReport(root,{phases:{rows:[]}},changed,prior,now)
  assert.equal(changed[726].timing.today.slot,26*m)
})
test('only slot ownership starts a live walk, and standalone refused controls only add queue time',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-pending-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=join(root,'.deploy-temp/heavy-completions')
  mkdirSync(dir,{recursive:true})
  const id='77777777-8888-4999-8aaa-bbbbbbbbbbbb',gateId='88888888-9999-4aaa-8bbb-cccccccccccc'
  const lane='726',label='726-walk-2222222222-77777777',stamp=n=>new Date(first+n*m)
  const save=(name,data)=>writeFileSync(join(dir,name+'.json'),JSON.stringify(data))
  const ticket={id:gateId,parent:id,lane,label,queuedAt:stamp(1)}
  save(id+'.running',{id,lane,label,pendingAdmission:true,gateId,supervisorStartedAt:stamp(0)})
  save(gateId+'.gate.running',ticket)
  const control='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  save(control+'.gate',{id:control,lane:'631',label:'631-control-user-a-3333333333-s1',
    queuedAt:stamp(0),refusedAt:stamp(10),endedAt:stamp(11),resource:'disk',reason:'disk short',
    shortfall:10,code:75,outcome:'refused'})
  const timing=()=>{
    const landing={726:{first},631:{first}}
    const claims={tickets:[{lane,start:first+m,end:first+8*m}]}
    acceptanceReport(root,{claims,phases:{rows:[]}},landing,{},first+15*m)
    assert.equal(landing[631].timing.today.slot,10*m)
    assert.equal(landing[631].timing.today.active,0)
    return landing[726].timing.today
  }
  const waiting=timing()
  assert.equal(waiting.slot,7*m)
  assert.equal(waiting.active,0)
  save(gateId+'.gate.running',{...ticket,admittedAt:stamp(13)})
  const admitted=timing()
  assert.equal(admitted.slot,12*m)
  assert.equal(admitted.active,2*m)
})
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
  ticket('726',401,queued,now)
  ticket('726',402,queued+10*m,now)
  ticket('624',403,queued,now-18000)
  ticket('624',404,queued,now)
  ticket('624',405,queued,now,queued-m)
  ticket('624',406,queued,now,now+m)
  const held=join(root,'queue',queued+'000000-407')
  writeFileSync(held,'gate-held 11111111-2222-4333-8444-555555555555\n')
  utimesSync(held,now/1000,now/1000)
  writeFileSync(join(root,'.deploy-temp/acceptance-726.jsonl'),[
    {kind:'slot',start:queued,end:queued+3*m},{kind:'merge',start:queued+5*m,end:queued+7*m}
  ].map(row=>JSON.stringify(row)).join('\n'))
  const landing={726:{started:queued-m},624:{started:queued-m}}
  const claims=localClaims(root,now,p=>p!==404)
  assert.deepEqual(claims.tickets.map(t=>t.lane),['726','726'])
  const report=acceptanceReport(root,{claims,phases:{rows:[]}},landing,{},now)
  assert.match(report,/726 33m [^|]+slot\/round\/worker\/decision\/unknown 30\/0\/0\/0\/1/)
  assert.equal(landing[624].timing.today.slot,0)
  ticket('726',401,queued,now+4*m)
  const next={726:{started:queued-m}}
  acceptanceReport(root,{claims:localClaims(root,now+4*m,()=>true),phases:{rows:[]}},next,{landing},now+3*m)
  assert.equal(next[726].timing.today.slot,33*m)
  const after={726:{started:queued-m}}
  acceptanceReport(root,{phases:{rows:[]}},after,{landing:next},now+10*m)
  assert.equal(after[726].timing.today.slot,33*m)
  assert.equal(after[726].timing.today.unknown,8*m)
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
  const lane='726', end=first+30*m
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

test('v1 a plan lane whose home is a track closes at the track arrival, not at dev',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-v1-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd:root,encoding:'utf8',windowsHide:true}).trim()
  git('init','-q','-b','dev')
  git('commit','--allow-empty','-qm','base')
  git('branch','9902-track-a');git('branch','717-topic');git('symbolic-ref','HEAD','refs/heads/717-topic')
  git('commit','--allow-empty','-qm','feat(717-01): work')
  const sha=git('rev-parse','HEAD')
  const lanes=join(root,'.planning/workstreams/dev/lanes')
  mkdirSync(lanes,{recursive:true})
  writeFileSync(join(lanes,'717.json'),JSON.stringify({lane:'717',home:'9902-track-a'}))
  git('update-ref','refs/heads/9902-track-a',sha)
  const at=Number(git('reflog','show','-1','--date=unix','--format=%gD','9902-track-a').match(/@\{(\d+)\}/)[1])*1000
  const first=at-3600000,now=at+3600000
  const {state}=landingSummary({phases:{rows:[],landed:['717'],landedHeads:{717:sha}},statuses:{}},{717:{first}},now,arrivalFor(root))
  assert.equal(state['717'].closed,true)
  assert.deepEqual(state['717'].arrival,{at,commit:sha})
  const none=landingSummary({phases:{rows:[],landed:['717'],landedHeads:{717:sha}},statuses:{}},{717:{first}},now,(tip)=>homeArrival(root,tip,'dev'))
  assert.equal(none.state['717'].arrival,undefined)
})

// The off switch for the walk pause: dev's committed acp_off.
test('walk-pause in dev acp_off lets a paused lane walk; without it the pause holds',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-pause-off-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const g=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,
    GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@t',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@t'}})
  g('init','-q','-b','dev'); g('commit','-q','--allow-empty','-m','base')
  mkdirSync(join(root,'.deploy-temp'),{recursive:true})
  const aside={n:2,since:first+5*m,waiting:true,reason:'3 walks',ahead:['726'],green:first,spent:0}
  writeFileSync(join(root,'.deploy-temp/round-state.json'),JSON.stringify({landing:{631:{first,aside},726:{first}}}))
  const now=first+30*m
  assert.throws(()=>assertCanWalk(root,631,now),/Acceptance pause/)
  mkdirSync(join(root,'.planning'))
  writeFileSync(join(root,'.planning/config.json'),JSON.stringify({acp_off:['walk-pause']}))
  // an uncommitted copy never counts
  assert.throws(()=>assertCanWalk(root,631,now),/Acceptance pause/)
  g('add','--','.planning/config.json'); g('commit','-q','-m','off','--','.planning/config.json')
  assertCanWalk(root,631,now)
})

test('a lane ahead that landed on dev lifts the pause although round-state.json is stale; a reopened one does not (acp.47)',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-stale-round-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const g=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,
    GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@t',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@t'}}).trim()
  g('init','-q','-b','dev'); g('commit','-q','--allow-empty','-m','base')
  g('switch','-q','-c','726-work'); g('commit','-q','--allow-empty','-m','work')
  const sha=g('rev-parse','HEAD')
  g('switch','-q','dev'); g('merge','-q','--no-ff','-m','land 726','726-work')
  const mergeSha=g('rev-parse','HEAD')
  g('switch','-q','726-work'); g('commit','-q','--allow-empty','-m','reopened')
  const next=g('rev-parse','HEAD')
  g('switch','-q','dev')
  const now=Date.now()+1000
  const aside={n:2,since:now-5*m,waiting:true,reason:'3 walks',ahead:['726'],green:now,spent:0,causeAt:now-4*m}
  const card=join(root,'.planning/workstreams/dev/lanes/726.json')
  mkdirSync(join(root,'.deploy-temp'),{recursive:true})
  mkdirSync(join(root,'.planning/workstreams/dev/lanes'),{recursive:true})
  writeFileSync(join(root,'.deploy-temp/round-state.json'),JSON.stringify({landing:{631:{first:now-10*m,aside},726:{first:now-20*m}}}))
  writeFileSync(card,JSON.stringify({lane:'726',sha:next,mergeSha}))
  assert.throws(()=>assertCanWalk(root,631,now),/Acceptance pause/)
  writeFileSync(card,JSON.stringify({lane:'726',sha,mergeSha}))
  assertCanWalk(root,631,now)
})
