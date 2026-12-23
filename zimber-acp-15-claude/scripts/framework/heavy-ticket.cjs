'use strict'

// The ticket and slot are transient. Publish the attempt before Bash can
// enqueue it and leave an independent receipt even if the caller disappears.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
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
  atomic(result(id),done)
  try { fs.unlinkSync(active(id)) } catch { /* the terminal record wins */ }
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
  if (done && ran && Number.isInteger(done.code)) { if (done.code) return done.code; if (code===0) return 0 }
  if (!ran) console.error('gate-slot: '+label+' never started')
  else console.error('gate-slot: '+label+' ended from outside: its command started, its result is unknown')
  return code || 70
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
    const holds = row.holds ??= [], last = holds.at(-1), at = stamp(), plain = why => why.replace(/\d+(\.\d+)?/g,'N')
    if (last && plain(last.why)===plain(info.why)) Object.assign(last,info,{to:at,times:last.times+1})
    else holds.push({...info,from:at,to:at,times:1})
    row.holds = holds.slice(-HOLDS_KEPT)
    try { atomic(file,row) } catch { /* a reason that cannot be written never fails the job */ }
  }
  let code = 1
  try { code = await require('./heavy-run.cjs').main(args,child,decision,row) }
  finally {
    // WAIT is internal admission contention. An actual command exiting 76
    // already has a child, even if its ticket disappeared during the run.
    if (code!==76 || row.admittedAt || row.childPid) close(id,code,false,undefined,row.typeMemory)
  }
  return code
}

async function cli([action,arg,...rest]) {
  if (action==='snapshot') process.stdout.write(snapshot())
  else if (action==='open') process.stdout.write(open(arg,rest[0]))
  else if (action==='close') close(arg,Number(rest[0]),true,rest[1])
  else if (action==='ended') process.exitCode = await ended(arg,Number(rest[0]),rest[1])
  else if (action==='look') process.stdout.write(require('./heavy-run.cjs').look(arg,root))
  else if (action==='run') process.exitCode = await run(arg,rest)
  else throw Error('Invalid gate action')
}
if (require.main===module) cli(process.argv.slice(2)).catch(error=>{
  console.error('gate-slot:',error.message)
  process.exitCode = 1
})
module.exports = { snapshot,open,close,ended,tools,nonstart,linkedGate }
