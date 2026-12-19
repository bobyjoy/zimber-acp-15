import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,appendFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {inputKey,keyedEnv,reuse,certify,firstFailure,watchBatch} from './sweep-green.mjs'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(),'acp-sweep-'))
  t.after(()=>{if (dirname(dir)===resolve(tmpdir())) rmSync(dir,{recursive:true,force:true})})
  return dir
}

test('tracked text readers, config, unknowns, local runtime, effective env and exact set are inputs', t=>{
  const cwd = scratch(t)
  const git = (...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Test',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()
  git('init','-q','-b','dev')
  mkdirSync(join(cwd,'node_modules/vitest'),{recursive:true})
  const write = (name,data)=>writeFileSync(join(cwd,name),data)
  write('.gitignore','node_modules/\n*.ignored\n')
  write('node_modules/.package-lock.json','{}')
  write('node_modules/vitest/vitest.mjs','runner')
  const opts = {cwd,definition:['test:agent'],env:{SECRET:'private'},tools:[]}
  const key = extras=>inputKey({...opts,...extras})
  let prev
  mkdirSync(join(cwd,'.planning'))
  mkdirSync(join(cwd,'scripts/__tests__'),{recursive:true})
  // Full Blueprints reads every tracked script, including the standalone checker and test.
  for (const name of ['app.ts','reader.test.ts','vitest.agent.config.ts','unknown.xyz','.planning/rules.md',
    'scripts/standalone-check.mts','scripts/__tests__/standalone-check.test.mts']) {
    write(name,'file')
    git('add','--','.gitignore',name)
    git('commit','-q','-m','test')
    opts.sha=git('rev-parse','HEAD')
    const now = key()
    assert.match(now,/^[a-f0-9]{64}$/)
    assert.notEqual(now,prev)
    prev=now
  }
  assert.equal(key(),prev)
  // Checkout 506 keeps this independent npm install record in the project root.
  write('.deploy-temp-npm-ci.log','first install')
  const withLog = key()
  assert.match(withLog,/^[a-f0-9]{64}$/)
  assert.notEqual(withLog,prev)
  write('.deploy-temp-npm-ci.log','second install')
  prev = key()
  assert.match(prev,/^[a-f0-9]{64}$/)
  assert.notEqual(prev,withLog)
  assert.notEqual(key({definition:['test:other']}),prev)
  assert.notEqual(key({env:{SECRET:'different'}}),prev)
  // The shell a chain was started from (its folder, nesting, last command) never voids earlier passes.
  assert.equal(key({env:{SECRET:'private',PWD:'/a',OLDPWD:'/b',_:'/usr/bin/node',SHLVL:'2'}}),prev)
  assert.notEqual(key({env:{SECRET:'private',PWD:'/a',NODE_OPTIONS:'--x'}}),prev)
  // Session ids, pids and tokens of the editor and agent: a changed value never voids a pass, a name that appears or goes does.
  const session=key({env:{SECRET:'private',CLAUDE_CODE_SESSION_ID:'a',VSCODE_PID:'1'}})
  assert.equal(key({env:{SECRET:'private',CLAUDE_CODE_SESSION_ID:'b',VSCODE_PID:'2'}}),session)
  assert.notEqual(session,prev)
  assert.notEqual(key({env:{SECRET:'private',CLAUDE_CODE_SESSION_ID:'a'}}),session)
  assert.notEqual(key({env:{SECRET:'private',CLAUDE_CODE_SESSION_ID:'a',VSCODE_PID:'1',VSCODE_IPC_HOOK:'x'}}),session)
  assert.deepEqual(keyedEnv({b:'2',PWD:'/x',Shlvl:'1',CLAUDE_PID:'9',vscode_x:'y',A:'1'}),[['A','1'],['CLAUDE_PID','*'],['b','2'],['vscode_x','*']])
  write('node_modules/vitest/vitest.mjs','changed')
  assert.notEqual(key(),prev)
  write('untracked.ignored','?')
  assert.equal(key(),null)
})

test('original green receipt only, with intact report, counts, command, guard and log',t=>{
  const cwd = scratch(t)
  const pointer = join(cwd,'pointer')
  const id = 'a'.repeat(10)+'-batch'
  const dir = '.deploy-temp/617-batch-'+id
  mkdirSync(join(cwd,dir),{recursive:true})
  const base = dir+'/agent'
  const label = '617-agent-'+id
  const command = ['bash','gate',label,'npm.cmd']
  const type = 'test:agent'
  const args = {lane:'617',name:'agent',key:'key',type,command,invocation:()=>command}
  const receipt = {sha:'a'.repeat(40),name:'agent',log:base+'.log',command,developmentKey:'key',
    exit:0,passed:1,failed:0,skipped:2,success:true,resumeOwed:false,queued:10,start:20,end:40,
    job:{label,type,code:0,startedAt:new Date(20),endedAt:new Date(40)},peak:{label,bytes:100,stopped:false}}
  const file = {name:'agent.test.ts',status:'passed',assertionResults:['passed','skipped','skipped'].map(status=>({status}))}
  const data = {success:true,startTime:21,numPassedTests:1,numFailedTests:0,numPendingTests:2,numTotalTests:3,
    numTodoTests:0,numFailedTestSuites:0,numPendingTestSuites:0,numPassedTestSuites:1,numTotalTestSuites:1,testResults:[file]}
  function record(changes={},report={}) {
    writeFileSync(pointer,id)
    writeFileSync(join(cwd,base+'-receipt.json'),JSON.stringify({...receipt,...changes}))
    writeFileSync(join(cwd,base+'.json'),JSON.stringify({...data,...report}))
    writeFileSync(join(cwd,base+'.log'),'Tests 1 passed')
    return certify(pointer,cwd,base,args)
  }
  const hit = extras=>reuse(pointer,cwd,{...args,...extras})
  assert.equal(hit(),null)
  assert.equal(record(),true)
  assert.deepEqual(hit(),JSON.parse(JSON.stringify(receipt)))
  assert.equal(hit({key:'changed'}),null)
  assert.equal(hit({invocation:()=>[...command,'extra']}),null)
  for (const suffix of ['.log','.json','-receipt.json']) {
    record()
    appendFileSync(join(cwd,base+suffix),' ')
    assert.equal(hit(),null)
  }
  for (const bad of [{exit:1},{success:false},{resumeOwed:true},{peak:null},{job:null},{failed:1},{passed:0}]) {
    assert.equal(record(bad),false)
    assert.equal(hit(),null)
  }
  assert.equal(record({},{numFailedTestSuites:1}),false)
  assert.equal(record({},{numPassedTests:3}),false)
  assert.equal(record({},{numPendingTestSuites:1}),false)
  for (const status of ['pending','failed','todo',undefined])
    assert.equal(record({},{testResults:[{...file,assertionResults:[{status},...file.assertionResults.slice(1)]}]}),false)
  assert.equal(record({},{testResults:[{...file,assertionResults:file.assertionResults.slice(1)}]}),false)
  record()
  writeFileSync(pointer,'bad')
  assert.equal(hit(),null)
})

test('first failure retains spacing and hides credentials',()=>{
  assert.equal(firstFailure('ok\n  FAIL  tests/a.test.ts\nError: second',{}),'  FAIL  tests/a.test.ts')
  assert.equal(firstFailure('Error: value example123 Bearer private', {API_KEY:'example123'}),
    'Error: value [redacted] [redacted]')
})

test('observer returns the batch exit and stops waiting at the measured deadline',async t=>{
  const dir=scratch(t)
  const save = row=>writeFileSync(join(dir,'progress.json'),JSON.stringify(row))
  save({exit:1})
  assert.equal(await watchBatch(dir),1)
  save({deadline:Date.now()+25})
  await assert.rejects(watchBatch(dir),/overdue/)
})
