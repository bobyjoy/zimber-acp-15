'use strict'
const {read,own,repo,digest,ms}=require('./collect.cjs')
const S=require('./settings.cjs')
const ref='.claude/get-shit-done/references/peer-monitor.md'
function format(){
 const b=read(own('BRIEF.md')).trim(),p=read(repo+'/'+ref),next=read(own('NEXT-CHECK.md'))
 const line=k=>p.split('- **'+k+':** "')[1]?.split('"')[0].replace(/\s+/g,' ')
 const dig=line('Dig'),acp=line('ACP')
 if(!b.includes('Only major issues')||!dig||!acp||!p.includes('## 5. Fix tracker')||!b.includes('NEXT-CHECK.md'))throw Error('Missing peer monitor format')
 return {revision:Number(b.match(/revision (\d+)/)?.[1]||1),brief:digest(b),rules:digest(p),priorList:next?digest(next):null,dig,acp,
   instruction:b.split('\n').filter(x=>/^(Only major issues|Include Good)/.test(x)).join(' ')}
}
const measures={restart:'first input tokens after compaction',reads:'reads of one file per chat in one check',start:'initial helper input tokens',peak:'peak helper input tokens',input:'coordinator input tokens per hour',stall:'minutes since the last coordinator write',disk:'GiB below the free disk floor',
 queueIdle:'minutes with nothing running while work waited',queueAlone:'minutes with one job alone while others waited and memory was free',
 queueRepeat:'jobs waiting beside the same label',queueEmpty:'jobs that ran no test'}
function measure(k,r){return k.startsWith('joinClock')?'minutes qualified work waits without a landing':measures[k]||r.measure}
function goal(k,r){
 if(k==='disk')return 'Free disk space stays at or above '+S.limits.diskFloorGiB+' GiB.'
 return 'Keep '+measure(k,r)+' at or below '+(r.target??r.max)+'.'
}
function benchmark(s,a){
 const mins=Math.round((ms(s.through)-ms(s.from))/60000)
 const complete=Math.abs(mins-S.everyMinutes)<=Math.max(2,S.everyMinutes*0.07)&&!a.sample.capped
 return {commitsHour:s.flow.codeCommitsHour,coordinatorInput:complete?a.sample.input:null,watcherMin:s.flow.selfTick.ageMin,alarms:Object.keys(a.problems),at:s.through}
}
function effects(start,after,key){
 if(!start||!after)return 'No comparable baseline yet.'
 const pair=(a,b)=>(a??'unknown')+' to '+(b??'unknown')
 const newFlags=after.alarms.filter(x=>x!==key&&!start.alarms.includes(x))
 return 'Code commits/h '+pair(start.commitsHour,after.commitsHour)+', coordinator input/'+S.everyMinutes+' min '+pair(start.coordinatorInput,after.coordinatorInput)+', tick age in minutes '+pair(start.watcherMin,after.watcherMin)+'. New flags to verify '+(newFlags.join(', ')||'none')+'.'
}
function tracker(t,pace,when){
 const out=['# Peer follow-up · '+when,'','Code commits per hour across all branches '+(pace.commitsHour??'unknown')+'. Compare like windows. Concurrent changes alone do not prove harm.']
 for(const [k,r] of Object.entries(t.fixes)){
   const pending=r.declined?'Declined':r.agreed?'Agreed':'Awaiting a decision'
   out.push('','## '+k+' · '+pending+(r.agreed?' · '+r.status:''),measure(k,r)+'. Target at most '+r.target+'. First '+r.first+'. '+(r.unobserved?'No new comparable observation. Last value ':'Current ')+r.current+'.')
   if(r.agreed)out.push('Reply '+r.agreed+'. '+(r.applied?'Application reported in '+r.applied+'.':'Application unconfirmed.')+' Passing windows '+r.streak+'/2. '+(r.comparison||'Awaiting the first follow-up.'))
   if(r.declined)out.push('Decision in '+r.declined+'. No reminder.')
 }
 return out.join('\n')+'\n'
}
function checklist(t,note,nextAt,problem){
 const out=['# Next check '+nextAt,'Follow BRIEF.md and peer-monitor.md. Verify safety and crons, capacity, decisions, receipts, ACP changes, delivery, speed, context and monitor cost. Confirm suspected side effects before attributing harm.']
 for(const [k,r] of Object.entries(t.fixes)){
  if(r.declined)continue
  out.push('- ['+k+'] '+(r.agreed?'Check application and effect. '+r.status+' with '+r.streak+'/2 passing windows.':'Look for Claude’s explicit decision.')+' Verify '+measure(k,r)+' against '+r.target+' or less. Last '+r.current+'. '+(r.agreed?'Compare token use, code pace, new alarms and watcher health with the agreement baseline.':''))
 }
 out.push('Latest packet '+(note?.file||'none'))
 if(problem)out.push('Check review failure '+problem)
 return out.join('\n')+'\n'
}
module.exports={format,goal,benchmark,effects,tracker,checklist,measure}
