import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {countDelivery, deliveryReport} from './delivery-alarm.mjs';
import {checkpointReport} from './capacity-watch.mjs';

const now = Date.parse('2026-01-02T12:00:00Z');
const zero = {fixes:0,merges:0};

test('only recent lane fixes and dev landings count, once per commit',t=>{
  const cwd = mkdtempSync(join(tmpdir(),'acp-delivery-'));
  const saved = process.env;
  t.after(()=>{ process.env=saved; rmSync(cwd,{recursive:true,force:true}); });
  process.env = {PATH:saved.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'',
    GIT_CONFIG_GLOBAL:join(cwd,'empty-config'),GIT_TERMINAL_PROMPT:'0'};
  if (saved.SystemRoot) process.env.SystemRoot=saved.SystemRoot;
  const git = (...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks',
    '-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{cwd,windowsHide:true});
  const commit = (minutesAgo,file,message)=>{
    const date = new Date(now-minutesAgo*60000).toISOString();
    process.env.GIT_AUTHOR_DATE=process.env.GIT_COMMITTER_DATE=date;
    mkdirSync(dirname(join(cwd,file)),{recursive:true});
    writeFileSync(join(cwd,file),message+'\n');
    git('add','--',file);
    git('commit','-qm',message);
  };
  git('init','-q','-b','dev');
  commit(80,'README','initial');
  git('switch','-qc','lane');
  commit(61,'src/old.js','fix: too old');
  commit(40,'src/ui.js','fix(ui): save label');
  commit(35,'src/ui.test.js','fix: test only');
  commit(32,'.planning/record.md','fix: records only');
  commit(30,'src/new.js','feat: not a fix');
  git('branch','alias');
  git('switch','-qc','future');
  commit(-1,'src/future.js','fix: not yet');
  git('switch','-q','dev');
  commit(20,'src/dev.js','fix: dev only');
  git('switch','-q','lane');
  git('merge','--no-ff','-qm','backmerge','dev');
  const repo=[cwd,['lane','alias','future']];
  assert.deepEqual(countDelivery([repo],now),{fixes:1,merges:0});
  const partial=countDelivery([[cwd,['lane','retired']]],now);
  assert.deepEqual(partial,{fixes:1,merges:0,missing:['retired']});
  assert.match(deliveryReport(partial),/partial, missing refs retired/);
  commit(10,'src/audio.js','Restore sound\n\nACP-Fix: M-123');
  git('switch','-q','dev');
  git('merge','--no-ff','-qm','land lane','lane');
  assert.deepEqual(countDelivery([repo,repo],now),{fixes:2,merges:1});
  assert.deepEqual(countDelivery([[cwd,[]]],now),{fixes:2,merges:1});
  assert.match(checkpointReport(cwd,now,[repo]),/^DELIVERY 60m: saved fixes=2, dev merges=1/);
  assert.match(checkpointReport(join(cwd,'absent'),now),/^DELIVERY 60m: UNKNOWN/);
});

test('alarm requires fresh passed work waiting and no delivery',()=>{
  const report = (passedWaiting,at=now)=>deliveryReport(zero,{at,passedWaiting},now);
  assert.match(report(true),/ALARM/);
  assert.match(report(false),/no passed work waiting/);
  for (const result of [report(undefined),report(true,now-1800000),report(true,now+1)])
    assert.match(result,/CHECK passed work now/);
  for (const counts of [{fixes:1,merges:0},{fixes:0,merges:1}])
    assert.doesNotMatch(deliveryReport(counts,{at:now,passedWaiting:true},now),/ALARM|CHECK/);
});

// ---- tracks: delivery lines (the source's track-train.mjs supplies them; it is not in this package) ----
test('d2 deliveryReport appends extra lines',()=>{
  assert.equal(deliveryReport({fixes:1,merges:0},undefined,now,['X: 1']),'DELIVERY 60m: saved fixes=1, dev merges=0\nX: 1');
});
test('d3 with no extra lines the report is today text byte for byte',()=>{
  for (const [counts,state] of [[zero,undefined],[zero,{at:now,passedWaiting:true}],[{fixes:2,merges:1},undefined]]) {
    assert.equal(deliveryReport(counts,state,now),deliveryReport(counts,state,now,[]));
  }
  assert.equal(deliveryReport({fixes:2,merges:1},undefined,now),'DELIVERY 60m: saved fixes=2, dev merges=1');
  assert.equal(deliveryReport(zero,undefined,now),'DELIVERY 60m: saved fixes=0, dev merges=0 | CHECK passed work now; if waiting: stop bookkeeping; clear the single blocker to a save or merge first.');
});
