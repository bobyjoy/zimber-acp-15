// An explicit lane report is required. Neither idle workers nor blocker prose proves a constraint.
const hour=3600000, GiB=2**30;
const orderId=/^(?:[1-9]\d{0,2}|\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d)$/;
const tag=id=>'[capacity:'+id+']';

export function capacityAlert({holds,freeBytes,slots}={},secondPC,open,now,previous={}) {
  const prior=previous.capacity??{};
  // Only a published snapshot supplies the baseline. A repeated read cannot advance it.
  if (previous.at>=now) return {state:prior};
  const waiting=new Map(), active=new Set(), pending=new Set();
  const known=Array.isArray(holds)&&typeof open==='string'&&slots===0&&
    /^secondPC unresolved≤12h=\d+ older=\d+ heartbeat=\d+m$/.test(secondPC);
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
      ' | RAM free '+ram+' | 1/1 big slot free | '+secondPC+
      ' | Proposed change — '+group.change;
    pending.add(id);
  }
  // Do not retain free text from the board, proposals, or the owner's question register.
  return {line,state:{waiting:[...waiting.keys()],pending:[...pending]}};
}
