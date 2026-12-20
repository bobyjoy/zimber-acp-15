'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { supported, stageKey, startCheck, reuseCheck, certifyCheck } = require('./heavy-evidence.cjs')

function fixture(t, mode='types', lane='626') {
  const cwd = fs.mkdtempSync(path.join(tmpdir(),'acp-evidence-'))
  t.after(()=>{ if (path.dirname(cwd)===path.resolve(tmpdir())) fs.rmSync(cwd,{recursive:true,force:true}) })
  const evidence = path.join(cwd,'.deploy-temp','original')
  fs.mkdirSync(evidence,{recursive:true})
  const id = randomUUID()
  const job = { cwd, evidence, id, label:[lane,mode,'a'.repeat(10),id.slice(0,8)].join('-'), lane, app:'3626', mode, checkKey:'first',
    checkBuild:{ reusedFrom:'build', buildId:'compiled' }, head:'a'.repeat(40) }
  if (mode==='walk') job.extra='scripts/e2e-autotest/walk-overview.mjs'
  job.command = ['bash',...require('./heavy-detached.cjs').command(job)]
  const save = (name,data)=>fs.writeFileSync(path.join(evidence,name),typeof data==='string'?data:JSON.stringify(data))
  const startedAt = new Date(10), endedAt = new Date(20)
  const result = { ...job, code:0, shellCode:0, outcome:'passed', startedAt, endedAt, reusedFrom:'build',
    peak:{ label:job.label, bytes:10, stopped:false }, resumeOwed:false,
    gate:{ label:job.label, type:mode==='types'?'build-types':'signed-in-walk:next-start', code:0, startedAt, endedAt } }
  save('run.json',job)
  save('result.json',result)
  save('owner.json',{id})
  save('admission.log','exit 0\n')
  save('heavy.log','[types-diagnostics] {"inputs":10,"files":15}\n{"version":"5.9.3","result":{"inputFilesCount":10,"totalFilesCount":15}}\n')
  startCheck(job)
  return { job, result, save }
}

test('only an original profiled full type check can be counted, with guard and original files intact',t=>{
  const { job, result, save } = fixture(t)
  assert.equal(reuseCheck(job),null)
  assert.equal(certifyCheck(job),true)
  assert.deepEqual(reuseCheck(job),{id:job.id,evidence:job.evidence})
  assert.equal(reuseCheck({...job,checkKey:'other'}),null)
  assert.equal(reuseCheck({...job,command:[...job.command,'--dry']}),null)
  save('heavy.log','[types-diagnostics] {"inputs":10,"files":15}')
  assert.equal(reuseCheck(job),null)
  startCheck(job)
  assert.equal(certifyCheck(job),false)
  save('heavy.log','[types-diagnostics] {"inputs":10,"files":15}\n{"version":"5.9.3","result":{"inputFilesCount":10,"totalFilesCount":15}}')
  for (const bad of [{mode:'walk-build'},{code:1},{outcome:'failed'},{resumeOwed:true},{gate:null},
    {reusedCheck:{id:'other'}},{peak:{...result.peak,stopped:true}},{reusedFrom:'other'}]) {
    save('result.json',{...result,...bad})
    assert.equal(certifyCheck(job),false)
  }
  save('result.json',result)
  startCheck({...job,id:randomUUID()})
  assert.equal(certifyCheck(job),false)
  assert.equal(reuseCheck(job),null)
})

test('a part check keeps its own pointer and never replaces or stands for the whole check',t=>{
  const { job } = fixture(t)
  assert.equal(certifyCheck(job),true)
  const part = {...job,part:'2/3',id:randomUUID(),checkKey:'part'}
  part.command = ['bash',...require('./heavy-detached.cjs').command(part)]
  startCheck(part)
  assert.ok(fs.existsSync(path.join(job.cwd,'.deploy-temp','acp-626-types-part2of3.jsonl')))
  assert.deepEqual(reuseCheck(job),{id:job.id,evidence:job.evidence})
  assert.equal(reuseCheck({...part,id:job.id,evidence:job.evidence}),null)
})

test('a dry login or a single screen cannot count for a signed-in changed-screen walk',t=>{
  const {job,save} = fixture(t,'walk')
  for (const extra of ['scripts/dry.mjs','scripts/e2e-autotest/walk-feature-pair.mjs','scripts/e2e-autotest/walk-feature-phone.mjs'])
    assert.equal(supported({...job,lane:'617',extra}),false)
  save('walk.ok',job.id)
  save('walk.stdin','node '+job.extra+' </dev/null')
  save('seed.log','signed in on local yes')
  assert.equal(certifyCheck(job),false)
  save('steps.jsonl',JSON.stringify({head:job.head,build:'compiled'})+'\n{"step":"ports released"}\n')
  save('dev-after.json',{mode:'dev',function_count:98})
  save('apps-after.json',{data:{apps:[{functionCount:98,connected:true,url:'http://localhost:3626/api/inngest'}]}})
  save('teardown.json',[])
  const device = {completed:true,passed:true,first:{passed:true},network:{passed:true},errors:[],reads:[1,2],playback:{time:2}}
  for (const name of ['desktop','phone']) {
    save(name+'-requests.json',[1,2])
    for (const screen of ['preview','expanded','playing','refreshed']) save(name+'-'+screen+'.png','capture')
  }
  save('overview.json',{desktop:device})
  assert.equal(certifyCheck(job),false)
  save('overview.json',{desktop:device,phone:device})
  assert.equal(certifyCheck(job),true)
  assert.equal(reuseCheck(job).id,job.id)
  save('phone-playing.png','changed')
  assert.equal(reuseCheck(job),null)
})

test('full side project A requires both devices, successful playback and exactly the documented library failures',t=>{
  const {job,save} = fixture(t,'walk','617')
  job.extra='scripts/e2e-autotest/walk-feature.mjs'
  save('run.json',job)
  startCheck(job)
  save('walk.ok',job.id)
  save('walk.stdin','node '+job.extra+' </dev/null')
  save('seed.log','signed in on local yes')
  const devices=['desktop','phone']
  const steps=[{step:'starting',head:job.head,serverHead:job.head,build:'compiled',phoneOnly:false,canvasOnly:false},
    ...devices.flatMap(device=>[{step:device+'-create-flow',width:390},...Array(6).fill({step:'complete',device})]),
    {step:'screens complete',failures:0,captures:2},{step:'ports released'}]
  save('steps.jsonl',steps.map(row=>JSON.stringify(row)).join('\n'))
  save('dev-after.json',{mode:'dev',function_count:98})
  save('apps-after.json',{data:{apps:[{functionCount:98,connected:true,url:'http://localhost:3626/api/inngest'}]}})
  save('teardown.json',[])
  for (const device of devices) save(device+'-create-flow.png','capture')
  save('coverage.json',{})
  save('errors.json',devices.map(device=>({device,library:true})))
  save('verdict.json',{failures:devices.map((_,id)=>({id,reason:'HTTP 503'}))})
  save('requests.json',devices.map((device,id)=>({device,id,visit:device+'-create',library:true,method:'GET',
    status:503,finished:true,unavailable:true,noticeVisible:true})))
  save('playback.json',{issues:['failure']})
  assert.equal(certifyCheck(job),false)
  save('playback.json',{issues:[]})
  assert.equal(certifyCheck(job),true)
  assert.equal(reuseCheck(job).id,job.id)
  save('errors.json',[])
  assert.equal(reuseCheck(job),null)
})

test('type key includes all tracked text, generated roots, runtime, environment, command and build',t=>{
  const {job} = fixture(t)
  const {cwd} = job
  const git = (...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Test',
    '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()
  const write = (name,data)=>{
    const file=path.join(cwd,name)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,data)
  }
  git('init','-q','-b','dev')
  for (const file of ['node_modules/.package-lock.json','node_modules/next/package.json','node_modules/typescript/lib/typescript.js',
    'node_modules/next/dist/lib/typescript/runTypeCheck.js','.next/types/validator.ts','.planning/plan.md']) write(file,'initial')
  git('add','--','.planning/plan.md')
  git('commit','-qm','base')
  const key = (env={},build=job.checkBuild,command=[process.execPath])=>stageKey(job,git('rev-parse','HEAD'),env,build,command)
  const first = key()
  assert.match(first,/^[0-9a-f]{64}$/)
  assert.equal(key({ACP_WALK_EVIDENCE:'other'}),first)
  assert.notEqual(key({SECRET:'new'}),first)
  assert.notEqual(key({},{buildId:'new'}),first)
  assert.notEqual(key({},job.checkBuild,[process.execPath,'changed']),first)
  write('.planning/plan.md','changed')
  git('commit','-qm','changed','--','.planning/plan.md')
  const second=key()
  assert.notEqual(second,first)
  write('.next/dev/types/extra.ts','new')
  assert.notEqual(key(),second)
  write('unknown.xyz','?')
  assert.equal(key(),null)
})

test('types key ignores Next standard next-env.d.ts forms only; walk and other content stay keyed',t=>{
  const mk = mode=>{
    const {job} = fixture(t,mode)
    const {cwd} = job
    const git = (...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Test',
      '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()
    const write = (name,data)=>{
      const file=path.join(cwd,name)
      fs.mkdirSync(path.dirname(file),{recursive:true})
      fs.writeFileSync(file,data)
    }
    git('init','-q','-b','dev')
    for (const file of ['node_modules/.package-lock.json','node_modules/next/package.json','node_modules/typescript/lib/typescript.js',
      'node_modules/next/dist/lib/typescript/runTypeCheck.js','.planning/plan.md']) write(file,'initial')
    git('add','--','.planning/plan.md')
    git('commit','-qm','base')
    return { write, key:()=>stageKey(job,git('rev-parse','HEAD'),{},job.checkBuild,[process.execPath]), rm:name=>fs.rmSync(path.join(cwd,name)) }
  }
  const ref = '/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n'
  const forms = [ref, ref.replace(/\n/g,'\r\n'),
    ref+'import "./.next/types/routes.d.ts";\n\n// NOTE: This file should not be edited\n// see https://nextjs.org/docs/app/api-reference/config/typescript for more information.\n',
    ref+'/// <reference types="next/navigation-types/compat/navigation" />\nimport "./.next/dev/types/routes.d.ts";\n']
  const types = mk('types')
  const absent = types.key()
  assert.match(absent,/^[0-9a-f]{64}$/)
  for (const form of forms) { types.write('next-env.d.ts',form); assert.equal(types.key(),absent,form) }
  for (const bad of [ref+'declare const x: number\n', ref+'import "./other.d.ts";\n', ref+ref, '/// <reference types="node" />\n',
    ref+'import "./.next/types/routes.d.ts";\nimport "./.next/dev/types/routes.d.ts";\n', '']) {
    types.write('next-env.d.ts',bad); assert.notEqual(types.key(),absent,bad)
  }
  // Walk mode keeps the bytes (its key needs the repo's .env.local, so it is only checked where that file exists).
  if (fs.existsSync(path.resolve(__dirname,'../../.env.local'))) {
    const walk = mk('walk')
    const wAbsent = walk.key()
    walk.write('next-env.d.ts',forms[0])
    const w1 = walk.key()
    assert.notEqual(w1,wAbsent)
    walk.write('next-env.d.ts',forms[1])
    assert.notEqual(walk.key(),w1)
  }
})
