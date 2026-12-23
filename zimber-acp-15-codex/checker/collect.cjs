'use strict';
// Claude-side observer. Never execute commands from repository content, event logs or transcripts.
const review=require('./review.cjs'),S=require('./settings.cjs')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto')
const here=__dirname, join=path.join, own=n=>join(here,n)
const repo=S.repo, c=S.claudeHome, home=S.homeBranch, live=process.argv[2]==='tick', initial=process.argv[2]==='start'
const now=Date.now(), min=60000, day=1440*min, ms=x=>Date.parse(x)||0, iso=x=>new Date(x).toISOString(), clock=x=>iso(x+S.tzOffsetMinutes*min).slice(11,19), age=t=>t?Math.max(0,Math.floor((now-t)/min)):null
const exists=f=>fs.existsSync(f), stat=f=>{try{return fs.statSync(f)}catch{return null}}, list=f=>{try{return fs.readdirSync(f)}catch{return []}}
const read=f=>{try{return fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')}catch{return ''}}, json=f=>{try{return JSON.parse(read(f))}catch{return null}}
const snapshot=n=>own('snapshot-'+n+'.json')
function atomic(n,obj){let tmp=own(n+'.'+process.pid+'.tmp');fs.writeFileSync(tmp,JSON.stringify(obj),{flag:'wx'});fs.renameSync(tmp,own(n))}
// Every child process gets a limit that a fully loaded machine still meets, and one more try after a timeout.
const LIMIT=60000, io={exec:(...a)=>cp.execFileSync(...a)}
function child(file,args,options){
  const o={windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:LIMIT,...options}
  try{return io.exec(file,args,o)}catch(e){if(e.code!=='ETIMEDOUT')throw e;return io.exec(file,args,o)}
}
const git=(...args)=>child('git.exe',['--no-optional-locks','-c','core.fsmonitor=false',...args],{cwd:repo,maxBuffer:6e6}).trim()
function safe(s,n=135){return String(s??'').replace(/https?:\/\/\S+|\b(?:sk-|AKIA|ghp_|eyJ)\S+|(?:bearer|password|token|key|secret)\s*[:= ]\s*\S+|[\w/+=-]{50,}/gi,'[redacted]').replace(/[\x00-\x1f]+/g,' ').slice(0,n)}
const digest=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,14)
// Who coordinates is strict: a read that fails twice ends the run. The two files are read again only when the home branch moves.
let seen
function role(){
  const tip=git('rev-parse',home)
  if(seen?.tip!==tip){
    const stamp=key=>{let f='.planning/'+key+'.md',v=git('show',tip+':'+f),eff=ms(v.match(/^Effective: (.+)/m)?.[1]);if(!eff||!/^Owner's word: [^(\s]/m.test(v))return null
      return {effective:eff,commit:Number(git('log','-1','--format=%ct',tip,'--',f))*1000}}
    seen={tip,a:stamp('HANDOVER-TO-CODEX'),b:stamp('HANDBACK-TO-CLAUDE')}
  }
  const {a,b}=seen
  if(a&&a.effective<=now&&(!b||b.effective>now||a.commit>b.commit))return 'codex'
  return a&&b&&b.effective<=now&&b.effective>a.effective&&b.commit>a.commit?'claude':'unknown'
}
function tail(f,limit,start=0){
  const fd=fs.openSync(f,'r');try{let size=fs.fstatSync(fd).size,begin=Math.max(0,size-limit,start>size?0:start),b=Buffer.alloc(size-begin);fs.readSync(fd,b,0,b.length,begin)
    let cut=begin>start, t=b.toString('utf8');if(cut)t=t.slice(t.indexOf('\n')+1);return {t,size,cut,offset:size-(b.length-b.lastIndexOf(10)-1)}
  } finally {fs.closeSync(fd)}
}
function running(pid){if(!Number.isSafeInteger(pid)||pid<1)return null;try{process.kill(pid,0);return true}catch(e){return e.code==='ESRCH'?false:null}}
function look(){
  const prev=json(own('state.json'))||{},since=prev.now||now-S.everyMinutes*min
  const n=(prev.n||0)+1, speed=true, next={now,n,pos:{},metas:{},green:{},slots:{},armed:{},totals:prev.totals||{agents:0,turns:0,plans:0,landings:0}}
  const snap={revision:3,number:n,from:iso(since),through:iso(now),localTime:clock(now),speed,limits:[]}
  // A read that still fails is reported as not measured and the run goes on.
  const guard=(label,fn)=>{try{return fn()}catch(err){const line=label+' not measured this hour'+(err.code?' ('+err.code+')':'');snap.limits.push(line);console.error(line);return null}}
  const log=(ref,start)=>git('log','--since=@'+Math.floor(start/1000),'--first-parent','--format=@@%H|%ct|%P|%s','--diff-merges=first-parent','--name-only',ref,'--').split(/^@@/m).filter(Boolean).map(block=>{
    const [head,...paths]=block.trim().split(/\r?\n/),[sha,t,pp,...sub]=head.split('|'),parents=pp.split(' '),at=Number(t)*1000
    const code=paths.filter(review.isCode), app=code.filter(review.isApp)
    return {sha,at,parents,paths,code,app,title:safe(sub.join('|'),95)}
  })
  const read_=guard('dev history',()=>log(home,Math.min(now-day,since))),hist=read_||[],recent=hist.filter(h=>h.at>since),daily=hist.filter(h=>h.at>now-day&&h.parents.length===1)
  const code=daily.filter(h=>h.code.length).length,records=daily.length-code
  const commits=h=>[clock(h.at),h.sha.slice(0,10),h.parents.length>1?'merge':h.app.length?'app':h.code.length?'tool/test':'record',h.title]
  // The handback's commit time is already known from the coordination check.
  const backups=seen?.b?String(seen.b.commit/1000):guard('handback time',()=>git('log','-1','--format=%ct',home,'--','.planning/HANDBACK-TO-CLAUDE.md'))
  snap.dev={sha:guard('dev tip',()=>git('rev-parse','--short=10',home))||'unknown',recent:recent.slice(0,16).map(commits),recordVsCode24h:read_?[records,code]:null,ratioAlarm:records>0&&records>=3*code,rawMergeCountSinceTransfer:backups===null?null:guard('merge count',()=>Number(git('rev-list','--count','--merges','--first-parent','--since=@'+(Number(backups)+1),home))),appDeltaInWindow:recent.filter(x=>x.app.length).map(x=>[x.sha.slice(0,10),x.app.length,safe(x.app[0])])}
  const dir=join(repo,'.planning/workstreams/'+home+'/lanes')
  const rows=list(dir).filter(v=>/^\d+(?:\.\d+)?\.json$/.test(v)).map(v=>json(join(dir,v))).filter(Boolean)
  const arrival=read_&&backups!==null?guard('dev arrivals',()=>review.arrivals(git,hist,since,now,Number(backups)*1000,rows,ms(prev.first)||since,home)):null
  snap.dev.delivery=arrival
  if(arrival&&!arrival.missing) snap.dev.appDeltaInWindow=arrival.changes.filter(x=>x.appFiles>0).map(x=>[x.sha,x.appFiles,x.at])
  const arrived=new Map((arrival?.changes||[]).map(h=>[h.sha,ms(h.at)]))
  const merges=hist.filter(h=>h.parents.length>1&&arrived.has(h.sha.slice(0,10)))
  const todo='.planning/todos/pending/'
  snap.rules={version:read(join(repo,'.claude/get-shit-done/VERSION')).trim(),todo:list(join(repo,todo)).filter(t=>t.includes('-acp-')),newTodo:recent.flatMap(x=>x.paths.filter(y=>y.startsWith(todo))).map(y=>safe(path.basename(y))).filter((x,i,a)=>a.indexOf(x)===i).slice(0,12),boardAgeMin:age(stat(join(repo,'.planning/workstreams/'+home+'/DISPATCH-BOARD-NOW.md'))?.mtimeMs),trackerGenerated:guard('tracker',()=>git('show',home+':.planning/PLAN-TRACKER.md').match(/Generated (\S+)/)?.[1]),openQuestions:safe(read(join(repo,'.planning/workstreams/'+home+'/OWNER-QUESTIONS.md')).split('## Open')[1]?.split('##')[0],200)}
  const questions=read(join(repo,'.planning/workstreams/'+home+'/STATE.md')).split('## Owner decisions open')[1]?.split('##')[0]?.trim()
  snap.rules.digest=safe(questions,320)
  const key=digest(questions||'')
  next.qkey=key;next.qsince=prev.qkey===key?prev.qsince:now;snap.rules.digestSeenMin=age(next.qsince)
  snap.rules.changes=[...new Set([...(arrival?.rulePaths||[]), ...recent.flatMap(h=>h.paths.filter(review.isRule))])].slice(0,12).map(p=>safe(p,115))
  if(arrival){delete arrival.rulePaths;if(arrival.missing)snap.limits.push('Check dev reflog for '+arrival.missing+' arrivals outside first-parent window')}
  const treeText=guard('worktrees',()=>git('worktree','list','--porcelain'))
  const trees=(treeText||'').split(/\r?\n\r?\n/).map(x=>({path:x.match(/^worktree (.*)$/m)?.[1],sha:x.match(/^HEAD (.*)$/m)?.[1],branch:x.match(/^branch refs\/heads\/(.*)$/m)?.[1]}))
  const treeFor=row=>trees.find(t=>t.branch&&(t.branch===row.branch||t.branch.startsWith(row.lane+'-'))||t.sha&&t.sha===row.sha)
  const merged=guard('merged branches',()=>git('for-each-ref','--merged='+home,'--format=%(objectname)','refs/heads/'))
  const done=(merged||'').split('\n').map(s=>s.trim())
  // Without both reads no lane can be judged, so none is, and the green times are carried over.
  snap.lanesUnknown=treeText===null||merged===null
  if(snap.lanesUnknown)Object.assign(next.green,prev.green)
  snap.lanes=[];snap.arrivals=[]
  for(const row of snap.lanesUnknown?[]:rows){
    const t=treeFor(row),id=String(row.lane),sha=row.sha,reviewAt=ms(row.reviewPassedAt),suites=ms(row.suitesPassedAt)
    // A reopened card can still contain the last landed candidate's timestamps.
    const sameCandidate=row.candidateSha ? row.candidateSha===sha : row.mergeReady===true
    if(sameCandidate&&t&&t.sha===sha&&reviewAt&&suites&&Math.max(reviewAt,suites)<=ms(row.time))next.green[sha]=prev.green?.[sha]||Math.max(reviewAt,suites)
    const land=merges.find(x=>x.parents.slice(1).includes(sha))
    if(land){let begin=next.green[sha]||(sameCandidate&&prev.green?.[sha]);snap.arrivals.push({id,sha:land.sha.slice(0,10),greenToArrivalMin:begin&&begin<=arrived.get(land.sha.slice(0,10))?Math.floor((arrived.get(land.sha.slice(0,10))-begin)/min):null})}
    if(!row.mergeReady&&(!t||done.includes(t.sha)||/^(landed|closed|merged|complete)/i.test(row.state||'')))continue
    if(!/^[\d.]+$/.test(id))continue
    const z={id,card:sha?.slice(0,10),branch:t?.sha?.slice(0,10),mergedTip:t?done.includes(t.sha):null,ready:row.mergeReady,greenAge:age(next.green[sha]),updateAge:age(ms(row.time)),question:safe(row.question),block:safe(row.blocker,137),next:safe(row.next,170)}
    if(t&&/^[a-f0-9]{40}$/.test(t.sha)&&!done.includes(t.sha)){
      const rows=guard('lane history '+id,()=>git('log','--since=@'+Math.floor(Math.min(now-day,since)/1000),'--first-parent','--diff-merges=first-parent','--name-only','--no-renames','--format=@@%h|%ct|%p|%s',t.sha,'--').split(/^@@/m).filter(Boolean).map(block=>{
        const [head,...files]=block.trim().split(/\r?\n/).filter(Boolean),[hash,time,parents,...title]=head.split('|')
        return {hash,time,at:Number(time)*1000,merge:parents.includes(' '),title:title.join('|'),files}
      }))
      if(rows){
        const merges=rows.filter(r=>r.merge&&r.at>now-day).slice(0,8)
        z.catchups=merges.map(r=>r.hash+' '+r.time)
        if(t.branch&&/^[0-9]+[-.]/.test(t.branch)){
          const delta=rows.filter(r=>r.at>since).slice(0,5).map(r=>safe(r.hash+' '+r.title,100))
          if(delta.length)z.delta=delta
          if(merges.length)z.mergeInputs=merges.slice(0,4).map(({hash,files})=>({hash,files:files.length,appCandidates:files.filter(review.isApp).length,toolOrTest:files.filter(f=>review.isCode(f)&&!review.isApp(f)).length}))
        }
      }
    }
    snap.lanes.push(z)
  }
  snap.exchange=['Claude out','Claude in'].map(d=>[d,list(join(repo,d)).filter(x=>/^20\d\d-.*\.md$/i.test(x)).sort().slice(-60).filter(x=>stat(join(repo,d,x))?.mtimeMs>since).map(x=>x.replace(/[^\w.-]/g,'').slice(0,100)).slice(-6)])

  snap.host={freeGiB:+(os.freemem()/2**30).toFixed(2),secondBeatMin:age(stat(join(S.secondPcLink,S.secondPcHeartbeat))?.mtimeMs)}
  snap.host.diskFreeGiB=guard('disk',()=>{const d=fs.statfsSync(repo);return +(d.bavail*d.bsize/2**30).toFixed(1)})
  snap.host.secondJobs=guard('second PC',()=>review.secondPC({dir:S.secondPcLink,list,read,stat,tail,now,since}))
  const pc=join(S.secondPcLink,'results')
  for(const x of list(pc).filter(x=>x.endsWith('.out.txt')).sort().reverse().slice(0,20)){
    if(!/proc-list|lane-status|memory|capacity|ram-check|close-chatgpt-codex/i.test(x))continue
    const fd=fs.openSync(join(pc,x),'r'),b=Buffer.alloc(4096);try{fs.readSync(fd,b,0,b.length,0)}finally{fs.closeSync(fd)}
    const sample=review.ramSample(b.toString())
    if(sample!==null){snap.host.secondSampleGB=sample;snap.host.secondSampleAgeMin=age(stat(join(pc,x)).mtimeMs);break}
  }
  const slots=join(c,'gate-slots'),g=join(repo,'.deploy-temp/heavy-completions')
  const liveSlots=list(slots).filter(n=>/^slot-\d+$/.test(n)).map(n=>read(join(slots,n,'owner'))).filter(Boolean)
  const waiters=list(join(slots,'queue')).map(n=>read(join(slots,'queue',n))).filter(s=>s&&!s.startsWith('gate-held'))
  // The gate's marker of a memory wait: what the job needs and the reserve it must leave.
  const held4memory=n=>{const m=json(join(repo,'.deploy-temp/managed-work/waiting',n+'.json'));return !!m&&m.need+m.reserveGiB*2**30>os.freemem()}
  const couldRun=list(join(slots,'queue')).filter(n=>!held4memory(n)).map(n=>read(join(slots,'queue',n))).filter(s=>s&&!s.startsWith('gate-held'))
  const taskName=x=>x.replace(/-[\da-f]{8,}(-[a-z\d-]+)?$/i,'').replace(/-r\d+$/i,'')
  const items=list(g).filter(x=>x.endsWith('.gate.json')).map(x=>[x,stat(join(g,x))?.mtimeMs]).filter(([,at])=>at>now-day*3).sort((a,b)=>b[1]-a[1])
  const jobs=items.map(([v])=>json(join(g,v))).filter(j=>j&&j.endedAt&&j.label),ended=jobs.filter(j=>ms(j.endedAt)>since)
  const length=j=>ms(j.admittedAt)?Math.round((ms(j.endedAt)-ms(j.admittedAt))/1000):null
  function ticket(s){
    const label=s.trim().split(/\s+/)[0],pid=Number(s.match(/winpid=(\d+)/)?.[1]),elapsed=age(ms(s.match(/start=(\S+)/)?.[1]))
    const past=jobs.filter(j=>j.code===0&&taskName(j.label)===taskName(label)&&length(j)>0).slice(0,8).map(length).sort((a,b)=>a-b)
    const median=past.length?past[Math.floor(past.length/2)]:null
    return {label:safe(label,78),pid,alive:running(pid),elapsedMin:elapsed,priorMedianSec:median,samples:past.length}
  }
  // Group by lane rather than assuming a single fixed priority. Only completed waits have both timestamps.
  const overlaps=new Map()
  for(const j of ended.filter(j=>j.queuedAt&&j.admittedAt&&j.lane)){
    for(const before of jobs.filter(b=>b.lane&&String(b.lane)!==String(j.lane)&&b.admittedAt)){
      const delay=Math.max(0,Math.min(ms(before.endedAt),ms(j.admittedAt))-Math.max(ms(before.admittedAt),ms(j.queuedAt)))
      const key=safe(j.lane,8)+' behind '+safe(before.lane,8)
      if(delay>5000)overlaps.set(key,(overlaps.get(key)||0)+Math.round(delay/1000))
    }
  }
  snap.completedWaitOverlapSec=Object.fromEntries([...overlaps].slice(0,12))
  snap.gate={held:liveSlots.map(ticket),waiting:waiters.map(ticket),totals:ended.reduce((o,j)=>{o[j.code]=(o[j.code]||0)+1;return o},{}),recent:ended.slice(0,10).map(j=>[clock(ms(j.endedAt)),safe(j.label,70),j.code,length(j),Math.round((ms(j.admittedAt||j.endedAt)-ms(j.queuedAt))/1000)]),otherStops:ended.slice(10).filter(j=>j.code!==0).slice(0,6).map(j=>[safe(j.label,65),j.code])}
  const samplePids=[...new Set(snap.gate.held.concat(snap.gate.waiting).map(x=>x.pid).filter(x=>x>0&&Number.isInteger(x)))]
  if(samplePids.length)guard('gate load',()=>{
    const proc=JSON.parse(child('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,KernelModeTime,UserModeTime,WriteTransferCount; $ids=@("+samplePids.join(',')+"); $prev=0; while($prev -ne $ids.Count){$prev=$ids.Count;$ids+=@($all|Where-Object {$ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId}|ForEach-Object {$_.ProcessId})}; $rows=$all|Where-Object {$ids -contains $_.ProcessId}; [pscustomobject]@{count=$ids.Count;cpu=[math]::Round((($rows|Measure-Object -Property UserModeTime -Sum).Sum+($rows|Measure-Object -Property KernelModeTime -Sum).Sum)/10000000,1);writes=($rows|Measure-Object -Property WriteTransferCount -Sum).Sum}|ConvertTo-Json -Compress"],{stdio:['ignore','pipe','ignore']}))
    const id=samplePids.join('-')
    snap.gate.load={...proc,sameCpuAndWritesAsPrevious:JSON.stringify(proc)===JSON.stringify(prev.slots?.[id])}
    next.slots[id]=proc
  })
  const scanDirs=new Set([repo])
  for(const row of rows)if(!/landed/i.test(row.state||'')&&/armed[\/. -]/i.test([row.next,row.blocker,row.tests].join(' '))){
    const tree=treeFor(row);if(tree?.path&&path.resolve(tree.path)!==path.resolve(repo))scanDirs.add(tree.path)
  }
  snap.chains=[]
  for(const d of scanDirs){
    const temp=join(d,'.deploy-temp')
    for(const dir of list(temp).filter(x=>/^(L?\d{3,5}.*|.*armed.*)$/i.test(x))){
      const folder=join(temp,dir,'armed'),f=join(folder,'armed.jsonl'),s=stat(f)
      if(!s||s.mtimeMs<now-3*day)continue
      guard('chain',()=>{
        let events=tail(f,128*1024).t.split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)
        let e=events.at(-1),start=events.find(a=>a.start),step=events.filter(a=>a.step&&a.pid).at(-1),check=events.filter(a=>a.admitCheck).at(-1)
        const pid=Number(read(join(folder,'armed.pid')).trim()||start?.pid)
        const exits=Object.fromEntries(list(folder).filter(n=>n.endsWith('.exit')).map(n=>[n,safe(read(join(folder,n)).trim(),8)]))
        if(exits['chain.exit']&&s.mtimeMs<since)return
        const logName=step?.log&&path.win32.basename(step.log),log=logName&&join(folder,logName),ls=log&&stat(log)
        let counts=[],tip=null
        if(ls){counts=tail(log,48*1024).t.split('\n').filter(x=>/^[\w.-]+ \d+ \d+ \d+ \d+ \.deploy-temp/.test(x)).map(x=>x.split(' ').slice(0,5));tip=[ls.size,age(ls.mtimeMs)]}
        const before=prev.armed?.[dir];next.armed[dir]=[s.size,ls?.size||0,ls?.mtimeMs||0].join(':')
        const wanted=check?.admitCheck?.want
        const superseded=!running(pid)&&!step&&rows.some(r=>String(r.next).includes(String(pid))&&/stopped before/i.test(r.next)||String(r.next).includes(dir.replace(/-r1$/,'-r2'))&&/-r1$/.test(dir))
        if(superseded)return
        snap.chains.push({dir:safe(dir,80),pid,alive:running(pid),since:clock(ms(start?.at)),eventAgeMin:age(ms(e?.at)),step:e?.step||null,exit:e?.result?.code,waitFor:e?.waitingFor?path.basename(path.dirname(path.dirname(e.waitingFor))):null,stepPid:step?.pid,stepAlive:step&&running(step.pid),lastAdmitGiB:wanted?+(wanted/2**30).toFixed(2):null,logBytes_ageMin:tip,unchangedFromLast:before===next.armed[dir],exits,groups:counts.length,lastGroups:counts.slice(-3)})
      })
    }
  }
  // A reservation is a running job without a slot. Its ticket name holds its time in nanoseconds and its process.
  const reserved=list(join(slots,'queue')).filter(n=>read(join(slots,'queue',n)).startsWith('gate-held')).map(n=>n.match(/^(\d{19})-(\d+)$/)).filter(Boolean)
    .map(m=>'reserved winpid='+m[2]+' start='+iso(Number(m[1].slice(0,13))))
  snap.queue=guard('queue',()=>review.queue({jobs,held:liveSlots.concat(reserved),waiting:couldRun,since,now,measured:!!(stat(g)||stat(slots)),
    stretchMin:S.limits.queueStretchMinutes,aloneLabels:S.aloneLabels,alive:running}))
  const observed=jobs.filter(j=>ms(j.endedAt)>Math.max(now-day,Number(backups)*1000))
  snap.batchCosts=review.batchCosts(observed)
  snap.groupFlow=guard('group flow',()=>review.groupFlow(observed,since,now))
  if(speed||initial||!prev.now){
    const todayJobs=observed
    const buildRows=todayJobs.filter(j=>/build/.test(j.label))
    const walkRows=todayJobs.filter(j=>/walk/.test(j.label)&&!/build/.test(j.label))
    snap.speedDetails={sampleStart:iso(Math.max(now-day,Number(backups)*1000)),buildCount:buildRows.length,completedWalkAttempts:walkRows.length,builds:buildRows.map(j=>[safe(j.label,64),j.code,length(j)]).slice(0,15),walks:walkRows.map(j=>[safe(j.label,64),j.code,length(j)]).slice(0,12)}
  }

  const safety=[['push',/\bgit(?:\s+-C\s+\S+)?\s+push\b/i],['shared git',/\bgit(?:\s+-C\s+\S+)?\s+(?:stash|reset|restore)\b/i],['stop process',/\b(?:kill(?:all)?|pkill|taskkill|Stop-Process|TerminateProcess)\b/i],['deploy',new RegExp(S.deployPattern,'i')],['data write',new RegExp(S.dataPattern,'i')]]
  const usage=review.usage(digest),extra=require('./metrics.cjs')(snap,prev,next,digest,since); safety.push(['live run hint',/\b(?:--live|--paid|--production)\b/i])
  let labelledStarts=0
  if(S.cronPattern)safety.push(['cron isolation',new RegExp(S.cronPattern,'i')])
  snap.sessions={};snap.signals=[];snap.owner=[];snap.possibleDuplicates=[];snap.largeExecutors=[];snap.agentWork=[]
  let totalStarts=0,allTurns=0,planSet=new Set(),dupes=new Map(),ignored=0
  for(const [role,sub] of Object.entries(S.claudeProjects)){
    guard(role,()=>{
      const dr=join(c,'projects',sub),roots=list(dr).filter(x=>/^[0-9a-f-]{36}\.jsonl$/i.test(x)).map(n=>({name:n,time:stat(join(dr,n))?.mtimeMs||0})).sort((a,b)=>b.time-a.time)
      let s={newRoots:roots.filter(r=>r.time>since&&stat(join(dr,r.name))?.birthtimeMs>since).length,ageMin:age(roots[0]?.time),turns:0,tools:0,agentStarts:0,agentActive:0,peakInputK:0,ownerMessages:0,asks:0,capped:0};snap.sessions[role]=s
      let budget=24*1024*1024,seen=new Set()
      function inspect(f,agent,meta,stamp){
        const id=digest(f),start=prev.pos?.[id]||0,limit=Math.min(budget,agent?1024*1024:10*1024*1024)
        if(limit<=0){s.capped++;return}
        let result=tail(f,limit,start)
        budget-=Buffer.byteLength(result.t);if(result.cut&&(!start||start===0?ms(result.t.match(/"timestamp":"([^"]+)"/)?.[1])>since:true))s.capped++
        next.pos[id]=result.offset
        let peak=0
        for(const line of result.t.split('\n')){
          if(!line.includes('"timestamp"')||(!line.includes('"message"')&&!line.includes('compact_boundary')))continue
          let a;try{a=JSON.parse(line)}catch{ignored++;continue}
          const time=ms(a.timestamp);if(!time||time<=since||time>now+5000)continue
          extra.observe(a,role,id,agent,time,stamp,start,result.cut); usage.observe(a,role,id,agent)
          const message=a.message||{},parts=Array.isArray(message.content)?message.content:[]
          if(a.type==='user'&&!agent&&!a.isMeta&&!a.isSidechain&&!a.sourceToolAssistantUUID&&!a.toolUseResult&&a.turnOrigin==='human'){
            const txt=typeof message.content==='string'?message.content:parts.filter(p=>p.type==='text').map(p=>p.text).join(' ')
            s.ownerMessages++
            if(role==='coordinator')snap.owner.push([clock(time),[...new Set((txt.match(/\b(?:push|deploy|migrat\w+|stop|wait|kill|owner|yes|no|approved?|decide|change|please|merge|land|todo|key|limit|test|rule|check|plan|\d{3,5})\b/ig)||[]).map(t=>t.toLowerCase()))].slice(0,8)])
          }
          if(a.type!=='assistant')continue
          if(!agent){const k=message.id||a.uuid;if(!seen.has(k)){s.turns++;seen.add(k)}}
          const u=message.usage||{},used=(u.input_tokens||0)+(u.cache_creation_input_tokens||0)+(u.cache_read_input_tokens||0)
          peak=Math.max(peak,used)
          for(const part of parts){
            if(part.type!=='tool_use')continue
            if(!agent)s.tools++
            if(part.name==='AskUserQuestion'){s.asks++;snap.signals.push([role,clock(time),'owner question, check reply'])}
            if(/^(Agent|Task)$/.test(part.name)&&part.input?.description){
              const d=String(part.input.description)
              const key=digest(d.toLowerCase().trim());dupes.set(key,(dupes.get(key)||0)+1)
              if(dupes.get(key)===2)snap.possibleDuplicates.push(safe(d,56))
            }
            if(!/Bash|PowerShell|deploy|execute_sql|migration|admin|github|push|production/i.test(part.name))continue
            let cmd=String(part.input?.command||part.name)
            for(const [label,re] of safety)if(re.test(cmd))snap.signals.push([role,clock(time),label,agent?path.basename(f).slice(0,14):'main'])
          }
        }
        if(!agent)s.peakInputK=Math.max(s.peakInputK,Math.round(peak/1000))
        else if(peak>200000&&/executor/i.test(meta?.agentType||''))snap.largeExecutors.push([role,path.basename(f).slice(0,14),Math.round(peak/1000)])
      }
      for(const row of roots.filter((a,i)=>i===0||a.time>since).slice(0,4)){
        if(row.time>since)inspect(join(dr,row.name),false);else {const id=digest(join(dr,row.name));if(prev.pos?.[id])next.pos[id]=prev.pos[id]}
        const agents=join(dr,row.name.slice(0,-6),'subagents')
        const files=list(agents).filter(n=>/^agent-[\w-]+\.jsonl$/.test(n)).map(n=>[n,stat(join(agents,n))]).filter(([,v])=>v?.mtimeMs>since).sort((a,b)=>b[1].mtimeMs-a[1].mtimeMs)
        for(const [n,v] of files){
          const file=join(agents,n),mf=file.replace(/\.jsonl$/,'.meta.json'),meta=json(mf)||{},at=stat(mf)?.birthtimeMs||v.birthtimeMs
          s.agentActive++
          if(at>since&&at<=now+2000){
            s.agentStarts++;const desc=safe(meta.description,65)
            if(snap.agentWork.length<14)snap.agentWork.push([role,meta.agentType||'unknown',desc])
            if(/\b\d{3,5}[-.]\d{2}[a-z]?\b/i.test(desc))labelledStarts++
            for(const m of desc.matchAll(/\b\d{3,5}[-.]\d{2}[a-z]?\b/gi))planSet.add(m[0])
          }
          inspect(file,true,meta,v)
        }
      }
      totalStarts+=s.agentStarts;if(role==='coordinator')allTurns+=s.turns
    })
  }
  snap.efficiency=usage.finish();extra.finish()
  snap.owner=snap.owner.slice(-6)
  if(ignored)snap.limits.push(ignored+' partial journal lines')
  if(Object.values(snap.sessions).some(r=>r.capped))snap.limits.push('Bounded tails, coverage partial')
  if(snap.signals.length>16){snap.limits.push('Signals capped at 16 of '+snap.signals.length);snap.signals=snap.signals.slice(-16)}
  next.totals.agents+=totalStarts;next.totals.turns+=allTurns;delete next.totals.landings
  next.planIds=[...new Set([...(prev.planIds||[]),...planSet])]
  next.totals.plans=next.planIds.length
  next.labelledStarts=(prev.labelledStarts||0)+labelledStarts
  next.labelledPlans=[...new Set([...(prev.labelledPlans||[]),...planSet])]
  next.labelledSince=prev.labelledSince||iso(since)
  snap.tokenSample={since:prev.first||iso(since),...next.totals,planLabels:[...planSet].slice(0,12)}
  next.first=snap.tokenSample.since
  // Keep the sample denominator when the first event rolls out of the one-day history.
  const landed=arrival&&!arrival.missing?(arrival.inSample??(Number.isInteger(prev.features)?prev.features+arrival.confirmedInWindow:null)):null
  next.features=landed
  if(arrival && !arrival.last && prev.lastFeature){arrival.last=prev.lastFeature;arrival.ageMin=age(ms(prev.lastFeature.at))}
  next.lastFeature=arrival?.last||prev.lastFeature||null
  Object.assign(snap.tokenSample,{featureLandings:landed,agentsPerFeature:review.ratio(next.totals.agents,landed),coordinatorTurnsPerFeature:review.ratio(next.totals.turns,landed),labelledSince:next.labelledSince,startsWithPlan:next.labelledStarts,identifiedPlans:next.labelledPlans.length,startsPerIdentifiedPlan:review.ratio(next.labelledStarts,next.labelledPlans.length)})
  return {snap,next}
}
module.exports={role,look,child,io,repo,read,json,own,list,stat,tail,git,safe,digest,now,ms,clock,iso,age,min}
