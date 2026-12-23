import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {outcomes} from './outcomes.mjs'
import {acceptanceReport,delays,observedWaits} from './acceptance.mjs'
import {render} from './round-report.mjs'

const m=60000, t=Date.parse('2026-12-15T10:00:00Z'), now=t+60*m, reset=now+86400000
const weekly=[[t,12,reset],[now,15,reset]]
const closed=at=>({first:t-10*m,closed:true,arrival:{at,commit:'a'.repeat(40)}})
const phases={rows:[{id:'617'}],landed:['627'],landedHeads:{627:'a'.repeat(40)}}

test('historical dev arrival leads every round, separate from pending age and prep',()=>{
  const input={now,data:{weekly,phases,arrival:()=>closed(t+m).arrival},
    board:'# Board\n| 617 | Open |\n',questions:'',checkpoint:'DELIVERY',resources:'RAM',
    previous:{landing:{617:{first:t,started:t-100*m}}}}
  const one=render(input)
  const two=render({...input,previous:one.state,board:one.updated,data:{...input.data,arrival:assert.fail}})
  for(const s of [one,two]) {
    assert.match(s.report,/^READY→LANDED 627=\?@12-15T10:01:00Z \| WEEKLY 3 pp \/ 1 landed = 3.00 pp\/lane .*PENDING ready age 617=60m/)
    assert.equal(s.updated.match(/READY→LANDED/g).length,1)
  }
})

test('same measured (start,end] for points and lanes, with no division by zero',()=>{
  const line=landing=>outcomes(landing,{weekly,phases},undefined,now).headline
  assert.match(line({627:closed(t)}),/3 pp \/ 0 landed = n\/a/)
  assert.match(line({627:closed(t+m),628:closed(now)}),/627=11m@.*628=70m@.*3 pp \/ 2 landed = 1.50 pp\/lane .*lanes 627,628/)
  assert.match(line({627:{closed:true}}),/3 pp \/ \? landed = n\/a/)
  const later=outcomes({627:closed(t+m)},{weekly:[[now,15,reset]],phases},weekly[0],now)
  assert.match(later.headline,/3 pp \/ 1 landed/)
})

test('sparse, stale, reset and falling meters report unknown',()=>{
  for(const points of [[],[weekly[0]],[weekly[1]],[[t,12,now-1],weekly[1]],
    [weekly[0],[t+m,17,reset],weekly[1]],[[t,10,now-1],[now-1,12,now]]]) {
    const result=outcomes({627:closed(t+m)},{weekly:points,phases},undefined,now)
    assert.match(result.headline,/\? pp \/ \? landed = n\/a/)
  }
})

const span=(kind,a,b)=>({kind,start:t+a*m,end:t+b*m})
test('work, overlaps, ambiguous waits and unknown time partition the whole interval',()=>{
  const rows=[span('slot',-2,10),{...span('sweep',10,20),queued:t+m},span('build',15,22),
    span('worker',16,30),span('decision',28,40),span('round',42,45),span('round',43,46),
    {...span('sweep',58,60),queued:t,inventory:true}]
  const split=delays(t,now,rows)
  assert.deepEqual(split,{active:14*m,slot:10*m,worker:6*m,decision:10*m,round:4*m,unknown:16*m})
  assert.equal(Object.values(split).reduce((a,b)=>a+b),now-t)
})

test('wake only for bound lane, first task only, exact-head decision interval',()=>{
  const iso=mins=>new Date(t+mins*m).toISOString()
  const data={wake:{lastAck:'ROUND-'+(t+m)+'-key',firedAt:t+m,queuedAt:t+2*m,pickedAt:t+3*m,
    batch:{slots:[{lane:'617',id:'SLOT-'+t+'-1'}]}},
    sessions:[{name:'lead617',created:t+4*m,periods:[[t+5*m],[t+15*m]]}],
    phases:{rows:[{id:'617',head:'b'.repeat(40)}]},
    statuses:{617:{sha:'b'.repeat(40),reviewPassedAt:iso(6),suitesPassedAt:iso(8),reviewPassedSha:'b'.repeat(40),suitesPassedSha:'b'.repeat(40),
      landingDecision:'solo',landingDecisionAt:iso(9),time:iso(10)}}}
  const spans=observedWaits('617',data,now)
  assert.deepEqual(spans,[['round',t,t+3*m],['worker',t+4*m,t+5*m],['decision',t+8*m,t+9*m]])
  assert.deepEqual(observedWaits('617',data,now,spans),spans)
  assert.deepEqual(observedWaits('626',data,now),[])
  data.wake.pending='other'
  data.statuses[617].sha='a'.repeat(40)
  assert.deepEqual(observedWaits('617',data,now),[spans[1]])
})

test('daily remedy clips at local time midnight and avoids labeling uncovered time idle',ctx=>{
  const root=mkdtempSync(join(tmpdir(),'acp-delays-'))
  ctx.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'.deploy-temp'))
  const midnight=Date.parse('2026-12-15T21:00:00Z')
  const rows=[span('slot',0,660),span('decision',660,665)]
  writeFileSync(join(root,'.deploy-temp/acceptance-617.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n'))
  const text=acceptanceReport(root,{phases:{rows:[]}},{617:{started:t}},{},midnight+10*m)
  assert.match(text,/largest measured lane delay 617 decision 5.0m .*617 record solo or combined/)
  assert.match(text,/slot\/round\/worker\/decision\/unknown 660\/0\/0\/5\/5/)
})
