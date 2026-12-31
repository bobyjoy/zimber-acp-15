// Reconcile the small set of outstanding launches independently of the queue,
// the completion cursor and the wake host. Never inspect commands or run logs.
import {execFileSync} from 'node:child_process'
import {closeSync,fstatSync,linkSync,lstatSync,openSync,readFileSync,readSync,readdirSync,realpathSync,rmSync,unlinkSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createRequire} from 'node:module'
import {frameworkFile} from './layout.mjs'
const {gatePassed,nonstart}=createRequire(import.meta.url)(frameworkFile('heavy-ticket.cjs'))

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
export const terminalName = new RegExp('^('+uuid+')(\\.gate)?\\.json$')
const activeName = new RegExp('^('+uuid+')(\\.gate)?\\.running\\.json$')
const validId = new RegExp('^'+uuid+'$')
const pid = n => Number.isSafeInteger(n) && n>0 && n<=4294967295
const time = (date,now) => {
  const at = Date.parse(date)
  if (at>0 && at<=now && new Date(at).toISOString()===date) return at
}
export const direct = path => realpathSync.native(path).toLowerCase()===resolve(path).toLowerCase()

// heavy-ticket keeps up to twelve wait reasons with up to five tickets each.
// Only this history can extend the running gate's usual 2 KiB allowance.
function gateHistoryCovers(holds,extra) {
  return Array.isArray(holds) && holds.length>0 && holds.length<=12 &&
    holds.every(h=>typeof h?.why==='string' && typeof h.from==='string' && typeof h.to==='string' &&
      Number.isSafeInteger(h.times) && h.times>0 && Number.isFinite(h.free) &&
      (h.need===undefined || Number.isFinite(h.need)) &&
      Array.isArray(h.unmarked) && h.unmarked.length<=5 &&
      h.unmarked.every(t=>typeof t==='string' && /^\d{19}-[1-9]\d{0,9}$/.test(t)) &&
      Object.keys(h).every(k=>['why','from','to','times','free','need','unmarked'].includes(k))) &&
    Buffer.byteLength(JSON.stringify(holds))>=extra
}

function contents(path,limit) {
  const st = lstatSync(path)
  if (!st.isFile() || st.nlink!==1 || st.size>limit || !direct(path)) return
  const fd = openSync(path,'r')
  try {
    const opened=fstatSync(fd), bytes=Buffer.alloc(st.size)
    if (opened.ino!==st.ino || opened.size!==st.size || opened.nlink!==1 ||
        readSync(fd,bytes)!==bytes.length) return
    return bytes
  } finally { closeSync(fd) }
}

function document(path,max=2048,gateHistory=false) {
  const bytes=contents(path,gateHistory?max+4096:max)
  if (!bytes) return
  const row=JSON.parse(bytes.toString())
  if (bytes.length>max && !gateHistoryCovers(row?.holds,bytes.length-max)) return
  return row
}

export function jobRecord(path,id,gate,running,now) {
  const row = document(path,undefined,!!gate)
  if (row?.id!==id || typeof row.lane!=='string' || typeof row.label!=='string' ||
      !/^[\w.-]{1,100}$/.test(row.label)) return
  const {lane,label,supervisorPid,parent} = row
  const started = time(row.supervisorStartedAt,now)
  if (gate) {
    const name = /^(\d{13})\d{6}-([1-9]\d{0,9})$/.exec(row.ticket)
    if (!name || Number(name[2])!==supervisorPid || !pid(supervisorPid) || !started || Number(name[1])>started ||
        lane!==(/^(?:lane|lead|phase)?(\d{3,4})(?:[-_]|$)/i.exec(label)?.[1]??'?') ||
        (parent!==undefined && (typeof parent!=='string' || parent===id || !validId.test(parent)))) return
  } else if (!/^\d{3,4}$/.test(lane) || !label.startsWith(lane+'-') || parent!==undefined ||
      !(label.endsWith('-'+id.slice(0,8)) ||
        /^\d{3,4}-(?!(?:split|generate|walk|types)-)[a-z][\w-]*-[a-f0-9]{10}-[a-z0-9]{5,12}$/.test(label))) return
  if (running) {
    if (!pid(supervisorPid) || !started) return
    const owners = [[supervisorPid,started]]
    for (const role of ['monitor','child']) {
      const owner = row[role+'Pid'], at = time(row[role+'At'],now)
      if (owner===undefined && row[role+'At']===undefined) continue
      if (!gate || !pid(owner) || !(at>=owners.at(-1)[1])) return
      owners.push([owner,at])
    }
    return {id,lane,label,parent,at:started,owners,outcome:'interrupted',code:null}
  }
  const {code,outcome}=row, at=time(row.endedAt,now)
  if (!at || started>at || !Number.isInteger(code) || code< -2147483648 || code>4294967295 ||
      (!['passed','failed','guard-stop','startup-failed'].includes(outcome) && !nonstart(row)) ||
      (code===0)!==(outcome==='passed') || (outcome==='guard-stop' && code!==125)) return
  if (gate && code===0 && !gatePassed(row)) return {id,lane,label,parent,at,outcome:'failed',code:70}
  return {id,lane,label,parent,at,outcome,code}
}

// A watcher's checkpoint can outlive its gate writer. Recheck only its
// bounded list of greens. Detached supervisors have their own marker format.
export function recheckGreen(root,job,now) {
  if (job?.outcome!=='passed' || !validId.test(job.id)) return job
  const dir=join(root,'.deploy-temp/heavy-completions')
  for (const suffix of ['.gate','']) try {
    const row=jobRecord(join(dir,job.id+suffix+'.json'),job.id,suffix,false,now)
    if (row && !row.parent && row.at===job.at && row.lane===job.lane) return row
    break
  } catch (e) { if (e.code!=='ENOENT') break }
  return {...job,outcome:'failed',code:70}
}

// An unlocked lease identifies the exact departed supervisor, even after PID
// reuse. Missing leases fall back to process identity, unreadable ones do not.
function leased(path,DatabaseSync) {
  const st=lstatSync(path,{throwIfNoEntry:false})
  if (!st) return
  if (!st.isFile() || st.nlink!==1 || st.size!==0 || !direct(path)) throw Error('Bad lease')
  const db=new DatabaseSync(path,{readOnly:true})
  try { db.prepare('SELECT count(*) FROM sqlite_schema').get(); return false }
  catch (error) { if (error.errcode===5) return true; throw error }
  finally { db.close() }
}

function windowsBirthQuery(command) {
  return execFileSync(join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']})
}

// Birth must predate the registration for this exact attempt. Probe only
// positive local PIDs. An inaccessible start time leaves identity unknown.
export function births(ids,{platform=process.platform,signal=process.kill,query=windowsBirthQuery,now=Date.now()}={}) {
  const found = new Map(), pending = [], denied = []
  for (const id of new Set(ids)) {
    if (!pid(id)) continue
    try { signal(id,0); pending.push(id) }
    catch (error) {
      if (error.code==='ESRCH') found.set(id,null)
      else if (platform==='win32' && error.code==='EPERM') denied.push(id)
    }
  }
  if (!pending.length && !denied.length) return found
  try {
    if (platform==='win32') {
      const commands=[]
      if (pending.length) commands.push('Get-Process -Id '+pending.join(',')+' -ErrorAction SilentlyContinue | ForEach-Object {'+
        'if ($_.StartTime) {Write-Output ("$($_.Id) "+([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds())}}')
      // Service PIDs can deny signal 0 and hide Get-Process.StartTime.
      // CIM exposes their creation date without opening a process handle.
      if (denied.length) commands.push('Get-CimInstance Win32_Process -Property ProcessId,CreationDate -Filter "'+
        denied.map(id=>'ProcessId='+id).join(' OR ')+'" -ErrorAction SilentlyContinue | ForEach-Object {'+
        'if ($_.CreationDate) {Write-Output ("$($_.ProcessId) "+([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())}}')
      const requested=new Set([...pending,...denied]), seen=new Set()
      const text=query(commands.join('; '))
      for (const [,id,at] of text.matchAll(/^(\d+) (\d+)\r?$/gm)) {
        if (!requested.has(+id)) continue
        if (seen.has(+id)) found.delete(+id)
        else if (+at>0 && +at<=now) found.set(+id,+at)
        seen.add(+id)
      }
    } else {
      const boot=Number(/^btime (\d+)$/m.exec(readFileSync('/proc/stat','utf8'))[1])*1000
      const hz=Number(execFileSync('getconf',['CLK_TCK'],{timeout:1000}))
      for (const id of pending) {
        const stat=readFileSync('/proc/'+id+'/stat','utf8')
        const start=Number(stat.slice(stat.lastIndexOf(')')+2).split(' ')[19])
        if (start>0 && hz>0) found.set(id,boot+Math.floor(start*1000/hz))
      }
    }
  } catch { /* unreadable identities cannot prove loss */ }
  return found
}

// A start read from Get-Process or /proc may trail the recorded stamp: up to START_SLACK_MS later is still that process.
const START_SLACK_MS=2000
function ownerState(owners,observed) {
  const states=owners.map(([id,at])=>{
    const start=observed.get(id)
    return start===null ? false : start>0 ? start<=at+START_SLACK_MS : undefined
  })
  if (states[0]) return 'live'
  if (states.includes(true)) return 'orphan'
  return states.includes(undefined)?'unknown':'lost'
}
function related(child,parent) {
  return child.parent===parent?.id && child.lane===parent.lane &&
    (parent.label===child.label || parent.label===child.label+'-'+parent.id.slice(0,8))
}

export function outstanding(root,now=Date.now(),DatabaseSync=createRequire(import.meta.url)('node:sqlite').DatabaseSync,probe=births,{all=false}={}) {
  const dir=join(root,'.deploy-temp/heavy-completions')
  const rows=[], issues=[]
  try {
    if (!lstatSync(dir).isDirectory() || !direct(dir)) throw Error('Indirect job directory')
    for (const file of readdirSync(dir)) {
      const match=activeName.exec(file)
      if (!match) continue
      const [,id,gate]=match
      try {
        const row=jobRecord(join(dir,file),id,gate,true,now)
        if (!row) throw Error('Bad registration')
        const lock=gate?undefined:leased(join(dir,id+'.lease'),DatabaseSync)
        rows.push({...row,file,gate,lock})
      } catch (e) { if (e.code!=='ENOENT') issues.push({id,status:'unknown'}) }
    }
  } catch (e) { return e.code==='ENOENT'?[]:[{id:'directory',status:'unknown'}] }
  if (!rows.length) return issues
  const observed=probe(rows.filter(r=>r.lock===undefined).flatMap(r=>r.owners.map(o=>o[0])))
  for (const row of rows) {
    row.status=row.lock===undefined?ownerState(row.owners,observed):row.lock?'live':'lost'
    // Recheck the terminal and registration AFTER liveness to cover both
    // atomic renames, including a monitor taking over while Bash is exiting.
    const {id,gate}=row
    try {
      const path=join(dir,id+(gate??'')+'.json')
      if (lstatSync(path,{throwIfNoEntry:false})) {
        const done=jobRecord(path,id,gate,false,now)
        row.status=done?.label===row.label && done.at>=row.at?'done':'unknown'
      } else if (row.status==='lost') {
        const latest=jobRecord(join(dir,row.file),id,gate,true,now)
        if (JSON.stringify(latest?.owners)!==JSON.stringify(row.owners)) row.status='unknown'
      }
    } catch { row.status='unknown' }
  }
  if (all) return rows
  for (const row of rows) {
    if (row.parent) {
      const supervisor=rows.find(p=>!p.gate && related(row,p))
      if (supervisor && supervisor.status!=='done' &&
          !(supervisor.status==='live' && row.status==='orphan')) continue
      try {
        const end=jobRecord(join(dir,row.parent+'.json'),row.parent,false,false,now)
        if (related(row,end) && end.at>=row.at && row.status==='lost') continue
      } catch { /* a missing parent cannot hide an orphan */ }
    }
    if (row.status==='lost') {
      const child=rows.find(c=>related(c,row) && c.status!=='done')
      if (child) {
        row.owners.push(...child.owners)
        row.status=child.status==='live'?'orphan':child.status
      }
    }
    if (!['live','done'].includes(row.status)) issues.push(row)
  }
  return issues
}

// acp.71: a job whose launcher died without an end record is closed by the first tool that meets it: every process of it proven gone and
// its last sign of life older than QUIET_MS. Such records (72 were measured) held planning and the second PC until a person looked at each.
// Its end is that last sign of life, never "now": it passed nothing, and a job that never started is withdrawn, not failed.
const QUIET_MS=5*60000
export function settleLost(root,{now=Date.now(),probe=births,DatabaseSync}={}) {
  const dir=join(root,'.deploy-temp/heavy-completions'), closed=[]
  let rows
  try { rows=outstanding(root,now,DatabaseSync ?? createRequire(import.meta.url)('node:sqlite').DatabaseSync,probe,{all:true}) } catch { return closed }
  // A closed job whose running record stayed behind.
  for (const row of rows) if (row.status==='done') try { if (now-lstatSync(join(dir,row.file)).mtimeMs>=QUIET_MS) unlinkSync(join(dir,row.file)) } catch { /* the next call */ }
  const lost=rows.filter(r=>r.status==='lost' && r.owners)
  for (const row of lost) {
    // A living relative (its supervisor, or the job it started) still answers for it.
    if (rows.some(o=>o!==row && o.owners && (related(row,o) || related(o,row)) && !['lost','done'].includes(o.status))) continue
    const file=join(dir,row.file), end=join(dir,row.id+(row.gate??'')+'.json')
    try {
      const at=lstatSync(file).mtimeMs
      if (now-at<QUIET_MS) continue
      const old=JSON.parse(readFileSync(file,'utf8')), endedAt=new Date(Math.max(Math.trunc(at),row.at)).toISOString()
      const never=row.gate && !old.admittedAt && !old.childPid && !old.childAt && Date.parse(old.queuedAt)<=Date.parse(endedAt)
      const done={...old,endedAt,settledAt:new Date(now).toISOString(),lost:true,
        ...(never ? {code:143,outcome:'withdrawn',reason:'SIGTERM',withdrawnAt:endedAt} : {code:70,outcome:'failed',reason:'LAUNCHER_GONE'})}
      if (!publish(end,done)) continue
      if (!row.gate && typeof old.evidence==='string') publish(join(old.evidence,'result.json'),done)
      unlinkSync(file)
      if (!row.gate) rmSync(join(dir,row.id+'.lease'),{force:true})
      closed.push({id:row.id,lane:row.lane,label:row.label,at:Date.parse(endedAt),never:!!never})
    } catch { /* the next call tries again */ }
  }
  return closed
}
// A whole new file or none, and never over a record that is already there.
function publish(file,data) {
  const temp=file+'.'+process.pid+'.tmp'
  try {
    writeFileSync(temp,JSON.stringify(data,null,2)+'\n',{flag:'wx',flush:true})
    linkSync(temp,file)
    return true
  } catch { return false } finally { rmSync(temp,{force:true}) }
}
export function settledLine(closed,now=Date.now()) {
  if (!closed.length) return ''
  const fresh=closed.filter(j=>now-j.at<24*3600000), old=closed.length-fresh.length
  return 'LOST JOBS closed: '+[...fresh.map(j=>j.label+(j.never ? ' (never started)' : ' (no result, start it again)')),
    ...(old ? [old+' older than a day'] : [])].join(', ')
}

export function planningJobs(root,claims,{now=Date.now(),probe=births}={}) {
  if (!root) return {issues:[],settled:[]}
  const settled=settleLost(root,{now,probe}), issues=outstanding(root,now,undefined,probe)
  issues.push(...legacyGuards(root,claims,issues,now,probe))
  return {issues,settled}
}

export function jobAlert(issues) {
  if (!issues?.length) return ''
  const status={lost:'LOST',orphan:'LIVE ORPHAN',unknown:'VERIFY'}
  // Keep the individual chat reminder keys stable. Only rank when truncating,
  // and report totals in a separate cell so a changed count cannot replay jobs.
  const limit=16, order=['orphan','unknown','lost']
  let visible=issues, totals=''
  if (issues.length>limit) {
    const groups=order.map(key=>issues.filter(j=>j.status===key))
    totals=' | heavy issues '+groups.map((rows,i)=>status[order[i]]+' '+rows.length).join(', ')
    visible=groups.flat().slice(0,limit)
  }
  return totals+' | '+visible.map(j=>status[j.status]+' '+(j.label??'job')+' '+j.id+
    (j.owners?' PID '+j.owners.map(([pid])=>pid).join('/'):'')).join(', ')+
    (issues.length>limit?' +'+(issues.length-limit)+' more':'')+
    ' | check heavy-completions and logs now, preserve live guards, no replay'
}

// A pre-upgrade monitor can still guard a live tree after its Bash owner
// and slot disappeared (seen in the source project). A stale ledger alone never proves a loss.
export function legacyGuards(root,claims,issues,now=Date.now(),probe=births) {
  if (!claims?.busy) return []
  try {
    const data=document(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),2**20)
    const candidates=[data.active,...(data.peers??[])].filter(job=>
      pid(job?.pid) && validId.test(job.id) && /^\d{3,4}-[\w.-]{1,95}$/.test(job.label) &&
      !claims.busy.has(job.label.split('-')[0]) && time(job.startedAt,now)<=now-5000 &&
      !issues.some(row=>row.owners?.some(([id])=>id===job.pid)))
    if (!candidates.length) return []
    const starts=probe(candidates.map(job=>job.pid))
    return candidates.filter(job=>starts.get(job.pid)>0 && starts.get(job.pid)<=Date.parse(job.startedAt)+START_SLACK_MS)
      .map(job=>({id:job.id,label:job.label,owners:[[job.pid]],status:'orphan'}))
  } catch { return [] }
}
