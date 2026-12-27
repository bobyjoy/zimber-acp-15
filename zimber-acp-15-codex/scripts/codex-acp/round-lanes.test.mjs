import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {collectLanes} from './round-lanes.mjs';
import {admission,inspectLane,reportLane} from './lane-admission.mjs';

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),'acp-test-report-lanes-'));
  t.after(()=>{ if (dirname(cwd)===resolve(tmpdir())) rmSync(cwd,{recursive:true,force:true}); });
  const lanes=new Map(Array.from({length:44},(_,i)=>[String(700+i),[cwd,(700+i)+'-plan']]));
  return {cwd,lanes};
}

test('44 lanes use at most three fixed workers and retain source order through missing and moved homes',async t=>{
  const {lanes}=fixture(t);
  let running=0,peak=0,checks=0;
  const start=Date.now();
  const lag=await collectLanes(start,{},lanes,async(jobs,until,rows)=>{
    peak=Math.max(peak,++running);
    await new Promise(resolve=>setImmediate(resolve));
    if (until===start+65000) for (const [lane] of jobs.reverse()) {
      if (lane==='710') continue;
      rows.set(lane,{home:lane==='720'?'changed':'dev',head:'a',dev:'b',behind:151,
        overlap:['shared.ts'],conflicts:['shared.ts'],cache:[151,'key']});
    }
    running--;
  },()=>{
    checks++;
    const refs=new Map([['dev','b']]);
    for (const [id,[,branch]] of lanes) refs.set(branch,id==='730'?'moved':'a');
    return refs;
  });
  assert.ok(peak>=1&&peak<=3);
  assert.equal(checks,1);
  assert.equal(Object.keys(lag.counts).length,41);
  assert.match(lag.line,/700=151!\/1\/1 701=151!\/1\/1 .*710=\?\/\?\/\?.*UNKNOWN 710,720,730 hold/);
  assert.deepEqual([...lag.details.matchAll(/^### (\d+)/gm)].map(m=>m[1]),[...lanes.keys()]);
  assert.equal(lag.files[710],null);
  assert.equal(lag.files[720],null);
  assert.equal(lag.files[730],null);
  const expired=await collectLanes(start-66000,lag.counts,lanes,()=>{peak=100;});
  assert.ok(peak<=3);
  assert.equal(expired.details.match(/UNKNOWN/g).length,44);
  assert.deepEqual(expired.counts,{});
});

test('worker inspections match admission on local refs and invalidate cached counts for either tip or home',async t=>{
  const {cwd,lanes}=fixture(t);
  const git=(args,input)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd,input,encoding:'utf8',windowsHide:true}).trim();
  const commit=(file,body,parent)=>{
    const blob=git(['hash-object','-w','--stdin'],body);
    const tree=git(['mktree'],'100644 blob '+blob+'\t'+file+'\n');
    return git(['commit-tree',tree,...parent?['-p',parent]:[],'-m','test']);
  };
  git(['init','-q','-b','dev']);
  const base=commit('file','initial'),home=commit('file','dev',base),tip=commit('file','lane',base);
  git(['update-ref','--stdin'],['create refs/heads/dev '+home,'create refs/heads/track '+base,
    ...Array.from(lanes,([id,[,branch]])=>'create refs/heads/'+branch+' '+(id==='700'?tip:base))].join('\n')+'\n');
  const dir=join(cwd,'.planning/workstreams/dev/lanes');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'701.json'),JSON.stringify({lane:'701',home:'track',branch:'701-plan'}));
  const first=await collectLanes(Date.now(),{},lanes);
  assert.equal(first.unknown,false);
  assert.equal(Object.keys(first.counts).length,44);
  assert.match(first.line,/700=1\/1\/1 701=0\/0\/0 702=1\/0\/0/);
  assert.deepEqual(first.files[700],inspectLane(cwd,'700-plan').conflicts);
  const cache=first.counts[701];
  const check=(prior,branch='track')=>reportLane(cwd,'701-plan',branch,Date.now()+15000,prior);
  assert.deepEqual(check(cache).cache,cache);
  assert.equal(check([22,cache[1]]).behind,0);
  assert.equal(check(cache,'dev').behind,1);
  git(['update-ref','refs/heads/track',home]);
  const moved=check(cache);
  assert.equal(moved.behind,1);
  assert.equal(admission(cwd,'701-plan',base).ok,false);
  git(['update-ref','refs/heads/701-plan',home]);
  assert.equal(check(moved.cache).behind,0);
  assert.equal(admission(cwd,'701-plan',home).ok,true);
  assert.throws(()=>reportLane(cwd,'701-plan','track',Date.now()-1,cache),/deadline/);
});
