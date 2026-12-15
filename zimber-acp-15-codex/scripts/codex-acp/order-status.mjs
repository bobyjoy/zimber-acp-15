// Order 20. Local read-only observations, independent of the delivery gates.
import {execFileSync} from 'node:child_process';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';

const docs='.planning/codex/', log='.planning/workstreams/dev/OWNER-QUESTIONS.md';
const cards=['COORDINATOR-START.md','WORKER-CARD.md','LESSONS.md','handover-2026-12-12/OWNER-RULES.md'].map(s=>docs+s);
const budgets=new Map([[cards[0],8000],[cards[1],5000]]);
const paths=[...cards,log,'AGENTS.md',...['TOPIC-INDEX.md','SESSION-COORDINATION.md',
  'ACP-FOR-CODEX.md','WORKER-BRIEF-2026-12-12.md','leads/*.md'].map(s=>docs+s)];
const period=24*3600000, tzOffset=3*3600000;
const stamp=ms=>new Date(ms+tzOffset).toISOString().slice(0,16).replace('T',' ');
const marker=/^\s*<!--\s*acp-(order|covers)\s*:\s*([^<>]+?)\s*-->\s*$/i;
function markers(text,kind) {
  const rows=text.replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)\s*$/gm,'').split(/\r?\n/);
  const ids=new Set();
  for (const [i,row] of rows.entries()) {
    const m=marker.exec(row);
    if (!m||m[1].toLowerCase()!==kind) continue;
    if (kind==='covers') {
      // A detached inventory, heading or marker alone is not a rule.
      const body=rows.slice(Math.max(0,i-5),i+6).some(s=>!/^\s*(?:#|<!--|$)/.test(s)&&/\p{L}{2,}/u.test(s));
      if (!body) continue;
    }
    for (const id of m[2].split(/[,\s]+/)) if (/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id)) ids.add(id);
  }
  return ids;
}

// Rule IDs are Moscow wall times. Answers, card edits and the order of the file
// must not reset the cutoff. Reuse the same marker and fenced-example parser.
export function latestRule(decisions) {
  let latest;
  for (const id of markers(decisions,'order')) {
    const parts=/^(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)$/.exec(id);
    if (!parts) continue;
    const label=parts[1]+' '+parts[2]+':'+parts[3];
    const time=Date.parse(label.replace(' ','T')+':00+03:00');
    if (Number.isFinite(time)&&stamp(time)===label&&(!latest||time>latest.time)) latest={time,label};
  }
  return latest;
}

export function orderGaps(decisions,documents) {
  decisions=decisions.replace(/^## Open\s*$[\s\S]*?(?=^## |(?![\s\S]))/gmi,'');
  const orders=markers(decisions,'order');
  const covered=new Set(documents.flatMap(text=>[...markers(text,'covers')]));
  const gaps=[...orders].filter(id=>!covered.has(id));
  // The registration ledger begins at the owner's 13:52 round amendment.
  // Catch newer dated decisions even when the editor omitted the comment.
  const entries=decisions.split(/(?=^(?:#{1,6}\s+)?\d{4}-\d\d-\d\d)/m);
  for (const entry of entries) {
    const m=/^(?:#{1,6}\s+)?(\d{4}-\d\d-\d\d)[^\n]*?\b(\d\d):(\d\d)\s+local time\b/i.exec(entry);
    if (!m) continue;
    const id=m[1]+'-'+m[2]+m[3];
    if (id<'2026-12-13-1352'||orders.has(id)) continue;
    if (id==='2026-12-13-1804'&&orders.has('2026-12-13-1803')) continue; // intake minute
    if (!/\b(?:owner(?:'s|’s)?(?: direct)? (?:instruction|order|decision|answer(?:ed)?|rule|said|confirmed)|answered in (?:main )?chat|order \d+|owner\s*[:|]|owner\s*$)/im.test(entry)) continue;
    if (/\b(?:asked in chat|recommend yes|recommend no|coordinator withdrew|awaiting owner)\b/i.test(entry.split(/\r?\n/).slice(0,2).join(' '))) continue;
    gaps.push(id+'*');
  }
  return [...new Set(gaps)].sort();
}

function read(root,file,over) {
  const path=join(root,file),st=lstatSync(path);
  const limit=budgets.get(file);
  if (st.isFile()&&st.size>limit) over.push(file.slice(docs.length,-3)+' '+st.size+'/'+limit+' B');
  if (!st.isFile()||st.size>2**22||realpathSync.native(path)!==path) throw Error('Unavailable rule');
  return readFileSync(path,'utf8');
}
export function orderStatus(root,now,decisions) {
  const over=[];
  const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd:root,windowsHide:true,
    timeout:5000,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  const last=files=>{
    const seconds=git('log','-1','--format=%ct','refs/heads/dev','--',...files).trim();
    return /^\d+$/.test(seconds)?Number(seconds)*1000:undefined;
  };
  let dev='?',dirty='?',missing='?',due='?';
  try {
    const at=last(paths);
    if (at) dev=stamp(at);
    const consolidated=last(cards);
    due=!consolidated?'DUE':consolidated>now?'?':consolidated+period<=now?'DUE':'by '+stamp(consolidated+period);
  } catch { /* never infer a recent consolidation */ }
  try {
    const changed=git('status','--porcelain=v1','-z','--no-renames','--untracked-files=all','--',...paths)
      .split('\0').filter(Boolean).map(s=>s.slice(3).replace(docs,'').replace('.planning/workstreams/dev/','')
        .replace('handover-2026-12-12/','').replace(/\.md$/,'').replace(/[^\w./-]/g,'?'));
    dirty=String(changed.length)+(changed.length?' '+changed.slice(0,4).join(',')+(changed.length>4?' +'+(changed.length-4):''):'');
  } catch { /* unknown */ }
  try {
    const sources=cards.map(path=>{try { return read(root,path,over); } catch { return ''; }});
    const gaps=orderGaps(decisions??read(root,log),sources);
    missing=gaps.length?gaps.join(',')+(gaps.some(id=>id.endsWith('*'))?' (*unmarked)':''):'none';
  } catch { /* unknown */ }
  return 'ACP dev '+dev+' local time | dirty '+dirty+' | uncovered '+missing+' | consolidate '+due+
    (over.length?' | OVER BUDGET '+over.join(', '):'');
}
