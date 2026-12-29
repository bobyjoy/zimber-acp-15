import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {births,jobAlert,jobRecord,legacyGuards,outstanding} from './heavy-jobs.mjs'
import {frameworkUrl} from './layout.mjs'
const {register}=(await import(frameworkUrl('heavy-detached.cjs'))).default

const when=Date.parse('2026-12-15T17:51:49Z')
const date=ms=>new Date(ms).toISOString()
const attempt=()=>({id:randomUUID(),lane:'626',label:'626-render-local-0123456789-r1',
  supervisorPid:40268,supervisorStartedAt:date(when),ticket:when+'000000-40268'})
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'gate-lost-'))
  const dir=join(root,'.deploy-temp/heavy-completions')
  mkdirSync(dir,{recursive:true})
  t.after(()=>{if (dirname(root)===resolve(tmpdir())) rmSync(root,{recursive:true,force:true})})
  const put=(row,suffix='running.json')=>writeFileSync(join(dir,row.id+'.gate.'+suffix),JSON.stringify(row))
  const scan=owners=>outstanding(root,Date.now(),DatabaseSync,()=>new Map(owners))
  return {root,dir,put,scan,alert:owners=>jobAlert(scan(owners))}
}

test('a queued gate reporting zero without a child is a failed check, including old frozen writers',t=>{
  const {dir,put}=fixture(t), row={...attempt(),queuedAt:date(when),code:0,outcome:'passed',endedAt:date(when+5000)}
  const read=()=>jobRecord(join(dir,row.id+'.gate.json'),row.id,true,false,when+6000)
  put(row,'json')
  assert.equal(read().outcome,'failed')
  assert.equal(read().code,70)
  put({...row,admittedAt:date(when+500),childPid:98,childAt:date(when+1000)},'json')
  assert.equal(read().outcome,'passed')
})

test('626 r1: no finish watcher, no ticket or result, PID 40268 recycled by a different job',t=>{
  const {put,alert}=fixture(t), row=attempt()
  put(row)
  assert.match(alert([[40268,null]]),/LOST 626-render-local-0123456789-r1 .* PID 40268 .*no replay/)
  // Pin moved (gate review fix): a start up to 2 s after the stamp is the same process; it was when+1000.
  assert.match(alert([[40268,when+2001]]),/LOST/)
  assert.equal(alert([[40268,when+1500]]),'')
  assert.equal(alert([[40268,when-500]]),'')
  assert.match(alert([]),/VERIFY/)
  put({...row,code:0,outcome:'passed',endedAt:date(when+5000)},'json')
  assert.equal(alert([[40268,null]]),'')
})

test('631 missing Bash, ticket and slot can still have a live guard or child',t=>{
  const {put,alert}=fixture(t)
  const row={...attempt(),label:'631-suite-4444444444-mxp1vfle',lane:'631',
    supervisorPid:20956,ticket:when+'000000-20956',monitorPid:39428,monitorAt:date(when+2000),
    childPid:40536,childAt:date(when+2500)}
  put(row)
  const orphan=(monitor,child)=>alert([[20956,null],[39428,monitor],[40536,child]])
  assert.match(orphan(when+1500,when+2200),/LIVE ORPHAN 631-suite.*39428\/40536/)
  assert.match(orphan(null,when+2200),/LIVE ORPHAN/)
  assert.match(orphan(null,null),/LOST/)
  put({...row,code:125,outcome:'guard-stop',endedAt:date(when+5000)},'json')
  assert.equal(orphan(null,null),'')
})

test('one dead supervisor and its own gate reconcile as one incident until a matching outcome',t=>{
  const {dir,put,scan}=fixture(t), parent=randomUUID()
  const label='626-render-local-0123456789-'+parent.slice(0,8)
  const owner={id:parent,lane:'626',label}
  const release=register(owner,dir)
  put({...attempt(),parent,label})
  assert.equal(scan([[40268,when]]).length,0)
  release()
  assert.deepEqual(scan([[40268,when]]).map(j=>j.status),['orphan'])
  assert.deepEqual(scan([[40268,null]]).map(j=>[j.status,j.id]),[['lost',parent]])
  writeFileSync(join(dir,parent+'.json'),JSON.stringify({...owner,endedAt:date(Date.now()),code:1,outcome:'failed'}))
  assert.deepEqual(scan([[40268,null]]),[])
})

test('a live 631 guard predating registration is surfaced once even without a Bash claim',t=>{
  const {root}=fixture(t), folder=join(root,'.planning/workstreams/dev')
  mkdirSync(folder,{recursive:true})
  const active={id:randomUUID(),pid:39428,label:'631-suite-4444444444-mxp1vfle',startedAt:date(when)}
  writeFileSync(join(folder,'HEAVY-PAUSES.json'),JSON.stringify({active}))
  const check=(start,busy=[],issues=[])=>legacyGuards(root,{busy:new Set(busy)},issues,when+10000,()=>new Map([[39428,start]]))
  const alert=check(when-500)
  assert.match(jobAlert(alert),/LIVE ORPHAN 631-suite-.*39428/)
  assert.deepEqual(check(when-500,[],alert),[])
  assert.deepEqual(check(when-500,['631']),[])
  // Pin moved (gate review fix): a start up to 2 s after the stamp is the same process; it was when+500.
  assert.deepEqual(check(when+2001),[])
  assert.match(jobAlert(check(when+1500)),/LIVE ORPHAN 631-suite-/)
  assert.deepEqual(check(null),[])
})

test('malformed, incomplete or mismatched evidence needs verification and cannot fabricate a loss',t=>{
  const {dir,put,alert}=fixture(t), row=attempt()
  put({...row,supervisorPid:0})
  put({...attempt(),lane:'624'})
  put({...attempt(),monitorPid:41234})
  const partial=attempt()
  put(partial)
  writeFileSync(join(dir,partial.id+'.gate.json'),'{')
  const wrong=attempt()
  put(wrong)
  put({...wrong,code:0,outcome:'failed',endedAt:date(when+1)},'json')
  const value=alert([[40268,null]])
  assert.match(value,/VERIFY/)
  assert.doesNotMatch(value,/LOST/)
})

test('read-only local start-time probe binds a live process, no command inspection',()=>{
  const now=Date.now(), stamps=births([process.pid])
  assert.ok(stamps.get(process.pid)>0 && stamps.get(process.pid)<=now)
})

test('terminal publication during a liveness scan wins immediately',t=>{
  const {root,put}=fixture(t), row=attempt()
  put(row)
  const events=outstanding(root,Date.now(),DatabaseSync,()=>{
    put({...row,endedAt:date(when+1),code:1,outcome:'failed'},'json')
    return new Map([[40268,null]])
  })
  assert.deepEqual(events,[])
})
