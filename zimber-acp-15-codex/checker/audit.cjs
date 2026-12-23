'use strict'
const {read,json,list,stat,tail,git,now,ms,age,min,repo,clock,iso}=require('./collect.cjs')
const {isCode}=require('./review.cjs'),S=require('./settings.cjs')
const base=repo+'/.deploy-temp/tick-watch/',cards=repo+'/.planning/workstreams/'+S.homeBranch+'/lanes/'
function assess(s,prev){
  const window=now-ms(s.from),coord=s.sessions.coordinator
  const p=s.peer, flow=s.flow={}, values={}, problems={}
  const L=S.limits, E=S.everyMinutes
  const since=now-L.caseHours*3600000, cases={}
  for(const [k,v] of Object.entries(prev.cases||{})){
    const kept=v.filter(x=>x.at>since)
    if(kept.length)cases[k]=kept.map(x=>({...x}))
  }
  const inputSamples=[...(prev.inputSamples||[]).filter(x=>x[0]>since),[now,s.efficiency.input||0]].slice(-300)
  const sampled=inputSamples.reduce((t,x)=>t+x[1],0)
  const soft=(label,fn)=>{try{return fn()}catch(e){const line=label+' not measured this hour'+(e.code?' ('+e.code+')':'');(s.limits||=[]).push(line);console.error(line);return null}}
  const note=unit=>{
    const c=S.noteCost,u=prev.reviewUsage
    return unit==='tokens'?{write:u?u.input_tokens+u.output_tokens:c.writeTokens,read:s.efficiency.byRole.coordinator?.peak||c.readTokens,fix:c.fixTokens}
      :{write:c.writeMinutes,read:c.readMinutes,fix:c.fixMinutes}
  }
  // A case is one distinct instance. The same id seen again adds to its amount and stays one case.
  const add=(key,id,amount,worst)=>{
    const rows=cases[key] ||= [],old=rows.find(x=>x.id===id)
    if(old){old.amount+=amount;old.worst=Math.max(old.worst,worst);old.at=now}
    else rows.push({id,at:now,amount,worst})
    if(rows.length>60)rows.shift()
  }
  const now_=(key,value,max)=>{values[key]={value,max}}
  const finding=(key,row,impact)=>{
    if(impact){
      const cost=Math.round(impact.cost),total=impact.unit==='tokens'?Math.max(sampled,cost):undefined
      row.impact={verified:true,qualityHeld:true,...impact,cost,saving:Math.round(impact.saving??cost),total,threshold:L.wasteShare,...(impact.unit==='risk'?{}:note(impact.unit))}
    }
    problems[key]=row
  }
  const ledger=(key,o)=>{
    const rows=cases[key]
    if(!rows?.length)return
    const cost=rows.reduce((t,x)=>t+x.amount,0),worst=Math.max(...rows.map(x=>x.worst))
    finding(key,{value:worst,max:o.max,title:o.title,seen:o.seen(rows.length,worst,Math.round(cost)),cause:o.cause},
      {kind:o.kind,unit:o.unit,cases:rows.length,cost,source:o.source})
  }
  const last=soft('last landing',()=>git('log',S.homeBranch,'--first-parent','--merges','--format=%h %ct %s','-80'))?.split(/\r?\n/).find(x=>x.includes(S.landingPrefix))
  flow.lastTrain=last?{sha:last.split(' ')[0],ageMin:age(1000*Number(last.split(' ')[1]))}:null
  const landings=soft('open landings',()=>git('for-each-ref','--format=%(refname:short)','refs/heads/'+S.landingPrefix+'*'))
  flow.activeLandings=(landings||'').split(/\r?\n/).filter(Boolean)
  const raw=soft('code commits',()=>git('log','--branches','--since=@'+Math.floor(now/1000-3600),'--no-merges','--format=@@%H','--name-only','--'))
  flow.codeCommitsHour=raw===null?null:raw.split(/^@@/m).filter(b=>b&&b.split(/\r?\n/).slice(1).some(isCode)).length
  const file=base+'state.json.log',tick=stat(file)?tail(file,260000).t.split(/^=== run /m).filter(t=>/^\d{4}-.*\n== .*self tick/m.test(t)&&t.includes('-- machines')).at(-1)||'':''
  const time=ms(tick.split(' ')[0]),logAge=age(time)
  flow.selfTick={at:time?iso(time):null,ageMin:logAge,trackLines:tick.split(/\r?\n/).map(x=>x.trim()).filter(x=>/^(?:JOIN |ALARM |NEXT LANDING|HOLD |IDLE:|-- heavy runs)/.test(x)||x.startsWith(S.secondPcLineLabel)).map(x=>x.slice(0,164))}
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
  if(coord?.ageMin!=null&&hasWork){
   now_('stall',coord.ageMin,flow.stallLimit)
   if(coord.ageMin>flow.stallLimit)finding('stall',{value:coord.ageMin,max:flow.stallLimit,title:'Open work has outlasted the coordinator heartbeat',seen:
    'The latest Claude coordinator transcript is '+coord.ageMin+' minutes old. The safety interval plus grace is '+flow.stallLimit+' minutes. '+flow.open.length+' unmerged cards have local branches.',
    cause:'The newest coordinator transcript has no new write. The last complete tick is '+logAge+' minutes old. The process cause is unconfirmed.'},
    {kind:'finished work',unit:'minutes',cases:Math.floor(coord.ageMin/(flow.stallLimit-15)),cost:coord.ageMin,saving:coord.ageMin-flow.stallLimit,source:'Each missed safety wake is one case; the cost is the minutes open work stood'})
  }
  // A track that met the landing rule while no landing started. The cost is the time it stood.
  // Without the list of open landings an alarm cannot be judged.
  flow.joinAlarm=landings!==null&&time&&logAge<=E+15
  if(flow.joinAlarm&&!flow.activeLandings.length)for(const m of tick.matchAll(/^\s*ALARM (\S+)[^\n]*? met the landing rule (\d+) h ago and no landing started/gm)){
    const key='joinClock'+m[1].replace(/\W/g,''),stood=Number(m[2])*60
    now_(key,stood,E)
    if(stood>E)finding(key,{value:stood,max:E,title:'Work met the landing rule and no landing started',
      seen:'The tick of '+clock(time)+' shows '+m[1]+' met the landing rule '+m[2]+' hours ago with no landing started.',cause:'The tick alarm is present and no landing branch exists.'},
      {kind:'finished work',unit:'minutes',cases:Math.floor(stood/E),cost:stood,saving:stood-E,source:'Each check step the work stood is one case'})
  }
  if(s.host.diskFreeGiB!=null){
    const short=+Math.max(0,L.diskFloorGiB-s.host.diskFreeGiB).toFixed(1)
    now_('disk',short,0)
    if(short>0){
      add('disk',iso(now),0,short)
      finding('disk',{value:short,max:0,title:'The local disk is below its free space floor',
        seen:'The free space measurement on the repository disk is '+s.host.diskFreeGiB+' GiB against '+L.diskFloorGiB+' GiB.',cause:'The filesystem reports a shortfall of '+short+' GiB. No cleanup is authorized.'},
        {kind:'data risk',unit:'risk',cases:cases.disk.length,cost:short,source:'Each check below the floor is one case. A full disk loses data or breaks results; this risk is not priced'})
    }
  }
  const c=s.efficiency.byRole.coordinator
  flow.weekly='No fresh percentage and reset pair in the read-only sample'
  flow.hourlyInput=null
  const span=window/min
  let input=null
  if(coord&&!coord.capped){
    if(span>=54&&span<=Math.max(66,E*1.1))input={total:c?.input||0,calls:c?.calls||0,min:span}
    else if(prev.sample&&prev.sample.through===s.from&&!prev.sample.capped){
      const both=(now-ms(prev.sample.from))/min
      if(both>=58&&both<=62)input={total:(c?.input||0)+prev.sample.input,calls:(c?.calls||0)+prev.sample.calls,min:both}
    }
  }
  if(input){
    flow.hourlyInput=Math.round(input.total*60/input.min)
    now_('input',flow.hourlyInput,L.hourlyInput)
    // Windows that overlap an already counted hour are not a new case.
    if(flow.hourlyInput>L.hourlyInput&&!(cases.input||[]).some(x=>now-x.at<55*min))
      add('input',iso(now),input.total-L.hourlyInput*input.min/60,flow.hourlyInput)
  }
  ledger('input',{max:L.hourlyInput,kind:'waste',unit:'tokens',title:'Coordinator input exceeds the hourly target',
    seen:(n,worst,cost)=>'The coordinator transcript was above '+L.hourlyInput+' input tokens per hour in '+n+' measured hours, at most '+worst+', together '+cost+' tokens above the target.',
    cause:'Coordinator steps multiplied by mean input, including cached context.',source:'Input above the hourly target, summed over its calls'})

  if(coord&&span>=28&&span<=E*1.1+2){
    const limit=Math.round(L.readsPerChat*span/30)
    now_('reads',p.readHigh,limit)
    for(const [id,n,mean] of p.readList||[])if(n>limit&&mean)add('reads',id,(n-limit)*mean,n)
  }
  ledger('reads',{max:Math.round(L.readsPerChat*E/30),kind:'waste',unit:'tokens',title:'The same file was read repeatedly in a single chat',
    seen:(n,worst,cost)=>'Claude transcripts show '+n+' cases of one file read above the limit of '+L.readsPerChat+' per 30 minutes in one chat, at most '+worst+' reads, about '+cost+' tokens of extra calls.',
    cause:'Read tool IDs were counted per normalized path per chat. Searches and edits are excluded.',source:'Reads above the limit times the mean input of that chat'})

  if(p.maxRestart)now_('restart',p.maxRestart,L.restartTokens)
  for(const [id,first,calls] of p.restartRuns||[])add('restart',id,(first-L.restartTokens)*calls,first)
  ledger('restart',{max:L.restartTokens,kind:'waste',unit:'tokens',title:'Context was already large immediately after compaction',
    seen:(n,worst,cost)=>n+' compactions restarted above '+L.restartTokens+' input tokens, at most '+worst+'. The calls after them carried '+cost+' tokens above the limit.',
    cause:'Input plus both cache fields on the first assistant call after compact_boundary. The sample does not identify a single contributing file.',source:'Tokens above the limit times the calls that carried them'})

  if(p.maxStart)now_('start',p.maxStart,L.helperStartTokens)
  for(const [id,first,calls] of p.startRuns||[])add('start',id,(first-L.helperStartTokens)*calls,first)
  ledger('start',{max:L.helperStartTokens,kind:'waste',unit:'tokens',title:'A new helper started above the context target',
    seen:(n,worst,cost)=>n+' new helpers started above '+L.helperStartTokens+' input tokens, at most '+worst+'. Their calls carried '+cost+' tokens above the limit.',
    cause:'First recorded assistant input in a newly created, untruncated helper transcript.',source:'Tokens above the limit times the calls that carried them'})

  if(p.maxPeak)now_('peak',p.maxPeak,L.helperPeakTokens)
  for(const [id,peak,over] of p.peakRuns||[])add('peak',id,over,peak)
  ledger('peak',{max:L.helperPeakTokens,kind:'waste',unit:'tokens',title:'A helper crossed the active handoff limit',
    seen:(n,worst,cost)=>n+' helpers went past the handoff limit of '+L.helperPeakTokens+' input tokens, at most '+worst+'. Their calls carried '+cost+' tokens above the limit.',
    cause:'The peak is the sum of fresh and cached input on a single assistant event.',source:'Tokens above the limit, summed over every call that carried them'})

  const q=s.queue
  if(q?.measured){
    const idle=q.idleStretches.reduce((t,x)=>t+x.minutes,0)
    now_('queueIdle',idle,L.queueStretchMinutes)
    for(const x of q.idleStretches)add('queueIdle',x.id,x.minutes,x.minutes)
    const alone=q.alone&&s.host.freeGiB>L.aloneFreeGiB&&q.alone.minutes>=L.queueStretchMinutes?Math.min(q.alone.minutes,E):0
    now_('queueAlone',alone,L.queueStretchMinutes)
    if(alone)add('queueAlone',iso(now),alone,alone)
    now_('queueRepeat',q.repeats.length,0)
    for(const x of q.repeats)if(x.minutes!=null)add('queueRepeat',x.id,x.minutes,1)
    if(q.testsRecorded){
      now_('queueEmpty',q.empty.length,0)
      for(const x of q.empty)if(x.minutes!=null)add('queueEmpty',x.id,x.minutes,1)
    }
  }
  ledger('queueIdle',{max:L.queueStretchMinutes,kind:'finished work',unit:'minutes',title:'The test queue stood still while work waited',
    seen:(n,worst,cost)=>'Gate receipts and tickets show '+n+' stretches with nothing running while work waited, together '+cost+' minutes, the longest '+worst+'.',
    cause:'No admitted job covers these times although a job was queued.',source:'Minutes of waiting work with an empty queue'})
  if(S.queueIdleUnsent&&problems.queueIdle)problems.queueIdle.unsent=S.queueIdleUnsent
  ledger('queueAlone',{max:L.queueStretchMinutes,kind:'finished work',unit:'minutes',title:'One job ran alone while others waited and memory was free',
    seen:(n,worst,cost)=>n+' checks found one job running alone, others waiting and more than '+L.aloneFreeGiB+' GiB of memory free, for '+cost+' minutes, the longest '+worst+'. Memory was read at the check only.',
    cause:'The running job is not of a kind that must run alone.',source:'Minutes of the lone stretch seen at each check'})
  ledger('queueRepeat',{max:0,kind:'finished work',unit:'minutes',title:'One label waited in the queue twice at once',
    seen:(n,worst,cost)=>n+' jobs waited while a job with the same label was already waiting. Their runs take '+cost+' minutes.',
    cause:'Two tickets with one label overlapped in the queue.',source:'Run minutes of the second job'})
  ledger('queueEmpty',{max:0,kind:'broken result',unit:'minutes',title:'Jobs ended without running any test',
    seen:(n,worst,cost)=>n+' receipts show a job that ended with zero tests, after '+cost+' minutes of run time.',
    cause:'The receipt records no test.',source:'Run minutes that bought no result'})
  if(!problems.queueRepeat&&q?.repeats.length)finding('queueRepeat',{value:q.repeats.length,max:0,title:'One label waited in the queue twice at once',
    seen:q.repeats.length+' jobs waited beside a job with the same label.',cause:'No finished run of that label gives a duration.',unsent:'no measured duration, so no cost'})
  flow.questions=s.lanes.filter(l=>l.question&&!/^(none|no|-|n\/a)$/i.test(l.question)).map(l=>l.id)
  flow.changeReview=s.dev.delivery?.changes?.filter(x=>x.appFiles&&x.lane!==S.landingLane)||[]
  flow.receipts=s.gate.totals
  flow.reuse=s.groupFlow
  flow.safety=s.signals.map(x=>x[2])
  flow.rules=s.rules.changes
  return {values,problems,joinAlarm:flow.joinAlarm,cases,inputSamples,sample:{from:s.from,through:s.through,input:c?.input||0,calls:c?.calls||0,capped:coord?.capped||!coord}}
}
const KINDS=['stall','joinClock','queueIdle','queueAlone','queueRepeat','queueEmpty','disk','input','reads','restart','start','peak']
// What this sample could and could not measure, for the daily line.
function coverage(s,a){
  const coord=s.sessions.coordinator,q=s.queue,seen={}
  const mark=(name,ok,why)=>seen[name]=ok?null:why
  mark('delivery',!!s.dev.delivery,'no dev history')
  mark('lanes',!s.lanesUnknown,'git read failed')
  mark('coordinator transcript',coord?.ageMin!=null,'no transcript')
  mark('input, reads, restarts, helpers',coord?.ageMin!=null&&!coord.capped,'transcript missing or partly read')
  mark('landing alarms',a.joinAlarm,'no fresh tick')
  mark('queue',q?.measured,'no gate folder')
  mark('empty runs',q?.testsRecorded,'receipts carry no test count')
  mark('disk',s.host.diskFreeGiB!=null,'no reading')
  mark('second machine',s.host.secondBeatMin!=null,'no heartbeat')
  mark('weekly pace',false,'no reading')
  return seen
}
module.exports={assess,coverage,KINDS}
