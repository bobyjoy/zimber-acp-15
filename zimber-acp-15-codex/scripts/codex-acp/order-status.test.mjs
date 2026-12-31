import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,unlinkSync,utimesSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {orderGaps,orderSnapshot,orderStatus} from './order-status.mjs';
import {currentBoard,render,boardRows} from './round-report.mjs';
import {decode} from './round-publish.mjs';
import {appLanes} from './delivery-alarm.mjs';

const now=Date.parse('2026-12-13T16:30:00Z'),hour=3600000;
const docs='.planning/codex/',dev='.planning/workstreams/dev/';
const log=dev+'OWNER-QUESTIONS.md',card=docs+'WORKER-CARD.md',handback=docs+'HANDBACK-NOTES.md';
const id='2026-12-13-1633',order='<!-- acp-order:'+id+' -->',cover='<!-- acp-covers:'+id+' -->';
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'acp-order20-'));
  t.after(()=>{if(dirname(root)===resolve(tmpdir())) rmSync(root,{recursive:true,force:true});});
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd:root,windowsHide:true,encoding:'utf8',
      env:{...process.env,GIT_AUTHOR_DATE:new Date(now-hour).toISOString(),GIT_COMMITTER_DATE:new Date(now-hour).toISOString()}});
  const write=(file,body)=>{const path=join(root,file);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,body);};
  const commit=(...files)=>{git('add','--',...files);git('commit','-qm','fixture','--',...files);};
  git('init','-q','-b','dev');
  write(log,order);write(card,'# Worker card\nUse sealed tests.\n');write(handback,cover+'\nConsolidated notes.\n');
  commit(log,card,handback);
  return {root,git,write,commit};
}
test('dev time uses local time, changelog alone never covers a rule and consolidation expires at 24h',t=>{
  const {root,write,commit}=fixture(t);
  assert.equal(orderStatus(root,now),'ACP dev 2026-12-13 18:30 local time | dirty 0 | uncovered '+id+' | consolidate by 2026-12-14 18:30');
  write('unrelated.txt','changed');commit('unrelated.txt');
  assert.match(orderStatus(root,now+22*hour),/consolidate by 2026-12-14 18:30/);
  assert.match(orderStatus(root,now+23*hour),/uncovered 2026-12-13-1633 .*consolidate DUE/);
  write(card,'# Title\n'+cover+'\n');
  assert.match(orderStatus(root,now),/uncovered 2026-12-13-1633/);
  write(card,'Use one independent check per rule.\n'+cover);
  assert.match(orderStatus(root,now),/dirty 1 WORKER-CARD .*uncovered none/);
  unlinkSync(join(root,card));
  assert.match(orderStatus(root,now),/uncovered 2026-12-13-1633/);
});
test('dirty counts include staged, unstaged, untracked and deleted rules, deduplicate mixed edits and omit generated state',t=>{
  const {root,git,write}=fixture(t);
  write('AGENTS.md','staged');git('add','--','AGENTS.md');write('AGENTS.md','mixed');
  write(card,'unstaged');write(docs+'leads/628.md','new charter');unlinkSync(join(root,handback));
  write(dev+'DISPATCH-BOARD-NOW.md','generated');write(dev+'lanes/633.json','{}');
  const result=orderStatus(root,now);
  assert.match(result,/dirty 4 /);
  assert.match(result,/HANDBACK-NOTES/);
  for (const name of ['AGENTS','WORKER-CARD','leads/628']) assert.ok(result.includes(name));
  assert.doesNotMatch(result,/DISPATCH|lanes\/633/);
});
test('a stale untracked tool keeps its first observation through publish and re-edit, then clears on commit',t=>{
  const {root,write,commit}=fixture(t);
  const tool='scripts/codex-acp/New Decision.mjs';
  write(dev+'lanes.bootstrap.json','{}');
  write(tool,'// rule');utimesSync(join(root,tool),new Date(now),new Date(now-hour));
  const sample={board:currentBoard(join(root,dev),now),notes:[],questions:'## Open\nNone.\n',checkpoint:'DELIVERY 60m',resources:'RAM ?'};
  const round=(at,previous={})=>{
    const data=orderSnapshot(root,at,undefined,previous.acpSince);
    const result=render({...sample,now:at,previous,data});
    return decode(Buffer.from(JSON.stringify(result)).toString('base64'),previous,at);
  };
  const first=round(now);
  assert.match(first.report,/^ACP dev .*dirty 1 New\?Decision.mjs 60m MISS/m);
  write(tool,'// additional edit');utimesSync(join(root,tool),new Date(now),new Date(now));
  const second=round(now+60000,first.state);
  assert.match(second.report,/^ACP dev .*dirty 1 New\?Decision.mjs 61m MISS/m);
  commit(tool);
  const third=round(now+120000,second.state);
  assert.match(third.report,/^ACP dev .*dirty 0 \|/m);
  assert.deepEqual(third.state.acpSince,{});
});
test('active card budgets count exact on-disk bytes, including UTF-8 and local edits',t=>{
  const {root,write}=fixture(t),coordinator=docs+'COORDINATOR-START.md';
  write(coordinator,'Ж'.repeat(4000));
  write(card,'A'.repeat(5000));
  write(docs+'LESSONS.md','B'.repeat(8000));
  assert.doesNotMatch(orderStatus(root,now),/OVER BUDGET/);
  write(coordinator,'Ж'.repeat(4000)+'x');
  write(card,'A'.repeat(5000)+'\r\n');
  assert.match(orderStatus(root,now),/OVER BUDGET COORDINATOR-START 8001\/8000 B, WORKER-CARD 5002\/5000 B$/);
  write(docs+'LESSONS.md','B'.repeat(8001));
  assert.match(orderStatus(root,now),/LESSONS 8001\/8000 B$/);
  write(docs+'LESSONS.md','B');
  write(coordinator,'Short');
  assert.match(orderStatus(root,now),/OVER BUDGET WORKER-CARD 5002\/5000 B$/);
});
test('multiple IDs, newer unmarked owner decisions and ordinary recommendations stay distinct',()=>{
  const text='## Open\n2026-12-13 19:05 local time | Owner decision pending\n## Answered\n'+
    '<!-- acp-order:2026-12-13-1352, '+id+' 2026-12-13-1725 -->\n'+
    '### 2026-12-13-TITLE · 18:22 local time owner decision\nYes\n'+
    '### 2026-12-13-NEXT · 18:23 local time\nAsked in chat, awaiting owner.\n'+
    '2026-12-13 18:24 local time | Order 21 | Owner’s direct instruction';
  assert.deepEqual(orderGaps(text,['# Rules\n<!-- acp-covers:2026-12-13-1352 2026-12-13-1725, '+id+' -->\nFollow this instruction.']),
    ['2026-12-13-1822*','2026-12-13-1824*']);
});
// One board row per app lane id (a lane id may carry several branches) plus the engine row.
const engineRow='9326';
const expectedRows=()=>[...new Set(appLanes.map(branch=>branch.split('-')[0])),engineRow].sort();
const assertLaneRows=board=>assert.deepEqual(Object.keys(boardRows(board)).sort(),expectedRows());
test('fresh runtime has one closed row per app lane plus the engine and mandatory ACP line survives repeat, overflow and publisher decode',t=>{
  const {root,write}=fixture(t);
  write(dev+'lanes.bootstrap.json','{}');
  const board=currentBoard(join(root,dev),now);
  assert.ok(expectedRows().length>1 && !appLanes.some(branch=>branch.split('-')[0]===engineRow));
  assertLaneRows(board);
  assert.doesNotMatch(board,/\| Yes \|/);
  const acp=orderStatus(root,now);
  const sample={now,board,data:{acp},notes:[],questions:'## Open\nNone.\n',checkpoint:'DELIVERY 60m',resources:'RAM ?'};
  const first=render(sample);
  const pipe=Buffer.from(JSON.stringify(first)).toString('base64');
  assert.ok(decode(pipe,{},now).report.includes(acp));
  const extraStart=Math.max(...Object.keys(first.state.rows).map(Number))+1;
  const many=board+Array.from({length:120},(_,i)=>'| '+(i+extraStart)+' | status |').join('\n');
  const next=render({...sample,now:now+1,previous:first.state,board:many});
  assert.equal(next.report.split('\n').filter(line=>line===acp).length,1);
  assert.ok(next.report.trim().split('\n').length<=40);
  assert.ok(next.report.includes((extraStart+119)+' | status'));
});
test('the lane-row check fails on a missing, a duplicate or an extra lane row',t=>{
  const {root,write}=fixture(t);
  write(dev+'lanes.bootstrap.json','{}');
  const board=currentBoard(join(root,dev),now);
  assertLaneRows(board);
  const lines=board.split('\n'),first=expectedRows()[0],row=lines.find(line=>line.startsWith('| ['+first+']('));
  assert.ok(row);
  assert.throws(()=>assertLaneRows(lines.filter(line=>line!==row).join('\n')),assert.AssertionError);
  assert.throws(()=>assertLaneRows(board+row+'\n'),/Duplicate lane/);
  const extra=row.replace('['+first+']','[999]').replace('/'+first+'.md','/999.md');
  assert.throws(()=>assertLaneRows(board+extra+'\n'),assert.AssertionError);
});
