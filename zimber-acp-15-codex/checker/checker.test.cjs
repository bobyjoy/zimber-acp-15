'use strict'
// In an empty throwaway repository: the collector, assessor and report run and name nothing of a project, and every kind of
// finding is planted once as a note and once as a private case.
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'acp-checker-')),repo=path.join(dir,'repo'),run=path.join(dir,'run'),home=path.join(dir,'claude')
fs.mkdirSync(repo,{recursive:true});fs.mkdirSync(home)
const git=(...a)=>cp.execFileSync('git',['-C',repo,...a],{stdio:'pipe'})
git('init','-q','-b','main');git('-c','user.name=t','-c','user.email=t@example.invalid','commit','-q','--allow-empty','-m','start')
fs.cpSync(__dirname,run,{recursive:true})
fs.writeFileSync(path.join(run,'settings.json'),JSON.stringify({repo,homeBranch:'main',claudeHome:home,claudeProjects:{coordinator:'example'},taskName:'ExampleTask'}))
delete process.env.ACP_CHECKER_SETTINGS
const at=n=>require(path.join(run,n))

test('one sample of an empty repository: collected, assessed and reported',()=>{
  const {look}=at('collect.cjs'),{assess}=at('audit.cjs'),{report}=at('monitor.cjs')
  const {snap,next}=look(),a=assess(snap,{})
  snap.monitor={}
  assert.equal(next.n,1)
  assert.deepEqual(Object.keys(a.problems).filter(k=>k!=='disk'),[])
  const text=report(snap,a,{fixes:{},due:[]},Date.now()+1800000)
  assert.match(text,/Claude coordinates\. Local main [0-9a-f]{10}/)
  assert.doesNotMatch(text,/undefined|NaN/)
})

test('a timed out child process gets one more try and then fails',()=>{
  const {child,io}=at('collect.cjs'),mark=path.join(dir,'tries'),real=io.exec
  let tries=0
  io.exec=(...a)=>{tries++;return real(...a)}
  try{
    assert.throws(()=>child(process.execPath,['-e','setTimeout(()=>{},60000)'],{timeout:500}),e=>e.code==='ETIMEDOUT')
    assert.equal(tries,2)
    tries=0
    assert.throws(()=>child(process.execPath,['-e','process.exit(3)']),e=>e.status===3)
    assert.equal(tries,1)
  }finally{io.exec=real}
})

test('a read that stays slow is not measured and the run goes on; who coordinates stays strict',()=>{
  const {look,role,io}=at('collect.cjs'),{assess,coverage}=at('audit.cjs'),{report}=at('monitor.cjs'),real=io.exec
  const slow=words=>(file,args,o)=>{
    if(words.some(w=>args.includes(w)))throw Object.assign(Error('spawnSync '+file+' ETIMEDOUT'),{code:'ETIMEDOUT'})
    return real(file,args,o)
  }
  try{
    io.exec=slow(['worktree','--branches','--first-parent'])
    const {snap}=look(),a=assess(snap,{})
    snap.monitor={}
    for(const what of ['dev history','worktrees','code commits','last landing'])assert.ok(snap.limits.includes(what+' not measured this hour (ETIMEDOUT)'),what)
    assert.equal(snap.dev.delivery,null)
    assert.equal(coverage(snap,a).lanes,'git read failed')
    assert.doesNotMatch(report(snap,a,{fixes:{},due:[]},Date.now()+1800000),/undefined|NaN/)
    io.exec=slow(['rev-parse'])
    assert.throws(()=>role(),e=>e.code==='ETIMEDOUT')
  }finally{io.exec=real}
})

test('a note needs a major, verified issue with a saving above its cost',()=>{
  const {worth}=at('tracking.cjs')
  const p={kind:'waste',verified:true,qualityHeld:true,source:'two samples',unit:'tokens',cases:3,cost:100,total:1000,threshold:0.05,saving:90,write:10,read:10,fix:10}
  assert.equal(worth(p,{}),true)
  assert.equal(worth({...p,saving:30},{}),false)
  assert.equal(worth({...p,cases:1},{}),false)
  assert.equal(worth(p,{declined:'x'}),false)
})

test('the peer monitor format is read from the brief and the reference beside it',()=>{
  fs.mkdirSync(path.join(repo,'.claude/get-shit-done/references'),{recursive:true})
  fs.copyFileSync(path.join(__dirname,'..','..','zimber-acp-15-claude','.claude','get-shit-done','references','peer-monitor.md'),path.join(repo,'.claude/get-shit-done/references/peer-monitor.md'))
  const f=at('format.cjs').format()
  assert.equal(f.revision,2)
  assert.ok(f.dig.length>20&&f.acp.length>20)
})

// A healthy sample; each case below changes only what it plants.
const HOUR=3600000
function sample(change={}){
  const {now,iso}=at('collect.cjs')
  const s={from:iso(now-HOUR),through:iso(now),localTime:'12:00:00',number:2,sessions:{coordinator:{ageMin:1,capped:0}},
    peer:{readHigh:1,readList:[],restartRuns:[],startRuns:[],peakRuns:[],starts:[]},
    efficiency:{input:8000000,byRole:{coordinator:{calls:40,input:8000000,meanInput:120000,peak:150000}}},
    lanes:[],host:{freeGiB:10,diskFreeGiB:500,secondBeatMin:1},gate:{totals:{}},groupFlow:[],signals:[],rules:{changes:[]},
    dev:{sha:'0000000000',delivery:{changes:[]}},
    queue:{measured:true,idleStretches:[],alone:null,repeats:[],empty:[],testsRecorded:true}}
  for(const [k,v] of Object.entries(change))s[k]=v&&typeof v==='object'&&!Array.isArray(v)?{...s[k],...v}:v
  return s
}
function play(change,cases={}){
  const {assess}=at('audit.cjs'),{track,major}=at('tracking.cjs'),{render}=at('monitor.cjs'),{now}=at('collect.cjs')
  const s=sample(change),a=assess(s,{cases}),t=track({},a,1,{},false,{}),due=major(t,a)
  const note=due.length?render(s,due,a,{verified:true,lesson:'A general lesson.'},false,now+HOUR,{dig:'Dig.',acp:'Write it.'}):''
  return {a,t,due,note,keys:due.map(d=>d[0])}
}
const earlier=(amount,worst)=>({id:'earlier',at:at('collect.cjs').now-HOUR,amount,worst})
function tickLog(hours){
  const d=path.join(repo,'.deploy-temp','tick-watch');fs.mkdirSync(d,{recursive:true})
  fs.writeFileSync(path.join(d,'state.json.log'),'=== run '+new Date(at('collect.cjs').now-60000).toISOString()+' ok\n== 12:00 self tick\n-- machines\n'+
    (hours?'ALARM T2 docs met the landing rule '+hours+' h ago and no landing started\n':''))
}
const stalled=ageMin=>({sessions:{coordinator:{ageMin,capped:0}},lanes:[{id:'101',branch:'abc',ready:true,mergedTip:false}]})
const stretch=n=>({id:'s'+n,minutes:30}), job=n=>({id:'j'+n,minutes:30})
// kind: [sent sample, its earlier cases, private sample]
const KIND_CASES={
  stall:[stalled(200),{},stalled(50)],
  queueIdle:[{queue:{idleStretches:[stretch(1),stretch(2)]}},{},{queue:{idleStretches:[stretch(1)]}}],
  queueAlone:[{queue:{alone:{minutes:40}}},{queueAlone:[earlier(30,30)]},{queue:{alone:{minutes:40}}}],
  queueRepeat:[{queue:{repeats:[job(1),job(2)]}},{},{queue:{repeats:[job(1)]}}],
  queueEmpty:[{queue:{empty:[job(1),job(2)]}},{},{queue:{empty:[job(1)]}}],
  disk:[{host:{diskFreeGiB:20}},{disk:[earlier(0,20)]},{host:{diskFreeGiB:20}}],
  input:[{efficiency:{input:30000000,byRole:{coordinator:{calls:90,input:13000000,meanInput:144000,peak:150000}}}},{input:[earlier(3000000,13000000)]},
    {efficiency:{input:30000000,byRole:{coordinator:{calls:90,input:13000000,meanInput:144000,peak:150000}}}}],
  reads:[{peer:{readHigh:30,readList:[['a-1',30,150000],['b-2',20,150000]]}},{},{peer:{readHigh:30,readList:[['a-1',30,150000]]}}],
  restart:[{peer:{maxRestart:100000,restartRuns:[['c@1',100000,20],['c@2',90000,20]]}},{},{peer:{maxRestart:100000,restartRuns:[['c@1',100000,20]]}}],
  start:[{peer:{maxStart:100000,startRuns:[['h1',100000,20],['h2',90000,20]]}},{},{peer:{maxStart:100000,startRuns:[['h1',100000,20]]}}],
  peak:[{peer:{maxPeak:260000,peakRuns:[['h1',260000,600000],['h2',250000,600000]]}},{},{peer:{maxPeak:260000,peakRuns:[['h1',260000,600000]]}}]
}
test('every kind of finding has a planted case here',()=>{
  const {KINDS}=at('audit.cjs')
  assert.deepEqual([...KINDS].sort(),[...Object.keys(KIND_CASES),'joinClock'].sort())
})
for(const [kind,[planted,cases,single]] of Object.entries(KIND_CASES)){
  test(kind+': a major case reaches the note',()=>{
    tickLog()
    const r=play(planted,cases)
    assert.deepEqual(r.keys,[kind])
    assert.ok(r.note.includes('['+kind+']')&&r.note.includes(r.a.problems[kind].title))
    assert.match(r.note,/\*\*Want\*\* Keep .+\.|\*\*Want\*\* Free disk/)
    assert.doesNotMatch(r.note,/undefined|NaN/)
  })
  test(kind+': one case stays private',()=>{
    tickLog()
    const r=play(single)
    assert.deepEqual(r.keys,[])
    assert.equal(r.a.problems[kind].held,'single case')
  })
}
test('joinClock: waiting work reaches the note, one hour stays private',()=>{
  tickLog(26)
  const r=play({})
  assert.deepEqual(r.keys,['joinClockT2'])
  assert.match(r.note,/\[joinClockT2\].*26 hours ago/)
  tickLog(1)
  assert.deepEqual(play({}).keys,[])
  const {decision}=at('tracking.cjs')
  assert.equal(decision('joinClock: accepted','joinClockT2',false),'agreed')
  tickLog()
})
test('a healthy sample gives no finding and no note; a sent or answered topic is not repeated',()=>{
  tickLog()
  const r=play({})
  assert.deepEqual(r.a.problems,{})
  assert.equal(r.note,'')
  const {held}=at('tracking.cjs')
  for(const row of [{note:'x'},{agreed:'x'},{declined:'x'}])assert.equal(held({},row),'already answered or sent')
})
// One finding followed over many checks. steps: the value seen in each check; answers: the reply that arrives before that check.
function follow(steps,answers){
  const {track,major,markSent}=at('tracking.cjs'),{render}=at('monitor.cjs'),{now}=at('collect.cjs')
  let prev={};const sent=[]
  steps.forEach((value,i)=>{
    const id=i+1,over=value>100
    const impact={kind:'waste',verified:true,qualityHeld:true,source:'planted',unit:'tokens',cases:3,cost:9000,total:20000,threshold:0.05,saving:8000,write:10,read:10,fix:10}
    const a={problems:over?{input:{title:'Too much input',value,max:100,seen:'Seen.',cause:'Cause.',impact}}:{},values:{input:{value,evidence:'e'+id}}}
    const t=track(prev,a,id,answers[id]?{input:{status:answers[id],file:'reply-'+id}}:{},false,{alarms:[]}),due=major(t,a)
    if(due.length){
      sent.push([id,due[0][1],render(sample(),due,a,{verified:true,lesson:'A general lesson.'},false,now+HOUR,{dig:'Dig.',acp:'Write it.'})])
      markSent(t,due,'note-'+id+'.md',id)
    }
    prev={fixes:t.fixes}
  })
  return {sent,fix:prev.fixes.input}
}
test('an agreed fix that did not move in 2 checks gets one reminder that asks why, then silence',()=>{
  const r=follow([200,200,200,200,200,200,200],{2:'agreed'})
  assert.deepEqual(r.sent.map(x=>x.slice(0,2)),[[1,'new'],[4,'not moving']])
  assert.match(r.sent[1][2],/Follow-up \(not moving\)[^]*What prevented the rule from holding\?/)
  assert.doesNotMatch(r.sent[0][2],/Follow-up|What prevented/)
})
test('a fix that improves gets no reminder; one that held and came back gets one',()=>{
  assert.deepEqual(follow([200,130,120,110,110],{2:'agreed'}).sent.map(x=>x.slice(0,2)),[[1,'new']])
  const back=follow([200,200,90,90,200,200,200],{2:'agreed'})
  assert.deepEqual(back.sent.map(x=>x.slice(0,2)),[[1,'new'],[5,'regression']])
  assert.equal(back.fix.status,'REGRESSED')
})
test('no answer or a refusal gets no reminder',()=>{
  for(const answers of [{},{2:'declined'},{2:'agreed',3:'declined'}])
    assert.deepEqual(follow([200,200,200,200,200],answers).sent.map(x=>x[1]),['new'],JSON.stringify(answers))
})
test('a repeated label with no duration is seen, not sent',()=>{
  const r=play({queue:{repeats:[{id:'r1',minutes:null}]}})
  assert.deepEqual(r.keys,[])
  assert.equal(r.a.problems.queueRepeat.held,'no measured duration, so no cost')
})
test('queue measures come from receipts and the live tickets',()=>{
  const {queue}=at('review.cjs')
  const now=Date.parse('2026-01-01T12:00:00Z'),t=m=>new Date(now-m*60000).toISOString()
  const j=(label,q,a,e,more={})=>({id:label+q,label,queuedAt:t(q),admittedAt:t(a),endedAt:t(e),code:0,...more})
  const jobs=[j('unit',50,30,20,{tests:5}),j('unit',45,20,10,{tests:0})]
  const base={jobs,now,since:now-60*60000,measured:true}
  const q=queue({...base,held:['lint pid=1 winpid=1 start='+t(9)],waiting:['e2e start='+t(8)]})
  assert.deepEqual(q.idleStretches.map(x=>x.minutes),[20])
  assert.deepEqual(q.repeats.map(x=>x.minutes),[10])
  assert.deepEqual(q.empty.map(x=>x.minutes),[10])
  assert.equal(q.alone.minutes,8)
  assert.equal(q.testsRecorded,true)
  assert.equal(queue({...base,held:['app-build start='+t(9)],waiting:['e2e start='+t(8)]}).alone,null)
  assert.equal(queue({...base,held:['lint start='+t(9)],waiting:['app-build start='+t(8)]}).alone,null,'a job that must run alone could not have joined')
  // A running job seen only as a reservation keeps the queue from counting as idle.
  assert.deepEqual(queue({...base,jobs:[],held:['reserved winpid=1 start='+t(30)],waiting:['e2e start='+t(20)]}).idleStretches,[])
  assert.equal(queue({...base,jobs:[],held:[],waiting:['e2e start='+t(20)]}).idleStretches[0].minutes,20)
})
test('tokens above a limit are priced by the calls that carried them, counted once per message',()=>{
  const next={},snap={}
  const m=at('metrics.cjs')(snap,{},next,x=>x,0)
  const row=(id,ctx)=>({type:'assistant',message:{id,usage:{input_tokens:ctx},content:[]}})
  m.observe({type:'system',subtype:'compact_boundary'},'coordinator','main',false,1)
  for(const [id,ctx] of [['a',100000],['a',100000],['b',110000]])m.observe(row(id,ctx),'coordinator','main',false,2)
  for(const [id,ctx] of [['x',250000],['x',250000],['y',260000]])m.observe(row(id,ctx),'coordinator','helper',true,2,{birthtimeMs:1})
  m.finish()
  assert.deepEqual(snap.peer.restartRuns,[['main@2',100000,2]])
  assert.deepEqual(snap.peer.startRuns,[['helper',250000,2]])
  assert.deepEqual(snap.peer.peakRuns,[['helper',260000,110000]])
})
test('one daily line, also when all is well, then none until the next day',()=>{
  const {daily}=at('tracking.cjs'),{coverage}=at('audit.cjs')
  const a={problems:{},joinAlarm:true},areas=coverage(sample(),a)
  const first=daily({},a,areas,[],'2026-01-01')
  assert.match(first.line,/Checks done 1\. Measured: .*queue.*Not measured: weekly pace \(no reading\)\. Findings kept back: none\./)
  const same=daily({daily:first.state},{problems:{peak:{held:'single case'}}},areas,[],'2026-01-01')
  assert.equal(same.line,null)
  assert.match(daily({daily:same.state},a,areas,[],'2026-01-02').line,/Checks done 2\..*peak \(single case\)/)
})
test('findings stay private until the hold set at an install has passed',()=>{
  assert.equal(at('settings.cjs').holdNotesUntil,null)
})
test('a finding the review did not verify is named so in the daily line, now and at the next checks',()=>{
  const {major,markSent,daily}=at('tracking.cjs'),{unverified}=at('monitor.cjs')
  const k='input',row={title:'T',seen:'S.',impact:{kind:'waste',verified:true,qualityHeld:true,source:'planted',unit:'tokens',cases:3,cost:9000,total:20000,threshold:0.05,saving:8000,write:10,read:10,fix:10}}
  const found={problems:{[k]:row}},track={fixes:{[k]:{status:'NEW'}},due:[[k,'new']]},sent=major(track,found)
  assert.equal(sent.length,1)
  unverified(found,sent,{verified:false})
  markSent(track,sent,'screened',1)
  assert.match(daily({},found,{},[],'2026-01-01').line,/input \(the review did not verify it\)/)
  const again={problems:{[k]:{...row,held:undefined}}}
  assert.equal(major({...track,due:[[k,'new']]},again).length,0)
  assert.match(daily({},again,{},[],'2026-01-02').line,/input \(an earlier review did not verify it\)/)
})
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
