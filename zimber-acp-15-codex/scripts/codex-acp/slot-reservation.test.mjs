import {watchRounds,routeSlot} from './round-wake.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync,mkdirSync,mkdtempSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const start=Date.parse('2026-12-13T18:32:00Z');
const thread='00000000-0000-0000-0000-000000000001';
function fixture(t) {
  t.mock.timers.enable({apis:['Date'],now:start});
  const root=mkdtempSync(join(tmpdir(),'acp-slot-'));
  const temp=join(root,'.deploy-temp');
  const lanes=join(root,'.planning/workstreams/dev/lanes');
  for(const d of [lanes,join(temp,'receipt-notices'),...['627','629'].map(id=>join(temp,'lane-inbox',id))])
    mkdirSync(d,{recursive:true});
  writeFileSync(join(root,'.planning/HANDOVER-TO-CODEX.md'),
    "Effective: 2020-01-01T00:00:00Z\nOwner's word: From now on you are the developer and coordinator.");
  const write=(state,next='',lane='627')=>writeFileSync(join(lanes,lane+'.json'),JSON.stringify({
    lane,state,next,sha:'aabbccddee',time:new Date().toISOString(),decision:'',question:'',mergeReady:false}));
  const full=[],alerts=[];
  let lane='627', n=0;
  const run=(steps,events)=>watchRounds(['--arm'],{root,thread,idle:()=>true,log:()=>{},check:()=>{},send:()=>full.push(n),
    observe:(r,t,a)=>({close(){},sample:()=>{
      const released=events.includes(n);
      if (released) a.releases=(a.releases??0)+1;
      return released;
    }}),
    handoff:(r,d,e)=>routeSlot(r,d,e,{head:()=>lane,available:()=>true,alert:(_r,_d,text)=>alerts.push([n,text])}),
    sleep:async()=>{n++;t.mock.timers.tick(1000);if(!steps(n,x=>lane=x)) throw Error('done');}
  });
  return {write,run,full,alerts};
}
test('22 lock cycles inside one active reservation, explicit release after last lock, new target',async t=>{
  const {write,run,full,alerts}=fixture(t);
  write('627 START PID 100','Release to main after confirmed END');
  await assert.rejects(run((n,next)=>{
    if(n===24)write('627 END. RELEASE to main.');
    if(n===26)write('627 END. RELEASE to main.');
    if(n===27){write('629 waiting for tests','','629');next('629');}
    return n<30;
  },[...Array.from({length:22},(_,i)=>i+1),28]),/done/);
  assert.deepEqual(alerts.map(x=>x[0]),[24,28]);
  assert.deepEqual(full,[]);
});
test('idle burst, explicit handoff without lock, and new explicit handoff after re-acquisition',async t=>{
  const {write,run,full,alerts}=fixture(t);
  write('offline');
  await assert.rejects(run(n=>{
    if(n===7||n===10)write('Released to 629');
    if(n===9)write('START resumed');
    return n<12;
  },[1,2,3,4,5]),/done/);
  assert.deepEqual(alerts.map(x=>x[0]),[1,7,10]);
  assert.deepEqual(full,[]);
});
