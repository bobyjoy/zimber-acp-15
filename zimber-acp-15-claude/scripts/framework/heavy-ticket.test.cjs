'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {execFileSync,spawn}=require('node:child_process')
const {tmpdir}=require('node:os')
const {join,dirname,resolve}=require('node:path')
const {tools,nonstart}=require('./heavy-ticket.cjs')
const {record,register}=require('./heavy-detached.cjs')
const {randomUUID}=require('node:crypto')
// scripts/codex-acp sits next to scripts/framework in the project; in this package it is zimber-acp-15-codex/scripts/codex-acp.
const codexAcp=name=>require('node:url').pathToFileURL([process.env.ACP_CODEX_ACP_DIR,join(__dirname,'../codex-acp'),
  join(__dirname,'../../../zimber-acp-15-codex/scripts/codex-acp')].filter(Boolean).map(d=>join(d,name)).find(f=>fs.existsSync(f))).href

const shell=process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'/bin/bash'
function fixture(t) {
  const root=fs.mkdtempSync(join(tmpdir(),'acp ticket '))
  t.after(()=>{if (dirname(root)===resolve(tmpdir())) fs.rmSync(root,{recursive:true,force:true})})
  const folder=join(root,'scripts/framework'), queue=join(root,'test-slots')
  const dir=join(root,'.deploy-temp/heavy-completions')
  fs.mkdirSync(folder,{recursive:true})
  fs.mkdirSync(join(root,'.planning/workstreams/dev'),{recursive:true})
  // An unrecognised command books 2.5 GiB until three such sizes are known: these probes are small, so a busy PC never refuses them.
  fs.writeFileSync(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'),JSON.stringify({pauses:[],
    peaks:Object.fromEntries(['a','b','c'].map(key=>['suite#'+key,{bytes:1000,label:'fixture'}]))}))
  for (const name of tools) fs.copyFileSync(join(__dirname,name),join(folder,name))
  const gate=join(folder,'gate-slot.sh')
  const body=fs.readFileSync(join(__dirname,'gate-slot.sh'),'utf8')
  // The fixture root stands in for the main checkout, so the gate never hands over to the real one
  // (ACP_MAIN_REPO is removed from the environment below, so the relocated default applies).
  fs.writeFileSync(gate,body.replaceAll('${HOME}/.claude/gate-slots','./test-slots').replaceAll('~/.claude/gate-slots','./test-slots')
    .replaceAll('<REPO>',root.replaceAll('\\','/')))
  const env={...process.env,GATE_SLOTS_DIR:'./test-slots',GATE_SLOTS_POLL:'1',TEST_MODE:'true'}
  // These isolated shell probes wrote at most 8 KiB under the guard.
  // Budget 16 MiB for scratch. Keep the real 50 GiB floor.
  env.ACP_DISK_GROWTH_MIB='16'
  for (const key of ['ACP_HEAVY_ID','BASH_ENV','GATE_SLOTS_OFF','ACP_MAIN_REPO']) delete env[key]
  return {root,queue,dir,gate,folder,options:{cwd:root,env,windowsHide:true,timeout:30000}}
}
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
test('missing or contradictory admission evidence cannot hide a child failure or a guard stop',()=>{
  const now=new Date().toISOString(), common={queuedAt:now,endedAt:now}
  const refused={...common,refusedAt:now,resource:'ram',reason:'RAM short',shortfall:1,code:75,outcome:'refused'}
  const withdrawn={...common,withdrawnAt:now,reason:'SIGTERM',code:143,outcome:'withdrawn'}
  for(const row of [refused,withdrawn]) {
    assert.equal(nonstart(row),true)
    for (const change of [{admittedAt:now},{childPid:1},{outcome:'failed'},{code:125,outcome:'guard-stop'},
      {reason:undefined},{queuedAt:undefined}]) assert.equal(nonstart({...row,...change}),false)
  }
  assert.equal(nonstart({...refused,shortfall:0}),false)
  // A --wait-until deadline refusal for queue position is no start as well; an unknown resource is not.
  assert.equal(nonstart({...refused,resource:'queue',reason:'W is not at the head of the queue'}),true)
  assert.equal(nonstart({...refused,resource:'cpu'}),false)
})

test('queued Bash survives atomic tool publication, runs once under shared guard and retains exit 76',async t=>{
  const {root,folder,gate,queue,dir,options}=fixture(t)
  execFileSync(shell,['-n',join(__dirname,'gate-slot.test.sh')],options)
  // An old-format owner blocks admission while this test publishes new tools.
  fs.mkdirSync(join(queue,'slot-1'),{recursive:true})
  fs.writeFileSync(join(queue,'slot-1/owner'),'reserved\n')
  const child=spawn(shell,[gate,'626-render-local-0123456789-r1','bash','-c',
    'printf x >> attempts; exit 76'],options)
  let log='',row,failed
  child.stderr.on('data',bytes=>{
    log+=bytes
    if (row || failed || !log.includes('waiting for a free slot')) return
    try {
      const [name]=fs.readdirSync(dir)
      row=json(join(dir,name))
      assert.equal(name,row.id+'.gate.running.json')
      assert.deepEqual(fs.readdirSync(join(queue,'queue')),[row.ticket])
      assert.ok(row.monitorPid>0)
      for (const name of tools) {
        const path=join(folder,name)
        fs.writeFileSync(path+'.new','exit 99\n')
        fs.renameSync(path+'.new',path)
      }
    } catch (e) { failed=e }
    finally { fs.renameSync(join(queue,'slot-1'),join(root,'released')) }
  })
  const exit=await new Promise((ok,no)=>{child.once('error',no);child.once('close',ok)})
  if (failed) throw failed
  assert.equal(exit,76,log)
  assert.equal(fs.readFileSync(join(root,'attempts'),'utf8'),'x')
  assert.deepEqual(fs.readdirSync(dir),[row.id+'.gate.json'])
  const done=json(join(dir,row.id+'.gate.json'))
  assert.equal(done.ticket,row.ticket)
  assert.ok(done.monitorPid && done.childPid)
  assert.equal(done.code,76)
  assert.equal(done.outcome,'failed')
  assert.ok(Date.parse(done.queuedAt)<Date.parse(done.admittedAt))
  assert.ok(Date.parse(done.admittedAt)<=Date.parse(done.childAt))
  assert.deepEqual(fs.readdirSync(join(queue,'queue')),[])
  const ledger=json(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json'))
  assert.equal(ledger.last.stopGiB,4)
  assert.equal(ledger.last.label,row.label)
  assert.equal(ledger.last.code,76)
  assert.equal(ledger.active,null)
  assert.ok(fs.existsSync(join(root,'.deploy-temp/managed-work/admission.sqlite')))
})

test('a failed snapshot cannot expose a ticket and no command starts',t=>{
  const {root,folder,gate,queue,options}=fixture(t)
  fs.renameSync(join(folder,'heavy-priority.cjs'),join(folder,'unavailable'))
  assert.throws(()=>execFileSync(shell,[gate,'624-feature-test','bash','-c','touch ran'],
    {...options,stdio:'pipe'}),e=>e.status===3)
  assert.equal(fs.existsSync(join(queue,'queue')),false)
  assert.equal(fs.existsSync(join(root,'ran')),false)
})

test('a queued disk refusal closes the frozen attempt once and releases its ticket without a child',async t=>{
  const {root,gate,queue,dir,options}=fixture(t)
  // An impossible estimate exercises the real statfs check without filling the disk.
  options.env.ACP_DISK_GROWTH_MIB='1073741824'
  fs.mkdirSync(join(queue,'slot-1'),{recursive:true})
  fs.writeFileSync(join(queue,'slot-1/owner'),'reserved\n')
  const child=spawn(shell,[gate,'626-disk','bash','-c','touch ran'],options)
  let log='',released=false
  child.stderr.on('data',bytes=>{
    log+=bytes
    if (!released && log.includes('waiting for a free slot')) {
      released=true
      fs.renameSync(join(queue,'slot-1'),join(root,'released'))
    }
  })
  const exit=await new Promise((ok,no)=>{child.once('error',no);child.once('close',ok)})
  assert.ok(released)
  assert.equal(exit,75,log)
  assert.match(log,/cannot admit.*disk.*short \d+ bytes/)
  assert.equal(fs.existsSync(join(root,'ran')),false)
  assert.deepEqual(fs.readdirSync(queue),['queue'])
  assert.deepEqual(fs.readdirSync(join(queue,'queue')),[])
  const [name]=fs.readdirSync(dir)
  assert.deepEqual(fs.readdirSync(dir),[name])
  assert.match(name,/\.gate\.json$/)
  const done=json(join(dir,name))
  assert.equal(done.code,75)
  assert.equal(done.outcome,'refused')
  assert.equal(done.resource,'disk')
  assert.ok(done.shortfall>0 && done.reason.includes(done.shortfall+' bytes'))
  assert.ok(Date.parse(done.queuedAt)<Date.parse(done.refusedAt))
  assert.equal(done.admittedAt,undefined)
  assert.equal(done.childPid,undefined)
  assert.equal(json(join(root,'.planning/workstreams/dev/HEAVY-PAUSES.json')).active,null)
})

test('a trapped TERM while still queued is a withdrawal, never inferred from exit 143',async t=>{
  const {root,gate,queue,dir,options}=fixture(t)
  fs.mkdirSync(join(queue,'slot-1'),{recursive:true})
  fs.writeFileSync(join(queue,'slot-1/owner'),'reserved\n')
  // Signal only this fixture's waiting Bash, after the first WAIT decision.
  const child=spawn(shell,['-c',
    'bash "$@" & worker=$!; read -r line; kill -TERM "$worker"; wait "$worker"',
    '_',gate,'626-wait','bash','-c','touch ran'],options)
  let log=''
  child.stderr.on('data',bytes=>{
    log+=bytes
    if(log.includes('waiting for a free slot') && !child.stdin.writableEnded) child.stdin.end('stop\n')
  })
  const exit=await new Promise((ok,no)=>{child.once('error',no);child.once('close',ok)})
  assert.equal(exit,143,log)
  const [name]=fs.readdirSync(dir)
  const done=json(join(dir,name))
  assert.equal(done.outcome,'withdrawn')
  assert.equal(done.reason,'SIGTERM')
  // Its receipt keeps why it waited: one row per reason, with the first and last time (seen: 16 minutes nobody could explain).
  assert.equal(done.holds.length,1)
  assert.match(done.holds[0].why,/no known owner/)
  assert.ok(done.holds[0].times>=1 && done.holds[0].free>0 && Date.parse(done.holds[0].from)<=Date.parse(done.holds[0].to))
  assert.equal(done.admittedAt,undefined)
  assert.ok(Date.parse(done.queuedAt)<=Date.parse(done.withdrawnAt))
  assert.equal(fs.existsSync(join(root,'ran')),false)
  assert.deepEqual(fs.readdirSync(join(queue,'queue')),[])
})

for (const [code,outcome] of [[75,'refused'],[75,'failed'],[143,'failed']]) {
  test('detached walk retains '+outcome+' exit '+code+' without a shared last-job row',async t=>{
    const {root,gate,dir,options}=fixture(t)
    const id=randomUUID(), label='626-walk-1111111111-'+id.slice(0,8)
    const job={id,label,lane:'626',mode:'walk',evidence:root,cwd:root}
    fs.mkdirSync(dir,{recursive:true})
    if (outcome==='refused') options.env.ACP_DISK_GROWTH_MIB='1073741824'
    const release=register(job,dir)
    try {
      const marker=await record(job,shell,[gate,label,'bash','-c','touch ran; exit '+code],'ignore',
        options.env,dir,join(root,'unrelated-ledger'))
      assert.equal(marker.outcome,outcome)
      assert.equal(marker.code,code)
      assert.deepEqual(json(join(dir,id+'.json')),marker)
      const ticket=json(join(dir,json(join(dir,id+'.running.json')).gateId+'.gate.json'))
      const result=json(join(root,'result.json'))
      assert.equal(fs.existsSync(join(root,'ran')),outcome==='failed')
      for (const field of ['reason','shortfall','refusedAt','queuedAt','outcome','admittedAt']) {
        assert.equal(marker[field],ticket[field])
        assert.equal(result[field],ticket[field])
      }
      if(outcome==='refused') assert.equal(marker.resource,'disk')
      else {
        assert.ok(Date.parse(marker.queuedAt)<=Date.parse(marker.admittedAt))
        assert.ok(Date.parse(marker.admittedAt)<=Date.parse(ticket.childAt))
      }
      const {jobRecord}=await import(codexAcp('heavy-jobs.mjs'))
      assert.equal(jobRecord(join(dir,id+'.json'),id,false,false,Date.now()).outcome,outcome)
      assert.equal(jobRecord(join(dir,ticket.id+'.gate.json'),ticket.id,true,false,Date.now()).parent,id)
    } finally { release() }
  })
}

test('one-shot launch survives a real supervisor exit with no ticket or finish process',async t=>{
  const {root,folder,dir,options}=fixture(t)
  const original=join(folder,'heavy-ticket.cjs')
  const id=execFileSync(process.execPath,[original,'snapshot'],{...options,encoding:'utf8'})
  const pinned=join(root,'.deploy-temp','gate-'+id,'heavy-ticket.cjs')
  const command="require(process.argv[1]).open('626-render-local-0123456789-r1',Date.now()+'000000-'+process.pid)"
  execFileSync(process.execPath,['-e',command,pinned],options)
  const launch=json(join(dirname(pinned),'launch.json'))
  assert.deepEqual(json(join(dir,id+'.gate.running.json')),launch)
  assert.throws(()=>execFileSync(process.execPath,['-e',command,pinned],{...options,stdio:'pipe'}))
  assert.deepEqual(json(join(dir,id+'.gate.running.json')),launch)
  const {outstanding}=await import(codexAcp('heavy-jobs.mjs'))
  const [lost]=outstanding(root)
  assert.equal(lost.id,id)
  assert.equal(lost.status,'lost')
})

test('the terminal gate keeps full type guard evidence after the active ticket disappears',t=>{
  const {folder,root,dir,options}=fixture(t)
  const id=execFileSync(process.execPath,[join(folder,'heavy-ticket.cjs'),'snapshot'],{...options,encoding:'utf8'})
  const ticket=require(join(root,'.deploy-temp','gate-'+id,'heavy-ticket.cjs'))
  ticket.open('9001-01a-0123456789-tsc',Date.now()+'000000-'+process.pid)
  const stats={minFreeBytes:2**31+64,minFreeAt:new Date().toISOString(),sampleCount:40,maxGapMs:270}
  ticket.close(id,0,false,undefined,stats)
  assert.deepEqual(json(join(dir,id+'.gate.json')).typeMemory,stats)
  assert.equal(fs.existsSync(join(dir,id+'.gate.running.json')),false)
})

test('an isolated gate records a terminal for invalid signed-in launch without starting an app',t=>{
  const {gate,dir,options}=fixture(t)
  assert.throws(()=>execFileSync(shell,[gate,'--signed-in-walk','617-test','false'],
    {...options,stdio:'pipe'}),e=>e.status===1)
  const [name]=fs.readdirSync(dir)
  assert.match(name,/\.gate\.json$/)
  const done=json(join(dir,name))
  assert.equal(done.code,1)
  assert.equal(done.childPid,undefined)
})
