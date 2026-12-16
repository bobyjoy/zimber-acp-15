import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {admission,inspectLane,laneReport,appVersion} from './lane-admission.mjs';
import {groupSummary} from './round-report.mjs';

test('check zero pins the tested branch tip and dev, real conflicts are isolated from the source object store',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'acp-test-admission-'));
  t.after(()=>{ if (dirname(cwd)===resolve(tmpdir())) rmSync(cwd,{recursive:true,force:true}); });
  const git=(args,input)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd,input,encoding:'utf8',windowsHide:true}).trim();
  git(['init','-q','-b','dev']);
  function commit(value,parent) {
    const blob=git(['hash-object','-w','--stdin'],value+'\n');
    const tree=git(['mktree'],'100644 blob '+blob+'\tshared file.txt\n');
    return git(['commit-tree',tree,...parent?['-p',parent]:[],'-m','test']);
  }
  const base=commit('base'),dev=commit('dev',base),head=commit('lane',base);
  git(['update-ref','refs/heads/dev',dev]);
  git(['update-ref','refs/heads/lane',head]);
  const before=git(['count-objects','-v']);
  const files=['shared file.txt'];
  assert.deepEqual(inspectLane(cwd,'lane'),{head,dev,behind:1,overlap:files,conflicts:files});
  assert.equal(git(['count-objects','-v']),before);
  assert.equal(admission(cwd,'lane',head).ok,false);
  assert.equal(admission(cwd,'lane',dev).ok,false);
  assert.throws(()=>admission(cwd,'lane','HEAD'));
  const caughtUp=commit('resolved',dev);
  git(['update-ref','refs/heads/lane',caughtUp]);
  assert.equal(admission(cwd,'lane',caughtUp.slice(0,10)).ok,true);
  assert.equal(admission(cwd,'lane',dev).ok,false);
  assert.deepEqual(inspectLane(cwd,'lane').conflicts,[]);
});
test('record-only dev commits preserve tested tips, mixed changes and reverted code count',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'acp-test-records-'));
  t.after(()=>{ if (dirname(cwd)===resolve(tmpdir())) rmSync(cwd,{recursive:true,force:true}); });
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim();
  const commit=(paths,value)=>{
    for (const path of paths) {
      mkdirSync(dirname(join(cwd,path)),{recursive:true});
      writeFileSync(join(cwd,path),value);
    }
    git('add','--',...paths);
    git('commit','-qm',value,'--',...paths);
    return git('rev-parse','HEAD');
  };
  git('init','-q','-b','dev');
  const base=commit(['src/a.ts'],'base');
  git('branch','lane');
  const docs=commit(['.planning/a/b.md','AGENTS.md','Claude in/a','Claude out/a','Codex in/a','Codex out/a'],'rules');
  assert.equal(admission(cwd,'lane',base).ok,true);
  assert.equal(inspectLane(cwd,'lane').behind,0);
  assert.equal(admission(cwd,'lane',docs).ok,false);
  const tools=commit(['scripts/framework/heavy-run.cjs','scripts/codex-acp/round-report.mjs',
    'scripts/check-collaboration-inbox.js'],'tools');
  assert.equal(appVersion(cwd,tools),appVersion(cwd,base));
  assert.equal(admission(cwd,'lane',base).ok,true);
  const checker='scripts/standalone-check.mts';
  const unit='scripts/__tests__/standalone-check.test.mts';
  const contract=commit([checker,unit],'standalone checker');
  assert.equal(appVersion(cwd,contract),appVersion(cwd,base));
  assert.equal(admission(cwd,'lane',base).ok,true);
  assert.equal(inspectLane(cwd,'lane').behind,0);
  const mixed=commit([checker,'scripts/framework/heavy-run.cjs','.planning/b','src/a.ts'],'mixed');
  assert.notEqual(appVersion(cwd,mixed),appVersion(cwd,base));
  commit(['src/a.ts'],'base');
  assert.equal(admission(cwd,'lane',base).behind,2);
  commit(['src/AGENTS.md'],'nested');
  commit(['.planning-old/a'],'prefix');
  const script=commit(['scripts/test.mjs'],'script');
  const adjacent=commit(['scripts/standalone-check-extra.mts'],'similar name');
  assert.notEqual(appVersion(cwd,adjacent),appVersion(cwd,script));
  const other=commit(['scripts/__tests__/unrelated.test.mts'],'unrelated test');
  const parser=commit(['src/lib/clients/service-contract.ts'],'production parser');
  assert.notEqual(appVersion(cwd,parser),appVersion(cwd,other));
  assert.equal(inspectLane(cwd,'lane').behind,8);
  assert.equal(admission(cwd,'lane',base).ok,false);
});
test('flag over 150, distinguish overlap from conflict, fail closed when unknown',()=>{
  const summary=laneReport([['625',['a']],['626',['b']]],cwd=>{
    if (cwd==='b') throw Error('unavailable');
    return {head:'a',dev:'b',behind:151,overlap:['shared.ts','conflict.ts'],conflicts:['conflict.ts']};
  });
  assert.match(summary.line,/625=151!\/2\/1 626=\?\/\?\/\?/);
  assert.match(summary.details,/shared\.ts/);
  assert.match(summary.details,/Merge conflicts \(1\)\n- "conflict.ts"/);
  assert.match(summary.details,/UNKNOWN/);
});
test('G1 assignments require active session and the matching fresh group card',()=>{
  const team=[{name:'coord',status:'active'},{name:'g1_b_628',status:'active'},{name:'g1_d_617',status:'idle'}];
  // A fresh group ID by itself no longer assigns lanes to recycled names.
  const key='00000000-0000-4000-8000-0000000000a1\n03:00:00 G1 START A /root 626, B /root/g1_b_628 628';
  assert.match(groupSummary(team,key,200,201),/2\/4 active .*626,628/);
  assert.doesNotMatch(groupSummary(team,'',200,201),/626/);
  assert.doesNotMatch(groupSummary(team,key,200,3600200),/626/);
});
