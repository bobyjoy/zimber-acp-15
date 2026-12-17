import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {appendFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {dayStart,lastGreen,stepAside,contenders,asideLine,dispatch,independentReviewer} from './step-aside.mjs'
import {agentStats,acceptanceReport,assertCanWalk,currentPolicy,decision,evidence} from './acceptance.mjs'

const start=Date.parse('2026-12-14T21:00:00Z'),hour=3600000,limit=70_000_000
const cause=(episode,end)=>({kind:'cause',end,cause:'browser assertion',change:'read stable control',episode})
const failed=(end,kind='walk')=>({kind,end,outcome:'failed'})
const observe=(now,rows=[],more={})=>stepAside({first:start,now,rows,green:lastGreen(rows,now),...more})
const note=(root,id,row)=>appendFileSync(join(root,'.deploy-temp','acceptance-'+id+'.jsonl'),JSON.stringify(row)+'\n')
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'acp-aside-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'.deploy-temp'))
  return root
}

test('local time day starts at 21 UTC, attribution is lane-specific and resets at a new actual pass only',t=>{
  assert.equal(dayStart(start-1),start-24*hour)
  assert.equal(dayStart(start),start)
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE threads(agent_path,created_at,updated_at,tokens_used)')
  for(const [name,seconds,tokens] of [['617',-1,limit],['6170',1,limit],['617',1,limit-1],['617',4,1]])
    db.prepare('INSERT INTO threads VALUES (?,?,?,?)').run('/root/fix_'+name,start/1000+seconds,start/1000+10,tokens)
  const now=start+10000
  const sample=(until,rows=[])=>observe(until,rows,{first:Infinity,tokens:agentStats(db,'617',lastGreen(rows,until),until).tokens})
  assert.equal(sample(start+3000),undefined)
  assert.match(sample(now).reason,/70M/)
  const pass={kind:'suite',check:'agent-sha',end:start+2000,outcome:'passed'}
  const invalid=[{...pass,kind:'compare'},{...pass,active:true},failed(now,'suite'),{...pass,check:null}]
  assert.equal(lastGreen(invalid,now),start)
  assert.equal(sample(now,[pass]),undefined)
  assert.equal(lastGreen([pass,{...pass,end:now}],now),pass.end)
  assert.equal(lastGreen([pass,{...pass,check:'types-sha',end:now}],now),now)
})

test('no repeat on another wake, duplicate evidence or a few more tokens. New budget or failure reopens',()=>{
  const now=start+hour
  const first=observe(now,[],{tokens:limit})
  const rows=[cause(first,now+1)]
  const returned=observe(now+2,rows,{tokens:limit+1})
  assert.equal(returned.waiting,false)
  assert.equal(returned.yield,true)
  assert.equal(observe(now+3,rows,{previous:returned,tokens:limit+2}).n,1)
  assert.equal(observe(now+4,rows,{previous:returned,tokens:limit*2}).n,2)
  const failure=failed(now+5,'suite')
  const second=observe(now+6,[...rows,failure,failure],{previous:returned,slow:true})
  assert.equal(second.n,2)
  assert.equal(second.since,now+5)
  assert.match(asideLine('617',second,{},[]),/LOW CHANGE! suite failed STOP/)
  assert.equal(observe(now+7,[...rows,failure],{previous:second}).since,second.since)
  const pass={kind:'build',outcome:'passed',check:'walk-build-sha',end:now+5}
  assert.equal(observe(now+7,[...rows,pass],{previous:returned}).yield,false)
})

test('second same-day incident freezes only closer contenders, persists across midnight and returns after all land',()=>{
  const now=start+23*hour
  const landing={617:{},626:{},624:{first:now-5},625:{},631:{closed:true},632:{aside:{waiting:true}}}
  const ahead=contenders('617',landing,{claims:{busy:new Set(['626','631','632'])}})
  assert.deepEqual(ahead,['624','626'])
  const first=observe(now)
  const rows=[cause(first,now+1),failed(now+2)]
  const second=observe(now+3,rows,{ahead})
  assert.equal(second.n,2)
  rows.push(cause(second,now+4))
  const pending=observe(now+hour,rows,{landing})
  assert.equal(pending.waiting,true)
  assert.equal(dispatch('617',pending,[]),'no new workers')
  assert.match(asideLine('617',pending,landing),/independent yes or land 624,626/)
  landing['626'].closed=true
  assert.equal(observe(now+hour+1,rows,{landing,previous:pending}).waiting,true)
  landing['624'].closed=true
  landing['625'].first=now+hour
  const returned=observe(now+hour+2,rows,{landing,previous:pending})
  assert.equal(returned.waiting,false)
  assert.equal(returned.via,'ahead landed')
  const third=observe(now+hour+4,[...rows,failed(now+hour+3)],{landing,previous:returned})
  assert.equal(third.n,1)
  assert.equal(third.waiting,true)
})

test('independent yes must follow the exact new plan and come from a fresh uninvolved dev reviewer',t=>{
  const now=start+4*hour, db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE threads(id,agent_path,git_branch,created_at_ms)')
  const rows=[cause(observe(now),now+1),failed(now+2)]
  const second=observe(now+3,rows,{ahead:['626']})
  const plan={...cause(second,now+4),author:'self'}
  rows.push(plan,{kind:'approve',causeAt:now+1,end:now+6,reviewer:'old'})
  assert.equal(observe(now+7,rows).waiting,true)
  for(const [id,path,branch,ms] of [
    ['self','aside_review_a','dev',6],['old','aside_review_b','dev',2],
    ['worker','diagnose_617_a','dev',6],['named','aside_review_617','dev',6],
    ['lane','aside_review_c','617-fix',6],['yes','aside_review_d','dev',6]]) {
    db.prepare('INSERT INTO threads VALUES (?,?,?,?)').run(id,'/root/'+path,branch,now+ms)
    if(id!=='yes') assert.throws(()=>independentReviewer(db,id,'617',plan,now+7),/uninvolved/)
  }
  const reviewer=independentReviewer(db,'yes','617',plan,now+7)
  rows.push({kind:'approve',causeAt:plan.end,end:now+7,reviewer})
  assert.equal(observe(now+8,rows).via,'independent yes')
  assert.equal(observe(now+9,[...rows,failed(now+9)]).n,3)
})

test('restrict one actual assignment per episode, return by cause, and recheck a fresh failure before the report',t=>{
  const root=fixture(t), now=start+4*hour
  const id='617', alias='diagnose_617_one'
  note(root,id,{kind:'start',end:start})
  const assign=(name,at)=>decision(root,'dispatch',id,'diagnose',name,at)
  assert.throws(()=>decision(root,'dispatch',id,null,null,now),/Step aside/)
  assert.throws(()=>assign('another',now),/Step aside/)
  assign(alias,now)
  assert.throws(()=>assign('diagnose_617_two',now+1),/Step aside/)
  assert.equal(dispatch(id,currentPolicy(root,id,now+1).aside,[]),'existing worker diagnoses, no new workers')
  note(root,id,decision(root,'released',id,alias,'receipt documents end',now+2))
  assign('diagnose_617_two',now+3)
  const diagnose=(at,change)=>decision(root,'cause',id,'receipt omitted the notice',change,at)
  assert.throws(()=>diagnose(now+4,'short'))
  note(root,id,diagnose(now+4,'inspect both screen sizes'))
  assertCanWalk(root,id,now+5)
  const state={landing:{617:{},626:{first:start+hour}}}
  writeFileSync(join(root,'.deploy-temp/round-state.json'),JSON.stringify(state))
  note(root,id,failed(now+6,'build'))
  assert.throws(()=>assertCanWalk(root,id,now+7),/Acceptance pause/)
  assert.throws(()=>diagnose(now+8,'inspect both screen sizes'))
  note(root,id,diagnose(now+9,'fix build cache identity'))
  assert.throws(()=>assertCanWalk(root,id,now+10),/independent yes or land 626/)
  state.landing['626'].closed=true
  writeFileSync(join(root,'.deploy-temp/round-state.json'),JSON.stringify(state))
  assertCanWalk(root,id,now+11)
})

test('isolated config receipts distinguish new green from failures, incomplete receipts and development preparation',t=>{
  const root=fixture(t), dir=join(root,'.deploy-temp/617-batch-group')
  mkdirSync(dir)
  const end=start+hour
  const pass={sha:'e'.repeat(40),start,end,exit:0,success:true,failed:0,passed:1,peak:{bytes:1000}}
  for(const [name,result] of Object.entries({one:pass,two:{...pass,end:end+1,exit:1,success:false,failed:1},
    three:{...pass,end:end+2,resumeOwed:true},four:{...pass,end:end+3,passed:0}}))
    writeFileSync(join(dir,name+'-receipt.json'),JSON.stringify({...result,name}))
  const rows=evidence(root,'617',0,end+5,[],[{path:root,id:'617'}])
  assert.equal(rows.length,2)
  assert.equal(lastGreen(rows,end+5),end)
  assert.equal(rows.find(r=>r.kind==='suite'&&r.outcome==='failed').end,end+1)
})

test('report repeats all open holds, honors active assignments and lets closed lanes merge',t=>{
  const root=fixture(t), now=start+4*hour
  const landing={617:{started:start},626:{started:start},631:{started:start,closed:true}}
  const data={phases:{rows:[]},sessions:[{name:'lead617',status:'active'}]}
  const report=acceptanceReport(root,data,landing,{},now)
  assert.match(report,/STEP ASIDE 617 #1 since .*3h STOP .*existing worker diagnoses/)
  assert.match(report,/STEP ASIDE 626 #1 since .*3h STOP .*one diagnosis only/)
  assert.doesNotMatch(report,/STEP ASIDE 631/)
  const next=structuredClone(landing)
  assert.match(acceptanceReport(root,data,next,{landing},now+hour),/STEP ASIDE 617 #1/)
  assert.equal(next['617'].aside.since,landing['617'].aside.since)
})

function retryScenario(t,mixed) {
  const root=fixture(t),id='718',worker=randomUUID(),old=process.env.CODEX_THREAD_ID
  t.after(()=>{if(old) process.env.CODEX_THREAD_ID=old; else delete process.env.CODEX_THREAD_ID})
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],{cwd:root,windowsHide:true,encoding:'utf8'}).trim()
  const put=(name,value)=>{
    const file=join(root,name)
    mkdirSync(join(file,'..'),{recursive:true})
    writeFileSync(file,typeof value==='string'?value:JSON.stringify(value))
    return file
  }
  git('init','-q','-b',id+'-retry')
  const checker='scripts/e2e-autotest/walk-sample.mjs'
  put(checker,'original')
  git('add','--',checker);git('commit','-qm','walk')
  const head=git('rev-parse','HEAD')
  put(checker,'updated checker')
  git('commit','-qam','evidence only')
  const sha=git('rev-parse','HEAD'),job=randomUUID(),end=Date.now()-10000,now=end+2000
  const evidence='.deploy-temp/718-sweep/jobs',retry='.deploy-temp/718-sweep/jobs-next',log='.deploy-temp/samples.log'
  const label=id+'-walk-'+head.slice(0,10)+'-'+job.slice(0,8)
  const result={id:job,lane:id,label,code:1,outcome:'failed',endedAt:new Date(end),admittedAt:new Date(end-1000)}
  put('.deploy-temp/heavy-completions/'+job+'.json',result)
  put(evidence+'/run.json',{id:job,lane:id,mode:'walk',head,extra:checker,cwd:root,label})
  put(evidence+'/result.json',{...result,gate:{type:'signed-in-walk:next-start',code:1}})
  const episode={since:end,n:2,waiting:true,reason:'3 walks+walk failed',yield:true,ahead:['719']}
  put('.deploy-temp/round-state.json',{landing:{718:{first:end-9000},719:{first:end-8000}}})
  note(root,id,{...cause(episode,end+1),author:worker})
  const proof={lane:id,sha,job,checker,scope:'evidence-only',testMode:true,testCopy:true,reversible:true,
    production:false,defect:false,costUSD:0,evidence,retry,log,passed:3,failed:0,badSamples:2}
  put(log,'# pass 3\n# fail 0\n')
  const submit=(extra={})=>decision(root,'self-check',id,job,put('.deploy-temp/proof.json',{...proof,...extra}),now)
  if(mixed) {
    process.env.CODEX_THREAD_ID=worker
    put('src/application.js','a real change')
    git('add','--','src/application.js')
    assert.throws(()=>submit())
    git('commit','-qm','changed product')
    assert.throws(()=>submit({sha:git('rev-parse','HEAD')}))
    return
  }
  process.env.CODEX_THREAD_ID=randomUUID()
  assert.throws(()=>submit())
  process.env.CODEX_THREAD_ID=worker
  assert.throws(()=>assertCanWalk(root,id,now),/independent yes/)
  for(const extra of [{costUSD:1},{testMode:false},{testCopy:false},{production:true},{reversible:false},
    {defect:true},{scope:'product'},{sha:head},{job:randomUUID()},{checker:'scripts/other.mjs'},
    {failed:1},{passed:0},{badSamples:0},{log:'../other.log'},{retry:evidence},{paid:true}])
    assert.throws(()=>submit(extra))
  put(log,'# pass 3\n# fail 1\n')
  assert.throws(()=>submit())
  put(log,'# pass 3\n# fail 0\n')
  put('.deploy-temp/heavy-completions/'+job+'.json',{...result,admittedAt:undefined})
  assert.throws(()=>submit())
  put('.deploy-temp/heavy-completions/'+job+'.json',result)
  const row=submit()
  note(root,id,{...row,worker:randomUUID()})
  assert.throws(()=>assertCanWalk(root,id,now),/independent yes/)
  note(root,id,row)
  const aside=currentPolicy(root,id,now+1).aside
  assert.equal(aside.via,'worker self-check')
  assert.equal(aside.yield,true)
  assert.equal(aside.causeAt,end+1)
  assert.throws(()=>submit())
  decision(root,'dispatch',id,null,null,now+1)
  const next={mode:'walk',lane:id,sha,cwd:root,extra:checker,evidence:join(root,retry)}
  assertCanWalk(root,id,now+1,next)
  for(const change of [{sha:head},{evidence:join(root,evidence)},{extra:'scripts/other.mjs'}])
    assert.throws(()=>assertCanWalk(root,id,now+1,{...next,...change}))
  note(root,id,failed(now+2))
  assert.throws(()=>assertCanWalk(root,id,now+3,next),/Acceptance pause/)
}
test('only the cause author can resume the same failed free walk for an evidence-only fix on a test copy',t=>retryScenario(t,false))
test('a staged or saved product edit requires independent review despite a favorable declaration',t=>retryScenario(t,true))
