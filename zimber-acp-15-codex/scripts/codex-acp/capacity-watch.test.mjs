import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {capacity,requireDev,planningReport} from './capacity-watch.mjs';
import {guardedSignal} from './watch-receipt.mjs';

const start = Date.parse('2020-12-31T23:47:00Z'), step = 20 * 60_000;
const first = 'CAPS-20210101-0000';
test('order 13: delivery, room, ready work, debt and stale observations are separate gates',()=>{
  const queue = {open:4,ready:0,debt:0,next:'M-038'};
  const report = (changes={},extra={})=>planningReport({at:start,deliveryWaiting:false,
    app:{...queue,...changes},sidea:{...queue,open:1},sideb:{...queue,open:2},...extra},start);
  assert.match(report(),/app: CLOSED.*4\/5.*BUILD CLOSED.*M-038/);
  assert.match(report(),/sidea: OPEN.*1\/2/);
  assert.match(report(),/sideb: CLOSED.*2\/2/);
  assert.match(report({ready:1,debt:1}),/app: CLOSED.*BUILD CLOSED.*checked/);
  assert.match(report({},{sideb:{...queue,open:1,ready:1}}),/sideb: CLOSED.*BUILD OPEN/);
  for(const open of [5,6,9,10]) assert.match(report({open,ready:1}),/app: CLOSED.*BUILD CLOSED/);
  assert.match(report({open:4,ready:1},{passedWaiting:true}),/app: CLOSED.*BUILD CLOSED.*delivery/);
  assert.match(report({debt:1}),/app: CLOSED.*debt=1/);
  assert.match(report({next:null}),/app: CLOSED.*no eligible/);
  assert.match(report({ready:1},{deliveryWaiting:true}),/app: CLOSED.*BUILD CLOSED.*delivery/);
  for(const at of [start-1800000,start+1,null,{toString:null}]) assert.match(report({},{at}),/CLOSED.*refresh/);
  for(const open of [-1,0.5,undefined]) assert.match(report({open}),/app: CLOSED.*refresh/);
  assert.match(report({next:'M-038\nstart'}),/app: CLOSED.*refresh/);
});
test('one landing below five permits only manual coordinator dispatch, never an automatic app start',()=>{
  const gate=(open,ready=0,extra={})=>planningReport({at:start,deliveryWaiting:false,
    app:{open,ready,debt:0,next:'M-038'},...extra},start).split('\n')[0];
  for(const open of [9,8,7,6,5]) assert.doesNotMatch(gate(open),/OPEN|dispatch history/);
  for(const ready of [0,1,2]) {
    // Neither spare capacity nor a fresh observation proves a landing is unused.
    for (const line of [gate(4,ready),gate(3,ready,{at:start-1000})]) {
      assert.match(line,/app: CLOSED.*BUILD CLOSED.*coordinator only.*unused dev merge.*left <5/);
      assert.match(line,/dispatch history.*SHA.*one named 3–4 plan phase/);
      assert.doesNotMatch(line,/OPEN|owner approval/);
    }
    for (const flag of ['passedWaiting','deliveryWaiting'])
      assert.doesNotMatch(gate(4,ready,{[flag]:true}),/OPEN|dispatch history/);
  }
});
const thread = '00000000-0000-0000-0000-000000000000';
function fixture() {
  const root = mkdtempSync(join(tmpdir(),'acp-capacity-'));
  const dir = join(root,'.deploy-temp','receipt-notices');
  mkdirSync(dir,{recursive:true});
  mkdirSync(join(root,'.planning'));
  writeFileSync(join(root,'.planning/HANDOVER-TO-CODEX.md'),
    "Effective: 2020-01-01T00:00:00Z\nOwner's word: From now on you are the developer and coordinator.");
  const sent = [], waits = [];
  let time = start;
  const env = {
    root,thread,now:()=>time,
    sleep:async ms=>{waits.push(ms); time+=ms;},
    signal:(job,dest,path,kind)=>guardedSignal(job,dest,path,kind,(to,msg)=>{
      assert.equal(to,thread);
      assert.match(msg,/^ACP capacity check\./);
      sent.push(job.key);
    }),
  };
  const run = (...args)=>capacity(args,env);
  return {env,run,dir,sent,waits};
}

test('both the script and the current directory must belong to dev',()=>{
  const dev='<REPO>', lane='<LANE_WORKTREE>';
  requireDev(dev,dev.toLowerCase());
  for(const [root,cwd] of [[dev,lane],[lane,dev],[lane,lane]])
    assert.throws(()=>requireDev(root,cwd),/local dev/);
});

test('UTC windows, explicit pickup and bounded active session; no private artifacts',async()=>{
  const {env,run,dir,sent,waits}=fixture();
  const send=env.signal;
  env.signal=async (...args)=>{
    send(...args);
    const key=await run('--pending');
    assert.equal(key,sent.at(-1));
    await run('--ack',key);
  };
  assert.match(await run('--watch'),/Three-hour limit/);
  assert.deepEqual(waits,Array(9).fill(step));
  assert.deepEqual(sent,[first,'CAPS-20210101-0020','CAPS-20210101-0040','CAPS-20210101-0100',
    'CAPS-20210101-0120','CAPS-20210101-0140','CAPS-20210101-0200','CAPS-20210101-0220']);
  assert.match(await run('--pending'),/No outstanding/);
  for(const name of readdirSync(dir)) {
    assert.match(name,/^CAPS-\d{8}-\d{4}\.(claim|ack)$/);
    assert.match(readFileSync(join(dir,name),'utf8'),/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  }
});

test('missing pickup stops the watch; wrong, absent or duplicate ACK cannot release it',async()=>{
  const {run,dir,sent,waits}=fixture();
  writeFileSync(join(dir,'510-TEST.claim'),'not a capacity pickup');
  await assert.rejects(run('--ack',first),/No matching/);
  await assert.rejects(run('--watch'),/Unconfirmed/);
  await assert.rejects(run('--watch'),/Unconfirmed/);
  assert.deepEqual(waits,[step,step]);
  assert.deepEqual(sent,[first]);
  assert.equal(await run('--pending'),first);
  await assert.rejects(run('--ack','CAPS-20210101-0020'),/No matching/);
  await run('--ack',first);
  await assert.rejects(run('--ack',first),/No matching/);
});

test('a concurrent or stale lock is never stolen; a used UTC slot is not sent twice',async()=>{
  const {env,run,dir,sent}=fixture();
  const sleep=env.sleep;
  env.sleep=async ms=>{
    await assert.rejects(run('--watch'),/EEXIST/);
    await sleep(ms);
  };
  writeFileSync(join(dir,first+'.claim'),'prior');
  await run('--ack',first);
  await assert.rejects(run('--watch'),/EEXIST/);
  mkdirSync(join(dir,'capacity-watch.lock'));
  await assert.rejects(run('--watch'),/EEXIST/);
  assert.ok(readdirSync(dir).includes('capacity-watch.lock'));
  assert.deepEqual(sent,[]);
});

test('only an explicitly reconciled stale notification can be retired; no fabricated ACK or replay',async()=>{
  const {run,dir,sent}=fixture();
  const old='CAPS-20201231-2200';
  writeFileSync(join(dir,old+'.claim'),'2020-12-31T22:04:00.000Z');
  writeFileSync(join(dir,'509-FACE.claim'),'worker');
  await assert.rejects(run('--retire',first),/matching/);
  assert.match(await run('--retire',old),/undelivered/);
  assert.match(await run('--pending'),/No outstanding/);
  await assert.rejects(run('--ack',old),/matching/);
  await assert.rejects(run('--retire',old),/matching/);
  assert.equal(readFileSync(join(dir,'509-FACE.claim'),'utf8'),'worker');
  assert.ok(!readdirSync(dir).includes(old+'.ack'));
  await assert.rejects(run('--watch'),/Unconfirmed/);
  assert.deepEqual(sent,[first]);
  writeFileSync(join(dir,old+'.ack'),'unexpected');
  await assert.rejects(run('--pending'),/Unmatched/);
});
test('retirement refuses fresh or invalid claims, and a live watcher lock',async()=>{
  for (const stamp of [new Date(start).toISOString(),'invalid','2019-12-31T23:47:00.000Z']) {
    const {dir,run}=fixture();
    const key='CAPS-20201231-2340';
    writeFileSync(join(dir,key+'.claim'),stamp);
    await assert.rejects(run('--retire',key),/stale/);
    assert.equal(await run('--pending'),key);
    mkdirSync(join(dir,'capacity-watch.lock'));
    await assert.rejects(run('--retire',key),/EEXIST/);
  }
});

test('no catch-up after sleep, clock reversal or handback',async()=>{
  for(const event of ['late','reversal','handback']) {
    const {env,run,sent,waits}=fixture();
    const sleep=env.sleep;
    env.sleep=async ms=>{
      if(event==='handback') writeFileSync(join(env.root,'.planning/HANDBACK-TO-CLAUDE.md'),'done');
      await sleep(event==='late'?ms*5:event==='reversal'?-ms:ms);
    };
    await assert.rejects(run('--watch'),event==='handback'?/Handback/:/Stale/);
    assert.equal(waits.length,1);
    assert.deepEqual(sent,[]);
  }
});

test('minor timer jitter never sends before the deadline',async()=>{
  const {env,run,sent,waits}=fixture();
  const sleep=env.sleep;
  env.sleep=ms=>sleep(waits.length===0?ms-1:ms);
  await assert.rejects(run('--watch'),/Unconfirmed/);
  assert.deepEqual(waits,[step-1,6,step-5]);
  assert.deepEqual(sent,[first]);
});

test('uncertain transport keeps the claim; no retry or automatic resume',async()=>{
  const {env,run,waits}=fixture();
  let attempts=0;
  env.signal=(job,dest,path,kind)=>guardedSignal(job,dest,path,kind,()=>{
    attempts++;
    throw Error('uncertain');
  });
  await assert.rejects(run('--watch'),/uncertain/);
  assert.equal(await run('--pending'),first);
  await assert.rejects(run('--watch'),/Unconfirmed/);
  assert.equal(attempts,1);
  assert.deepEqual(waits,[step]);
});

test('fail closed on invalid command, missing coordinator, handback and ambiguous claims',async()=>{
  const {env,run,dir,sent,waits}=fixture();
  for(const args of [[],['--watch','--thread',thread],['--message','x'],['--ack','../x'],['--ack','CAPS-20210101-0010']])
    await assert.rejects(run(...args),/Usage/);
  await assert.rejects(capacity(['--watch'],{...env,thread:undefined}),/No current coordinator/);
  for(const key of [first,'CAPS-20210101-0020']) writeFileSync(join(dir,key+'.claim'),'prior');
  await assert.rejects(run('--watch'),/Conflicting/);
  await assert.rejects(run('--ack',first),/Conflicting/);
  writeFileSync(join(env.root,'.planning/HANDBACK-TO-CLAUDE.md'),'done');
  await assert.rejects(run('--watch'),/Handback/);
  assert.deepEqual(waits,[]);
  assert.deepEqual(sent,[]);
});

const overnight='--overnight-until';
const until=ms=>new Date(start+ms).toISOString();
const prior='CAPS-20201231-2340';

test('overnight: eight hours with explicit pickups, 20-minute cadence, exclusive end',async()=>{
  const {env,run,sent,waits,dir}=fixture();
  const send=env.signal, times=[];
  env.signal=async (...args)=>{
    times.push(env.now()-start);
    send(...args);
    assert.equal(await run('--pending'),sent.at(-1));
    await run('--ack',sent.at(-1));
  };
  await run(overnight,'2021-01-01T10:47:00+03:00');
  assert.deepEqual(times,Array.from({length:23},(_,i)=>(i+1)*step));
  assert.equal(sent[0],first);
  assert.equal(sent.at(-1),'CAPS-20210101-0720');
  assert.equal(new Set(sent).size,23);
  assert.deepEqual(waits,Array(24).fill(step));
  assert.match(await run('--pending'),/No outstanding/);
  assert.ok(!readdirSync(dir).includes('capacity-watch.lock'));
});

test('overnight: only a future zoned deadline within twelve hours; never auto-ACK',async()=>{
  const {run,dir,waits,sent}=fixture();
  for(const args of [[],['2021-01-01T02:00:00'],['not-a-date'],[until(-1)],[until(0)],
    [until(36*step+1)],[until(step),'--watch']])
    await assert.rejects(run(overnight,...args));
  assert.deepEqual(waits,[]);
  writeFileSync(join(dir,prior+'.claim'),'prior');
  await run(overnight,until(36*step));
  assert.deepEqual(waits,Array(36).fill(step));
  assert.deepEqual(sent,[]);
  assert.equal(await run('--pending'),prior);
  assert.deepEqual(readdirSync(dir),[prior+'.claim']);
});

test('overnight: a late tick within normal jitter cannot send past a partial deadline',async()=>{
  const {env,run,sent}=fixture();
  const sleep=env.sleep;
  env.sleep=ms=>sleep(ms+30_000);
  await run(overnight,until(step+15_000));
  assert.deepEqual(sent,[]);
});

test('overnight: hold inherited and later pending signals until exact pickup; no catch-up',async()=>{
  const {env,run,dir,waits,sent}=fixture();
  writeFileSync(join(dir,prior+'.claim'),'prior');
  const sleep=env.sleep;
  env.sleep=async ms=>{
    await sleep(ms);
    if(waits.length===2) {
      assert.equal(await run('--pending'),prior);
      await assert.rejects(run('--ack',first),/No matching/);
    }
    if(waits.length===3) {
      assert.deepEqual(sent,[]);
      await run('--ack',prior);
    }
    if(waits.length===5) {
      assert.deepEqual(sent,['CAPS-20210101-0040']);
      await run('--ack',sent[0]);
    }
  };
  await run(overnight,until(6*step));
  assert.deepEqual(waits,Array(6).fill(step));
  assert.deepEqual(sent,['CAPS-20210101-0040','CAPS-20210101-0120']);
  assert.equal(await run('--pending'),sent[1]);
});

test('overnight: a missing or substituted claim is not an ACK',async()=>{
  for(const inherited of [true,false]) for(const replace of [false,true]) {
    const {env,run,dir,sent,waits}=fixture();
    const sleep=env.sleep;
    if(inherited) writeFileSync(join(dir,prior+'.claim'),'prior');
    env.sleep=async ms=>{
      await sleep(ms);
      if(waits.length===(inherited?1:2)) {
        renameSync(join(dir,(inherited?prior:first)+'.claim'),join(dir,'moved-aside'));
        if(replace) writeFileSync(join(dir,'CAPS-20201231-2320.claim'),'other');
      }
    };
    await assert.rejects(run(overnight,until(4*step)));
    assert.deepEqual(waits,inherited?[step]:[step,step]);
    assert.deepEqual(sent,inherited?[]:[first]);
  }
});

test('overnight: transport uncertainty retains the only claim and stops immediately',async()=>{
  const {env,run,waits}=fixture();
  let attempts=0;
  env.signal=(job,dest,path,kind)=>guardedSignal(job,dest,path,kind,()=>{
    attempts++;
    throw Error('uncertain');
  });
  await assert.rejects(run(overnight,until(4*step)),/uncertain/);
  assert.equal(attempts,1);
  assert.deepEqual(waits,[step]);
  assert.equal(await run('--pending'),first);
});

test('overnight: same exclusive lock, no waiting or stealing',async()=>{
  const {run,dir,sent,waits}=fixture();
  mkdirSync(join(dir,'capacity-watch.lock'));
  await assert.rejects(run(overnight,until(4*step)),{code:'EEXIST'});
  assert.deepEqual(readdirSync(dir),['capacity-watch.lock']);
  assert.deepEqual(waits,[]);
  assert.deepEqual(sent,[]);
});

test('overnight: stale clocks or handback stop even with an outstanding pickup',async()=>{
  for(const event of ['late','reversal','handback']) {
    const {env,run,dir,sent,waits}=fixture();
    writeFileSync(join(dir,prior+'.claim'),'prior');
    const sleep=env.sleep;
    env.sleep=async ms=>{
      if(event==='handback') writeFileSync(join(env.root,'.planning/HANDBACK-TO-CLAUDE.md'),'done');
      await sleep(event==='late'?ms+61_000:event==='reversal'?-ms:ms);
    };
    await assert.rejects(run(overnight,until(4*step)),event==='handback'?/Handback/:/Stale/);
    assert.equal(waits.length,1);
    assert.deepEqual(sent,[]);
  }
});
