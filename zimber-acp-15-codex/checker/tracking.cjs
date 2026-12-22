'use strict'
const {list,stat,read,repo,now,min,ms}=require('./collect.cjs')
const folder=repo+'/Claude out/'

const {effects}=require('./format.cjs')
function decision(text,key,solo){
 const rows=text.split(/\r?\n/).map(x=>x.replace(/[*_`#>]/g,'').trim())
 for(let i=0;i<rows.length;i++)rows[i]=rows[i].replace(/^(\d+[.)]\s*|[-+]\s*)?([a-zA-Z0-9]+)\s*:\s*/, (s,_,k)=>k===key?'['+key+'] ':s)
 const tag='['+key+']',keyed=rows.some(x=>x.includes(tag))
 const choices=[]
 for(const row of rows){
   if(keyed?!row.includes(tag):!solo)continue
   const x=row.replace(/^\s*(?:[-+]\s*|\d+[.)]\s*)?/,'').replace(tag,'').replace(/^[\s:—–-]+/,'').trim()
   if(/^(?:declined?|rejected?|not (?:accepted|taken|agreed)|won't take|disagree|skipped?|deferred?)\b/i.test(x))choices.push('declined')
   else if(/^(?:(?:i|we) )?(?:fixed|applied|implemented|committed|landed)\b/i.test(x))choices.push('applied')
   else if(/^(?:(?:i|we) )?(?:agreed?|accepted|take|taken|will fix|will take|accept|taking)\b/i.test(x))choices.push('agreed')
 }
 if(choices.includes('declined')&&choices.some(x=>x!=='declined'))return null
 return choices.includes('applied')?'applied':choices.at(-1)||null
}
function replies(previous){
 const output={}
 const recent=list(folder).filter(n=>/\.md$/i.test(n)&&stat(folder+n)?.mtimeMs>=(previous.now||now)-60000&&stat(folder+n)?.size<256000)
  .sort((a,b)=>a.replace(/-r\d+\.md$/,'')===b.replace(/-r\d+\.md$/,'')?a.localeCompare(b,'en',{numeric:true}):stat(folder+a).mtimeMs-stat(folder+b).mtimeMs)
 for(const n of recent){
   const text=read(folder+n)
   for(const [key,r] of Object.entries(previous.fixes||{})){
     if(!r.note||r.note==='screened')continue
     const stem=(r.original||r.note).replace(/-r\d+\.md$/,'')
     if(!text.includes(stem)&&!text.includes(r.note.replace(/-r\d+\.md$/,''))&&!(n.includes(stem.slice(0,10))&&n.includes(stem.slice(stem.indexOf('PEER-MONITOR-')))))continue
     const status=decision(text,key,r.solo)
     if(status)output[key]={status,file:n}
   }
 }
 return output
}
function track(prev,a,id,reply,baseline,pace){
 const fixes=structuredClone(prev.fixes||{}),due=[]
 for(const [k,v] of Object.entries(a.problems))if(!fixes[k])fixes[k]={measure:v.title,first:v.value,target:v.max,status:'OPEN',streak:0,age:0,opened:id}
 for(const [k,r] of Object.entries(fixes)){
   const d=reply[k],same=r.window===id
   if(d?.status==='declined'){r.declined=d.file;delete r.agreed;delete r.applied;delete r.remind}
   else if(d){
     if(!r.agreed){delete r.declined;r.agreed=d.file;r.at=id;r.age=0;r.streak=0;r.status='OPEN';r.reference=prev.pace||pace}
     if(d.status==='applied')r.applied=d.file
   }
   if(same||r.declined)continue
   r.window=id
   const sample=a.values[k]
   if(r.agreed){
     if(id!==r.at)r.age++
     r.comparison=effects(r.reference,pace,k)
   }
   if(sample?.value==null||sample.evidence&&sample.evidence===r.evidence){
     r.unobserved=true;r.streak=0;continue
   }
   r.evidence=sample.evidence
   r.unobserved=false
   const old=r.status,prior=r.current
   r.current=sample.value
   if(!r.note&&a.problems[k]){due.push([k,'new']);continue}
   if(!r.agreed||baseline||r.at===id)continue
   r.streak=sample.value<=r.target?r.streak+1:0
   if(r.streak>=2)r.status='DONE'
   else if(r.current>r.target&&(old==='DONE'||old==='REGRESSED'))r.status='REGRESSED'
   else if(old==='DONE'&&r.current<=r.target)r.status='DONE'
   else r.status=r.current<=0.7*r.first?'IMPROVING':'OPEN'
   if(!a.problems[k]){delete r.remind;continue}
   if(r.status==='REGRESSED'&&old==='DONE')r.remind='regression'
   else if(r.age>=2&&r.current>=prior&&r.lastReminder!==r.agreed&&!r.remind)r.remind='not moving'
   if(r.remind)due.push([k,r.remind])
 }
 return {fixes,due}
}
function receipt(prev){
  if(!prev.note)return {pending:false}
  const age=(now-ms(prev.note.at))/min,n=prev.note.file
  const received=!!stat(repo+'/Claude in/'+n)&&read(repo+'/Claude in/'+n)===read(repo+'/Codex out/'+n)
  return {file:n,ageMin:Math.floor(age),received,pending:age<45&&!received}
}
function markSent(t,due,file,id){
  for(const [k,why] of due){
    const r=t.fixes[k];r.original ||= file;r.note=file;r.solo=due.length===1;delete r.remind
    if(why!=='new')r.lastReminder=r.agreed||id
  }
}
// Fail closed before model invocation. All amounts cover one horizon in one unit.
function worth(p,r){
 if(!p||r?.declined||r?.agreed||r?.applied||r?.note||p.answered||p.inWork||p.declined)return false
 if(!['finished work','waste','broken result','data risk','money risk','production risk'].includes(p.kind)||
    !p.source||p.verified!==true||p.qualityHeld!==true||!Number.isInteger(p.cases)||p.cases<2)return false
 if(!['tokens','minutes','USD'].includes(p.unit)||![p.cost,p.saving,p.write,p.read,p.fix].every(x=>Number.isFinite(x)&&x>0))return false
 if(p.kind==='waste'||p.unit==='tokens'){
   if(!Number.isFinite(p.total)||p.total<p.cost||!(p.threshold>0&&p.threshold<1)||p.cost/p.total<=p.threshold)return false
 }
 return p.saving<=p.cost&&p.saving>p.write+p.read+p.fix
}
function major(t,a){
 return t.due.filter(([k])=>{
   const row=a.problems[k],p=row?.impact
   if(!worth(p,t.fixes[k]))return false
   const share=p.total?' Waste share '+(100*p.cost/p.total).toFixed(2)+'%.':''
   row.seen+=' '+p.source+'. '+p.cases+' cases.'+share+' Current cost '+p.cost+' '+p.unit+', estimated saving '+p.saving+', writing '+p.write+', reading '+p.read+', fix '+p.fix+', net saving '+(p.saving-p.write-p.read-p.fix)+' '+p.unit+'.'
   return true
 })
}
module.exports={worth,major,decision,replies,track,receipt,markSent}
