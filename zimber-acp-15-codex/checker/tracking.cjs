'use strict'
const {list,stat,read,repo,now,min,ms}=require('./collect.cjs')
const S=require('./settings.cjs')
const folder=repo+'/Claude out/'

const {effects}=require('./format.cjs')
function decision(text,key,solo){
 const rows=text.split(/\r?\n/).map(x=>x.replace(/[*_`#>]/g,'').trim())
 const alias=key.replace(/^joinClock\w+$/,'joinClock')
 for(let i=0;i<rows.length;i++)rows[i]=rows[i].replace(/^(\d+[.)]\s*|[-+]\s*)?([a-zA-Z0-9]+)\s*:\s*/, (s,_,k)=>k===key||k===alias?'['+key+'] ':s)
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
   // A new finding may rest on earlier cases, so it needs no reading in this window.
   if(!r.note&&a.problems[k]){
     r.current=sample?.value??a.problems[k].value;r.unobserved=false
     due.push([k,'new']);continue
   }
   if(r.agreed){
     if(id!==r.at)r.age++
     r.comparison=effects(r.reference,pace,k)
   }
   if(sample?.value==null||sample.evidence&&sample.evidence===r.evidence){
     r.unobserved=true;r.streak=0;continue
   }
   r.evidence=sample.evidence
   r.unobserved=false
   const old=r.status
   r.current=sample.value
   if(!r.agreed||baseline||r.at===id)continue
   r.streak=sample.value<=r.target?r.streak+1:0
   if(r.streak>=2)r.status='DONE'
   else if(r.current>r.target&&(old==='DONE'||old==='REGRESSED'))r.status='REGRESSED'
   else if(old==='DONE'&&r.current<=r.target)r.status='DONE'
   else r.status=r.current<=0.7*r.first?'IMPROVING':'OPEN'
   if(!a.problems[k]){delete r.remind;continue}
   // peer-monitor.md section 2 point 5: a fix still open 2 checks after the agreement, or one that came back, gets one reminder that
   // asks why the rule did not hold. One per agreement; after it the topic stays silent.
   if(r.lastReminder!==r.agreed&&!r.remind){
     if(r.status==='REGRESSED')r.remind='regression'
     else if(r.age>=2&&r.status==='OPEN')r.remind='not moving'
   }
   if(r.remind)due.push([k,r.remind])
 }
 return {fixes,due}
}
function receipt(prev){
  if(!prev.note)return {pending:false}
  const age=(now-ms(prev.note.at))/min,n=prev.note.file
  const received=!!stat(repo+'/Claude in/'+n)&&read(repo+'/Claude in/'+n)===read(repo+'/Codex out/'+n)
  return {file:n,ageMin:Math.floor(age),received,pending:age<S.limits.notePendingMinutes&&!received}
}
function markSent(t,due,file,id){
  for(const [k,why] of due){
    const r=t.fixes[k];delete r.remind
    // A reminder the review turned down is used up too, and the note it was about stays the one to answer.
    if(why!=='new')r.lastReminder=r.agreed||id
    if(why!=='new'&&file==='screened')continue
    r.original ||= file;r.note=file;r.solo=due.length===1
  }
}
// Fail closed before model invocation. All amounts cover one horizon in one unit. A risk is not priced: it needs
// repeated measurement instead of a saving. A reminder (why other than new) is about a fix already agreed, so only a refusal
// of the topic holds it back; its cost must be as clear as that of any note.
function held(p,r,why='new'){
 if(r?.note==='screened'&&!r.declined&&!r.agreed&&!r.applied&&why==='new')return 'an earlier review did not verify it'
 const refused=r?.declined||p?.answered||p?.declined
 if(refused||why==='new'&&(r?.agreed||r?.applied||r?.note||p?.inWork))return 'already answered or sent'
 if(!p)return 'no cost can be worked out'
 if(!['finished work','waste','broken result','data risk','money risk','production risk'].includes(p.kind)||
    !p.source||p.verified!==true||p.qualityHeld!==true)return 'not verified'
 if(!Number.isInteger(p.cases)||p.cases<2)return 'single case'
 if(p.unit==='risk')return ['data risk','broken result'].includes(p.kind)&&p.cost>0?null:'not a risk'
 if(!['tokens','minutes','USD'].includes(p.unit)||![p.cost,p.saving,p.write,p.read,p.fix].every(x=>Number.isFinite(x)&&x>0))return 'cost incomplete'
 if(p.kind==='waste'||p.unit==='tokens'){
   if(!Number.isFinite(p.total)||p.total<p.cost||!(p.threshold>0&&p.threshold<1)||p.cost/p.total<=p.threshold)return 'under the waste share'
 }
 return p.saving<=p.cost&&p.saving>p.write+p.read+p.fix?null:'saving not above the cost of a note'
}
const worth=(p,r)=>!held(p,r)
function major(t,a){
 return t.due.filter(([k,what])=>{
   const row=a.problems[k],p=row?.impact,why=row?.unsent||held(p,t.fixes[k],what)
   if(why){if(row)row.held=why;return false}
   const share=p.total?' Waste share '+(100*p.cost/p.total).toFixed(2)+'%.':''
   row.seen+=' '+p.source+'. '+p.cases+' cases.'+share+(p.unit==='risk'?'':
     ' Current cost '+p.cost+' '+p.unit+', estimated saving '+p.saving+', writing '+p.write+', reading '+p.read+', fix '+p.fix+', net saving '+(p.saving-p.write-p.read-p.fix)+' '+p.unit+'.')
   return true
 })
}
// One line a day, also when all is well. It gathers the checks since the last line.
function daily(prev,a,areas,due,date){
  const old=prev.daily||{}, sum={checks:(old.checks||0)+1,measured:[...(old.measured||[])],missed:{...old.missed},kept:{...old.kept}}
  for(const [name,why] of Object.entries(areas)){
    if(why)sum.missed[name]=why
    else {delete sum.missed[name];if(!sum.measured.includes(name))sum.measured.push(name)}
  }
  for(const [k,row] of Object.entries(a.problems)){
    if(due.some(([j])=>j===k))delete sum.kept[k]
    else sum.kept[k]=row.held||row.unsent||'already answered or sent'
  }
  if(old.date===date)return {state:{...sum,date,line:old.line},line:null}
  const text=o=>Object.entries(o).map(([k,v])=>k+' ('+v+')').join(', ')||'none'
  const line='Checker daily '+date+'. Checks done '+sum.checks+'. Measured: '+(sum.measured.join(', ')||'none')+'. Not measured: '+text(sum.missed)+'. Findings kept back: '+text(sum.kept)+'.'
  return {state:{checks:0,measured:[],missed:{},kept:{},date,line},line}
}
module.exports={held,worth,major,decision,replies,track,receipt,markSent,daily}
