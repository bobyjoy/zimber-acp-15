// Order 15. Only local Git history, never working files, receipts or remote state.
import {execFileSync} from 'node:child_process';

export const appLanes = ['617-example-lane','624-example-lane','625-example-lane',
  '626-example-lane','627-example-lane','628-example-lane','629-example-lane',
  '631-example-lane','632-example-lane','633-example-lane'];
export const engine = ['<LANE_WORKTREE>',['example/engine-branch-a','example/engine-branch-b']];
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
  const fixes=new Set(), merges=new Set();
  for (const [cwd,lanes] of repos) {
    const dev='refs/heads/dev';
    const log=(...args)=>git(cwd,'log',since,until,'--first-parent',...args,'--').trim().split('\n').filter(Boolean);
    // Include landed tips even if their branches have since been removed.
    const tips=new Set(lanes.map(lane=>'refs/heads/'+lane));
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
  return {fixes:fixes.size,merges:merges.size};
}

export function deliveryReport({fixes,merges},state,now=Date.now()) {
  const prefix='DELIVERY 60m: saved fixes='+fixes+', dev merges='+merges;
  if (fixes || merges) return prefix;
  const fresh=Number.isSafeInteger(state?.at) && state.at<=now && now-state.at<30*60000;
  if (fresh && state.passedWaiting===false) return prefix+' | no passed work waiting';
  return prefix+(fresh && state.passedWaiting===true ? ' | ALARM' : ' | CHECK passed work now; if waiting')+
    ': stop bookkeeping; clear the single blocker to a save or merge first.';
}
