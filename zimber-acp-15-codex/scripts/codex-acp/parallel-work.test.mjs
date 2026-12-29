import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classifyWork,selectWork} from './parallel-work.mjs'
import {readFileSync} from 'node:fs'
import {chatView} from './round-chat.mjs'
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readPolicy} from './parallel-work.mjs'

// The rules lie in .planning/codex in a project and beside the cards in this package.
const beside=name=>['../../.planning/codex/','../../'].map(d=>fileURLToPath(new URL(d+name,import.meta.url))).find(existsSync)

const now=Date.parse('2026-12-29T09:32:00+03:00')
const coord={role:'coord',status:'active',name:'coord'}
const agent=(name,lastCall=now)=>({name,status:'active',role:'helper',lastCall})
const team={now,sessions:[coord],limit:3}
const plans=[
  ['952-07','building','resume','old'],
  ['888-01','open','build','forms'],
  ['U19','unplanned','plan','editor'],
  ['U21','unplanned','plan','editor'],
  ['953-02','open','hold','paid'],
  ['B12.files','unplanned','plan','security']
]
const rules=new Map(plans.map(([id,,stage,area])=>[id,{stage,area,reviewed:now,reason:'gate '+area}]))
const classify=(sessions=team.sessions)=>classifyWork(plans.map(([id,state])=>({id,state,phase:id.split('-')[0]})),{policy:{rules},sessions,now})
const select=(options={})=>selectWork(classify(options.sessions),{...team,...options})

test('all stages compete beside a busy release without a landing or phrase, one writer per area',()=>{
  const q=select({claims:{busy:new Set(['9702'])},deliveryWaiting:true,open:13})
  assert.deepEqual(q.picks.map(p=>p.id),['952-07','888-01','U19'])
  assert.equal(select({limit:8}).picks.length,4)
  assert.equal(select({limit:8}).picks.some(p=>p.id==='953-02'),false)
  assert.match(q.reasons.join(' '),/953-02 gate paid/)
  const release={...classify()[0],step:'release',area:'release',id:'701-03'}
  assert.equal(selectWork([...classify(),release],team).picks[0].id,'701-03')
})
test('progress alone is paused, terminal frees a place, silent worker reserves its area until handoff',()=>{
  const live=agent('p952_07__x')
  assert.equal(classify()[0].bucket,'paused')
  assert.equal(classify([live])[0].worker,live.name)
  assert.equal(select({sessions:[coord,live]}).free,2)
  const quiet=select({sessions:[coord,agent(live.name,now-600000)]})
  assert.equal(quiet.active,0)
  assert.equal(quiet.free,2)
  assert.ok(!quiet.picks.some(p=>p.id==='952-07'))
  assert.match(quiet.decision,/waiting helpers/)
  assert.equal(select({sessions:[coord,{...live,status:'idle'}]}).picks[0].id,'952-07')
})
test('pool limit, missing assignment, step-aside, machine claim and weekly stop',()=>{
  assert.match(select({limit:undefined}).decision,/verify helper limit/)
  assert.match(select({sessions:[coord,agent('x')]}).decision,/bind helpers x/)
  assert.equal(select({sessions:[coord,{...agent('x'),otherPool:true}]}).free,3)
  assert.equal(select({weekly:[[now,95,now+60000]]}).picks.length,0)
  assert.equal(select({landing:{952:{aside:{waiting:true}}},claims:{busy:new Set(['888'])}}).picks[0].id,'U19')
  assert.equal(select({issues:[{lane:'952'}]}).picks[0].id,'888-01')
})
test('empty scope, all blocked and missed handoffs are visible even at the safety gate',()=>{
  const alerts=[selectWork([],team),selectWork([classify()[4]],team),select({previous:{at:now-60000,refill:['U19']}})]
  const wake=JSON.parse(readFileSync(beside('tick-wake-rules.json'))).wake
  for (const {decision} of alerts) {
    assert.match(decision,/^ALARM (?:INVENTORY SUSPECT|unfilled)/)
    assert.ok(wake.some(pattern=>RegExp(pattern).test(decision)))
  }
  const {next}=select()
  const line='CTX 60m avg input tokens/calls all n/a/0 | busy workers 0 | '+next+' | REFILL NOW'
  assert.ok(wake.some(pattern=>RegExp(pattern).test(line)))
  const first=chatView(line,undefined,now)
  assert.match(chatView(line,first.state,now+60000).text,/U19 .*REFILL NOW/)
})
test('a stale hold calls for review, never a new purchase',()=>{
  const work=classifyWork([{id:'953-02',state:'open'}],{policy:{rules},now:now+86400000})
  assert.equal(work[0].recheck,true)
  assert.equal(selectWork(work,team).picks.length,0)
})
test('one release lead and a live test hold back release work, not the rest',()=>{
  const release={...classify()[0],step:'release',area:'release',id:'701-03'}
  const pick=item=>selectWork([...classify(),release],{...team,sessions:[coord,agent('x')],aliases:{x:item}})
  assert.match(pick('RELEASE').reasons.join(' '),/701-03 release lead active/)
  assert.match(pick('LIVE-TEST').reasons.join(' '),/701-03 live test in progress/)
  assert.deepEqual(pick('LIVE-TEST').picks.map(p=>p.id),['952-07','888-01'])
})
test('the shipped example of the work list can be read; a wrong row stops it',t=>{
  const root=mkdtempSync(join(tmpdir(),'acp-rules-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'.planning/codex'),{recursive:true})
  const file=join(root,'.planning/codex/PARALLEL-WORK.md'), text=readFileSync(beside('PARALLEL-WORK.md'),'utf8')
  writeFileSync(file,text)
  const {rules}=readPolicy(root)
  assert.ok(rules.size>=1)
  for (const {reviewed} of rules.values()) assert.ok(Number.isFinite(reviewed))
  writeFileSync(file,text+'\n| 701-99 | someday | area | no such step |\n')
  assert.throws(()=>readPolicy(root),/Invalid parallel rule 701-99/)
})
