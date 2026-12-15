import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {appProgress,blocker,phaseLines,planCounts,reportedPlans} from './phase-progress.mjs';
import {render,start,hour} from './round-report.mjs';
import {devArrival} from './landing-time.mjs';

test('only unique plan IDs count; no credit for extra summary, side project A, phase-only card, planning or release notes',()=>{
  const files=['01-PLAN','01-SUMMARY','01-PROGRESS','02-PLAN','02-SUMMARY','03-PLAN','04-SUMMARY','01-PLAN','PROGRESS'];
  const plans=planCounts('629',[...files.map(f=>'629-'+f+'.md'),'9326-02-PLAN.md'],
    'docs(629-03): verification notes\nplan(629-03): revise',
    '| 629-test | 629-03 | title | IN PROGRESS |',()=> 'release');
  assert.deepEqual(plans,{done:2,total:3,left:1,started:[],todo:['03'],deferred:['03 release']});
  assert.equal(planCounts('627',['627-04-SUMMARY.md']),undefined);
  const completed=planCounts('627',['627-01-PLAN.md','627-01-SUMMARY.md','627-04-SUMMARY.md']);
  assert.equal(completed.left,0);
  assert.equal(completed.done,completed.total);
});
test('complete lane breakdown on the exact tip includes held plans and supersedes a premature summary',()=>{
  const row={id:'633',head:'b1236c324ed',plans:{done:1,total:1,left:0,started:[],todo:[],deferred:[]}};
  const card={lane:'633',sha:'b1236c324e',state:'633 0/2 finished, 2 left, 01 active, 02 unstarted and held. Private prep.'};
  assert.deepEqual(reportedPlans(row,card),{done:0,total:2,left:2,started:['01'],todo:['02'],deferred:['02 held']});
  for(const changed of [{sha:'b1236c324a'},{lane:'627'},{state:card.state.replace('2 left','1 left')},
    {state:card.state.replace('02','01')},{state:'633 0/2 finished, 2 left, 01 active.'}])
    assert.equal(reportedPlans(row,{...card,...changed}),row.plans);
});
test('partial plans use progress, implementation commits or the specific tracker row, never unrelated phases',()=>{
  const files=['01a-PLAN','01a-PROGRESS','01b-PLAN','02-PLAN','03-PLAN','04-PLAN'].map(f=>'625-'+f+'.md');
  const plans=planCounts('625',files,'fix(625-01b): implementation\ndocs(625-03): review',
    '| 625-test | 625-02 | title | IN PROGRESS |\n| 625-test | 625-04 | title | PLANNED AND CHECKED |');
  assert.deepEqual(plans.started,['01a','01b','02']);
  assert.deepEqual(plans.todo,['03','04']);
  const later=planCounts('631',['03b-PLAN','03c-PLAN','03d-PLAN','04-PLAN','03c-PROGRESS'].map(f=>'631-'+f+'.md'),
    'feat(631-03b): one\nplan(631-03d): docs');
  assert.deepEqual(later.started,['03b','03c']);
  assert.deepEqual(later.todo,['03d','04']);
});
test('new registered branch is active until it lands even with zero plans left, missing refs stay unknown',t=>{
  const base=mkdtempSync(join(tmpdir(),'acp-progress-'));
  t.after(()=>{if(dirname(base)===resolve(tmpdir())) rmSync(base,{recursive:true,force:true});});
  const cwd=join(base,'acp-lane-777'),branch='717-topic';
  mkdirSync(cwd);
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Fixture',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim();
  git('init','-q','-b','dev');
  git('commit','--allow-empty','-qm','fixture');
  git('branch',branch);git('symbolic-ref','HEAD','refs/heads/'+branch);
  const phase='.planning/phases/717-topic';
  mkdirSync(join(cwd,phase),{recursive:true});
  for (const suffix of ['PLAN','SUMMARY']) writeFileSync(join(cwd,phase,'717-01-'+suffix+'.md'),'sample');
  git('add','--',phase);git('commit','-qm','feat(717-01): sample');
  const registry=[branch,branch];
  const info=appProgress(cwd,{},registry);
  assert.equal(info.open,1);
  assert.match(phaseLines(info)[1],/717 1\/1 left 0 .*unknown/);
  assert.match(phaseLines(info)[0],/delivery first/);
  const status={'717':{sha:git('rev-parse','HEAD'),mergeReady:true,docFreeze:true}};
  assert.match(phaseLines(appProgress(cwd,status,registry))[0],/DOC FREEZE 717/);
  git('update-ref','refs/heads/dev',status['717'].sha);
  const merged=appProgress(cwd,status,registry);
  assert.equal(merged.open,0);
  const tip=merged.landedHeads['717'];
  assert.equal(tip,status['717'].sha);
  assert.deepEqual(devArrival(cwd,tip),{commit:tip,at:Number(git('reflog','show','-1','--date=unix',
    '--format=%gD','dev').match(/\d+/)[0])*1000});
  assert.equal(appProgress(cwd,{},['718-missing']).open,undefined);
});
test('blocker uses matching evidence, separates release-only work and does not repeat outdated landing dependency',()=>{
  const row={sha:'aaa',state:'TSC staged only',blocker:'',next:'',tests:'',mergeReady:false};
  assert.match(blocker(row,'aaa'),/TypeScript.*UI/);
  assert.match(blocker(row,'bbb'),/unknown/);
  assert.equal(blocker({...row,mergeReady:true,blocker:'Release only'},'aaa'),'none (ready)');
  assert.match(blocker({...row,state:'',blocker:'Landing depends on 628',next:'Full lane tests and UI pending'},'aaa',['628']),/^Full lane tests/);
  assert.match(blocker({...row,tests:'TypeScript 10240 exit 0',blocker:'UI, saved TypeScript, affected full configs',
    next:'Reconcile Agent, KB, Chat. Next build alone.'},'aaa'),/^3 affected suites, isolated Next build, signed-in UI pending/);
  assert.match(blocker({...row,state:'END',next:'Parked. No new final tests until main releases.'},'aaa',[],
    'Complete outstanding KB, build and Blueprints, then verify signed-in readers.'),/until main releases. Build and signed-in UI due/);
});
test('WIP is unconditional, includes every overflow phase and leaves space for changed rows and questions',()=>{
  assert.match(phaseLines({open:4,rows:[],missing:[]})[0],/coordinator only.*continue active plans/);
  const rows=Array.from({length:75},(_,n)=>({id:String(700+n),blocker:'hold '+n}));
  const sample={now:start+hour,board:'# NOW\n| 627 | status |\n',notes:['note'],questions:'## Open\nquestion',
    checkpoint:'DELIVERY 60m',resources:'RAM',data:{phases:{open:75,rows,missing:[]}}};
  const first=render(sample);
  const next=render({...sample,previous:first.state});
  for (const {report} of [first,next]) {
    assert.ok(report.trim().split('\n').length<=40);
    assert.match(report,/APP WIP 75\/5 .*paused.*continue active plans/);
    for (const row of rows) assert.ok(report.includes(row.id+' ?/? left ?'));
  }
  assert.match(first.report,/OWNER question/);
  assert.match(first.report,/627 \| status/);
});
