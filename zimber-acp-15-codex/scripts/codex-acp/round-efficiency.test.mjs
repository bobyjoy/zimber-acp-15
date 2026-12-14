import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,utimesSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {countActivity,countEfficiency,purposeLine} from './round-efficiency.mjs';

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
  assert.deepEqual(countActivity(files,now,root),{efficiency:[1,0],purposes:[1,0,0,0,0,0,0,1,0]});
  assert.deepEqual(countActivity(files,now+1000,root),{efficiency:[1,0],purposes:[1,0,0,0,0,0,0,0,0]});
});
