import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {appendFileSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {certify,inputKey} from './sweep-green.mjs'
import {mergeScope, decide, splitPlan, catchup, originalQueue, runnerInputs} from './sweep-catchup.mjs'
import {frameworkFile} from './layout.mjs'

const lane='626',name='small',type='test:small',config='vitest.small.config.ts',path='src/lib/unit.test.ts'
const cmd={name,type,config,id:name,seconds:10}
const invocation=(id,base)=>['bash','gate',lane+'-'+name+'-'+id,'npm.cmd',base]
const plan={sets:[{id:name,mainPcSeconds:10},{id:'remote',secondPcSeconds:4},{id:'blueprints',mainPcSeconds:20}]}
function fixture(t,{worktree=false,extra={},sourceText}={}) {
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
    'src/peer/shared.ts':'export const shared = 0'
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
  const input={cwd:priorCwd,env:{TEST_MODE:'true'},tools:[],definition:[cmd.id,type,invocation('batch','output')]}
  const key=inputKey({...input,sha:parent})
  assert.ok(key)
  const id=parent.slice(0,10)+'-unit',source='.deploy-temp/'+lane+'-batch-'+id+'/'+name
  const pointer=join(cwd,'.deploy-temp','sweep-'+(worktree?'worktree':'dev')+'-'+lane+'-'+name)
  const command=invocation(id,source),label=command[2],end=Date.now()-4000
  const receipt={sha:parent,name,cwd:worktree?priorCwd:undefined,log:source+'.log',command,developmentKey:key,exit:0,passed:1,failed:0,
    skipped:0,success:true,resumeOwed:false,queued:end-3000,start:end-2000,end,
    job:{label,type,code:0,startedAt:new Date(end-2000),endedAt:new Date(end)},peak:{label,bytes:1024,stopped:false}}
  function record(overrides={}) {
    write(source+'-receipt.json',JSON.stringify({...receipt,...overrides}))
    write(source+'.log','Tests 1 passed')
    write(source+'.json',JSON.stringify({success:true,startTime:end-1000,numPassedTests:1,numFailedTests:0,numPendingTests:0,
      numTotalTests:1,numTodoTests:0,numFailedTestSuites:0,numPendingTestSuites:0,numPassedTestSuites:1,numTotalTestSuites:1,
      testResults:[{name:join(priorCwd,path),status:'passed',assertionResults:[{status:'passed'}]}]}))
    writeFileSync(pointer,id)
    assert.ok(certify(pointer,cwd,source,{key,name,type,command}))
  }
  record()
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
  const sha=commit('merge','src/peer/shared.ts','src/resolution.ts')
  const options={assigned:cwd,cwd:checkout(sha),sha,lane,commands:[cmd],worktree,
    params:(_,dir=priorCwd)=>({input:{...input,cwd:dir},invocation,pointer})}
  return {cwd,base,parent,dev,sha,git,options,receipt,source,pointer,record,write}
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
