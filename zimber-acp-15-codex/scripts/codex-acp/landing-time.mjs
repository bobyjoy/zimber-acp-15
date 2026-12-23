import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {frameworkFile} from './layout.mjs';
const {remaining}=createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'));

const hour=3600000;
const day=ms=>Math.floor((ms+3*hour)/(24*hour));
const clock=ms=>new Date(ms+3*hour).toISOString().slice(11,19);
const sha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
function stamp(value,now) {
  if (typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const time=Date.parse(value);
  if (time>0&&time<=now) return time;
}

// Keep first readiness for throughput and step-aside. A different tip's
// earlier ready event is not the start of this candidate's two-hour clock.
// acp.47: a pass counts only for the SHA it ran on (reviewPassedSha, suitesPassedSha): a reopened card keeps the old times.
function progress(row,head,prior,now,end=now) {
  const recorded=sha(head)&&row?.sha===head&&stamp(row.time,now);
  const review=recorded&&row.reviewPassedSha===head&&stamp(row.reviewPassedAt,Math.min(recorded,end));
  const suites=recorded&&row.suitesPassedSha===head&&stamp(row.suitesPassedAt,Math.min(recorded,end));
  const saved=prior?.allGreenSha===head&&prior?.allGreenAt;
  const at=Math.min(saved>0&&saved<=end?saved:Infinity,review&&suites?Math.max(review,suites):Infinity);
  return {recorded,review,suites,green:Number.isFinite(at)?{allGreenSha:head,allGreenAt:at}:{}};
}

function overdue(row,now) {
  const left=remaining(row);
  if (left===0) return 'land now';
  const {check,owner,at}=row?.landingBlocker??{};
  const time=stamp(at,Infinity);
  if (left&&row.beforeLanding.includes(check)&&typeof owner==='string'&&owner.trim()&&
      !/[\p{Cc}\p{Cf}]/u.test(owner)&&time>now)
    return 'blocker '+check+' owner '+owner+' by '+new Date(time+3*hour).toISOString().slice(5,19).replace('T',' ')+' local time';
  return 'land or name one blocker, owner and time';
}

// A prepared candidate's author/commit times can precede its local landing.
// Query dev's actual ref update only when an observed open lane becomes merged.
export function homeArrival(root,tip,home='dev') {
  if (!sha(tip)) return;
  const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd:root,windowsHide:true,
    encoding:'utf8',timeout:3000,maxBuffer:65536,stdio:['ignore','pipe','pipe']}).trim().split(/\r?\n/);
  try {
    const ref='refs/heads/'+home;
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

export function devArrival(root,tip) {return homeArrival(root,tip,'dev');}

export function landingSummary({phases,statuses,claims,remote},previous={},now,arrival) {
  const state={...previous},history={};
  const items=[],ready=[],missing=[],cards={};
  for (const {id,head,followup} of phases?.rows??[]) {
    const row=statuses?.[id];
    const first=state[id]?.first;
    // Keep historical metrics out of the dispatch state for the unmerged tip.
    if (followup&&followup.arrival.at<=now) {
      const {arrival,firstReadyAt}=followup;
      const prior=row?.landedCandidate;
      const {green}=progress({...prior,time:row?.time},prior?.sha,state[id],now,arrival.at);
      state[id]={first,started:state[id]?.started,...green};
      history[id]={closed:true,arrival,first:first>0&&first<=arrival.at?first:stamp(firstReadyAt,arrival.at),...green};
      continue;
    }
    const {recorded,review,suites,green}=progress(row,head,state[id],now);
    const tracked=state[id]={first,started:state[id]?.started,...green};
    if (recorded) cards[id]=row;
    if (review&&suites) {
      tracked.first=Math.min(first??Infinity,Math.max(review,suites));
      const decision=['combined','solo'].includes(row.landingDecision)?row.landingDecision:'DECIDE NOW';
      const candidate=sha(row.candidateSha)?row.candidateSha.slice(0,10):'?';
      ready.push(id);
      items.push(id+' READY '+decision+' candidate='+candidate+' before landing='+(remaining(row)??'?'));
    } else {
      const unsigned=['review','suites'].filter(k=>row?.[k+'PassedAt']&&!sha(row[k+'PassedSha']));
      missing.push(id+(!recorded?'@HEAD':unsigned.length?'('+unsigned.join(',')+': no SHA)':
        !review&&!suites?'':!review?'(review)':'(suites)'));
    }
  }
  const elapsed=[],legacy=[];
  for (const [id,entry] of Object.entries(state)) {
    const landed=history[id]||phases?.landed?.includes(id);
    if (landed&&!history[id]&&!entry.closed) {
      const tip=phases.landedHeads?.[id],result=arrival?.(tip,id);
      const {green}=progress(statuses?.[id],tip,entry,now,result?.at);
      state[id]={...entry,allGreenAt:undefined,allGreenSha:undefined,...green,closed:true,arrival:result?.at<=now?result:undefined};
    }
    const {first,arrival:merged,allGreenAt}=history[id]??state[id];
    const end=landed?merged?.at:now;
    const start=allGreenAt??first,gap=end-start;
    const duration=gap>=0?Math.floor(gap/60000)+'m '+(gap<=2*hour||!landed&&!allGreenAt?(landed?'met':'elapsed'):'MISS')+
      (day(start)===day(end)?'':' DAY MISS'):'?';
    const phase=landed?'dev@'+(merged?.commit.slice(0,10)??'?'):'open';
    const target=allGreenAt&&!landed?' '+clock(start)+'→'+clock(start+2*hour)+' local time'+
      (gap>2*hour?' '+overdue(cards[id],now):''):'';
    (allGreenAt||!first?elapsed:legacy).push(id+' '+phase+' '+duration+target);
  }
  if (!elapsed.length&&!legacy.length&&!phases?.missing?.length) return {state};
  const mainPc=[...claims?.busy??[]].join('+')||(claims?.uncertain?.size||!claims?'?':'idle');
  const secondPC=remote?.running?.map(j=>j.lane??'?').join('+')||(remote?.idleSince?'idle':'?');
  const line='SAME DAY local time '+(items.join(', ')||'candidate=?')+
    (ready.length>1?' | combine clean peers, one suite run':'')+
    (missing.length?' | missing review/suites '+missing.join(','):'')+
    (phases?.missing?.length?' | missing refs '+phases.missing.join(','):'')+
    ' | all-green→dev 2h '+(elapsed.join(', ')||'?')+
    (legacy.length?' | first ready only '+legacy.join(', '):'')+
    ' | equipment main PC='+mainPc+' secondPC='+secondPC+
    (mainPc==='idle'||secondPC==='idle'?' dispatch or report why idle':'');
  return {state,line,history};
}
