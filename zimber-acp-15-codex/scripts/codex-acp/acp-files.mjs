import {createHash} from 'node:crypto';
import {lstatSync} from 'node:fs';
import {join} from 'node:path';

const docs='.planning/codex/', tools='scripts/codex-acp/';
const rules=['AGENTS.md','.planning/workstreams/dev/OWNER-QUESTIONS.md',
  '.planning/LOCAL-SETUP.md',
  '.planning/HANDOVER-TO-CODEX.md','.planning/OLD-PC-SECOND-WORKER.md',
  docs+'handover-2026-12-12/OWNER-RULES.md',docs+'VERSION'];
const shared=['scripts/check-collaboration-inbox','scripts/codex-collaboration-monitor',
  'scripts/install-codex-collaboration-monitor','scripts/run-collaboration-monitor-hidden',
  'scripts/test-codex-collaboration-scheduled-task','scripts/framework/acp.',
  'scripts/framework/gate-slot.','scripts/framework/heavy-','scripts/framework/landing-build.',
  'scripts/framework/next-16-typecheck.',
  'scripts/e2e-autotest/walk-requests.','scripts/__tests__/walk-requests.'];
const executable=/\.(?:[cm]?[jt]s|ps1|sh|py|vbs)$/;

// How many node:test files run at once. The codex-acp tests each build their own temp folder, repository and records
// and open no port, so three of them run together; any other selection keeps one at a time.
export const nodeTestConcurrency=files=>'--test-concurrency='+(files.length && files.every(f=>f.startsWith(tools)) ? 3 : 1);

export function isAcpFile(relativePath) {
  if (typeof relativePath!=='string') return false;
  const file=relativePath.replaceAll('\\','/');
  if (file.split('/').some(s=>!s||s==='.'||s==='..')) return false;
  if (rules.includes(file)) return true;
  if (file.startsWith(docs)) return /^(?!COORDINATOR-CHECKPOINT-)(?:leads\/)?[^/]+\.md$/.test(file.slice(docs.length));
  return executable.test(file)&&(file.startsWith(tools)||shared.some(prefix=>file.startsWith(prefix)&&!file.slice(prefix.length).includes('/')));
}

const scope=[...rules,docs,tools,...shared.map(prefix=>prefix+'*')];
const minute=60000;
const label=file=>file.replace(docs,'').replace(tools,'').replace('.planning/workstreams/dev/','')
  .replace('handover-2026-12-12/','').replace(/\.md$/,'').replace(/[^\w./-]/g,'?').slice(0,72);

// Keep only a path + HEAD blob digest and timestamp in the existing round state.
// Subsequent edits and unrelated commits must not restart the clock.
export function dirtyAcp(root,git,now,previous={}) {
  const since={}, changes=[];
  try {
    const records=git('status','--porcelain=v2','-z','--find-renames','--untracked-files=all','--',...scope).split('\0');
    for (let i=0;i<records.length-1;i++) {
      const row=records[i], kind=row[0];
      // v2 has a fixed number of metadata fields before the raw, possibly spaced path.
      const fields=({'1':8,'2':9,u:10,'?':1})[kind];
      if (!fields) throw Error('Unknown Git record');
      const parts=row.split(' '), file=parts.slice(fields).join(' ');
      const origin=kind==='2'?records[++i]:file;
      if (!file||!origin) throw Error('Incomplete Git record');
      const rename=kind==='2'&&parts[1].includes('R');
      if (!isAcpFile(file)&&!(rename&&isAcpFile(origin))) continue;
      const base=kind==='?'||/^0+$/.test(parts[6])?'':parts[6];
      const key=createHash('sha256').update((rename?origin:file)+'\0'+base).digest('hex').slice(0,24);
      const prior=previous[key];
      let first=Number.isSafeInteger(prior)&&prior>0&&prior<=now?prior:now;
      let known=false;
      // A rename can preserve an old, clean file's mtime. A deletion has none.
      if (!rename&&(kind==='?'||!parts[1].includes('D'))) {
        try {
          const stat=lstatSync(join(root,file));
          if (stat.isFile()&&stat.mtimeMs>0&&stat.mtimeMs<=now) {
            first=Math.min(first,Math.floor(stat.mtimeMs));
            known=true;
          }
        } catch { /* retain the first observation and flag uncertain age */ }
      }
      since[key]=first;
      changes.push({name:label(isAcpFile(file)?file:origin),age:now-first,known});
    }
  } catch { return {dirty:'? AGE UNKNOWN',since:previous}; }
  changes.sort((a,b)=>b.age-a.age||Number(a.known)-Number(b.known));
  const stale=changes.filter(c=>c.age>30*minute).length;
  const unknown=changes.filter(c=>!c.known).length;
  // Keep the normal preview short, but name every overdue file.
  const shown=changes.slice(0,Math.max(4,stale));
  const names=shown.map(c=>c.name+' '+(c.known?'':'≥')+Math.floor(c.age/minute)+'m'+(c.age>30*minute?' MISS':'')).join(',');
  const dirty=String(changes.length)+(names?' '+names:'')+(changes.length>shown.length?' +'+(changes.length-shown.length):'')+
    (unknown?' AGE UNKNOWN '+unknown:'');
  return {dirty,since};
}
