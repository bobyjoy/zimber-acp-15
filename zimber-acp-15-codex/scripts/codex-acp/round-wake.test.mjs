import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {coordinatorIdle, idleSince, coordinator, edges, watchRounds, publish, restoreTransfer, routeSlot, selectQueue} from './round-wake.mjs';
import {slots, workers, completions, groups} from './round-events.mjs';
import {wakeMessage} from './round-wake.mjs';
import {retireOrphan,stalledWatcher,supervise} from './round-supervisor.mjs';
import {createHash} from 'node:crypto';
import {lstatSync} from 'node:fs';

const thread = '00000000-0000-0000-0000-000000000001';
const start = Date.parse('2026-12-13T10:51:18.186Z'), minute = 60000;

function fixture(t) {
  t.mock.timers.enable({apis:['Date'],now:start});
  const root = mkdtempSync(join(tmpdir(),'acp-round-'));
  const dir = join(root,'.deploy-temp','receipt-notices');
  const lanes = join(root,'.planning/workstreams/dev/lanes');
  for (const path of [dir,lanes]) mkdirSync(path,{recursive:true});
  const file = name => join(dir,name);
  const state = () => JSON.parse(readFileSync(file('round-wake.json'),'utf8'));
  const lane = changes => writeFileSync(join(lanes,'627.json'),JSON.stringify({
    lane:'627',sha:'abcd1234',mergeReady:false,question:'',decision:'',...changes
  }));
  writeFileSync(join(root,'.planning/HANDOVER-TO-CODEX.md'),
    "Effective: 2020-01-01T00:00:00Z\nOwner's word: From now on you are the developer and coordinator.");
  const sent = [], ticks = () => (Date.now()-start)/minute;
  const ack = () => writeFileSync(file(state().pending+'.ack'),new Date().toISOString(),{flag:'wx'});
  const options = {root,thread,idle:()=>true,log:()=>{},check:()=>{},retire:()=>assert.fail('never retire in tests'),
    send:(cwd,id,window)=>{
      assert.equal(cwd,root);
      assert.equal(id,thread);
      assert.ok(existsSync(file(window+'.claim')));
      assert.equal(state().pending,window);
      sent.push(ticks());
    }};
  const run = (step,args=['--arm']) => watchRounds(args,{...options,
    sleep:async ms=>{
      assert.ok(ms<=2000 && ms>0);
      t.mock.timers.tick(minute);
      await step?.(ticks());
    }});
  return {run,sent,lane,ack,file,root,state,lanes,options};
}

test('inbox cadence is quiet for empty or unchanged packets, observes idle and bundles a worker event',async t=>{
  const {options,run,ack,sent,state,lane}=fixture(t);
  const calls=[];
  options.inbox=()=>{
    const age=(Date.now()-start)/minute;
    calls.push(age);
    if (!age) return '';
    if (age===27) return 'COLLABORATION INBOX: 0 pending Claude packet(s).';
    return 'COLLABORATION INBOX: 1 pending Claude packet(s).\n- [NEW] Claude out/private.md\n  Expected review binding: Packet-SHA256: Claude out/private.md '+ 'a'.repeat(64);
  };
  options.idle=()=>Date.now()>=start+11*minute;
  await assert.rejects(run(age=>{
    if (age===10) {assert.equal(state().urgent,true);lane({decision:'check'});}
    if (age===12) ack();
    if (age===29) throw Error('done');
  }),/done/);
  assert.deepEqual(calls,[0,9,18,27]);
  assert.deepEqual(sent,[11]);
  assert.ok(!JSON.stringify(state()).includes('private.md'));
});

test('inbox cadence retries failures quietly, respects five-minute spacing and distinct revisions',async t=>{
  const {options,run,ack,sent,lane}=fixture(t);
  const calls=[];
  options.inbox=()=>{
    const age=(Date.now()-start)/minute;
    calls.push(age);
    if (!age) throw Error('read failed');
    return 'COLLABORATION INBOX: 1 pending Claude packet(s).\n- [NEW] Claude out/private.md\n  Expected review binding: Packet-SHA256: Claude out/private.md '+(age===1?'a':'b').repeat(64);
  };
  await assert.rejects(run(age=>{
    if (age===2 || age===9 || age===14) ack();
    if (age===8) lane({decision:'check'});
    if (age===20) throw Error('done');
  }),/done/);
  assert.deepEqual(calls,[0,1,10,19]);
  assert.deepEqual(sent,[1,8,13]);
});

test('active round covers a burst once and holds only newer events until re-arm',async t=>{
  const {root,options,lane,state,file,ack,sent}=fixture(t);
  lane({decision:'start'});
  const publish=at=>writeFileSync(join(root,'.deploy-temp/round-state.json'),
    JSON.stringify({at,roots:[thread],summary:{now:at}}));
  let first;
  await assert.rejects(watchRounds(['--arm'],{...options,sleep:async()=>{
    t.mock.timers.tick(1000);
    const seconds=(Date.now()-start)/1000;
    if(seconds===1) first=state().pending;
    if(seconds===5) lane({decision:'second'});
    if(seconds===7) {assert.equal(state().pending,first);ack();}
    if(seconds===10) lane({decision:'third'});
    if(seconds===13) publish(Date.now()-1000);
    if(seconds===14) assert.equal(state().urgent,false);
    if(seconds===16) lane({decision:'after snapshot'});
    if(seconds===19) {
      assert.deepEqual(sent,[0]);
      writeFileSync(file('renew-'+state().id+'.json'),JSON.stringify({owner:state().owner,at:Date.now()}));
    }
    if(seconds===22) t.mock.timers.tick(37000);
    if(seconds===314) throw Error('done');
  }}),/done/);
  assert.deepEqual(sent,[0,312/60]);
  assert.equal(state().lastAck,first);
  assert.equal(state().due,start+30*minute);
});

test('a brief Windows writer conflict retries the same local rename only',t=>{
  const {file}=fixture(t);
  let first;
  publish(file('state'),{pid:1},(tmp,path)=>{
    if (!first) {first=tmp; throw Object.assign(Error('busy'),{code:'EPERM'});}
    assert.equal(tmp,first);
    renameSync(tmp,path);
  });
  assert.equal(JSON.parse(readFileSync(file('state'),'utf8')).pid,1);
});

test('preserve the outgoing watcher final cursor, keys, schedule, and listener',()=>{
  const slots={'slot-1':'a'}, subscribed={slots,positions:{worker:45}};
  const latest={pending:'current',awaiting:[{pending:'earlier'}],due:start+30*minute,
    ready:['ready'],activity:{slots:{'slot-1':null},positions:{worker:91},releases:3}};
  const restored=restoreTransfer(latest,subscribed);
  assert.deepEqual(restored,latest);
  assert.equal(restored.activity.slots,slots);
  assert.equal(restored.activity,subscribed);
});

test('first worker finish triggers on the next sample without an active round',async t=>{
  const {root,options,sent,state}=fixture(t);
  let samples=0;
  options.observe=()=>({sample:()=>++samples===2,close(){}});
  await assert.rejects(watchRounds(['--arm'],{...options,sleep:async()=>{
    t.mock.timers.tick(1000);
    if(samples===3)throw Error('done');
  }}),/done/);
  assert.deepEqual(sent,[1/60]);
  assert.ok(state().pending);
  assert.equal(state().due,start+30*minute);
});

test('root only, no lane text enters a key, state timestamps do not retrigger',t=>{
  assert.equal(coordinator({CODEX_THREAD_ID:thread,CODEX_SESSION_ID:thread}),thread);
  for (const env of [{},{CODEX_THREAD_ID:thread},{CODEX_THREAD_ID:thread,CODEX_SESSION_ID:thread.slice(0,-1)+'2'}])
    assert.throws(()=>coordinator(env),/root coordinator/);
  const {lane,lanes} = fixture(t);
  lane({decision:'private'});
  const first = edges(lanes);
  assert.match(first[0],/^[a-f0-9]{64}$/);
  lane({decision:'private',time:'later'});
  assert.deepEqual(edges(lanes),first);
  lane({lane:'626'});
  assert.throws(()=>edges(lanes),/Invalid lane/);
});

test('a malformed lane cannot stop heartbeats, publish a release or hide another lane',async t=>{
  const {run,lane,lanes,ack,state,sent,options}=fixture(t);
  const posts=[];
  options.handoff=(_root,_thread,event)=>{ posts.push(event.direct); return 'received'; };
  lane({state:'release to main'});
  const file=join(lanes,'627.json');
  appendFileSync(file,'\\n');
  const good=join(lanes,'629.json');
  const next=decision=>writeFileSync(good,JSON.stringify({lane:'629',mergeReady:false,question:'',decision}));
  next('');
  await run(tick=>{
    if (state().pending) ack();
    if (tick===2) {
      assert.deepEqual(state().invalidLanes,['627']);
      assert.ok(state().heartbeat>start);
      assert.deepEqual(posts,[]);
      next('needs decision');
    }
    if (tick===9) {
      assert.deepEqual(sent,[2]); // Only the valid worker's handback.
      lane({state:'release to main'});
    }
    if (tick===10) {
      assert.deepEqual(state().invalidLanes,[]);
      assert.deepEqual(posts,['627 to main']);
      appendFileSync(file,'\\n');
    }
    if (tick===12) lane({state:'release to main'});
  });
  assert.deepEqual(posts,['627 to main']);
});

test('five minute bundle for distinct edges and simultaneous due coalesce, preserving cadence',async t=>{
  const {run,lane,ack,state,sent} = fixture(t);
  assert.match(await run(age=>{
    if (age===1) lane({mergeReady:true});
    if (age===3) lane({decision:'decide'});
    if (age===5) lane({question:'question'});
    if (age===7) lane({question:'question',time:'irrelevant'});
    if (age===30) lane({mergeReady:true,question:'changed'});
    if (state().pending) ack();
    if (age===29) assert.equal(state().onTime,0);
    if (age===62) {
      assert.equal(state().onTime,2);
      assert.deepEqual(state().onTimeAt,[start+31*minute,start+61*minute]);
    }
  }),/Three-hour/);
  assert.deepEqual(sent,[1,6,30,60,90,120,150]);
});

test('a new edge waits behind an old pending key without replaying it or giving credit',async t=>{
  const {run,ack,state,sent,lane} = fixture(t);
  await run(age=>{
    if (age===31 || age===62) ack();
    if (age===63) assert.equal(state().onTime,0);
    if (age===94) lane({decision:'new'});
  });
  assert.deepEqual(sent,[30,60,90]);
  assert.equal(state().awaiting.length,0);
  assert.ok(state().pending);
  assert.deepEqual(state().onTimeAt,[]);
  const pending=state().pending;
  await assert.rejects(run(()=>{throw Error('restart');}),/restart/);
  assert.equal(state().pending,pending);
});

test('exact explicit ACK and repeated root arm wait for a live reply, without moving the next due',async t=>{
  const {run,options,state,lane,sent} = fixture(t);
  lane({question:'need owner'});
  let release, result;
  async function request(args) {
    result = watchRounds(args,{...options,sleep:()=>new Promise(resolve=>{release=resolve;})});
    await new Promise(resolve=>setImmediate(resolve));
  }
  await run(async age=>{
    if (age===1) {
      await assert.rejects(watchRounds(['--ack','ROUND-1000000000000-aaaaaaaaaaaa'],options),/matching/);
      await assert.rejects(watchRounds(['--arm'],{...options,thread:thread.slice(0,-1)+'2'}),/Ambiguous/);
      await request(['--ack',state().pending]);
    }
    if (age===2) {
      release();
      assert.match(await result,/Pickup acknowledged/);
      await request(['--arm']);
    }
    if (age===3) {
      release();
      assert.match(await result,/WAKE armed until/);
      assert.equal(state().armedUntil,start+182*minute);
      assert.equal(state().due,start+30*minute);
    }
  });
  assert.deepEqual(sent,[0,30]);
});

test('legacy lock guarded, never stop on unconfirmed key or invalid creation time',async t=>{
  const {run,file} = fixture(t);
  mkdirSync(file('capacity-watch.lock'));
  const args = ['--arm','--replace-17680'], key = 'CAPS-20261213-1000';
  writeFileSync(file(key+'.claim'),new Date(start-40*minute).toISOString());
  await assert.rejects(run(null,args),/Unconfirmed/);
  writeFileSync(file(key+'.ack'),new Date(start).toISOString());
  await assert.rejects(run(null,args),/unverified/);
  await assert.rejects(run(),/EEXIST/);
  assert.ok(existsSync(file('capacity-watch.lock')));
});

test('completion while pickup pending survives the next ACK and a restart without duplication',async t=>{
  const {run,options,sent,lane,ack,state} = fixture(t);
  lane({decision:'existing'});
  let changed = false;
  options.observe = () => ({sample:()=>{ const edge=changed; changed=false; return edge; },close(){}});
  await assert.rejects(run(age=>{
    if (age===1) { changed=true; ack(); }
    if (age===6) ack();
    if (age===7) throw Error('restart');
  }),/restart/);
  assert.deepEqual(sent,[0,5]);
  assert.equal(state().pending,null);
  await assert.rejects(run(age=>{ if(age===8) throw Error('done'); }),/done/);
  assert.deepEqual(sent,[0,5]);
});

test('an uncertain send stays claimed, even when rearmed',async t=>{
  const {run,lane,file,state,options} = fixture(t);
  lane({mergeReady:true});
  options.send = ()=>{throw Error('uncertain');};
  await assert.rejects(run(),/uncertain/);
  assert.ok(existsSync(file(state().pending+'.claim')));
  assert.equal(state().queuedAt,null);
  await assert.rejects(run(),/Reconcile/);
});

test('handback, replaced lock and clock gaps prevent further sends',async t=>{
  const {run,file,root,sent} = fixture(t);
  const lock = file('capacity-watch.lock');
  await assert.rejects(run(()=>t.mock.timers.tick(minute)),/Stale round/);
  await assert.rejects(run(()=>writeFileSync(join(root,'.planning/HANDBACK-TO-CLAUDE.md'),'stop')),/Handback/);
  assert.equal(existsSync(lock),false);
  renameSync(join(root,'.planning/HANDBACK-TO-CLAUDE.md'),join(root,'.planning/fixture-only'));
  await assert.rejects(run(()=>{
    renameSync(lock,lock+'.saved');
    mkdirSync(lock);
  }),/lock changed/);
  assert.ok(existsSync(lock));
  assert.deepEqual(sent,[]);
});

test('slot released between samples, replaced in place, or held across restart',t=>{
  const {root}=fixture(t), state={};
  let event;
  const listener=slots(root,state,(_dir,fn)=>{ event=fn; return {on(){},close(){}}; });
  const one=join(root,'slot-1');
  assert.equal(listener.sample(),false);
  event('rename','slot-1');
  assert.equal(listener.sample(),false);
  mkdirSync(one);
  renameSync(one,join(root,'freed'));
  event('rename','slot-1');
  event('rename','slot-1');
  assert.equal(listener.sample(),true);
  event('rename','queue');
  assert.equal(listener.sample(),false);
  mkdirSync(one);
  assert.equal(listener.sample(),false);
  renameSync(one,join(root,'freed2'));
  mkdirSync(one);
  assert.equal(listener.sample(),true);
  listener.close();
  const again=slots(root,structuredClone(state),()=>({on(){},close(){}}));
  assert.equal(again.sample(),false);
  renameSync(one,join(root,'freed3'));
  assert.equal(again.sample(),true);
  again.close();
});

test('independent leads, registered group root and its short-lived children, no self-wake or initial storm',t=>{
  const {root}=fixture(t), activity={};
  const group=thread.slice(0,-1)+'7';
  const temp=join(root,'.deploy-temp/G1-1455');
  mkdirSync(temp);
  writeFileSync(join(temp,'resume.json'),JSON.stringify({session:group,group:'G1'}));
  const base=join(root,'sessions'), dir=join(base,'2026/12/13');
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE threads(id,agent_path,rollout_path,created_at_ms);CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id)');
  const file=id=>join(dir,'rollout-'+id+'.jsonl');
  const event=(type,at=start)=>JSON.stringify({timestamp:new Date(at).toISOString(),ordinal:1,type:'event_msg',payload:{type}})+'\n';
  const add=(id,parent)=>{
    db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(id,parent??null,file(id),start-1000);
    if(parent) db.prepare('INSERT INTO thread_spawn_edges VALUES(?,?)').run(parent,id);
    writeFileSync(file(id),event('task_complete',start-1));
  };
  add(thread); add('local',thread); add(group); add('child',group); add('unrelated');
  const sample=(state=activity)=>completions(workers(db,thread,groups(root)),base,state,start);
  assert.equal(sample(),0);
  for (const id of [thread,'unrelated','local',group,'child']) appendFileSync(file(id),event('task_complete'));
  assert.equal(sample(),3);
  const resumed=structuredClone(activity);
  assert.equal(sample(resumed),0);
  add('short',group);
  appendFileSync(file('short'),event('task_started')+event('turn_aborted').trimEnd());
  assert.equal(sample(resumed),0);
  appendFileSync(file('short'),'\n');
  assert.equal(sample(resumed),1);
  assert.equal(sample(resumed),0);
  db.close();
});

test('weekly stop observes the precise threshold once, without counting coordinator turns',t=>{
  const {root}=fixture(t), activity={};
  const base=join(root,'sessions'), dir=join(base,'2026/12/13');
  mkdirSync(dir,{recursive:true});
  const file=join(dir,'rollout-weekly.jsonl'), reset=Math.floor(start/1000)+604800;
  const rows=new Map([['own',{rollout_path:file,coordinator:true}]]);
  writeFileSync(file,'');
  const sample=()=>completions(rows,base,activity,start);
  const add=used_percent=>appendFileSync(file,JSON.stringify({
    timestamp:new Date(start).toISOString(),ordinal:1,type:'event_msg',
    payload:{type:'token_count',info:{padding:'x'.repeat(250)},rate_limits:{
      limit_id:'codex',secondary:{used_percent,window_minutes:10080,resets_at:reset}}}
  })+'\n');
  assert.equal(sample(),0);
  add(94.99);
  assert.equal(sample(),0);
  assert.equal(activity.weeklyStopUntil,undefined);
  add(95);
  assert.equal(sample(),0);
  assert.equal(activity.weeklyStopUntil,reset*1000);
  add(100);
  appendFileSync(file,JSON.stringify({timestamp:new Date(start).toISOString(),type:'event_msg',
    payload:{type:'task_complete'}})+'\n');
  assert.equal(sample(),0);
  assert.equal(activity.weeklyStopUntil,reset*1000);
});

test('finish requires the weekly stop and retires the watcher without renewal',async t=>{
  const {run,options,file,state,sent}=fixture(t);
  let release, result;
  options.observe=(_root,_thread,activity)=>({
    sample(){if(Date.now()>start) activity.weeklyStopUntil=start+60*minute;return false;},
    close(){}
  });
  const stopped=await run(async age=>{
    if(age===1) await assert.rejects(watchRounds(['--finish'],options),/Weekly stop unavailable/);
    if(age===2) {
      result=watchRounds(['--finish'],{...options,sleep:()=>new Promise(resolve=>{release=resolve;})});
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(age>2) assert.fail('finish was not consumed');
  });
  release();
  assert.match(stopped,/Watcher stopped/);
  assert.match(await result,/Watcher stopped/);
  assert.ok(state().armedUntil<=Date.now());
  assert.equal(existsSync(file('capacity-watch.lock')),false);
  assert.deepEqual(sent,[]);
});

test('default self-service gate never requests a turn for a slot release or handoff',async t=>{
  const {run,options,sent,state,lane}=fixture(t);
  options.observe=(_r,_t,s)=>({sample(){s.releases=(s.releases??0)+1;return true;},close(){}});
  await assert.rejects(run(age=>{
    if(age===1)lane({state:'release to main'});
    if(age===4)throw Error('done');
  }),/done/);
  assert.deepEqual(sent,[]);
  assert.deepEqual(state().slotQueue,[]);
  assert.deepEqual(state().slotBacklog,[]);
  assert.equal(state().lastSlot,undefined);
});

test('explicit legacy adapter receives a release once, never a full round',async t=>{
  const {run,options,sent,state}=fixture(t);
  let samples=0;
  const releases=[];
  options.observe=(_r,_t,s)=>({sample:()=>{
    if (++samples!==2) return false;
    s.releases=1;
    return true;
  },close(){}});
  options.handoff=(root,dest,event)=>{releases.push(event.id); return 'received';};
  await assert.rejects(run(age=>{if(age===4)throw Error('done');}),/done/);
  assert.deepEqual(sent,[]);
  assert.equal(releases.length,1);
  assert.equal(state().lastSlot.outcome,'received');
});

test('near-due edges join the fallback and the owner can publish any time',async t=>{
  const {run,lane,ack,state,root,sent}=fixture(t);
  await run(age=>{
    if(age===1)lane({decision:'waiting'});
    if(age===2 || age===3) {
      const at=Date.now();
      writeFileSync(join(root,'.deploy-temp/round-state.json'),JSON.stringify({at,roots:[thread],summary:{now:at}}));
    }
    if(age===4)lane({decision:'new'});
    if(age===29)lane({mergeReady:true});
    if(age===31)lane({question:'question'});
    if(state().pending)ack();
  });
  assert.deepEqual(sent,[1,8,30,35,60,90,120,150]);
});

test('a stale unclaimed 625 suggestion cannot outrank the new queue head',t=>{
  const {root,lanes}=fixture(t);
  const inbox=join(root,'.deploy-temp/lane-inbox/627');
  mkdirSync(inbox,{recursive:true});
  writeFileSync(join(lanes,'627.json'),JSON.stringify({lane:'627',state:'waiting for slot',time:new Date().toISOString()}));
  const event={id:'SLOT-'+start+'-2',at:start,lane:'625'};
  const alerts=[];
  assert.equal(routeSlot(root,thread,event,{head:()=> '627',available:()=>true,alert:()=>alerts.push(1)}),'waiting');
  assert.equal(event.lane,'627');
  assert.equal(alerts.length,0);
});

test('named open phases win in owner order, landed tips and explicit owner/release-only waits move aside',()=>{
  const rows=['625','631','628','632','617','633','629','627'].map(id=>({id,head:'abcdef1234',
    plans:{left:1,started:['01'],deferred:id==='629'?['03 release']:[]}}));
  const statuses=Object.fromEntries(rows.map(({id})=>[id,{sha:'abcdef1',state:'',blocker:''}]));
  // This scenario predates 629's landing. Do not depend on today's live order.
  const inventory={rows,landed:['628'],queue:['629','627','633','617','632']};
  assert.equal(selectQueue(inventory,statuses).lane,'629');
  statuses['629'].blocker='Release only';
  assert.equal(selectQueue(inventory,statuses).lane,'627');
  statuses['627'].blocker='Owner answer only: approve the review';
  assert.deepEqual(selectQueue(inventory,statuses),{lane:'633',skipped:['629 release','627 owner']});
  inventory.landed.push('633');
  assert.equal(selectQueue(inventory,statuses).lane,'617');
  inventory.landed.push('617');
  assert.equal(selectQueue(inventory,statuses).lane,'632');
  statuses['627'].blocker='Owner only and full gates pending';
  assert.equal(selectQueue(inventory,statuses).lane,'627');
  assert.throws(()=>selectQueue({...inventory,missing:['629']},statuses),/Incomplete/);
});

test('other started plans remain eligible despite open cap, by bug priority, plans left, then waiting age',()=>{
  const rows=['624','625','626','631'].map((id,i)=>({id,head:'abcdef1234',
    plans:{left:i===1?4:2,started:['01'],done:1}}));
  const statuses=Object.fromEntries(rows.map(({id},i)=>[id,{sha:'abcdef1',time:new Date(start-i*minute).toISOString()}]));
  const select=()=>selectQueue({open:9,rows,queue:[]},statuses).lane;
  assert.equal(select(),'631');
  statuses['625'].next='Fix planner bug';
  assert.equal(select(),'625');
  rows[1].plans={left:1,started:[],done:0};
  assert.equal(select(),'631');
  rows[3].plans.left=5;
  assert.equal(select(),'626');
});

test('active G1 and lane receive one advisory, exact receipt prevents a coordinator alert',t=>{
  const {root,lanes}=fixture(t);
  const group=join(root,'.deploy-temp/G1-1455'), inbox=join(root,'.deploy-temp/lane-inbox/629');
  for (const dir of [group,inbox]) mkdirSync(dir,{recursive:true});
  writeFileSync(join(group,'status.md'),'G1 START A /root 629');
  writeFileSync(join(group,'handoff.md'),'Existing approval');
  writeFileSync(join(lanes,'629.json'),JSON.stringify({lane:'629',state:'START'}));
  const event={id:'SLOT-'+start+'-1',at:start};
  const run=()=>routeSlot(root,thread,event,{head:()=> '629',available:()=>true,alert:()=>assert.fail()});
  assert.equal(run(),'waiting');
  assert.equal(run(),'waiting');
  for(const dir of [group,inbox]){
    const text=readFileSync(join(dir,'handoff.md'),'utf8');
    assert.equal(text.match(/Slot-only/g).length,1);
    assert.match(text,/disk space before and inside.*measured peaks.*exclusive.*memory guard/);
    assert.match(text,/No authority/);
  }
  appendFileSync(join(group,'status.md'),'\nRECEIVED '+event.id);
  assert.equal(run(),'received');
});

test('idle next lead or direct release to main yields only one lightweight alert, never a grant',t=>{
  const {root,lanes}=fixture(t);
  const inbox=join(root,'.deploy-temp/lane-inbox/625');
  mkdirSync(inbox,{recursive:true});
  const alerts=[];
  const route=event=>routeSlot(root,thread,event,{head:()=> '625',available:()=>true,
    alert:(cwd,who,text)=>alerts.push(text)});
  for (const [i,state] of ['idle','RELEASE to main'].entries()) {
    writeFileSync(join(lanes,'625.json'),JSON.stringify({state,time:new Date().toISOString()}));
    const event={id:'SLOT-'+start+'-'+i,at:start};
    assert.equal(route(event),'slot alert queued');
    assert.equal(route(event),'alert already claimed');
  }
  assert.equal(alerts.length,2);
  assert.equal(readFileSync(join(inbox,'handoff.md'),'utf8').match(/Slot-only/g).length,1);
  for(const text of alerts){
    assert.match(text,/SLOT ONLY/);
    assert.doesNotMatch(text,/round-report|--arm|--ack/);
  }
});

test('combined slot, questions and worker backlog waits 90s after actual end and later owner turn',async t=>{
  const {options,lane,state}=fixture(t);
  let completed=0, step=0;
  const deliveries=[];
  options.idle=(now,after)=>completed>=after && now-completed>=90000;
  options.observe=(_root,_thread,activity)=>({sample(){
    if(step===1 || step===4) {activity.releases=(activity.releases??0)+1;return true;}
    return false;
  },close(){}});
  options.handoff=(_root,_thread,event)=>{event.lane='627';return 'slot buffered';};
  options.send=(_root,_thread,key,batch)=>deliveries.push({step,key,batch});
  await assert.rejects(watchRounds(['--arm'],{...options,sleep:async()=>{
    step++;
    t.mock.timers.tick(1000);
    if(step===2) lane({question:'question'});
    if(step===6) completed=Date.now();
    if(step===94) completed=0; // new owner activity before the first deadline
    if(step===133) completed=Date.now(); // later than the initial dispatch
    if(step===225)throw Error('done');
  }}),/done/);
  assert.deepEqual(deliveries.map(d=>d.step),[223]);
  assert.equal(deliveries[0].batch.slots.length,2);
  assert.equal(deliveries[0].batch.full,true);
  assert.equal(state().pending,deliveries[0].key);
});

test('only the exact coordinator terminal marker starts the clock, subsequent owner activity cancels idle',async t=>{
  const {root}=fixture(t);
  const dir=join(root,'.codex/sessions/2026/12/13');
  mkdirSync(dir,{recursive:true});
  const path=join(dir,'rollout-root.jsonl');
  const db=new DatabaseSync(join(root,'.codex/state_5.sqlite'));
  db.exec('CREATE TABLE threads(id TEXT,archived INTEGER,agent_path TEXT,rollout_path TEXT)');
  db.prepare('INSERT INTO threads VALUES(?,0,NULL,?)').run(thread,path);
  db.close();
  const record=(type,n)=>appendFileSync(path,JSON.stringify({timestamp:new Date(start+n).toISOString(),
    type:'event_msg',payload:{type}})+'\n');
  record('task_started',0);
  const idle=await coordinatorIdle(thread,root);
  assert.equal(idle(start+900000,start),false);
  record('task_complete',900001);
  assert.equal(idle(start+990000,start),false);
  assert.equal(idle(start+990001,start),true);
  assert.equal(idle(start+990001,start+900002),false);
  record('user_message',990002);
  assert.equal(idle(start+2000000,start),false);
  record('task_complete',2000001);
  assert.equal(idle(start+2090001,start),true);
  appendFileSync(path,'{"timestamp"');
  assert.equal(idle(start+3000000,start),false);
  assert.equal(idleSince(Buffer.from('{}\n')),0);
});

test('slot-only owner activity between admission and dispatch wins, with no report',async t=>{
  const {options,state}=fixture(t);
  let step=0;
  const seen=[];
  options.observe=(_r,_t,s)=>({sample(){if(!step){s.releases=1;return true;}return false;},close(){}});
  options.handoff=(_r,_t,event)=>{event.lane='627';return 'slot buffered';};
  options.send=(_r,_t,_key,batch)=>seen.push([step,batch.full,batch.slots.length]);
  let turnEnd=start;
  options.idle=now=>now-turnEnd>=90000;
  options.check=()=>{if(step===90)turnEnd=start+95000;};
  await assert.rejects(watchRounds(['--arm'],{...options,sleep:async()=>{
    step++;
    t.mock.timers.tick(1000);
    if(step===187)throw Error('done');
  }}),/done/);
  assert.deepEqual(seen,[[185,false,1]]);
  assert.equal(state().lastFull,0);
});

test('every idle safety check still reports and fills idle capacity without spurious early wakes',async t=>{
  const {options,run,lane,lanes,file,state,ack}=fixture(t);
  const notices=[];
  options.send=(_r,_t,key,batch)=>notices.push([Date.now()-start,batch.safetyOnly,wakeMessage(key,batch)]);
  lane({state:'working'});
  await assert.rejects(run(age=>{
    if(age===1) writeFileSync(join(lanes,'628.json'),'{truncated');
    if(age===2) writeFileSync(file('renew-'+state().id+'.json'),'{truncated');
    if(age===3) lane({state:'working',time:'later',tests:'record only'});
    if(state().pending) ack();
    if(age===61) throw Error('done');
  }),/done/);
  assert.deepEqual(notices.map(([when,quiet])=>[when/minute,quiet]),[[30,true],[60,true]]);
  for (const [,,message] of notices) {
    assert.match(message,/one functions.exec.*node scripts\/check-collaboration-inbox\.js codex --round ROUND-\d{13}-[a-f0-9]{12}/);
    assert.match(message,/yield_time_ms=30000.*session.*write_stdin.*QUIET.*report.*workers.*10 minutes/);
    assert.doesNotMatch(message,/--arm|--ack|--report|skip the report|end immediately/);
  }
  assert.match(notices[0][2],/Even on QUIET, check every machine/);
  assert.doesNotMatch(notices[0][2],/skip the report and dispatch/);
  assert.equal(state().armedUntil,start+180*minute);
});

test('supervisor recovers a stalled watcher after confirmed delivery, preserving lease, key and ACK',async t=>{
  const {root,file,state,options,ack,sent}=fixture(t);
  const lease=start+60*minute, pending='ROUND-'+start+'-112233445566';
  const calls=[];
  await supervise(root,thread,async recovery=>{
    calls.push(recovery);
    if(recovery) {
      assert.equal(state().pending,pending);
      assert.equal(state().armedUntil,lease);
      assert.ok(!existsSync(file('capacity-watch.lock')));
      await assert.rejects(watchRounds(['--arm'],{...options,recovery:true,supervisorPid:process.pid,
        sleep:async()=>{throw Error('recovered');}}),/recovered/);
      assert.equal(state().pending,null);
      assert.equal(state().lastAck,pending);
      assert.equal(state().armedUntil,lease);
      assert.equal(state().due,start+30*minute);
      assert.ok(existsSync(file(pending+'.ack')));
      assert.deepEqual(sent,[]);
      return {code:0};
    }
    const p=file('capacity-watch.lock');
    mkdirSync(p);
    publish(file('round-wake.json'),{owner:createHash('sha256').update(thread).digest('hex'),
      id:lstatSync(p,{bigint:true}).ino.toString(),supervisorPid:process.pid,
      pid:99999999,armedUntil:lease,pending,queuedAt:start,firedAt:start,heartbeat:start,
      renewedAt:start,due:start+30*minute,awaiting:[],activity:{},ready:[]});
    writeFileSync(file(pending+'.claim'),new Date(start).toISOString());
    t.mock.timers.tick(90000);
    assert.equal(stalledWatcher(state(),thread,99999999),false);
    t.mock.timers.tick(1);
    assert.equal(stalledWatcher(state(),thread,99999999),true);
    assert.equal(stalledWatcher(state(),thread,23),false);
    assert.equal(stalledWatcher(state(),'other',99999999),false);
    ack(); // receipt arrived before the stalled watcher had persisted pickup
    assert.throws(()=>retireOrphan(root,thread,99999999,()=>true),/Unconfirmed/);
    assert.throws(()=>retireOrphan(root,thread,23,()=>false),/Unconfirmed/);
    return {code:1,pid:99999999,elapsed:100};
  },async ms=>t.mock.timers.tick(ms));
  assert.deepEqual(calls,[false,true]);
});

test('a supervisor never takes a lock with an uncertain send or another owner',t=>{
  const {root,file}=fixture(t),p=file('capacity-watch.lock');
  mkdirSync(p);
  const row={owner:createHash('sha256').update(thread).digest('hex'),
    id:lstatSync(p,{bigint:true}).ino.toString(),pid:99999999,pending:'claimed',
    supervisorPid:process.pid,heartbeat:start,firedAt:start-1000};
  t.mock.timers.tick(90001);
  assert.equal(stalledWatcher({...row,pending:null},thread,row.pid),true);
  for (const queuedAt of [null,undefined,0,true,start-1001,start+1]) {
    assert.equal(stalledWatcher({...row,queuedAt},thread,row.pid),false);
  }
  publish(file('round-wake.json'),row);
  assert.throws(()=>retireOrphan(root,thread,row.pid,()=>false),/Unconfirmed/);
  publish(file('round-wake.json'),{...row,owner:'foreign',pending:null});
  assert.throws(()=>retireOrphan(root,thread,row.pid,()=>false),/Unconfirmed/);
  assert.ok(existsSync(p));
});

test('the 30-minute pickup distinguishes a quiet interval from a late handback',async t=>{
  const {options,run,lane,state}=fixture(t);
  let acknowledged=false;
  await assert.rejects(run(async age=>{
    if(age!==31) return;
    const queued=state();
    assert.equal(queued.batch.safetyOnly,true);
    const result=await watchRounds(['--ack',queued.pending],{...options,sleep:async()=>{
      const next=state();
      next.pending=null;
      next.lastAck=queued.pending;
      publish(join(options.root,'.deploy-temp/receipt-notices/round-wake.json'),next);
    }});
    assert.doesNotMatch(result,/QUIET/);
    assert.match(result,/Safety check.*--report.*main PC and second PC.*dispatch.*handback/);
    acknowledged=true;
    throw Error('done');
  }),/done/);
  assert.ok(acknowledged);
});

test('one automatic safety pickup wins an exact key once, publishes once and confirms renewal',async t=>{
  const {run,options,file,state}=fixture(t);
  let release, result, key, reports=0;
  const pickup=key=>watchRounds(['--round',key],{
    ...options,foreground:true,sleep:()=>new Promise(resolve=>{release=resolve;}),
    report:()=>{
      assert.equal(state().lastAck,key);
      assert.equal(state().pending,null);
      reports++;
      return 'one published report\n';
    }
  });
  await assert.rejects(run(async age=>{
    if (age===31) {
      key=state().pending;
      assert.ok(state().batch.safetyOnly);
      const stale='ROUND-'+start+'-aaaaaaaaaaaa';
      assert.match(await pickup(stale),/STALE/);
      assert.ok(!existsSync(file(stale+'.ack')));
      await assert.rejects(pickup(key+' '),/Usage/);
      await assert.rejects(watchRounds(['--round',key],options),/Usage/);
      const prior=state();
      publish(file('round-wake.json'),{...prior,queuedAt:null});
      await assert.rejects(pickup(key),/matching queued/);
      publish(file('round-wake.json'),prior);
      assert.ok(!existsSync(file(key+'.ack')));
      result=pickup(key);
      assert.match(await pickup(key),/STALE/);
      assert.ok(existsSync(file(key+'.ack')));
      assert.equal(reports,0);
    }
    if (age===32) {
      release();
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(reports,1);
      assert.ok(existsSync(file('renew-'+state().id+'.json')));
    }
    if (age===33) {
      release();
      assert.match(await result,/one published report\nWAKE armed.*\nCheck main PC and second PC, dispatch/);
      assert.equal(state().armedUntil,start+212*minute);
      assert.equal(state().due,start+60*minute);
      assert.match(await pickup(key),/STALE/);
      assert.equal(reports,1);
      throw Error('done');
    }
  }),/done/);
});

test('report failure still confirms renewal, returns a hold and cannot publish twice',async t=>{
  const {run,options,lane,state}=fixture(t);
  lane({decision:'waiting'});
  let release, result, key, reports=0;
  const pickup=()=>watchRounds(['--round',key],{...options,foreground:true,
    sleep:()=>new Promise(resolve=>{release=resolve;}),
    report:()=>{ reports++; throw Error('private reporter error'); }});
  await assert.rejects(run(async age=>{
    if(age===1) {
      key=state().pending;
      result=assert.rejects(pickup(),/HOLD.*publication unconfirmed.*\nWAKE armed/);
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(age===2) {
      release();
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(age===3) {
      release();
      await result;
      assert.equal(state().armedUntil,start+182*minute);
      assert.match(await pickup(),/STALE/);
      assert.equal(reports,1);
      throw Error('done');
    }
  }),/done/);
});

test('slot-only automatic pickup preserves the direct release and never publishes a full report',async t=>{
  const {run,options,lane,state,file}=fixture(t);
  options.handoff=(_root,_thread,event)=>{event.lane='main';return 'slot buffered';};
  lane({state:'working'});
  let release,result;
  await assert.rejects(run(async age=>{
    if (age===1) lane({state:'released to 628'});
    if (age===2) {
      const {pending,batch}=state();
      assert.equal(batch.full,false);
      assert.equal(batch.slots[0].direct,'627 to 628');
      result=watchRounds(['--round',pending],{...options,foreground:true,
        sleep:()=>new Promise(resolve=>{release=resolve;}),
        report:()=>assert.fail('no report on a slot pickup')});
      await new Promise(resolve=>setImmediate(resolve));
    }
    if (age===3) {
      release();
      await new Promise(resolve=>setImmediate(resolve));
      assert.ok(existsSync(file('renew-'+state().id+'.json')));
    }
    if (age===4) {
      release();
      assert.match(await result,/WAKE armed.*\nVerify explicit handoffs .*627 to 628.*gates.*Slot only.*authorized waiting lead/);
      throw Error('done');
    }
  }),/done/);
});

for (const stop of ['weekly limit','watcher change']) {
  test('automatic pickup retains the successful report and avoids renewal after '+stop,async t=>{
    const {run,options,file,state,lane}=fixture(t);
    lane({question:'pickup'});
    let result,release;
    await assert.rejects(run(async age=>{
      if (age===1) {
        result=watchRounds(['--round',state().pending],{...options,foreground:true,
          sleep:()=>new Promise(resolve=>{release=resolve;}),
          report:()=>{
            const row=state();
            if (stop==='weekly limit') row.activity.weeklyStopUntil=Date.now()+minute;
            else row.id='changed';
            publish(file('round-wake.json'),row);
            return 'published';
          }});
        await new Promise(resolve=>setImmediate(resolve));
      }
      if (age===2) {
        const {id}=state();
        release();
        if (stop==='weekly limit') assert.match(await result,/^published\nWeekly limit.*--finish\.$/);
        else await assert.rejects(result,/published[\s\S]*HOLD.*renewal unconfirmed/);
        assert.ok(!existsSync(file('renew-'+id+'.json')));
        throw Error('done');
      }
    }),/done/);
  });
}

test('inbox-first entry never enters pickup with pending packets, incomplete input or ambiguous arguments',t=>{
  const {root,file}=fixture(t);
  // The inbox scanner sits in scripts/ in the project and in exchange/scripts/ in this package.
  const scanner=['../check-collaboration-inbox.js','../../../exchange/scripts/check-collaboration-inbox.js']
    .map(p=>fileURLToPath(new URL(p,import.meta.url))).find(p=>existsSync(p));
  const key='ROUND-'+start+'-aaaaaaaaaaaa';
  const scan=(...args)=>spawnSync(process.execPath,['--no-warnings',scanner,'codex','--round',key,...args],{
    cwd:root,encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe'],
    env:{...process.env,COLLABORATION_SCANNER_NO_AUDIT:'1',AI_CONTENT_COLLAB_ROOT:root,
      CODEX_THREAD_ID:'',CODEX_SESSION_ID:''}
  });
  assert.match(scan().stderr,/Missing collaboration inbox/);
  assert.match(scan(key).stderr,/Usage/);
  mkdirSync(join(root,'Claude out'));
  assert.match(scan().stderr,/incomplete inbox/);
  writeFileSync(join(root,'Claude out/test.md'),'pending');
  const incoming=scan();
  assert.equal(incoming.status,0);
  assert.match(incoming.stdout,/1 pending Claude packet[\s\S]*Expected review binding: Packet-SHA256: Claude out\/test.md [a-f0-9]{64}/);
  assert.match(incoming.stdout,/paused before pickup.*resume the same delivered key/);
  assert.equal(incoming.stderr,'');
  assert.ok(!existsSync(file(key+'.ack')));
});

test('a foreground renewal cannot become a three-hour watcher if the lock disappears',async t=>{
  const {options,file}=fixture(t);
  await assert.rejects(watchRounds(['--arm'],{...options,foreground:true,
    sleep:async()=>assert.fail('entered the long watch loop')}),/supervisor/i);
  assert.ok(!existsSync(file('capacity-watch.lock')));
});

test('restart keeps the prior lease, schedule, and idle cursor, never extends a stopped lease',async t=>{
  const {options,state}=fixture(t);
  await assert.rejects(watchRounds(['--arm'],{...options,sleep:async()=>{throw Error('interrupted');}}),/interrupted/);
  const old=state();
  t.mock.timers.tick(minute);
  await assert.rejects(watchRounds(['--arm'],{...options,recovery:true,supervisorPid:1212,sleep:async()=>{
    const now=state();
    for(const key of ['due','armedUntil','renewedAt','owner']) assert.equal(now[key],old[key]);
    assert.equal(now.restarts,1);
    assert.equal(now.supervisorPid,1212);
    throw Error('verified');
  }}),/verified/);
  t.mock.timers.tick(180*minute);
  await assert.rejects(watchRounds(['--arm'],{...options,recovery:true}),/lease expired/);
});
