import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,utimesSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {activityLine,activityLines,coordinatorLine,countActivity,countEfficiency,purposeLine} from './round-efficiency.mjs';
import {counters} from './round-report.mjs';

const root=mkdtempSync(join(tmpdir(),'acp-metrics-'));
const now=Date.now()+100000;
function call(name,args,seconds=0) {
  const payload=name==='exec'?{type:'custom_tool_call',input:args,name}:
    {type:'function_call',name,arguments:JSON.stringify(args)};
  return JSON.stringify({timestamp:new Date(now+seconds*1000).toISOString(),type:'response_item',payload})+'\n';
}
function rows(text,cursor={}) {return {cursor,data:Buffer.from(text)};}
const measure=(text,cursor={},at=now)=>countEfficiency(new Map([['a',rows(text,cursor)]]),at,root);
const shell=(cmd,t)=>call('exec_command',{cmd},t);

test('requested waits only, five minutes excluded, expired calls drop out',()=>{
  const cursor={};
  const data=call('wait_agent',{timeout_ms:300000})+call('wait_agent',{timeout_ms:299999})+
    call('clock.sleep',{duration_ms:99})+call('wait_agent',{})+call('sleep',{duration_ms:99},-1800)+
    shell('Start-Sleep -Seconds 300; Start-Sleep -Milliseconds 500')+call('wait',{yield_time_ms:1});
  assert.deepEqual(measure(data,cursor),[4,0]);
  assert.deepEqual(measure('',cursor,now+1800000),[0,0]);
});

test('same file in one session, no title or text retained, incremental append',()=>{
  writeFileSync(join(root,'private name.md'),'test');
  const cursor={};
  const command="Get-Content -LiteralPath 'private name.md'";
  const event=call('exec','const cmd='+JSON.stringify(command)+'; await tools.exec_command({cmd})',-1);
  assert.deepEqual(measure(event,cursor),[0,0]);
  assert.deepEqual(measure(shell("cat './private name.md'"),cursor),[0,1]);
  assert.deepEqual(measure('',cursor),[0,1]);
  assert.doesNotMatch(JSON.stringify(cursor),/private|cat |Get-Content|\.md/);
  assert.deepEqual(countEfficiency(new Map([['a',rows(event)],['b',rows(event)]]),now,root),[0,0]);
});

test('file changed between reads, missing files, truncated rows and messages are excluded',()=>{
  const p=join(root,'new.md');
  writeFileSync(p,'x');
  utimesSync(p,new Date(now-3000),new Date(now-3000));
  const data=shell('cat new.md',-5)+shell('Get-Content new.md',-2)+
    shell('cat absent.md; cat absent.md')+'{broken\n'+
    shell('cat new.md').replace('response_item','event_msg')+shell('cat new.md').trim();
  assert.deepEqual(measure(data),[0,0]);
});

test('old cursor seeds the current half hour only, once',()=>{
  const p=join(root,'fixture.jsonl');
  const before=call('wait_agent',{},-1801)+call('sleep',{duration_ms:1000},-10);
  writeFileSync(p,before);
  const cursor={birth:statSync(p).birthtimeMs,offset:Buffer.byteLength(before)};
  const files=new Map([[p,rows('',cursor)]]);
  assert.deepEqual(countEfficiency(files,now,root),[1,0]);
  assert.deepEqual(countEfficiency(files,now,root),[1,0]);
});
test('one tool step per invocation across threads, including unknowns in the denominator',()=>{
  const a=rows(call('send_message',{message:'git status private'})+
    shell('node .deploy-temp/test-runner.mjs')+shell('Get-Content scripts/codex-acp/round-report.mjs')+
    shell('Get-Content .planning/notes.md')+shell('rg secret src/app.ts'));
  const b=rows(call('exec','await helpers("node --test tests/example.mjs")')+
    call('exec','await tools.apply_patch("*** Update File: src/app.ts")')+
    shell('git add src/app.ts; git commit --only src/app.ts')+call('other',{})+
    shell('git diff',-3600)+shell('git status',1));
  const {purposes}=countActivity(new Map([['a',a],['b',b]]),now,root);
  assert.deepEqual(purposes,[1,1,1,1,1,1,1,1,1]);
  assert.match(purposeLine(purposes),/n=9 .*unknown 1 \(11\.1%\)/);
  assert.doesNotMatch(JSON.stringify([a.cursor,b.cursor]),/git|secret|private|src|test/);
  assert.doesNotMatch(purposeLine(['private',...purposes.slice(1)]),/private/);
});
test('one hour migration preserves the existing half-hour counters without replay',()=>{
  const file=join(root,'history.jsonl');
  const before=shell('git status',-3599)+call('wait_agent',{},-10);
  writeFileSync(file,before);
  const cursor={birth:statSync(file).birthtimeMs,offset:Buffer.byteLength(before),
    efficiency:{events:[[now-10000,1,0]],reads:[]}};
  const files=new Map([[file,rows('',cursor)]]);
  for (const n of [0,1]) {
    const stats=countActivity(files,now+n*1000,root);
    assert.deepEqual(stats.efficiency,[1,0]);
    assert.deepEqual(stats.purposes,[1,0,0,0,0,0,0,1-n,0]);
    assert.equal(stats.activity[1].waits,1);
  }
});

test('cell and empty-stdin polls are separate from requested waits, including literal nested calls',()=>{
  const text=call('functions.wait',{cell_id:'3'})+call('wait_cell',{cell_id:'5'},-1800)+
    call('wait',{cell_id:'3',terminate:true})+call('wait',{yield_time_ms:1})+call('other.wait',{cell_id:'7'})+
    call('write_stdin',{session_id:1,chars:''})+call('write_stdin',{session_id:1})+
    call('write_stdin',{session_id:1,chars:' '})+call('write_stdin',{session_id:1,chars:'\n'})+
    call('exec','const chars=""; await tools.write_stdin({session_id:load("id"),chars});'+
      'await tools.write_stdin({session_id:2,chars:value}); await tools.clock__sleep({duration_ms:25});'+
      'await tools.exec_command({cmd:"Start-Sleep -Seconds 301",yield_time_ms:1});'+
      'text("tools.write_stdin({session_id:9})"); unrelated.write_stdin({session_id:3})')+
    call('wait_agent',{timeout_ms:2000})+shell('Start-Sleep -Seconds 30')+
    call('write_stdin',{session_id:1},1)+call('wait',{cell_id:'9'},-3600);
  const {activity,efficiency}=countActivity(new Map([['a',rows(text)]]),now,root);
  assert.deepEqual(efficiency,[3,0]);
  assert.deepEqual(activity.map(({waits,cells,stdin})=>[waits,cells,stdin]),[[3,1,3],[3,2,3]]);
  assert.match(activityLine(30,activity[0]),/coord unavailable.*polls=4 \(cell=1 stdin=3\) waits<5m=3/);
});

test('both reads must fall in the window, distinct searches and slices do not collide',()=>{
  const path=join(root,'part.ts');
  writeFileSync(path,'private');
  const later=now+3600000;
  const text=shell('cat part.ts',1900)+shell('Get-Content part.ts',3000)+
    shell('rg abc part.ts',3100)+shell('rg xyz part.ts',3200)+
    shell('Get-Content part.ts | Select-Object -First 1',3300)+
    shell('Get-Content part.ts | Select-Object -Last 1',3400)+shell('rg abc part.ts',3500);
  const source=rows(text);
  const {activity}=countActivity(new Map([['a',source]]),later,root);
  assert.deepEqual(activity.map(row=>row.rereads),[2,2]);
  source.data=Buffer.alloc(0);
  assert.deepEqual(countActivity(new Map([['a',source]]),later+100000,root).activity.map(row=>row.rereads),[1,2]);
  assert.doesNotMatch(JSON.stringify(source.cursor),/part|abc|xyz|private/);
});

const event=(type,fields={},seconds=0)=>JSON.stringify({timestamp:new Date(now+seconds*1000).toISOString(),
  ordinal:1,type:'event_msg',payload:{type,...fields}})+'\n';
const usage=(total,input,seconds=0)=>event('token_count',{info:{
  total_token_usage:{total_tokens:total},last_token_usage:{input_tokens:input,cached_input_tokens:42,output_tokens:555}}},seconds);
function counted(text,coordinator=false,cursor={}) {
  const source={...rows(text,cursor),coordinator};
  counters(source.data,now-3600000,now,[],undefined,cursor,new Map());
  return source;
}

test('input shares use accepted model calls, all actors, distinct same-time calls and no cache double count',()=>{
  const coord=counted(shell('git status')+usage(100,25)+usage(100,25),true);
  const team=counted(shell('node --test tests/a.mjs',-1800)+usage(200,100,-1800)+
    shell('Get-Content src/app.ts')+usage(200,100)+usage(300,25)+
    call('exec','await tools.apply_patch("*** Update File: src/app.ts")')+usage(400,25)+
    call('other',{})+usage(500,25)+usage(600,4000,1));
  const stats=countActivity(new Map([['a',coord],['b',team]]),now,root);
  assert.deepEqual(stats.activity.map(({total,coord,work})=>[total,coord,work]),[[100,25,50],[200,25,150]]);
  assert.match(activityLine(30,stats.activity[0]),/25\.0% <25% MISS.*50\.0% >50% MISS/);
  assert.match(activityLine(60,stats.activity[1]),/12\.5% <25% OK.*75\.0% >50% OK/);
  assert.doesNotMatch(activityLine(30,{...stats.activity[0],coord:'private',work:900}),/private| OK/);
  assert.match(activityLine(30,undefined),/unavailable/);
});

test('split real input across parallel tool steps, keep unknown and final calls in denominator across appends',()=>{
  const a=counted(shell('node --test tests/example.mjs')+call('other',{}),true);
  countActivity([['a',a]],now,root);
  const next=counted(usage(100,80)+usage(200,20),true,JSON.parse(JSON.stringify(a.cursor)));
  const row=countActivity([['a',next]],now,root).activity[0];
  assert.equal(row.total,100);
  assert.equal(row.work,40);
});

test('coordinator dispatch counts and estimated input survive appends and exclude other actors and messages',()=>{
  const a=counted(call('collaboration.spawn_agent',{message:'private'},-1800)+usage(100,50,-1800)+
    call('followup_task',{})+call('send_message',{}),true);
  const rows=countActivity([['a',a]],now,root).activity;
  assert.match(activityLine(30,rows[0]),/starts=0 followups=1 est\. unavailable/);
  const next=counted(usage(200,100)+usage(200,100),true,JSON.parse(JSON.stringify(a.cursor)));
  const team=counted(call('spawn_agent',{})+usage(300,300));
  const activity=countActivity([['a',next],['b',team]],now,root).activity;
  assert.match(activityLine(30,activity[0]),/starts=0 followups=1 est\. 50\.0% of coord input/);
  assert.match(activityLine(60,activity[1]),/starts=1 followups=1 est\. 66\.7% of coord input/);
  assert.doesNotMatch(JSON.stringify(next.cursor),/private|followup|spawn_agent/);
  next.data=Buffer.alloc(0);
  next.cursor.efficiency.steps[0].length=2;
  const legacy=activityLines(countActivity([['a',next]],now,root).activity);
  assert.match(legacy[0],/starts=0 followups=1/);
  assert.match(legacy[1],/coord dispatch unavailable/);
});

test('one alarm covers cost, missing usage and the last wake with a ten-wake median',()=>{
  const row={total:1e6,coord:180000,coordCalls:2};
  const recent=[99,1,2,3,4,5,6,7,8,9,16].map(n=>[now,'private',1,n,n*90000]);
  assert.match(coordinatorLine(row,recent),/18.0%.*90000\/step.*last 16 steps, 1440000 input, median 5.5 steps \(10\).*ALARM above 15 steps/);
  assert.doesNotMatch(coordinatorLine(row,recent.slice(0,4)),/ALARM|private/);
  for(const sample of [undefined,{...row,missing:true},{...row,coord:250000,coordCalls:5},{...row,coord:200000}])
    assert.match(coordinatorLine(sample),/ALARM hand over work now.*verified quiet boundary/);
});

test('check model steps separately from a single successful watcher pickup',()=>{
  const row={total:1e6,coord:180000,coordCalls:2,work:6e5,calls:1,wakes:1,models:3,waits:0,cells:0,stdin:0,rereads:0};
  assert.doesNotMatch(activityLines([null,row])[1],/ACT NOW/);
  const long=activityLines([null,{...row,models:48,maxSteps:48}])[1];
  assert.match(long,/1\/1=1 target 1 OK .*turn model calls 48\/1.*peak wake steps 48 ≤8 MISS.*Batch Git and second PC checks.*≤3 steps/);
  assert.match(activityLines([null,{...row,coordCalls:1}])[1],/coord input\/step 180000 <100k MISS.*delegate long work/);
  assert.match(activityLines([null,{...row,missing:true}])[1],/coord input\/step unavailable/);
});

test('show one decision across both windows and only for measured misses',()=>{
  const ok={total:100,coord:24,work:51,calls:1,wakes:1,waits:0,cells:0,stdin:0,rereads:0};
  assert.doesNotMatch(activityLines([ok,undefined]).join(' '),/ACT NOW/);
  const lines=activityLines([{...ok,coord:25},{...ok,work:50,calls:2,rereads:1}]);
  assert.equal(lines.length,2);
  assert.equal(lines.join(' ').split('ACT NOW').length,2);
  assert.match(lines[1],/one named owner.*independent gates.*one --round.*read changes only/i);
});

test('missing input makes only affected windows unavailable, old numeric calls migrate once with the appended steps',()=>{
  const file=join(root,'legacy.jsonl');
  const text=shell('Get-Content src/app.ts',-30)+usage(200,40,-30);
  writeFileSync(file,text);
  const cursor={birth:statSync(file).birthtimeMs,offset:Buffer.byteLength(text),callTotal:200,calls:[[now-30000,40]],
    efficiency:{events:[],reads:[],steps:[[now-30000,4]]},missingInputAt:now-1800000};
  const source=counted(shell('git status')+usage(300,60),true,cursor);
  for (let n=0;n<2;n++) {
    const stats=countActivity([[file,source]],now,root);
    assert.match(activityLine(30,stats.activity[0]),/100 tokens.*40\.0% >50% MISS/);
    assert.match(activityLine(60,stats.activity[1]),/tokens unavailable.*coord unavailable.*est\. unavailable/);
    assert.equal(stats.purposes.reduce((a,b)=>a+b),2);
    source.data=Buffer.alloc(0);
  }
  const bad=counted(usage(400,undefined),true,cursor);
  assert.equal(countActivity([[file,bad]],now,root).activity[0].missing,true);
});

test('only completed, distinct automatic keys count, including classic four-call and single-call wakes',()=>{
  const key=n=>'ROUND-1797300000000-'+String(n).padStart(12,'0');
  const message=n=>'ACP round wake '+key(n)+'. First run node scripts/check-collaboration-inbox.js codex.';
  const single='ACP wake. First action in one functions.exec (yield_time_ms=180000): '+
    'node scripts/check-collaboration-inbox.js codex --round '+key(2)+'. Private';
  const begin=(message,t)=>event('task_started',{},t)+event('user_message',{message},t);
  const queued=(message,t=0)=>JSON.stringify({timestamp:new Date(now+t*1000).toISOString(),ordinal:1,type:'response_item',
    payload:{type:'message',id:'a'.repeat(48),role:'user',content:[{type:'input_text',text:message}]}})+'\n';
  const finish=t=>event('task_complete',{},t);
  const classic=['node scripts/check-collaboration-inbox.js codex','node scripts/codex-acp/round-wake.mjs --ack '+key(1),
    'node --no-warnings scripts/codex-acp/round-report.mjs --snapshot | node scripts/codex-acp/round-publish.mjs',
    'node --no-warnings scripts/codex-acp/round-wake.mjs --arm'];
  const old=event('task_started',{},-1900)+queued(message(1),-1900)+
    classic.map((cmd,i)=>shell(cmd,-1899)+usage(100+i,1,-1899)).join('')+queued('Owner follow-up',-1899)+
    shell('Get-Content src/app.ts',-1899)+shell('Write-Output "node scripts/codex-acp/round-wake.mjs --arm"',-1899)+finish(-1898);
  const fresh=begin(single,-20)+queued(single,-20)+call('exec','await tools.exec_command({cmd:"node scripts/check-collaboration-inbox.js codex --round '+key(2)+'"});'+
    'await tools.write_stdin({session_id:1,chars:""})',-19)+usage(200,1,-19)+usage(300,1,-18);
  const a=counted(old+fresh,true);
  const first=countActivity([['a',a]],now,root);
  assert.match(activityLine(60,first.activity[1]),/4\/1=4 target 1 MISS/);
  assert.match(activityLine(30,first.activity[0]),/auto wake unavailable/);
  const automatic=n=>shell('node scripts/check-collaboration-inbox.js codex --round '+key(n));
  const noise=begin(single)+automatic(2)+finish()+begin(message(3))+automatic(3)+event('turn_aborted')+
    begin('Owner quoted '+message(4))+shell('private')+finish()+
    begin(message(5))+automatic(4)+finish()+begin(message(6))+automatic(6)+queued(message(7))+finish()+
    begin(message(8))+automatic(8);
  const b=counted(finish(-17)+noise,true,JSON.parse(JSON.stringify(a.cursor)));
  const worker=counted(begin(message(7))+shell('worker')+finish());
  const stats=countActivity([['a',b],['b',worker]],now,root);
  assert.match(activityLine(30,stats.activity[0]),/1\/1=1 target 1 OK \(turn model calls 2\/1\).*polls=1/);
  assert.equal(stats.activity[0].maxSteps,2);
  assert.match(coordinatorLine(stats.activity[0],stats.recentWakes),/last 2 steps, 2 input/);
  assert.match(activityLine(60,stats.activity[1]),/5\/2=2\.5 target 1 MISS/);
  assert.doesNotMatch(JSON.stringify([b.cursor,stats]),/ROUND-|codex|Owner|private|worker/i);
});
