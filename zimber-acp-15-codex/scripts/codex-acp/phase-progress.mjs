// Order 21. Only the canonical app registry, local refs and phase metadata.
import {execFileSync} from 'node:child_process';
import {frameworkFile} from './layout.mjs';
import {openSync,readSync,closeSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {appLanes,engine} from './delivery-alarm.mjs';
import {homeArrival} from './landing-time.mjs';
const {readCard,homeOf}=createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'));
// The branch a lane lands into: its card's home, else dev (no card, no home).
const homeFor=(root,id)=>{try {return homeOf(readCard(root,id));} catch {return 'dev';}};

export const limits={app:5,sidea:2,sideb:2};
export function parseLandingOrder(text) {
  const section=/^<!-- acp-merge-order -->\s*$([\s\S]*?)^<!-- \/acp-merge-order -->\s*$/m.exec(text)?.[1]??'';
  return [...section.matchAll(/^\|[ \t]*(\d+)[ \t]*\|[ \t]*(\d+)[ \t]*\|/gm)]
    .sort((a,b)=>Number(a[1])-Number(b[1])).map(m=>m[2]);
}
function readOrder() {
  try {
    return parseLandingOrder(readFileSync(new URL('../../.planning/workstreams/dev/DISPATCH-BOARD.md',import.meta.url),'utf8'));
  } catch { return []; } // Report every missing phase if the queue is unavailable.
}
export const landingOrder=readOrder();
export const appIds=[...new Set(appLanes.map(b=>b.split('-')[0]))];
const clean=s=>s.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').trim();
const git=(cwd,...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',
  windowsHide:true,timeout:5000,maxBuffer:2**21,stdio:['ignore','pipe','pipe']}).trimEnd();

export function planCounts(id,files,history='',tracker='',held=()=>false) {
  const plans=new Set(),done=new Set(),active=new Set();
  for (const file of files) {
    const m=/^(\d+)-(\d+[a-z]*)-(PLAN|PROGRESS|SUMMARY)\.md$/i.exec(file);
    if (m?.[1]===id) ({PLAN:plans,PROGRESS:active,SUMMARY:done})[m[3].toUpperCase()].add(m[2].toLowerCase());
  }
  if (!plans.size) return;
  for (const [,phase,num] of history.matchAll(/^(?:fix|feat|test|refactor|perf|build|chore|hotfix)\((\d+)-(\d+[a-z]*)\b[^)]*\)!?:/gim))
    if (phase===id) active.add(num.toLowerCase());
  const started=[],todo=[],deferred=[];
  for (const n of [...plans].sort()) {
    if (done.has(n)) continue;
    const hold=held(n);
    const checked=tracker.split(/\r?\n/).some(line=>line.startsWith('| '+id+'-')&&
      line.split('|')[4]?.trim()==='IN PROGRESS'&&line.split('|')[2]?.trim()===id+'-'+n);
    // A generic phase card can make the tracker mark a release-only checklist
    // in progress. Require plan-specific evidence before crediting that work.
    (active.has(n)||(!hold&&checked)?started:todo).push(n);
    if (hold) deferred.push(n+' '+hold);
  }
  const left=started.length+todo.length;
  return {total:plans.size,done:plans.size-left,left,started,todo,deferred};
}

function header(path) {
  const buffer=Buffer.alloc(1024),fd=openSync(path,'r');
  try {return buffer.toString('utf8',0,readSync(fd,buffer));} finally {closeSync(fd);}
}
function metadata(root,{id,tree,head,home='dev'},tracker) {
  // Only inspect the worktree Git associated with this registered ref.
  if (!tree||!/^acp-lane-(?!501$)\d+$/i.test(basename(tree))) return;
  const dir=resolve(tree,'.planning/phases');
  if (realpathSync.native(dir)!==dir) return;
  const folders=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isDirectory()&&f.name.startsWith(id+'-'));
  if (folders.length!==1) return;
  const phase=join(dir,folders[0].name);
  const files=readdirSync(phase,{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name);
  const history=git(root,'log','--format=%s','--no-merges','--first-parent','--fixed-strings','--grep=('+id+'-',
    'refs/heads/'+home+'..'+head,'--');
  return planCounts(id,files,history,tracker,n=>{
    const text=header(join(phase,id+'-'+n+'-PLAN.md'));
    if (/^executor:.*\brelease\b/im.test(text)) return 'release';
    if (/^executor:\s*(?:the )?owner\b/im.test(text)) return 'owner';
  });
}

export function blocker(status,head,landed=[],charter='') {
  if (!status) return 'unknown (no status)';
  if (!head.startsWith(status.sha)) return 'unknown (status behind HEAD)';
  if (status.mergeReady) return 'none (ready)';
  const {state,next,tests}=status;
  let text=clean(status.blocker);
  if (landed.some(id=>new RegExp('^Landing depends on '+id+'[. ]*$','i').test(text))) text='';
  if (/^full gates on hold pending landing order/i.test(text)) text='Full gates pending. '+next;
  if (/^(?:none|unknown|n\/a|release only|owner only)[. ]*$/i.test(text)) text='';
  const typed=/\b(?:tsc|typescript|typecheck)\b[^.\n]{0,40}\b(?:pass(?:ed)?|green|exit 0)\b/i.test(state+' '+tests)&&
    !/\b(?:tsc|typescript|typecheck)\b[^.\n]{0,30}\b(?:predates|before|failed|stale)\b/i.test(state+' '+tests);
  const reconcile=/\bReconcile ([A-Za-z0-9 ,_-]+)\./i.exec(next)?.[1];
  if (typed&&reconcile?.includes(',')&&/affected full (?:configs|suites)/i.test(text)) {
    text=reconcile.split(',').length+' affected suites'+(/next build/i.test(text+' '+next)?', isolated Next build':'')+
      (/\bUI\b/i.test(text+' '+next)?', signed-in UI':'')+' pending';
  }
  if (!text&&/\b(?:TSC|typecheck|typescript)\b/i.test(state+' '+next)&&
      /(?:staged only|awaiting|pending|predates)/i.test(state+' '+tests))
    text=(typed?'':'TypeScript, ')+'full suites/build and signed-in UI pending';
  if (!text) text=next.split(/(?<=\.)\s+/).find(s=>/\b(?:full build|full suites|signed-in UI|final tests until|await main|pending full)\b/i.test(s))??'';
  if (/final tests until/i.test(text)&&/outstanding[^.]*\bbuild\b[^.]*signed-in/i.test(charter))
    text+=' Build and signed-in UI due.';
  if (!text&&/full (?:lane )?(?:tests|gates)/i.test(next)) text=next.match(/full (?:lane )?(?:tests|gates).*/i)[0];
  if (!text) return 'unknown';
  return text.length>144?text.slice(0,141)+'…':text;
}

// A lane can have a summary awaiting acceptance and a held plan without a
// PLAN file. Only a complete, internally consistent breakdown at the same
// commit can override file counts. Preserve prior evidence of built work.
export function reportedPlans({id,head,plans},status) {
  if (!plans||status?.lane!==id||!/^[a-f0-9]{7,40}$/.test(status.sha)||!head.startsWith(status.sha)) return plans;
  const match=/^(\d+) (\d+)\/(\d+) finished, (\d+) left, ([^.]+)\./i.exec(status.state);
  if (!match||match[1]!==id) return plans;
  const done=Number(match[2]),total=Number(match[3]),left=Number(match[4]);
  if (total<plans.total||done+left!==total||done>plans.done) return plans;
  const started=[],todo=[],deferred=[],seen=new Set();
  for (const part of match[5].split(/,\s*/)) {
    const item=/^(\d{2,}[a-z]*) (active|unstarted)( and held)?$/i.exec(part);
    if (!item||seen.has(item[1])) return plans;
    seen.add(item[1]);
    (item[2].toLowerCase()==='active'?started:todo).push(item[1]);
    if (item[3]) deferred.push(item[1]+' held');
  }
  if (seen.size!==left||[...plans.started,...plans.todo].some(n=>!seen.has(n))) return plans;
  return {done,total,left,started,todo,deferred};
}

// A lane can advance through dev and prepare a separate test run. Require
// the original merge in dev's reflog and in the new tip's own history.
function testFollowup(root,{id,head,home='dev'},status) {
  const prior=status?.landedCandidate;
  const full=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
  if (!prior||status.lane!==id||status.sha!==head||status.mergeReady!==false||
      !full(prior.sha)||prior.sha!==prior.candidateSha||!full(prior.mergeSha)||prior.mergeSha!==status.mergeSha) return;
  try {
    const arrival=homeArrival(root,prior.sha,home);
    if (arrival?.commit!==prior.mergeSha||
        !git(root,'show','-s','--format=%P',prior.mergeSha,'--').split(' ').slice(1).includes(prior.sha)) return;
    git(root,'merge-base','--is-ancestor',prior.mergeSha,head);
    // Check every unmerged commit, including merge resolutions and both sides of renames.
    const paths=git(root,'log','--format=','--name-only','-z','--no-renames','--diff-merges=first-parent',
      'refs/heads/'+home+'..'+head,'--').split('\0').filter(Boolean);
    if (!paths.length||!paths.every(path=>/^scripts\/e2e-autotest\/|(?:^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path))) return;
    let firstReadyAt;
    if (full(prior.firstReadySha)) try {
      git(root,'merge-base','--is-ancestor',prior.firstReadySha,prior.sha);
      firstReadyAt=prior.firstReadyAt;
    } catch { /* Missing readiness cannot erase a verified landing. */ }
    return {arrival,firstReadyAt};
  } catch { /* Incomplete proof leaves the lane open. */ }
}

export function appProgress(root,statuses={},branches=appLanes) {
  const rows=[],missing=[],landed=[],landedHeads={};
  let tracker='';
  try {tracker=readFileSync(join(root,'.planning/PLAN-TRACKER.md'),'utf8').split(/^## Side project A/m)[0];} catch {}
  try {
    const refs=branches.map(b=>'refs/heads/'+b);
    const tips=new Map(git(root,'for-each-ref','--format=%(refname)%09%(objectname)%09%(worktreepath)',...refs)
      .split(/\r?\n/).map(line=>{const [key,head,tree]=line.split('\t');return [key,{head,tree}];}));
    const mergedBy=new Map();
    const isMerged=(home,ref)=>{
      if (!mergedBy.has(home)) mergedBy.set(home,new Set(git(root,'for-each-ref','--merged=refs/heads/'+home,'--format=%(refname)',...refs).split(/\r?\n/)));
      return mergedBy.get(home).has(ref);
    };
    const seen=new Set();
    for (const branch of branches) {
      const id=branch.split('-')[0],ref='refs/heads/'+branch;
      if (!/^\d+$/.test(id)||seen.has(id)) continue;
      seen.add(id);
      const home=homeFor(root,id);
      if (isMerged(home,ref)) {landed.push(id);landedHeads[id]=tips.get(ref)?.head;continue;}
      const tip=tips.get(ref);
      if (!tip) {missing.push(id);continue;}
      rows.push({id,...tip,home,followup:testFollowup(root,{id,...tip,home},statuses[id])});
    }
  } catch {return {rows:[],missing:['refs']};}
  let built=false;
  for (const row of rows) {
    try {row.plans=metadata(root,row,tracker);} catch { /* unknown counts never imply complete */ }
    if (row.followup||!row.plans||row.plans.done>0) built=true;
    row.plans=reportedPlans(row,statuses[row.id]);
    let charter='';
    if (/final tests until/i.test(statuses[row.id]?.next??'')) {
      try {charter=header(join(root,'.planning/codex/leads',row.id+'.md'));} catch {}
    }
    row.blocker=blocker(statuses[row.id],row.head,landed,charter);
  }
  const priority=id=>landingOrder.includes(id)?landingOrder.indexOf(id):landingOrder.length;
  rows.sort((a,b)=>priority(a.id)-priority(b.id));
  return {rows,missing,open:missing.length?undefined:rows.filter(r=>!r.followup).length,
    built,landed,landedHeads,
    freeze:rows.filter(r=>statuses[r.id]?.docFreeze===true).map(r=>r.id)};
}

function list(ids) {return ids.length>10?ids.length+' plans':ids.join(',')||'-';}
// 9326 lands against the engine dev branch, independently of the app count.
// A missing ref or unavailable repository is never proof of a landing.
export function engineLanded([cwd,branches]=engine) {
  const ref='refs/heads/example/engine-branch-a';
  if (!branches.includes('example/engine-branch-a')) return false;
  try {return git(cwd,'for-each-ref','--merged=refs/heads/dev','--format=%(refname)',ref)===ref;}
  catch {return false;}
}
export function phaseLines(inventory) {
  const {open,rows=[],missing=['refs']}=inventory??{};
  const queue=inventory?.queue??landingOrder.filter(id=>rows.some(r=>r.id===id&&!r.followup));
  const reason=open===undefined?'unknown':open>=limits.app?'limit':inventory.built?'delivery first':'check gates';
  const title='APP WIP '+(open??'?')+'/'+limits.app+(missing.length?' unknown '+missing.join(','):'')+
    (reason==='check gates'?' | new phases by coordinator only, check gates':' | new phases paused ('+reason+')')+
    ' | continue active plans'+
    ' | land '+(queue.join('→')||'—')+', skip blocked | done/total, left, IP, new=not started, merge blocker'+
    (inventory?.freeze?.length?' | DOC FREEZE '+inventory.freeze.join(','):'');
  return [title,...rows.map(({id,plans:p,blocker,followup,head})=>id+' '+(followup?
    'test-only '+head.slice(0,10)+' unmerged':!p?'?/? left ? IP ? new ?':
    p.done+'/'+p.total+' left '+p.left+' IP '+list(p.started)+' new '+list(p.todo)+
    (p.deferred.length?' (blocked: '+p.deferred.join(', ')+')':''))+' | '+blocker)];
}
