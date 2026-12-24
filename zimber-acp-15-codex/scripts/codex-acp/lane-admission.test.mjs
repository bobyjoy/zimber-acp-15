import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {admission,inspectLane,laneReport,appVersion,appInput,isRecord,laneKeys,resolveLane} from './lane-admission.mjs';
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
test('framework prose and hook scripts under .claude are records for check zero; settings, scripts and other files still count',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'acp-test-prose-'));
  t.after(()=>{ if (dirname(cwd)===resolve(tmpdir())) rmSync(cwd,{recursive:true,force:true}); });
  const git=(args,input)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd,input,encoding:'utf8',windowsHide:true}).trim();
  // Index entries with the exact case asked for, whatever the disk folds.
  const commit=(paths,value)=>{
    for (const path of paths)
      git(['update-index','--add','--cacheinfo','100644,'+git(['hash-object','-w','--stdin'],value+path)+','+path]);
    git(['commit','-qm',value]);
    return git(['rev-parse','HEAD']);
  };
  git(['init','-q','-b','dev']);
  const base=commit(['src/a.ts'],'base');
  git(['branch','lane']);
  const rule=commit(['.claude/get-shit-done/references/coordinator.md'],'rule text');
  assert.deepEqual([admission(cwd,'lane',base).behind,admission(cwd,'lane',base).ok],[0,true]);
  assert.equal(appVersion(cwd,rule),appVersion(cwd,base));
  const install=commit(['.claude/get-shit-done/VERSION','.claude/get-shit-done/workflows/execute-plan.md',
    '.claude/get-shit-done/.md','.claude/agents/gsd-executor.md','.claude/agents/.hidden/deep/x.md',
    '.claude/commands/gsd/execute-phase.md','.claude/hooks/check.js','.claude/hooks/x.cjs','.claude/hooks/deep/limit-rewake.mjs'],'install');
  assert.equal(appVersion(cwd,install),appVersion(cwd,base));
  assert.equal(inspectLane(cwd,'lane').behind,0);
  // Each one alone counts for Check 0, appInput and the app version alike.
  let behind=0,version=appVersion(cwd,install);
  for (const path of ['.claude/settings.json','.claude/hooks/README.md','.claude/hooks/x.json','.claude/hooks/x.JS','.claude/hooks-old/x.js',
    '.claude/get-shit-done/bin/gsd-tools.cjs','.claude/get-shit-done/OTHER','.claude/agents/x.txt',
    '.claude/commands/gsd/x.md.bak','.claude/README.md','.claude/skills/x/SKILL.md','.claude/get-shit-done/version',
    '.claude/get-shit-done/X.MD','.claude/Agents/q.md','.CLAUDE/get-shit-done/z.md','.claude/get-shit-done-old/x.md']) {
    const sha=commit([path],'count');
    assert.equal(admission(cwd,'lane',base).behind,++behind,path);
    assert.deepEqual([appInput(path),isRecord(path)],[true,false],path);
    assert.notEqual(appVersion(cwd,sha),version,path);
    version=appVersion(cwd,sha);
  }
  for (const path of ['.claude/get-shit-done/VERSION','.claude/get-shit-done/references/coordinator.md',
    '.claude/agents/.hidden/deep/x.md','.claude/commands/gsd/execute-phase.md',
    '.claude/hooks/check.js','.claude/hooks/x.cjs','.claude/hooks/deep/limit-rewake.mjs']) assert.deepEqual([appInput(path),isRecord(path)],[false,true],path);
  // Tests count for Check 0, so they are not records, although the app version leaves them out.
  for (const path of ['src/lib/unit.test.ts','src/lib/__tests__/helper.ts','scripts/e2e-autotest/run.mjs',
    '.review-artifacts/x/y.json','scripts/__tests__/x.test.mts']) {
    assert.deepEqual([appInput(path),isRecord(path)],[false,false],path);
    commit([path],'count');
    assert.equal(admission(cwd,'lane',base).behind,++behind,path);
  }
});
// a1, a2: a lane's card names its home (the branch it lands into; absent = dev).
function homeRepo(t) {
  const cwd=mkdtempSync(join(tmpdir(),'acp-test-home-'));
  t.after(()=>{ if (dirname(cwd)===resolve(tmpdir())) rmSync(cwd,{recursive:true,force:true}); });
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim();
  const commit=(path,value)=>{
    mkdirSync(dirname(join(cwd,path)),{recursive:true});
    writeFileSync(join(cwd,path),value);
    git('add','--',path);
    git('commit','-qm',value,'--',path);
    return git('rev-parse','HEAD');
  };
  const card=(id,row)=>{
    mkdirSync(join(cwd,'.planning/workstreams/dev/lanes'),{recursive:true});
    writeFileSync(join(cwd,'.planning/workstreams/dev/lanes',id+'.json'),JSON.stringify({lane:id,...row}));
  };
  git('init','-q','-b','dev');
  commit('src/a.ts','base');
  // The track and dev differ by one app commit each; the lane took in the track only.
  git('switch','-q','-c','9902-track-a');
  const track=commit('src/track.ts','track');
  git('switch','-q','-c','734-phase');
  const lane=commit('src/lane.ts','lane');
  git('switch','-q','dev');
  const dev=commit('src/dev.ts','dev');
  return {cwd,git,commit,card,track,lane,dev};
}
test('a1 a lane whose card has home 9902-track-a is compared with the 9902-track-a tip, not dev',t=>{
  const {cwd,git,commit,card,track,lane,dev}=homeRepo(t);
  card('734',{branch:'734-phase',home:'9902-track-a',tree:'734'});
  assert.deepEqual(admission(cwd,'734-phase',lane),{head:lane,dev:track,tested:lane,behind:0,ok:true});
  assert.deepEqual(inspectLane(cwd,'734-phase'),{head:lane,dev:track,behind:0,overlap:[],conflicts:[]});
  // An explicit home wins over the card; dev is one app commit ahead of the lane.
  assert.deepEqual([admission(cwd,'734-phase',lane,'dev').dev,admission(cwd,'734-phase',lane,'dev').behind,
    admission(cwd,'734-phase',lane,'dev').ok],[dev,1,false]);
  // The track moves on: the lane is behind its home now.
  git('switch','-q','9902-track-a');
  const moved=commit('src/track.ts','track 2');
  git('switch','-q','dev');
  assert.deepEqual([admission(cwd,'734-phase',lane).dev,admission(cwd,'734-phase',lane).behind,
    admission(cwd,'734-phase',lane).ok],[moved,1,false]);
  assert.equal(inspectLane(cwd,'734-phase').behind,1);
});
test('a2 (guard) no card, a card with no home or an unsafe home: the lane is compared with dev, as today',t=>{
  const {cwd,card,lane,dev}=homeRepo(t);
  const devCompared=()=>assert.deepEqual([admission(cwd,'734-phase',lane).dev,admission(cwd,'734-phase',lane).behind,
    admission(cwd,'734-phase',lane).ok,inspectLane(cwd,'734-phase').dev],[dev,1,false,dev]);
  devCompared();
  card('734',{branch:'734-phase',tree:'734'});
  devCompared();
  for (const home of ['-x','../9902-track-a','9902 track a',42]) {
    card('734',{branch:'734-phase',home,tree:'734'});
    devCompared();
  }
  // A card of another branch does not apply.
  card('734',{branch:'734-other',home:'9902-track-a',tree:'734'});
  devCompared();
});
test('a3 a card with a home and no branch field applies to that lane id branch (the other readers find it by lane)',t=>{
  const {cwd,card,lane,track}=homeRepo(t);
  card('734',{home:'9902-track-a',tree:'734'});
  assert.deepEqual(admission(cwd,'734-phase',lane),{head:lane,dev:track,tested:lane,behind:0,ok:true});
  assert.equal(inspectLane(cwd,'734-phase').dev,track);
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

test('acp.34: a lane id shared by two branches is keyed by branch and an ambiguous id is refused',()=>{
  const lanes=['633-example-lane','633-02-example-slot','744-example-lane'];
  assert.deepEqual(laneKeys(lanes),[['633-example-lane','633-example-lane'],
    ['633-02-example-slot','633-02-example-slot'],['744','744-example-lane']]);
  assert.throws(()=>resolveLane('633',lanes),/Ambiguous lane 633: name the branch, one of 633-example-lane, 633-02-example-slot/);
  assert.equal(resolveLane('633-02-example-slot',lanes),'633-02-example-slot');
  assert.equal(resolveLane('744',lanes),'744-example-lane');
  assert.equal(resolveLane('999',lanes),undefined);
});
