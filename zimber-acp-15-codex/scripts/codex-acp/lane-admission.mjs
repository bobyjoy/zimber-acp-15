// Order 19. Read local commit trees only. Full-run and landing check zero.
import {spawnSync} from 'node:child_process';
import {frameworkFile} from './layout.mjs';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {appLanes,engine} from './delivery-alarm.mjs';
const {cards,homeOf}=createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'));

const script=fileURLToPath(import.meta.url), root=resolve(dirname(script),'../..');
// acp.34: a lane id shared by two branches (633-example-lane, 633-02-example-slot) used to
// resolve silently to the last one. Key each branch by its lane id only when that id is unique, else by
// the full branch name; the CLI takes a lane id or a full branch name and refuses an ambiguous id.
export function laneKeys(lanes) {
  const count=new Map();
  for (const b of lanes) count.set(b.split('-')[0],(count.get(b.split('-')[0])??0)+1);
  return lanes.map(b=>[count.get(b.split('-')[0])>1?b:b.split('-')[0],b]);
}
export function resolveLane(arg,lanes=appLanes) {
  if (lanes.includes(arg)) return arg;
  const hits=lanes.filter(b=>b.split('-')[0]===arg);
  if (hits.length>1) throw Error('Ambiguous lane '+arg+': name the branch, one of '+hits.join(', '));
  return hits[0];
}
const sources=new Map(laneKeys(appLanes).map(([key,branch])=>[key,[root,branch]]));
sources.set('9326',[engine[0],engine[1][0]]);
export const reportSources=()=>new Map(sources);
const hash=/^[a-f0-9]{40}$/;
function run(cwd,args,env=process.env,until=Infinity) {
  const timeout=Math.min(15000,until-Date.now());
  if (!(timeout>0)) throw Error('Lane report deadline');
  const result=spawnSync('git',['--no-optional-locks','--no-replace-objects',...args],{cwd,
    env:{...env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},windowsHide:true,timeout,
    encoding:'utf8',maxBuffer:12*1024*1024});
  if (result.error||!(result.status===0||args[0]==='merge-tree'&&result.status===1)) throw Error('Git unavailable');
  return result;
}
function git(cwd,...args) { return run(cwd,args).stdout.trim(); }
function timedGit(cwd,until,...args) { return run(cwd,args,undefined,until).stdout.trim(); }
// The branch a lane lands into: the home of the card in cwd's lane cards whose branch
// is this branch, else the card of the branch's leading lane id that names no branch, else dev. The callers pass the main checkout, where the cards live.
export function laneHome(cwd,branch,all=cards(cwd)) {
  return homeOf(all.find(card=>card.branch===branch)??all.find(card=>card.branch===undefined&&card.lane===String(branch).split('-')[0]));
}
// dev here is the home's tip: dev unless the lane's card names a home.
function tips(cwd,branch,home='dev',until) {
  const [dev,head]=timedGit(cwd,until,'rev-parse','refs/heads/'+home,'refs/heads/'+branch).split(/\r?\n/);
  if (!hash.test(head)||!hash.test(dev)) throw Error('Missing local ref');
  return {head,dev};
}
// Keep unknown scripts relevant. A mixed commit or a reverted app edit still
// counts for catch-up. Resolve overlaps even when a framework update is exempt.
const dirs=['.planning','Claude in','Claude out','Codex in','Codex out',
  'scripts/framework','scripts/codex-acp'];
const files=['AGENTS.md','scripts/check-collaboration-inbox.js','scripts/codex-collaboration-monitor.js',
  // A standalone verification script and its unit test (the source project's names were project-specific; list your own).
  // Full sweeps still key both files via the entire Git tree.
  'scripts/standalone-check.mts','scripts/__tests__/standalone-check.test.mts',
  '.claude/get-shit-done/VERSION'];
// Framework prose (catch-up rule 2): no app code or product test reads it by path
// (one tracked-text census greps it as it greps .planning). Exact case, any depth,
// as the glob pathspec matches. Settings and scripts under .claude/ and
// every other file there stay app inputs.
const prose=['.claude/get-shit-done','.claude/agents','.claude/commands'];
// Hook scripts run beside the coding session. No app code and no product test reads one (measured: one
// such commit on dev refused the landing's app build). settings.json, which a product test reads, still counts.
const hookKinds=['js','cjs','mjs'], hookFile=/^\.claude\/hooks\/.+\.(?:js|cjs|mjs)$/;
const records=[...dirs.map(dir=>':(top,exclude,glob)'+dir+'/**'),
  ...prose.map(dir=>':(top,exclude,glob)'+dir+'/**/*.md'),
  ...hookKinds.map(kind=>':(top,exclude,glob).claude/hooks/**/*.'+kind),
  ...files.map(file=>':(top,exclude,literal)'+file)];

// The Check 0 record set itself, the same lists as the pathspecs above. Tests are
// not records: appInput exempts them from the app version only.
export function isRecord(file) {
  return files.includes(file)||dirs.some(dir=>file.startsWith(dir+'/'))||
    prose.some(dir=>file.startsWith(dir+'/')&&file.endsWith('.md'))||hookFile.test(file);
}

// Use paths, modes and blob IDs, independent of commit ancestry or timestamps.
// Runtime scripts and configuration remain inputs unless explicitly excluded.
export function appInput(file) {
  return !isRecord(file)&&
    !/^(?:scripts\/(?:e2e-autotest|__tests__)|\.review-artifacts)\//.test(file)&&
    !/(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
}
export function appVersion(cwd,sha) {
  if (!hash.test(sha)) throw Error('Expected full commit');
  const tree=execTree(cwd,sha);
  const digest=createHash('sha256');
  for (const row of tree.split('\0')) {
    if (row&&appInput(row.slice(row.indexOf('\t')+1))) digest.update(row).update('\0');
  }
  return digest.digest('hex');
}
function execTree(cwd,sha) {
  const result=spawnSync('git',['--no-replace-objects','ls-tree','-r','-z',sha],{
    cwd,encoding:'utf8',timeout:15000,maxBuffer:64*1024*1024,windowsHide:true});
  if (result.status!==0||!result.stdout) throw Error('Cannot identify app inputs');
  return result.stdout;
}
function count(cwd,head,dev,until) {
  const value=timedGit(cwd,until,'rev-list','--full-history','--count',head+'..'+dev,'--',...records);
  if (!/^\d+$/.test(value)) throw Error('Missing count');
  return Number(value);
}
function stable(cwd,branch,head,dev,home,until) {
  const current=tips(cwd,branch,home,until);
  if (head!==current.head||dev!==current.dev) throw Error('Refs moved during check');
}
export function admission(cwd,branch,sha,home=laneHome(cwd,branch)) {
  if (!/^[a-f0-9]{7,40}$/.test(sha)) throw Error('Supply tested commit SHA');
  const {head,dev}=tips(cwd,branch,home);
  const tested=git(cwd,'rev-parse','--verify',sha+'^{commit}');
  const behind=count(cwd,tested,dev);
  stable(cwd,branch,head,dev,home);
  return {head,dev,tested,behind,ok:tested===head&&behind===0};
}
function changed(cwd,base,tip,until) {
  return run(cwd,['diff','--no-ext-diff','--no-renames','--name-only','-z',base,tip,'--'],undefined,until).stdout.split('\0').filter(Boolean);
}
function conflicts(cwd,head,dev,until) {
  const objects=timedGit(cwd,until,'rev-parse','--path-format=absolute','--git-path','objects');
  const scratch=mkdtempSync(join(tmpdir(),'acp-merge-'));
  try {
    const {status,stdout}=run(cwd,['merge-tree','--write-tree','--name-only','--no-messages','-z',head,dev],
      {...process.env,GIT_OBJECT_DIRECTORY:scratch,GIT_ALTERNATE_OBJECT_DIRECTORIES:objects,
        GIT_INDEX_FILE:join(scratch,'index')},until);
    const [tree,...paths]=stdout.split('\0').filter(Boolean);
    if (!hash.test(tree)||(status===0)!==(paths.length===0)) throw Error('Uncertain merge');
    return [...new Set(paths)];
  } finally {
    if (dirname(scratch)===resolve(tmpdir())) rmSync(scratch,{recursive:true,force:true});
  }
}
export function inspectLane(cwd,branch,home=laneHome(cwd,branch)) {
  return inspect(cwd,branch,home,Infinity);
}
// A worker can finish well before its peers. Recheck all its tips together
// at collection time, without paying for a second per-lane history walk.
export function reportRefs(cwd,until) {
  const raw=timedGit(cwd,until,'for-each-ref','--format=%(refname:strip=2)%09%(objectname)','refs/heads/');
  return new Map(raw.split(/\r?\n/).map(line=>line.split('\t')));
}
// Only the reporter can reuse a previous path-filtered count. Admission and
// direct inspection always count afresh. Never reuse a conflict decision.
export function reportLane(cwd,branch,home,until,prior) {
  const cache={prior};
  const result=inspect(cwd,branch,home,until,cache);
  return {...result,home,cache:cache.next};
}
function inspect(cwd,branch,home,until,cache) {
  const {head,dev}=tips(cwd,branch,home,until);
  const fingerprint=n=>createHash('sha256').update(JSON.stringify([cwd,branch,home,head,dev,records,n])).digest('base64');
  const [saved,key]=Array.isArray(cache?.prior)?cache.prior:[];
  const behind=Number.isSafeInteger(saved)&&saved>=0&&key===fingerprint(saved)?saved:count(cwd,head,dev,until);
  if (cache) cache.next=[behind,fingerprint(behind)];
  const base=timedGit(cwd,until,'merge-base','--all',head,dev);
  if (!hash.test(base)) throw Error('Ambiguous merge base');
  // An ancestor cannot overlap or conflict with its descendant.
  const ancestor=cache&&(base===head||base===dev);
  const shared=new Set(ancestor?[]:changed(cwd,base,dev,until));
  const overlap=ancestor?[]:changed(cwd,base,head,until).filter(path=>shared.has(path));
  // A planning conflict can require resolution even when tests remain valid.
  const paths=!ancestor&&(behind||overlap.length)?conflicts(cwd,head,dev,until):[];
  stable(cwd,branch,head,dev,home,until);
  return {head,dev,behind,overlap,conflicts:paths};
}

export function laneReport(mapping=sources,inspect=inspectLane) {
  const summaries=[],files={},details=['## Order 19 · committed paths since merge base',''];
  const catalogs=new Map();
  for (const [lane,[cwd,branch]] of mapping) {
    try {
      if (!catalogs.has(cwd)) catalogs.set(cwd,cards(cwd));
      const home=laneHome(cwd,branch,catalogs.get(cwd));
      const {head,dev,behind,overlap,conflicts}=inspect(cwd,branch,home,lane);
      files[lane]=conflicts;
      summaries.push(lane+'='+behind+(behind>150?'!':'')+'/'+overlap.length+'/'+conflicts.length);
      details.push('### '+lane+' · '+head.slice(0,10)+' vs '+home+' '+dev.slice(0,10)+' · behind '+behind+
        (behind>150?' (>150)':'')+' · '+(behind?'catch up before full tests':'current on '+home+' code'),'');
      for (const [kind,list] of [['Overlapping paths',overlap],['Merge conflicts',conflicts]]) {
        details.push(kind+' ('+list.length+')');
        for (const path of list) details.push('- '+JSON.stringify(path).replaceAll('<','&lt;').replaceAll('|','&#124;'));
        details.push('');
      }
    } catch {
      files[lane]=null;
      summaries.push(lane+'=?/?/?');
      details.push('### '+lane+' · UNKNOWN · hold full tests and landing','');
    }
  }
  return {files,line:'BEHIND/overlap/conflicts (! >150) '+summaries.join(' '),details:details.join('\n')};
}

if (process.argv[1]&&resolve(process.argv[1])===script) {
  try {
    const [lane,sha]=process.argv.slice(2);
    if (process.argv.length!==4) throw Error('Usage');
    let pick;
    // A full branch name with a local ref works even when no lane card lists it (a sub-plan branch).
    const known=b=>{ try { return b?.includes('-')&&git(root,'rev-parse','--verify','--quiet','refs/heads/'+b)?b:undefined; } catch { return undefined; } };
    try { pick=lane==='9326'?sources.get(lane):(b=>b&&[root,b])(resolveLane(lane)??known(lane)); }
    catch (e) { console.error('HOLD check 0. '+e.message); process.exitCode=2; throw Object.assign(e,{shown:true}); }
    if (!pick) throw Error('Usage');
    const [cwd,branch]=pick,home=laneHome(cwd,branch);
    const {ok,head,dev,tested,behind}=admission(cwd,branch,sha,home);
    console.log((ok?'PASS':'HOLD')+' check 0 lane '+lane+(branch===lane?'':' ('+branch+')')+' tested='+tested.slice(0,10)+' tip='+head.slice(0,10)+
      ' '+home+'='+dev.slice(0,10)+' behind='+behind+(behind>150?' (>150)':'')+' · full gates and landing only');
    if (!ok) process.exitCode=1;
  } catch (e) {
    if (!e?.shown) console.error('HOLD check 0. Use node scripts/codex-acp/lane-admission.mjs <lane-or-branch> <tested-SHA> with verified local refs.');
    process.exitCode=e?.shown?process.exitCode:2;
  }
}
