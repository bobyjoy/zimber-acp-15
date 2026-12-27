// A delivery view only. Keep the report, safety decisions and measurement baseline intact.
import {createHash} from 'node:crypto';

export const reminderMs=45*60_000;
const hash=s=>createHash('sha256').update(s).digest('hex');
const warning=/\b(?:LOST|MISS|DOWN|WARN(?:ING)?|FAILED|FAIL|HOLD|OVERDUE|ALARM|UNKNOWN|UNAVAILABLE|INVALID|UNVERIFIED|UNRESOLVED|INCOMPLETE|STALE|BLOCKED|REFUSED|EXPIRED|UNPROVEN|PAUSED|DEBT|DIRTY|CLOSED|FREEZE|STOP|ERROR)\b|check outcome|no replay|guard-stop|startup-failed|interrupted/i;
const decision=/^(?:QUESTION FOR OWNER |NIGHT \S+ coordinator decides|DECISION\b|OWNER |CAPACITY \S+ open decision|RESUME REQUIRED|RESUME CHECK unavailable|HANDOFF\b|RELEASE\b|Check unresolved inbox bindings)|\b(?:land now|STEP ASIDE|NO NEW WORK|REFILL NOW|SECOND PC IDLE|Weekly limit reached)\b|(?:^| \| | \/ )\d{3,4} (?:decision|question)=| \| (?:decision|question)=/i;
const cell=' | ';

// Compare stable facts, not heartbeat timestamps, rising ages or changing
// percentages within the same warning. Unknown formats pass through unchanged.
function facts(line,emit) {
  const put=(text,key=text,alarm=warning.test(text),always=decision.test(text))=>emit({text,key,alarm,always});
  if (line.startsWith('READY→LANDED ')) {
    const [ready,...parts]=line.split(cell);
    for (const id of ready.slice('READY→LANDED '.length).split(' ')) {
      if (/^\d{3,4}=/.test(id)) put('READY→LANDED '+id,'landing:'+id,false);
      else if (id) put('READY→LANDED '+id);
    }
    for (const part of parts) {
      if (/^WEEKLY /.test(part)) {
        const status=/incomplete refs\/times|unavailable|UNKNOWN|no measured window/.exec(part);
        if (status) put(part,'weekly:'+status[0],true);
      } else if (part.startsWith('PENDING ready age ')) {
        put(part,part.replace(/=(\d+)m\b/g,(_,n)=>Number(n)>=120?'=overdue':'=waiting'),/=(?:1[2-9]\d|[2-9]\d\d|\d{4,})m\b/.test(part));
      } else if (/^Order 18 · Step 2 |^G2 \d/.test(part)) {
        if (/\bover=\d+/.test(part)) put('Order 18 over byte budget','budget exceeded',true);
        if (/\b(?:ALARM|FAIL|DOWN|STOP)\b/.test(part)) put(part);
      } else if (/^\+1 only /.test(part)) put(part,part.replace(/ prior [\d:]+ /,' prior '));
      else put(part);
    }
    return;
  }
  if (/^WAKE (?:armed until |NOT ARMED )/.test(line)) {
    const parts=line.split(cell);
    const down=line.startsWith('WAKE NOT ARMED');
    const base=parts.splice(0,down?6:5);
    // Keep PID, health and reason. A lease extension is routine.
    const stable=base.join(cell).replace(/(?:armed|lease) until [\d:]+ local time(?: due [\d:]+)?/,'armed')
      .replace(/heartbeat .*$/,'').replace(/on-time=\d+/,'on-time').trim();
    put(base.join(cell),stable,down);
    for (let i=0;i<parts.length;i++) {
      const part=parts[i];
      if (part.startsWith('HEAVY CHECK ')) put(part,part,false,true);
      else if (/^heavy latest /.test(part) && parts[i+1]) put(part+cell+parts[++i]);
      else if (/^(?:LOST|LIVE ORPHAN|VERIFY) /.test(part) && parts[i+1]?.startsWith('check heavy-completions')) {
        const action=parts[++i];
        const jobs=part.split(/, (?=(?:LOST|LIVE ORPHAN|VERIFY) )/).filter(job=>
          emit({key:job+cell+action,alarm:true}));
        if (jobs.length) put(jobs.join(', ')+cell+action,'jobs:action',false,true);
      }
      else put(part);
    }
    return;
  }
  if (/^INPUT (30|60)m /.test(line)) {
    // The full counters and action text are in the file. A threshold crossing
    // or a new kind of miss is actionable, a moving denominator isn't.
    const [head,...parts]=line.split(cell);
    const prefix=head.split(' ').slice(0,2).join(' ');
    const flags=parts.filter(s=>/\b(?:MISS|OK|unavailable)\b/.test(s)).map(s=>
      s.replace(/(coord input\/step|peak wake steps) \d+ /,'$1 ').replace(/\d+(?:\.\d+)?% (?!MISS|OK)/g,'').replace(/\d+\/\d+=[\d.]+/g,'ratio')
        .replace(/\(turn model calls .*$/,'').trim());
    const repeats=[...line.matchAll(/(polls|waits<5m|unchanged rereads)=(\d+)/g)].filter(m=>Number(m[2])>0).map(m=>m[1]);
    const actions=parts.filter(s=>s.startsWith('ACT NOW'));
    const key=[prefix,...flags,...repeats,...actions,...(head.endsWith('unavailable')?['unavailable']:[])].join(cell);
    put(line,key,warning.test(key)||!!repeats.length||!!actions.length,decision.test(line));
    return;
  }
  if (line.startsWith('CODEX weekly ')) {
    const m=/^CODEX weekly ([\d.]+)% used/.exec(line);
    if (m) {
      const band=[100,95,90,80].find(n=>Number(m[1])>=n)??0;
      const stale=line.includes('(stale ');
      put(line,'weekly:'+band+':'+stale,stale||band>=80,band>=95||decision.test(line));
    } else put(line);
    return;
  }
  if (/^CTX 60m /.test(line)) {
    const i=line.indexOf(' | busy workers ');
    if (i>=0) put('CTX '+line.slice(i+3));
    else put(line);
    return;
  }
  if (/^CTX (active|idle|unknown)\b/.test(line)) {
    if (decision.test(line)||warning.test(line.replace(/^CTX unknown/,''))) return put(line);
    if (/^CTX (idle|unknown)\b/.test(line)) return;
    for (const entry of line.slice(11).split(' ')) if (entry)
      put('CTX active '+entry,'context:'+entry.replace(/=(\d+)\/\d+$/,(_,n)=>Number(n)>=120000?'=large':'=active'),false);
    return;
  }
  if (/^PURPOSE 60m all threads, estimated tool steps n=\d+(?: |$)/.test(line)) {
    // “unknown” is one of the ordinary tool categories.
    put(line,'purpose:available',false);
    return;
  }
  if (/^RAM free /.test(line)) {
    const m=/^RAM free ([\d.]+) GiB/.exec(line);
    const band=m?[2,4,5,8].find(n=>Number(m[1])<n)??'ok':'unknown';
    put(line,line.replace(/^RAM free [\d.]+ GiB/,'RAM '+band),warning.test(line)||band==='unknown'||band<=4);
    return;
  }
  if (line.startsWith('LOAD ')) {
    put(line,line.replace(/\b(beat|test-idle)=\d+m/g,'$1=known'),/\boverdue=[1-9]|\bunknown\b/i.test(line));
    return;
  }
  if (line.startsWith('SAME DAY ')) {
    for (const part of line.split(cell)) put(part.startsWith('SAME DAY ')?part:'SAME DAY '+part,
      'day:'+part.replace(/\b\d+m elapsed\b/g,'elapsed'));
    return;
  }
  if (line.startsWith('ACCEPT Today local time ')) {
    for (const raw of line.split(cell)) {
      const part=raw.replace(/^local time min partial receipts, sweep span\/active\/gaps, compile\/types\/generate, uncovered split \(slot includes admission startup\), agents separate\. /,'');
      const key='accept:'+part.replace(/\b\d+(?:\.\d+)?[mM]\b/g,'#').replace(/\b\d+L\b/g,'#L');
      put(part.startsWith('ACCEPT ')?part:'ACCEPT '+part,key);
    }
    return;
  }
  if (line==='BOARD unchanged' || line==='CLAUDE none new') return;
  // A second identical clipped preview can describe a different underlying
  // change. The board computes this delta from the complete field hashes.
  if (/^\d{3,4} \w+=/.test(line) && line.includes('…')) return put(line,line,false,true);
  if (line.startsWith('CONFLICTS ')) return put(line,line,true);
  put(line);
}

function valid(prior,at) {
  return prior?.version===1 && Number.isSafeInteger(prior.at) && prior.at>0 && prior.at<at &&
    prior.shown && typeof prior.shown==='object' && !Array.isArray(prior.shown) &&
    Object.entries(prior.shown).every(([k,v])=>/^[a-f0-9]{64}$/.test(k)&&Number.isSafeInteger(v)&&v>0&&v<=prior.at);
}
export function chatView(report,prior,at) {
  if (typeof report!=='string' || !report.trim() || !Number.isSafeInteger(at) || at<=0) throw Error('Invalid chat report');
  const previous=valid(prior,at)?prior.shown:{},shown={},lines=[];
  for (const line of report.trimEnd().split(/\r?\n/)) {
    if (!line) continue;
    facts(line,({text,key,alarm,always})=>{
      const id=hash(key);
      if (Object.hasOwn(shown,id)) return;
      const last=previous[id];
      if (always || !last || (alarm && at-last>=reminderMs)) {
        if (text) lines.push(text);
        shown[id]=at;
        return true;
      } else shown[id]=last;
    });
  }
  return {text:(lines.join('\n')||'No new report lines or decisions.')+'\n',state:{version:1,at,shown}};
}
