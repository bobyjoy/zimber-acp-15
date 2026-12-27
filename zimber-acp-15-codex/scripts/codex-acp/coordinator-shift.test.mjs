import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {restartInput,shiftStatus,quietBoundary,retiredLaneIds,transferState,pcSettled,inboxStatus,
  sourceCursor,preparedTurnEnded} from './coordinator-shift.mjs';

const now=Date.parse('2026-12-21T18:30:00Z'),digest=x=>createHash('sha256').update(x).digest('hex');
const from=randomUUID(),to=randomUUID(),code=randomUUID();
const state={owner:digest(from),armedUntil:now+3600000,activity:{finishes:7},ready:['saved'],
  due:now+12*60000,pending:null,awaiting:[],lastAck:'acked',renewedAt:42,id:'9'};
const evidence={now,head:'a'.repeat(40),created:now-60000,idle:true,card:'Keep gates.'};
const offer={from,code,at:now-180000,head:evidence.head,card:digest(evidence.card),input:100280,
  ack:state.lastAck,renewal:42,id:'9'};
const request={to,code,at:now-3000};

test('only an affirmative complete inbox result allows a move, even with zero pending',t=>{
  const dir=mkdtempSync(join(tmpdir(),'shift-inbox-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:dir,stdio:'ignore'});
  assert.equal(inboxStatus(dir),'INCOMPLETE');
  for (const name of ['Claude out','Codex out','Codex in']) mkdirSync(join(dir,name));
  git('init','-q');
  assert.equal(inboxStatus(dir),'INCOMPLETE');
  const tracked=join(dir,'Codex out','test.md');
  writeFileSync(tracked,'first');
  git('add','--','Codex out/test.md');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','first');
  assert.equal(inboxStatus(dir),'CLEAR');
  writeFileSync(tracked,'changed');
  assert.equal(inboxStatus(dir),'GUARDED');
  writeFileSync(tracked,'first');
  writeFileSync(join(dir,'Claude out','new.md'),'packet');
  assert.equal(inboxStatus(dir),'PENDING');
});
test('second PC jobs require settlement or verified supersession at any age',()=>{
  const pc={online:true,running:[],children:[],uncertain:new Set(),unresolved:[]};
  assert.ok(pcSettled(pc));
  pc.unresolved.push({minutes:3545,overdue:true,queued:false});
  assert.ok(!pcSettled(pc));
  pc.unresolved[0].supersededBy='verified replacement';
  assert.ok(pcSettled(pc));
  pc.uncertain.add('pending');
  assert.ok(!pcSettled(pc));
});
test('only the preparing turn can finish, an abort, second turn or partial source revokes the offer',t=>{
  const dir=mkdtempSync(join(tmpdir(),'shift-turn-')),file=join(dir,'turns.jsonl');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const row=type=>JSON.stringify({timestamp:new Date(now-91000).toISOString(),type:'event_msg',payload:{type}})+'\n';
  const prefix=row('task_started'),done=row('task_complete');
  writeFileSync(file,prefix);
  const proposal={...offer,cursor:sourceCursor(file)};
  for (const [suffix,ok] of [[done,true],[done.trim(),false],[row('turn_aborted'),false],
    [done+row('task_started')+done,false],[row('user_message')+done,false],[done+done,false]]) {
    writeFileSync(file,prefix+suffix);
    assert.equal(preparedTurnEnded(file,proposal,now),ok);
    assert.equal(preparedTurnEnded(file,proposal,now-2000),false);
  }
});

test('read first actual input after the latest compact, never a zero refresh, prior turn or unfinished line',t=>{
  const dir=mkdtempSync(join(tmpdir(),'shift-')),file=join(dir,'turns.jsonl');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const row=(type,payload)=>JSON.stringify({timestamp:new Date(now).toISOString(),ordinal:1,type,payload})+'\n';
  const token=input_tokens=>row('event_msg',{type:'token_count',info:{last_token_usage:{input_tokens}}});
  const compact=row('compacted',{});
  writeFileSync(file,token(80000));
  assert.equal(restartInput(file),null);
  writeFileSync(file,compact+token(75000)+compact+token(0)+token(100280)+token(122000)+compact.trim());
  assert.equal(restartInput(file),100280);
  writeFileSync(file,compact+token(0));
  assert.equal(restartInput(file),null);
});
test('recommend only above 60k and at most once per local date',()=>{
  assert.equal(shiftStatus(state,now,60000),'keep current chat');
  assert.match(shiftStatus(state,now,null),/unknown/);
  assert.match(shiftStatus({...state,lastShift:now-1},now,60001),/already/);
  assert.match(shiftStatus({...state,lastShift:now},Date.parse('2026-12-21T21:00:00Z'),60001),/prepare/);
});
test('quiet transfer changes one dispatcher, expires old lease, preserves receipts and deadlines',()=>{
  const next=transferState(state,offer,request,evidence);
  assert.equal(next.owner,digest(to));
  assert.equal(next.armedUntil,now);
  assert.equal(next.lastShift,now);
  for (const key of ['activity','ready','lastAck','due','renewedAt']) assert.deepEqual(next[key],state[key]);
  assert.throws(()=>transferState(next,offer,request,evidence));
});
test('only unchanged, landed cards without a checkout can leave the invalid lane hold',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-retired-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8'}).trim();
  git('init','-q','-b','dev');
  git('config','user.name','Local test');
  git('config','user.email','local@example.invalid');
  git('config','commit.gpgSign','false');
  git('config','core.hooksPath','.git/empty-hooks');
  git('commit','--allow-empty','-qm','seed');
  const sha=git('rev-parse','HEAD');
  const dir=join(root,'.planning/workstreams/dev/lanes');
  mkdirSync(dir,{recursive:true});
  const old={...state,invalidLanes:['670']};
  const file=join(dir,'670.json');
  const put=question=>writeFileSync(file,JSON.stringify({lane:'670',branch:'670-plan',sha,mergeReady:false,question}));
  put('');
  git('add','--','.planning/workstreams/dev/lanes/670.json');
  git('commit','-qm','card');
  assert.deepEqual(retiredLaneIds(root,old),[]);
  git('branch','670-plan');
  const retired=retiredLaneIds(root,old);
  assert.deepEqual(retired,['670']);
  assert.equal(quietBoundary(old,now,retired),true);
  assert.equal(quietBoundary({...old,slotQueue:[1]},now,retired),false);
  assert.equal(quietBoundary({...old,deferredInbox:true},now,retired),false);
  assert.deepEqual(retiredLaneIds(root,{...old,named:{670:'main'}}),[]);
  put('owner decision');
  assert.deepEqual(retiredLaneIds(root,old),[]);
  put('');
  git('switch','-q','670-plan');
  assert.deepEqual(retiredLaneIds(root,old),[]);
});

test('pending deliveries, unknown state, heavy slot events, imminent timers and active stops block handoff',()=>{
  for (const part of [{pending:'key'},{awaiting:[{}]},{urgent:true},{slotBacklog:[1]},{slotQueue:[1]},
    {gateWake:1},{gateInFlight:1},{inboxAt:1},{inboxFailed:true},{invalidLanes:['743']},
    {due:now+200000},{activity:{weeklyStopUntil:now+60000}}]) {
    assert.equal(quietBoundary({...state,...part},now),false);
    assert.throws(()=>transferState({...state,...part},offer,request,evidence));
  }
});
test('stale head, altered card, guessed offer, reused thread, busy source and old or replayed request fail closed',()=>{
  for (const part of [{card:'changed'},{idle:false},{head:'b'.repeat(40)},{created:offer.at-1}])
    assert.throws(()=>transferState(state,offer,request,{...evidence,...part}));
  for (const part of [{code:randomUUID()},{to:from},{at:now-61000},{at:now+1000}])
    assert.throws(()=>transferState(state,offer,{...request,...part},evidence));
  for (const part of [{lastAck:'other'},{id:'10'},{renewedAt:43},{lastShift:now}])
    assert.throws(()=>transferState({...state,...part},offer,request,evidence));
  assert.throws(()=>transferState(state,{...offer,at:now-31*60000},request,evidence));
});
