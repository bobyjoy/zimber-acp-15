import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {appendFileSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {certify,inputKey} from './sweep-green.mjs'
import {mergeScope, decide, splitPlan, catchup, originalQueue, runnerInputs, recordsAbove, sinceScope, parseArgs,
  trainScope, remainingGates} from './sweep-catchup.mjs'
import {broadInput} from './sweep-readers.mjs'
import {frameworkFile} from './layout.mjs'

const lane='626',name='small',type='test:small',config='vitest.small.config.ts',path='src/lib/unit.test.ts'
const cmd={name,type,config,id:name,seconds:10}
const invocationOf=c=>(id,base)=>['bash','gate',lane+'-'+c.name+'-'+id,'npm.cmd',base]
const invocation=invocationOf(cmd)
const plan={sets:[{id:name,mainPcSeconds:10},{id:'remote',secondPcSeconds:4},{id:'blueprints',mainPcSeconds:20}]}
// A second main PC group that reads nothing of the first: its own config, test and source.
const other={name:'other',type:'test:other',config:'vitest.other.config.ts',id:'other',seconds:10},otherTest='src/other/other.test.ts'
function fixture(t,{worktree=false,extra={},sourceText,second=false,mergeDate}={}) {
  const tmp=realpathSync.native(tmpdir()), cwd=mkdtempSync(join(tmp,'acp-catchup-'))
  t.after(()=>{if (dirname(cwd)===tmp&&realpathSync.native(cwd)===cwd) rmSync(cwd,{recursive:true})})
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Test',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()
  function write(p,s) {mkdirSync(dirname(join(cwd,p)),{recursive:true});writeFileSync(join(cwd,p),s)}
  function commit(message,...paths) {
    git('add','--',...paths)
    git('commit','-qm',message)
    return git('rev-parse','HEAD')
  }
  git('init','-q','-b','dev')
  const initial={
    '.gitignore':'node_modules/\n.deploy-temp/\n',
    [config]:"import {defineConfig} from 'vitest/config'; export default defineConfig({test:{environment:'node',include:['src/lib/**/*.test.ts']}})",
    [path]:"import './leaf'",
    'src/lib/leaf.ts':sourceText??'export const value = 42',
    'src/move.ts':'export const moved = 0',
    'src/gone.ts':'export const gone = 0',
    'src/peer/shared.ts':'export const shared = 0',
    ...second?{[other.config]:"import {defineConfig} from 'vitest/config'; export default defineConfig({test:{environment:'node',include:['src/other/**/*.test.ts']}})",
      [otherTest]:"import './thing'",'src/other/thing.ts':'export const thing = 1'}:{}
  }
  for (const [file,s] of Object.entries(initial)) write(file,s)
  function checkout(sha) {
    const dir=worktree?join(cwd,'.deploy-temp','sweep-'+sha.slice(0,12)):cwd
    if (worktree) git('worktree','add','-q','--detach',dir,sha)
    mkdirSync(join(dir,'node_modules/vitest'),{recursive:true})
    writeFileSync(join(dir,'node_modules/.package-lock.json'),'{}')
    writeFileSync(join(dir,'node_modules/vitest/vitest.mjs'),'runner')
    return dir
  }
  const base=commit('base',...Object.keys(initial))
  git('switch','-q','-c','branch')
  write('src/peer/shared.ts','export const shared = 1')
  const parent=commit('lane','src/peer/shared.ts')
  const priorCwd=checkout(parent)
  const end=Date.now()-4000
  // One certified green per group, recorded at the evidence SHA as the original runner does.
  function proof(c,testFile) {
    const {name,type}=c,invocation=invocationOf(c)
    const input={cwd:priorCwd,env:{TEST_MODE:'true',PWD:'/a',SHLVL:'2',CLAUDE_PID:'42'},tools:[],definition:[c.id,type,invocation('batch','output')]}
    const key=inputKey({...input,sha:parent})
    assert.ok(key)
    const id=parent.slice(0,10)+'-unit',source='.deploy-temp/'+lane+'-batch-'+id+'/'+name
    const pointer=join(cwd,'.deploy-temp','sweep-'+(worktree?'worktree':'dev')+'-'+lane+'-'+name)
    const command=invocation(id,source),label=command[2]
    const receipt={sha:parent,name,cwd:worktree?priorCwd:undefined,log:source+'.log',command,developmentKey:key,exit:0,passed:1,failed:0,
      skipped:0,success:true,resumeOwed:false,queued:end-3000,start:end-2000,end,
      job:{label,type,code:0,startedAt:new Date(end-2000),endedAt:new Date(end)},peak:{label,bytes:1024,stopped:false}}
    function record(overrides={}) {
      write(source+'-receipt.json',JSON.stringify({...receipt,...overrides}))
      write(source+'.log','Tests 1 passed')
      write(source+'.json',JSON.stringify({success:true,startTime:end-1000,numPassedTests:1,numFailedTests:0,numPendingTests:0,
        numTotalTests:1,numTodoTests:0,numFailedTestSuites:0,numPendingTestSuites:0,numPassedTestSuites:1,numTotalTestSuites:1,
        testResults:[{name:join(priorCwd,testFile),status:'passed',assertionResults:[{status:'passed'}]}]}))
      writeFileSync(pointer,id)
      assert.ok(certify(pointer,cwd,source,{key,name,type,command}))
    }
    record()
    return {input,invocation,pointer,source,receipt,record}
  }
  const proofs={[name]:proof(cmd,path),...second?{[other.name]:proof(other,otherTest)}:{}}
  const {receipt,source,pointer,record}=proofs[name]
  git('switch','-q','dev')
  write('src/lib/reverted.ts','export const temporary = 1')
  commit('temporary','src/lib/reverted.ts')
  git('rm','-q','--','src/lib/reverted.ts')
  git('mv','--','src/move.ts','src/renamed.ts')
  git('rm','-q','--','src/gone.ts')
  write('src/peer/shared.ts','export const shared = 2')
  write('.planning/notes.md','dev')
  for (const [file,s] of Object.entries(extra)) write(file,s)
  const dev=commit('dev','src/peer/shared.ts','.planning/notes.md',...Object.keys(extra))
  git('switch','-q','branch')
  assert.throws(()=>git('merge','--no-ff','--no-commit',dev))
  write('src/peer/shared.ts',git('show',parent+':src/peer/shared.ts'))
  write('src/resolution.ts','export const extra = 1')
  if (mergeDate) process.env.GIT_COMMITTER_DATE=String(mergeDate(end))+' +0000'
  let sha
  try {sha=commit('merge','src/peer/shared.ts','src/resolution.ts')} finally {delete process.env.GIT_COMMITTER_DATE}
  const options={assigned:cwd,cwd:checkout(sha),sha,lane,commands:second?[cmd,other]:[cmd],worktree,
    params:(c=cmd,dir=priorCwd)=>{
      const {input,invocation,pointer}=proofs[c.name]
      return {input:{...input,cwd:dir},invocation,pointer}
    }}
  return {cwd,base,parent,dev,sha,git,options,receipt,source,pointer,record,write,proofs}
}

test('real dev merge includes the incoming side, deleted and renamed paths, ours conflicts and extra resolutions',t=>{
  const {cwd,sha,base,parent,dev,git}=fixture(t)
  const before=git('count-objects','-v')
  const scope=mergeScope(cwd,sha)
  assert.deepEqual([scope.parent,scope.dev,scope.base],[parent,dev,base])
  assert.deepEqual(scope.conflicts,['src/peer/shared.ts'])
  assert.deepEqual(scope.changed.sort(),['.planning/notes.md','src/gone.ts','src/lib/reverted.ts','src/move.ts','src/peer/shared.ts',
    'src/renamed.ts','src/resolution.ts'])
  assert.ok(scope.resolutions.includes('src/resolution.ts'))
  assert.equal(git('count-objects','-v'),before)
  assert.throws(()=>mergeScope(cwd,parent))
  git('branch','-f','dev',parent)
  assert.throws(()=>mergeScope(cwd,sha))
})

// Commit on top of the checked-out catch-up merge, as a lane's card commit does.
function above({git,write},message,files) {
  for (const p of files) write(p,message)
  git('add','--',...files)
  git('commit','-qm',message)
  return git('rev-parse','HEAD')
}

test('record commits above the catch-up merge carry like the bare merge, and their paths join the changed set',t=>{
  const f=fixture(t)
  const bare=decide(f.options)
  assert.equal(bare.groups[0].action,'carry',JSON.stringify(bare))
  above(f,'card',['.planning/phases/x/x-PROGRESS.md'])
  const top=above(f,'lane card',['.planning/workstreams/dev/lanes/626.json'])
  const scope=mergeScope(f.cwd,top)
  assert.deepEqual([scope.sha,scope.merge,scope.parent,scope.dev,scope.base],[top,f.sha,f.parent,f.dev,f.base])
  assert.deepEqual(scope.above,['.planning/phases/x/x-PROGRESS.md','.planning/workstreams/dev/lanes/626.json'])
  for (const field of ['mergedAt','incoming','resolved','conflicts','resolutions']) assert.deepEqual(scope[field],bare.scope[field],field)
  assert.deepEqual(scope.changed,[...bare.scope.changed,...scope.above].sort())
  const carried=decide({...f.options,sha:top})
  const [hit]=carried.groups
  assert.equal(hit.action,'carry',JSON.stringify(carried))
  // The evidence parent and its key stay the merge's first parent; the current key is the tested top tree.
  assert.deepEqual([hit.originalSha,hit.key,hit.source,hit.end],[f.parent,bare.groups[0].key,bare.groups[0].source,bare.groups[0].end])
  assert.notEqual(hit.currentInputKey,bare.groups[0].currentInputKey)
  assert.equal(carried.sha,top)
  // A record path above is narrow: only a group that reads it runs.
  const reads=fixture(t,{sourceText:"import {readFileSync} from 'node:fs'; export const card=readFileSync('.planning/card.md','utf8')"})
  assert.equal(decide(reads.options).groups[0].action,'carry')
  const card=above(reads,'card',['.planning/card.md'])
  assert.match(decide({...reads.options,sha:card}).groups[0].reason,/changed/)
})

test('an app commit, a second merge or a walk past the bound above the catch-up merge refuses',t=>{
  const f=fixture(t)
  const card=above(f,'card',['.planning/card.md'])
  const refuse=(pattern,limit)=>{
    const head=f.git('rev-parse','HEAD')
    assert.throws(()=>mergeScope(f.cwd,head,limit),pattern)
    if (limit===undefined) assert.throws(()=>decide({...f.options,sha:head}),pattern)
  }
  above(f,'code',['src/lib/other.ts'])
  refuse(/only record commits/)
  f.git('reset','-q','--hard',card)
  above(f,'mixed',['.planning/card.md','src/peer/shared.ts'])
  refuse(/only record commits/)
  f.git('reset','-q','--hard',card)
  // Tests are not records, although the app version leaves them out.
  for (const path of ['src/lib/unit.test.ts','src/lib/__tests__/helper.ts','scripts/e2e-autotest/run.mjs','.review-artifacts/x/y.json']) {
    above(f,'test only',[path])
    refuse(/only record commits/)
    f.git('reset','-q','--hard',card)
  }
  // A merge of anything but local dev on top is not the catch-up merge, even when it brings records only.
  f.git('switch','-q','-c','side',f.sha)
  above(f,'side record',['.planning/side.md'])
  f.git('switch','-q','branch')
  f.git('merge','-q','--no-ff','-m','side merge','side')
  refuse(/unambiguous catch-up from local dev/)
  above(f,'card on the side merge',['.planning/card.md'])
  refuse(/unambiguous catch-up from local dev/)
  f.git('reset','-q','--hard',card)
  const second=above(f,'second card',['.planning/second.md'])
  assert.equal(recordsAbove,20)
  assert.equal(mergeScope(f.cwd,second,2).merge,f.sha)
  refuse(/within 1 record commits/,1)
  assert.equal(mergeScope(f.cwd,second).merge,f.sha)
})

test('a broad record above the merge, or an all-ours merge under records, still runs everything',t=>{
  const f=fixture(t)
  const card=above(f,'card',['.planning/card.md'])
  for (const path of ['.planning/x.png','Codex out/.gitkeep']) {
    const top=above(f,'broad record',[path])
    const decision=decide({...f.options,sha:top})
    assert.deepEqual(decision.scope.above,['.planning/card.md',path].sort())
    assert.deepEqual([decision.full,decision.groups[0].action],['Unbounded shared input '+path,'run'])
    f.git('reset','-q','--hard',card)
  }
  // Ours won everything: the merge tree is the parent tree.
  f.git('reset','-q','--hard',f.parent)
  f.git('merge','-q','--no-ff','-s','ours','-m','all ours',f.dev)
  const bare=decide({...f.options,sha:f.git('rev-parse','HEAD')})
  assert.deepEqual([bare.scope.resolved,bare.full,bare.groups[0].action],[[],'No net tree change','run'])
  const top=above(f,'card',['.planning/card.md'])
  const records=decide({...f.options,sha:top})
  assert.deepEqual([records.scope.resolved,records.scope.above],[[],['.planning/card.md']])
  assert.deepEqual([records.full,records.groups[0].action],
    ['No net tree change from the catch-up merge, only records above it','run'])
})

test('an exchange packet from dev or above the merge carries unless a test reads it by a literal path',t=>{
  const packet='Claude in/2026-12-18-CODEX-TO-CLAUDE-notice-r01.md',reply='Codex out/2026-12-18/reply-r01.json'
  const f=fixture(t,{extra:{[packet]:'notice'}})
  const bare=decide(f.options)
  assert.ok(bare.scope.incoming.includes(packet))
  assert.deepEqual([bare.full,bare.groups[0].action],['','carry'])
  const top=above(f,'reply',[reply])
  const carried=decide({...f.options,sha:top})
  assert.deepEqual([carried.scope.above,carried.full,carried.groups[0].action],[[reply],'','carry'])
  // A test that reads a packet by its literal path reruns its group.
  const reads=name=>"import {readFileSync} from 'node:fs'; export const text=readFileSync('"+name+"','utf8')"
  const fromDev=fixture(t,{extra:{[packet]:'notice'},sourceText:reads(packet)})
  assert.match(decide(fromDev.options).groups[0].reason,/changed input/)
  const fromAbove=fixture(t,{sourceText:reads(reply)})
  assert.match(decide(fromAbove.options).groups[0].reason,/untracked exchange text/)
  const replied=above(fromAbove,'reply',[reply])
  assert.match(decide({...fromAbove.options,sha:replied}).groups[0].reason,/changed input/)
})

// A lane's own fix after a red round: single-parent commits straight on the green SHA,
// the fixture's evidence parent, instead of the catch-up merge.
function onGreen(f) {
  f.git('reset','-q','--hard',f.parent)
  return {...f.options,since:f.parent}
}
// A commit time whose mergedAt+999 falls after the receipt START and before its END (start=end-2000).
const insideRun=end=>Math.floor((end-1999)/1000)
function dated(end,fn) {
  process.env.GIT_COMMITTER_DATE=insideRun(end)+' +0000'
  try {return fn()} finally {delete process.env.GIT_COMMITTER_DATE}
}
const actions=decision=>decision.groups.map(g=>[g.name,g.action])
const twoSets={sets:[{id:name,mainPcSeconds:10},{id:'other',mainPcSeconds:10},{id:'remote',secondPcSeconds:4}]}

test('--since: a test-only fix keeps the unaffected group and reruns the group that reads it and a failed group',t=>{
  const f=fixture(t,{second:true})
  const since=onGreen(f)
  const fix=above(f,'test fix',[path])
  const d=decide({...since,sha:fix})
  assert.deepEqual([d.full,d.scope.since,d.scope.parent,d.scope.commits,d.scope.changed],['',f.parent,f.parent,[fix],[path]])
  assert.deepEqual(actions(d),[[name,'run'],['other','carry']],JSON.stringify(d))
  assert.equal(d.groups[0].reason,'changed selection')
  const kept=d.groups[1]
  assert.deepEqual([kept.originalSha,kept.key,kept.end],[f.parent,f.proofs.other.receipt.developmentKey,f.proofs.other.receipt.end])
  // A test file needs no build; tsconfig types every .ts file, tests too.
  assert.deepEqual(d.remaining,['signed-in walk','full types'])
  const split=splitPlan({...d,plan:twoSets,commands:f.options.commands})
  assert.deepEqual([split.carry.map(g=>g.name),split.local.sets.map(s=>s.id),split.secondPc],[['other'],[name],['remote']])
  // The failed group: its runner replaced the pointer before the red attempt, so no proof
  // is left at the green SHA. It reruns even when the delta is a record it does not read.
  f.git('reset','-q','--hard',f.parent)
  writeFileSync(f.pointer,f.parent.slice(0,10)+'-retry')
  const card=above(f,'card',['.planning/phases/x/x-PROGRESS.md'])
  const red=decide({...since,sha:card})
  assert.deepEqual([red.full,red.scope.changed,actions(red)],
    ['',['.planning/phases/x/x-PROGRESS.md'],[[name,'run'],['other','carry']]],JSON.stringify(red))
  assert.match(red.groups[0].reason,/No matching original parent proof/)
  assert.deepEqual(red.remaining,['signed-in walk'])
  // Several commits: each one's paths join, a path changed and changed back too.
  const temp=above(f,'temporary',['src/lib/temp.test.ts'])
  f.git('rm','-q','--','src/lib/temp.test.ts')
  f.git('commit','-qm','revert')
  const both=sinceScope(f.cwd,f.git('rev-parse','HEAD'),f.parent)
  assert.deepEqual([both.commits.length,both.commits[1],both.resolved,both.changed],
    [3,temp,['.planning/phases/x/x-PROGRESS.md'],['.planning/phases/x/x-PROGRESS.md','src/lib/temp.test.ts']])
})

test('--since: an app-path fix reruns its readers, the build and the types; an unread one only the build and types',t=>{
  const f=fixture(t,{second:true})
  const since=onGreen(f)
  const fix=above(f,'app fix',['src/lib/leaf.ts'])
  const d=decide({...since,sha:fix})
  assert.deepEqual(actions(d),[[name,'run'],['other','carry']],JSON.stringify(d))
  assert.match(d.groups[0].reason,/changed input/)
  assert.deepEqual(d.remaining,['build','signed-in walk','full types'])
  const dry=catchup({...since,sha:fix,plan:twoSets,verify:()=>{},execute:assert.fail,mode:'--dry'})
  assert.deepEqual([dry.summary.since,dry.summary.carry,dry.summary.run,dry.summary.remaining],
    [f.parent,['other'],[name],['build','signed-in walk','full types']])
  f.git('reset','-q','--hard',f.parent)
  const unread=above(f,'peer fix',['src/peer/shared.ts'])
  const both=decide({...since,sha:unread})
  assert.deepEqual([actions(both),both.remaining],[[[name,'carry'],['other','carry']],['build','signed-in walk','full types']])
})

test('--since: shared tree compares the receipt end, an isolated worktree its start, at the commit time',t=>{
  for (const worktree of [false,true]) {
    const f=fixture(t,{worktree})
    f.git('reset','-q','--hard',f.parent)
    const fix=dated(f.receipt.end,()=>above(f,'card',['.planning/card.md']))
    // The isolated copy holds the tested commit, as the runner's own worktree does.
    if (worktree) execFileSync('git',['checkout','-q','--detach',fix],{cwd:f.options.cwd,windowsHide:true})
    const outcome=decide({...f.options,sha:fix,since:f.parent})
    const group=outcome.groups[0]
    if (worktree) assert.equal(group.action,'carry',JSON.stringify(outcome))
    else {assert.equal(group.action,'run');assert.match(group.reason,/No matching original parent proof/)}
  }
})

test('merge mode: shared tree compares the receipt end, an isolated worktree its start, at the merge time',t=>{
  const shared=fixture(t,{mergeDate:insideRun})
  const refused=decide(shared.options).groups[0]
  assert.equal(refused.action,'run')
  assert.match(refused.reason,/No matching original parent proof/)
  const isolated=fixture(t,{worktree:true,mergeDate:insideRun})
  assert.equal(decide(isolated.options).groups[0].action,'carry')
  // A run that began after the commit is refused in both modes.
  const late=fixture(t,{worktree:true,mergeDate:end=>Math.floor((end-4000)/1000)})
  assert.equal(decide(late.options).groups[0].action,'run')
})

test('--since: a JSON or JavaScript file a test imports asks for full types, a record does not',t=>{
  const f=fixture(t)
  const since=onGreen(f)
  for (const file of ['src/lib/__tests__/fixture.json','src/lib/__tests__/helper.mjs']) {
    f.git('reset','-q','--hard',f.parent)
    const fix=above(f,'data',[file])
    assert.ok(decide({...since,sha:fix}).remaining.includes('full types'),file)
  }
  f.git('reset','-q','--hard',f.parent)
  const card=above(f,'card',['.planning/phases/x/data.json'])
  assert.deepEqual(decide({...since,sha:card}).remaining,['signed-in walk'])
})

test('--since: a merge in the delta refuses, a catch-up takes the merge path',t=>{
  const f=fixture(t)
  // The fixture's head is the catch-up merge on the green SHA.
  assert.throws(()=>decide({...f.options,since:f.parent}),/single-parent commits/)
  const fix=above(f,'fix',[path])
  assert.throws(()=>sinceScope(f.cwd,fix,f.parent),/single-parent commits/)
  // From the merge itself the delta is linear.
  assert.deepEqual(sinceScope(f.cwd,fix,f.sha).commits,[fix])
  // A side branch merged after a fix on the green SHA refuses as well.
  f.git('reset','-q','--hard',f.parent)
  const first=above(f,'fix',[path])
  f.git('switch','-q','-c','side',first)
  above(f,'side',['src/lib/side.test.ts'])
  f.git('switch','-q','branch')
  above(f,'card',['.planning/card.md'])
  f.git('merge','-q','--no-ff','-m','side merge','side')
  assert.throws(()=>decide({...f.options,sha:f.git('rev-parse','HEAD'),since:f.parent}),/single-parent commits/)
  // A merge whose second parent the green SHA already holds still is a merge.
  const empty=f.git('commit-tree',first+'^{tree}','-p',first,'-p',f.base,'-m','empty merge')
  f.git('reset','-q','--hard',empty)
  assert.throws(()=>sinceScope(f.cwd,empty,f.parent),/single-parent commits/)
})

test('--since: the green SHA must be a full commit SHA and a proper ancestor of the checked-out SHA',t=>{
  const f=fixture(t)
  const since=onGreen(f)
  const fix=above(f,'fix',[path])
  assert.deepEqual(sinceScope(f.cwd,fix,f.parent).commits,[fix])
  assert.throws(()=>decide({...since,sha:fix,since:f.dev}),/ancestor/)
  assert.throws(()=>decide({...since,sha:fix,since:fix}),/ancestor/)
  assert.throws(()=>decide({...since,sha:fix,since:'0'.repeat(40)}),/full green SHA/)
  assert.throws(()=>decide({...since,sha:fix,since:f.parent.slice(0,12)}),/full green SHA/)
  assert.throws(()=>decide({...since,sha:f.parent}),/checked-out SHA/)
  // Unrelated history: no merge base at all.
  f.git('switch','-q','--orphan','lonely')
  const lonely=above(f,'lonely',['src/lonely.ts'])
  f.git('switch','-q','branch')
  assert.throws(()=>sinceScope(f.cwd,fix,lonely),/ancestor/)
})

test('--since: an expired receipt, an unbounded path or an untracked file still runs everything',t=>{
  const f=fixture(t,{second:true})
  const since=onGreen(f)
  const fix=above(f,'fix',[path])
  const late=decide({...since,sha:fix,now:f.receipt.end+86400001})
  assert.deepEqual([late.full,actions(late)],['Evidence older than daily sync',[[name,'run'],['other','run']]])
  assert.equal(decide({...since,sha:fix,now:f.receipt.end+86400000}).groups[1].action,'carry')
  writeFileSync(join(f.cwd,'src/lib/untracked.ts'),'export const x = 1')
  const untracked=decide({...since,sha:fix})
  assert.deepEqual([untracked.full,actions(untracked)],['Cannot verify current inputs',[[name,'run'],['other','run']]])
  rmSync(join(f.cwd,'src/lib/untracked.ts'))
  const broad=above(f,'dependency',['package.json'])
  const all=decide({...since,sha:broad})
  assert.deepEqual([all.full,actions(all),all.remaining],
    ['Unbounded shared input package.json',[[name,'run'],['other','run']],['build','signed-in walk','full types']])
})

test('the CLI takes --since with a full green SHA, beside --worktree in either order',()=>{
  const sha='a'.repeat(40),green='b'.repeat(40),base=['--dry','626',sha,'plan.json']
  const plain=parseArgs(base)
  assert.deepEqual([plain.mode,plain.lane,plain.sha,plain.planPath,plain.worktree,plain.since],['--dry','626',sha,'plan.json',false,undefined])
  assert.match(plain.branch,/^626-/)
  assert.deepEqual([parseArgs([...base,'--since',green]).since,parseArgs([...base,'--since',green]).worktree],[green,false])
  for (const extra of [['--worktree','--since',green],['--since',green,'--worktree']])
    assert.deepEqual([parseArgs([...base,...extra]).since,parseArgs([...base,...extra]).worktree],[green,true])
  for (const extra of [['--since'],['--since',green.slice(0,12)],['--since',green,'--since',green],['--worktree','--worktree'],['--other']])
    assert.throws(()=>parseArgs([...base,...extra]),/Expected --dry\|--run/)
  assert.throws(()=>parseArgs(['--dry','999',sha,'plan.json']),/Expected --dry\|--run/)
})

test('worktree evidence requires matching local runtime in both isolated installs',t=>{
  const {options,record}=fixture(t,{worktree:true})
  const outcome=()=>decide(options).groups[0]
  assert.equal(outcome().action,'carry')
  record({cwd:options.cwd})
  assert.equal(outcome().action,'run')
  record()
  writeFileSync(join(options.cwd,'node_modules/.package-lock.json'),'changed')
  assert.match(outcome().reason,/between worktrees/)
})

test('a conflict resolved to ours still reruns a transitive reader and broad reach forces the full sweep',t=>{
  const shared=fixture(t,{sourceText:"import '../peer/shared'"})
  assert.match(decide(shared.options).groups[0].reason,/changed/)
  const broad=fixture(t,{extra:{'tsconfig.json':'{}'}})
  assert.match(decide(broad.options).full,/Unbounded shared input tsconfig.json/)
})

test('only a reviewed scheduler pair can be projected, retaining every other tool and unchanged commands',()=>{
  const path=frameworkFile('heavy-priority.cjs')
  // Synthetic sha256 values; the package ships no reviewed pair, so nothing projects by default.
  const before='a'.repeat(64),after='b'.repeat(64),pins=[{revision:'0123456789',before,after}]
  const entries=[['runner','same'],[path,after],['vitest','fixed']]
  assert.deepEqual(originalQueue(entries,pins),[['runner','same'],[path,before],['vitest','fixed']])
  assert.equal(originalQueue(entries),null)
  assert.equal(entries[1][1],after)
  assert.equal(originalQueue([[path+'-other',after]],pins),null)
  assert.equal(originalQueue([[path,before]],pins),null)
  assert.equal(originalQueue([[path,'unknown']],pins),null)
  const cwd=dirname(path),assigned=cwd,c={...cmd,args:['npm.cmd','run',type,'--']}
  for (const worktree of [true,false]) {
    const {input,invocation,pointer}=runnerInputs({assigned,cwd,lane,env:{},worktree},c)
    assert.ok(input.tools.includes(path))
    assert.deepEqual(input.definition,[name,type,invocation('batch','output')])
    assert.equal(pointer,join(assigned,'.deploy-temp','sweep-'+(worktree?'worktree':'dev')+'-626-small'))
    assert.deepEqual(invocation('id','file').slice(2,7),['626-small-id',...c.args])
    assert.equal(invocation('id','file').at(-1),'--outputFile.json='+
      (worktree?join(assigned,'file.json').replaceAll('\\','/'):'file.json'))
  }
})

test('only an intact, recent original first-parent proof carries, with the original age, key and source',t=>{
  const {options,receipt,source,parent,pointer,record,cwd,write,sha}=fixture(t)
  const decideNow=(extra={})=>decide({...options,...extra})
  const before=readFileSync(pointer,'utf8')
  const assessment=decideNow()
  assert.equal(assessment.sha,sha)
  const [hit]=assessment.groups
  assert.equal(hit.action,'carry',JSON.stringify(assessment))
  assert.equal(hit.originalSha,parent)
  assert.equal(hit.source,source+'-receipt.json')
  assert.equal(hit.end,receipt.end)
  assert.equal(hit.key,receipt.developmentKey)
  assert.equal(readFileSync(pointer,'utf8'),before)
  assert.match(decideNow({now:receipt.end+86400001}).full,/daily/)
  const params=()=>({...options.params(),input:{...options.params().input,env:{TEST_MODE:'different'}}})
  assert.equal(decideNow({params}).groups[0].action,'run')
  appendFileSync(join(cwd,source+'.log'),'tampered')
  assert.equal(decideNow().groups[0].action,'run')
  record({sha:parent.slice(0,10)+'f'.repeat(30)})
  assert.equal(decideNow().groups[0].action,'run')
  record()
  write('node_modules/vitest/vitest.mjs','other')
  assert.equal(decideNow().groups[0].action,'run')
  write('node_modules/vitest/vitest.mjs','runner')
  write('src/lib/leaf.ts','dirty')
  assert.equal(decideNow().groups[0].action,'run')
})

test('a set stays whole, remote assignments stay explicit, a broad change or stale evidence runs all',()=>{
  const commands=[cmd,{id:'blueprints',name:'blueprints'}]
  const groups=[{id:name,name,action:'carry'},{id:'blueprints',name:'blueprints',action:'run'}]
  const split=splitPlan({plan,commands,groups})
  assert.deepEqual(split.local.sets,[plan.sets[2]])
  assert.deepEqual(split.secondPc,['remote'])
  assert.deepEqual(split.carry.map(g=>g.name),[name])
  for (const full of ['broad input','daily sync']) {
    const all=splitPlan({plan,commands,groups,full})
    assert.equal(all.carry.length,0)
    assert.equal(all.local.sets.length,2)
  }
  const pair={sets:[{id:'one+two',mainPcSeconds:10}]}
  assert.equal(splitPlan({plan:pair,commands:['one','two'].map(name=>({id:'one+two',name})),
    groups:[{name:'one',action:'carry'},{name:'two',action:'run'}]}).carry.length,0)
})

test('dry is read-only, real handoff keeps the original runner and withholds proof after pointer drift',t=>{
  const {cwd,options,pointer}=fixture(t)
  const local={sets:[{id:name,mainPcSeconds:10},{id:'blueprints',mainPcSeconds:20}]}
  const args={...options,plan:local,commands:[cmd,{id:'blueprints',name:'blueprints'}],
    verify:()=>{},execute:assert.fail,mode:'--dry'}
  const before=readFileSync(pointer,'utf8')
  const dry=catchup(args)
  assert.equal(dry.exit,0)
  assert.equal(readFileSync(pointer,'utf8'),before)
  let ran=0
  const result=catchup({...args,mode:'--run',execute:path=>{
    ran++
    assert.deepEqual(JSON.parse(readFileSync(path)),{sets:[local.sets[1]]})
    return 0
  }})
  assert.equal(ran,1)
  const proof=JSON.parse(readFileSync(join(result.dir,'result.json')))
  assert.equal(proof.carry[0].originalSha,dry.scope.parent)
  assert.equal(proof.carry[0].source.endsWith('-receipt.json'),true)
  assert.equal(readFileSync(pointer,'utf8'),before)
  assert.throws(()=>catchup({...args,mode:'--run',execute:()=>{
    writeFileSync(pointer,'new-attempt')
    return 0
  }}),/changed/)
})

// the lane's home, the train carry (Decision 8), R7 and R8.
test('c1 a lane whose home is 9902-track-a: the catch-up scope walks the 9902-track-a first parents',t=>{
  const f=fixture(t)
  f.git('branch','9902-track-a',f.dev)
  f.git('branch','-f','dev',f.parent)
  assert.throws(()=>mergeScope(f.cwd,f.sha),/unambiguous catch-up from local dev/)
  assert.throws(()=>decide(f.options),/unambiguous catch-up from local dev/)
  const scope=mergeScope(f.cwd,f.sha,undefined,'9902-track-a')
  assert.deepEqual([scope.parent,scope.dev,scope.base],[f.parent,f.dev,f.base])
  const home=decide({...f.options,home:'9902-track-a'})
  assert.deepEqual([home.full,home.groups[0].action],['','carry'],JSON.stringify(home))
  // The home that does not hold the merged side refuses by its own name.
  f.git('branch','-f','9902-track-a',f.parent)
  assert.throws(()=>mergeScope(f.cwd,f.sha,undefined,'9902-track-a'),/unambiguous catch-up from local 9902-track-a/)
})

// A landing branch (9900-landing) cut from dev with two riding tracks merged --no-ff, oldest first:
// 9901 changed src/peer/a.ts (no group reads it), 9902 changed src/other/thing.ts (group other reads it).
// Each track tree holds its tip, its install and its own green evidence for both groups.
function train(t,{evil=false}={}) {
  const tmp=realpathSync.native(tmpdir()), cwd=mkdtempSync(join(tmp,'acp-train-'))
  t.after(()=>{if (dirname(cwd)===tmp&&realpathSync.native(cwd)===cwd) rmSync(cwd,{recursive:true})})
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Test',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()
  const put=(dir,p,s)=>{mkdirSync(dirname(join(dir,p)),{recursive:true});writeFileSync(join(dir,p),s)}
  function commit(message,files) {
    for (const [p,s] of Object.entries(files)) put(cwd,p,s)
    git('add','--',...Object.keys(files))
    git('commit','-qm',message)
    return git('rev-parse','HEAD')
  }
  const env={TEST_MODE:'true',PWD:'/a',SHLVL:'2'}
  function install(dir) {
    put(dir,'node_modules/.package-lock.json','{}')
    put(dir,'node_modules/vitest/vitest.mjs','runner')
  }
  // One certified green per group in the track's own tree, as the shared-tree runner records it.
  function evidence(tree,id,c,testFile,sha) {
    const invocation=(run,base)=>['bash','gate',id+'-'+c.name+'-'+run,'npm.cmd',base]
    const input={cwd:tree,env,tools:[],definition:[c.id,c.type,invocation('batch','output')]}
    const key=inputKey({...input,sha})
    assert.ok(key)
    const run=sha.slice(0,10)+'-unit',source='.deploy-temp/'+id+'-batch-'+run+'/'+c.name
    const pointer=join(tree,'.deploy-temp','sweep-dev-'+id+'-'+c.name)
    const command=invocation(run,source),label=command[2],end=Date.now()-4000
    const receipt={sha,name:c.name,log:source+'.log',command,developmentKey:key,exit:0,passed:1,failed:0,
      skipped:0,success:true,resumeOwed:false,queued:end-3000,start:end-2000,end,
      job:{label,type:c.type,code:0,startedAt:new Date(end-2000),endedAt:new Date(end)},peak:{label,bytes:1024,stopped:false}}
    function record() {
      put(tree,source+'-receipt.json',JSON.stringify(receipt))
      put(tree,source+'.log','Tests 1 passed')
      put(tree,source+'.json',JSON.stringify({success:true,startTime:end-1000,numPassedTests:1,numFailedTests:0,numPendingTests:0,
        numTotalTests:1,numTodoTests:0,numFailedTestSuites:0,numPendingTestSuites:0,numPassedTestSuites:1,numTotalTestSuites:1,
        testResults:[{name:join(tree,testFile),status:'passed',assertionResults:[{status:'passed'}]}]}))
      writeFileSync(pointer,run)
      assert.ok(certify(pointer,tree,source,{key,name:c.name,type:c.type,command}))
    }
    record()
    return {input,invocation,pointer,receipt,record}
  }
  git('init','-q','-b','dev')
  const base=commit('base',{'.gitignore':'node_modules/\n.deploy-temp/\n',
    [config]:"import {defineConfig} from 'vitest/config'; export default defineConfig({test:{environment:'node',include:['src/lib/**/*.test.ts']}})",
    [path]:"import './leaf'",'src/lib/leaf.ts':'export const value = 42',
    [other.config]:"import {defineConfig} from 'vitest/config'; export default defineConfig({test:{environment:'node',include:['src/other/**/*.test.ts']}})",
    [otherTest]:"import './thing'",'src/other/thing.ts':'export const thing = 1','src/peer/shared.ts':'export const shared = 0'})
  git('switch','-q','-c','9901-a')
  const a=commit('track a',{'src/peer/a.ts':'export const a = 1'})
  git('switch','-q','-c','9902-b',base)
  const b=commit('track b',{'src/other/thing.ts':'export const thing = 2'})
  git('switch','-q','dev')
  const dev=commit('dev',{'.planning/notes.md':'dev'})
  const tracks={}
  for (const [id,branch,sha,at] of [['9901','9901-a',a,'2026-12-10T00:00:00.000Z'],['9902','9902-b',b,'2026-12-17T00:00:00.000Z']]) {
    const tree=join(cwd,'.deploy-temp','tree-'+id)
    git('worktree','add','-q',tree,branch)
    install(tree)
    tracks[id]={lane:id,sha,tree,at,proofs:{[name]:evidence(tree,id,cmd,path,sha),other:evidence(tree,id,other,otherTest,sha)}}
  }
  git('switch','-q','-c','9900-landing')
  git('merge','-q','--no-ff','-m','land a','9901-a')
  if (evil) {
    git('merge','-q','--no-ff','--no-commit','9902-b')
    put(cwd,'src/peer/shared.ts','export const shared = 9')
    git('add','--','src/peer/shared.ts')
    git('commit','-qm','land b, the resolution edits a file neither side changed')
  } else git('merge','-q','--no-ff','-m','land b','9902-b')
  const tip=git('rev-parse','HEAD')
  install(cwd)
  const riding=()=>Object.values(tracks).map(({lane,sha,tree,at})=>({lane,sha,tree,at}))
  const options={assigned:cwd,cwd,sha:tip,lane:'9900',commands:[cmd,other],worktree:false,train:riding(),
    params:(c=cmd,dir=cwd)=>{
      const {input,invocation,pointer}=(Object.values(tracks).find(x=>x.tree===dir)??tracks['9901']).proofs[c.name]
      return {input:{...input,cwd:dir},invocation,pointer}
    }}
  return {cwd,git,commit,base,a,b,dev,tip,tracks,riding,options}
}
const carriedFrom=d=>d.groups.map(g=>[g.name,g.action,g.track??null])

test('c2 --train: a group valid on the oldest riding track carries with that track tree as cwd; a group whose reach meets a file changed after its parent runs',t=>{
  const f=train(t)
  // Track 9902 lost its green for other (its runner replaced the pointer): only 9901 can carry other, and its reach
  // meets src/other/thing.ts, which changed after 9901's parent.
  writeFileSync(f.tracks['9902'].proofs.other.pointer,f.b.slice(0,10)+'-retry')
  const d=decide(f.options)
  assert.deepEqual([d.full,carriedFrom(d)],['',[[name,'carry','9901'],['other','run',null]]],JSON.stringify(d))
  assert.equal(d.groups[0].cwd,f.tracks['9901'].tree)
  assert.deepEqual([d.groups[0].originalSha,d.groups[0].key],[f.a,f.tracks['9901'].proofs[name].receipt.developmentKey])
  assert.match(d.groups[1].reason,/9901: changed input/)
  assert.match(d.groups[1].reason,/9902: No matching original parent proof/)
  assert.deepEqual(d.scope.train.map(x=>[x.lane,x.sha,x.changed]),
    [['9901',f.a,['.planning/notes.md','src/other/thing.ts']],['9902',f.b,['.planning/notes.md','src/peer/a.ts']]])
  assert.deepEqual(d.remaining,['build','signed-in walk','full types'])
  // 9902's green restored: other carries from 9902, whose own change it reads (the track's own merge is not a change after its parent).
  f.tracks['9902'].proofs.other.record()
  const both=decide(f.options)
  assert.deepEqual(carriedFrom(both),[[name,'carry','9901'],['other','carry','9902']],JSON.stringify(both))
  assert.equal(both.groups[1].cwd,f.tracks['9902'].tree)
  // The oldest last landing goes first, whatever order the command names the tracks in.
  assert.deepEqual(carriedFrom(decide({...f.options,train:f.riding().reverse()})),carriedFrom(both))
  const swapped=f.riding().map(x=>({...x,at:x.lane==='9901'?'2026-12-17T00:00:00.000Z':'2026-12-10T00:00:00.000Z'}))
  assert.deepEqual(carriedFrom(decide({...f.options,train:swapped})),[[name,'carry','9902'],['other','carry','9902']])
  // The dry run names the train and carries what decide carries.
  const plan={sets:[{id:name,mainPcSeconds:10},{id:'other',mainPcSeconds:10}]}
  const dry=catchup({...f.options,plan,verify:()=>{},execute:assert.fail,mode:'--dry'})
  assert.deepEqual([dry.summary.train,dry.summary.carry,dry.summary.run],[['9901','9902'],[name,'other'],[]])
})

test('c3 --train: a riding sha that is not an ancestor of the landing tip refuses; the CLI takes --train LANE:FULLSHA,...',t=>{
  const f=train(t)
  const stray=f.git('commit-tree',f.base+'^{tree}','-p',f.base,'-m','stray')
  assert.throws(()=>trainScope(f.cwd,f.tip,stray),/ancestor of the landing tip/)
  assert.throws(()=>trainScope(f.cwd,f.tip,f.tip),/ancestor of the landing tip/)
  assert.throws(()=>decide({...f.options,train:[f.riding()[0],{...f.riding()[1],sha:stray}]}),/ancestor of the landing tip/)
  assert.equal(trainScope(f.cwd,f.tip,f.a).parent,f.a)
  const sha='a'.repeat(40),one='b'.repeat(40),two='c'.repeat(40),base=['--dry','626',sha,'plan.json']
  assert.deepEqual(parseArgs([...base,'--train','9901:'+one+',9902:'+two]).train,[{lane:'9901',sha:one},{lane:'9902',sha:two}])
  assert.equal(parseArgs(base).train,undefined)
  for (const extra of [['--train'],['--train','9901:'+one.slice(0,12)],['--train','9901'],['--train','9901:'+one+','],
    ['--train','9901:'+one,'--train','9902:'+two],['--train','9901:'+one,'--since',two],['--worktree','--train','9901:'+one]])
    assert.throws(()=>parseArgs([...base,...extra]),/Expected --dry\|--run/,extra.join(' '))
})

test('c4 (guard) a record-only exchange commit above a catch-up merge keeps the carry',t=>{
  const f=fixture(t)
  const top=above(f,'packet',['Claude out/2026-12-18/notice-r01.md'])
  const d=decide({...f.options,sha:top})
  assert.deepEqual([d.full,d.groups[0].action],['','carry'],JSON.stringify(d))
})

test('c4 a record-only exchange commit (a Claude out/ .md file) on the landing branch keeps the train carry',t=>{
  const f=train(t)
  const top=f.commit('packet',{'Claude out/2026-12-18/landing-r01.md':'notice'})
  const d=decide({...f.options,sha:top})
  assert.deepEqual([d.full,carriedFrom(d)],['',[[name,'carry','9901'],['other','carry','9902']]],JSON.stringify(d))
  assert.ok(d.scope.train.every(x=>x.changed.includes('Claude out/2026-12-18/landing-r01.md')))
})

test('c5 a landing merge whose resolution edits a file beyond both sides counts that file as changed',t=>{
  const f=train(t,{evil:true})
  for (const parent of [f.a,f.b]) {
    const scope=trainScope(f.cwd,f.tip,parent)
    assert.deepEqual(scope.resolutions,['src/peer/shared.ts'],parent)
    assert.ok(scope.changed.includes('src/peer/shared.ts'),parent)
  }
  // The merge time is the first first-parent commit holding the track: its own merge.
  const at=sha=>Number(f.git('show','-s','--format=%ct',sha))*1000
  assert.equal(trainScope(f.cwd,f.tip,f.a).mergedAt,at(f.tip+'~1'))
  assert.equal(trainScope(f.cwd,f.tip,f.b).mergedAt,at(f.tip))
})

test('c6 a delta of AGENTS.md alone gives no full sweep',t=>{
  const fromDev=fixture(t,{extra:{'AGENTS.md':'rules'}})
  const d=decide(fromDev.options)
  assert.ok(d.scope.changed.includes('AGENTS.md'))
  assert.deepEqual([d.full,d.groups[0].action],['','carry'],JSON.stringify(d))
  const f=fixture(t)
  const top=above(f,'rules',['AGENTS.md'])
  const onTop=decide({...f.options,sha:top})
  assert.deepEqual([onTop.scope.above,onTop.full,onTop.groups[0].action],[['AGENTS.md'],'','carry'])
  // Another case or folder stays broad.
  for (const p of ['agents.md','AGENTS.MD','AGENTS.md.bak']) assert.equal(broadInput(p),true,p)
})

test('c7 a delta of a scripts/framework .sh gives no full sweep, but a group whose test starts a child process still runs',t=>{
  const spawns="import {spawnSync} from 'node:child_process'\nexport const value = String(spawnSync)"
  const f=fixture(t,{second:true,sourceText:spawns,extra:{'scripts/framework/gate-slot.sh':'#!/bin/sh\n'}})
  const d=decide(f.options)
  assert.deepEqual([d.full,actions(d)],['',[[name,'run'],['other','carry']]],JSON.stringify(d))
  assert.match(d.groups[0].reason,/unresolved import/)
  const top=above(f,'runner',['scripts/framework/heavy-run.ps1'])
  assert.deepEqual(actions(decide({...f.options,sha:top})),[[name,'run'],['other','carry']])
  for (const p of ['scripts/framework/gate-slot.sh','scripts/framework/heavy-run.ps1','scripts/framework/sub/x.sh'])
    assert.equal(broadInput(p),false,p)
  for (const p of ['scripts/x.sh','scripts/codex-acp/x.sh','scripts/framework/x.cmd','scripts/framework/x.config.sh',
    'scripts/framework/../x.sh','scripts/framework/x.sh.','service-a/x.sh']) assert.equal(broadInput(p),true,p)
})

test('c8 a group whose test reads AGENTS.md by a literal path reruns when it changes; an untracked one never bounds',t=>{
  const reads=file=>"import {readFileSync} from 'node:fs'\nexport const text = readFileSync('"+file+"','utf8')"
  const f=fixture(t,{second:true,sourceText:reads('AGENTS.md'),extra:{'AGENTS.md':'rules'}})
  const d=decide(f.options)
  assert.deepEqual([d.full,actions(d)],['',[[name,'run'],['other','carry']]],JSON.stringify(d))
  assert.match(d.groups[0].reason,/changed input/)
  const untracked=fixture(t,{second:true,sourceText:reads('AGENTS.md')})
  const u=decide(untracked.options)
  assert.deepEqual(actions(u),[[name,'run'],['other','carry']],JSON.stringify(u))
  assert.match(u.groups[0].reason,/untracked rules text/)
  const script=fixture(t,{second:true,sourceText:reads('scripts/framework/gate-slot.sh'),
    extra:{'scripts/framework/gate-slot.sh':'#!/bin/sh\n'}})
  const s=decide(script.options)
  assert.deepEqual([s.full,actions(s)],['',[[name,'run'],['other','carry']]],JSON.stringify(s))
  assert.match(s.groups[0].reason,/changed input/)
})

test('c9 a since delta adding Claude out/x.ts keeps build and types; an exchange .md does not',t=>{
  const f=fixture(t)
  const since=onGreen(f)
  for (const file of ['Claude out/x.ts','Codex in/a/b.tsx']) {
    f.git('reset','-q','--hard',f.parent)
    const fix=above(f,'typed packet',[file])
    assert.deepEqual(decide({...since,sha:fix}).remaining,['build','signed-in walk','full types'],file)
  }
  f.git('reset','-q','--hard',f.parent)
  const note=above(f,'packet',['Claude out/x.md'])
  assert.deepEqual(decide({...since,sha:note}).remaining,['signed-in walk'])
  assert.deepEqual(remainingGates({since:'x',changed:['Codex out/y.mts']}),['signed-in walk'])
})
