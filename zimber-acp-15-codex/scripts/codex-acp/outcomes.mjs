const minute=60000
const stamp=at=>new Date(at).toISOString()
const elapsed=(from,to)=>from>0&&to>=from?Math.floor((to-from)/minute)+'m':'?'
const valid=point=>Array.isArray(point)&&Number.isSafeInteger(point[0])&&point[0]>0&&
  Number.isFinite(point[1])&&point[1]>=0&&point[1]<=100&&Number.isSafeInteger(point[2])&&point[2]>point[0]

// Keep one measured baseline across rounds. A meter reset starts a new
// measurement. Never extrapolate to midnight, to a merge or to the week start.
function meter(points,prior,now) {
  const samples=(points??[]).filter(p=>valid(p)&&p[0]<=now).sort((a,b)=>a[0]-b[0])
  const last=samples.at(-1)
  if (!last||last[2]<=now||now-last[0]>5*minute) return {base:prior}
  const base=valid(prior)&&prior[2]===last[2]?prior:samples.find(p=>p[2]===last[2])
  let value=base[1]
  for (const [at,used,reset] of samples) {
    if (at<base[0]) continue
    // A decrease within one period makes that interval unmeasurable.
    if (reset!==base[2]||used<value) return {base:last}
    value=used
  }
  return {base,last:last[0]>base[0]?last:undefined}
}

export function outcomes(landing,data,prior,now) {
  const {base,last}=meter(data.weekly,prior,now)
  const landed=[],pending=[],inWindow=[]
  let incomplete=!data.phases||!!data.phases.missing?.length
  for (const [id,{first,arrival,closed}] of Object.entries(landing)) {
    if (!closed) {
      if (first&&data.phases?.rows?.some(row=>row.id===id)) pending.push(id+'='+elapsed(first,now))
      continue
    }
    const at=arrival?.at
    const known=Number.isSafeInteger(at)&&at>0&&at<=now
    landed.push(id+'='+(known?elapsed(first,at)+'@'+stamp(at).slice(5,19)+'Z':'?@?'))
    if (!known) incomplete=true
    else if (last&&at>base[0]&&at<=last[0]) inWindow.push(id)
  }
  let weekly='? pp / ? landed = n/a (no measured window)'
  if (last) {
    const delta=Number((last[1]-base[1]).toFixed(6))
    const count=inWindow.length
    weekly=delta+' pp / '+(incomplete?'?':count)+' landed = '+
      (!incomplete&&count?(delta/count).toFixed(2)+' pp/lane':'n/a')+
      ' ('+stamp(base[0])+','+stamp(last[0])+']'+
      (count?' lanes '+inWindow.join(','):'')+(incomplete?' incomplete refs/times':'')
  }
  const headline='READY→LANDED '+(landed.join(' ')||(incomplete?'?':'none'))+
    ' | WEEKLY '+weekly+' | PENDING ready age '+(pending.join(' ')||'none recorded')
  return {headline,base}
}
