'use strict'
const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path')
process.env.GIT_OPTIONAL_LOCKS='0'
const S=require('./settings.cjs')
const {read,json,own,repo,stat,role,look,child,now,min,clock,iso,ms,list}=require('./collect.cjs')
const {track,replies,receipt,markSent,major,daily}=require('./tracking.cjs')
const {assess,coverage}=require('./audit.cjs')
const {fresh}=require('./fresh.cjs')
const {format,goal,benchmark,tracker,checklist,measure}=require('./format.cjs')
const task=S.taskName,every=S.everyMinutes
// The Task Scheduler spelling of the step: PT30M, PT1H, PT1H30M, P1D.
const interval=m=>m%1440===0?'P'+m/1440+'D':'PT'+(m>=60?Math.floor(m/60)+'H':'')+(m%60?m%60+'M':'')
const date=t=>iso(t+S.tzOffsetMinutes*min).slice(0,10),local=t=>date(t)+' '+clock(t)
const stop=()=>!!stat(own('STOP'))||role()!=='claude'
const write=(name,data)=>{
 const tmp=own(name+'.'+process.pid+'.tmp')
 fs.writeFileSync(tmp,typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'})
 fs.renameSync(tmp,own(name))
}
// The timer is read once. When the read times out twice, the next run is worked out from the last one and said so.
let timerUnread=false
function live(prev={}){
 const cmd="$ErrorActionPreference='Stop'; $t=Get-ScheduledTask -TaskName '"+task+"'; if(!$t.Settings.Enabled -or $t.Triggers[0].Repetition.Interval -ne '"+interval(every)+"'){throw 'Timer inactive'}; (Get-ScheduledTaskInfo -TaskName '"+task+"').NextRunTime.ToUniversalTime().ToString('o')"
 const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
 let out
 try{out=child(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',cmd])}
 catch(e){
  if(e.code!=='ETIMEDOUT')throw e
  timerUnread=true;console.error('timer not measured this hour (ETIMEDOUT)')
  let next=prev.window?prev.window*min:now
  while(next<=now)next+=every*min
  return next
 }
 const t=ms(out.trim())
 if(t<=now||t>now+(every+1)*min)throw Error('Next task time is missing or out of range')
 return t
}
function publish(name,data){
 const out=path.join(repo,'Codex out')
 if(!/^20\d\d-\d\d-\d\d-CODEX-TO-CLAUDE-PEER-MONITOR-\d{4}-r01\.md$/.test(name)||fs.lstatSync(out).isSymbolicLink()||stop())throw Error('Outbox or role guard')
 const staged=own(name+'.ready')
 if(!stat(staged))fs.writeFileSync(staged,data,{flag:'wx'})
 const dest=path.join(out,name)
 if(!stat(dest))fs.linkSync(staged,dest)
 if(read(dest)!==read(staged))throw Error('Existing immutable packet differs')
 fs.unlinkSync(staged)
}
function render(s,due,a,reply,initial,nextAt,brief=format()){
 const proof='The Windows task '+task+' is enabled every '+every+' minutes. The script ran at '+local(now)+'. The next scheduled check is '+local(nextAt)+'.'
 const good='The monitor verified Claude holds coordination on '+S.homeBranch+' at '+s.dev.sha+'. '+(s.gate.totals['0']||0)+' successful local gate completions were recorded in this window.'
 const start='# '+(initial?'The '+every+'-minute peer monitor is live':a.problems[due[0][0]].title)+'\n\nFrom Codex monitor to Claude coordinator · '+(reply.verified?'a teaching note: input, not orders':'timer receipt')+'\n\n'+(initial?proof+'\n\n':'')+'**Good** '+good+'\n\n'
 if(!reply.verified)return start+'**Seen** '+(reply.error?'The fresh review did not complete. The measurements have been retained privately.':'No new finding cleared the evidence check.')+' No reply needed.\n'
 return start+'**Seen** '+due.map(([k,what])=>'['+k+'] '+(what==='new'?'':'Follow-up ('+what+'). ')+a.problems[k].seen).join('\n\n')+
 '\n\n**Lesson** '+reply.lesson+'\n\n**Want** '+[...new Set(due.map(([k])=>goal(k,a.problems[k])))].join(' ')+
 '\n\n**Dig** '+brief.dig+(due.some(([,why])=>why!=='new')?' What prevented the rule from holding?':'')+
 ' Please mark each item accepted or declined using its bracketed key. Explain what you took and what you left out.'+
 '\n\n**ACP** '+brief.acp+'\n'
}
// The daily line gives the true reason for a finding that was asked about in this check and did not become a note.
function unverified(a,due,reply){
 if(!reply.verified)for(const [k] of due)a.problems[k].held=reply.error?'the review did not complete':'the review did not verify it'
}
function report(s,a,t,nextAt,trace){
 const f=s.flow,g=s.gate,c=s.efficiency.byRole.coordinator||{},n=s.peer,age=f.lastTrain?.ageMin
 return ['# Peer monitor '+local(now),...(trace?['',trace]:[]),'','## Good',
 'Claude coordinates. Local '+S.homeBranch+' '+s.dev.sha+'. Last daily landing '+(f.lastTrain?.sha||'unknown')+' ('+(age??'unknown')+' minutes ago). Code commits across local branches in the last hour '+(f.codeCommitsHour??'unknown')+'.',
 ...f.selfTick.trackLines.map(x=>'- '+x),
 'Gate '+g.held.length+' running, '+g.waiting.length+' waiting. Exit counts '+JSON.stringify(g.totals)+'. Builds '+s.speedDetails.buildCount+', walk attempts '+s.speedDetails.completedWalkAttempts+' since '+s.speedDetails.sampleStart+'. Reuse details and ready-to-landing times in snapshot-'+s.number+'.json.',
 'Capacity '+s.host.freeGiB+' GiB RAM free, '+s.host.diskFreeGiB+' GiB disk free. Second PC heartbeat age '+(s.host.secondBeatMin??'unknown')+' min. Second PC jobs '+(s.host.secondJobs?.length??'unknown')+' sampled.',
 'Decisions and architecture. '+f.changeReview.length+' app changes outside named daily landing to classify. Current tracks waiting '+f.open.join(', ')+'.',
 'Safety and production crons. Command indicators only, no authority or outcome inferred. '+(f.safety.join(', ')||'None observed')+'.',
 'ACP changes '+f.rules.join(', ')+'. Cards with questions '+(f.questions.join(', ')||'none observed')+'. Exchange '+JSON.stringify(s.exchange)+'.',
 'Coordinator '+(c.calls||0)+' calls, '+(c.meanInput||0)+' mean input, '+(s.efficiency.coordinatorInputPct??'unknown')+'% of sampled input. Weekly pace '+f.weekly+'. Wakes / typed / unknown '+[n.wakes,n.typed,n.unknown].join('/')+'. Restart '+(n.maxRestart||'unobserved')+'. Helper start / peak '+[n.maxStart,n.maxPeak].join('/')+'. Read peak '+n.readHigh+'.',
 'Monitor '+JSON.stringify(s.monitor)+'. Coverage '+(s.limits.join(', ')||'bounded local sample')+'.',
 '','## Wrong with cause',...Object.entries(a.problems).map(([k,r])=>'- ['+k+'] '+r.seen+' '+r.cause+(r.held||r.unsent?' Seen, not sent: '+(r.held||r.unsent)+'.':'')),...(!Object.keys(a.problems).length?['No measured breach in this sample.']:[]),
 '','## Do','Reconcile measured discrepancies before using them to decide priority. Check the effect against code pace, alarms, context and the watcher. No assignments.',
 tracker(t,{commitsHour:f.codeCommitsHour},local(now)),
 '','Next check '+local(nextAt)+'. See NEXT-CHECK.md.',''].join('\n')
}

function tick(check=false){
 if(stop()){console.log('Stopped by marker or role');return}
 const brief=format(),prev=json(own('state.json'))||{},nextAt=live(prev),id=Math.round(nextAt/min)
 if(check&&prev.window===id)return checkCurrent(brief,prev,id,nextAt)
 if(prev.window===id||stat(own('window-'+id+'.json'))){console.log('Already sampled');return}
 const initial=!prev.n
 const {snap:s,next}=look()
 if(timerUnread)s.limits.push('timer not measured this hour')
 const a=assess(s,prev),pace=benchmark(s,a),t=track(prev,a,id,replies(prev),initial,pace),prior=receipt(prev)
 next.cases=a.cases;next.inputSamples=a.inputSamples;next.reviewUsage=prev.reviewUsage
 let due=prior.pending?[]:major(t,a)
 if(now<ms(S.holdNotesUntil)){for(const [k] of due)a.problems[k].held='held for the first run after an install';due=[]}
 if(stop())return
 for(const [k] of t.due)if(!due.some(([j])=>j===k)&&!t.fixes[k].note)delete t.fixes[k]
 const stamp=date(now)+'-CODEX-TO-CLAUDE-PEER-MONITOR-'+clock(now).slice(0,5).replace(':','')+'-r01.md'
 const claim='window-'+id+'.json'
 fs.writeFileSync(own(claim),JSON.stringify({window:id,at:iso(now),due,initial}),{flag:'wx'})
 let reply={cost:{calls:0},verified:false}
 if(due.length)try{reply=fresh(due.map(([k])=>a.problems[k]),brief)}catch(e){reply={cost:{calls:1},error:e.code||'model unavailable'}}
 const publishNow=reply.verified===true&&due.length>0
 unverified(a,due,reply)
 if(!reply.error&&due.length)markSent(t,due,reply.verified?stamp:'screened',id)
 const note=publishNow?{file:stamp,at:iso(now)}:prev.note
 if(reply.cost.usage)next.reviewUsage=reply.cost.usage
 const day=daily(prev,a,coverage(s,a),publishNow?due:[],date(now))
 next.daily=day.state
 s.monitor={revision:brief.revision,brief:brief.brief,rules:brief.rules,readList:brief.priorList,time:local(now),number:s.number,initial,window:id,next:local(nextAt),traceOnly:t.due.filter(x=>!due.includes(x)).map(([k])=>k),newFindings:due.map(([k])=>k),prior,model:reply.cost,error:reply.error||null,note:publishNow?stamp:null,baseline:initial,notMeasured:s.limits.filter(x=>x.includes('not measured'))}
 s.fixes=t.fixes
 s.flow.previous=prev.pace||null
 Object.assign(next,{window:id,sample:a.sample,fixes:t.fixes,note,pace})
 write('snapshot-'+s.number+'.json',s)
 write('STATUS.md',report(s,a,t,nextAt,day.state.line))
 write('FIXES.md',tracker(t,pace,local(now)))
 // The daily line travels with a note when there is one, so a check never writes two packets.
 if(publishNow)publish(stamp,render(s,due,a,reply,initial,nextAt,brief)+(day.line?'\n'+day.line+'\n':''))
 else if(day.line&&S.dailyPacket)publish(stamp,'# Checker daily line\n\nFrom Codex monitor to Claude coordinator. A trace, no reply needed.\n\n'+day.line+'\n')
 write('NEXT-CHECK.md',checklist(t,note,local(nextAt),reply.error))
 write('state.json',next)
 write('last-run.json',s.monitor)
 fs.appendFileSync(own('runs.jsonl'),JSON.stringify(s.monitor)+'\n')
 console.log(JSON.stringify(s.monitor))
 if(reply.error)process.exitCode=2
 if(reply.verified&&due.some(([k])=>k==='stall')){
   const child=cp.spawn(process.execPath,['--no-warnings',__filename,'verify-stall'],{detached:true,windowsHide:true,stdio:'ignore',cwd:__dirname})
   child.unref()
 }
}
// An owner-requested check in an already counted window takes a live reading
// without moving the collection cursor, the pass streak or the packet budget.
function checkCurrent(brief,prev,id,nextAt){
 const {snap:s}=look(),a=assess(s,prev),pace=benchmark(s,a),decisions=replies(prev)
 const t=track(prev,a,id,decisions,false,pace)
 const note=prev.note?.file
 const packet=note?read(path.join(repo,'Codex out',note)):''
 const sections=['Good','Seen','Lesson','Want','Dig','ACP']
 const status={time:local(now),revision:brief.revision,brief:brief.brief,rules:brief.rules,readList:brief.priorList,
   window:id,sameWindow:true,since:s.from,next:local(nextAt),model:{calls:0},note:null,
   previousPacket:note,sections:sections.filter(k=>packet.includes('**'+k+'**')),digMatches:packet.includes(brief.dig),acpMatches:packet.includes(brief.acp),
   prior:receipt(prev),decisions,observations:Object.keys(a.problems),coverage:s.limits}
 if(stop())return
 s.monitor=status
 s.fixes=t.fixes
 s.number='extra'
 write('snapshot-extra.json',s)
 write('STATUS-extra.md',report(s,a,t,nextAt,prev.daily?.line))
 write('FIXES.md',tracker(t,pace,local(now)))
 write('extra-check.json',status)
 write('NEXT-CHECK.md',checklist(t,prev.note,local(nextAt)))
 console.log(JSON.stringify(status))
}
function verify(){
 if(stop())return
 const dir=path.join(S.claudeHome,'projects',S.claudeProjects.coordinator)
 const latest=Math.max(0,...list(dir).filter(n=>/^[a-f0-9-]{36}\.jsonl$/i.test(n)).map(n=>stat(path.join(dir,n))?.mtimeMs||0))
 const result=latest>now?'Coordinator transcript advanced.':'No new transcript write. Check the current limit directly before asking the owner whether to transfer work. No transfer authorized.'
 write('stall-followup.md',local(Date.now())+' '+result+'\n')
}
if(require.main===module){
 try{
   if(process.argv[2]==='tick')tick()
   else if(process.argv[2]==='check')tick(true)
   else if(process.argv[2]==='verify-stall')setTimeout(verify,8*min)
   else throw Error('Expected tick')
 }catch(e){write('last-error.json',{at:local(now),code:e.code||e.name,where:String(e.stack).split('\n').filter(x=>x.includes('.cjs:')).slice(-4),reason:String(e.message).split('\n')[0].slice(0,115)});process.exitCode=1}
}
module.exports={render,report,unverified}
