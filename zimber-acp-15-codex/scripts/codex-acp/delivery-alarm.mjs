// Order 15. Only local Git history, never working files, receipts or remote state.
import {execFileSync} from 'node:child_process';
import {frameworkFile} from './layout.mjs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// The lane branches as they were hard-coded before lane cards named branches, kept whole: an entry applies only while
// no card of its lane names a branch (a card with no branch, or no card at all).
export const LEGACY_APP_LANES = ['617-example-lane','624-example-lane','625-example-lane',
  '626-example-lane','627-example-lane','628-example-lane','629-example-lane',
  '631-example-lane','632-example-lane','633-example-lane',
  '879-example-lane']; // a side-project app lane whose plans land by lane id
const LEGACY_ENGINE = ['<LANE_WORKTREE>',['example/engine-branch-a','example/engine-branch-b']];
const {cards,treeOf} = createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)),'../..');
// appLanes and engine keep their names (every consumer follows); computed at load from the lane cards.
export const appLanes = appLanesFrom(ROOT);
export const engine = engineFrom(ROOT);
export function repositories(root) {
  return [[root,appLanes],engine,['<LANE_WORKTREE>',
    ['example-branch-c','example-branch-d','example-branch-e','example-branch-f','example-branch-g']]];
}

function git(cwd,...args) {
  return execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',
    windowsHide:true,timeout:10000,maxBuffer:16000000,stdio:['ignore','pipe','pipe']});
}

// Fix commits, not all code commits. Explicit trailer supports non-conventional subjects.
function savedFix(cwd,hash) {
  const message=git(cwd,'show','-s','--format=%s%n%(trailers:key=ACP-Fix,valueonly)',hash);
  const [subject,...ids]=message.trimEnd().split(/\r?\n/);
  if (!/^(?:fix|hotfix)(?:\([^)]+\))?!?:\s+\S/i.test(subject) &&
      !ids.some(id=>/^[\w.-]+$/.test(id))) return false;
  const paths=git(cwd,'diff-tree','--root','--no-commit-id','--name-only','--no-renames','-r','-z',hash);
  return paths.split('\0').some(file=>
    /^(src|knowledge|service-a|service-b|supabase)\//.test(file) &&
    !/(?:^|\/)(?:__tests__|__fixtures__|__snapshots__|tests?|fixtures)\/|\.(?:test|spec)\.|\.snap$/i.test(file));
}

export function countDelivery(repos, now=Date.now()) {
  const end=Math.floor(now/1000), since='--since=@'+(end-3600), until='--until=@'+end;
  const fixes=new Set(), merges=new Set(), missing=new Set();
  for (const [cwd,lanes] of repos) {
    const dev='refs/heads/dev';
    const log=(...args)=>git(cwd,'log',since,until,'--first-parent',...args,'--').trim().split('\n').filter(Boolean);
    // Include landed tips even if their branches have since been removed.
    const available=new Set(git(cwd,'for-each-ref','--format=%(refname)','refs/heads').trim().split(/\r?\n/));
    const tips=new Set();
    for (const lane of lanes) {
      if (available.has('refs/heads/'+lane)) tips.add('refs/heads/'+lane);
      else missing.add(lane);
    }
    for (const line of log('--merges','--format=%H %P',dev)) {
      const [merge,,...parents]=line.split(' ');
      merges.add(merge);
      for (const parent of parents) tips.add(parent);
    }
    // Exclude only dev's own first parent, not the fixes it has just merged.
    if (tips.size) for (const hash of log('--no-merges','--format=%H',...tips,'--exclude-first-parent-only','--not',dev)) {
      if (!fixes.has(hash) && savedFix(cwd,hash)) fixes.add(hash);
    }
  }
  return {fixes:fixes.size,merges:merges.size,...(missing.size?{missing:[...missing]}:{})};
}

// extra: lines the caller adds after the delivery line; this file never imports them.
export function deliveryReport({fixes,merges,missing=[]},state,now=Date.now(),extra=[]) {
  const text=deliveryText({fixes,merges},state,now)+(missing.length?
    ' | partial, missing refs '+missing.map(name=>name.replace(/[^\w./-]/g,'?')).join(','):'');
  return extra.length ? text+'\n'+extra.join('\n') : text;
}
function deliveryText({fixes,merges},state,now) {
  const prefix='DELIVERY 60m: saved fixes='+fixes+', dev merges='+merges;
  if (fixes || merges) return prefix;
  const fresh=Number.isSafeInteger(state?.at) && state.at<=now && now-state.at<30*60000;
  if (fresh && state.passedWaiting===false) return prefix+' | no passed work waiting';
  return prefix+(fresh && state.passedWaiting===true ? ' | ALARM' : ' | CHECK passed work now; if waiting')+
    ': stop bookkeeping; clear the single blocker to a save or merge first.';
}

// the lanes from the cards (.planning/workstreams/dev/lanes, heavy-priority.cjs cards()).
// Function declarations only: appLanes and engine are computed at load, above.
function samePath(a,b) {
  const norm=p=>String(p).replaceAll('\\','/').replace(/\/+$/,'').toLowerCase();
  return norm(a)===norm(b);
}
function mainRepo(card,root) { return card.repo === undefined || samePath(card.repo,root); }
function named(card) { return typeof card.branch === 'string' && /^[\w.\/-]+$/.test(card.branch) && !card.branch.includes('..'); }
function byLane(a,b) { return a.split('-')[0].localeCompare(b.split('-')[0],'en',{numeric:true}); }
function laneSplit(root) {
  const fromCards=[], out=[], withBranch=new Set();
  for (const card of cards(root)) {
    if (!mainRepo(card,root) || !named(card)) continue;
    withBranch.add(card.lane);
    if (card.branch.split('-')[0]===card.lane) fromCards.push(card.branch);
    else out.push(card.lane+' '+card.branch);
  }
  const legacy=LEGACY_APP_LANES.filter(branch=>!withBranch.has(branch.split('-')[0]));
  return {fromCards,legacy,out};
}
// Each main-repository card whose branch starts with its lane id gives its branch; a legacy entry fills
// a lane whose card names no branch (or that has no card). A branch without its id prefix stays out.
export function appLanesFrom(root) {
  const {fromCards,legacy}=laneSplit(root);
  return [...fromCards,...legacy].sort(byLane);
}
// One line for a person: where appLanes came from, and the cards left out.
export function appLanesReport(root) {
  const {fromCards,legacy,out}=laneSplit(root);
  return 'appLanes: '+fromCards.length+' from cards, '+legacy.length+' legacy ('+legacy.join(', ')+')'+
    (out.length?'; out (branch lacks its lane id prefix): '+out.join(', '):'');
}
// The engine repository (a second repository with its own lanes, ACP_ENGINE_REPO): the 9326 card's tree (else the
// legacy folder) and the branches of the cards whose repo is that folder; with no such card, the legacy pair.
export function engineFrom(root) {
  const engineCards=cards(root).filter(card=>typeof card.repo==='string' && samePath(card.repo,process.env.ACP_ENGINE_REPO||'<ENGINE_REPO>') && named(card));
  if (!engineCards.length) return [LEGACY_ENGINE[0],[...LEGACY_ENGINE[1]]];
  const lead=engineCards.find(card=>card.lane==='9326');
  return [(lead && treeOf(lead,root)) || LEGACY_ENGINE[0],engineCards.map(card=>card.branch)];
}
