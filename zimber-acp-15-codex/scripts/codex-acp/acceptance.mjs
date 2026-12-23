// Wall-clock intervals can overlap. Never charge unknown time to a lane as idle.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync, readdirSync, appendFileSync, lstatSync, openSync, readSync, closeSync, writeFileSync,realpathSync,existsSync} from 'node:fs'
import {join,resolve,dirname,basename,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {homedir} from 'node:os'
import {createRequire} from 'node:module'
import {appInput} from './lane-admission.mjs'
import {localClaims} from './lane-activity.mjs'
import {frameworkFile} from './layout.mjs'
const {linkedGate,nonstart}=createRequire(import.meta.url)(frameworkFile('heavy-ticket.cjs'))
const {acpOff,readCard}=createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'))
import {dayStart,lastGreen,stepAside,contenders,dispatch,asideLine,independentReviewer} from './step-aside.mjs'

const file=fileURLToPath(import.meta.url)
const main=resolve(dirname(file),'../..')
const min=60000, threshold=180*min
const valid=id=>/^\d{3,4}$/.test(id)
const log=(root,id)=>join(root,'.deploy-temp','acceptance-'+id+'.jsonl')
function history(root,id) {
  try { return readFileSync(log(root,id),'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s)) }
  catch(e) { if(e.code==='ENOENT') return []; throw e }
}
export function readyEvidence(root,id,status,until) {
  if(!valid(id)) return
  const first=Date.parse(status?.firstReadyAt)
  let earliest=first>0&&first<=until&&/^[a-f0-9]{40}$/.test(status?.firstReadySha)?first:Infinity
  if(root) try {
    for(const row of history(root,id)) {
      if(row.kind==='ready'&&Number.isSafeInteger(row.end)&&row.end>0&&row.end<=until) earliest=Math.min(earliest,row.end)
    }
  } catch { /* missing or malformed evidence cannot supply a ready timestamp */ }
  if(Number.isFinite(earliest)) return earliest
}
function slot(id,job,ticket,end) {
  const start=Date.parse(ticket.queuedAt)
  const stop=Date.parse(ticket.admittedAt??ticket.refusedAt??ticket.withdrawnAt)
  if(start>0&&stop>=start&&stop<=end) return {id,job,kind:'slot',start,end:stop}
}
function jobs(root,now) {
  const dir=join(root,'.deploy-temp/heavy-completions'), rows=new Map()
  const files=new Set(names(dir))
  for(const name of files) {
    if(!/^[a-f0-9-]{36}(\.gate)?(\.running)?\.json$/.test(name)) continue
    const active=name.includes('.running.'), gate=name.includes('.gate.')
    if(active&&files.has(name.replace('.running.','.'))) continue
    const x=json(dir,name)
    if(!valid(x?.lane)||x.id!==name.slice(0,36)||x.outcome==='startup-failed'||x.reusedCheck) continue
    const end=active?now:Date.parse(x.endedAt)
    if(!(end>0&&end<=now)) continue
    let ticket=x
    if(active&&x.pendingAdmission) {
      try { ticket=linkedGate(x,dir,true) } catch { continue }
      if(!ticket) continue
    }
    // A standalone suite/control has no detached parent. Retain its wait
    // only. Its work is measured separately by the suite or control receipt.
    // While waiting, only observedWaits can establish a fresh queue end.
    // A stranded running file is not proof of a live ticket.
    if(gate||nonstart(ticket)||active&&ticket.queuedAt&&!ticket.admittedAt) {
      if(gate&&x.parent) continue
      const wait=slot(String(x.lane),x.id,ticket,end)
      if(wait) rows.set(x.id,wait)
      continue
    }
    const mode=x.label?.match(/^\d+-(walk-build|walk|split|generate|types)-/)?.[1]
    if(!mode) continue
    const kind=mode!=='walk'?'build':/-walk-dev-/.test(x.label)?'compare':'walk'
    const sha=x.label.match(/-([a-f0-9]{10,40})-/)?.[1]
    rows.set(x.id,{id:String(x.lane),job:x.id,kind,mode,queued:Date.parse(ticket.queuedAt),
      start:Date.parse(ticket.admittedAt??x.startedAt??x.supervisorStartedAt),end,active,
      outcome:!active&&x.code===0&&x.outcome==='passed'?'passed':x.outcome!=='passed'?x.outcome:undefined,
      check:sha&&mode+'-'+sha})
  }
  return [...rows.values()]
}

function union(rows) {
  let total=0,last=0
  for(const {start,end} of [...rows].sort((a,b)=>a.start-b.start)) {
    total+=Math.max(0,end-Math.max(last,start))
    last=Math.max(last,end)
  }
  return total
}
const workKinds=['sweep','build','walk','compare','merge']
const remedies={
  slot:'prepare the next queued lane before release and hand off on admission',
  round:'send the slot handoff directly on release',
  worker:'assign the next step to the current worker before it returns',
  decision:'record solo or combined at the second pass',
  unknown:'record both ends of the next uncovered interval in acceptance.mjs'
}

// Partition wall time. Work wins over waits. Two different simultaneous
// explanations are ambiguous, so their shared portion stays unknown.
export function delays(first,until,rows) {
  const changes=[]
  const add=(kind,a,b)=>{
    const start=Math.max(first,a), end=Math.min(until,b)
    if(!(a>0&&end>start)) return
    changes.push([start,kind,1],[end,kind,-1])
  }
  for(const row of rows) {
    const {kind,start,end}=row
    if(workKinds.includes(kind)) add('active',start,end)
    else if(kind==='wait'||kind==='slot') add('slot',start,end)
    else if(['round','worker','decision'].includes(kind)) add(kind,start,end)
    // The old inventory timestamp is preparation, never a queue ticket.
    if(workKinds.includes(kind)&&!row.inventory) add('slot',row.queued,start)
  }
  const totals={active:0,slot:0,round:0,worker:0,decision:0,unknown:0}
  const counts={}
  let at=first
  changes.push([until,'active',0])
  for(const [next,kind,change] of changes.sort(([a],[b])=>a-b)) {
    const present=Object.keys(counts).filter(k=>counts[k]>0)
    const bucket=counts.active?'active':present.length===1?present[0]:'unknown'
    totals[bucket]+=next-at
    counts[kind]=(counts[kind]??0)+change
    at=next
  }
  return totals
}

// Retain measured intervals only. Neither an unconfirmed wake nor a lane
// describing itself as waiting establishes a queue interval.
export function observedWaits(id,data,until,prior=[]) {
  const spans=new Map()
  function keep(kind,start,end) {
    if(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>0&&end>start&&end<=until)
      spans.set(kind+start,[kind,start,end])
  }
  for(const row of prior) keep(...row)
  // A ticket can disappear before the next report. Keep its last verified
  // end and extend only on a fresh observation, clipped to the report cutoff.
  for(const ticket of data.claims?.tickets??[]) {
    if(ticket.lane===id) keep('slot',ticket.start,Math.min(until,ticket.end))
  }
  const w=data.wake
  if(w?.lastAck?.startsWith?.('ROUND-'+w.firedAt+'-')&&!w.pending&&w.queuedAt>=w.firedAt&&w.pickedAt>=w.queuedAt) {
    for(const slot of w.batch?.slots??[]) {
      const release=Number(/^SLOT-(\d{13})-\d+$/.exec(slot?.id)?.[1])
      if(slot?.lane===id&&release<=w.firedAt) keep('round',release,w.pickedAt)
    }
  }
  for(const agent of data.sessions??[]) {
    if(new RegExp('^lead[-_]?'+id+'$','i').test(agent.name)) keep('worker',agent.created,agent.periods?.[0]?.[0])
  }
  const row=data.statuses?.[id]
  if(['combined','solo'].includes(row?.landingDecision)&&row.sha===data.phases?.rows.find(r=>r.id===id)?.head&&
    row.reviewPassedSha===row.sha&&row.suitesPassedSha===row.sha) {
    const start=Math.max(Date.parse(row.reviewPassedAt),Date.parse(row.suitesPassedAt))
    const end=Date.parse(row.landingDecisionAt)
    if(end<=Date.parse(row.time)) keep('decision',start,end)
  }
  return [...spans.values()].slice(-24)
}

function dailyDelay(landing,now) {
  let top,unknown
  for(const [id,v] of Object.entries(landing)) {
    if(v.timing?.day!==dayStart(now)) continue
    for(const kind of Object.keys(remedies)) {
      const ms=v.timing.today[kind]
      if(kind==='unknown') {
        if(ms>(unknown?.ms??0)) unknown={id,kind,ms}
      } else if(ms>(top?.ms??0)) top={id,kind,ms}
    }
  }
  const show=({id,kind,ms})=>id+' '+kind+' '+(ms/min).toFixed(1)+'m'
  const action=top??unknown
  return 'Today local time largest measured lane delay '+(top?show(top):'none')+
    (unknown?' | largest unclassified '+show(unknown):'')+
    (action?' | '+action.id+' '+remedies[action.kind]:'')
}

export function assess(first,now,rows,lines) {
  const relevant=rows.filter(r=>r.end>=first&&r.end<=now)
  const walks=relevant.filter(r=>r.kind==='walk'&&!r.active).sort((a,b)=>a.end-b.end)
  const elapsed=now-first
  const stop=elapsed>=threshold||walks.length>=3
  const after=Math.max(first,elapsed>=threshold?first+threshold:0,walks.length>=3?walks.at(-1).end:0)
  const reviewed=relevant.some(r=>r.kind==='cause'&&r.end>=after&&r.cause&&r.change)
  const slow=elapsed>=120*min&&lines!=null&&lines<=50
  const measured=relevant.filter(r=>r.start>0&&r.end>=r.start).map(r=>({...r,start:Math.max(first,r.start)}))
  const sums={}
  for(const kind of new Set(measured.map(r=>r.kind))) sums[kind]=union(measured.filter(r=>r.kind===kind))
  const steps=measured.filter(r=>workKinds.includes(r.kind))
  const active=union(steps)
  const between=steps.length?Math.max(...steps.map(r=>r.end))-Math.min(...steps.map(r=>r.start))-active:0
  const groups=[]
  for(const group of new Set(steps.filter(r=>r.kind==='sweep').map(r=>r.group))) {
    const set=steps.filter(r=>r.kind==='sweep'&&r.group===group)
    const start=Math.min(...set.map(r=>r.queued>0?Math.min(r.queued,r.start):r.start))
    const span=Math.max(...set.map(r=>r.end))-Math.max(first,start)
    const work=union(set)
    groups.push({span,work,gap:span-work})
  }
  const builds=measured.filter(r=>r.kind==='build'&&!['types','generate'].includes(r.mode))
  const aborted=builds.filter(r=>r.aborted).length
  const stages=union(measured.filter(r=>['compile','types','generate'].includes(r.kind)))
  return {hold:stop&&!reviewed,slow,walks:walks.length,sums,active,between,groups,uncovered:elapsed-active,
    builds:builds.length-aborted,aborted,unstaged:Math.max(0,(sums.build??0)-stages)}
}
function churn(root,head,first) {
  if(!/^[a-f0-9]{40}$/.test(head)) return
  try {
    const raw=execFileSync('git',['log','--first-parent','--no-merges','--format=','--since=@'+Math.floor(first/1000),
      '--no-ext-diff','--no-renames','--numstat','-z',head,'--'],{
      cwd:root,windowsHide:true,encoding:'utf8',timeout:3000,maxBuffer:4*1024*1024})
    let n=0
    for(const row of raw.split('\0').filter(Boolean)) {
      const [a,d,...path]=row.split('\t')
      if(!appInput(path.join('\t'))) continue
      if(a==='-') return
      n+=Number(a)+Number(d)
    }
    return n
  } catch { return undefined }
}

// Read the local thread index only, never prompts or transcripts. The lane
// number in an agent name is an attribution estimate. A span is not CPU time.
export function agentStats(db,id,first,until) {
  const rows=db.prepare('SELECT agent_path,created_at,updated_at,tokens_used FROM threads WHERE created_at>=? AND created_at<=? AND agent_path LIKE ?')
    .all(Math.ceil(first/1000),Math.floor(until/1000),'%'+id+'%')
    .filter(r=>new RegExp('(^|[^0-9])'+id+'([^0-9]|$)').test(r.agent_path))
  const result={count:rows.length,tokens:0,agent:0}
  for(const r of rows) {
    const duration=Math.max(0,Math.min(until,r.updated_at*1000)-r.created_at*1000)
    result.agent+=duration
    result.tokens+=r.tokens_used
    const kind=/control|compar/i.test(r.agent_path)?'compare':/merge|catchup/i.test(r.agent_path)?'merge':null
    if(kind) result[kind]=(result[kind]??0)+duration
  }
  return result
}
function threadIndex() {
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite')
  return new DatabaseSync(join(homedir(),'.codex/state_5.sqlite'),{readOnly:true})
}
function agents(id,first,until) {
  let db
  try {
    db=threadIndex()
    return agentStats(db,id,first,until)
  } catch { return undefined } finally { db?.close() }
}
function names(dir) {
  try { return readdirSync(dir) } catch { return [] }
}
function content(dir,name,max=65536) {
  let fd
  try {
    const path=join(dir,name), st=lstatSync(path)
    if(!st.isFile()) return ''
    fd=openSync(path,'r')
    const buf=Buffer.alloc(Math.min(st.size,max))
    return buf.toString('utf8',0,readSync(fd,buf,0,buf.length,0)).replace(/^\uFEFF/,'')
  } catch { return '' } finally { if(fd!=null) closeSync(fd) }
}
function json(dir,name,max) {
  try { return JSON.parse(content(dir,name,max)) } catch { return null }
}
function trees(root) {
  try {
    const result=execFileSync('git',['worktree','list','--porcelain','-z'],{cwd:root,windowsHide:true,
      encoding:'utf8',timeout:3000,stdio:['ignore','pipe','ignore']})
    return result.split('\0\0').map(row=>({path:row.split('\0')[0].slice(9),
      id:row.match(/branch refs\/heads\/(\d+)-/)?.[1],head:row.match(/\0HEAD ([a-f0-9]{40})\0/)?.[1]}))
      .filter(tree=>tree.path&&!/[/\\]acp-lane-501$/i.test(tree.path))
  } catch { return [] }
}

// Restrict legacy lookup to the lane and its registered dev controls. Read
// only the Vitest header, never load multi-MB assertion reports into a round.
function sweep(dir,files,rows) {
  const stamp=name=>lstatSync(join(dir,name)).mtimeMs
  for(const name of files) {
    try {
      if(name.endsWith('.sent')) {
        const end=Date.parse(content(dir,name,256).trim().split(/\s+/).at(-1))
        if(end>0) rows.push({kind:'start',end})
      } else if(/-receipt\.json$/.test(name)||/-start\.json$/.test(name)) {
        const r=json(dir,name)
        const queued=Date.parse(r?.queued)
        if(queued>0) rows.push({kind:'start',end:queued})
        const start=Date.parse(r?.job?.admittedAt??r?.job?.startedAt),end=Date.parse(r?.job?.endedAt)
        if(r?.job?.refusal&&!r.job.admittedAt) continue
        if(start>0&&end>=start) rows.push({kind:'sweep',group:dir,start,end,queued})
      } else if(name.endsWith('.json')) {
        const header=content(dir,name,4096)
        if(!header.includes('"numTotalTestSuites"')) continue
        const start=Number(header.match(/"startTime":\s*(\d{13})/)?.[1])
        const end=stamp(name)
        const inventory=files.includes('inventory.json')?stamp('inventory.json'):undefined
        if(start>0&&end>=start) rows.push({kind:'sweep',group:dir,start,end,queued:inventory,inventory:true})
      }
    } catch { /* a result may still be in flight */ }
  }
}

// A sweep interval alone missed one lane's verified remote progress. Credit only
// complete observed jobs, using the original group ends and local check IDs.
function remotePasses(dir,id,head,until,results) {
  try {
    const r=json(dir,'receipt.json'), observer=json(dir,'observer-end.json')
    if(!r||!observer||!/^[a-f0-9]{40}$/.test(head)||r.sha!==head||!/^[a-f0-9]{40}$/.test(r.tree)||
      r.completed!==true||r.success!==true||r.exit!==0||r.failed!==0||r.missing.length!==0||r.issues.length!==0||
      observer.job!==r.job||observer.exit!==0||!(Date.parse(r.at)<=Date.parse(observer.at)&&Date.parse(observer.at)<=until)) return []
    const d=json(dir,'dispatch.json'), plan=json(dir,'manifest.json'), expected=json(dir,'expected.json')
    const key=basename(dir).replace('-sweep-','-sets-'), hash=/^[a-f0-9]{64}$/
    if(key.replace(/-r[1-9]\d*$/,'')!==id+'-sets-'+head.slice(0,10)||key!==plan.key||
      /^\d{8}-\d{6}-codex-(.+)$/.exec(r.job)?.[1]!==key||r.job!==d.job||r.submitted!==d.time||
      ![r.script,r.pack,r.manifest].every(v=>hash.test(v))||r.script!==plan.scriptHash||r.script!==d.script||
      r.pack!==plan.pkg||r.pack!==d.pkg||r.manifest!==plan.manifest||!(plan.guardMiB>=4096)) return []
    const inv=json(dir,'inventory.json',1024*1024), groups=Object.keys(plan.keys)
    if([d,plan,inv].some(x=>x.sha!==head||x.tree!==r.tree)||r.groups!==groups.length||r.groups!==r.rows.length||
      r.groups!==inv.remote||r.files!==inv.remoteFiles||Object.keys(expected).length!==r.groups||
      ['files','passed','skipped'].some(k=>r[k]!==r.rows.reduce((n,g)=>n+g[k],0))) return []
    const raw=content(results,r.job+'.out.txt',1024*1024)
    if(r.log!==join(results,r.job+'.out.txt')||content(results,r.job+'.exit',32).trim()!=='0'||
      createHash('sha256').update(raw).digest('hex')!==r.logHash) return []
    const [header,...runs]=raw.trimEnd().replaceAll('\r','').replaceAll('\\','/').split(/^STARTED_AT /m)
    if(runs.length!==r.groups||/^(FAILED |CASE |STOP |BLOCKED )/m.test(raw)||
      !header.includes('VERIFIED lane='+id+' sha='+head+' inputs='+plan.count+' manifest='+r.manifest+'\n')||
      !runs.at(-1).endsWith('\nACP-END '+key+' HEAD='+head+' exit=0')) return []
    const passes=[]
    let previous=Date.parse(r.submitted)
    for(const [i,g] of r.rows.entries()) {
      const {name,start,end,passed,skipped,files}=g, config=inv.inventory[name], run=runs[i]
      if(name!==groups[i]||!hash.test(g.key)||g.key!==plan.keys[name]||!/^[A-F0-9]{64}$/.test(g.reportHash)||
        ![passed,skipped].every(n=>Number.isSafeInteger(n)&&n>=0)||
        g.exit!==0||g.failed!==0||g.stopped!==true||g.children!==0||g.ramStop!==false||
        !(g.peakMiB>0&&g.minMiB>=plan.guardMiB&&g.entryMiB===plan.floors[name]&&g.entryMiB>=plan.guardMiB)||
        !(previous<=start&&start<end&&end<=Date.parse(r.at))) return []
      const lines=run.split('\n'), finish=/^ENDED_AT (\S+) (.+)$/m.exec(run)
      const command='node node_modules/vitest/vitest.mjs run --config '+config.cfg+
        ' --no-cache --allowOnly=false --maxWorkers=1 --testTimeout=240000 --reporter=json --outputFile='+
        key+'/'+name+'.report.json TEST_MODE=true NODE_ENV=test'
      if(!lines[0].startsWith(name+' ')||Date.parse(lines[0].slice(name.length+1))!==start||
        finish?.[1]!==name||Date.parse(finish[2])!==end||
        g.command.replace(/--outputFile=\S+\/(\S+\/\S+)/,'--outputFile=$1')!==command||!lines.includes('COMMAND '+g.command)||
        !lines.includes('VITEST_EXIT=0 PID='+g.pid+' STOPPED=True')||
        !lines.includes('FREE_MIN_MiB='+g.minMiB+' PEAKMiB='+g.peakMiB+' CHILDREN=0 RAM_STOP=False')||
        !lines.includes('SKIPPED '+skipped+' TODO=0')||
        !lines.includes('TOTAL '+passed+'/'+(passed+skipped)+' failures=0 SHA256='+g.reportHash+' HEAD='+head)||
        !lines.includes('RESULT '+name+' exit=0 count='+(passed+skipped)+' passed='+passed+' files='+files+' missingOrFailed=0')) return []
      const detail=[...run.matchAll(/^FILE (\S+) (.+) assertions=(\d+) passed=(\d+)$/gm)]
      if(!files||detail.length!==files||files!==expected[name].length||files!==config.files.length||
        detail.some(([,group,path,n,p],j)=>group!==name||path!==expected[name][j]||path!==config.files[j]||
          +n===0||+n!==+p+(plan.pending[path]??0))||detail.reduce((s,x)=>s+Number(x[4]),0)!==passed||
        detail.reduce((s,x)=>s+Number(x[3]),0)!==passed+skipped) return []
      if(passed>0) passes.push({kind:'remote',check:name+'-'+head,outcome:'passed',end})
      previous=end
    }
    return passes
  } catch { return [] }
}

export function evidence(root,id,first,until,markers,worktrees=trees(root),results=join(homedir(),'.claude/second-pc-link/results')) {
  const rows=markers.filter(r=>r.id===id).map(r=>({...r}))
  const peaks=Object.values(json(join(root,'.planning/workstreams/dev'),'HEAVY-PAUSES.json')?.peaks??{})
  const paths=[]
  function collect(dir,depth,head) {
    let list
    try { list=readdirSync(dir,{withFileTypes:true}) } catch { return }
    const files=list.filter(f=>f.isFile()).map(f=>f.name)
    if(depth===2&&head&&basename(dir).startsWith(id+'-sweep-')&&files.includes('observer-end.json'))
      rows.push(...remotePasses(dir,id,head,until,results))
    // Both development and landing chains write one receipt per fresh
    // config. Neither a reused pointer nor an incomplete job is a new pass.
    if(basename(dir).startsWith(id+'-batch-')) for(const name of files) {
      if(!name.endsWith('-receipt.json')) continue
      const r=json(dir,name)
      if(!r||name!==r.name+'-receipt.json'||!/^[a-f0-9]{40}$/.test(r.sha)||
        !(r.end>=r.start&&r.start>0&&r.end<=until&&r.peak?.bytes)||r.peak.stopped||r.resumeOwed) continue
      const passed=r.exit===0&&r.success===true&&r.failed===0&&r.passed>0
      if(!passed&&!(r.exit===1&&r.success===false)) continue
      const row={kind:'suite',end:r.end,check:r.name+'-'+r.sha,outcome:passed?'passed':'failed'}
      rows.push(row)
    }
    if(/(?:^|[-_])(?:full|sweep|suites)(?:[-_]|$)/i.test(basename(dir))) sweep(dir,files,rows)
    if(files.includes('phone-launch.json')) {
      const saved=json(dir,'phone-launch.json')?.peaks
      if(Array.isArray(saved)) peaks.push(...saved)
    }
    if(files.includes('pair-checks.json')) peaks.push(json(dir,'pair-checks.json')?.compile)
    if(files.includes('run.json')||files.includes('landing-build.log')) paths.push(dir)
    if(depth) for(const entry of list) {
      if(!entry.isDirectory()||entry.isSymbolicLink()) continue
      if(depth===3 ? new RegExp('(^|\\D)'+id+'(\\D|$)').test(entry.name) :
          /walk|build|production|canvas|lock|control|split|types|^live-/i.test(entry.name)) collect(join(dir,entry.name),depth-1,head)
    }
  }
  for(const tree of worktrees) {
    if(tree.id===id) collect(join(tree.path,'.deploy-temp'),3,tree.head)
    else if(basename(tree.path).startsWith('ACP-dev-'+id+'-')) collect(join(tree.path,'.deploy-temp/production-dev'),0)
  }
  for(const dir of paths) {
    const run=json(dir,'run.json')
    const legacy=!run&&json(dir,'build.json')
    if(legacy?!legacy.cmd?.includes('landing-build.sh'):(String(run?.lane)!==id||!run.id)) continue
    const index=rows.findIndex(r=>r.job===run?.id&&r.job)
    const marker=rows[index]
    if((run?.mode==='walk-build'&&run.reusedFrom)||run?.reusedCheck?.id) {
      if(marker) rows.splice(index,1)
      continue
    }
    const result=json(dir,'result.json')
    if(run&&result&&result.id!==run.id) continue
    // Lane evidence can outlive a completion marker. Never reconstruct a
    // withdrawn or refused walk from the Bash owner's earlier start time.
    if(run&&nonstart(result)) {
      const wait=slot(id,run.id,result,Date.parse(result.endedAt))
      if(marker) rows.splice(index,1)
      if(wait&&wait.end<=until) rows.push(wait)
      continue
    }
    if(marker?.kind==='slot'&&!result?.admittedAt) continue
    const owner=json(dir,'owner.json')
    const prior=legacy&&json(dir,'gate-result.json')
    const gate=result?.gate??prior?.last
    const mode=run?.mode??'build'
    if(!['build','walk-build','walk','generate','types'].includes(mode)) continue
    const compare=/-walk-dev-/.test(run?.label)||/-(?:phone-)?(?:dev|vs)-[a-f0-9]{8}-|[\\/]control[-/]/i.test(dir)
    const kind=mode!=='walk'?'build':compare?'compare':'walk'
    const start=Date.parse(result?.admittedAt??legacy?.started??(owner?.id===run?.id?owner?.startedAt:undefined)??result?.startedAt)
    const end=marker?.end??Date.parse(legacy?.ended??result?.endedAt??gate?.endedAt)
    if(!(end>=first&&end<=until)) continue
    const row={...marker,kind,mode,job:run?.id??dir,queued:marker?.queued??Date.parse(result?.queuedAt),
      start:marker?.queued>0?marker.start:start>0?start:marker?.start,end,
      aborted:gate?.type==='build-compile'&&gate.code!==0}
    if(!marker&&run&&result) {
      row.outcome=result.code===0||result.outcome!=='passed'?result.outcome:undefined
      row.check=run.sha&&mode+'-'+run.sha.slice(0,10)
    }
    if(marker) rows[index]=row
    else rows.push(row)
    if(kind!=='build'||!(row.start>0)) continue
    const body=content(dir,legacy?'landing-build.log':'heavy.log',512*1024)
    const stage=(kind,start,end)=>{
      if(start>=row.start&&end>=start&&end<=row.end) rows.push({kind,start,end})
    }
    const timed=[...body.matchAll(/^\[landing-stage\] (compile|types|generate) (\d+) (\d+)/gm)]
    for(const [,type,a,b] of timed) stage(type,+a,+b)
    if(timed.length) continue
    // Older launchers retained only the final gate. Consecutive peak stamps
    // recover earlier stage boundaries only for this exact build and window.
    if(/^build-(compile|types|generate)$/.test(gate?.type))
      stage(gate.type.slice(6),Date.parse(gate.startedAt),Date.parse(gate.endedAt))
    const head=(run?.sha??legacy?.head)?.slice(0,10)
    const peak=type=>[prior?.[type],...peaks].find(p=>p?.label===id+'-split-'+type+'-'+head&&
      Date.parse(p.time)>=row.start&&Date.parse(p.time)<=row.end)
    const compile=Date.parse(peak('compile')?.time)
    stage('compile',row.start,compile)
    stage('types',compile,Date.parse(peak('types')?.time??(gate?.type==='build-generate'?gate.startedAt:undefined)))
  }
  return rows
}

function beginning(entry,rows,until) {
  const candidates=[entry.started,entry.first]
  for(const r of rows) {
    if(['ready','start'].includes(r.kind)) candidates.push(r.end)
    if(['build','walk','compare','sweep'].includes(r.kind)) candidates.push(r.start,r.end)
    if(r.kind==='sweep') candidates.push(r.queued)
  }
  return Math.min(...candidates.filter(v=>v>0&&v<=until))
}

const claimFile=(root,id,aside)=>join(root,'.deploy-temp','diagnose-'+id+'-'+dayStart(aside.since)+'-'+aside.n+'-'+(aside.release??0))

// acp.47: round-state.json is written only by the Codex round publisher, so a lane that landed since stayed open there and held
// other lanes' walks. Dev and the lane card say it landed: the card's mergeSha is a first-parent merge of dev and holds
// the card's sha (a reopened lane has a new sha that no such merge holds). Round state stands for everything else.
function landedPeers(root,landing,lanes) {
  const peers={...landing}
  const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],
    {cwd:root,windowsHide:true,encoding:'utf8',timeout:3000,stdio:['ignore','pipe','ignore']}).trim()
  let merges
  for(const lane of lanes) {
    if(peers[lane]?.closed) continue
    const card=readCard(root,lane)
    if(!/^[a-f0-9]{40}$/.test(card?.mergeSha)||!/^[a-f0-9]{7,40}$/.test(card.sha)) continue
    try {
      merges??=new Map(git('log','--first-parent','--merges','--format=%H %ct','-500','dev','--').split('\n').map(l=>l.split(' ')))
      if(!merges.has(card.mergeSha)) continue
      git('merge-base','--is-ancestor',card.sha,card.mergeSha)
    } catch { continue }
    peers[lane]={...peers[lane],closed:true,arrival:{at:merges.get(card.mergeSha)*1000,commit:card.mergeSha}}
  }
  return peers
}

function policy(root,id,landing,data,first,now,rows,previous,lines) {
  const lanes=new Set([...Object.keys(landing),...previous?.ahead??[],...rows.flatMap(r=>r.episode?.ahead??[])])
  lanes.delete(id)
  landing=landedPeers(root,landing,lanes)
  const green=lastGreen(rows,now)
  const tokens=root===main?agents(id,green,now)?.tokens:undefined
  const slow=now-first>=120*min&&lines!=null&&lines<=50
  const aside=stepAside({first,now,rows,previous,landing,ahead:contenders(id,landing,data),green,tokens,slow})
  if(aside?.waiting) {
    aside.release=rows.filter(r=>r.kind==='released'&&r.n===aside.n&&dayStart(r.since)===dayStart(aside.since)&&r.end<=now).at(-1)?.end
    aside.claimed=!!content(join(root,'.deploy-temp'),basename(claimFile(root,id,aside)))
    aside.assignment=dispatch(id,aside,data.sessions)
  }
  return {aside,tokens}
}

export function acceptanceReport(root,data,landing,prior,now) {
  const entries=Object.entries(landing).filter(([id,v])=>valid(id)&&(!v.closed||
    (prior.landing?.[id]&&!prior.landing[id].closed&&v.arrival?.at)))
  if(!entries.length) return ''
  const all=jobs(root,now), worktrees=trees(root)
  const output=[]
  for(const [id,v] of entries) v.aside=prior.landing?.[id]?.aside
  for(const [id,v] of entries) {
    let noted
    try { noted=history(root,id) } catch { output.push(id+' invalid timing log'); continue }
    const until=v.arrival?.at??now
    const rows=evidence(root,id,0,until,all,worktrees).concat(noted)
    const first=beginning(v,rows,until)
    const head=data.phases.rows.find(r=>r.id===id)?.head
    const old=prior.landing?.[id]?.timing
    const lines=old?.head===head&&old?.lines!=null&&prior.landing[id].started===first?old.lines:
      Number.isFinite(first)?churn(root,head,first):undefined
    if(!v.closed) {
      const {aside,tokens}=policy(root,id,landing,data,first,now,rows,v.aside,lines)
      v.aside=aside
      if(tokens!=null) output.push(id+' since pass/local time midnight~ '+(tokens/1e6).toFixed(1)+'M')
    }
    const alert=v.aside&&!v.closed?asideLine(id,v.aside,landing,data.sessions):''
    if(!Number.isFinite(first)) {
      if(alert) output.push(alert)
      continue
    }
    v.started=first
    const start=Math.max(first,prior.at??first)
    const time=v.timing={...old,head,lines}
    time.spans=observedWaits(id,data,until,old?.spans)
    const waits=rows.concat(time.spans.map(([kind,start,end])=>({kind,start,end})))
    const lost=delays(first,until,waits)
    time.day=dayStart(now)
    time.today=delays(Math.max(first,time.day),until,waits)
    for(const agent of data.sessions??[]) {
      const name=agent.name??''
      if(String(agent.assignment??name.match(/(?<!\d)\d{3,4}(?!\d)/)?.[0])!==id) continue
      for(const [a,b] of agent.periods??[]) {
        const length=Math.min(b??until,until)-Math.max(a,start)
        if(length<=0) continue
        time.agent=(time.agent??0)+length
        if(a>=start) time.count=(time.count??0)+1
      }
    }
    const stats=root===main?agents(id,first,until):undefined
    const a=assess(first,until,rows,time.lines)
    const mins=ms=>Number.isFinite(ms)?Math.round(ms/min):'?'
    const flag=a.slow&&!v.aside?' LOW CHANGE! investigate largest cost':''
    const clock=new Date(first+180*min).toISOString().slice(11,16)
    const sweeps=a.groups.map(g=>[g.span,g.work,g.gap].map(mins).join('/')).join('+')||'?'
    const stages=['compile','types','generate'].map(k=>mins(a.sums[k])).join('/')
    output.push(id+' '+Math.floor((until-first)/min)+'m from '+clock+' '+(time.lines??'?')+'L '+
      'sweep '+sweeps+' build '+mins(a.sums.build)+'m/'+a.builds+(a.aborted?' +'+a.aborted+' aborted':'')+
      ' stages '+stages+' unassigned '+mins(a.unstaged)+' walk/control '+mins(a.sums.walk)+'/'+mins(a.sums.compare)+
      ' '+a.walks+' walks active '+mins(a.active)+' gaps '+mins(a.between)+' uncovered '+mins(a.uncovered)+
      ' slot/round/worker/decision/unknown '+['slot','round','worker','decision','unknown'].map(k=>mins(lost[k])).join('/')+
      ' merge '+mins(a.sums.merge)+
      ' agents~ '+(stats?.count??time.count??'?')+'/'+mins(stats?.agent??time.agent)+'m/'+
      (stats?(stats.tokens/1e6).toFixed(1)+'M':'?')+flag+(alert?' '+alert:''))
  }
  return output.length?'ACCEPT '+dailyDelay(landing,now)+
    ' | local time min partial receipts, sweep span/active/gaps, compile/types/generate, uncovered split (slot includes admission startup), agents separate. '+output.join(' | '):''
}

export function currentPolicy(root,id,now) {
  if(!valid(id)) throw Error('Invalid lane')
  let state
  try { state=JSON.parse(readFileSync(join(root,'.deploy-temp/round-state.json'),'utf8')) }
  catch(e) { if(e.code!=='ENOENT') throw e }
  const entry=state?.landing?.[id]??{}
  if(entry.closed) return {}
  const rows=evidence(root,id,0,now,jobs(root,now)).concat(history(root,id))
  const first=beginning(entry,rows,now)
  const claims=root===main?localClaims(join(homedir(),'.claude/gate-slots'),now):undefined
  const {aside}=policy(root,id,state?.landing??{},{claims},first,now,rows,entry.aside,entry.timing?.lines)
  return {aside,rows,entry}
}

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const localFile=(dir,file,max=1024*1024)=>{
  const path=resolve(dir,file), stat=lstatSync(path)
  if(!path.startsWith(dir+sep)||!stat.isFile()||stat.nlink!==1||!stat.size||stat.size>max||
    realpathSync.native(path)!==path) throw Error('Expected local evidence file')
  return readFileSync(path)
}

// Bind one worker's self-check to one admitted failed walk and the same
// tracked checker. The declaration covers the copy and the action, never
// product changes, altered input sets or a general permission to spend.
function selfCheck(root,id,job,file,end,aside,rows) {
  const need=ok=>{if(!ok) throw Error('Expected free, reversible evidence-only retry on a verified test copy')}
  const worker=process.env.CODEX_THREAD_ID
  const cause=rows.find(r=>r.kind==='cause'&&r.end===aside.causeAt)
  need(worker&&worker===cause?.author&&cause.cause&&cause.change&&cause.end<end&&
    cause.episode?.since===aside.since&&aside.n>1&&/^[a-f0-9-]{36}$/.test(job))
  const marker=json(join(root,'.deploy-temp/heavy-completions'),job+'.json')
  need(marker?.id===job&&marker.lane===id&&marker.outcome==='failed'&&marker.code===1&&
    Date.parse(marker.admittedAt)>0&&Date.parse(marker.admittedAt)<=aside.since&&Date.parse(marker.endedAt)===aside.since)
  const tree=trees(root).find(t=>t.id===id&&resolve(file).startsWith(join(resolve(t.path),'.deploy-temp')+sep))
  need(tree&&tree.head)
  const cwd=resolve(tree.path), temp=join(cwd,'.deploy-temp')
  const bytes=localFile(temp,file,8192)
  const parse=b=>JSON.parse(b.toString().replace(/^\uFEFF/,''))
  const proof=parse(bytes)
  const {lane,sha,checker,scope,testMode,testCopy,reversible,production,defect,costUSD,evidence,retry,log,
    passed,failed,badSamples,job:source,...extra}=proof
  need(!Object.keys(extra).length&&source===job&&lane===id&&sha===tree.head&&scope==='evidence-only'&&
    testMode===true&&testCopy===true&&reversible===true&&production===false&&defect===false&&costUSD===0&&
    [passed,badSamples].every(n=>Number.isSafeInteger(n)&&n>0)&&failed===0&&
    /^scripts\/e2e-autotest\/walk-[\w-]+\.mjs$/.test(checker)&&
    [evidence,retry,log].every(s=>typeof s==='string'&&s.startsWith('.deploy-temp/')&&
      resolve(cwd,s).startsWith(temp+sep)&&!s.split('/').some(v=>!v||v==='..'||v==='.')))
  const target=resolve(cwd,retry)
  need(!existsSync(target)&&realpathSync.native(dirname(target))===dirname(target))
  const record=name=>parse(localFile(temp,join(cwd,evidence,name)))
  const run=record('run.json'), result=record('result.json')
  need(run.mode==='walk'&&run.extra===checker&&resolve(run.cwd)===cwd&&/^[a-f0-9]{40}$/.test(run.head)&&
    marker.label===id+'-walk-'+run.head.slice(0,10)+'-'+job.slice(0,8)&&
    [run,result].every(r=>r.id===job&&r.lane===id&&r.label===marker.label)&&
    result.endedAt===marker.endedAt&&result.admittedAt===marker.admittedAt&&result.outcome==='failed'&&
    result.code===1&&result.gate?.code===1&&result.gate.type==='signed-in-walk:next-start')
  const git=(...args)=>execFileSync('git',['--no-optional-locks','--no-replace-objects',...args],{cwd,
    timeout:4000,windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim()
  git('merge-base','--is-ancestor',run.head,sha)
  const changed=git('diff','--no-renames','--name-only','-z',run.head,sha,'--').split('\0').filter(Boolean)
  const spec='scripts/__tests__/'+basename(checker,'.mjs')+'.test.mjs'
  need(changed.includes(checker)&&changed.every(path=>path===checker||path===spec)&&
    !git('status','--porcelain','--untracked-files=no')&&git('rev-parse','HEAD')===sha)
  const samples=localFile(temp,resolve(cwd,log),4*1024*1024)
  const text=samples.toString()
  need(text.split(/\r?\n/).includes('# pass '+passed)&&/^# fail 0\r?$/m.test(text)&&
    !/^(?:not ok |# (?:fail|cancelled) [1-9])/m.test(text))
  return {kind:'self-check',end,worker,causeAt:cause.end,job,failedAt:aside.since,sha,checker,retry,
    proofHash:digest(bytes),checkerHash:digest(localFile(cwd,checker)),sampleHash:digest(samples),passed,badSamples}
}

export function assertCanWalk(root,lane,now=Date.now(),job) {
  if(acpOff(root).includes('walk-pause')) { console.log('walk pause switched off (acp_off)'); return }
  const {aside,rows}=currentPolicy(root,String(lane),now)
  if(aside?.waiting) throw Error('Acceptance pause: '+lane+' '+(aside.causeAt?
    'independent yes or land '+aside.ahead.join(','):'record the cause and changed next step'))
  if(job&&aside?.via==='worker self-check'&&!rows.some(r=>r.kind==='walk'&&r.outcome==='passed'&&r.end>aside.returned)) {
    const vote=rows.find(r=>r.kind==='self-check'&&r.end===aside.returned&&r.causeAt===aside.causeAt&&r.worker===aside.worker)
    if(!vote||job.mode!=='walk'||job.lane!==String(lane)||job.sha!==vote.sha||job.extra!==vote.checker||
      job.evidence!==resolve(job.cwd,vote.retry)||digest(localFile(job.cwd,job.extra))!==vote.checkerHash)
      throw Error('Acceptance pause: retry must match worker self-check')
  }
}

export function decision(root,kind,id,a,b,end) {
  const {aside,rows,entry}=currentPolicy(root,id,end)
  if(kind==='dispatch') {
    if(!aside?.waiting) return
    if(a!=='diagnose'||!new RegExp('^diagnose_'+id+'_[a-z0-9_]+$').test(b)||
      aside.claimed||aside.causeAt||
      entry.aside?.since===aside.since&&entry.aside.assignment==='existing worker diagnoses, no new workers')
      throw Error('Step aside: '+(aside.assignment??'no new workers'))
    writeFileSync(claimFile(root,id,aside),b,{flag:'wx'})
    return
  }
  if(!aside?.waiting) throw Error('No open step-aside episode')
  if(kind==='self-check') return selfCheck(root,id,a,b,end,aside,rows)
  if(kind==='released'&&aside.claimed&&a===readFileSync(claimFile(root,id,aside),'utf8')&&b?.trim().length>=10)
    return {kind,end,since:aside.since,n:aside.n,worker:a,proof:b}
  if(kind==='cause'&&!aside.causeAt&&[a,b].every(v=>v?.trim().length>=10&&v.length<=500)&&
    a.trim()!==b.trim()&&!rows.some(r=>r.kind==='cause'&&r.change.trim()===b.trim()))
    return {kind,end,cause:a,change:b,episode:aside,author:process.env.CODEX_THREAD_ID}
  if(kind==='approve'&&aside.causeAt&&a==='yes') {
    const cause=rows.find(r=>r.kind==='cause'&&r.end===aside.causeAt)
    const db=threadIndex()
    try {
      const reviewer=independentReviewer(db,process.env.CODEX_THREAD_ID,id,cause,end)
      return {kind,end,causeAt:aside.causeAt,reviewer}
    } finally { db.close() }
  }
  throw Error('Expected fresh cause + changed plan, approve <lane> yes, or released <lane> <worker> <end proof>')
}

if(process.argv[1]&&resolve(process.argv[1])===file) {
  const [kind,id,a,b]=process.argv.slice(2)
  const root=main
  if(!valid(id)) throw Error('Expected lane number')
  const end=Date.now()
  let row
  if(['dispatch','released','cause','approve','self-check'].includes(kind))
    row=decision(root,kind,id,a,b,end)
  else if(['ready','start'].includes(kind)&&Date.parse(a)>0&&Date.parse(a)<=end&&b?.length>=10)
    row={kind,end:Date.parse(a),source:b}
  else if(['compare','merge','wait','slot','round','worker','decision','sweep','types','compile','generate'].includes(kind)&&Date.parse(a)<Date.parse(b)&&Date.parse(b)<=end)
    row={kind,start:Date.parse(a),end:Date.parse(b)}
  else throw Error('Use start|ready <lane> <ISO> <source>, cause <lane> "diagnosis" "changed next step" or sweep|compile|types|generate|compare|merge|slot|round|worker|decision <lane> <start-ISO> <end-ISO>')
  if(row) appendFileSync(log(root,id),JSON.stringify(row)+'\n')
  console.log(row?'Recorded':'Eligible',kind,id)
}
