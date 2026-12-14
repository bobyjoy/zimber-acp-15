// Order 19. Read local commit trees only. Full-run and landing check zero.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {appLanes,engine} from './delivery-alarm.mjs';

const script=fileURLToPath(import.meta.url), root=resolve(dirname(script),'../..');
const sources=new Map(appLanes.map(branch=>[branch.split('-')[0],[root,branch]]));
sources.set('9326',[engine[0],engine[1][0]]);
const hash=/^[a-f0-9]{40}$/;
function run(cwd,args,env=process.env) {
  const result=spawnSync('git',['--no-optional-locks','--no-replace-objects',...args],{cwd,
    env:{...env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},windowsHide:true,timeout:15000,
    encoding:'utf8',maxBuffer:12*1024*1024});
  if (result.error||!(result.status===0||args[0]==='merge-tree'&&result.status===1)) throw Error('Git unavailable');
  return result;
}
function git(cwd,...args) { return run(cwd,args).stdout.trim(); }
function tips(cwd,branch) {
  const [dev,head]=git(cwd,'rev-parse','refs/heads/dev','refs/heads/'+branch).split(/\r?\n/);
  if (!hash.test(head)||!hash.test(dev)) throw Error('Missing local ref');
  return {head,dev};
}
// Exclude only the owner's exact top-level record paths. Walk history, not
// just the net diff: a mixed commit or a later revert still changes code.
const records=['.planning','Claude in','Claude out','Codex in','Codex out']
  .map(dir=>':(top,exclude,glob)'+dir+'/**');
records.push(':(top,exclude,literal)AGENTS.md');
function count(cwd,head,dev) {
  const value=git(cwd,'rev-list','--full-history','--count',head+'..'+dev,'--',...records);
  if (!/^\d+$/.test(value)) throw Error('Missing count');
  return Number(value);
}
function stable(cwd,branch,head,dev) {
  const current=tips(cwd,branch);
  if (head!==current.head||dev!==current.dev) throw Error('Refs moved during check');
}
export function admission(cwd,branch,sha) {
  if (!/^[a-f0-9]{7,40}$/.test(sha)) throw Error('Supply tested commit SHA');
  const {head,dev}=tips(cwd,branch);
  const tested=git(cwd,'rev-parse','--verify',sha+'^{commit}');
  const behind=count(cwd,tested,dev);
  stable(cwd,branch,head,dev);
  return {head,dev,tested,behind,ok:tested===head&&behind===0};
}
function changed(cwd,base,tip) {
  return run(cwd,['diff','--no-ext-diff','--no-renames','--name-only','-z',base,tip,'--']).stdout.split('\0').filter(Boolean);
}
function conflicts(cwd,head,dev) {
  const objects=git(cwd,'rev-parse','--path-format=absolute','--git-path','objects');
  const scratch=mkdtempSync(join(tmpdir(),'acp-merge-'));
  try {
    const {status,stdout}=run(cwd,['merge-tree','--write-tree','--name-only','--no-messages','-z',head,dev],
      {...process.env,GIT_OBJECT_DIRECTORY:scratch,GIT_ALTERNATE_OBJECT_DIRECTORIES:objects,
        GIT_INDEX_FILE:join(scratch,'index')});
    const [tree,...paths]=stdout.split('\0').filter(Boolean);
    if (!hash.test(tree)||(status===0)!==(paths.length===0)) throw Error('Uncertain merge');
    return [...new Set(paths)];
  } finally {
    if (dirname(scratch)===resolve(tmpdir())) rmSync(scratch,{recursive:true,force:true});
  }
}
export function inspectLane(cwd,branch) {
  const {head,dev}=tips(cwd,branch), behind=count(cwd,head,dev);
  const base=git(cwd,'merge-base','--all',head,dev);
  if (!hash.test(base)) throw Error('Ambiguous merge base');
  const shared=new Set(changed(cwd,base,dev));
  const overlap=changed(cwd,base,head).filter(path=>shared.has(path));
  // A planning conflict can require resolution even when tests remain valid.
  const paths=behind||overlap.length?conflicts(cwd,head,dev):[];
  stable(cwd,branch,head,dev);
  return {head,dev,behind,overlap,conflicts:paths};
}

export function laneReport(mapping=sources,inspect=inspectLane) {
  const summaries=[],files={},details=['## Order 19 · committed paths since merge base',''];
  for (const [lane,[cwd,branch]] of mapping) {
    try {
      const {head,dev,behind,overlap,conflicts}=inspect(cwd,branch);
      files[lane]=conflicts;
      summaries.push(lane+'='+behind+(behind>150?'!':'')+'/'+overlap.length+'/'+conflicts.length);
      details.push('### '+lane+' · '+head.slice(0,10)+' vs dev '+dev.slice(0,10)+' · behind '+behind+
        (behind>150?' (>150)':'')+' · '+(behind?'catch up before full tests':'current on dev code'),'');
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
    if (process.argv.length!==4||!sources.has(lane)) throw Error('Usage');
    const {ok,head,dev,tested,behind}=admission(...sources.get(lane),sha);
    console.log((ok?'PASS':'HOLD')+' check 0 lane '+lane+' tested='+tested.slice(0,10)+' tip='+head.slice(0,10)+
      ' dev='+dev.slice(0,10)+' behind='+behind+(behind>150?' (>150)':'')+' · full gates and landing only');
    if (!ok) process.exitCode=1;
  } catch {
    console.error('HOLD check 0. Use node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA> with verified local refs.');
    process.exitCode=2;
  }
}
