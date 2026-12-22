'use strict'
const {read,json,list,stat,tail,git,now,ms,age,min,repo,digest,clock,iso}=require('./collect.cjs')
const {isCode}=require('./review.cjs'),S=require('./settings.cjs')
const base=repo+'/.deploy-temp/tick-watch/',cards=repo+'/.planning/workstreams/'+S.homeBranch+'/lanes/'
function assess(s,prev){
  const window=now-ms(s.from),coord=s.sessions.coordinator
  const p=s.peer, flow=s.flow={}, values={}, problems={}
  const measured=(key,value,max,title,seen,cause)=>{
    values[key]={value,max,title,seen,cause}
    if(value!=null&&value>max)problems[key]=values[key]
  }
  const last=git('log',S.homeBranch,'--first-parent','--merges','--format=%h %ct %s','-80').split(/\r?\n/).find(x=>x.includes(S.landingPrefix))
  flow.lastTrain=last?{sha:last.split(' ')[0],ageMin:age(1000*Number(last.split(' ')[1]))}:null
  flow.activeLandings=git('for-each-ref','--format=%(refname:short)','refs/heads/'+S.landingPrefix+'*').split(/\r?\n/).filter(Boolean)
  const raw=git('log','--branches','--since=@'+Math.floor(now/1000-3600),'--no-merges','--format=@@%H','--name-only','--')
  flow.codeCommitsHour=raw.split(/^@@/m).filter(b=>b&&b.split(/\r?\n/).slice(1).some(isCode)).length
  const file=base+'state.json.log',tick=stat(file)?tail(file,260000).t.split(/^=== run /m).filter(t=>/^\d{4}-.*\n== .*self tick/m.test(t)&&t.includes('-- machines')).at(-1)||'':''
  const time=ms(tick.split(' ')[0]),logAge=age(time)
  flow.selfTick={at:time?iso(time):null,ageMin:logAge,trackLines:tick.split(/\r?\n/).map(x=>x.trim()).filter(x=>/^(?:JOIN |ALARM |NEXT LANDING|HOLD |second PC:|IDLE:|-- heavy runs)/.test(x)).map(x=>x.slice(0,164))}
  flow.trackWaits=[]
  for(const name of list(cards).filter(f=>/^\d+\.json$/.test(f))){
    const row=json(cards+name)
    if(!row?.track||row.lane===S.landingLane)continue
    const l=row.lastLanding
    if(l?.at)flow.trackWaits.push([row.lane,age(ms(l.at)),l.readyAt?Math.round((ms(l.at)-ms(l.readyAt))/min):null])
  }
  const tickState=json(base+'state.json')||{}
  const period=Math.round((tickState.everyMs||30*min)/min)
  const safety=Number(read(repo+'/.planning/ACP-SETUP.md').match(/"maxQuietMinutes"\s*:\s*(\d+)/)?.[1])
  flow.stallLimit=Math.max(30,period,Number(tickState.maxQuietMinutes)||safety||0)+15
  flow.open=s.lanes.filter(z=>!z.mergedTip&&z.id!==S.landingLane&&z.branch).map(z=>z.id)
  const hasWork=flow.open.length&&(/JOIN |HOLD /.test(tick)||s.lanes.some(z=>z.ready&&!z.mergedTip))
  if(coord?.ageMin!=null&&hasWork)measured('stall',coord.ageMin,flow.stallLimit,'Open work has outlasted the coordinator heartbeat',
    'The latest Claude coordinator transcript is '+coord.ageMin+' minutes old. The safety interval plus grace is '+flow.stallLimit+' minutes. '+flow.open.length+' unmerged cards have local branches.',
    'The newest coordinator transcript has no new write. The last complete tick is '+logAge+' minutes old. The process cause is unconfirmed.')
  if(s.host.diskFreeGiB!=null)measured('disk',Math.max(0,S.limits.diskFloorGiB-s.host.diskFreeGiB),0,'The local disk is below its free space floor',
    'The free space measurement on the repository disk is '+s.host.diskFreeGiB+' GiB against '+S.limits.diskFloorGiB+' GiB.','The filesystem reports a shortfall of '+(S.limits.diskFloorGiB-s.host.diskFreeGiB).toFixed(1)+' GiB. No cleanup is authorized.')
  const c=s.efficiency.byRole.coordinator
  flow.weekly='No fresh percentage and reset pair in the read-only sample'
  flow.hourlyInput=null
  if(prev.sample&&prev.sample.through===s.from&&now-ms(prev.sample.from)>=58*min&&now-ms(prev.sample.from)<=62*min&&!prev.sample.capped&&!coord?.capped){
    const total=(c?.input||0)+prev.sample.input
    flow.hourlyInput=Math.round(total*3600000/(now-ms(prev.sample.from)))
    measured('input',flow.hourlyInput,S.limits.hourlyInput,'Coordinator input exceeds the hourly target',
      'In two consecutive windows ending '+s.localTime+' the main transcript recorded '+total+' input tokens over '+Math.round((now-ms(prev.sample.from))/min)+' minutes in '+((c?.calls||0)+prev.sample.calls)+' distinct calls. The hourly target is '+S.limits.hourlyInput+'.',
      'Coordinator steps multiplied by mean input. The latest window had '+(c?.calls||0)+' steps averaging '+(c?.meanInput||0)+' tokens, including cached context.')
  }
  if(window<=31*min&&window>=28*min&&coord?.ageMin!=null){
    measured('reads',p.readHigh,S.limits.readsPerChat,'The same file was read repeatedly in a single chat',
      'Claude transcript sample '+(p.readRef?.join(' ')||'')+' recorded '+p.readHigh+' distinct Read commands on one path in '+Math.round(window/min)+' minutes against a limit of '+S.limits.readsPerChat+'.',
      'Read tool IDs were counted per normalized path per chat. Searches and edits are excluded.')
  }
  if(p.maxRestart)measured('restart',p.maxRestart,S.limits.restartTokens,'Context was already large immediately after compaction',
    'In the coordinator transcript ending '+s.localTime+' the first model call following a compaction used '+p.maxRestart+' input tokens. The restart limit is '+S.limits.restartTokens+'.',
    'Input plus both cache fields on the first assistant call after compact_boundary. The sample does not identify a single contributing file.')
  if(p.maxStart)measured('start',p.maxStart,S.limits.helperStartTokens,'A new helper started above the context target',
    'The highest initial input among '+p.starts.length+' complete new helper starts was '+p.maxStart+' tokens. The limit is '+S.limits.helperStartTokens+'.','First recorded assistant input in a newly created, untruncated helper transcript.')
  if(p.maxPeak)measured('peak',p.maxPeak,S.limits.helperPeakTokens,'A helper crossed the active handoff limit',
    'Peak helper input was '+p.maxPeak+' tokens against a limit of '+S.limits.helperPeakTokens+'.','The peak is the sum of fresh and cached input on a single assistant event. The self tick uses the latest event.')
  flow.questions=s.lanes.filter(l=>l.question&&!/^(none|no|-|n\/a)$/i.test(l.question)).map(l=>l.id)
  flow.changeReview=s.dev.delivery?.changes?.filter(x=>x.appFiles&&x.lane!==S.landingLane)||[]
  flow.receipts=s.gate.totals
  flow.reuse=s.groupFlow
  flow.safety=s.signals.map(x=>x[2])
  flow.rules=s.rules.changes
  return {values,problems,sample:{from:s.from,through:s.through,input:c?.input||0,calls:c?.calls||0,capped:coord?.capped||!coord}}
}
module.exports={assess}
