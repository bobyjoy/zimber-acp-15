'use strict'
// Read-only computations. Never retain prompts, tool inputs, content, or credentials.
const path = require('node:path')
const settings = require('./settings.cjs')
const minute = 60000
const minutes = ms => Math.round(ms / 6000) / 10
const pct = (n, d) => d ? Math.round(1000 * n / d) / 10 : null
const ratio = (n, d) => d ? Math.round(10 * n / d) / 10 : null

function usage(digest) {
  const lastRead=new Map(), duplicateInput=new Map()
  const calls = new Map(), pending = new Map(), answers = new Map(), repeated = new Map()
  const byRole = {}, seenTools = new Set(), purposeCounts={}
  let compactions = 0, outputsOver30KiB = 0, duplicateReads = 0, repeatedCalls = 0
  let waitHints = 0, waitCached = 0, shortSleepHints = 0
  function observe(row, role, file, agent) {
    if (row.type === 'system' && row.subtype === 'compact_boundary') compactions++
    const m = row.message || {}, parts = Array.isArray(m.content) ? m.content : []
    if (row.type === 'user') {
      for (const p of parts) {
        if (p.type !== 'tool_result') continue
        const data = typeof p.content === 'string' ? p.content : JSON.stringify(p.content ?? '')
        if (Buffer.byteLength(data) > 30720) outputsOver30KiB++
        const ref=pending.get(p.tool_use_id),key=ref?.key
        if (!key || !data || p.is_error) continue
        const value = digest(data)
        if (answers.get(key) === value) {
          duplicateReads++
          if(ref.consecutive)duplicateInput.set(ref.id,calls.get(ref.id).input)
        }
        answers.set(key, value)
      }
      return
    }
    if (row.type !== 'assistant' || !m.id) return
    const u = m.usage || {}, id = file + '/' + m.id
    const v = calls.get(id) || {role: agent ? role + ' workers' : role, input:0, cache:0, output:0, wait:false}
    v.cache = Math.max(v.cache, u.cache_read_input_tokens || 0)
    v.input = Math.max(v.input, (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0))
    v.output = Math.max(v.output, u.output_tokens || 0)
    if(!calls.has(id)){v.previous=lastRead.get(file);lastRead.delete(file)}
    calls.set(id, v)
    for (const p of parts) {
      if (p.type !== 'tool_use' || !p.id || seenTools.has(p.id)) continue
      seenTools.add(p.id)
      const purpose=/^(Agent|Task|SendMessage|TeamCreate|TaskCreate|TaskUpdate)$/.test(p.name)?'delegateOrCoordinate':
        /^(Read|Grep|Glob)$/.test(p.name)?'inspect':/^(Edit|Write|NotebookEdit)$/.test(p.name)?'edit':
        /^(TaskOutput|Sleep)$/.test(p.name)?'waitOrResult':/^(Bash|PowerShell)$/.test(p.name)?'shell':'other'
      purposeCounts[purpose]=(purposeCounts[purpose]||0)+1
      const input = p.input || {}
      if (/^(Bash|PowerShell|Read|Grep|Glob|TaskOutput)$/.test(p.name)) {
        const payload = {...input}
        delete payload.description
        const key = digest(file + p.name + JSON.stringify(payload))
        const count = (repeated.get(key) || 0) + 1
        repeated.set(key, count)
        if (count > 1) repeatedCalls++
        if (p.name === 'Read' && typeof input.file_path === 'string' && path.win32.isAbsolute(input.file_path)) {
          const only=parts.length===1&&v.input>0&&v.cache===0
          pending.set(p.id,{id,key,consecutive:only&&v.previous===key})
          if(only)lastRead.set(file,key)
        }
      }
      if (/^(Bash|PowerShell|TaskOutput|Sleep)$/.test(p.name) &&
          (/^(?:wait|poll|sleep)\b/i.test(input.description || '') || /^(TaskOutput|Sleep)$/.test(p.name))) {
        v.wait = true
        if (/^\s*sleep\s+(?:[1-9]|[12]\d|30)(?:s)?(?:\s|;|$)/i.test(input.command || '')) shortSleepHints++
      }
    }
  }
  function finish() {
    let input=0, cached=0, output=0, samples=0
    for (const v of calls.values()) {
      if (!v.input) continue
      samples++
      input+=v.input; cached+=v.cache; output+=v.output
      if (v.wait) { waitHints++; waitCached+=v.cache }
      const r=byRole[v.role] ||= {calls:0,input:0,peak:0}
      r.calls++; r.input+=v.input; r.peak=Math.max(r.peak,v.input)
    }
    for (const r of Object.values(byRole)) r.meanInput=Math.round(r.input/r.calls)
    return {samples,input,cached,output,repeatOnlyInput:[...duplicateInput.values()].reduce((a,b)=>a+b,0),repeatOnlyCalls:duplicateInput.size,purposeCounts,cachePct:pct(cached,input),coordinatorInputPct:pct(byRole.coordinator?.input||0,input),
      waitHints,waitCached,shortSleepHints,repeatedCalls,duplicateReads,outputsOver30KiB,compactions,byRole}
  }
  return {observe,finish}
}

// Reflog time records when the home branch actually changed. A tools merge is not a product landing.
function arrivals(git, hist, since, now, transfer, rows, sampleStart=transfer, home=settings.homeBranch) {
  const events = git('reflog','show','-180','--date=unix','--format=%H%x09%gD',home)
    .split(/\r?\n/).map(x=>x.match(/^([a-f0-9]{40})\t.+?@\{(\d+)\}$/)).filter(Boolean)
    .map(x=>({sha:x[1],at:+x[2]*1000}))
  const history=new Map(hist.map(h=>[h.sha,h]))
  const tips=new Map(rows.filter(r=>r.sha&&/^\d+(?:\.\d+)?$/.test(r.lane)).map(r=>[r.sha,String(r.lane)]))
  const changes=[], features=[], candidates=[], rulePaths=new Set()
  let missing=0
  for (const [i,e] of events.entries()) {
    const h=history.get(e.sha)
    if(e.at>now) continue
    if(!h){ if(e.at>since) missing++; continue }
    const from=events[i+1]?.sha
    const remote=h.parents.filter(x=>x!==from)
    const lane=remote.map(x=>tips.get(x)).find(Boolean) ||
      h.title.match(/^(?:merge|land)(?:\s+branch)?[\s('"#:]+(\d{3,5})(?=\D|$)/i)?.[1]
    if (e.at<=since && h.parents.length<2 && !lane) continue
    let paths=h.paths
    if (from && from!==h.parents[0]) paths=git('diff','--name-only','--no-renames',from,e.sha,'--').split(/\r?\n/).filter(Boolean)
    const app=paths.filter(isApp)
    const kind=app.length ? (lane?'feature':'app-review') : paths.some(isCode)?'tool/test':'record'
    const item={sha:e.sha.slice(0,10),at:new Date(e.at).toISOString(),kind,appFiles:app.length}
    if (lane) item.lane=lane
    if (e.at>since) {
      changes.push(item)
      for(const f of paths) if(isRule(f))rulePaths.add(f)
    }
    if (kind==='feature') features.push(item)
    else if (kind==='app-review' || (lane && !app.length && e.at>transfer)) candidates.push(item)
  }
  const elapsed=features.filter(x=>Date.parse(x.at)>transfer)
  const complete=events.at(-1)?.at<=transfer && transfer>=now-86400000
  return {missing,rulePaths:[...rulePaths].slice(0,12),inSample:events.at(-1)?.at<=sampleStart&&sampleStart>=now-86400000?features.filter(x=>Date.parse(x.at)>sampleStart).length:null,sinceTransfer:complete?elapsed.length:null,confirmedInWindow:features.filter(x=>Date.parse(x.at)>since).length,
    last:features[0]||null,ageMin:features.length?minutes(now-Date.parse(features[0].at)):null,
    checkManually:candidates.slice(0,6),changes:changes.slice(0,12),bounded:true}
}
function isRule(f){return /^(?:\.planning\/(?:ACP-SETUP\.md|todos\/.*acp-|codex\/)|\.claude\/get-shit-done\/|scripts\/(?:codex-acp|framework)\/)/i.test(f)||!!settings.rulePaths&&new RegExp(settings.rulePaths,'i').test(f)}
function isCode(f) { return !!f && !/^(\.planning\/|\.claude\/|\.codex\/|Codex (in|out)\/|Claude (in|out)\/|docs\/|project-knowledge\/)|\.md$/i.test(f) }
function isApp(f) { return isCode(f) && !/^scripts\/|(^|\/)(__tests__|tests?|fixtures)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(f) }

function pcResult(text, exit) {
  const results=[...text.matchAll(/^RESULT ([\w.-]+) exit=(\d+) count=(\d+) passed=(\d+) files=(\d+) missingOrFailed=(\d+)/gm)]
  const counts=re=>[...text.matchAll(re)].map(m=>+m[1])
  const skip=counts(/^SKIPPED (\d+)/gm),free=counts(/^FREE_MIN_MiB=(\d+)/gm)
  const total=i=>results.reduce((a,r)=>a+Number(r[i]),0)
  return {exit:/^-?\d+$/.test(exit)?+exit:null,running:exit==='running',groups:results.length,
    executedPass:total(4),skipped:skip.length===results.length?skip.reduce((a,b)=>a+b,0):null,
    badGroups:results.filter(x=>+x[2]||+x[6]).length,minFreeMiB:free.length?Math.min(...free):null,
    names:results.map(x=>x[1]).slice(0,36)}
}
function ramSample(text) {
  const m=text.match(/^(?:RAM )?free ([\d.]+)(?: GB)? of [\d.]+ GB/im) || text.match(/^after:\s*([\d.]+) GB free of [\d.]+ GB/im)
  return m&&Number.isFinite(+m[1])?+m[1]:null
}
function secondPC({dir,list,read,stat,tail,now,since}) {
  const sent=path.join(dir,'jobs-sent'), out=path.join(dir,'results'), items=[]
  for(const name of list(sent).filter(n=>/^\d{8}-\d{6}-[\w.-]+\.ps1$/.test(n)).sort().reverse().slice(0,50)){
    const start=stat(path.join(sent,name))?.mtimeMs, key=name.slice(0,-4),file=path.join(out,key+'.out.txt')
    const last=stat(file), status=path.join(out,key+'.exit'), end=stat(status)?.mtimeMs
    if(!start||start<now-86400000||!/(?:sets-|sweep|test-|build-|types-)/i.test(key)) continue
    const exit=read(status).trim()
    if(end<since && /^-?\d+$/.test(exit) && items.length) continue
    const result=last?tail(file,196608):null
    const m=key.match(/-(\d{3,5})-sets-([a-f0-9]{10,40})-(r\d+)$/)
    items.push({id:m?m.slice(1).join('-'):key.slice(0,15),sent:new Date(start).toISOString(),
      durationMin:minutes((/^-?\d+$/.test(exit)&&end?end:now)-start),partial:!!result?.cut,...pcResult(result?.t||'',exit)})
    if(items.length===5) break
  }
  return items
}

function groupLabel(label) {
  const m=/^(\d+)-([\w.-]+)-([a-f0-9]{10})-([a-z0-9]{8})$/.exec(label)
  return !m || /^(walk|build|types)(-|$)/.test(m[2]) ? null : m
}

// Local completions only. Match across batch IDs and clip repeats to the reporting window.
// A pass on the same revision is a lead. Its complete inputs still need verification.
function groupFlow(jobs,since,now) {
  const tips=new Map()
  for(const j of [...jobs].sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt))) {
    const m=groupLabel(j.label),start=Date.parse(j.admittedAt),end=Date.parse(j.endedAt)
    if(!m || !(start<=end && end<=now))continue
    const id=m[1]+'-'+m[3]
    if(!tips.has(id))tips.set(id,{passed:new Set(),newGroups:0,passes:0,repeats:[],spans:[]})
    const t=tips.get(id),group=m[2]
    if(j.code!==0)continue
    if(end>since) {
      t.passes++
      if(t.passed.has(group)) {
        t.repeats.push(group.slice(0,48))
        t.spans.push([Math.max(start,since),end])
      } else t.newGroups++
    }
    t.passed.add(group)
  }
  const rows=[]
  for(const [id,t] of tips) {
    if(!t.passes)continue
    let until=since,ms=0
    for(const [a,b] of t.spans.sort((x,y)=>x[0]-y[0])) {
      ms+=Math.max(0,b-Math.max(until,a))
      until=Math.max(until,b)
    }
    rows.push({id,passes:t.passes,firstObservedGroups:t.newGroups,repeatPasses:t.repeats.length,
      repeatWindowSec:Math.round(ms/1000),repeatExamples:t.repeats.slice(0,6)})
  }
  return rows.sort((a,b)=>b.repeatWindowSec-a.repeatWindowSec).slice(0,12)
}

// Sum attempt time within a batch. For simultaneous jobs, never present the sum as elapsed time.
function batchCosts(jobs) {
  const batches=new Map()
  for (const j of jobs) {
    const m=groupLabel(j.label)
    if(!m)continue
    const id=[m[1],m[3],m[4]].join('-')
    const q=Date.parse(j.queuedAt),a=Date.parse(j.admittedAt),end=Date.parse(j.endedAt)
    if(!(q<=end))continue
    const b=batches.get(id)||{id,groups:new Set(),attempts:0,red:0,refused:0,guard:0,q,end,wait:0,run:0,intervals:[]}
    b.q=Math.min(b.q,q); b.end=Math.max(b.end,end); b.attempts++; b.intervals.push([q,end])
    if(q<=a && a<=end){ b.groups.add(m[2]); b.run+=end-a; b.wait+=a-q }
    else if(j.code===75)b.wait+=end-q
    if(j.code===75)b.refused++
    else if(j.code===125)b.guard++
    else if(j.code!==0)b.red++
    batches.set(id,b)
  }
  return [...batches.values()].slice(0,16).map(b=>{
    let last=b.q,gap=0
    for(const [a,end] of b.intervals.sort((a,c)=>a[0]-c[0])){gap+=Math.max(0,a-last);last=Math.max(end,last)}
    return {id:b.id,groups:b.groups.size,attempts:b.attempts,red:b.red,refused:b.refused,guard:b.guard,
      elapsedMin:minutes(b.end-b.q),attemptRunMin:minutes(b.run),attemptWaitMin:minutes(b.wait),betweenMin:minutes(gap)}
  })
}

// Queue measures from ended receipts and the slot and ticket files that exist now. Memory is not read here: the caller
// has one reading per check, so no history of it is made up.
function queue({jobs,held,waiting,since,now,measured,stretchMin=5,aloneLabels='build|walk|scenarios',alive=()=>null}) {
  const t=x=>Date.parse(x)||0, mins=(a,b)=>Math.round((b-a)/6000)/10
  const live=list=>list.map(text=>({label:String(text).trim().split(/\s+/)[0].slice(0,78),start:t(String(text).match(/start=(\S+)/)?.[1]),
    pid:Number(String(text).match(/winpid=(\d+)/)?.[1])})).filter(x=>x.start&&x.start<=now&&alive(x.pid)!==false)
  const slots=live(held), tickets=live(waiting)
  const couldJoin=tickets.filter(x=>!new RegExp(aloneLabels,'i').test(x.label))
  const run=jobs.filter(j=>t(j.admittedAt)).map(j=>[t(j.admittedAt),t(j.endedAt)]).concat(slots.map(x=>[x.start,now]))
  const waits=jobs.filter(j=>t(j.queuedAt)).map(j=>({job:j,label:j.label,from:t(j.queuedAt),to:t(j.admittedAt)||t(j.endedAt)}))
    .concat(tickets.map(x=>({label:x.label,from:x.start,to:now})))
  const union=rows=>rows.filter(([a,b])=>b>a).sort((x,y)=>x[0]-y[0]).reduce((out,[a,b])=>{
    const last=out.at(-1);if(last&&a<=last[1])last[1]=Math.max(last[1],b);else out.push([a,b]);return out},[])
  const busy=union(run), idle=[]
  for(const [a,b] of union(waits.map(w=>[w.from,w.to]))) {
    let from=a
    for(const [x,y] of busy) { if(y<=from||x>=b)continue; if(x>from)idle.push([from,x]); from=y }
    if(from<b)idle.push([from,b])
  }
  const idleStretches=idle.filter(([a,b])=>b>since&&mins(a,b)>=stretchMin).map(([a,b])=>({id:new Date(a).toISOString(),minutes:mins(Math.max(a,since),b)}))
  let alone=null
  if(slots.length===1&&couldJoin.length&&!new RegExp(aloneLabels,'i').test(slots[0].label)) {
    const from=Math.max(slots[0].start,Math.min(...couldJoin.map(x=>x.start)),...jobs.map(j=>t(j.admittedAt)&&t(j.endedAt)).filter(e=>e&&e<=now))
    alone={label:slots[0].label,waiting:couldJoin.length,minutes:mins(from,now)}
  }
  const duration=label=>{const d=jobs.filter(j=>j.label===label&&j.code===0&&t(j.admittedAt)).map(j=>mins(t(j.admittedAt),t(j.endedAt))).sort((a,b)=>a-b);return d.length?d[Math.floor(d.length/2)]:null}
  const repeats=[], byLabel=new Map()
  for(const w of [...waits].sort((a,b)=>a.from-b.from)) {
    const before=byLabel.get(w.label)
    if(before&&w.from<before.to&&w.to>since) {
      const ran=w.job&&t(w.job.admittedAt)
      repeats.push({id:w.label+'@'+w.from,label:String(w.label).slice(0,78),minutes:ran?mins(ran,t(w.job.endedAt)):duration(w.label)})
    }
    if(!before||w.to>before.to)byLabel.set(w.label,w)
  }
  const count=j=>j.tests??j.testCount
  const empty=jobs.filter(j=>t(j.endedAt)>since&&(count(j)===0||j.outcome==='no-tests'))
    .map(j=>({id:j.id||j.label+'@'+j.endedAt,label:String(j.label).slice(0,78),code:j.code,minutes:t(j.admittedAt)?mins(t(j.admittedAt),t(j.endedAt)):null}))
  return {measured,idleStretches,alone,repeats:repeats.slice(0,20),empty:empty.slice(0,20),
    testsRecorded:jobs.some(j=>Number.isFinite(count(j))||j.outcome==='no-tests')}
}

// Follow up observations, not diagnoses. Multiple samples of one job are one incident.
function followUp(snap, previous) {
  const priorSignals=previous?.followUp || (previous?.gate && previous?.rules ? followUp(previous,null) : null)
  const findings=[], before=new Map((priorSignals?.open||[]).map(x=>[x.key,x]))
  function add(key,signal,where) {
    const prior=before.get(key)
    const first=prior?.first||snap.through
    findings.push({key,signal,where,first,observations:(prior?.observations||0)+1,
      observedMin:minutes(Date.parse(snap.through)-Date.parse(first))})
    before.delete(key)
  }
  for(const q of snap.gate.waiting) if(q.elapsedMin>=30)
    add('waiting/'+q.pid+'/'+q.label,q.elapsedMin+' min queued','gate + eligibility')
  for(const x of snap.lanes) {
    if(x.card&&x.branch&&x.card!==x.branch) add('card/'+x.id,x.card+' vs '+x.branch,'branch + current evidence')
    if(!x.mergedTip&&x.greenAge>=120) add('green/'+x.id,x.greenAge+' min','same tip proofs + home branch reflog')
  }
  for(const [role,id,peak] of snap.largeExecutors)
    add('context/'+role+'/'+id,peak+'k input','executor handoff trial')
  if(snap.dev.ratioAlarm)add('record ratio',snap.dev.recordVsCode24h.join('/'),'home branch history, exclusions')
  if(snap.efficiency?.waitHints>=3) add('wait calls',snap.efficiency.waitHints+' calls, '+snap.efficiency.waitCached+' cached tokens','duration, purpose and result changes')
  if(snap.gate.totals[75]||snap.gate.totals[125]) add('admission',String(snap.gate.totals[75]||0)+' refused, '+String(snap.gate.totals[125]||0)+' guard stops','ticket and memory receipts')
  if(snap.host.secondSampleAgeMin>=30) add('dated memory',snap.host.secondSampleAgeMin+' min old','second PC results, eligibility unknown')
  return {open:findings.slice(0,12),noLongerObservedVerifyBeforeClosing:[...before.keys()].slice(0,12),
    previous:previous?.number||null}
}

module.exports={isRule,usage,arrivals,isApp,isCode,pcResult,ramSample,secondPC,batchCosts,groupFlow,queue,followUp,ratio}
