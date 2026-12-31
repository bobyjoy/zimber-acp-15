import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,utimesSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {oldComputer,localClaims,staffing} from './lane-activity.mjs';
import {groupSummary,secondGroup,render,start,hour} from './round-report.mjs';

const now=start+9*hour, stamp=new Date(now-30000).toISOString();
function files(t) {
  const dir=mkdtempSync(join(tmpdir(),'acp-activity-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for (const name of ['jobs','jobs-sent','results','slot-1','queue']) mkdirSync(join(dir,name));
  const put=(name,value='',age=1000)=>{
    const file=join(dir,name);
    writeFileSync(file,value);
    utimesSync(file,(now-age)/1000,(now-age)/1000);
  };
  return {dir,put};
}
test('signed running STARTs only, never queued, stopped, stale, unresolved or a refreshing historic marker',t=>{
  const {dir,put}=files(t);
  put('heartbeat-secondpc.txt');
  function job(suffix,exit='running',output='START host',age=1000,sent=true) {
    const key='20261213-213600-acp-'+suffix;
    put((sent?'jobs-sent/':'jobs/')+key+'.ps1','',age);
    put('results/'+key+'.exit',exit,age);
    put('results/'+key+'.out.txt',output,age);
    return key;
  }
  const first=job('629-kb','running','START 629-kb HEAD=12345\nPRIVATE');
  const second=job('g2-remote','running','START 633-render HEAD=12345');
  job('629-chat','running','START 629-chat HEAD=12345\nVITEST_EXIT=1 PID=44 STOPPED=True');
  job('632-light','running','START 632-light HEAD=12345\nACP-END 632-light');
  job('g2-proj629','running','START HOST-test RAM=3000');
  job('g2-sync617','running','START 617-sync HEAD=12345');
  job('633-prep','running','START 633-prep HEAD=12345');
  job('625-transfer','running','START 625-transfer HEAD=12345');
  job('617-sync','0');
  job('624-failed','-1');
  job('625-light','running','START host',180000);
  job('626-queue','running','START host',1000,false);
  job('631-unknown','running','unresolved');
  job('627-historic','running','START host',13*hour);
  put('results/20261213-213600-acp-627-historic.exit','running');
  put('results/20261213-213600-acp-627-historic.out.txt','not a START');
  const remote=oldComputer(dir,now);
  assert.match(remote.summary,/unresolved≤12h=11 older=1 heartbeat=0m/);
  assert.match(remote.summary,/test-idle=0m overdue=1/);
  const line=staffing({phases:{rows:[{id:'629'},{id:'633'}],missing:[]},remote},now);
  assert.match(line,/BUSY 629,633/);
  assert.ok(line.endsWith('RUNNING 2 '+first+','+second+'[633-render]'));
  assert.doesNotMatch(line,/PRIVATE|historic|unknown|queue|chat|sync|light/);
  put('heartbeat-secondpc.txt','',600000);
  assert.match(staffing({remote:oldComputer(dir,now)},now),/secondPC RUNNING \?/);
});
test('multi-suite receipts count only the latest START and time idle from the signed job exit',t=>{
  const {dir,put}=files(t), minute=60000, head='0123456789abcdef0123456789abcdef01234567';
  const stem='625-light-0123456789-r1';
  const key='20261215-091145-codex-'+stem;
  const start=name=>'START '+stem+' '+name+' HEAD='+head+' RAMMiB=5480 DiskGiB=35\r\n';
  const first='START HOST-test\r\n'+start('marketplace')+
    'VITEST_EXIT=0 PID=2912 STOPPED=True\r\nRESULT marketplace exit=0 count=66\r\n';
  const active=first+start('preview-a');
  const ended=active+'VITEST_EXIT=1 PID=7688 STOPPED=True\r\nACP-END '+stem+' HEAD='+head+' exit=1';
  put('heartbeat-secondpc.txt');
  put('jobs-sent/'+key+'.ps1','',30*minute);
  const read=(text,exit='running',age=1000)=>{
    put('results/'+key+'.out.txt',text,age);
    put('results/'+key+'.exit',exit,age);
    return oldComputer(dir,now);
  };
  for (const text of [first,ended,active.replaceAll(stem,stem+'2'),active.replaceAll(head,'a'.repeat(40))]) {
    assert.deepEqual(read(text).running,[]);
    assert.equal(read(text).idleSince,undefined);
  }
  assert.equal(read(start('marketplace')).running[0]?.suite,'625/marketplace');
  assert.deepEqual(read(active).running,[{key,lane:'625',suite:'625/preview-a'}]);
  assert.match(read(active).summary,/test-idle=0m/);
  assert.deepEqual(read(active,'running',4*minute).running,[]);
  assert.equal(read(ended.replaceAll(head,'a'.repeat(40)),'1').idleSince,undefined);
  const result=read(ended,'1',11*minute);
  assert.equal(result.idleSince,now-11*minute);
  assert.match(result.summary,/test-idle=11m/);
});
test('joint light receipts follow the active lane once and reset idle only on the matching batch exit',t=>{
  const {dir,put}=files(t), minute=60000;
  const a='cb4250f02b'+'1'.repeat(30), b='c7c1a74518'+'2'.repeat(30);
  const stem='625-626-light-cb4250f02b-c7c1a74518-r1',key='20261215-114033-codex-'+stem;
  const one='625-light-cb4250f02b-r1',two='626-light-c7c1a74518-r1';
  const stop='VITEST_EXIT=0 PID=111 STOPPED=True\r\n';
  const first='START HOST-test\r\nSTART '+one+' model-tiers HEAD='+a+' RAMMiB=5476\r\n'+stop+
    'START '+one+' references HEAD='+a+'\r\n';
  const between=first+stop+'ACP-END '+one+' HEAD='+a+' exit=0\r\nSTART HOST-test\r\n';
  const second=between+'START '+two+' bug-fixes HEAD='+b+'\r\nPRIVATE\r\n';
  const done=second+stop+'ACP-END '+two+' HEAD='+b+' exit=0\r\nACP-END '+stem+' exit=0';
  put('heartbeat-secondpc.txt');
  put('jobs-sent/'+key+'.ps1','',12*minute);
  const read=(text,exit='running',age=1000)=>{
    put('results/'+key+'.out.txt',text,age);
    put('results/'+key+'.exit',exit,age);
    return oldComputer(dir,now);
  };
  assert.deepEqual(read(first).running,[{key,lane:'625',suite:'625/references'}]);
  const live=read(second);
  assert.deepEqual(live.running,[{key,lane:'626',suite:'626/bug-fixes'}]);
  assert.doesNotMatch(JSON.stringify(live),/PRIVATE/);
  assert.deepEqual(read(second,'running',4*minute).uncertain,new Set(['625','626']));
  for (const text of [between,done,second.replaceAll(two,two+'2'),second.replaceAll(b,a)]) {
    const pc=read(text);
    assert.deepEqual(pc.running,[]);
    assert.equal(pc.idleSince,undefined);
  }
  for (const text of [between,second,done.replace(a,a.slice(0,-1)+'3'),done.replaceAll(b,a),
      done.replaceAll(two,one),done.replaceAll(one,one+'2'),done.replace(stem,stem+'2'),
      done.replace('HEAD='+b+' exit','HEAD='+b.slice(0,-1)+'3 exit'),done.replace('exit=0','exit=1'),
      done+'\r\n'+done]) {
    assert.equal(read(text,'0').idleSince,undefined);
  }
  assert.equal(read(done,'1').idleSince,undefined);
  const pc=read(done,'0',7*minute);
  assert.deepEqual(pc.running,[]);
  assert.equal(pc.idleSince,now-7*minute);
  assert.match(pc.summary,/test-idle=7m/);
});
test('test idle starts at a matching suite result, separate from probes, late cleanup and queue time',t=>{
  const {dir,put}=files(t), minute=60000;
  const done='20261213-214500-acp-629-kb', probe='20261213-224000-lane-status-629';
  const queued='20261213-224200-acp-627-chat', cleanup='20261212-134344-codex-review627-r2';
  put('heartbeat-secondpc.txt');
  put('jobs/'+queued+'.ps1');
  assert.match(oldComputer(dir,now).summary,/last=\? test-idle=\?/);
  put('jobs-sent/'+done+'.ps1','',hour);
  put('results/'+done+'.out.txt','START 629-kb HEAD=12345\nPRIVATE\nACP-END 629-kb',40*minute);
  put('results/'+done+'.exit','0',39*minute);
  put('jobs-sent/'+probe+'.ps1','',3*minute);
  put('results/'+probe+'.exit','0',2*minute);
  put('jobs-sent/'+cleanup+'.ps1','',25*hour);
  put('results/'+cleanup+'.exit','1');
  const pc=oldComputer(dir,now);
  assert.match(pc.summary,/last=2026-12-13T22:40:53\+03:00 test-idle=39m overdue=0/);
  assert.equal(pc.idleSince,now-39*minute);
  assert.deepEqual(pc.unresolved,[{key:queued,minutes:0,overdue:false,queued:true}]);
  assert.doesNotMatch(JSON.stringify(pc),/PRIVATE/);
  put('heartbeat-secondpc.txt','',10*minute);
  assert.match(oldComputer(dir,now).summary,/heartbeat=stale .*test-idle=\?/);
  put('heartbeat-secondpc.txt');
  put('jobs-sent/'+queued+'.ps1');
  assert.match(oldComputer(dir,now).summary,/test-idle=\?/);
});
test('overdue receipts keep individual ages through a missing heartbeat and refreshed running markers',t=>{
  const {dir,put}=files(t), minute=60000;
  const old='20261212-134344-codex-review627-r2', pending='20261213-215000-acp-625-chat';
  const probe='20261213-223800-lane-status-624';
  for (const [key,age] of [[old,36*hour],[pending,45*minute],[probe,315000]]) {
    put('jobs-sent/'+key+'.ps1','',age);
    put('results/'+key+'.out.txt','START 625-chat HEAD=12345\nPRIVATE');
    put('results/'+key+'.exit','running');
  }
  const offline=oldComputer(dir,now);
  assert.equal(offline.online,false);
  assert.match(offline.summary,/older=1 heartbeat=\? .*test-idle=\? overdue=3/);
  put('heartbeat-secondpc.txt');
  const remote=oldComputer(dir,now);
  assert.deepEqual(remote.running,[]);
  assert.deepEqual(remote.unresolved,offline.unresolved);
  assert.ok(remote.unresolved.every(job=>job.overdue));
  assert.deepEqual(Object.fromEntries(remote.unresolved.map(job=>[job.key,job.minutes])),
    {[old]:2160,[pending]:45,[probe]:5});
});
test('superseded diagnostics retain every original and require a later identical complete successful answer',t=>{
  const {dir,put}=files(t), rows=[];
  put('heartbeat-secondpc.txt');
  const probe='REPO_EXISTS True\nREF '+'a'.repeat(40)+' refs/heads/dev\nPROBE_DONE';
  const status='== executor\nALIVE=False (wrapper False, claude False)  exit-file: 0\n== run.jsonl\nPRIVATE\n'+
    '== git log -5\nabcd1234 2026-12-13 12:00:00 +0300 test\ndirty files: 0\n== RAM\nRAM free 6,5 of 15,0 GB';
  function pair(stem,output=probe,{script='PRIVATE\r\n',exit='0',age=hour,queued=false}={}) {
    const key='20261211-134344-'+stem,later='20261212-134344-'+stem;
    put((queued?'jobs/':'jobs-sent/')+key+'.ps1','PRIVATE\r\n',24*hour);
    put('jobs-sent/'+later+'.ps1',script,age);
    put('results/'+later+'.out.txt',output,age-1000);
    put('results/'+later+'.exit',exit,age-1500);
    rows.push(key);
    return key;
  }
  const first=pair('lane-status-627',status),second=pair('lane-probe-627');
  pair('lane-probe-624',probe,{script:'PRIVATE\n'});
  pair('lane-probe-625',probe,{exit:'1'});
  pair('lane-probe-626',probe,{age:25*hour});
  pair('lane-probe-631','PROBE_DONE');
  pair('lane-status-633',status.replace('dirty files: 0',''));
  pair('lane-probe-633',probe,{queued:true});
  pair('acp-627-kb');
  pair('lane-sync-627');
  put('results/'+pair('lane-probe-617')+'.exit','running');
  put('results/'+pair('lane-probe-632')+'.out.txt','partial',23*hour);
  const remote=oldComputer(dir,now);
  assert.equal(remote.unresolved.length,rows.length);
  assert.ok(remote.unresolved.every(job=>rows.includes(job.key)&&job.minutes===1440));
  assert.deepEqual(Object.fromEntries(remote.unresolved.filter(job=>job.supersededBy).map(job=>[job.key,job.supersededBy])),
    {[first]:'20261212-134344-lane-status-627',[second]:'20261212-134344-lane-probe-627'});
  assert.match(remote.summary,/older=12 .*overdue=10 \(check board\) superseded=2$/);
  assert.doesNotMatch(JSON.stringify(remote),/PRIVATE/);
});
test('full G2 suite START binds a live PID to the exact signed projection, not its transfer or a stopped run',t=>{
  const {dir,put}=files(t);
  const head='d649aa7a73'+'a'.repeat(30);
  const projection='20261213-215253-acp-g2-proj629-d649aa7a73';
  const stem='acp-g2-full-images-d649aa7a73-r2',key='20261213-215453-'+stem;
  put('heartbeat-secondpc.txt');
  for (const id of [projection,key]) put('jobs-sent/'+id+'.ps1');
  put('results/'+projection+'.exit','0');
  const sync=hash=>put('results/'+projection+'.out.txt','SYNC 629 sha='+hash+' tree=a\nSYNC_EXIT=0 PID=11 STOPPED=True CHILDREN=0\nACP-END '+projection.slice(16));
  sync(head.slice(0,-1)+'b');
  const output='START host\nSTART '+stem+' sha='+head+' PID=13448 RAMMiB=6024';
  put('results/'+key+'.out.txt',output);
  put('results/'+key+'.exit','running');
  const line=()=>staffing({phases:{rows:[{id:'629'}],missing:[]},remote:oldComputer(dir,now)},now);
  assert.match(line(),/BUSY - .*UNKNOWN 629 .*RUNNING 1 /);
  sync(head);
  assert.match(line(),/BUSY 629 .*RUNNING 1 .*215453.*\[629\/images\]/);
  put('results/'+key+'.out.txt',output+'\nVITEST_EXIT=1 PID=13448 STOPPED=True CHILDREN=0');
  assert.match(line(),/RUNNING 0$/);
  put('results/'+key+'.exit','1');
  assert.match(line(),/RUNNING 0$/);
});
test('timed out compiler is counted once by the latest signed PID monitor, stale is unknown and exit stops it',t=>{
  const {dir,put}=files(t), head='c4629b26e2'+'c'.repeat(30);
  const projection='20261213-220122-acp-g2-proj629-c4629b26e2-verify';
  const compiler='20261213-221623-acp-g2-full-tsc-c4629b26e2-r1';
  const monitor='20261213-223411-acp-g2-tsc-live-221623';
  function result(id,text,exit='running',age=1000) {
    put('jobs-sent/'+id+'.ps1','',age);
    put('results/'+id+'.out.txt',text,age);
    put('results/'+id+'.exit',exit,age);
  }
  put('heartbeat-secondpc.txt');
  result(projection,'SYNC 629 sha='+head+' tree=abc\nSYNC_EXIT=0 PID=111 STOPPED=True CHILDREN=0\nACP-END acp-g2-proj629-c4629b26e2','0');
  result(compiler,'START '+compiler.slice(16)+' sha='+head+' PID=20984\nTime budget expired, hold for live process check','1');
  const progress='ATTACHED PID=20984 peakMiB=6063\nPROGRESS PID=20984 sample=300s CPU=704.7 WS=4024';
  const line=()=>staffing({phases,sessions:[],statuses,claims,remote:oldComputer(dir,now)},now);
  assert.match(line(),/RUNNING 0.*UNKNOWN.*20984/);
  result(monitor,progress.replaceAll('20984','20983'));
  assert.match(line(),/RUNNING 0.*UNKNOWN.*20984/);
  result(monitor,progress,'running',240000);
  assert.match(line(),/RUNNING 0.*UNKNOWN.*20984/);
  result(monitor,progress);
  assert.match(line(),/BUSY 627,629 .*NOBODY working 633.*RUNNING 1 .*221623.*629\/tsc.*20984/);
  result(monitor,progress+'\nCOMPILER_EXIT=1 PID=20984 HANDLE=True\nSTOPPED=True PID=20984 CHILDREN=0','0');
  assert.match(line(),/RUNNING 0$/);
});
test('slot ownership requires live pid and queued tickets require fresh liveness',t=>{
  const {dir,put}=files(t);
  put('slot-1/owner','627-chat pid=111 winpid=404 start='+stamp+' cwd=PRIVATE');
  put('queue/111-403','625-tsc winpid=403 start='+stamp+' v=3');
  put('queue/112-402','626-stale winpid=402 start='+stamp+' v=3',18000);
  put('queue/113-401','631-dead winpid=401 start='+stamp+' v=3');
  const result=localClaims(dir,now,p=>p>401);
  assert.deepEqual([...result.busy],['627']);
  assert.deepEqual([...result.waiting],['625']);
  assert.deepEqual(result.uncertain,new Set(['626','631']));
});
test('acp.71: the ticket of the running job belongs to the slot that names it, a foreign one stays uncertain',t=>{
  const {dir,put}=files(t), job='0f49c314-ad3f-4938-95d9-5ab0750beb9a';
  put('slot-1/owner','9701-render pid=54 winpid=404 start='+stamp+' cwd=X cmd=Y job='+job+'\n');
  put('queue/111-404','gate-held '+job+'\n');
  assert.deepEqual(localClaims(dir,now,()=>true).uncertain,new Set());
  put('queue/112-405','gate-held '+job.replace('0f','1f')+'\n');
  assert.deepEqual(localClaims(dir,now,()=>true).uncertain,new Set(['?']));
});
const rows=['627','629','633','617','632','624','625','626','631'].map(id=>({
  id,plans:{done:0,total:1,left:1,started:['01'],todo:[],deferred:[]},blocker:'gates'}));
const phases={rows,missing:[],open:9};
const remote={online:true,running:[],uncertain:new Set()};
const claims={busy:new Set(['627']),waiting:new Set(['625']),uncertain:new Set()};
const statuses=Object.fromEntries(rows.map(({id})=>[id,{state:'END',time:stamp}]));
const groupId='00000000-0000-4000-8000-0000000000a1';
test('a suite END does not retire an active lane lead, but explicit lead END still does',()=>{
  const line=state=>staffing({phases,sessions:[{name:'lead627',status:'active',started:now-60000}],
    statuses:{...statuses,627:{time:stamp,state}},claims:{...claims,busy:new Set()},remote},now);
  assert.match(line('627 3/3 saved. Webpack END, 0 residents.'),/BUSY 627 /);
  assert.doesNotMatch(line('lead627 END, no active STARTs'),/BUSY 627 /);
});
test('fresh local test releases include ended prep, no ticket and staged exclusive suites, not a mere release hold',()=>{
  const cards={...statuses,
    617:{time:stamp,state:'Prep END, no jobs.',blocker:'627 exclusive. Need direct 617 release for isolated recording.'},
    624:{time:stamp,state:'Preparation',next:'On release run fresh controls.',blocker:'627 owns main PC tests.',decision:'Queued for exclusive decoder controls after 627.'},
    625:{time:stamp,next:'Staged only Git Bash pipeline. Exclusive 10 GiB.',blocker:'627 owns landing window.'},
    631:{time:stamp,state:'WAITING. 627 holds final tests.',next:'Main to hand off slot and approved fixtures.'},
    632:{time:stamp,state:'END',blocker:'627 exclusive. Full gates remain.'},
    633:{time:stamp,state:'END',next:'Staged only',blocker:'Waiting for release approval.'}};
  const sample={sessions:[],statuses:cards,phases,claims:{...claims,waiting:new Set()},remote};
  assert.match(staffing(sample,now),/WAITING test slot 617,624,625,631 \| NOBODY working .*633\[01\].*632\[01\]/);
  assert.match(staffing(sample,now+hour),/WAITING test slot - /);
  assert.match(staffing({...sample,claims:{...claims,busy:new Set(['624'])}},now),/BUSY 624 \| WAITING test slot 617,625,631/);
});
test('G1-A/B follow explicit new assignment, not prior 626/628 alias, and END wins',()=>{
  const sessions=['coord','g1_b_628','g1_c_632','g1_d_617'].map(name=>({name,status:'active',started:now-60000}));
  const status=groupId+'\n'+stamp+' G1 START. A /root 629 and 626 sequential, B /root/g1_b_628 633, C /root/g1_c_632 632, D /root/g1_d_617 617.\n'+
    stamp+' 626 A END. 617 D END stage only, 632 C END.';
  assert.match(groupSummary(sessions,status,now,now),/assignments 629,633,\?$/);
  const live={...statuses,629:{time:stamp,state:'G1-A correcting'},633:{time:stamp,state:'G1-B reviewing'}};
  const line=()=>staffing({sessions,phases,claims,statuses:live,remote},now);
  assert.match(line(),/BUSY 627,629,633 .*WAITING test slot 625/);
  groupSummary(sessions,status+'\n'+stamp+' B 633 END',now,now);
  assert.match(line(),/BUSY 627,629 \| .*UNKNOWN 633 /);
  assert.doesNotMatch(line(),/628/);
});
test('new G1 role assignments and active G2 claims override recycled agent names, not second-PC proof',()=>{
  const sessions=['coord','g1_b_628'].map(name=>({name,status:'active',started:now-10000}));
  groupSummary(sessions,groupId+'\n'+stamp+' G1 START A /root sole 626 lead, B /root/g1_b_628 for 626-03',now,now);
  const remoteAgent={name:'remote',status:'active',started:now-10000};
  secondGroup([remoteAgent],stamp+' G2-remote 629 START',now,now);
  sessions.push(remoteAgent,{name:'review624',status:'active',started:now-10000});
  const line=()=>staffing({sessions,phases,claims,statuses,remote},now);
  assert.match(line(),/APP BUSY 627,629,626 \| .*secondPC RUNNING 0$/);
  secondGroup([remoteAgent],stamp+' G2-remote 629 END',now,now);
  assert.match(line(),/APP BUSY 627,626 \|/);
});
test('staffing survives unchanged and overflow rounds with named idle plans and no false idle on unknowns',()=>{
  const sessions=[{name:'lead631',status:'idle'},{name:'lead624',status:'unknown'}];
  const board='# NOW\n'+Array.from({length:50},(_,i)=>'| '+(800+i)+' | change |').join('\n');
  const data={phases,claims,remote,sessions,statuses:{...statuses,631:{time:stamp,state:'staged only'}}};
  const sample={now,board,data,resources:'RAM',notes:[],checkpoint:'DELIVERY 60m',questions:'## Open\nQuestion'};
  const first=render(sample);
  for (const result of [first,render({...sample,previous:first.state})]) {
    assert.ok(result.report.trim().split('\n').length<=40);
    assert.match(result.report,/APP BUSY 627 \| WAITING test slot 625 \| NOBODY working .*631\[01\] \| UNKNOWN 624 \| secondPC RUNNING 0/);
    for(const {id} of rows) assert.ok(result.report.includes(id+' 0/1 left 1'));
  }
  assert.match(staffing({...data,remote:undefined},now),/NOBODY working - .*RUNNING \?/);
  assert.match(staffing({...data,claims:undefined},now),/NOBODY working - /);
});
