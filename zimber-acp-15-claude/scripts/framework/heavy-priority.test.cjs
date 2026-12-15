'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { queueOrder } = require('./heavy-priority.cjs')
const { queueGate } = require('./heavy-run.cjs')
const shell = process.platform === 'win32' ? join(process.env.ProgramFiles,'Git','bin','bash.exe') : '/bin/bash'
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'acp slot priority '))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const temp = join(root,'.deploy-temp'), dir = join(root,'queue')
  mkdirSync(temp)
  mkdirSync(dir)
  const save = data => writeFileSync(join(temp,'round-state.json'),JSON.stringify({landing:data}))
  const now = 1797354600000
  const add = (label,n) => {
    const name = (now+n*60000)+'000000-'+(101+n)
    writeFileSync(join(dir,name),label+' winpid='+(101+n)+' start='+new Date(now+n*60000).toISOString()+' v=3\n')
    return name
  }
  const gate = name => queueGate(join(dir,name),join(root,'slot-1'),'job',root)
  return {root,temp,dir,add,save,gate,order:()=>queueOrder(dir,root)}
}

for (const kind of ['test-media','split','walk-build','types','walk']) {
  test('closer ticket passes '+kind+' through Bash and the locked gate, even after diagnosis',t=>{
    const {root,dir,add,save,gate,order} = fixture(t)
    const held = add('617-running',0), paused = add('617-'+kind,1), next = add('626-kb',2)
    const marker = 'gate-held '+'a'.repeat(36)+'\n'
    writeFileSync(join(dir,held),marker)
    const aside = {since:123,waiting:true,yield:true,ahead:['626']}
    save({617:{aside},626:{started:1}})
    assert.deepEqual(order(),[held,next,paused])
    assert.equal(gate(paused).ready([]),false)
    assert.equal(gate(next).ready([]),true)
    save({617:{aside:{...aside,waiting:false,returned:124}},626:{started:1}})
    assert.equal(gate(next).ready([]),true)
    assert.equal(readFileSync(join(dir,held),'utf8'),marker)
    if (kind!=='walk') return
    // Exercise the real measured Bash ordering branch without using a live
    // gate, starting a job, or touching the production memory ledger.
    const gateFile = join(__dirname,'gate-slot.sh')
    execFileSync(shell,['-n',gateFile],{windowsHide:true})
    const script = readFileSync(gateFile,'utf8')
    assert.match(script,/for t in \$\(ticket_order\); do/)
    const block = script.slice(script.indexOf('  local priority'),script.indexOf('  waited=0'))
    const folder = join(root,'scripts/framework')
    mkdirSync(folder,{recursive:true})
    copyFileSync(join(__dirname,'heavy-priority.cjs'),join(folder,'heavy-priority.cjs'))
    const selected = join(folder,'order.sh')
    writeFileSync(selected,'main() {\n  MAX=measured; DIR="$PWD"\n'+block+'  ticket_order\n}\nmain\n')
    const output = execFileSync(shell,[selected],{cwd:root,windowsHide:true,encoding:'utf8'})
    assert.deepEqual(output.trim().split(/\r?\n/),[held,next,paused])
  })
}

test('bound overtaking by ticket time and keep ordinary, unknown and released turns FIFO',t=>{
  const {temp,add,save,order} = fixture(t)
  const a=add('617-walk',0), b=add('617-types',1), c=add('632-compare',2), d=add('626-check',31)
  assert.deepEqual(order(),[a,b,c,d])
  const aside={since:10,yield:true,ahead:['626']}
  save({617:{aside},626:{first:1},632:{}})
  assert.deepEqual(order(),[a,b,c,d])
  save({617:{aside},632:{started:1}})
  assert.deepEqual(order(),[c,a,b,d])
  save({617:{aside:{...aside,yield:false}},632:{started:1}})
  assert.deepEqual(order(),[a,b,c,d])
  writeFileSync(join(temp,'acceptance-617.jsonl'),JSON.stringify({kind:'cause',episode:{...aside,since:20}}))
  assert.deepEqual(order(),[c,a,b,d])
  save({617:{closed:true,aside},632:{started:1}})
  assert.deepEqual(order(),[a,b,c,d])
})
