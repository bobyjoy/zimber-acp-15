import assert from 'node:assert/strict';
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,
  rmSync,statSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {decode,publishRound,publishReason,publishStatus} from './round-publish.mjs';
import {encodeSnapshot,lanes,marker,snapshotBytes} from './round-report.mjs';

const start=Date.parse('2026-12-21T18:00Z');
const read=file=>readFileSync(file,'utf8');
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64');
function fixture(t) {
  const tmp=realpathSync.native(tmpdir()), root=realpathSync.native(mkdtempSync(join(tmp,'round-publish-')));
  t.after(()=>{
    assert.equal(dirname(realpathSync.native(root)),tmp);
    rmSync(root,{recursive:true,force:true});
  });
  const dev=join(root,'.planning/workstreams/dev'), boardPath=join(dev,'DISPATCH-BOARD-NOW.md');
  const path=join(root,'.deploy-temp/round-state.json'), dir=join(dirname(path),'round-reports');
  mkdirSync(dev,{recursive:true});
  writeFileSync(boardPath,'# Dispatch board NOW\nGenerated from lane status files\n');
  const locate=()=>({root,dev,path,boardPath,previous:existsSync(path)?JSON.parse(read(path)):{},now:start+100000});
  const payload=(at,extra='')=>{
    const header='READY→LANDED 717=2m@abc | '+marker+' 18:00';
    const report=header+'\nRoutine α line\nDECISION merge now\n'+extra+'BOARD unchanged\n';
    const updated=['# Dispatch board NOW',header,...lanes.map(lane=>'| '+lane+' | status |')].join('\n')+'\n';
    return {baseline:locate().previous.at??null,state:{at,summary:{now:at},roots:['fixture']},report,updated};
  };
  const publish=(value,options={})=>publishRound(['--report'],{locate,snapshot:()=>encode(value),...options});
  return {root,dir,boardPath,path,locate,payload,publish,full:at=>join(dir,at+'.txt'),digest:at=>join(dir,at+'.chat.json')};
}

test('--report and the original snapshot pipe save full text and emit changes and decisions',async t=>{
  const f=fixture(t), first=f.payload(start), next=start+1000;
  let collections=0;
  const baseline=await f.publish(first,{snapshot:()=>{
    assert.equal(existsSync(f.path+'.lock'),false);
    collections++;
    return encode(first);
  }});
  assert.equal(collections,1);
  assert.match(baseline,/New chat baseline/);
  assert.ok(baseline.includes('Routine α line'));
  assert.match(baseline,/DECISION merge now/);
  assert.doesNotMatch(baseline,/BOARD unchanged/);
  assert.equal(read(f.full(start)),first.report);
  assert.equal(read(f.path),JSON.stringify(first.state)+'\n');
  assert.equal(read(f.boardPath),first.updated);
  assert.equal(JSON.parse(read(f.digest(start))).state.at,start);
  if (process.platform!=='win32') {
    for (const file of [f.dir,f.full(start),f.digest(start)]) assert.equal(statSync(file).mode&0o077,0);
  }
  const value=f.payload(next,'Dispatched 726\n'), wire=encode(value);
  const output=await publishRound([],{locate:f.locate,snapshot:assert.fail,
    stdin:Readable.from([wire.slice(0,32),wire.slice(32)+'\r\n'])});
  assert.match(output,/Dispatched 726/);
  assert.match(output,/DECISION merge now/);
  assert.doesNotMatch(output,/Routine α line|BOARD unchanged|New chat baseline/);
  assert.ok(output.includes(f.full(next).replaceAll('\\','/')));
  assert.equal(read(f.full(next)),value.report);
  assert.equal(read(f.full(start)),first.report);
  assert.equal(read(f.path),JSON.stringify(value.state)+'\n');
  assert.equal(read(f.boardPath),value.updated);
  assert.equal(existsSync(f.path+'.lock'),false);
  await assert.rejects(f.publish(value),/Stale/);
});

test('missing, corrupt, stale and oversize digest state rebaseline visibly without consulting other rounds',async t=>{
  const f=fixture(t);
  let at=start;
  await f.publish(f.payload(at));
  const old=read(f.digest(at));
  for (const bad of [null,'{',old,'x'.repeat(128*1024+1),'tamper']) {
    const file=f.digest(at);
    if (bad===null) unlinkSync(file);
    else if (bad==='tamper') {
      const saved=JSON.parse(read(file));
      saved.state.shown={};
      writeFileSync(file,JSON.stringify(saved));
    } else writeFileSync(file,bad);
    const value=f.payload(++at);
    const output=await f.publish(value);
    assert.match(output,/New chat baseline/);
    assert.match(output,/Routine α line/);
    assert.match(output,/DECISION merge now/);
    assert.doesNotMatch(output,/BOARD unchanged/);
    assert.equal(read(f.full(at)),value.report);
  }
  assert.doesNotMatch(await f.publish(f.payload(++at)),/Routine α line/);
});

test('a large board crosses the bounded pipe intact with all decisions and freshness checks',async t=>{
  const f=fixture(t),value=f.payload(start,'DECISION confirm approval\n');
  assert.equal(encodeSnapshot(value),encode(value));
  value.updated+='\n## Overlap\n'+Array.from({length:44},(_,i)=>('path-'+i+'/render.ts\n').repeat(290)).join('');
  assert.ok(encode(value).length>snapshotBytes);
  const packed=encodeSnapshot(value);
  assert.ok(packed.length<=snapshotBytes);
  assert.deepEqual(decode(packed,{},start),value);
  assert.throws(()=>decode(packed,{},start+120001),/Stale/);
  assert.throws(()=>decode(packed,{at:start},start),/Stale/);
  const output=await f.publish(value,{snapshot:()=>packed});
  assert.match(output,/DECISION confirm approval/);
  assert.equal(read(f.boardPath),value.updated);
  assert.equal(read(f.full(start)),value.report);
  const excess=encodeSnapshot({...value,updated:'x'.repeat(1024*1024)});
  assert.throws(()=>decode(excess,{},start),error=>publishStatus(error)===71);
});

test('diagnostics distinguish reporter timeout from overflow without private output',()=>{
  const reason=error=>publishReason(publishStatus({...error,stderr:'private'}));
  assert.equal(reason({code:'ETIMEDOUT'}),'Reporter timed out.');
  assert.equal(reason({code:'ENOBUFS'}),'Snapshot too large.');
  assert.equal(reason({message:'Oversized round state'}),'Round state or chat digest too large.');
  assert.equal(reason({message:'private'}),'');
});

test('the private digest can exceed the live state limit but stays under 128 KiB',async t=>{
  const f=fixture(t);
  const view=size=>(report,prior,at)=>({text:report,state:{at,padding:'x'.repeat(size)}});
  const first=f.payload(start);
  await f.publish(first,{view:view(90*1024)});
  assert.ok(statSync(f.digest(start)).size>65536);
  assert.equal(read(f.path),JSON.stringify(first.state)+'\n');
  const next=f.payload(start+1);
  await assert.rejects(f.publish(next,{view:view(128*1024)}),/Oversized/);
  assert.equal(existsSync(f.full(start+1)),false);
  assert.equal(read(f.path),JSON.stringify(first.state)+'\n');
});

test('a failed live-state install leaves the old board and baseline and releases the lock',async t=>{
  const f=fixture(t), first=f.payload(start);
  await f.publish(first);
  const next=f.payload(start+1);
  next.updated+='Changed board\n';
  await assert.rejects(f.publish(next,{install:(tmp,path)=>{
    assert.ok(existsSync(f.path+'.lock'));
    if (path===f.path) {
      assert.equal(read(f.full(start+1)),next.report);
      assert.equal(read(f.boardPath),next.updated);
      throw Error('state I/O');
    }
    renameSync(tmp,path);
  }}),/state I\/O/);
  assert.equal(read(f.boardPath),first.updated);
  assert.equal(read(f.path),JSON.stringify(first.state)+'\n');
  assert.deepEqual(readdirSync(f.dir).sort(),[start+'.chat.json',start+'.txt']);
  assert.equal(existsSync(f.path+'.lock'),false);
  assert.doesNotMatch(await f.publish(next),/Routine α line/);
});

test('initialization, a busy lock and unsafe report paths cannot replace a baseline',async t=>{
  const f=fixture(t), value=f.payload(start);
  await assert.rejects(publishRound(['--initialize'],{locate:f.locate,snapshot:assert.fail}),/Already initialized/);
  assert.equal(existsSync(f.dir),false);
  writeFileSync(f.path+'.lock','busy');
  await assert.rejects(f.publish(value),{code:'EEXIST'});
  assert.equal(read(f.path+'.lock'),'busy');
  unlinkSync(f.path+'.lock');
  const other=join(f.root,'other');
  mkdirSync(other);
  symlinkSync(other,f.dir,process.platform==='win32'?'junction':'dir');
  await assert.rejects(f.publish(value),/Unsafe round directory/);
  assert.deepEqual(readdirSync(other),[]);
  assert.equal(existsSync(f.path),false);
});

test('a linked prior digest fails closed without advancing the live state',async t=>{
  const f=fixture(t), value=f.payload(start);
  await f.publish(value);
  linkSync(f.digest(start),join(f.root,'linked'));
  await assert.rejects(f.publish(f.payload(start+1)),/Unsafe round file/);
  assert.equal(read(f.path),JSON.stringify(value.state)+'\n');
  assert.equal(existsSync(f.path+'.lock'),false);
});
