import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {PassThrough,Readable} from 'node:stream';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {readWake, sampleWake, asyncProof, compileBoard, counters, hour, inventory, options, pendingNotes, groupStart, secondGroup, recheckBoard,
  render, resourceLine, rolloutPath, sessionReader, slotCount, start, wakeStatus, arrivalFor} from './round-report.mjs';
import {classifyWork} from './parallel-work.mjs';
import {decode,readSnapshot} from './round-publish.mjs';
import {parseLandingOrder} from './phase-progress.mjs';
import {chatView} from './round-chat.mjs';
import {countActivity} from './round-efficiency.mjs';

test('a cached green from an older watcher cannot override an unadmitted gate receipt',t=>{
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),'wake-proof-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'.deploy-temp','receipt-notices'),jobs=join(root,'.deploy-temp','heavy-completions');
  for (const folder of [dir,jobs]) mkdirSync(folder,{recursive:true});
  const at=Date.now(),id='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',lane='9701',label=lane+'-kb';
  const row={id,lane,label,outcome:'passed',code:0,at};
  const stamp=new Date(at).toISOString();
  writeFileSync(join(dir,'round-wake.json'),JSON.stringify({activity:{heavy:{latest:[row]}}}));
  writeFileSync(join(jobs,id+'.gate.json'),JSON.stringify({...row,supervisorStartedAt:stamp,queuedAt:stamp,
    supervisorPid:123,ticket:at+'000000-123',endedAt:stamp}));
  const [checked]=readWake(root).activity.heavy.latest;
  assert.equal(checked.outcome,'failed');
  assert.equal(checked.code,70);
});

test('a live watcher with 45 KiB of cursors stays visible, malformed or oversized state does not',t=>{
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),'wake-size-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'.deploy-temp','receipt-notices'),file=join(dir,'round-wake.json');
  mkdirSync(dir,{recursive:true});
  const row={pid:123,activity:{positions:'x'.repeat(45*1024)}};
  writeFileSync(file,JSON.stringify(row));
  assert.deepEqual(readWake(root),row);
  for (const bad of ['{',JSON.stringify({data:'x'.repeat(65536)})]) {
    writeFileSync(file,bad);
    assert.equal(readWake(root),undefined);
  }
});

test('decide on both exact-tip passes, retain first ready through fixes and measure local landing once',()=>{
  const head='a'.repeat(40), candidateSha='b'.repeat(40);
  const iso=ms=>new Date(ms).toISOString();
  const stamp=Date.parse('2026-12-15T08:00:00Z');
  const status={sha:head,reviewPassedSha:head,suitesPassedSha:head,reviewPassedAt:iso(stamp-hour),suitesPassedAt:iso(stamp),time:iso(stamp),mergeReady:false};
  const rows=['617','624','625','626','631'].map(id=>({id,head}));
  const statuses={617:status,624:{...status,reviewPassedAt:undefined,mergeReady:true},
    625:{...status,sha:candidateSha},626:{...status,landingDecision:'combined',candidateSha},
    631:{...status,suitesPassedAt:iso(stamp+hour)}};
  const input={...data,statuses,phases:{rows,missing:[]},
    claims:{busy:new Set(['617']),waiting:new Set(),uncertain:new Set()}};
  const first=render({...fixture,now:stamp,data:input});
  assert.match(first.report,/617 READY DECIDE NOW candidate=\?.*626 READY combined candidate=bbbbbbbbbb.*one suite run/);
  assert.match(first.report,/missing review\/suites 624\(review\),625@HEAD,631\(suites\)/);
  assert.match(first.report,/equipment main PC=617 secondPC=\?/);
  assert.equal(first.state.landing[617].first,stamp);
  const second=render({...fixture,now:stamp+3*hour,previous:first.state,
    data:{...input,statuses:{617:{...status,time:iso(stamp+hour),suitesPassedAt:iso(stamp+hour)}}}});
  assert.match(second.report,/617 open 180m MISS/);
  const merged={...input,phases:{rows:[],landed:['617','624'],landedHeads:{617:head},missing:[]},
    arrival:tip=>tip===head?{at:stamp+3*hour+60000,commit:candidateSha}:undefined};
  const third=render({...fixture,now:stamp+4*hour,previous:second.state,data:merged});
  assert.match(third.report,/617 dev@bbbbbbbbbb 181m MISS, 624 dev@\? \?/);
  const fourth=render({...fixture,now:stamp+5*hour,previous:third.state,data:{...merged,arrival:assert.fail}});
  assert.match(fourth.report,/617 dev@bbbbbbbbbb 181m MISS/);
});

test('a pass time counts only for the SHA it passed on (acp.47)',()=>{
  const head='a'.repeat(40), old='b'.repeat(40), iso=ms=>new Date(ms).toISOString(), stamp=Date.parse('2026-12-15T08:00:00Z')
  const times={sha:head,time:iso(stamp),reviewPassedAt:iso(stamp-hour),suitesPassedAt:iso(stamp),mergeReady:false}
  const sample=status=>render({...fixture,now:stamp+hour,data:{...data,statuses:{617:status},phases:{rows:[{id:'617',head}],missing:[]}}})
  const reopened=sample({...times,reviewPassedSha:old,suitesPassedSha:old})
  assert.match(reopened.report,/missing review\/suites 617/)
  assert.equal(reopened.state.landing[617].allGreenAt,undefined)
  assert.match(sample(times).report,/617\(review,suites: no SHA\)/)
  assert.equal(sample({...times,reviewPassedSha:head,suitesPassedSha:head}).state.landing[617].allGreenAt,stamp)
})

test('all-green clock uses exact 624 suite evidence and one actionable overdue landing blocker',()=>{
  const head='1234567890abcdef1234567890abcdef12345678', id='624'
  const row={lane:id,sha:head,reviewPassedSha:head,suitesPassedSha:head,time:'2026-12-17T14:24:00+03:00',reviewPassedAt:'2026-12-17T07:45:52.721Z',
    suitesPassedAt:'2026-12-17T10:19:56.633Z',beforeLanding:['Jobs'],beforeRelease:['R1','R2','R3']}
  const due=Date.parse(row.suitesPassedAt)+2*hour
  const prior={landing:{624:{first:1797487170522}}}
  const sample=(now,previous,patch={},tip=head)=>render({...fixture,now,previous,data:{...data,
    statuses:{624:{...row,...patch}},phases:{rows:[{id,head:tip}]}}})
  const early=sample(due-1,prior)
  assert.equal(early.state.landing[id].first,prior.landing[id].first)
  assert.match(early.report,/all-green→dev 2h .*624 open 119m elapsed .*13:19:56→15:19:56 local time/)
  assert.doesNotMatch(early.report,/624 open .*MISS/)
  const landingBlocker={check:'Jobs',owner:'lead624_jobs',at:'2026-12-17T15:40:00+03:00'}
  const late=sample(due+1,early.state,{landingBlocker})
  assert.match(late.report,/624 open 120m MISS .*Jobs .*lead624_jobs .*15:40:00 local time/)
  for (const bad of [null,[landingBlocker],{...landingBlocker,check:'R1'},{...landingBlocker,owner:' '},
    {...landingBlocker,at:'15:40'},{...landingBlocker,at:row.time}])
    assert.match(sample(due+1,early.state,{landingBlocker:bad}).report,/624 open 120m MISS .*land or name one blocker, owner and time/)
  assert.match(sample(due+1,early.state,{beforeLanding:[]}).report,/624 open 120m MISS .*land now/)
  assert.doesNotMatch(sample(due+1,early.state,{landingBlocker},'b'.repeat(40)).report,/13:19:56→|lead624_jobs/)
  const arrival={at:due-1,commit:'c'.repeat(40)}
  const closed=render({...fixture,now:due+10,previous:late.state,data:{...data,statuses:{624:row},
    phases:{rows:[],landed:[id],landedHeads:{624:head}},arrival:()=>arrival}})
  assert.match(closed.report,/624 dev@cccccccccc 119m met/)
  const tip='d'.repeat(40)
  for (const previous of [closed.state,{}]) {
    const after=render({...fixture,now:due+100,previous,data:{...data,statuses:{624:{sha:tip,time:row.time,
      landedCandidate:{sha:head,reviewPassedSha:head,suitesPassedSha:head,reviewPassedAt:row.reviewPassedAt,suitesPassedAt:row.suitesPassedAt}}},
      phases:{rows:[{id,head:tip,followup:{arrival}}]}}})
    assert.match(after.report,/624 dev@cccccccccc 119m met/)
    assert.doesNotMatch(after.report,/624 open|land now/)
  }
})

test('check every open row against the live numbered order, including engine and unreadable rows',()=>{
  const order=parseLandingOrder([
    '<!-- acp-merge-order -->','| 2 | 631 | Chat |','| 1 | 627 | Viewer |',
    '<!-- /acp-merge-order -->','| 3 | 9326 | history |'
  ].join('\r\n'));
  const input={order,rows:{627:'',631:'',628:'',9326:''},statuses:{},
    phases:{rows:[{id:'627'},{id:'631'},{id:'624'}],landed:['628']},
    questions:'<!-- acp-order:2026-12-14-1838 -->',now:Date.now()};
  const result=recheckBoard(input);
  assert.deepEqual(result.queue,['627','631']);
  assert.match(result.line,/missing from merge order: 9326,624 /);
  assert.match(result.line,/unverified status\/date: 627,631,9326,624$/);
  assert.doesNotMatch(result.line,/628/);
  assert.doesNotMatch(recheckBoard({...input,engineMerged:true}).line,/9326/);
  assert.match(recheckBoard({...input,order:parseLandingOrder('')}).line,/missing from merge order: 627,631,9326,624 /);
});

test('use newest actual rule in local time and keep stale blockers visible until rechecked',()=>{
  const questions=['<!-- acp-order:2026-12-14-1838 -->','<!-- acp-order:2026-12-13-2110 -->',
    '2026-12-14 19:25 local time - Owner answer','~~~','<!-- acp-order:2026-12-14-1940 -->','~~~'].join('\n');
  const statuses={
    617:{blocker:'Waiting',time:'2026-12-14T15:37:59Z'},
    624:{blocker:'Waiting',time:'2026-12-14T18:38:00+03:00'},
    625:{blocker:'',time:'2026-12-14T10:00:00Z'},
    626:{blocker:'Test failed',time:'bad date'},
    627:{blocker:'Held',time:'2026-12-14T15:39:00Z',blockerAt:'2026-12-13T21:00:00Z'}
  };
  const input={statuses,questions,now:Date.parse('2026-12-14T16:00:00Z'),phases:{rows:[]},
    rows:Object.fromEntries(Object.keys(statuses).map(id=>[id,'row'])),order:Object.keys(statuses)};
  const first=recheckBoard(input);
  assert.match(first.line,/missing from merge order: none .*before 2026-12-14 18:38 local time: 617,627 .*unverified status\/date: 626$/);
  statuses[617].time='2026-12-14T15:45:00Z';
  const repeat=recheckBoard({...input,previous:first.blockers});
  assert.equal(repeat.line,first.line);
  statuses[617].blockerCheckedAt=statuses[617].time;
  assert.match(recheckBoard({...input,previous:repeat.blockers}).line,/local time: 627 /);
  assert.match(recheckBoard({...input,questions:''}).line,/UNKNOWN RULE TIME/);
});

const now=start+hour;
const record=(type,payload,offset=1)=>JSON.stringify({timestamp:new Date(start+offset).toISOString(),
  ordinal:1,type,payload})+'\n';
const event=(type,info)=>record('event_msg',{type,info});
const usage=n=>event('token_count',{total_token_usage:{total_tokens:999999},
  last_token_usage:{input_tokens:n-1,total_tokens:n}});
const root=event('task_started')+usage(23001);
const board='# NOW\r\n\r\n| Lane | State |\r\n| [624](file) | Active |\r\n| 625 | Done |\r\n';
const wake={pid:123,heartbeat:now-50,armedUntil:now+hour,due:now+1200000,
  onTime:2,onTimeAt:[now-2399000,now-599000]};
const data={roots:['a'],sessions:[{name:'coord',role:'coord',status:'active',context:90000,compactions:1}],
  loopObservation:{from:start,to:now,unresolved:0,repeatedAdmissions:0},restart:23001,compactions:1,bytes:1024,watchers:['123'],wake};
const fixture={now,data,fixes:1,board,notes:[],questions:'## Open\nQuestion?\n\n## Answered\nPRIVATE',
  resources:'RAM 14 GiB',checkpoint:'DELIVERY 60m\nPLAN GATE app\nPLAN GATE sidea\nPLAN GATE sideb'};

test('missing coordinator usage alerts, and only finished large helpers need fresh assignment',()=>{
  const sample=(status,context)=>render({...fixture,data:{...data,sessions:[...data.sessions,
    {name:'builder',role:'helper',status,context,count:1,sum:context}]}}).report;
  assert.match(sample('idle',100001),/COORD 60m usage UNKNOWN.*ALARM hand over work/);
  assert.match(sample('idle',100001),/Fresh helper for new work after builder/);
  assert.doesNotMatch(sample('idle',100000)+sample('active',200000),/Fresh helper/);
});

test('disk: cleanup and alarm lines survive the report and pickup without arbitrary child text',()=>{
  const sample=diskLine=>render({...fixture,data:{...data,wake:{...wake,diskLine}}}).report;
  for (const line of ['ALARM DISK cleanup failed','DISK 1 tree, 2 media, kept busy 5']) {
    const report=sample(line);
    assert.ok(report.split('\n').includes(line));
    assert.ok(chatView(report,null,now).text.includes(line));
  }
  assert.doesNotMatch(sample('DISK bad\nPRIVATE')+sample('PRIVATE'),/PRIVATE/);
});

test('zero locks raise a gate check even without a queued job or a capacity hold',()=>{
  const latest=[{lane:'9702',id:'0a887ee8-0ce6-4834-ae9d-a82d4c7b47f8',at:now-641000,code:1,outcome:'failed'}];
  const claims={busy:new Set(),waiting:new Set(),uncertain:new Set()};
  const sample=(slots=0,changes={},obs=latest,heartbeat=now-50)=>render({...fixture,data:{...data,
    capacity:{slots},claims:{...claims,...changes},wake:{...wake,heartbeat,activity:{heavy:{latest:obs}}}}}).report;
  const first=chatView(sample(),null,now);
  assert.match(first.text,/HEAVY CHECK .*zero locks, last recorded finish 10m ago .*check next eligible build.*Verify owner, prerequisites and gate/);
  assert.match(chatView(sample(),first.state,now+1).text,/HEAVY CHECK/);
  assert.match(sample(0,{waiting:new Set(['9702'])}),/verify queue 9702 and holds/);
  assert.doesNotMatch(sample(1)+sample(undefined,{busy:new Set(['9702'])}),/HEAVY CHECK/);
  assert.match(sample(0,{uncertain:new Set(['?'])}),/HEAVY UNKNOWN/);
  for (const report of [sample(0,{},[]),sample(0,{},[{...latest[0],at:now+1}]),
    sample(0,{},[{...latest[0],code:null,outcome:'interrupted'}]),sample(0,{},latest,now-61000)])
    assert.match(report,/last recorded finish UNKNOWN/);
});

test('one numeric efficiency line survives publishing and unchanged rounds without leaking inputs',()=>{
  const board=compileBoard({},lane=>({lane,tree:'509',sha:'abcd1234',state:'Passed',tests:'2/2',
    next:'Merge',blocker:'None',decision:'',question:'',time:new Date(now-1).toISOString(),mergeReady:true}),now);
  let previous={};
  for (const [i,efficiency] of [[12,7],[12,7],[0,0],undefined,['unsafe\n1 2',-1]].entries()) {
    const snapshot=render({...fixture,board,previous,now:now+i,data:{...data,efficiency}});
    const published=decode(Buffer.from(JSON.stringify(snapshot)).toString('base64'),previous,now+i);
    assert.deepEqual(published.report.match(/^\d+ \d+$/gm),[i<2?'12 7':'0 0']);
    assert.doesNotMatch(published.report,/unsafe|efficiency/i);
    if (i) assert.match(published.report,/BOARD unchanged/);
    assert.equal(published.state.summary.bytes,data.bytes+Buffer.byteLength(published.report));
    previous=published.state;
  }
});

test('both usage windows survive a published unchanged round without leaking actor keys or command inputs',()=>{
  const board=compileBoard({},lane=>({lane,tree:'509',sha:'abcd1234',state:'Passed',tests:'2/2',
    next:'Merge',blocker:'None',decision:'',question:'',time:new Date(now-1).toISOString(),mergeReady:true}),now);
  const item={total:400,coord:100,work:201,wakes:1,calls:1,models:2,waits:2,rereads:3,cells:4,stdin:5,key:'PRIVATE'};
  let previous={};
  for (const at of [now,now+1]) {
    const snapshot=render({...fixture,board,previous,now:at,data:{...data,activity:[item,{...item,calls:4}]}});
    const published=decode(Buffer.from(JSON.stringify(snapshot)).toString('base64'),previous,at);
    assert.match(published.report,/^INPUT 30m team\+G1\/G2 400 tokens .*25\.0% <25% MISS.*>50% OK.*1\/1=1 target 1 OK.*polls=9.*unchanged rereads=3/m);
    assert.match(published.report,/^INPUT 60m .*4\/1=4 target 1 MISS/m);
    assert.doesNotMatch(JSON.stringify(published),/PRIVATE/);
    assert.equal(published.state.summary.bytes,data.bytes+Buffer.byteLength(published.report));
    previous=published.state;
  }
});

test('worker averages include recent idle calls and exclude expired and future calls',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE threads(id,agent_path,rollout_path,archived);
    CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id);
    INSERT INTO threads VALUES ('a',NULL,'a',0),('b','/root/lead624','b',0),('c','/root/helper','c',0);
    INSERT INTO thread_spawn_edges VALUES ('a','b'),('a','c');`);
  const stats=inventory(db,'a',[],start,now,path=>({data:Buffer.from(path==='b'?event('task_complete'):root),
    cursor:{calls:path==='b'?[[start,700],[start+1,200],[now,401],[now+1,800]]:[]}}));
  const sample={...fixture,data:stats};
  const second=render({...sample,previous:render(sample).state});
  assert.match(second.report,/CTX 60m avg input tokens\/calls L624=301\/2 others n\/a\/0 .*busy workers 1/);
  assert.ok(second.report.trim().split('\n').length<=40);
});
test('a down watcher and a later same-lane pass cannot hide a lost queue attempt in any report',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-missing-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'.deploy-temp/heavy-completions');
  mkdirSync(dir,{recursive:true});
  const at=Date.parse('2026-12-15T17:51:49Z'), id='bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  const row={id,lane:'626',label:'626-render-local-0123456789-r1',supervisorPid:2147483647,
    ticket:at+'000000-2147483647',supervisorStartedAt:new Date(at).toISOString()};
  writeFileSync(join(dir,id+'.gate.running.json'),JSON.stringify(row));
  const newer={...row,id:'99999999-aaaa-4bbb-8ccc-dddddddddddd',at:at+60000,outcome:'passed',code:0};
  const sample={...fixture,now:at+120000,data:{...data,watchers:[],acceptanceRoot:root,
    wake:{...wake,activity:{heavy:{latest:[newer]}}}}};
  const first=render(sample);
  assert.match(first.report,/WAKE NOT ARMED .*LOST 626-render-local-0123456789-r1 .*no replay/);
  assert.match(render({...sample,previous:first.state}).report,/LOST 626/);
  writeFileSync(join(dir,id+'.gate.json'),JSON.stringify({...row,code:1,outcome:'failed',endedAt:new Date(at+1000).toISOString()}));
  assert.doesNotMatch(render(sample).report,/LOST 626/);
});

test('a fresh step-aside suppresses ordinary refill in this report without changing landing readiness',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-refill-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'.deploy-temp'));
  writeFileSync(join(root,'.deploy-temp/acceptance-624.jsonl'),JSON.stringify({kind:'start',end:now-3*hour}));
  const rows=[{id:'624',plans:{started:['01'],todo:[],deferred:[],left:1,total:1,done:0}}];
  const statuses={624:{mergeReady:false,next:'Light work ready. Review.',time:new Date(now-1).toISOString()}};
  const inventory={limit:3,work:classifyWork([{id:'624-01',phase:'624',state:'building'}])};
  const input={...data,statuses,inventory,phases:{rows,queue:['624'],open:1,missing:[]}};
  assert.match(render({...fixture,data:input}).report,/available 1 .*624-01 .*REFILL NOW/);
  const result=render({...fixture,data:{...input,acceptanceRoot:root}});
  assert.match(result.report,/STEP ASIDE 624 #1 .*one diagnosis only/);
  assert.match(result.report,/available 0/);
  assert.doesNotMatch(result.report,/REFILL NOW/);
  assert.equal(result.state.landing[624].aside.waiting,true);
  assert.equal(result.state.landing[624].first,undefined);
});

test('inventory survives repeated rounds and requests action until the real pool fills',()=>{
  const sessions=[...data.sessions,{name:'G1',role:'group',status:'active'}];
  const inventory={limit:8,aliases:{},work:classifyWork([{id:'888-03',phase:'888',state:'open'}])};
  const run=previous=>render({...fixture,previous,data:{...data,sessions,inventory}});
  for(let i=0;i<7;i++) {
    inventory.aliases['helper'+i]='S'+i;
    sessions.push({name:'helper'+i,role:'helper',status:'active',lastCall:now});
  }
  const first=run();
  assert.match(first.report,/7 working, 7\/8 occupied.*888-03 .*REFILL NOW/);
  const second=run(first.state).report;
  assert.match(second,/888-03 .*REFILL NOW/);
  assert.match(second,/ALARM unfilled 888-03/);
  sessions.push({name:'lead',role:'lead',status:'active',lastCall:now});
  assert.doesNotMatch(run(first.state).report,/REFILL NOW/);
});

test('weekly usage and context stay visible without triggering mid-plan or coordinator rotation',()=>{
  const events=[['coord',150000],['helper',120000],['lead',119999],['coord',149999]];
  const sessions=events.map(([role,context])=>({role,name:role,status:'active',context}));
  const input={...fixture,data:{...data,sessions,weekly:[[now,95,now+hour]]}};
  const {report}=render({...input,previous:render(input).state});
  assert.equal(report.match(/^CODEX weekly .*NO NEW WORK/gm)?.length,1);
  assert.match(report,/^CODEX weekly .*avg input=\? tok\/call \(0 calls\/60m\)/m);
  const stats={...input.data,contextCalls:{sum:100000,count:3}};
  const next=render({...input,data:stats,previous:render({...input,data:stats}).state});
  assert.match(next.report,/^CODEX weekly .*avg input=33333 tok\/call \(3 calls\/60m\)/m);
  assert.match(report,/coord=150000\/\? helper=120000\/\? lead=119999\/\? coord=149999\/\?/);
  assert.doesNotMatch(report,/FRESH-NEEDED/);
});

const order={order:'19',change:'Allow independent checks before landing.'};
function idle(previous, overrides={}) {
  const {at=(previous?.at??now)+1,hold=order,free=7,slots=0,waiting=['624','625'],
    secondPC='secondPC unresolved≤12h=0 older=1 heartbeat=2m',questions=fixture.questions,extra=''}=overrides;
  const holds=[];
  const board=compileBoard({},lane=>({lane,tree:'509',sha:'abcd1234',state:'Waiting',
    tests:'',next:'check',blocker:'Order 19',decision:'',question:'',mergeReady:false,
    time:new Date(now).toISOString(),capacityHold:waiting.includes(lane)?hold:null}),at,holds);
  return render({...fixture,board:board+extra,previous,questions,now:at,
    data:{...data,secondPC,capacity:{holds,freeBytes:free*2**30,slots}}});
}
test('capacity requires distinct published rounds and sends one bounded alert per open order',()=>{
  const first=idle();
  assert.doesNotMatch(first.report,/CAPACITY/);
  const replay=idle(first.state,{at:first.state.at});
  assert.doesNotMatch(replay.report,/CAPACITY/);
  const extraStart=Math.max(...Object.keys(first.state.rows).map(Number))+1;
  const extra=Array.from({length:100},(_,i)=>'| '+(i+extraStart)+' | queued |').join('\n');
  const second=idle(first.state,{extra});
  assert.match(second.report,/CAPACITY \[capacity:19\].*waiting 2.*624,625.*7.00 GiB.*0 main PC locks.*secondPC .*heartbeat=2m.*Allow independent checks/);
  assert.equal(second.report.match(/CAPACITY/g).length,1);
  assert.ok(second.report.trim().split('\n').length<=40);
  assert.ok(second.report.includes((extraStart+99)+' | queued'));
  assert.doesNotMatch(JSON.stringify(second.state),/Allow independent|Question\?/);
  assert.doesNotMatch(idle(second.state,{waiting:['633']}).report,/CAPACITY/);
  const clear=idle(second.state,{waiting:[]});
  assert.doesNotMatch(idle(clear.state).report,/CAPACITY/);
  assert.match(idle(idle(clear.state).state).report,/CAPACITY/);
  const questions='## Open\n[capacity:19] Already asked\n## Answered\n';
  assert.doesNotMatch(idle(first.state,{questions}).report,/CAPACITY/);
});
test('capacity ignores legacy memory thresholds and unavailable RAM readings',()=>{
  const first=idle().state;
  for (const free of [5.999,NaN]) {
    assert.match(idle(first,{hold:{...order,minGiB:6},free}).report,/CAPACITY/);
  }
});
test('capacity resets across unknowns, occupied slots, stale or absent holds, and different orders',()=>{
  const first=idle().state;
  for (const gap of [{hold:null},{hold:{...order,order:'12'}},{hold:{...order,change:''}},
    {slots:null},{slots:1},{slots:4},
    {secondPC:'secondPC unresolved=? heartbeat=?'},{questions:''},{waiting:[]}]) {
    const middle=idle(first,gap);
    assert.doesNotMatch(middle.report,/CAPACITY/);
    assert.doesNotMatch(idle(middle.state).report,/CAPACITY/);
  }
  assert.doesNotMatch(idle(first,{at:now+hour+2}).report,/CAPACITY/);
  const open=idle(first).state;
  const uncertain=idle(open,{free:NaN}).state;
  assert.doesNotMatch(idle(idle(uncertain).state).report,/CAPACITY/);
});

test('only result spans and counters count, no message text or cumulative tokens',()=>{
  const result=record('response_item',{type:'function_call_output',output:'sensitive\n✓'});
  const events=record('response_item',{type:'function_call_output'},-1)+root+result+
    record('compacted',{})+usage(43000)+record('response_item',{type:'message',body:result})+
    event('task_complete')+record('compacted',{},hour+1);
  assert.deepEqual(counters(Buffer.from(events),start,now),{active:false,context:43000,restart:43000,
    last:start+1,compactions:1,bytes:Buffer.byteLength(result)});
});
test('live tree includes descendants, separates idle and unknown, carries earlier coordinator bytes',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE threads(id,agent_path,rollout_path,archived);
    CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id);
    INSERT INTO threads VALUES ('old',NULL,'old',0),('a',NULL,'a',0),('b','/root/lead624','b',0),
      ('c','/root/lead624/test','c',0),('d','/root/idle','d',0),('e','/root/unknown','e',0),
      ('other',NULL,'x',0);
    INSERT INTO thread_spawn_edges VALUES ('a','b'),('b','c'),('a','d'),('a','e');`);
  const output=record('response_item',{type:'custom_tool_call_output',output:'secret'});
  const records={old:root+output,a:root,b:root,c:root,d:root+event('turn_aborted')};
  const stats=inventory(db,'a',['old'],start,now,p=>Buffer.from(records[p]));
  db.close();
  assert.equal(stats.bytes,output.length);
  const {report}=render({...fixture,data:stats});
  assert.match(report,/lead=1 helper=1/);
  assert.match(report,/CTX idle idle=23001/);
  assert.match(report,/CTX unknown unknown=\?/);
  assert.doesNotMatch(report,/secret|PRIVATE/);
});
test('efficiency includes only recent local current team and group rollouts, once per file',t=>{
  const dir=mkdtempSync(join(tmpdir(),'round-sessions-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const day=join(dir,'2026/12/13');
  mkdirSync(day,{recursive:true});
  const path=id=>join(day,'rollout-'+id+'.jsonl');
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE threads(id,agent_path,rollout_path,archived);
    CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id);
    INSERT INTO thread_spawn_edges VALUES ('a','b'),('b','c'),('a','stale'),('a','outside'),
      ('a','archived'),('group','c'),('group','worker');`);
  const add=db.prepare('INSERT INTO threads VALUES (?,?,?,?)');
  for (const id of ['old','other','a','b','c','stale','outside','archived','group','worker']) {
    const file=id==='outside'?join(dir,'rollout-outside.jsonl'):path(id);
    writeFileSync(file,root);
    const at=new Date(id==='stale'?start-10000:now);
    utimesSync(file,at,at);
    add.run(id,['a','old','other','group'].includes(id)?null:'/root/'+id,file,Number(id==='archived'));
  }
  const reads=[];
  const {files,read}=sessionReader(dir,{read(file){
    reads.push(file);
    return {data:Buffer.from(root),cursor:{},points:new Map()};
  }},now,'a');
  inventory(db,'a',['old'],start,now,read);
  inventory(db,'group',[],start,now,read);
  assert.deepEqual([...files.keys()].sort(),['a','b','c','group','worker'].map(path).sort());
  assert.equal(reads.filter(file=>file===path('c')).length,1);
  for (const [file,source] of files) {
    assert.deepEqual(Object.keys(source),file===path('a')?['data','cursor','coordinator']:['data','cursor']);
    assert.equal(source.cursor.offset,source.data.length);
  }
  const stats=countActivity(files,now,dir);
  assert.equal(stats.activity[1].total,5*23000);
  assert.equal(stats.activity[1].coord,23000);
});
test('first round, subsequent delta, board line replacement, exact report bytes and safe state',()=>{
  const first=render(fixture);
  assert.equal(first.state.summary.bytes,1024+Buffer.byteLength(first.report));
  assert.equal(first.state.firstPass.eligible,true);
  assert.ok(first.updated.endsWith(board.slice(5)));
  assert.match(first.report,/OWNER Question\?/);
  assert.doesNotMatch(JSON.stringify(first.state),/Question|Active|PRIVATE/);
  const second=render({...fixture,previous:first.state,board:first.updated.replace('Active','Saved')});
  assert.match(second.report,/624 \| Saved/);
  assert.doesNotMatch(second.report,/Done/);
  assert.equal(second.updated.match(/Order 18/g).length,1);
  assert.match(render({...fixture,previous:second.state,board:second.updated}).report,/BOARD unchanged/);
});
test('holds on insufficient time, limits, missing counters or no fixes',()=>{
  for (const change of [{now:now-1},{fixes:0},{fixes:undefined},{data:{}},
    ...[{bytes:200000},{restart:60000},{compactions:3},{sessions:[]}].map(change=>({data:{...data,...change}}))]) {
    const result=render({...fixture,...change});
    assert.match(result.report,/HOLD/);
    assert.equal(result.state.firstPass,undefined);
  }
});
test('40 line overflow keeps all changes and session sizes, malformed role counts rejected',()=>{
  const rows=Array.from({length:125},(_,i)=>'| '+(i+700)+' | status |').join('\n');
  const result=render({...fixture,board:board+rows,notes:['a\nb'],counts:options(['--secondpc=1','--light=3','--idle=2'])});
  assert.ok(result.report.trim().split('\n').length<=40);
  assert.match(result.report,/824 \| status/);
  assert.match(result.report,/light=3 secondPC=1 idle work=2/);
  assert.match(result.report,/CTX active coord=90000/);
  assert.throws(()=>options(['--light=3','--light=4']));
  assert.throws(()=>options(['--light=-1']));
});
test('a 50-lane live baseline keeps gate evidence, exact deltas and persistent UNKNOWN warnings under 64 KiB',()=>{
  const rows=Array.from({length:50},(_,i)=>String(700+i));
  const table='# Dispatch board NOW\n'+rows.map(id=>
    '| '+id+' | tree '+id+' | abcd1234 | state '+id+' | tests '+id+' | next '+id+
    ' | blocker '+id+' | decision '+id+' | question '+id+' | 2026-12-13T10:43:53Z | No |').join('\n');
  const entries=f=>Object.fromEntries(rows.map(id=>[id,f(id)]));
  const landing=entries(()=>({closed:true,timing:{lines:4,spans:[['slot',1,2]],receipt:'x'.repeat(410)}}));
  const lag={line:'BEHIND | UNKNOWN 701 hold full tests and landing',details:'full paths',unknown:true,
    counts:entries(()=>[17,'k'.repeat(44)]),files:entries(id=>id==='701'?null:[])};
  const input={...fixture,board:table,data:{...data,lag,sessionCache:'x'.repeat(65536)}};
  const first=render({...input,previous:{landing}});
  const live=JSON.stringify(first.state)+'\n';
  assert.ok(Buffer.byteLength(live)<=65536);
  const previous=JSON.parse(live);
  assert.deepEqual(previous.landing,landing);
  assert.deepEqual(previous.roots,data.roots);
  assert.deepEqual(previous.lagCounts,lag.counts);
  assert.equal(previous.sessionCache,undefined);
  assert.equal(typeof previous.fieldHashes,'string');
  assert.match(render({...input,previous}).report,/BOARD unchanged/);
  const changed=render({...input,previous,board:table.replace('decision 745','updated')});
  assert.match(changed.report,/745 decision=updated/);
  assert.doesNotMatch(changed.report,/decision 744/);
  assert.match(changed.report,/UNKNOWN 701 hold full tests and landing/);
  assert.match(render({...input,previous:{...previous,fieldHashes:'corrupt'}}).report,/decision 744/);
});
test('conflicts roll out once, shared names appear once and duplicate basenames stay unambiguous',()=>{
  const files={617:['src/shared.ts','a/index.ts'],626:['src/shared.ts','b/index.ts'],628:null};
  const lag={files,line:'BEHIND',details:'full paths'};
  const run=(previous,files)=>render({...fixture,previous,data:{...data,lag:{...lag,files}}});
  const old={pathDigest:createHash('sha256').update(lag.details).digest('hex')};
  const first=run(old,files);
  assert.match(first.report,/617\+626=shared\.ts/);
  assert.equal(first.report.match(/shared\.ts/g).length,1);
  assert.match(first.report,/617=a\/index\.ts/);
  assert.match(first.report,/626=b\/index\.ts/);
  assert.match(first.report,/628=\?/);
  assert.doesNotMatch(run(first.state,files).report,/CONFLICTS/);
  const changed=run(first.state,{...files,617:[],628:['lib/new.ts']});
  assert.match(changed.report,/617=none.*628=new\.ts/);
  assert.doesNotMatch(changed.report,/shared\.ts|index\.ts/);
  assert.ok(changed.report.trim().split('\n').length<=40);
});
test('short packets must match checker binding, no paths outside or credential output',()=>{
  const line=body=>'COLLABORATION INBOX: 1 pending\n  Expected review binding: Packet-SHA256: Claude out/note.md '+
    createHash('sha256').update(body).digest('hex')+'\n';
  const short=Buffer.from('Owner\norder');
  assert.match(pendingNotes(line(short),()=>short)[0],/Owner order/);
  assert.match(pendingNotes(line(short),()=>Buffer.from('modified'))[0],/withheld/);
  const secret=Buffer.from('token=do-not-leak');
  assert.doesNotMatch(pendingNotes(line(secret),()=>secret)[0],/do-not-leak/);
  assert.deepEqual(pendingNotes(line(short).replace('note.md','../note.md'),()=>assert.fail()),['Check unresolved inbox bindings']);
});
test('extended Windows fork paths resolve under sessions only, resumed task counts active',t=>{
  const dir=resolve('synthetic-sessions'), file=join(dir,'2026/12/13/rollout-id.jsonl');
  const extended='\\\\?\\C:\\sessions\\2026\\12\\13\\rollout-id.jsonl';
  t.mock.method(realpathSync,'native',name=>name===extended?file:name);
  assert.equal(rolloutPath(extended,dir),file);
  assert.throws(()=>rolloutPath(extended,join(dir,'other')));
  const events=root+event('task_complete')+event('task_started')+usage(55555);
  assert.equal(counters(Buffer.from(events),start,now).active,true);
  assert.equal(counters(Buffer.from(events+event('task_complete')),start,now).active,false);
});
test('watcher PID is separate from agents, counts four locks and excludes queue',()=>{
  assert.equal(slotCount(['queue','slot-1','slot-2','slot-3','slot-4','slot-5','slot-test']),4);
  const sessions=[...data.sessions,...['lead633','lead9326','round_report'].map(name=>({
    name,role:name.startsWith('lead')?'lead':'helper',status:'active',context:52301}))];
  const {report}=render({...fixture,data:{...data,sessions,watchers:['10600']}});
  assert.match(report,/lead=2 helper=1 merge=0 plan=0 watch=1 PID 10600/);
  assert.match(report,/L633=52301\/\? L9326=52301\/\?/);
});
test('only two live consecutive verified wakes in this window count, no compact waives restart',()=>{
  assert.equal(wakeStatus(wake,['123'],now,start).credit,2);
  for (const change of [{pid:1},{heartbeat:now-60000},{onTime:1},{armedUntil:now},
    {onTimeAt:[start-1,now]},{onTimeAt:[now,now]},{onTimeAt:undefined}]) {
    assert.equal(render({...fixture,data:{...data,wake:{...wake,...change}}}).state.summary.eligible,false);
  }
  assert.equal(render({...fixture,data:{...data,compactions:0,restart:undefined}}).state.summary.eligible,true);
});
test('one confirmed pickup is 1/2, urgent events do not count, deadlines cannot slide',()=>{
  const first={...wake,onTime:1,onTimeAt:[now-599000],scheduled:null,lastAck:'urgent'};
  const result=render({...fixture,data:{...data,wake:first}});
  assert.match(result.report,/wakes=1\/2/);
  assert.match(result.report,/on-time=1/);
  assert.equal(result.state.summary.eligible,false);
  assert.equal(wakeStatus({...first,onTime:0,onTimeAt:[]},['123'],now,start).credit,0);
  for (const t of [now-600001,now-539999,now-10000])
    assert.equal(wakeStatus({...first,onTimeAt:[t]},['123'],now,start).credit,0);
  assert.equal(wakeStatus({...first,onTimeAt:[now-540000]},['123'],now,start).credit,1);
  assert.equal(wakeStatus(wake,['123'],now,now-1200000).credit,1);
  assert.equal(wakeStatus({...wake,onTimeAt:[now-2399000,now-539999]},['123'],now,start).credit,0);
  assert.equal(wakeStatus({...wake,due:wake.due+hour/2,scheduled:wake.due,pending:'scheduled'},
    ['123'],now,start).credit,2);
});
test('a late reading preserves the anchored hour and keeps the later pickup in its own full window',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE threads(id,agent_path,rollout_path,archived);
    CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id);
    INSERT INTO threads VALUES ('a',NULL,'a',0);`);
  const early=record('response_item',{type:'function_call_output',output:'initial'},3000);
  const late=record('response_item',{type:'function_call_output',output:'later'},hour+2000);
  const at=now+420000;
  const current=inventory(db,'a',[],at-hour,at,()=>Buffer.from(root+early+late),undefined,true);
  db.close();
  assert.equal(current.first.bytes,early.length);
  assert.equal(current.bytes,late.length);
  const scheduled=at-4000;
  current.loopObservation={from:at-hour,to:at,unresolved:0,repeatedAdmissions:0};
  current.watchers=['123'];
  current.wake={...wake,heartbeat:at-100,due:scheduled+hour/2,onTimeAt:[scheduled-hour/2+2000,scheduled+1000]};
  current.first.fixes=1;
  const {report,state}=render({...fixture,now:at,data:current});
  assert.match(report,/FIRST 60m 13:43:53–14:43:53 .*wakes=1\/2/);
  assert.equal(state.firstHour.eligible,false);
  assert.equal(state.firstHour.now-state.firstHour.from,hour);
  assert.equal(state.summary.now-state.summary.from,hour);
  assert.equal(state.firstPass.from,at-hour);
  assert.equal(state.firstPass.wakes,2);
  const later=render({...fixture,now:at+1000,data:current,previous:state});
  assert.deepEqual(later.state.firstHour,state.firstHour);
  assert.doesNotMatch(later.report,/FIRST 60m/);
});
test('heartbeat during collection is current, later pickup gets no earlier credit',()=>{
  const record={...wake,heartbeat:now+1500,due:now+120000,onTimeAt:[now-5000,now+1000]};
  const status=wakeStatus(record,['123'],now,start,now+1550);
  assert.match(status.line,/armed until .* due /);
  assert.equal(status.credit,0);
  for (const sample of [now,now+61500]) assert.match(wakeStatus(record,['123'],now,start,sample).line,/NOT ARMED/);
});
test('check the live PID after reading the heartbeat, keeping the round cutoff for ACKs',()=>{
  const sample=(skew,pids)=>{
    let at=now+1091;
    const read=()=>({...wake,heartbeat:at+skew,due:now+hour/2,onTimeAt:[now-hour/2+1000,now+500]});
    const inspect=()=>{at+=300;return pids;};
    return render({...fixture,data:{...data,...sampleWake(read,inspect,()=>at)}});
  };
  // Two local Node processes can disagree by milliseconds just after a write.
  const good=sample(9,['123']);
  assert.match(good.report,/WAKE armed .*on-time=1 .*HEALTHY .*age=0s/);
  assert.equal(good.state.summary.wakes,1);
  assert.equal(good.state.summary.now,now);
  for (const [skew,pids,reason] of [[301,['123'],'future heartbeat'],[-59700,['123'],'stale heartbeat'],
    [9,[],'unverified watcher'],[9,undefined,'unverified watcher']]) {
    const bad=sample(skew,pids);
    assert.ok(bad.report.includes('WAKE NOT ARMED | DOWN ('+reason+')'));
    assert.equal(bad.state.summary.wakes,0);
  }
});
test('every round shows watcher health, PID, absolute local time heartbeat and age, including stale leases',()=>{
  const first=render(fixture);
  assert.match(first.report,/WAKE armed until 15:43 local time due 15:03 .*on-time=2 .*HEALTHY .*PID 123 .*heartbeat 2026-12-13 14:43:52 local time age=0s/);
  assert.doesNotMatch(first.report,/supervisor PID/);
  const second=render({...fixture,previous:first.state,data:{...data,wakeSampledAt:now+59950,
    wake:{...wake,supervisorPid:456,invalidLanes:['617',627,'bad\ntext',{},null]},invalidLanes:['617','624']}});
  assert.match(second.report,/NOT ARMED .*DOWN \(stale heartbeat\).*until 15:43 local time due 15:03 .*on-time=0 .*PID 123 supervisor PID 456 .*14:43:52 local time age=60s .*invalid lanes 617,624,627/);
  assert.doesNotMatch(second.report,/bad|text/);
  assert.equal(second.state.summary.wakes,0);
  assert.ok(second.report.trim().split('\n').length<=40);
  for (const change of [{heartbeat:now+1},{heartbeat:Number.MAX_SAFE_INTEGER},{armedUntil:now},{pid:234}]) {
    const result=wakeStatus({...wake,...change},['123'],now,start);
    assert.match(result.line,/DOWN .*heartbeat .*age=/);
    assert.equal(result.credit,0);
  }
  assert.match(wakeStatus(undefined,[],now,start).line,/DOWN .*PID \? .*heartbeat \? age=\?/);
});
test('report isolates malformed rows from status, readiness and capacity, without using old seed data',()=>{
  const invalid=[],holds=[],statuses={};
  const row={tree:'509',sha:'abcd1234',state:'Passed',tests:'2/2',next:'Merge',
    blocker:'None',decision:'',question:'',time:new Date(now-1).toISOString(),mergeReady:true};
  const board=compileBoard({'617':row},lane=>{
    if (lane==='617') throw new SyntaxError('unexpected token');
    if (lane==='624') return {...row,lane,capacityHold:true,tests:null};
    return {...row,lane};
  },now,holds,statuses,invalid);
  assert.deepEqual(invalid.sort(),['617','624']);
  assert.deepEqual(holds,[]);
  for (const lane of invalid) {
    assert.equal(statuses[lane],undefined);
    const line=board.split('\n').find(line=>line.startsWith('| ['+lane+']'));
    assert.match(line,/Invalid lane status .*Confirm lane status before dispatch .*No \|$/);
    assert.doesNotMatch(line,/Passed|Merge|abcd1234/);
  }
  assert.equal(statuses['625'].mergeReady,true);
  assert.throws(()=>compileBoard({},()=>{throw Error('I/O');},now,[],{},[]),/I\/O/);
});
test('long lane evidence stays visible as a bounded preview without readiness or capacity authority',()=>{
  const invalid=[],holds=[],statuses={};
  const head='a'.repeat(40), time=new Date(now-1).toISOString();
  const row=Object.freeze({lane:'626',tree:'507',sha:head,state:'Waiting for KB impact',
    tests:'Run log | <check>\n'+'x'.repeat(1201)+'PRIVATE TAIL',next:'Read the receipt',
    blocker:'Waiting for 617',decision:'',question:'',time,mergeReady:true,capacityHold:true,
    reviewPassedAt:time,suitesPassedAt:time});
  const read=lane=>lane==='626'?row:lane==='624'?{...row,lane,sha:'bad'}:
    {...row,lane,tests:'x'.repeat(1200),mergeReady:false,capacityHold:false};
  const board=compileBoard({},read,now,holds,statuses,invalid);
  assert.deepEqual(invalid.sort(),['624','626']);
  assert.deepEqual(holds,[]);
  assert.equal(statuses['626'],undefined);
  assert.equal(statuses['617'].tests.length,1200);
  const line=board.split('\n').find(line=>line.startsWith('| [626]'));
  assert.match(line,/WARNING.*lanes\/626\.json.*Waiting for KB impact.*Run log &#124; &lt;check>.*Read the receipt.*No \|$/);
  assert.ok(line.length<600);
  assert.doesNotMatch(board,/PRIVATE TAIL/);
  assert.match(board,/\[624\].*Invalid lane status .*Confirm lane status before dispatch/);
  assert.throws(()=>compileBoard({},lane=>lane==='626'?row:{...row,lane,tests:''},now),/Incomplete lane 626/);
  const snapshot=render({...fixture,board,data:{...data,statuses,invalidLanes:invalid,phases:{rows:[{id:'626',head}]}}});
  assert.match(snapshot.report,/626 .*WARNING.*lanes\/626\.json.*tests.*1200/);
  assert.doesNotMatch(snapshot.report,/626 READY|PRIVATE TAIL/);
  assert.equal(snapshot.state.landing[626].first,undefined);
  assert.ok(row.tests.endsWith('PRIVATE TAIL'));
});
test('rebuild failure stays visible on an otherwise unchanged round',()=>{
  const sample={...fixture,checkpoint:'DELIVERY 60m\nALARM INVENTORY SUSPECT — rebuild failed'};
  assert.match(render({...sample,previous:render(sample).state}).report,/ALARM INVENTORY SUSPECT/);
});
test('async proof requires a separate lead completion strictly between root final and user',()=>{
  const gap=[[1,'task_complete'],[6,'user_message']];
  assert.deepEqual(asyncProof(gap,[[3,'function_call_output']]),[1,3,6]);
  assert.equal(asyncProof(gap,[[1,'task_complete'],[6,'function_call_output'],[4,'task_started']]),undefined);
  assert.equal(asyncProof(gap.slice(0,1),[[3,'task_complete']]),undefined);
  const marker={lane:'633',at:2};
  assert.equal(asyncProof(gap,[],marker),undefined);
  assert.equal(asyncProof(gap,[[3,'task_complete','624']],marker),undefined);
  assert.deepEqual(asyncProof(gap,[[3,'function_call_output','633']],marker),[1,3,6]);
});
test('publisher accepts one split snapshot and rejects an oversized or stalled pipe before locking',async()=>{
  assert.equal(await readSnapshot(Readable.from(['abc','d\r\n'])),'abcd');
  await assert.rejects(readSnapshot(Readable.from([Buffer.alloc(256*1024+3)])),/Oversized/);
  const stalled=new PassThrough();
  stalled.write('abcd');
  await assert.rejects(readSnapshot(stalled,30),/Snapshot timeout/);
  assert.ok(stalled.destroyed);
});
test('one generated board preserves seed and status fields, decode rejects stale/replayed snapshots',()=>{
  const status={tree:'509',sha:'abcd1234',state:'Passed',tests:'2/2',next:'Merge',
    blocker:'None',decision:'yes',question:'a | b',time:new Date(now-1).toISOString(),mergeReady:true};
  const seed={'617':{tree:'1',sha:'aaabbcc',state:'legacy',next:'test',blocker:'hold'}};
  const board=compileBoard(seed,lane=>lane==='617'?undefined:{...status,lane},now);
  // A lead can publish after collection starts. Validate against the time of
  // reading its file, without accepting a timestamp after that read.
  const updated=lane=>({...status,lane,time:new Date(now+250).toISOString()});
  assert.throws(()=>compileBoard(seed,updated,now));
  assert.doesNotThrow(()=>compileBoard(seed,updated,()=>now+251));
  assert.throws(()=>compileBoard(seed,updated,()=>now+249));
  assert.match(board,/Inherited · legacy/);
  assert.match(board,/2\/2 \| Merge .*a &#124; b .*Yes \|/);
  assert.throws(()=>compileBoard(seed,lane=>({...status,lane:'999'}),now));
  assert.throws(()=>compileBoard(seed,()=>undefined,now));
  const snapshot=render({...fixture,board});
  const pipe=Buffer.from(JSON.stringify(snapshot)).toString('base64');
  assert.equal(decode(pipe,{},now).updated,snapshot.updated);
  assert.throws(()=>decode(pipe,snapshot.state,now+1));
  assert.throws(()=>decode(pipe,{},now+120001));
  const next=render({...fixture,board,previous:snapshot.state});
  assert.doesNotMatch(next.report,/legacy|Question\?|PLAN GATE/);
});
test('unchanged packet payloads are omitted and long changes preserve merge status',()=>{
  const info={...fixture,notes:['Packet-SHA256: note '+ 'unique'.repeat(300)],
    board:board+'| 633 | '+'row'.repeat(500)+' | Yes |\n'};
  const first=render(info);
  assert.match(first.report,/633 \| .{1,84}\| Yes \|/);
  assert.doesNotMatch(JSON.stringify(first.state),/unique/);
  const next=render({...info,previous:first.state});
  assert.match(next.report,/1 unchanged pending/);
  assert.doesNotMatch(next.report,/unique/);
  assert.equal(render({...fixture,data:{...data,restart:0}}).state.summary.eligible,false);
});
test('orphaned pause stays on the resources line through unchanged rounds and clears on recovery',()=>{
  const alert='ORPHANED PAUSE\n633';
  const resources=resourceLine(7*2**30,0,alert);
  assert.match(resources,/parallel suites.*measured peaks.*exclusive builds, signed-in walks and full lane type checks/);
  assert.doesNotMatch(resources,/big-test limit/);
  const first=render({...fixture,resources});
  const next=render({...fixture,resources,previous:first.state});
  assert.match(next.report,/BOARD unchanged/);
  for (const {report} of [first,next]) {
    assert.match(report,/^RAM free 7\.00 GiB .*walks and full lane type checks 2 GiB, builds and suites 4 GiB \| ORPHANED PAUSE 633$/m);
    assert.equal(report.match(/ORPHANED PAUSE/g).length,1);
    assert.ok(report.trim().split('\n').length<=40);
  }
  const clear=render({...fixture,resources:resourceLine(8*2**30,0,''),previous:next.state});
  assert.match(clear.report,/^RAM free 8\.00 GiB .*walks and full lane type checks 2 GiB, builds and suites 4 GiB$/m);
  assert.doesNotMatch(clear.report,/ORPHANED PAUSE|^RAM .*running walk stop 2 GiB/m);
  assert.match(resourceLine(7*2**30,1,'running walk stop 2 GiB'),/builds and suites 4 GiB \| running walk stop 2 GiB$/);
});
test('second-PC utilisation stays in each round while every overdue receipt appears only on the generated board',()=>{
  const head='abcdef0123'.repeat(4),statuses={};
  const board=compileBoard({},lane=>({lane,tree:'509',sha:head,state:'Waiting',tests:'',next:'Offline KB suite ready.',
    blocker:'',decision:'',question:'',time:new Date(now-20*60000).toISOString(),mergeReady:false}),now,[],statuses);
  const remote={online:true,running:[],uncertain:new Set(),idleSince:now-42*60000,
    summary:'secondPC unresolved≤12h=1 older=1 heartbeat=1m last=2026-12-13T14:00:00+03:00 test-idle=42m overdue=2 (check board)',
    unresolved:[{key:'20261212-134344-codex-review627-r2',minutes:1500,overdue:true},
      {key:'20261213-124344-acp-626-chat',minutes:60,overdue:true,queued:true}]};
  const phases={rows:[{id:'624',head}],missing:[]};
  const sample={...fixture,board,resources:resourceLine(7*2**30,1,'ORPHANED PAUSE 633'),
    data:{...data,remote,phases,statuses,check:{line:'BOARD CHECK | none'},capacity:{slots:1,holds:[]}}};
  let previous={};
  for (const at of [now,now+10*60000]) {
    const snapshot=render({...sample,now:at,previous});
    const {report,updated,state}=decode(Buffer.from(JSON.stringify(snapshot)).toString('base64'),previous,at);
    assert.match(report,/^LOAD .*beat=1m last=.*test-idle=42m overdue=2 .*SECOND PC IDLE.*624$/m);
    assert.match(report,/ORPHANED PAUSE 633/);
    assert.match(report,/BOARD CHECK/);
    assert.match(updated,/codex-review627-r2` 1500m sent — OVERDUE/);
    assert.match(updated,/acp-626-chat` 60m queued — OVERDUE/);
    assert.doesNotMatch(report+JSON.stringify(state),/codex-review627-r2|acp-626-chat/);
    assert.ok(report.trim().split('\n').length<=40);
    if (previous.at) assert.match(report,/BOARD unchanged/);
    previous=state;
  }
});
test('superseded diagnostics show original age, replacement and evidence separately from actionable jobs',()=>{
  const key='20261211-134344-lane-probe-627',supersededBy='20261212-134344-lane-probe-627';
  const remote={online:true,running:[],unresolved:[
    {key,minutes:1500,overdue:true,supersededBy},
    {key:'20261211-145500-acp-626-chat',minutes:1430,overdue:true}]};
  const {report,updated,state}=render({...fixture,data:{...data,remote}});
  assert.match(updated,/134344-lane-probe-627` 1500m sent — SUPERSEDED by `20261212-134344-lane-probe-627` \(identical script, exit 0, complete output\). Original exit unknown/);
  assert.match(updated,/acp-626-chat` 1430m sent — OVERDUE/);
  assert.equal(updated.match(/OVERDUE/g).length,1);
  assert.doesNotMatch(report+JSON.stringify(state),/lane-probe-627/);
});
test('live inventory and resources including staffing appear on each round',()=>{
  const checkpoint='DELIVERY 60m: saved fixes=1, dev merges=0\nPLAN/BUILD live | working=1 paused=12';
  const sample={...fixture,checkpoint,board:board+'| 626 | active |\n| 628 | active |\n',
    data:{...data,group:'G1 4/4 active | status 15:05:28 local time | active assignments 626,628,632,617'}};
  const first=render(sample), next=render({...sample,previous:first.state});
  assert.match(next.report,/PLAN\/BUILD live .*working=1 paused=12/);
  assert.match(next.report,/RAM 14 GiB/);
  assert.doesNotMatch(first.report,/No confirmed assignment/);
  assert.match(next.report,/APP BUSY - .*UNKNOWN refs .*secondPC RUNNING \?/);
  assert.match(next.report,/G1 4\/4 .*active 626,628,632,617/);
});
test('16 Dec night routes decisions only until the first morning report and reminds once even on unchanged rounds',()=>{
  const due=Date.parse('2026-12-16T08:00:00+03:00');
  const run=(at,previous,extra={})=>render({...fixture,now:at,previous,data:{...data,...extra}});
  const request={statuses:{617:{question:'617-CHECK · Need decision'}}};
  const night=run(due-1,{},request);
  assert.match(night.report,/NIGHT .*packet to Claude.*owner exceptions.*617-CHECK/);
  assert.doesNotMatch(night.report,/SUMMARY DUE|QUESTION FOR OWNER/);
  const morning=run(due,night.state,request);
  assert.match(morning.report,/QUESTION FOR OWNER .*617-CHECK/);
  assert.match(morning.report,/08:00 local time SUMMARY DUE .*night decisions.*every paid attempt including failures/);
  assert.doesNotMatch(run(due+1,morning.state).report,/SUMMARY DUE|NIGHT ·/);
  const quiet=run(due+hour/2,run(due-1).state);
  assert.match(quiet.report,/SUMMARY DUE/);
  assert.doesNotMatch(run(due+24*hour).report,/SUMMARY DUE|NIGHT ·/);
});

test('unraised owner decisions lead each report even on unchanged, valid cards with a blank question',()=>{
  const statuses={};
  const board=compileBoard({},lane=>({lane,tree:'509',sha:'abcd1234',state:'pending',tests:'',
    next:lane==='626'?'Coordinator to route the v1 service dependency through the owner. Then check the screen.':'',
    blocker:lane==='625'?'Configured /side-views missing. Deployment requires owner approval.':'None',
    decision:'',question:lane==='628'?'628-ACCESS · Approve read by 22 local time? Recommend yes.':'',
    time:new Date(now-1).toISOString(),mergeReady:false}),now,[],statuses);
  const input={...fixture,board,data:{...data,statuses},questions:'## Open\nNone.\n## Answered\n'};
  const first=render(input);
  const second=render({...input,previous:first.state});
  for (const {report,state} of [first,second]) {
    const alert=report.split('\n')[1];
    assert.match(alert,/^QUESTION FOR OWNER .*625 .*side-views/);
    assert.match(alert,/626 .*v1 service dependency through the owner/);
    assert.match(alert,/628-ACCESS .*Recommend yes/);
    assert.doesNotMatch(JSON.stringify(state),/v1 service|side-views|628-ACCESS/);
    assert.ok(report.trim().split('\n').length<=40);
  }
  assert.match(second.report,/BOARD unchanged/);
  assert.equal(decode(Buffer.from(JSON.stringify(first)).toString('base64'),{},now).report,first.report);
  const questions='## Open\n628-ACCESS pending\n## Answered\n**626-SERVICE (ANSWERED)**\n'+
    '<!-- owner-route:626-SERVICE | v1 service -->\n## Deferred\n**625-SIDE-VIEWS (DEFERRED)**\n'+
    '<!-- owner-route:625-SIDE-VIEWS | /side-views -->\n';
  const done=render({...input,questions,previous:second.state});
  assert.doesNotMatch(done.report,/QUESTION FOR OWNER/);
  statuses[626].question='626-SERVICE (retry old card)';
  statuses[625].question='625-SIDE-VIEWS · Update service?';
  assert.doesNotMatch(render({...input,questions,previous:done.state}).report,/QUESTION FOR OWNER/);
  statuses[626].question='626-SERVICE-NEW · New limit?';
  assert.match(render({...input,questions,previous:done.state}).report,/QUESTION FOR OWNER .*626-SERVICE-NEW/);
});
test('owner alert ignores landed, negated, historical and technical ownership, not new blocker-only requests',()=>{
  const statuses={617:{question:'617-TOKEN · Another key?'},624:{next:'Route shared test evidence to dev owners.'},
    625:{blocker:'No owner approval needed. Owner already approved.'},626:{blocker:'Owner approval required to deploy v1.'},
    627:{question:'None.'},628:{question:'628-MODE · Approve testing?'}};
  const output=render({...fixture,data:{...data,statuses,phases:{rows:[],landed:['617'],missing:[]}},
    questions:'## Open\nNone.\n## Answered\n**628-MODE (ANSWERED)**\n'});
  const line=output.report.split('\n')[1];
  assert.match(line,/^QUESTION FOR OWNER .*626 .*deploy v1/);
  assert.doesNotMatch(line,/617|624|625|627|628/);
});
test('oversized evidence prompts verification only, never dispatch or a clipped owner request',()=>{
  const statuses={},invalid=[],ownerPreviews={};
  const board=compileBoard({},lane=>({lane,tree:'509',sha:'abcd1234',state:'pending',tests:'',
    next:'',blocker:'',decision:'',question:lane==='626'?'626-SCREEN '+'x'.repeat(1201)+'PRIVATE TAIL':'',
    time:new Date(now-1).toISOString(),mergeReady:false}),now,[],statuses,invalid,ownerPreviews);
  const input={...fixture,board,data:{...data,statuses,ownerPreviews}};
  const result=render({...input,previous:render(input).state});
  assert.match(result.report,/QUESTION FOR OWNER .*626 verify oversized card before asking/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE TAIL/);
  assert.equal(statuses[626],undefined);
  assert.doesNotMatch(render({...input,questions:'**626-SCREEN (ANSWERED)**'}).report,/QUESTION FOR OWNER/);
});
test('only changed status fields repeat and decisions and questions remain complete',()=>{
  function make(tests,decision=''){
    return compileBoard({},lane=>({lane,tree:'509',sha:'abcd1234',state:'pending',tests:lane==='628'?tests:'1/2',
      next:'follow up',blocker:'gates',decision:lane==='628'?decision:'',question:lane==='628'&&decision?'why '.repeat(60)+'now?':'',
      time:new Date(now-1).toISOString(),mergeReady:false}),now);
  }
  const initial=render({...fixture,board:make('1/2')});
  const changed=render({...fixture,board:make('2/2','decision '.repeat(50)+'approved'),previous:initial.state});
  assert.match(changed.report,/628 decision=(decision ){50}approved \| question=(why ){60}now\? \| tests=2\/2/);
  assert.doesNotMatch(changed.report,/follow up|abcd1234/);
  assert.match(changed.updated,/follow up/);
  const cleared=render({...fixture,board:make('2/2'),previous:changed.state});
  assert.match(cleared.report,/628 decision=— \| question=—/);
  assert.doesNotMatch(JSON.stringify(changed.state),/approved|why|follow up/);
});
test('delta uses identical-root lifetime spans including the current report, not a declining rolling sum',()=>{
  const initial=render({...fixture,data:{...data,readTotal:90000,bytes:85000}});
  const previous=initial.state;
  assert.equal(previous.summary.delta,undefined);
  assert.match(initial.report,/ΔB=\?/);
  for (const bytes of [88000,3000]) {
    const snapshot=render({...fixture,previous,now:now+60000,data:{...data,readTotal:93000,bytes}});
    const s=snapshot.state.summary;
    assert.equal(s.delta,3000+Buffer.byteLength(snapshot.report)-Buffer.byteLength(initial.report));
    assert.equal(s.budget,199999-s.bytes);
    assert.match(snapshot.report,new RegExp('ΔB='+s.delta+' left= *'+s.budget));
  }
});
test('loss of continuity or unavailable counters never show a fabricated read delta',()=>{
  const previous=render({...fixture,data:{...data,readTotal:20000}}).state;
  for (const change of [{readTotal:20001},{readTotal:30000,roots:['b']},{readTotal:undefined},{bytes:NaN}]) {
    const snapshot=render({...fixture,previous,now:now+1000,data:{...data,...change}});
    assert.equal(snapshot.state.summary.delta,undefined);
    assert.match(snapshot.report,/ΔB=\?/);
  }
  const no=render({...fixture,previous,now:now+1000,data:{}});
  assert.match(no.report,/ΔB=\? left=\?/);
  assert.equal(no.state.summary.eligible,false);
});
test('strict budget accounts for own output on either side of the threshold',()=>{
  for (const target of [199998,199999,200000,200001,214965]) {
    let bytes=target;
    for (let i=0;i<4;i++) {
      const sample=render({...fixture,data:{...data,bytes}});
      bytes=target-Buffer.byteLength(sample.report);
    }
    const sample=render({...fixture,data:{...data,bytes}});
    const summary=sample.state.summary;
    assert.equal(summary.bytes,target);
    assert.equal(summary.budget,199999-target);
    assert.equal(summary.eligible,target<200000);
    assert.match(sample.report,target<200000?/left=/:/over=/);
  }
});
test('fixed-start numeric meter includes earlier rolloffs but ignores pre-order and future records',()=>{
  const old=record('response_item',{type:'function_call_output',output:'test'},5);
  const later=record('response_item',{type:'custom_tool_call_output',output:'test'},hour+10);
  const meter={total:0};
  const span=counters(Buffer.from(old+later+record('response_item',{type:'function_call_output'},-1)+
    record('response_item',{type:'function_call_output'},hour+30)),start+20,now+20,[],meter);
  assert.equal(span.bytes,later.length);
  assert.equal(meter.total,old.length+later.length);
});
test('one additional seat only after a full healthy hour since G2 and an exact loop observation',()=>{
  const evaluate=(end,change={},previous)=>render({...fixture,now:end,previous,data:{...data,compactions:2,
    bytes:146619,restart:56185,wake:{...wake,heartbeat:end-100,armedUntil:end+hour,due:end+1200000,
      onTimeAt:[end-2399000,end-599000]},
    loopObservation:{from:end-hour,to:end,unresolved:0,repeatedAdmissions:0},...change}});
  const end=groupStart+hour;
  assert.equal(evaluate(end-1).state.summary.nextOK,false);
  const pass=evaluate(end);
  assert.equal(pass.state.summary.nextOK,true);
  assert.match(pass.report,/G2 18:05:05 .*19:05:05 PASS/);
  assert.equal(pass.updated.match(/Order 18 · Step 2/g).length,1);
  for (const change of [{unresolved:1},{repeatedAdmissions:1},{from:groupStart-1},{to:end+1},{unresolved:undefined}]) {
    const observed={from:groupStart,to:end,unresolved:0,repeatedAdmissions:0,...change};
    assert.equal(evaluate(end,{loopObservation:observed}).state.summary.nextOK,false);
  }
  const missing=evaluate(end,{loopObservation:undefined});
  assert.equal(missing.state.summary.nextOK,false);
  const verified=evaluate(end+1000,{loopObservation:{from:groupStart,to:end,unresolved:0,repeatedAdmissions:0}},missing.state);
  assert.equal(verified.state.nextVerified.now,end);
  assert.equal(verified.state.summary.nextOK,false);
  assert.equal(evaluate(end,{compactions:3}).state.summary.nextOK,false);
  assert.equal(evaluate(end,{restart:60000}).state.summary.nextOK,false);
  assert.equal(evaluate(end,{compactions:0,restart:undefined}).state.summary.nextOK,true);
});
test('a later low reset cannot erase an oversized or missing earlier reset',()=>{
  const reset=record('compacted',{});
  assert.equal(counters(Buffer.from(root+reset+usage(62001)+reset+usage(15000)),start,now).restart,62001);
  assert.equal(counters(Buffer.from(root+reset+reset+usage(15000)),start,now).restart,undefined);
});
test('G2 reports activity separately from a stale or absent group card',()=>{
  const team=[{status:'active'},{status:'idle'}];
  assert.match(secondGroup(team,'18:06 G2 checker',groupStart,groupStart+3000),/625\/627\/631 1\/2 active .*checker/);
  assert.doesNotMatch(secondGroup(team,'old text',groupStart,groupStart+hour),/old text/);
  assert.match(secondGroup([],'',undefined,groupStart),/\? active/);
});

// a lane whose card home is a track arrives at the track's reflog time, never dev's.
function trackLane(t) {
  const root=mkdtempSync(join(tmpdir(),'acp-arrival-'));
  t.after(()=>{if(dirname(root)===resolve(tmpdir())) rmSync(root,{recursive:true,force:true});});
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q','-b','dev');
  git('commit','--allow-empty','-qm','base');
  git('branch','9902-track-a');git('branch','717-topic');git('symbolic-ref','HEAD','refs/heads/717-topic');
  git('commit','--allow-empty','-qm','feat(717-01): work');
  const sha=git('rev-parse','HEAD');
  const lanes=join(root,'.planning/workstreams/dev/lanes');
  mkdirSync(lanes,{recursive:true});
  writeFileSync(join(lanes,'717.json'),JSON.stringify({lane:'717',home:'9902-track-a'}));
  git('update-ref','refs/heads/9902-track-a',sha);
  const at=Number(git('reflog','show','-1','--date=unix','--format=%gD','9902-track-a').match(/@\{(\d+)\}/)[1])*1000;
  return {root,sha,at,git};
}
test('q1 arrival(tip, id) of a track lane reads the track reflog; a lane with no card reads dev',t=>{
  const {root,sha,at}=trackLane(t);
  const arrival=arrivalFor(root);
  assert.deepEqual(arrival(sha,'717'),{at,commit:sha});
  assert.equal(arrival(sha,'999'),undefined);
  assert.equal(arrival(sha),undefined);
});
