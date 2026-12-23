'use strict'
const path=require('node:path'),S=require('./settings.cjs')
module.exports=function(s,prev,next,digest,since){
  const p=s.peer={wakes:0,typed:0,unknown:0,restarts:[],starts:[],peaks:{},readHigh:0,readRef:null,actualReads:0}
  const reads=new Map(), first=new Set(),ids=new Set()
  const boundary=next.boundary={...prev.boundary}
  // Calls are counted once per message, so the tokens carried above a limit can be priced.
  const chats=new Map(), restartRuns=new Map(), after=new Map(), roles=new Map()
  function observe(a,role,id,agent,time,stamp,start,cut){
    const m=a.message||{},parts=Array.isArray(m.content)?m.content:[]
    if(!agent&&role==='coordinator'){
      if(a.subtype==='compact_boundary'){boundary[id]=time;return}
      if(a.type==='user'&&!a.isSidechain&&!a.toolUseResult&&!a.sourceToolAssistantUUID&&!parts.some(t=>t.type==='tool_result')){
        const t=typeof m.content==='string'?m.content:parts.filter(x=>x.type==='text').map(x=>x.text).join(' ')
        if(/(?:self tick|WAKE new wake line|<scheduled-task|<task-notification|<cron|<tick>|^ACP wake|tick-watch)/i.test(t))p.wakes++
        else if(a.turnOrigin==='human'&&!a.isMeta)p.typed++
        else p.unknown++
      }
    }
    if(a.type!=='assistant')return
    const u=m.usage||{},ctx=(u.input_tokens||0)+(u.cache_creation_input_tokens||0)+(u.cache_read_input_tokens||0)
    if(ctx){
      if(!chats.has(id))chats.set(id,new Map())
      roles.set(id,agent?'helper':role)
      const call=m.id||a.uuid||String(time)
      chats.get(id).set(call,Math.max(chats.get(id).get(call)||0,ctx))
      if(!agent&&after.has(id))after.get(id).calls.add(call)
    }
    if(ctx&&agent){
      p.peaks[id]=Math.max(p.peaks[id]||0,ctx)
      if(!first.has(id)&&!start&&!cut&&stamp?.birthtimeMs>since)p.starts.push([id,ctx])
      first.add(id)
    }
    if(ctx&&!agent&&role==='coordinator'&&boundary[id]&&time>=boundary[id]){
      p.restarts.push(ctx);delete boundary[id]
      const row={id:id+'@'+time,first:ctx,calls:new Set([m.id||a.uuid||String(time)])};restartRuns.set(row.id,row);after.set(id,row)
    }
    for(const t of parts){
      if(t.type!=='tool_use'||t.name!=='Read'||!t.id||ids.has(t.id)||!t.input?.file_path)continue
      ids.add(t.id);p.actualReads++
      const f=path.win32.normalize(t.input.file_path).toLowerCase(),k=id+'-'+digest(f)
      const n=(reads.get(k)||0)+1;reads.set(k,n)
      if(n>p.readHigh){p.readHigh=n;p.readRef=[id,digest(f),role,agent?'helper':'main']}
    }
  }
  function finish(){
    const L=S.limits, calls=id=>[...(chats.get(id)?.values()||[])]
    p.restartRuns=[...restartRuns.values()].filter(r=>r.first>L.restartTokens).map(r=>[r.id,r.first,r.calls.size])
    p.startRuns=p.starts.filter(([,c])=>c>L.helperStartTokens).map(([id,c])=>[id,c,calls(id).length])
    p.peakRuns=Object.entries(p.peaks).filter(([,c])=>c>L.helperPeakTokens).map(([id,c])=>[id,c,calls(id).reduce((t,x)=>t+Math.max(0,x-L.helperPeakTokens),0)])
    p.readList=[...reads].filter(([,n])=>n>L.readsPerChat).map(([k,n])=>{
      const id=k.slice(0,k.lastIndexOf('-')),c=calls(id)
      return [k,n,c.length?Math.round(c.reduce((a,b)=>a+b,0)/c.length):0]
    }).slice(0,60)
    p.maxStart=Math.max(0,...p.starts.map(a=>a[1]));p.maxPeak=Math.max(0,...Object.values(p.peaks));p.maxRestart=Math.max(0,...p.restarts)}
  return {observe,finish}
}
