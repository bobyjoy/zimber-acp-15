'use strict'

// The ticket and slot are transient. Publish the attempt before Bash can
// enqueue it and leave an independent receipt even if the caller disappears.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { replaceFile } = require('./heavy-memory.cjs')
const root = path.resolve(__dirname, '../..')
const dir = path.join(root, '.deploy-temp/heavy-completions')
const tools = ['gate-slot.sh','heavy-ticket.cjs','heavy-run.cjs','heavy-run.ps1','heavy-memory.cjs',
  'heavy-priority.cjs','heavy-tsc-changes.cjs','next-16-typecheck.cjs']
const stamp = () => new Date().toISOString()
const HOLDS_KEPT = 12
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const active = id => path.join(dir,id+'.gate.running.json')
const result = id => path.join(dir,id+'.gate.json')
const read = file => JSON.parse(fs.readFileSync(file,'utf8'))
function atomic(file,row) {
  const tmp = file+'.'+randomUUID()+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(row)+'\n',{flag:'wx',flush:true})
  replaceFile(tmp,file)
}

function snapshot() {
  const id = randomUUID()
  // Keep the same depth as scripts/framework. The locked admission, pauses,
  // priority and memory helpers still resolve ../.. to the one live root.
  fs.mkdirSync(dir,{recursive:true})
  const frozen = path.join(root,'.deploy-temp','gate-'+id)
  fs.mkdirSync(frozen)
  for (const name of tools) fs.copyFileSync(path.join(__dirname,name),path.join(frozen,name),fs.constants.COPYFILE_EXCL)
  for (const name of tools) {
    if (!fs.readFileSync(path.join(__dirname,name)).equals(fs.readFileSync(path.join(frozen,name))))
      throw Error('Gate changed during snapshot. No ticket published.')
  }
  return id
}

function open(label,ticket) {
  const match = /^(\d{19})-([1-9]\d{0,9})$/.exec(ticket)
  const id = path.basename(__dirname).slice('gate-'.length)
  if (!match || !uuid.test(id)) throw Error('Invalid ticket identity')
  label = label.replace(/[^\w.-]/g,'_').slice(0,100)
  const lane = /^(?:lane|lead|phase)?(\d{3,4})(?:[-_]|$)/i.exec(label)?.[1] ?? '?'
  const parent = process.env.ACP_HEAVY_ID
  const queuedAt = stamp()
  const row = {id,lane,label,ticket,supervisorPid:Number(match[2]),supervisorStartedAt:queuedAt,queuedAt}
  let owner
  if (uuid.test(parent)) {
    owner = read(path.join(dir,parent+'.running.json'))
    if (owner.id!==parent || owner.lane!==lane ||
        !(owner.label===label || owner.label===label+'-'+parent.slice(0,8))) throw Error('Gate supervisor mismatch')
    row.parent = parent
  }
  // A snapshot is one-shot. Never reuse a previous result by running its
  // Bash path again, even if a human reopens a command from a log.
  fs.writeFileSync(path.join(__dirname,'launch.json'),JSON.stringify(row)+'\n',{flag:'wx',flush:true})
  atomic(active(id),row)
  if (owner) atomic(path.join(dir,parent+'.running.json'),{...owner,gateId:id})
  return id
}

// A signal or exit code alone says nothing about admission. Keep the two
// positive decisions tied to this ticket, never to the ledger's latest job.
function nonstart(row) {
  if (!row || row.admittedAt || row.childPid || row.childAt) return false
  const withdrawn = row.outcome==='withdrawn'
  if (!withdrawn && row.outcome!=='refused') return false
  const at = Date.parse(withdrawn ? row.withdrawnAt : row.refusedAt)
  if (!(Date.parse(row.queuedAt)<=at && at<=Date.parse(row.endedAt))) return false
  if (withdrawn) return (row.reason==='SIGTERM' && row.code===143) || (row.reason==='SIGINT' && row.code===130)
  return row.code===75 && ['disk','ram','queue'].includes(row.resource) &&
    Number.isSafeInteger(row.shortfall) && row.shortfall>0 && typeof row.reason==='string' && row.reason.length>0
}

// A waiting Bash can exit zero without its command ever starting. Check the
// ticket itself, including receipts from snapshots frozen before this fix.
function gatePassed(row) {
  if (row?.code!==0 || row.outcome!=='passed' || row.refusedAt || row.withdrawnAt ||
      !Number.isSafeInteger(row.childPid) || row.childPid<=0 || row.childPid>4294967295) return false
  // The first receipts predate both queue timestamps. They still record the
  // supervisor and child. Never fall back when only one timestamp is missing.
  const times = row.queuedAt===undefined && row.admittedAt===undefined
    ? [row.supervisorStartedAt] : [row.queuedAt,row.admittedAt]
  times.push(row.childAt,row.endedAt)
  return times.map(v=>typeof v==='string' ? Date.parse(v) : NaN)
    .every((at,i,all)=>at>0 && (!i || at>=all[i-1]))
}

function linkedGate(owner, folder=dir, running=false) {
  const id = owner.gateId
  if (!uuid.test(id)) return
  const file = path.join(folder,id+'.gate')
  const row = read(file+(running && !fs.existsSync(file+'.json') ? '.running.json' : '.json'))
  if (row.id===id && row.parent===owner.id && row.lane===owner.lane &&
      (row.label===owner.label || row.label+'-'+owner.id.slice(0,8)===owner.label)) return row
}

function close(id,code,shell=false,signal,typeMemory) {
  if (!uuid.test(id) || !Number.isInteger(code)) throw Error('Invalid gate exit')
  if (fs.existsSync(result(id))) return
  const row = read(active(id))
  // Bash can be reaped while a monitor or its guarded tree is still alive.
  // Leave ownership with that monitor and let reconciliation check birth times.
  if (shell) for (const pid of [row.monitorPid,row.childPid]) {
    if (!pid) continue
    try { process.kill(pid,0); return }
    catch (error) { if (error.code!=='ESRCH') return }
  }
  const done = {...row,endedAt:stamp(),code,typeMemory}
  if (row.refusedAt) done.outcome = 'refused'
  else if (shell && signal && !row.admittedAt && !row.childPid)
    Object.assign(done,{outcome:'withdrawn',reason:signal,withdrawnAt:done.endedAt})
  if (!nonstart(done)) done.outcome = code===0 ? 'passed' : code===125 ? 'guard-stop' : 'failed'
  // Cleanup only knows the shell exit. Only the monitor can attest the
  // child exit, even if a dead monitor left its child's PID on disk.
  if (code===0 && (shell || !gatePassed(done)))
    Object.assign(done,{outcome:'failed',code:70,unconfirmedCode:code,reason:'GATE_NOT_CONFIRMED'})
  atomic(result(id),done)
  try { fs.unlinkSync(active(id)) } catch { /* the terminal record wins */ }
  return done.code
}

// acp.45: what the caller of a gated run is told (gate-slot.sh front) when its own bash ended with code. Never 0 here, unless this
// attempt's record says the command ran and ended with 0. A ticket whose bash was ended from outside goes at once, before a
// try that is still under way can start the job for nobody (queueGate enter needs the ticket).
async function ended(id,code,slots) {
  if (!uuid.test(id) || !Number.isInteger(code)) throw Error('Invalid gate exit')
  const get = file => { try { return read(file) } catch { return undefined } }
  let done = get(result(id)), row = done ?? get(active(id))
  const label = row?.label ?? 'this job'
  if (!done && row) {
    const queue = path.join(slots,'queue')
    const ticket = path.join(queue,row.ticket)
    try {
      if (!fs.readFileSync(ticket,'utf8').startsWith('gate-held ')) {
        fs.rmSync(ticket,{force:true})
        fs.rmSync(path.join(queue,'../look'),{force:true})
      }
    } catch { /* gone already */ }
    for (const end = Date.now()+20000; Date.now()<end; await new Promise(ok=>setTimeout(ok,250))) {
      row = get(active(id)) ?? row
      if (row.admittedAt || row.childPid) break
      close(id,143,true,'SIGTERM') // writes nothing while a try is still under way
      if (get(result(id))) break
    }
    done = get(result(id))
    row = done ?? row
  }
  const ran = Boolean(row?.childPid || row?.childAt)
  if (done && ran && Number.isInteger(done.code)) { if (done.code) return done.code; if (code===0 && gatePassed(done)) return 0 }
  if (!ran) console.error('gate-slot: '+label+' never started')
  else console.error('gate-slot: '+label+' ended from outside: its command started, its result is unknown')
  return code || 70
}

const seconds = () => Math.floor(Date.now()/1000)
const text = file => { try { return fs.readFileSync(file,'utf8') } catch { return '' } }
const rm = file => { try { fs.rmSync(file,{force:true}) } catch { /* the next look takes it */ } }
const exists = pid => { try { process.kill(pid,0); return true } catch (error) { return error.code!=='ESRCH' } }

// Every program by its Windows pid, bash and sh marked b, for the look and for gate-slot.sh for_gone. The list only proves life, quickly
// (tasklist took 1 to 35 s on the loaded PC): it is read again when it is 30 s old, or older than a look that misses a bash on it.
let list = {at:0,pids:' '}
function programs(file,since) {
  if (list.at<since) try {
    list = {at:seconds(),pids:' '}
    const rows = execFileSync('ps',['-W'],{encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:2**26,stdio:['ignore','pipe','ignore']})
    for (const [,pid,name] of rows.matchAll(/^\s*(?:[A-Z]\s+)?\d+\s+\d+\s+\d+\s+(\d+)\s(.*)$/gm)) list.pids += (/(^|[\\/ ])(ba)?sh(\.exe)?\s*$/.test(name) ? 'b' : '')+pid+' '
    rm(file+'.pids')
  } catch { /* no ps: tasklist answers */ }
  if (list.pids!==' ' && !fs.existsSync(file+'.pids')) publish(file+'.pids',list.at+list.pids.trimEnd()+'\n')
}
// Does the bash of a ticket live? Never no on doubt; a pid that now belongs to another program is a no (Windows uses pids again).
// Without a list a ticket behind the head is not asked one by one: 30 tasklists in a row took minutes on the full PC.
function lives(pid,file,since,behind) {
  if (!Number.isSafeInteger(pid) || pid<=0) return true
  if (!exists(pid)) return false
  if (process.platform!=='win32') return true
  const shown = () => list.pids.includes(' b'+pid+' ')
  if (!shown()) programs(file,since)
  if (shown() || behind && list.pids===' ') return true
  try {
    const row = execFileSync('tasklist',['/FI','PID eq '+pid,'/NH'],{encoding:'utf8',windowsHide:true,timeout:20000,stdio:['ignore','pipe','ignore']})
    return !row.trim() || RegExp('^\\s*(bash|sh)\\.exe\\s+'+pid+'(\\s|$)','im').test(row)
  } catch { return true }
}
// Replaced whole; when the rename is refused (a reader holds it), written in place: a half-read look does not end in a dot.
function publish(file,body) {
  const tmp = file+'.'+process.pid
  try { fs.writeFileSync(tmp,body); replaceFile(tmp,file) }
  catch { rm(tmp); try { fs.writeFileSync(file,body) } catch { /* the next look writes it */ } }
}
// One look at the queue for every waiting ticket: who may pass and the order (heavy-run.cjs look; by arrival in a temporary queue), the dead tickets out
// (their bash gone, or a v=3 ticket untouched for three polls and 30 s), the first live one is the head. slots/look says it to all:
// "<seconds> <head ticket> <tickets that may pass, or *> .". Anything else counts as no look.
function takeLook(slots,ticket,poll,measured=true,alive=lives) {
  const queue = path.join(slots,'queue'), file = path.join(slots,'look')
  const [tries,...names] = measured ? require('./heavy-run.cjs').look(queue,root).split('\n') : ['',...fs.readdirSync(queue).sort()]
  const since = seconds()
  let head = '', gone = false
  programs(file,since-29)
  for (const name of names) {
    const at = path.join(queue,name)
    if (name!==ticket) {
      const dead = () => { rm(at); gone = true }
      if (!alive(Number(name.slice(name.lastIndexOf('-')+1)),file,since,head)) { dead(); continue }
      if (head) continue
      const body = text(at)
      // A launched job leaves its ticket as a barrier for the old four-slot launcher; only this one passes it.
      if (measured && /^gate-held [a-f0-9-]{36}\n?$/.test(body)) continue
      if (body.includes(' v=3') && Date.now()-(fs.statSync(at,{throwIfNoEntry:false})?.mtimeMs ?? Date.now())>(poll*3+30)*1000) { dead(); continue }
    }
    head ||= name
  }
  // A killed waiter leaves its marker, its bid and its logged pass error behind, and a writer killed before its rename a file with a UUID at its end.
  const waiting = path.join(root,'.deploy-temp/managed-work/waiting')
  for (const name of measured && fs.existsSync(waiting) ? fs.readdirSync(waiting) : []) {
    const owner = /^(\d+-\d+)\.(?:json|error|head\.json|bid\.json|list\.json|(?:head|bid)\.json\.[0-9a-f-]+)$/.exec(name)?.[1]
    if (owner && !fs.existsSync(path.join(queue,owner))) rm(path.join(waiting,name))
  }
  // A dead ticket stood in the order that was asked who may pass: the next look comes at once.
  publish(file,(seconds()-(gone ? poll*2 : 0))+' '+(head || 'none')+' '+(tries && tries+' ')+'.\n')
  for (const name of fs.readdirSync(slots)) if (name.startsWith('look-')) rm(path.join(slots,name))
}
// Is the job no longer wanted: a stop (gate-slot.sh leave), its bash or this copy's folder gone, or the run that queued it (its list goes too, so that Bash asks Windows
// itself and withdraws; without a tasklist Bash never does, so that one counts on Windows only)?
function over(row,slots) {
  if (fs.existsSync(path.join(__dirname,'stop')) || !fs.existsSync(__filename) || !exists(row.supervisorPid)) return true
  const run = process.env.GATE_FOR_PID
  if (process.platform!=='win32' || !/^[1-9]\d*$/.test(run) || exists(Number(run))) return false
  rm(path.join(slots,'look.pids'))
  return true
}
// acp.48: the head of the queue waits here, inside the program of its last try: some 40 programs a poll became none. Every poll it touches its
// ticket and looks for all; true after each new look: try again. False hands back to Bash: another ticket is the head, a slot or a
// ticket needs Bash's own repair, this ticket is to end (gate-slot.sh leave, or its bash or run is gone), or ten minutes passed.
async function ourTurn(row,ticket,slots,poll,end) {
  if (/^is (not at the head|queued behind)/.test(row.holds?.at(-1)?.why)) return false
  const file = path.join(slots,'look'), began = Date.now()
  const read = () => {
    const [,at,head] = /^(\d+) (\S+) (?:.* )?\.\n?$/.exec(text(file)) ?? []
    return at<=seconds() && fs.existsSync(path.join(slots,'queue',head)) ? {at:Number(at),head} : {at:0}
  }
  const tried = read().at
  for (let beat = 0;;) {
    await delay(500)
    if (Date.now()>end || over(row,slots)) return false
    if (Date.now()-beat>=poll*1000) try { beat = Date.now(); fs.utimesSync(ticket,new Date(),new Date()) } catch { return false }
    const {at} = read()
    // A job that starts or ends takes the look away: the next order asks git afresh, or a landing that just got its new tip loses this turn.
    if (!at) require('./heavy-priority.cjs').kept.at = 0
    let mine = false
    if (seconds()-at>=poll) try {
      // The same names as gate-slot.sh claim_look: whoever creates it first takes the look.
      fs.writeFileSync(file+'-'+at+'-'+Math.floor((seconds()-at)/(poll*2)),process.pid+'\n',{flag:'wx'})
      takeLook(slots,path.basename(ticket),poll)
      mine = true
    } catch (error) { if (error.code!=='EEXIST') return false }
    const now = read()
    if (now.at && (mine || now.at!==tried)) return now.head===path.basename(ticket)
    if (Date.now()-began>=poll*2000) return true
  }
}

async function run(id,args) {
  if (!uuid.test(id) || path.basename(__dirname)!=='gate-'+id) throw Error('Unpinned gate')
  const file = active(id)
  const row = {...read(file),monitorPid:process.pid,monitorAt:stamp()}
  atomic(file,row)
  const child = pid => {
    row.childPid = pid
    row.childAt = stamp()
    atomic(file,row)
  }
  const decision = info => {
    // A split build owns one slot. A later stage can fail its own check
    // without undoing admission or moving the first stage's start time.
    if (row.admittedAt || row.childPid) return
    Object.assign(row,info)
    atomic(file,row)
  }
  // The reasons an attempt had to wait, newest last, at most HOLDS_KEPT: one row while the reason stays the same but for its numbers.
  decision.held = info => {
    if (row.admittedAt || row.childPid) return
    freeHour(root,info.free)
    const holds = row.holds ??= [], last = holds.at(-1), at = stamp(), plain = why => why.replace(/\d+(\.\d+)?/g,'N')
    if (last && plain(last.why)===plain(info.why)) Object.assign(last,info,{to:at,times:last.times+1})
    else holds.push({...info,from:at,to:at,times:1})
    row.holds = holds.slice(-HOLDS_KEPT)
    try { atomic(file,row) } catch { /* a reason that cannot be written never fails the job */ }
  }
  const {ACP_GATE_TICKET:ticket,ACP_GATE_CANDIDATE:candidate,ACP_GATE_OWNER:owner,ACP_GATE_STAY:stay} = process.env
  const slots = path.dirname(candidate)
  delete process.env.ACP_GATE_STAY
  const end = Date.now()+600000
  if (stay) require('./heavy-priority.cjs').kept.ms = 30000
  let code = 1
  try {
    do {
      // Asked right before every try, the first one too: a look takes seconds, and its end must not start a job for nobody.
      if (over(row,slots)) { code = 76; break }
      // The lowest free slot at each try, as gate-slot.sh picks it; its cleanup finds the slot by our winpid.
      let n = 1
      while (stay && fs.existsSync(path.join(slots,'slot-'+n))) n++
      if (stay) Object.assign(process.env,{ACP_GATE_TICKET:ticket,ACP_GATE_CANDIDATE:path.join(slots,'slot-'+n),ACP_GATE_OWNER:owner})
      code = await require('./heavy-run.cjs').main(args,child,decision,row)
    } while (stay && code===76 && !row.admittedAt && !row.childPid && await ourTurn(row,ticket,slots,Number(stay),end))
  }
  finally {
    // WAIT is internal admission contention. An actual command exiting 76
    // already has a child, even if its ticket disappeared during the run.
    if (code!==76 || row.admittedAt || row.childPid) code = close(id,code,false,undefined,row.typeMemory) ?? code
  }
  return code
}

// acp.62: a waiting job that needs more than the most free memory of the last hour never starts by waiting; one sentence says so.
// The gate at each try, the start of a wait and the half-hour tick note the free memory in one small file: the most of each ten minutes.
const HOUR = 3600000, SLICE = 600000
function freeHour(base,bytes,now=Date.now()) {
  const file = path.join(base,'.deploy-temp/free-hour.json')
  let kept = {}, changed = false
  try { kept = read(file) || {} } catch { /* none yet, or torn: it starts again */ }
  for (const at of Object.keys(kept)) if (!(now-at<=HOUR)) { delete kept[at]; changed = true }
  const slot = now - now%SLICE
  if (bytes>0 && !(kept[slot]>=bytes)) { kept[slot] = bytes; changed = true }
  if (changed) try { atomic(file,kept) } catch { /* the next figure writes it */ }
  return kept
}
// The sentence, or '' when the job can start, when the figures do not reach half an hour back, or when the record cannot be read.
function neverStarts(row,kept,now=Date.now()) {
  try {
    const need = row.holds?.at(-1)?.need || row.planned?.need
    const figures = [...Object.entries(kept).map(([at,free]) => [Number(at),Number(at),free]),
      ...(row.holds ?? []).map(hold => [Date.parse(hold.from),Date.parse(hold.to),hold.free])].filter(([,to,free]) => now-to<=HOUR && free>0)
    if (!figures.some(([from]) => now-from>=HOUR/2)) return ''
    const most = Math.max(...figures.map(figure => figure[2]))
    if (!(need>most)) return ''
    const type = row.planned?.type, gib = bytes => (bytes/2**30).toFixed(2)+' GiB'
    const way = type==='signed-in-walk' ? 'a production build with next start (--next-start), or without --signed-in-walk when nothing is signed in' :
      type?.startsWith('signed-in-walk') ? 'without --signed-in-walk when nothing is signed in' : 'smaller runs, or close programs that hold memory'
    return 'NEVER STARTS: '+row.label+' needs '+gib(need)+', the most free memory of the last hour was '+gib(most)+'; way out: '+way
  } catch { return '' }
}
// gate-slot.sh asks once, when a wait begins: the job may not have had a try yet, so it is sized here as its admission would size it.
function atStart(id,args,base=root) {
  try {
    const row = read(active(id))
    row.planned = require('./heavy-run.cjs').planned(base,args)
    atomic(active(id),row)
    const line = neverStarts(row,freeHour(base,os.freemem()))
    if (line) console.error('gate-slot: '+line)
  } catch { /* a sentence that cannot be made never touches the wait */ }
}
// acp.65: is the job on the gate now? Its ticket in the queue (the name holds its start time, so a later program with the same process id is not it),
// touched by its waiter within ten minutes, or a slot of its label and process id. A record with neither is a dead job's leftover.
const GATE_SLOTS = path.join(os.homedir(),'.claude/gate-slots')
function onGate(row,slots,now) {
  if (now-fs.statSync(path.join(slots,'queue',String(row.ticket)),{throwIfNoEntry:false})?.mtimeMs < SLICE) return true
  let names = []
  try { names = fs.readdirSync(slots) } catch { /* no gate here */ }
  return names.some(name => {
    if (!name.startsWith('slot-')) return false
    const owner = text(path.join(slots,name,'owner'))
    return owner.split(' pid=')[0].replace(/[^\w.-]/g,'_').slice(0,100)===row.label && owner.includes(' winpid='+row.supervisorPid+' ')
  })
}
// The records of jobs that never ended (no receipt beside them).
function openRecords(base) {
  const folder = path.join(base,'.deploy-temp/heavy-completions'), names = fs.readdirSync(folder)
  return names.filter(name => name.endsWith('.gate.running.json') && !names.includes(name.replace('.running','')))
    .flatMap(name => { try { return [read(path.join(folder,name))] } catch { return [] } })
}
// The clean-up: the leftover records older than a day, each named once. They stay: a record is never deleted.
function tellLeftovers(base,{now=Date.now(),slots=GATE_SLOTS}={}) {
  try {
    const file = path.join(base,'.deploy-temp/landed-evidence/leftover-gates.json')
    let told = []
    try { told = read(file) } catch { /* nothing said yet */ }
    const fresh = openRecords(base).filter(row => now-Date.parse(row.queuedAt)>24*HOUR && !told.includes(row.id) && !onGate(row,slots,now))
    if (!fresh.length) return ''
    fs.mkdirSync(path.dirname(file),{recursive:true})
    atomic(file,[...told,...fresh.map(row => row.id)])
    return 'leftover gate records older than a day, job not running ('+fresh.length+'): '+fresh.map(row => row.label).sort().join(', ')
  } catch { return '' }
}
// The half-hour tick: the waiting jobs that never start, each named once. It keeps the names beside the tick's other state.
function tickNeverStarts(base,{now=Date.now(),free=os.freemem(),slots=GATE_SLOTS}={}) {
  const lines = [], waits = []
  try {
    const file = path.join(base,'.deploy-temp/tick-watch/never-starts.json')
    const rows = openRecords(base), kept = freeHour(base,free,now)
    let told = []
    try { told = read(file) } catch { /* nothing said yet */ }
    for (const row of rows) {
      if (row.admittedAt || row.childPid || !exists(row.supervisorPid) || !onGate(row,slots,now)) continue
      waits.push(row.id)
      const line = !told.includes(row.id) && neverStarts(row,kept,now)
      if (line) { lines.push(line); told.push(row.id) }
    }
    const still = told.filter(id => waits.includes(id))
    if (still.length || fs.existsSync(file)) { fs.mkdirSync(path.dirname(file),{recursive:true}); atomic(file,still) }
  } catch { /* the tick goes on */ }
  return lines
}

async function cli([action,arg,...rest]) {
  if (action==='snapshot') process.stdout.write(snapshot())
  else if (action==='open') process.stdout.write(open(arg,rest[0]))
  else if (action==='close') close(arg,Number(rest[0]),true,rest[1])
  else if (action==='ended') process.exitCode = await ended(arg,Number(rest[0]),rest[1])
  else if (action==='look') takeLook(arg,rest[0],Number(rest[1]),rest[2]==='measured')
  else if (action==='run') process.exitCode = await run(arg,rest)
  else if (action==='never') atStart(arg,rest)
  else throw Error('Invalid gate action')
}
if (require.main===module) cli(process.argv.slice(2)).catch(error=>{
  console.error('gate-slot:',error.message)
  process.exitCode = 1
})
module.exports = { snapshot,open,close,ended,tools,nonstart,gatePassed,linkedGate,takeLook,run,neverStarts,tickNeverStarts,tellLeftovers }
