import {execFileSync} from 'node:child_process';

const hour=3600000;
const day=ms=>Math.floor((ms+3*hour)/(24*hour));
const sha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
function stamp(value,now) {
  if (typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const time=Date.parse(value);
  if (time>0&&time<=now) return time;
}

// A prepared candidate's author/commit times can precede its local landing.
// Query dev's actual ref update only when an observed open lane becomes merged.
export function devArrival(root,tip) {
  if (!sha(tip)) return;
  const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd:root,windowsHide:true,
    encoding:'utf8',timeout:3000,maxBuffer:65536,stdio:['ignore','pipe','pipe']}).trim().split(/\r?\n/);
  try {
    const ref='refs/heads/dev';
    const history=git('reflog','show','-256','--date=unix','--format=%H %gD',ref);
    const path=new Set([tip,...git('rev-list','--first-parent','--ancestry-path','-256',tip+'..'+ref,'--')]);
    const firstOutside=history.findIndex(line=>!path.has(line.slice(0,40)));
    if (firstOutside<=0) return;
    const landed=history[firstOutside-1];
    // Truncated history or a rewritten ref must not manufacture a landing.
    const before=history[firstOutside].slice(0,40);
    if (!sha(before)||git('rev-list','-1',tip,'--not',before,'--')[0]!==tip) return;
    const match=/@\{(\d+)\}$/.exec(landed);
    if (match) return {at:Number(match[1])*1000,commit:landed.slice(0,40)};
  } catch { /* missing reflog or an unavailable ref leaves the time unknown */ }
}

export function landingSummary({phases,statuses,claims,remote},previous={},now,arrival) {
  const state={...previous},history={};
  const items=[],ready=[],missing=[];
  for (const {id,head,followup} of phases?.rows??[]) {
    const row=statuses?.[id];
    const recorded=sha(head)&&row?.sha===head&&stamp(row.time,now);
    const review=recorded&&stamp(row.reviewPassedAt,recorded);
    const suites=recorded&&stamp(row.suitesPassedAt,recorded);
    const first=state[id]?.first;
    const tracked=state[id]={first,started:state[id]?.started};
    // Keep historical metrics out of the dispatch state for the unmerged tip.
    if (followup&&followup.arrival.at<=now) {
      const {arrival,firstReadyAt}=followup;
      history[id]={closed:true,arrival,first:first>0&&first<=arrival.at?first:stamp(firstReadyAt,arrival.at)};
      continue;
    }
    if (review&&suites) {
      tracked.first=Math.min(first??Infinity,Math.max(review,suites));
      const decision=['combined','solo'].includes(row.landingDecision)?row.landingDecision:'DECIDE NOW';
      const candidate=sha(row.candidateSha)?row.candidateSha.slice(0,10):'?';
      ready.push(id);
      items.push(id+' READY '+decision+' candidate='+candidate);
    } else {
      missing.push(id+(!recorded?'@HEAD':!review&&!suites?'':!review?'(review)':'(suites)'));
    }
  }
  const elapsed=[];
  for (const [id,entry] of Object.entries(state)) {
    const landed=history[id]||phases?.landed?.includes(id);
    if (landed&&!history[id]&&!entry.closed) {
      const result=arrival?.(phases.landedHeads?.[id]);
      state[id]={...entry,closed:true,arrival:result?.at<=now?result:undefined};
    }
    const {first,arrival:merged}=history[id]??state[id];
    const end=landed?merged?.at:now;
    const gap=end-first;
    const duration=gap>=0?Math.floor(gap/60000)+'m '+(gap<3*hour?(landed?'met':'elapsed'):'MISS')+
      (day(first)===day(end)?'':' DAY MISS'):'?';
    const phase=landed?'dev@'+(merged?.commit.slice(0,10)??'?'):'open';
    elapsed.push(id+' '+phase+' '+duration);
  }
  if (!elapsed.length&&!phases?.missing?.length) return {state};
  const mainPc=[...claims?.busy??[]].join('+')||(claims?.uncertain?.size||!claims?'?':'idle');
  const secondPC=remote?.running?.map(j=>j.lane??'?').join('+')||(remote?.idleSince?'idle':'?');
  const line='SAME DAY local time '+(items.join(', ')||'candidate=?')+
    (ready.length>1?' | combine clean peers, one suite run':'')+
    (missing.length?' | missing review/suites '+missing.join(','):'')+
    (phases?.missing?.length?' | missing refs '+phases.missing.join(','):'')+
    ' | first ready→dev <3h '+elapsed.join(', ')+
    ' | equipment main PC='+mainPc+' secondPC='+secondPC+
    (mainPc==='idle'||secondPC==='idle'?' dispatch or report why idle':'');
  return {state,line,history};
}
