import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {heavyEvents} from './round-events.mjs';
import {wakeStatus} from './round-report.mjs';
import {frameworkUrl} from './layout.mjs';
const {register}=(await import(frameworkUrl('heavy-detached.cjs'))).default;

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'acp-jobs-'));
  const dir=join(root,'.deploy-temp/heavy-completions');
  mkdirSync(dir,{recursive:true});
  t.after(()=>{if (dirname(root)===resolve(tmpdir())) rmSync(root,{recursive:true,force:true});});
  const open=(state={})=>heavyEvents(root,state,DatabaseSync);
  const save=(job,name=job.id+'.json')=>writeFileSync(join(dir,name),JSON.stringify(job));
  return {dir,open,save};
}
function exit(lane='617',code=0,ended=Date.now(),id=randomUUID()) {
  return {id,lane,label:lane+'-generate-4b2a70e2c0-'+id.slice(0,8),endedAt:new Date(ended).toISOString(),
    code,outcome:code===0?'passed':code===125?'guard-stop':'failed'};
}

test('preexisting exit, restart, downtime burst and newer success replace only their own lane',t=>{
  const {open,save}=fixture(t), state={}, now=Date.now();
  const first=exit('617',0,now-3000,'66666666-7777-4888-9999-aaaaaaaaaaaa');
  save(first);
  const observer=open(state);
  assert.equal(observer.sample(),1);
  assert.equal(observer.sample(),0);
  observer.close();
  save(exit('628',125,now-2000));
  save(exit('617',3221225794,now-1000));
  const copy=structuredClone(state), restart=open(copy);
  assert.equal(restart.sample(),2);
  assert.equal(restart.sample(),0);
  const report=()=>wakeStatus({activity:copy},[],now,0).line;
  assert.match(report(),/green\/failed\/interrupted 0\/2\/0.*code=3221225794/);
  const ok=exit('617',0,now);
  save(ok);
  assert.equal(restart.sample(),1);
  assert.ok(report().includes('1/1/0 | 617 '+ok.id+' passed code=0'));
  assert.equal(open(structuredClone(copy)).sample(),0);
});

test('an exclusive live lease suppresses interruption even at final rename, release without result survives restart',t=>{
  const {dir,open,save}=fixture(t), state={}, watcher=open(state);
  const ok=exit(), lost=exit('629');
  const done=register(ok,dir), gone=register(lost,dir);
  assert.equal(watcher.sample(),0);
  save(ok);
  assert.equal(watcher.sample(),1);
  done();
  gone();
  const restart=open(state);
  assert.equal(restart.sample(),1);
  assert.equal(state.heavy.latest.find(j=>j.id===lost.id).outcome,'interrupted');
  assert.equal(open(structuredClone(state)).sample(),0);
});

test('broken, oversized, partial, future, mismatched and linked records are ignored without losing a valid peer',t=>{
  const {dir,open,save}=fixture(t), watcher=open(), job=exit();
  writeFileSync(join(dir,job.id+'.json'),'{');
  save(exit(),randomUUID()+'.json');
  save({...exit(),code:1});
  save({...exit(),label:'run something'});
  save({...exit(),private:'x'.repeat(2048)});
  save(exit('629',0,Date.now()+60000));
  const linked=exit();
  save(linked);
  linkSync(join(dir,linked.id+'.json'),join(dir,'extra'));
  save(exit('628',37));
  assert.equal(watcher.sample(),1);
  save(job);
  assert.equal(watcher.sample(),1);
  assert.equal(watcher.sample(),0);
});

test('bounded receipt rollover does not re-announce a cutoff record or equal timestamps',t=>{
  const {open,save}=fixture(t), state={}, watcher=open(state), now=Date.now();
  for (let i=0;i<270;i++) save(exit('617',0,now));
  const pass=reader=>Array.from({length:5},()=>reader.sample()).reduce((a,b)=>a+b);
  assert.equal(pass(watcher),270);
  assert.equal(Object.keys(state.heavy.seen).length,256);
  assert.equal(pass(watcher),0);
  assert.equal(pass(open(structuredClone(state))),0);
});

test('old direct ticket loss wakes once despite a newer green and restart, late exit reconciles',t=>{
  const {save,open}=fixture(t), id=randomUUID(), now=Date.now(), at=now-3600000;
  const row={id,lane:'626',label:'626-render-local-0123456789-r1',supervisorPid:2147483647,
    ticket:at+'000000-2147483647',supervisorStartedAt:new Date(at).toISOString()};
  const state={heavy:{through:String(now-1000).padStart(16,'0'),latest:[],seen:{}}};
  save(row,id+'.gate.running.json');
  save(exit('626',0,now-500));
  const first=open(state);
  assert.equal(first.sample(),2);
  assert.equal(first.sample(),0);
  assert.deepEqual(state.heavy.issues,[id+'-lost']);
  const copy=structuredClone(state), restart=open(copy);
  assert.equal(restart.sample(),0);
  save({...row,outcome:'failed',code:1,endedAt:new Date().toISOString()},id+'.gate.json');
  assert.equal(restart.sample(),1);
  assert.deepEqual(copy.heavy.issues,[]);
  assert.equal(restart.sample(),0);
});

test('contract supervisors and distinct direct suite exits wake without duplicating a supervised gate',t=>{
  const {open,save}=fixture(t), id='99999999-aaaa-4bbb-8ccc-dddddddddddd';
  const label='626-render-local-0123456789-99999999', now=Date.now();
  const job={...exit('626',0,now,id),label};
  const gate={...job,id:randomUUID(),supervisorPid:111,supervisorStartedAt:job.endedAt,ticket:now+'000000-111'};
  save(job);
  save({...gate,parent:id},gate.id+'.gate.json');
  const suite={...gate,id:randomUUID(),label:'631-suite-4444444444-mxp1vfle',lane:'631'};
  save(suite,suite.id+'.gate.json');
  const state={}, watcher=open(state);
  assert.equal(watcher.sample(),2);
  assert.equal(watcher.sample(),0);
  assert.deepEqual(Object.keys(state.heavy.seen).sort(),[id,suite.id].sort());
});
