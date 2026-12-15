import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,utimesSync,writeFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {dirtyAcp,isAcpFile} from './acp-files.mjs';

const now=Date.parse('2026-12-15T12:30:00Z'), minute=60000;
const tool='scripts/codex-acp/status.mjs',card='.planning/codex/WORKER-CARD.md';
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'acp-age-'));
  t.after(()=>{if(dirname(root)===resolve(tmpdir())) rmSync(root,{recursive:true,force:true});});
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],{cwd:root,windowsHide:true,encoding:'utf8'});
  const write=(file,age,body='new')=>{
    const path=join(root,file);
    mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body);
    utimesSync(path,new Date(now),new Date(now-age*minute));
  };
  git('init','-q','-b','dev');
  for (const file of [tool,card]) write(file,120,'old');
  git('add','--',tool,card);git('commit','-qm','seed','--',tool,card);
  return {root,git,write,scan:(at=now,since)=>dirtyAcp(root,git,at,since)};
}

test('active rules and automation include the real helpers and exclude generated state',()=>{
  for (const file of [card,tool,'AGENTS.md','.planning/codex/HANDBACK-NOTES.md',
    '.planning/codex/handover-2026-12-12/OWNER-RULES.md','.planning/codex/leads/617.md',
    '.planning/workstreams/dev/OWNER-QUESTIONS.md','scripts/codex-acp/round-report.test.mjs',
    'scripts/check-collaboration-inbox.js','scripts/framework/heavy-memory.cjs','scripts/framework/gate-slot.sh',
    'scripts/framework/next-16-typecheck.cjs','scripts/framework/next-16-typecheck.test.cjs'])
    assert.equal(isAcpFile(file),true,file);
  for (const file of ['src/app.ts','scripts/unrelated.mjs','scripts/codex-acp/../unrelated.mjs',
    '.planning/codex/archive/old.md','.planning/codex/COORDINATOR-CHECKPOINT-2026-12-13.md',
    ...['DISPATCH-BOARD.md','DISPATCH-BOARD-NOW.md','lanes/617.json','HEAVY-PAUSES.json'].map(f=>'.planning/workstreams/dev/'+f)])
    assert.equal(isAcpFile(file),false,file);
});

test('only older than 30 minutes is a MISS, with staged, unstaged and untracked paths counted once',t=>{
  const {git,write,scan}=fixture(t);
  assert.equal(scan().dirty,'0');
  write(tool,30);git('add','--',tool);
  write(card,3);
  write('scripts/framework/heavy-run.cjs',15);
  assert.doesNotMatch(scan(now-1).dirty,/MISS|UNKNOWN/);
  assert.doesNotMatch(scan().dirty,/MISS|UNKNOWN/);
  const first=scan(now+1);
  assert.match(first.dirty,/^3 status.mjs 30m MISS,.*heavy-run.cjs 15m,WORKER-CARD 3m$/);
  write(tool,0,'mixed');
  assert.match(scan(now+minute,first.since).dirty,/^3 status.mjs 31m MISS,/);
  for (let i=0;i<5;i++) write('scripts/codex-acp/new'+i+'.mjs',45);
  assert.equal(scan().dirty.match(/ MISS/g).length,5);
});

test('age unknown is visible on deletions, renames and unavailable Git, then first seen gives a lower bound',t=>{
  const {root,git,scan}=fixture(t);
  git('mv','--',tool,'scripts/codex-acp/renamed.mjs');
  unlinkSync(join(root,card));
  const first=scan();
  assert.match(first.dirty,/^2 .*renamed.mjs .*AGE UNKNOWN 2$/);
  assert.doesNotMatch(first.dirty,/MISS/);
  const later=scan(now+31*minute,first.since);
  assert.equal(later.dirty.match(/≥31m MISS/g).length,2);
  assert.match(dirtyAcp(root,()=>{throw Error('Git error');},now).dirty,/^\? AGE UNKNOWN/);
});
