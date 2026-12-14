import {test} from 'node:test';
import assert from 'node:assert/strict';
import {capacityAlert} from './capacity-alert.mjs';

const now=Date.parse('2026-12-13T10:00:00Z');
const pc='secondPC unresolved≤12h=0 older=2 heartbeat=1m';
const hold=(lane,order)=>({lane,time:new Date(now).toISOString(),blocker:'Owner order',
  decision:'',question:'',mergeReady:false,capacityHold:{order,change:'Review the hold.'}});
const sample={slots:0,holds:[hold('625','12'),hold('626','2026-12-13T09:30')]};
const first=capacityAlert(sample,pc,'',now);
const previous={at:now,capacity:first.state};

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
