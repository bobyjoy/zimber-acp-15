// An explicit lane report is required. Neither idle workers nor blocker prose proves a constraint.
const hour=3600000, GiB=2**30;
const orderId=/^(?:[1-9]\d{0,2}|\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d)$/;
const tag=id=>'[capacity:'+id+']';

// Keep this independent of main PC locks and owner-order questions. Report a
// candidate for review, never a dispatch instruction or a new test obligation.
export function secondPcAlert({remote,phases,statuses,claims},now,previous={}) {
  // Full rounds are spaced at least five minutes apart. Use the actual
  // previous boundary when available, including a longer quiet interval.
  const cutoff=Math.min(now-5*60000,previous.at??now);
  if (!remote?.online||remote.running?.length!==0||remote.children?.length||
      !Number.isFinite(remote.idleSince)||remote.idleSince>=cutoff||previous.at>=now) return;
  const waiting=[];
  for (const {id,head} of phases?.rows??[]) {
    const status=statuses?.[id],at=Date.parse(status?.time);
    if (status?.mergeReady!==false||!/^\d{3,4}$/.test(id)||!/^[a-f0-9]{40}$/.test(head)||
        !/^[a-f0-9]{7,40}$/.test(status.sha)||!head.startsWith(status.sha)||
        !(at<cutoff&&now-at<hour)||claims?.busy?.has(id)) continue;
    // Generic slot waits, UI, builds and unspecified "full gates" are not
    // evidence of an independently runnable offline suite.
    const next=status.next??'';
    if (!/\b(?:light|offline|old[- ]?pc|second[- ]?pc)\b/i.test(next)||!/\b(?:tests?|suites?|vitest)\b/i.test(next)||
        !/\b(?:ready|pending|waiting|queued|owed|due)\b/i.test(next+' '+status.state)||
        /\b(?:tsc|type[ -]?(?:script|check)|builds?|scenarios?|signed[- ]in|playwright|browser|ui|e2e|main PC[- ]only|owner[- ]only|held|blocked|after|until|not|no|done|passed|running)\b/i.test(next)) continue;
    waiting.push(id);
  }
  if (waiting.length) return 'SECOND PC IDLE — check waiting suites '+waiting.join(',');
}

export function capacityAlert({holds,freeBytes,slots}={},secondPC,open,now,previous={}) {
  const prior=previous.capacity??{};
  // Only a published snapshot supplies the baseline. A repeated read cannot advance it.
  if (previous.at>=now) return {state:prior};
  const waiting=new Map(), active=new Set(), pending=new Set();
  const known=Array.isArray(holds)&&typeof open==='string'&&slots===0&&
    /^secondPC unresolved≤12h=\d+ older=\d+ heartbeat=\d+m(?: last=(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+03:00|\?) test-idle=(?:\d+m|\?) overdue=\d+(?: \(check board\))?(?: superseded=\d+)?)?$/.test(secondPC);
  for (const {lane,time,capacityHold:hold,mergeReady,blocker,question,decision} of holds??[]) {
    const id=hold?.order;
    if (typeof id!=='string'||!orderId.test(id)) continue;
    active.add(id);
    if (question.includes(tag(id))||decision.includes(tag(id))) pending.add(id);
    const age=now-Date.parse(time);
    if (!known||mergeReady||!blocker.trim()||!(age>=0&&age<hour)||
        typeof hold.change!=='string'||!hold.change.trim()||hold.change.length>120||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}|]/u.test(hold.change)) continue;
    if (!waiting.has(id)) waiting.set(id,{lanes:[],change:hold.change.trim()});
    waiting.get(id).lanes.push(lane);
  }
  for (const id of prior.pending??[]) {
    if (!holds||open===undefined||active.has(id)||open.includes(tag(id))) pending.add(id);
  }
  let line;
  for (const [id,group] of waiting) {
    if (open.includes(tag(id))) pending.add(id);
    if (line||pending.has(id)||!prior.waiting?.includes(id)||!(now-previous.at<=hour)) continue;
    const ram=Number.isFinite(freeBytes)?(freeBytes/GiB).toFixed(2)+' GiB':'?';
    line='CAPACITY '+tag(id)+' open decision | waiting '+group.lanes.length+' lanes '+group.lanes.join(',')+
      ' | RAM free '+ram+' | 0 main PC locks | '+secondPC+
      ' | Proposed change — '+group.change;
    pending.add(id);
  }
  // Do not retain free text from the board, proposals, or the owner's question register.
  return {line,state:{waiting:[...waiting.keys()],pending:[...pending]}};
}
