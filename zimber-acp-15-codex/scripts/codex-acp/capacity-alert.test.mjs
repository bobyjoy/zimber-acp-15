import {test} from 'node:test';
import assert from 'node:assert/strict';
import {capacityAlert,secondPcAlert} from './capacity-alert.mjs';

const now=Date.parse('2026-12-13T10:00:00Z');
const pc='secondPC unresolved≤12h=0 older=2 heartbeat=1m';
const hold=(lane,order)=>({lane,time:new Date(now).toISOString(),blocker:'Owner order',
  decision:'',question:'',mergeReady:false,capacityHold:{order,change:'Review the hold.'}});
const sample={slots:0,holds:[hold('625','12'),hold('626','2026-12-13T09:30')]};
const first=capacityAlert(sample,pc,'',now);
const previous={at:now,capacity:first.state};

test('expanded utilisation is compatible with owner-order capacity alerts and excludes stale heartbeat',()=>{
  const expanded=pc+' last=2026-12-13T12:05:07+03:00 test-idle=52m overdue=2 (check board)';
  assert.match(capacityAlert(sample,expanded,'',now+1,previous).line,/capacity:12.*test-idle=52m/);
  for (const invalid of [expanded.replace('1m','stale'),expanded+'\nPRIVATE',expanded.replace('1m','?')]) {
    assert.equal(capacityAlert(sample,invalid,'',now+1,previous).line,undefined);
  }
});
test('superseded counts leave owner-order alerts intact with and without actionable jobs',()=>{
  for (const suffix of ['0 superseded=2','1 (check board) superseded=1']) {
    const summary=pc+' last=2026-12-13T12:05:07+03:00 test-idle=52m overdue='+suffix;
    assert.match(capacityAlert(sample,summary,'',now+1,previous).line,/capacity:12.*superseded=/);
  }
});
test('only explicit waiting light suites on open saved heads can raise an idle alert',()=>{
  const minute=60000,head='a'.repeat(40);
  const remote={online:true,running:[],idleSince:now-30*minute};
  const status={sha:head,mergeReady:false,next:'Offline Chat suite ready.',time:new Date(now-15*minute).toISOString()};
  const phases={rows:[{id:'617',head},{id:'625',head}]};
  const check=(change={},data={},at=now-10*minute)=>secondPcAlert({
    remote,phases,statuses:{625:{...status,...change}},...data
  },now,{at});
  assert.match(check(),/SECOND PC IDLE.*625$/);
  assert.match(check({next:'Second-PC test:kb pending.'},{capacity:{slots:1}}),/625$/);
  for (const change of [{sha:'b'.repeat(40)},{mergeReady:true},{time:new Date(now-3*minute).toISOString()},
    ...['Build and offline tests pending','Light tsc tests ready','Offline Scenarios suite ready',
      'Signed-in UI tests queued','Full gates pending','Light work ready. Review.',
      'No offline tests ready','Offline tests ready after merge','Light suite passed'].map(next=>({next}))]) {
    assert.equal(check(change),undefined,JSON.stringify(change));
  }
  for (const change of [{online:false},{running:[{lane:'617'}]},{children:['?']},{idleSince:undefined},{idleSince:now-4*minute}]) {
    assert.equal(check({},{remote:{...remote,...change}}),undefined);
  }
  assert.equal(check({},{claims:{busy:new Set(['625'])}}),undefined);
  assert.equal(check({},{phases:{rows:[]}}),undefined);
  assert.equal(check({}, {}, now-20*minute),undefined);
});

test('one open order per round, deferring the second eligible order without repeating the first',()=>{
  assert.equal(first.line,undefined);
  const second=capacityAlert(sample,pc,'',now+1,previous);
  assert.match(second.line,/capacity:12\].*625/);
  assert.doesNotMatch(second.line,/626/);
  const third=capacityAlert(sample,pc,'',now+2,{at:now+1,capacity:second.state});
  assert.match(third.line,/capacity:2026-12-13T09:30\].*626/);
  assert.equal(capacityAlert(sample,pc,'',now+3,{at:now+2,capacity:third.state}).line,undefined);
});
test('do not prompt on ambiguous evidence, unsafe text or already-open lane questions',()=>{
  const only={...sample,holds:[sample.holds[0]]};
  for (const change of [{mergeReady:true},{blocker:' '},{decision:'[capacity:12] already open'},
    {question:'[capacity:12] approve?'},{time:new Date(now+5).toISOString()},
    {capacityHold:{order:'12',change:'bad\nline'}}]) {
    const lane={...only.holds[0],...change};
    assert.equal(capacityAlert({...only,holds:[lane]},pc,'',now+1,previous).line,undefined);
  }
  assert.equal(capacityAlert(only,pc,'',now-1,previous).line,undefined);
});
