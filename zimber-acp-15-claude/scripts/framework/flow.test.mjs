import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {factOf,flow,newFact,owners,verdict} from './flow.mjs'
import {decide} from './tick-watch.mjs'

const HOUR=3600000, now=Date.parse('2026-12-30T12:00:00Z')
function world(t) {
  const main=mkdtempSync(join(tmpdir(),'acp flow '))
  t.after(()=>rmSync(main,{recursive:true,force:true}))
  let clock=now-60*HOUR
  const git=(...args)=>{ const date=new Date(clock).toISOString()
    return execFileSync('git',['-c','user.name=F','-c','user.email=f@example.invalid','-c','core.autocrlf=false',...args],
      {cwd:main,encoding:'utf8',windowsHide:true,env:{...process.env,GIT_COMMITTER_DATE:date,GIT_AUTHOR_DATE:date}}).trim() }
  const put=(file,text)=>{ mkdirSync(dirname(join(main,file)),{recursive:true}); writeFileSync(join(main,file),text) }
  const commit=(file,text)=>{ put(file,text); git('add','--',file); git('commit','-qm','c '+file) }
  const card=c=>put('.planning/workstreams/dev/lanes/'+c.lane+'.json',JSON.stringify(c))
  git('init','-q','-b','dev'); put('.gitignore','.deploy-temp/\n.planning/workstreams/\n'); git('add','.'); git('commit','-qm','base')
  git('branch','t1'); card({lane:'9701',track:'one',branch:'t1',home:'dev',tree:main})
  // A plan branch with one source file, written HOURS ago.
  const plan=(name,hours,file='src/'+name+'.ts')=>{ clock=now-hours*HOUR; git('checkout','-q','-b',name,'t1'); commit(file,name) }
  const land=(name,hours,home='t1')=>{ clock=now-hours*HOUR; git('checkout','-q',home); git('merge','-q','--no-ff','-m','land('+name+')',name) }
  return {main,git,put,commit,card,plan,land,at:hours=>{ clock=now-hours*HOUR }}
}
const names=f=>f.waiting.map(w=>w.branch)

test('a finished branch and no join for hours: only joins start; with joins at pace other starts are free',t=>{
  const w=world(t)
  w.plan('p1',10); w.plan('p2',9); w.land('p1',8)
  let f=flow(w.main,{now})
  assert.deepEqual([f.joins.map(j=>j.subject),names(f)],[['land(p1)'],['p2']])
  assert.equal(verdict(f,now).stop,true)
  assert.match(verdict(f,now).text,/^flow: JOIN FIRST\. Start only a join[^\n]*\nflow: 1 joins in 24 h, the last 8\.0 h ago, 1 finished branches wait: p2$/)
  assert.equal(verdict(f,now-6*HOUR).stop,false,'2 hours after a join one waiting branch is no stop')
  for (const n of [3,4,5]) w.plan('p'+n,2)
  assert.equal(verdict(flow(w.main,{now}),now-6.5*HOUR).stop,true,'four waiting stop after an hour')
  w.land('p2',0.5)
  assert.equal(verdict(flow(w.main,{now}),now).stop,false)
})
test('what waits: not a branch in work, not notes only, not an old one, not one whose content is in a home, not a dropped one',t=>{
  const w=world(t)
  w.plan('working',0.2); w.plan('notes',5,'.planning/x.md'); w.plan('old',24*3+5); w.plan('copied',6); w.plan('gone',6); w.plan('real',6)
  w.at(5); w.git('checkout','-q','t1'); w.commit('src/copied.ts','copied')
  w.card({lane:'8',branch:'gone',dropped:'no user can reach it'})
  assert.deepEqual(names(flow(w.main,{now})),['real'])
  assert.deepEqual(names(flow(w.main,{now})),['real'],'the second look reads the kept contents')
})
test('a home that takes in another home is no join; an earlier moment is read from the dates of the commits',t=>{
  const w=world(t)
  w.plan('p1',10); w.land('p1',8); w.plan('p2',7)
  w.at(6); w.git('checkout','-q','dev'); w.commit('src/dev.ts','x'); w.git('checkout','-q','t1'); w.git('merge','-q','--no-ff','-m','sync','dev')
  assert.equal(flow(w.main,{now}).joins.length,1)
  const then=flow(w.main,{now:now-8.5*HOUR,at:true})
  assert.deepEqual([then.joins.length,names(then)],[0,['p1']])
})
test('a lane gets another helper only for a new fact; the same blocker a third time is a decision',t=>{
  const w=world(t)
  w.plan('p1',5); w.card({lane:'31',branch:'p1',owner:'codex-main',blocker:'no late upload mark'})
  const one=factOf(w.main,'31'), start=f=>({...f})
  assert.equal(newFact([],one),'')
  assert.match(newFact([start(one)],factOf(w.main,'31')),/^nothing new since its last helper/)
  w.git('checkout','-q','p1'); w.commit('src/p1.ts','more')
  const two=factOf(w.main,'31')
  assert.equal(newFact([start(one)],two),'','a commit is a new fact')
  w.put('.deploy-temp/heavy-completions/a.gate.json',JSON.stringify({lane:'31',code:1}))
  const three=factOf(w.main,'31')
  assert.equal(newFact([start(two)],three),'','a test receipt too, red or green')
  assert.match(newFact([start(one),start(two)],three),/^the same blocker a third time \(no late upload mark\)/)
  assert.equal(newFact([start(one),start(two)],{...three,blocker:''}),'')
  assert.deepEqual(owners(w.main,[{branch:'p1'}]),['31'],'a coordinator is no owner')
})
test('the command: a join always starts, a plan is refused while joins stand still',t=>{
  const w=world(t), run=(...args)=>spawnSync(process.execPath,['--no-warnings',fileURLToPath(new URL('./flow.mjs',import.meta.url)),...args],{cwd:w.main,encoding:'utf8',windowsHide:true})
  w.plan('p1',5); w.card({lane:'31',branch:'p1',owner:'exec31'})
  const at='--at='+new Date(now).toISOString()
  assert.equal(run('--line',at).status,1)
  assert.equal(run('--start=join','--plan=31',at).status,0)
  const no=run('--start=review','--plan=31',at)
  assert.deepEqual([no.status,/^START REFUSED: flow: JOIN FIRST/.test(no.stdout)],[1,true])
  assert.equal(run('--start').status,2)
})

test('the tick wakes the session once for JOIN FIRST, not at every changed count',()=>{
  const setup={wake:['flow: JOIN FIRST'],ignore:[],seenHours:6,maxQuietMinutes:240}, state={}, now=Date.now()
  const text=(n,h)=>verdict({joins:[{t:now-h*3600000}],waiting:Array.from({length:n},(_,i)=>({branch:'b'+i}))},now).text.split('\n')
  assert.deepEqual([[12,4],[13,4.5],[9,5]].map(([n,h],i)=>decide(text(n,h),state,now+i*1800000,setup).wake),[true,false,false])
  assert.equal(decide(text(0,9),state,now+4*1800000,setup).wake,false)
})
