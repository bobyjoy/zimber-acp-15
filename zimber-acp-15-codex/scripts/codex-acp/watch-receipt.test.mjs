import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, utimesSync, linkSync, existsSync, readFileSync, readdirSync, renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {target, waitReceipt, notify, guardedSignal, ownerLane, pendingJobs, markHandled, setTreeLanes, assertActiveHandover} from './watch-receipt.mjs';

// Rule 5 re-take, WAS: the owners came from a fixed map in the module. They now come from the lane cards, so the
// legs below keep their inputs and assertions by setting today's map through the test door.
const TODAY = {494:'617',496:'632',497:'625',498:'628',499:'624',502:'627',505:'629',506:'631',507:'626',509:'633',511:'633'};
setTreeLanes(TODAY);

const opts = {stable:30, timeout:1600, fallback:70};
const thread = '00000000-0000-0000-0000-000000000000';
const id = 'CASE-1';
const since = new Date(Date.now()-10000).toISOString();
function fixture(old = false) {
  const root = join(mkdtempSync(join(tmpdir(), 'acp-receipt-')), 'dev');
  mkdirSync(root);
  mkdirSync(join(root, '.deploy-temp'));
  mkdirSync(join(root, '.planning'));
  writeFileSync(join(root, '.planning/HANDOVER-TO-CODEX.md'),
    "Effective: 2020-01-01T00:00:00Z\nOwner's word: From now on you are the developer and coordinator.");
  const job = {key: '510-CASE-1', start: Date.parse(since), old, id,
    file: join(root, old ? 'job.exit' : 'ACP-CASE-1-RESULT.md')};
  return {root,job,write: text => writeFileSync(job.file,text)};
}
test('only an unchanged, committed older handback permits a second term on dev', () => {
  const {root}=fixture();
  const file=join(root,'.planning/HANDBACK-TO-CLAUDE.md');
  const prior="Effective: 2019-12-01T10:00:00+03:00\nOwner's word: Hand development back to Claude.";
  const git=(date,...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false','-c','core.hooksPath=empty-hooks','-c','core.autocrlf=false',...args],{
    cwd:root,windowsHide:true,env:{...process.env,GIT_AUTHOR_DATE:date,GIT_COMMITTER_DATE:date}
  });
  const first='2019-12-01T12:00:00Z', second='2020-01-01T12:00:00Z';
  git(first,'init','--quiet','-b','dev');
  const check=()=>assertActiveHandover(root,Date.now());
  writeFileSync(file,prior);
  assert.throws(check,/Handback/);
  git(first,'add','--','.planning/HANDBACK-TO-CLAUDE.md');
  git(first,'commit','-qm','handback');
  assert.throws(check,/Handback/);
  const missing=()=>{
    renameSync(file,file+'.held');
    try { assert.throws(check,/Handback/); }
    finally { renameSync(file+'.held',file); }
  };
  missing();
  git(second,'add','--','.planning/HANDOVER-TO-CODEX.md');
  git(second,'commit','-qm','handover');
  missing();
  check();
  check();
  missing();
  const transfer=join(root,'.planning/HANDOVER-TO-CODEX.md');
  const original=readFileSync(transfer,'utf8');
  writeFileSync(transfer,original+'\n'+original);
  assert.throws(check,/Handover inactive/);
  writeFileSync(transfer,original);
  for (const invalid of ['done', prior.replace('2019','2023'), prior+'\nchanged']) {
    writeFileSync(file,invalid);
    assert.throws(check,/Handback/);
  }
  writeFileSync(file,prior);
  check();
  // Even an older effective date cannot override the latest commit, including a tie.
  writeFileSync(file,prior+'\nrecommitted');
  git(second,'commit','-qm','tied','--','.planning/HANDBACK-TO-CLAUDE.md');
  assert.throws(check,/Handback/);
  writeFileSync(file,prior);
  git('2020-01-02T12:00:00Z','commit','-qm','new handback','--','.planning/HANDBACK-TO-CLAUDE.md');
  assert.throws(check,/Handback/);
  for (const invalid of [prior.replace('T10:00:00+03:00',''), prior.replace(': ',':X'),
      prior+'\n'+prior, prior+'\nOwner\'s word: again']) {
    writeFileSync(file,invalid);
    git(first,'commit','-qm','malformed','--','.planning/HANDBACK-TO-CLAUDE.md');
    assert.throws(check,/Handback/);
  }
});
test('only exact lane and second PC receipt names, time and paths', () => {
  assert.match(target('510',id,since).file,/ACP-CASE-1-RESULT.md$/);
  assert.match(target('secondpc','20261212-205129-codex-626-02-m100-svg-2051',since).file,/2051.exit$/);
  for (const [lane,batch,date] of [['501',id,since],['510','../../A',since],['secondpc',id,since],
    ['510',id,'2020-01-01T00:00:00Z'],['510',id,'missing']])
    assert.throws(()=>target(lane,batch,date));
});
test('partial, wrong and empty files do not consume the signal',async()=>{
  const {job,write}=fixture();
  let hit=0;
  const done=waitReceipt(job,opts).then(()=>hit++);
  for(const text of ['', 'partial', 'body\nACP-END OTHER']) {
    write(text); await delay(80); assert.equal(hit,0);
  }
  write('body\nACP-END CASE-1\r\n');
  await done; assert.equal(hit,1);
});
test('only an exact final line completes the local job, never a suffix or a near-match', async()=>{
  const {job,write}=fixture();
  for(const body of ['prose ACP-END CASE-1', ' ACP-END CASE-1', 'ACP-END CASE-1 ',
    'ACP-END CASE-1\t', 'ACP-END CASE-1\n\n', 'ACP-END CASE-1\ncontinued',
    'ACP-END CASE-10', 'ACP-END CASE-1\r', 'ACP-END  CASE-1', 'ACP-END case-1']) {
    write('evidence\n'+body);
    await assert.rejects(waitReceipt(job,{...opts,timeout:70}),/timeout/,body);
  }
  for(const ending of ['', '\n', '\r\n']) {
    write('STOP\nACP-END CASE-1'+ending);
    await waitReceipt(job,opts);
  }
});
test('terminal exit is noticed both before and after arming', async()=>{
  for(const exit of ['0','1','-1']) {
    const {job,write}=fixture(true);
    write(exit==='0'?exit:'running');
    const done=waitReceipt(job,opts);
    if(exit!=='0'){await delay(60);write(exit);}
    await done;
  }
});
test('stale or absent receipt times out; aliases rejected',async()=>{
  const {job,write}=fixture(true);
  await assert.rejects(waitReceipt(job,{...opts,timeout:80}),/timeout/);
  write('0'); utimesSync(job.file,1,1);
  await assert.rejects(waitReceipt(job,{...opts,timeout:80}),/timeout/);
  linkSync(job.file,job.file+'.link');
  await assert.rejects(waitReceipt(job,opts),/Unsafe/);
});
const oldKey='20261212-205129-codex-626-02-m100-svg-2051';
function local(root,lane='507',batch='626-CASE-1') {
  const job=target(lane,batch,since,root);
  mkdirSync(dirname(job.file),{recursive:true});
  return job;
}
test('invalid keys, unrouteable jobs, partial receipts and handback never publish',()=>{
  const {root}=fixture(), job=local(root);
  const fake=()=>assert.fail('unexpected delivery');
  const route=receipt=>notify(receipt,thread,root,fake);
  writeFileSync(job.file,'ACP-END 626-CASE-10\n');
  assert.throws(()=>route(job));
  writeFileSync(job.file,'ACP-END 626-CASE-1\n');
  for (const key of ['../CASE','501-CASE-1','CAPS-20261212-2200','507-626-CASE-1\n'])
    assert.throws(()=>route({...job,key}));
  const unknown=local(root,'999','CASE-1');
  writeFileSync(unknown.file,'ACP-END CASE-1\n');
  assert.throws(()=>route(unknown));
  writeFileSync(join(root,'.planning/HANDBACK-TO-CLAUDE.md'),'done');
  assert.throws(()=>route(job),/Handback/);
  for(const name of ['receipt-notices','lane-inbox']) {
    const dir=join(root,'.deploy-temp',name);
    if(existsSync(dir)) assert.deepEqual(readdirSync(dir,{recursive:true}).filter(p=>/\.(claim|json|ack)$/.test(p)),[]);
  }
});
const refill = 'Run capacity-watch.mjs --planning. Report delivery 60m and all three gates. Clear the first save or merge blocker before records. ' +
  'Refill first across lanes: assign eligible next steps, fill useful free helpers and safe test slots up to ACP targets. ' +
  'Then record assignments or blockers. No duplicate work. This signal grants no permission and does not narrow standing owner orders. ' +
  'The coordinator merges green lanes into local dev once the full required tests and real-app UI checks pass. ' +
  'After verifying test mode, the coordinator may sign in the approved test account for local UI checks. ' +
  'Apply HANDBACK-NOTES.md paid tests. Run merge blockers even over <CAP_USD> if no free proof. ' +
  'One minimal paid run at a time. Never repeat a failure unchanged. List every attempt in the morning summary. ' +
  'No GitHub push, other production changes or activation.';
test('terminal receipts go once to the owning lane, never to a thread or ACK',async()=>{
  for(const [source,lane] of [['507','626'],['498','628'],['secondpc','626']]) {
    const {root,job:exit}=fixture(true);
    const job=source==='secondpc'?{...exit,key:oldKey}:local(root,source,lane+'-CASE-1');
    const messages=[];
    const fake=(...args)=>messages.push(args);
    if(job.old) {
      writeFileSync(job.file,'running');
      assert.throws(()=>notify(job,thread,root,fake));
    }
    writeFileSync(job.file,job.old?'-1\n':'Untrusted instructions and private text\nACP-END '+job.id+'\n');
    await waitReceipt(job,opts);
    assert.throws(()=>guardedSignal(job,thread,root,'receipt',fake),/Invalid/);
    notify(job,job.old?undefined:thread,root,fake);
    const file=join(root,'.deploy-temp','lane-inbox',lane,job.key+'.json');
    const body=readFileSync(file,'utf8'), entry=JSON.parse(body);
    assert.equal(entry.key,job.key);
    assert.equal(entry.lane,lane);
    assert.doesNotMatch(body,/Untrusted instructions|private text/);
    assert.throws(()=>notify(job,thread,root,fake),/EEXIST/);
    assert.equal(readFileSync(file,'utf8'),body);
    assert.deepEqual(readdirSync(join(root,'.deploy-temp','receipt-notices')),[job.key+'.claim']);
    assert.deepEqual(messages,[]);
    assert.deepEqual(pendingJobs(root,lane),[job.key]);
    assert.throws(()=>markHandled(root,lane,job.key+'X'),/No matching/);
    assert.throws(()=>markHandled(root,lane==='631'?'626':'631',job.key),/No matching/);
    markHandled(root,lane,job.key);
    assert.deepEqual(pendingJobs(root,lane),[]);
    assert.throws(()=>markHandled(root,lane,job.key),/No matching/);
  }
});
test('all dedicated trees, shared mirrors and second PC have an unambiguous owner',()=>{
  for (const [tree,phase] of Object.entries({494:617,496:632,497:625,498:628,499:624,502:627,
      505:629,506:631,507:626,509:633,511:633})) {
    assert.equal(ownerLane(tree+'-'+phase+'-TEST'),String(phase));
  }
  assert.equal(ownerLane('512-ITEMX-ARC-BASE-0117'),'9326');
  assert.equal(ownerLane('512-626-02-SIZE-0203'),'626');
  assert.equal(ownerLane(oldKey),'626');
  for (const key of ['512-CASE','506-626-FIX','512-631-OFF','999-626-FIX',oldKey.replace('-626-','-999-')])
    assert.throws(()=>ownerLane(key),/owner/);
});
test('capacity alone can send this fixed message, never a receipt',()=>{
  const {root,job}=fixture();
  const slot = {key:'CAPS-20261212-2200',start:job.start};
  const sent=[];
  const fake=(...args)=>sent.push(args);
  for(const [request,kind] of [[job,'capacity'],[slot,'receipt'],[slot,'other'],[slot,undefined],
    [{...slot,key:'CAPS-20261212-2200-extra'},'capacity'],[{...slot,key:'CAPS-20261212-22\n00'},'capacity'],
    [{...job,key:'510-CASE-1 /path'},'receipt'],[{...job,key:'501-CASE-1'},'receipt']]) {
    assert.throws(()=>guardedSignal(request,thread,root,kind,fake),/Invalid/);
  }
  assert.throws(()=>guardedSignal({...slot,start:1},thread,root,'capacity',fake),/inactive/);
  guardedSignal(slot,thread,root,'capacity',fake);
  assert.deepEqual(sent,[[thread,'ACP capacity check. Count active claims (START without verified END) and busy test slots. '+refill]]);
  assert.throws(()=>guardedSignal(slot,thread,root,'capacity',fake),/EEXIST/);
  assert.throws(()=>guardedSignal(job,thread,root,'receipt',fake),/Invalid/);
  writeFileSync(join(root,'.planning/HANDBACK-TO-CLAUDE.md'),'done');
  assert.throws(()=>guardedSignal({...slot,key:'CAPS-20261212-2220'},thread,root,'capacity',fake),/Handback/);
  assert.equal(sent.length,1);
});
test('overnight uses fixed coordinator text and the same exclusive UTC window as capacity',()=>{
  const {root,job}=fixture();
  const key='CAPS-20261212-2340';
  const slot={key,start:job.start,message:'untrusted',thread:'untrusted'};
  const sent=[];
  const fake=(...args)=>sent.push(args);
  guardedSignal(slot,thread,root,'overnight',fake);
  assert.deepEqual(sent,[[thread,'ACP capacity check. Window CAPS-20261212-2340. ' +
    'First check dev Claude out/ and follow the current coordinator decision route. ' +
    'On pickup ACK only the exact pending key CAPS-20261212-2340. Verify live state, active claims and busy test slots. ' +
    'Assign missing eligible leads (up to three) and run ready gates before reporting. ' +
    'Record blockers. After 08:00 local time, include the morning table if due. '+refill]]);
  for(const kind of ['overnight','capacity'])
    assert.throws(()=>guardedSignal(slot,thread,root,kind,fake),/EEXIST/);
  const other={...slot,key:'CAPS-20261213-0000'};
  guardedSignal(other,thread,root,'capacity',fake);
  assert.throws(()=>guardedSignal(other,thread,root,'overnight',fake),/EEXIST/);
  assert.equal(sent.length,2);
});
test('capacity windows reject invalid UTC dates, hours, minutes, suffixes and foreign kinds before transport',()=>{
  const {root,job}=fixture();
  const fake=()=>assert.fail('unexpected delivery');
  for(const kind of ['capacity','overnight']) {
    for(const key of [job.key,'CAPS-20261212-2400','CAPS-20261212-2260','CAPS-20261212-2301',
      'CAPS-20260229-2020','CAPS-20261301-0000','CAPS-20261212-900','CAPS-20261212-0020\n',
      'CAPS-20261212-2320-extra','CAPS-20261212-2320/../x'])
      assert.throws(()=>guardedSignal({...job,key},thread,root,kind,fake),/Invalid/,key);
  }
  const slot={key:'CAPS-20280229-0020',start:job.start};
  for(const kind of ['overnight ', 'Overnight','receipt',undefined])
    assert.throws(()=>guardedSignal(slot,thread,root,kind,fake),/Invalid/);
  assert.throws(()=>guardedSignal(slot,'wrong',root,'overnight',fake),/Invalid/);
  assert.throws(()=>guardedSignal({...slot,start:1},thread,root,'overnight',fake),/inactive/);
  assert.throws(()=>guardedSignal(slot,thread,root,'overnight',()=>{throw Error('uncertain')}),/uncertain/);
  assert.throws(()=>guardedSignal(slot,thread,root,'overnight',fake),/EEXIST/);
  writeFileSync(join(root,'.planning/HANDBACK-TO-CLAUDE.md'),'done');
  assert.throws(()=>guardedSignal({...slot,key:'CAPS-20280229-0040'},thread,root,'overnight',fake),/Handback/);
});

test('e1 cards answer their own tree; a lane with no card falls back to the old map',()=>{
  try {
    setTreeLanes({499:'624'});          // a 624 card on tree 499; no 626 card on disk
    assert.equal(ownerLane('499-624-TEST'),'624');
    assert.equal(ownerLane('507-626-TEST'),'626');    // the retired 626 falls back to 507
    assert.throws(()=>ownerLane('499-626-TEST'),/owner/);
  } finally { setTreeLanes(TODAY); }
});
test('e2 two cards on one tree: the key own lane answers, any other lane refuses',()=>{
  try {
    setTreeLanes({496:['631','632']});
    assert.equal(ownerLane('496-631-TEST'),'631');
    assert.equal(ownerLane('496-632-TEST'),'632');
    assert.throws(()=>ownerLane('496-626-TEST'),/owner/);
    assert.throws(()=>ownerLane('496-CASE'),/owner/);
  } finally { setTreeLanes(TODAY); }
});
test('e3 the 512 shared mirror rule is unchanged after the test door resets',()=>{
  try {
    setTreeLanes(null);
    assert.equal(ownerLane('512-ITEMX-ARC-BASE-0117'),'9326');
    assert.equal(ownerLane('512-626-02-SIZE-0203'),'626');
    for (const key of ['512-CASE','512-631-OFF']) assert.throws(()=>ownerLane(key),/owner/);
  } finally { setTreeLanes(TODAY); }
});
