import test from 'node:test';
import assert from 'node:assert/strict';
import {chatView,reminderMs} from './round-chat.mjs';
import {activityLines,purposeLine} from './round-efficiency.mjs';
import {usageLine} from './weekly-usage.mjs';
import {jobAlert} from './heavy-jobs.mjs';

const at=Date.UTC(2026,11,21,18),minute=60000;
test('the first result follows the legend on the same line and a decision stays visible',()=>{
  const first='ACCEPT Today local time n=1 | local time min partial receipts, sweep span/active/gaps, compile/types/generate, uncovered split (slot includes admission startup), agents separate. 731 ';
  const old=view([first+'invalid timing log']);
  assert.match(old.text,/731 invalid timing log/);
  const next=view([first+'STEP ASIDE'],old.state,at+minute);
  assert.match(view([first+'STEP ASIDE'],next.state,at+2*minute).text,/731 STEP ASIDE/);
});
test('mixed job statuses keep one instruction with the affected job names',()=>{
  const jobs=['lost','orphan','unknown'].map((status,i)=>({status,label:'work',id:'r'+i}));
  const sample=n=>[wake()+jobAlert(jobs.slice(0,n))];
  const old=view(sample(1));
  const next=view(sample(3),old.state,at+minute);
  assert.match(next.text,/LIVE ORPHAN work r1, VERIFY work r2 .*check heavy-completions/);
  assert.doesNotMatch(next.text,/LOST/);
  assert.doesNotMatch(view(sample(3),next.state,at+2*minute).text,/no replay/);
  const due=view(sample(3),next.state,at+minute+reminderMs);
  assert.match(due.text,/LOST work r0, LIVE ORPHAN work r1, VERIFY work r2/);
  assert.equal(due.text.match(/no replay/g).length,1);
});
test('a short-window miss triggers the long-window action and a stale weekly reading resurfaces',()=>{
  const ok={total:100,work:75,coord:20,waits:0,cells:0,stdin:0,rereads:0,calls:1,wakes:1};
  const usage=now=>usageLine([[at,20,at+24*60*minute]],now);
  const old=view([...activityLines([ok,ok]),usage(at),purposeLine(Array(9).fill(1))]);
  const cur=view([...activityLines([{...ok,calls:2},ok]),usage(at+6*minute),purposeLine(Array(9).fill(2))],old.state,at+6*minute);
  assert.match(cur.text,/INPUT 60m .*ACT NOW/);
  assert.match(cur.text,/stale 6m/);
  assert.doesNotMatch(cur.text,/PURPOSE/);
  const same=view([usage(at+7*minute),purposeLine(null)],cur.state,at+7*minute);
  assert.doesNotMatch(same.text,/stale/);
  assert.match(same.text,/PURPOSE .*unavailable/);
});
const view=(lines,previous,time=at)=>chatView(lines.join('\n')+'\n',previous,time);
const wake=(second='01',pid=39320)=>'WAKE armed until 23:26 local time due 21:31 | on-time=0 | HEALTHY | PID '+pid+' supervisor PID 9272 | heartbeat 2026-12-21 21:48:'+second+' local time age=0s';
const header=(age,clock)=>'READY→LANDED 725=457m@12-16T23:42:02Z 732=296m@12-16T20:04:36Z | WEEKLY 4 pp / ? landed = n/a (a,'+clock+'] incomplete refs/times | PENDING ready age 731='+age+'m | Order 18 · Step 2 '+clock+' local time B/h≤1234 | G2 18:05:05 | +1 only ≥19:05:05 HOLD';

test('a change in coordinator input band resurfaces once without a new alarm for every step',()=>{
  const sample=n=>activityLines([null,{total:1e6,coord:n,coordCalls:1,calls:1,wakes:1,models:1,work:6e5,
    waits:0,cells:0,stdin:0,rereads:0}]);
  const low=view(sample(99999));
  const high=view(sample(100000),low.state,at+minute);
  assert.match(high.text,/coord input\/step 100000 <100k MISS/);
  assert.doesNotMatch(view(sample(102000),high.state,at+2*minute).text,/INPUT|ACT NOW/);
});

test('rolling clocks, full history, idle context and counter changes do not reopen a quiet round',()=>{
  const sample=(n,sec)=>[header(60+n,sec),wake(sec),
    'INPUT 60m team+G1/G2 '+n+' tokens | tests/edits/project reads est. '+n+'.2% >50% MISS | polls=0',
    'PURPOSE 60m all threads, estimated tool steps n='+n,'CTX active lead='+n+'203/1',
    'CTX idle '+('review=12345/1 '.repeat(1400)), 'CTX unknown field=?/?',
    'CTX 60m avg input tokens/calls A='+n+'/1 | busy workers 1 | light ready 0 -',
    'RAM free 10.'+n+' GiB | main PC locks 1/4','LOAD coord=1 beat='+n+'m test-idle='+n+'m',
    'BOARD unchanged'];
  const first=view(sample(1,'01'));
  assert.doesNotMatch(first.text,/CTX idle|CTX unknown/);
  const two=view(sample(2,'12'),first.state,at+minute);
  assert.equal(two.text,'No new report lines or decisions.\n');
  const next=view([header(121,'13').replace('732=296','732=297'),wake('13',777)],two.state,at+2*minute);
  assert.match(next.text,/732=297/);
  assert.match(next.text,/731=121m/);
  assert.match(next.text,/PID 777/);
  assert.doesNotMatch(next.text,/725=|Order 18/);
});
test('repeated warnings use time last shown, change or recurrence is immediate',()=>{
  const input=(job='old')=>[wake()+' | invalid lanes 719,738 | LOST '+job+' | check heavy-completions and logs now, no replay',
    'PLAN GATE app: CLOSED','ALARM stuck','ordinary stable line'];
  const first=view(input());
  assert.match(first.text,/LOST old/);
  const near=view(input(),first.state,at+reminderMs-1);
  assert.doesNotMatch(near.text,/invalid lanes|LOST|CLOSED|ALARM/);
  const due=view(input(),near.state,at+reminderMs);
  assert.match(due.text,/invalid lanes 719,738/);
  assert.match(due.text,/LOST old.*no replay/);
  assert.match(due.text,/CLOSED/);
  assert.doesNotMatch(due.text,/HEALTHY|ordinary/);
  const changed=view(input('new'),due.state,at+reminderMs+1);
  assert.match(changed.text,/LOST new/);
  assert.doesNotMatch(changed.text,/LOST old|invalid lanes/);
  const off=view([wake()],changed.state,at+reminderMs+2);
  assert.match(view(input('new'),off.state,at+reminderMs+3).text,/LOST new/);
});
test('decisions, handoffs, alerts changing severity and eligible work survive suppression',()=>{
  const decisions=['QUESTION FOR OWNER 743 wait?', 'CAPACITY 743 open decision', 'HANDOFF 744',
    '741 decision=go | question=clear', 'SAME DAY 732 land now','CTX 60m a | busy workers 1 | light ready 1 743 | REFILL NOW'];
  const rows=[...decisions,'CODEX weekly 94% used','RAM free 9 GiB | main PC locks 2/4',wake()];
  const one=view(rows);
  const two=view([...decisions,'CODEX weekly 95% used','RAM free 9 GiB | main PC locks 1/4',
    'WAKE NOT ARMED | DOWN (stale heartbeat) | lease ? | on-time=0 | PID 39320 | heartbeat test age=61s'],one.state,at+minute);
  for (const word of ['QUESTION FOR OWNER','open decision','HANDOFF','decision=go','land now','REFILL NOW',
    '95%','locks 1/4','DOWN (stale heartbeat)']) assert.ok(two.text.includes(word),word);
  const up=view([wake()],two.state,at+2*minute);
  assert.match(up.text,/HEALTHY/);
});
test('unknown data is visible, invalid or future baselines cannot suppress anything and no text is stored in the digest',()=>{
  const first=view(['unknown alert label 123']);
  assert.ok(!JSON.stringify(first.state).includes('label'));
  for (const bad of [undefined,{},first.state,{...first.state,version:0},{...first.state,shown:{junk:123}}])
    assert.match(view(['unknown alert label 123'],bad,at-1).text,/label 123/);
  assert.throws(()=>chatView('',null,at));
});
test('avoid hiding narrow changes when the rest of a line is unchanged',()=>{
  const sample=(id,status,extra='')=>[wake()+' | heavy latest per lane green/failed/interrupted 2/1/0 | '+id+' failed code=1',
    'INPUT 30m team+G1/G2 130 tokens | coord 25.0% <25% '+status+' | polls=0',
    'SAME DAY local time candidate=? | missing review/suites 731 | first ready only 725 open 250m elapsed DAY MISS',
    '744 state=same short preview…', 'ALARM unknown event '+extra];
  const initial=view(sample('aa','MISS'));
  const two=view(sample('bb','OK','new'),initial.state,at+minute);
  assert.match(two.text,/bb failed/);
  assert.match(two.text,/coord .*OK/);
  assert.match(two.text,/744 state/);
  assert.match(two.text,/unknown event new/);
  assert.doesNotMatch(two.text,/HEALTHY|SAME DAY/);
});
