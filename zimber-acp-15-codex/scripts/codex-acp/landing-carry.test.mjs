import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {frameworkFile} from './layout.mjs'
import {reachContext,readAt} from './sweep-readers.mjs'

// The settings of a made-up project; landing-carry.mjs reads them when it loads.
const SET={sweep:['bug-fixes'],always:['scripts/__tests__/e2e-rows.test.mjs'],portions:['drawing'],packages:[
  {dir:'service-a',atOnce:2,files:['docs/reference/detector-report.md'],folders:['fixtures/pages/']},
  {dir:'service-a/video',each:6,files:['src/lib/video/free/fallback.ts','src/lib/video/free/data.ts','src/lib/video/free/carry.ts','src/lib/video/free/fallback-character.ts','src/lib/video/character/sheet.ts','src/lib/video/character/svg.ts'],
    text:['src/lib/video/pipeline/scene.ts'],folders:['service-a/','src/lib/video/character/__tests__/fixtures/']}]}
process.env.ACP_LANDING_CARRY=JSON.stringify(SET)
const {LIST_CAP,commandOf,envKey,groupsOf,judge,landingCarry,main,readState,stateFile,stateFor,writeState,portions,redNodeFiles}=await import('./landing-carry.mjs')

const {jobType,partOf}=createRequire(import.meta.url)(frameworkFile('heavy-memory.cjs'))
const {soloCapacity}=createRequire(import.meta.url)(frameworkFile('heavy-run.cjs'))
const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const DAY=24*3600000
const ALONE={main:'C:/main-repo',parent:'C:/lanes',fullTypes:[],suite:['799'],walkBuild:false}
const config=glob=>"import {defineConfig} from 'vitest/config'\n"+
  "export default defineConfig({test:{environment:'node',include:['"+glob+"']}})\n"
const plain='export const x=1\n'
const FREE=SET.packages[1].files, ADA='src/lib/video/character/__tests__/fixtures/ada.svg'

// A throwaway landing tree and a gate that only writes the reports. bad: files or packages that fail; code: per job name.
function world(t,extra={}) {
  const tree=mkdtempSync(join(tmpdir(),'acp carry '))
  t.after(()=>rmSync(tree,{recursive:true,force:true}))
  const git=(...a)=>execFileSync('git',['-c','core.hooksPath=none','-c','user.name=F','-c','user.email=f@example.invalid','-c','core.autocrlf=false',...a],
    {cwd:tree,encoding:'utf8',windowsHide:true}).trim()
  const put=(file,text)=>{ mkdirSync(dirname(join(tree,file)),{recursive:true}); writeFileSync(join(tree,file),text) }
  const commit=files=>{
    for (const [file,text] of Object.entries(files)) text===null ? rmSync(join(tree,file)) : put(file,text)
    git('add','-A'); git('commit','-qm','x','--allow-empty')
    return git('rev-parse','HEAD')
  }
  git('init','-q','-b','landing')
  const first=commit({'.gitignore':'.deploy-temp/\nnode_modules/\n',
    'package.json':JSON.stringify({scripts:{'test:a':'vitest run --config vitest.a.config.ts','test:b':'vitest run --config vitest.b.config.ts',
      'test:dyn':'vitest run --config vitest.dyn.config.ts'}}),
    'vitest.a.config.ts':config('src/a/*.test.ts'),'vitest.b.config.ts':config('src/b/*.test.ts'),
    'vitest.dyn.config.ts':"export {default} from './x'\n",'vitest.side.config.ts':config('src/side/*.test.ts'),
    'src/a/one.test.ts':"import './one'\n",'src/a/one.ts':plain,'src/a/two.test.ts':"import './two'\n",'src/a/two.ts':plain,
    'src/a/three.test.ts':plain,
    'src/b/spawn.test.ts':"import './run'\n",'src/b/run.ts':"import {spawn} from 'node:child_process'\nvoid spawn\n",
    'src/b/alias.test.ts':"import './alias'\n",'src/b/alias.ts':"import {readFileSync as r} from 'node:fs'\nr('data/x.txt')\n",
    'src/b/bundle.test.ts':"import './bundle'\n",'src/b/bundle.ts':"import {build} from 'esbuild'\nvoid build\n",
    'src/b/types.test.ts':"import ts from 'typescript'\nts.createProgram([],{})\n",
    'src/b/sys.test.ts':"import ts from 'typescript'\nvoid ts.sys\n",'src/b/pure.test.ts':plain,'src/b/read.test.ts':"import {readFileSync} from 'node:fs'\nreadFileSync('data/x.txt')\n",
    'data/x.txt':'1','data/y.txt':'1','src/side/s.test.ts':plain,
    'scripts/__tests__/e2e-rows.test.mjs':plain,
    'service-a/package.json':'{}','service-a/server.mjs':plain,'service-a/video/package.json':'{}','service-a/video/m.mjs':plain,
    ...Object.fromEntries(FREE.map(f=>[f,f.endsWith('fallback.ts') ? "import './words'\n" : plain])),
    'src/lib/video/free/words.ts':plain,'src/lib/video/free/other.ts':plain,[ADA]:'<svg/>','src/lib/video/pipeline/scene.ts':plain,
    [SET.packages[0].files[0]]:'x',...extra})
  const w={tree,git,commit,put,first,bad:new Set(),code:{},jobs:[],time:Date.parse('2026-12-22T00:00:00Z'),drop:new Set()}
  const all=name=>execFileSync('git',['ls-files','src/'+name+'/*.test.ts'],{cwd:tree,encoding:'utf8'}).trim().split('\n').filter(Boolean)
  w.exec=(command,{log,cwd})=>{
    const label=command[2], name=/-land-[0-9a-f]{10}-(.+?)(?:-2)?$/.exec(label)[1], args=command.slice(3) // -2: the turn at the end of the list
    w.time+=60000
    const forced=w.code[name]
    if (args[1]==='--prefix' || args[1]==='--test') {
      const key=args[1]==='--prefix' ? args[2] : args.at(-1)
      w.jobs.push({name,files:[key],args})
      if (forced) return {status:forced}
      const fail=w.bad.has(key) ? 1 : 0
      writeFileSync(log,'# pass 3\n# fail '+fail+'\n# cancelled 0\n')
      return {status:fail}
    }
    const listed=args.filter(a=>/\.test\.ts$/.test(a)), files=listed.length ? listed : all(name==='dyn' ? 'a' : name)
    w.jobs.push({name,files:listed.length ? listed : ['whole'],args})
    if (forced) return {status:forced}
    const failed=files.filter(f=>w.bad.has(f))
    writeFileSync(join(cwd,args.at(-1).slice('--outputFile.json='.length)),JSON.stringify({success:!failed.length,numPassedTests:files.length-failed.length,
      numFailedTests:failed.length,testResults:files.filter(f=>!w.drop.has(f)).map(f=>({name:join(tree,f).replaceAll('\\','/'),
        status:failed.includes(f) ? 'failed' : 'passed',startTime:0,endTime:120000,assertionResults:[]}))}))
    return {status:failed.length ? 1 : 0}
  }
  w.run=(part='sweep',options={})=>{
    w.jobs=[]; w.lines=[]
    const r=landingCarry({main:'C:/main',tree,lane:'799',tip:git('rev-parse','HEAD'),part,mode:'run',exec:w.exec,now:()=>w.time,env:{},pause:()=>{},
      print:l=>w.lines.push(l),...options})
    w.ran=Object.fromEntries(w.jobs.map(j=>[j.name,j.files]))
    return r
  }
  return w
}

test('rule a: no record, 7 days, --full and another environment run everything; the same tip never runs twice',t=>{
  const w=world(t)
  assert.equal(w.run().code,0)
  assert.deepEqual(w.ran,{a:['whole'],b:['whole'],dyn:['whole']})
  assert.match(w.lines[0],/everything runs, no earlier record/)
  assert.equal(w.run().code,0)
  assert.deepEqual(w.ran,{}) // cannot-judge files and the whole config passed at this very tip
  w.commit({'notes.md':'x'})
  w.run()
  assert.deepEqual(w.ran.a,undefined)
  assert.deepEqual(w.ran.dyn,['whole'])
  // --full at the round's own tip goes on; at any other tip it clears.
  w.commit({'notes.md':'y'})
  w.run('sweep',{full:true})
  assert.deepEqual(w.ran.a,['whole'])
  w.run('sweep',{full:true})
  assert.deepEqual(w.ran,{})
  w.time+=8*DAY
  w.commit({'notes.md':'z'})
  w.run()
  assert.deepEqual(w.ran.a,['whole'])
  assert.match(w.lines[0],/over 7 days/)
  // a changed lock of the installed packages
  w.commit({'notes.md':'q'})
  w.put('node_modules/.package-lock.json','{"new":1}')
  w.run()
  assert.deepEqual(w.ran.a,['whole'])
  assert.match(w.lines[0],/Node, a lock file/)
})
test('rule a: a red in a full round does not start it again at the next tip',t=>{
  const w=world(t)
  w.bad.add('src/a/one.test.ts')
  assert.equal(w.run().code,1)
  w.bad.clear()
  w.commit({'src/a/one.ts':'export const x=2\n'})
  assert.equal(w.run().code,0)
  assert.deepEqual(w.ran.a,['src/a/one.test.ts'])
})
test('stateFor: a time that cannot be read or lies ahead is no proof',()=>{
  const good={version:1,env:'e',fullAt:new Date(DAY).toISOString(),fullTip:'t',files:{},packages:{}}
  assert.equal(stateFor(good,{env:'e',tip:'u',now:2*DAY}).why,'')
  assert.equal(stateFor(good,{env:'e',tip:'u',now:8*DAY}).why,'')
  assert.notEqual(stateFor(good,{env:'e',tip:'u',now:8*DAY+1}).why,'')
  assert.notEqual(stateFor(good,{env:'e',tip:'u',now:0}).why,'')
  assert.notEqual(stateFor({...good,fullAt:'?'},{env:'e',tip:'u',now:2*DAY}).why,'')
  assert.notEqual(stateFor(good,{env:'f',tip:'u',now:2*DAY}).why,'')
  assert.notEqual(stateFor(good,{env:'e',tip:'u',full:true,now:2*DAY}).why,'')
  assert.equal(stateFor(good,{env:'e',tip:'t',full:true,now:2*DAY}).why,'')
  assert.notEqual(envKey(ROOT,'sweep'),envKey(ROOT,'beside'))
})
test('rule b: a changed file, a changed test and a new test run, the rest is carried with its own sha',t=>{
  const w=world(t)
  w.run()
  const second=w.commit({'src/a/one.ts':'export const x=2\n','src/a/three.test.ts':plain+plain.replace('x','y'),'src/a/new.test.ts':plain})
  w.run()
  assert.deepEqual(w.ran.a,['src/a/new.test.ts','src/a/one.test.ts','src/a/three.test.ts'])
  const {state}=w.run(), known=state.files['vitest.a.config.ts']
  assert.equal(known['src/a/two.test.ts'],w.first)
  assert.equal(known['src/a/one.test.ts'],second)
  // a deleted import target still selects its test; a sha git no longer has proves nothing
  state.files['vitest.a.config.ts']['src/a/three.test.ts']='0'.repeat(40)
  writeState(stateFile(w.tree,'sweep'),state)
  w.commit({'src/a/two.ts':null})
  w.run()
  assert.deepEqual(w.ran.a,['src/a/three.test.ts','src/a/two.test.ts'])
})
test('rule b: the older pass need not be an ancestor (the branch is cut anew after a drop)',t=>{
  const w=world(t)
  w.git('checkout','-qb','with-track')
  w.commit({'src/a/one.ts':'export const x=9\n'})
  w.run()
  w.git('checkout','-qb','anew',w.first)
  w.commit({'src/a/two.ts':'export const x=8\n'})
  w.run()
  assert.deepEqual(w.ran.a,['src/a/one.test.ts','src/a/two.test.ts'])
})
test('rule b: a changed config runs its group, a changed package.json runs all',t=>{
  const w=world(t)
  w.run()
  w.commit({'vitest.a.config.ts':config('src/a/*.test.ts')+'// changed\n'})
  w.run()
  assert.deepEqual(w.ran.a,['whole'])
  assert.ok(!w.ran.b.includes('src/b/pure.test.ts'))
  w.commit({'package.json':JSON.stringify({...JSON.parse(readAt(reachContext(w.tree),['package.json']).get('package.json')),private:true})})
  w.run()
  assert.deepEqual([w.ran.a,w.ran.b],[['whole'],['whole']])
})
test('rule c: a child process, an uncertain fs use, a bundler and the compiler make a test run at every new tip',t=>{
  const w=world(t)
  w.run()
  w.commit({'notes.md':'x'}) // a record-only change is judged like any other
  w.run()
  assert.deepEqual(w.ran.b,['alias','bundle','spawn','sys','types'].map(n=>'src/b/'+n+'.test.ts'))
  w.commit({'data/y.txt':'2'})
  w.run()
  assert.ok(!w.ran.b.includes('src/b/read.test.ts'))
  w.commit({'data/x.txt':'2'})
  w.run()
  assert.ok(w.ran.b.includes('src/b/read.test.ts'))
  assert.match(w.lines.find(l=>l.startsWith('b: ')),/cannot-judge 5 \(/)
})
test('rule d: a package runs for its own tree, its declared outside files, what those reach, and the root manifests',t=>{
  const w=world(t), pkgs=()=>w.jobs.filter(j=>j.name.startsWith('pkg-')).map(j=>j.name)
  assert.equal(w.run('beside').code,0)
  assert.deepEqual(pkgs(),['pkg-service-a','pkg-video'])
  const at=files=>{ w.commit(files); w.run('beside'); return pkgs() }
  assert.deepEqual(at({'src/lib/video/free/other.ts':'export const x=2\n'}),[])
  assert.deepEqual(w.ran['node-e2e-rows'],['scripts/__tests__/e2e-rows.test.mjs']) // always runs
  assert.equal(w.ran.side,undefined)
  assert.deepEqual(at({[ADA]:'<svg id="2"/>'}),['pkg-video'])
  assert.deepEqual(at({'src/lib/video/free/words.ts':'export const x=2\n'}),['pkg-video'])
  assert.deepEqual(at({[FREE[5]]:'export const x=2\n'}),['pkg-video'])
  assert.deepEqual(at({'src/lib/video/pipeline/scene.ts':'export const x=3\n'}),['pkg-video']) // read as text
  assert.deepEqual(at({'service-a/server.mjs':'export const x=2\n'}),['pkg-service-a','pkg-video'])
  assert.deepEqual(at({'service-a/video/m.mjs':'export const x=2\n'}),['pkg-service-a','pkg-video'])
  assert.deepEqual(at({'package-lock.json':'{}'}),['pkg-service-a','pkg-video'])
  assert.deepEqual(at({[SET.packages[0].files[0]]:'y'}),['pkg-service-a'])
  // An outside file whose own reads are known only at run time cannot vouch for the package.
  assert.deepEqual(at({'src/lib/video/free/words.ts':"import {readFileSync} from 'node:fs'\nreadFileSync(process.argv[2])\n"}),['pkg-video'])
  assert.deepEqual(at({'notes.md':'x'}),['pkg-video'])
  assert.equal(judge({tip:'t',since:()=>({index:{}})},{kind:'package',dir:'service-b'},{'service-b':'s'}).why['service-b'],'not a carried package')
})
test('rule e: the total line counts what is carried and the minutes it took last time',t=>{
  const w=world(t)
  w.run()
  w.commit({'src/a/one.ts':'export const x=2\n'})
  assert.match(w.run().total,/^total: run 7 files, carried 4 files, about 8 minutes saved$/)
  assert.ok(w.lines.includes('a: run 1, carried 2, cannot-judge 0'))
  const dry=w.run('sweep',{mode:'dry'})
  assert.equal(dry.code,0)
  assert.deepEqual(w.jobs,[])
})
test('a red file runs again at the next tip while its green neighbours do not, also when it had an older sha',t=>{
  const w=world(t)
  w.run()
  w.commit({'src/a/one.ts':'export const x=2\n','src/a/two.ts':'export const x=2\n'})
  w.bad.add('src/a/one.test.ts')
  assert.equal(w.run().code,1)
  assert.deepEqual(w.ran.a,['src/a/one.test.ts','src/a/two.test.ts'])
  assert.equal(readState(stateFile(w.tree,'sweep')).files['vitest.a.config.ts']['src/a/one.test.ts'],undefined)
  w.commit({'src/a/one.ts':plain}) // back to the text it once passed with: still no proof, it was red since
  w.run()
  assert.deepEqual(w.ran.a,['src/a/one.test.ts'])
  // the package keeps the same rule
  w.bad.clear(); w.run('beside')
  w.commit({'service-a/video/m.mjs':'export const x=2\n'})
  w.bad.add('service-a/video')
  assert.equal(w.run('beside').code,1)
  w.bad.clear()
  w.commit({'service-a/video/m.mjs':plain})
  w.run('beside')
  assert.ok(w.ran['pkg-video'])
})
test('a stop, a missing file or a report that is not green records nothing and exits 2; the same command goes on',t=>{
  const w=world(t)
  w.code={a:125,dyn:75}
  assert.equal(w.run().code,2)
  assert.deepEqual(Object.keys(readState(stateFile(w.tree,'sweep')).files),['vitest.b.config.ts'])
  w.code={}
  w.drop.add('src/a/two.test.ts')
  assert.equal(w.run().code,2)
  assert.deepEqual(w.ran,{a:['whole'],dyn:['whole']}) // b passed at this tip, its cannot-judge files included
  w.drop.clear()
  assert.equal(w.run().code,0)
  assert.deepEqual(w.ran,{a:['whole']})
  w.commit({'service-a/server.mjs':'export const x=3\n'})
  w.code={'pkg-video':1} // exit 1 without test counts: it did not finish
  assert.equal(w.run('beside').code,2)
  assert.equal(readState(stateFile(w.tree,'beside')).packages['service-a/video'],undefined)
})
test('the tree must be the tip, clean and without app credentials, before and after each job',t=>{
  const w=world(t), refused=(re,options)=>{ const r=w.run('sweep',options); assert.equal(r.code,2); assert.match(r.refused,re); assert.deepEqual(w.jobs,[]) }
  refused(/is not/,{tip:'1'.repeat(40)})
  refused(/40-character/,{tip:'abc'})
  refused(/Unsafe/,{env:{NODE_OPTIONS:'--x'}})
  w.put('src/a/one.ts','dirty'); refused(/dirty/)
  w.git('checkout','-q','--','src/a/one.ts')
  w.put('src/a/stray.ts','x'); refused(/untracked script/); rmSync(join(w.tree,'src/a/stray.ts'))
  for (const name of ['.env','.env.local','.env.test','.env.test.local']) {
    writeFileSync(join(w.tree,'.git/info/exclude'),'.env*\n')
    w.put(name,'K=1'); refused(/holds \.env/); rmSync(join(w.tree,name))
  }
  const exec=(command,options)=>{ const r=w.exec(command,options); w.put('src/a/one.ts','moved'); return r }
  assert.equal(w.run('sweep',{exec}).code,2)
  assert.deepEqual(readState(stateFile(w.tree,'sweep')).files,{})
})
test('the gate sees every form as a suite of its own config, never a build; the file list fits one command',()=>{
  const scripts={'test:drawing':'vitest run --config vitest.drawing.config.ts'}, job=(group,verdict,part)=>
    commandOf({main:'C:/m',label:'799-land-0123456789-x',group,verdict,part,out:'.deploy-temp/x.json'}).slice(3)
  const whole={whole:true,run:[]}, some={whole:false,run:['src/lib/build-graph.433.test.ts']}
  const [drawing,fixes,side]=['drawing','bug-fixes','drafts'].map(n=>groupsOf([{name:n,config:'vitest.'+n+'.config.ts'}],scripts)[0])
  assert.deepEqual([drawing.part,fixes.part,side.part],['sweep','sweep','beside'])
  assert.equal(jobType(false,job(drawing,whole,'sweep'),scripts,ROOT),'test:drawing')
  assert.equal(jobType(false,job(fixes,whole,'sweep'),scripts,ROOT),'vitest:bug-fixes')
  assert.equal(jobType(false,job(side,whole,'beside'),scripts,ROOT),'vitest:drafts')
  assert.equal(jobType(false,job({kind:'package',dir:'service-a/video'},whole,'beside'),scripts,ROOT),'npm-test:service-a/video')
  const listed=job(drawing,some,'sweep')
  assert.equal(jobType(false,listed,scripts,ROOT),'suite')
  assert.equal(partOf(listed,scripts).keys[0],'test:drawing@workers1')
  assert.equal(partOf(job(side,some,'beside'),scripts).name,'drafts')
  assert.deepEqual(listed.slice(0,3),['node','node_modules/vitest/vitest.mjs','run'])
  // over the cap, or with a name the shell would expand, the whole group runs
  const f={tip:'t',since:()=>({configs:new Map([['c',{mode:'none'}]])}),blindIn:()=>''}
  const many=Array.from({length:400},(_,i)=>'src/'+'x'.repeat(80)+i+'.test.ts')
  assert.ok(many.join(' ').length>LIST_CAP)
  const known={'src/z.test.ts':'s'}, group=tests=>({kind:'vitest',config:'c',tests})
  assert.deepEqual([judge(f,group([...many,'src/z.test.ts']),known).whole,judge(f,group(['src/[id].test.ts','src/z.test.ts']),known).whole],[true,true])
  assert.deepEqual(judge(f,group(['src/y.test.ts','src/z.test.ts']),known).run,['src/y.test.ts'])
})

test('the whole Scenarios config takes the form the queue admits alone with a 2 GiB reserve, and its report counts (measured: it waited for 11.3 GB)',t=>{
  const script='vitest run --config vitest.scenarios.config.ts'
  const w=world(t,{'package.json':JSON.stringify({scripts:{'test:scenarios':script}}),'vitest.scenarios.config.ts':config('src/bp/*.test.ts'),'src/bp/x.test.ts':plain})
  const seen=[], exec=(command,{cwd})=>{
    const out=command.at(-1).slice('--outputFile.json='.length)
    if (/scenarios/.test(command[2])) {
      seen.push(command)
      writeFileSync(join(cwd,out),JSON.stringify({success:true,numPassedTests:1,numFailedTests:0,testResults:[{name:join(cwd,'src/bp/x.test.ts'),status:'passed',startTime:0,endTime:1,assertionResults:[]}]}))
    }
    return {status:/scenarios/.test(command[2]) ? 0 : 3}
  }
  w.run('sweep',{exec,lane:'799'})
  assert.equal(seen.length,1)
  const [,,label,...args]=seen[0]
  assert.equal(soloCapacity({lane:'799',label},['bash',...args],'C:/lanes/acp-lane-523',{'test:scenarios':script},new Map([['799','523']]),ALONE),'scenarios')
  assert.equal(soloCapacity({lane:'799',label:'799-land-0123456789-scenarios'},['bash',...args],'C:/lanes/acp-lane-523',{'test:scenarios':script},new Map([['799','523']]),ALONE),undefined)
  assert.ok(readState(stateFile(w.tree,'sweep')).files['vitest.scenarios.config.ts']['src/bp/x.test.ts'],'its pass is on record')
})
test('a long Scenarios list runs in portions through the small line; one that did not start keeps the passes of the others (measured: 7.2 GB in one run)',t=>{
  const files=Array.from({length:200},(_,i)=>'src/bp/f'+String(i).padStart(3,'0')+'.test.ts'), seen=[]
  const w=world(t,{'package.json':JSON.stringify({scripts:{'test:scenarios':'vitest run --config vitest.scenarios.config.ts'}}),
    'vitest.scenarios.config.ts':config('src/bp/*.test.ts'),...Object.fromEntries(files.map(f=>[f,plain]))})
  const exec=(command,{cwd})=>{
    if (!command.includes('vitest.scenarios.config.ts')) return {status:3}
    const run=command.filter(a=>a.startsWith('src/bp/')); seen.push({command,run})
    if (seen.length===2 || seen.length===5) return {status:75} // and again when it is tried at the end (acp.64)
    writeFileSync(join(cwd,command.at(-1).slice('--outputFile.json='.length)),JSON.stringify({success:true,numPassedTests:run.length,numFailedTests:0,
      testResults:run.map(name=>({name:join(cwd,name),status:'passed',startTime:0,endTime:1,assertionResults:[]}))}))
    return {status:0}
  }
  w.run('sweep',{exec,lane:'799'})
  assert.deepEqual(seen.map(s=>s.run.length),[50,50,50,50,50])
  assert.deepEqual(seen.slice(0,4).flatMap(s=>s.run),files,'every file once, in order')
  assert.match(seen[0].command[1],/light-run\.mjs$/)
  assert.ok(seen[0].command.includes('--maxWorkers=1') && seen[0].command.includes('--first'))
  assert.equal(new Set(seen.map(s=>s.command.at(-1))).size,4,'a report of its own each')
  assert.equal(Object.keys(readState(stateFile(w.tree,'sweep')).files['vitest.scenarios.config.ts']).length,150)
  // the same command again runs only what did not start: 50 files, one run in the queue
  const again=[]
  w.run('sweep',{lane:'799',exec:command=>{ if (command.includes('vitest.scenarios.config.ts')) again.push(command); return {status:3} }})
  assert.equal(again.length,1)
  assert.deepEqual(again[0].filter(a=>a.startsWith('src/bp/')),files.slice(50,100))
  assert.match(again[0][1],/gate-slot\.sh$/)
})
test('a long list of a group named in portions runs in portions too, and a file known to be slow runs alone and last (measured: two guard stops lost every pass)',()=>{
  const run=Array.from({length:120},(_,i)=>'src/lib/drawing/__tests__/f'+i+'.test.ts'), slow=run[7]
  const got=portions({kind:'vitest',name:'drawing',config:'c'},{run,whole:true},{[slow]:21*60_000,[run[8]]:60_000})
  assert.deepEqual(got.map(g=>g.verdict.run.length),[40,40,39,1])
  assert.deepEqual(got.at(-1).verdict.run,[slow])
  assert.deepEqual(got.flatMap(g=>g.verdict.run).sort(),[...run].sort(),'every file once')
  assert.ok(got.every(g=>g.verdict.portion && !g.verdict.whole))
  assert.equal(portions({kind:'vitest',name:'agent',config:'c'},{run,whole:true}).length,1)
})
test('a package with each:6 runs six files at a time; a portion that was stopped is the only one that runs again (measured: stopped at minute 30)',t=>{
  const M='service-a/video', files=Array.from({length:14},(_,i)=>M+'/test/t'+String(i).padStart(2,'0')+'.test.mjs')
  const w=world(t,Object.fromEntries(files.map(f=>[f,plain])))
  const runs=[], go=stop=>w.run('beside',{exec:(command,{log})=>{
    const run=command.filter(a=>a.startsWith(M+'/test/')); if (!run.length) { writeFileSync(log,'# pass 3\n# fail 0\n'); return {status:0} }
    runs.push(run); if (runs.length===stop || stop===true && run[0]===files[6]) return {status:125}
    assert.ok(command.includes('--test-concurrency=1')); assert.match(command[1],/light-run\.mjs$/)
    writeFileSync(log,'# pass 3\n# fail 0\n'); return {status:0}
  }})
  assert.equal(go(true).code,2)
  assert.deepEqual(runs,[files.slice(0,6),files.slice(6,12),files.slice(12),files.slice(6,12)],'the stopped one once more, at the end')
  assert.equal(readState(stateFile(w.tree,'beside')).packages[M],undefined,'not whole: no pass')
  runs.length=0; go(0)
  assert.deepEqual(runs,[files.slice(6,12)])
  assert.ok(readState(stateFile(w.tree,'beside')).packages[M],'every file passed at this tip')
  runs.length=0; go(0); assert.deepEqual(runs,[])
})
test('a group that the memory guard stopped runs once more at the end of the same command; an old value left in another file is named before the first job',t=>{
  const [old,now]=['a1','b2'].map(x=>x.repeat(20)), pin=v=>"export const PIN='"+v+"'\n", w=world(t,{'src/a/pin-one.ts':pin(old),'src/b/pin-two.ts':pin(old)})
  w.run(); w.commit({'src/a/pin-one.ts':pin(now),'src/a/one.ts':'export const x=9\n'})
  const said=[], logs=[]
  const got=w.run('sweep',{print:l=>said.push(l),exec:(command,options)=>{
    logs.push(options.log.split(/[\\/]/).at(-1))
    return logs.filter(l=>/^a(-2)?\.log$/.test(l)).length===1 && /[\\/]a\.log$/.test(options.log) ? {status:125} : w.exec(command,options)
  }})
  assert.deepEqual([got.code,logs.at(-1),logs.filter(l=>l.startsWith('a')).length],[0,'a-2.log',2])
  assert.match(said.find(l=>l.startsWith('INCOMPLETE')),/runs once more at the end/)
  assert.deepEqual(said.filter(l=>l.startsWith('LEFT')).map(l=>l.split(' (')[0]),['LEFT src/b/pin-two.ts:1 a1a1a1a1a1a1 -> b2b2b2b2b2b2'])
})
test('a group that never started runs once more at the end of the same run; its gate commands carry the end of the list (acp.64)',t=>{
  const w=world(t), said=[], logs=[], ends=[], until=new Date(Date.now()+3600000).toISOString()
  const got=w.run('sweep',{print:l=>said.push(l),waitUntil:until,exec:(command,options)=>{
    logs.push(options.log.split(/[\\/]/).at(-1)); ends.push(options.env.ACP_GATE_LIST_UNTIL)
    return /[\\/]a\.log$/.test(options.log) ? {status:75} : w.exec(command,options)
  }})
  assert.deepEqual([got.code,logs.at(-1),logs.filter(l=>l.startsWith('a')).length],[0,'a-2.log',2])
  assert.match(said.find(l=>l.startsWith('INCOMPLETE')),/exit 75 .*runs once more at the end/)
  assert.deepEqual([...new Set(ends)],[until])
  // With no end given, the list ends in 12 hours, the longest the gate takes.
  const other=world(t), seen=[]
  other.run('sweep',{exec:(command,options)=>{ seen.push(Date.parse(options.env.ACP_GATE_LIST_UNTIL)-Date.now()); return other.exec(command,options) }})
  assert.ok(seen[0]>11.9*3600000 && seen[0]<=12*3600000,String(seen[0]))
})
test('--back: a second run beside the first takes the portions of a package from the end, and neither runs what passed in the other (measured: three hours in a row)',t=>{
  const M='service-a/video', files=Array.from({length:26},(_,i)=>M+'/test/t'+String(i).padStart(2,'0')+'.test.mjs')
  const w=world(t,Object.fromEntries(files.map(f=>[f,plain]))), front=[], rear=[]
  const exec=(list,first)=>(command,{log})=>{
    const run=command.filter(a=>a.startsWith(M+'/test/')); if (run.length) { list.push(run); if (first && list.length===1) first() }
    writeFileSync(log,'# pass 3\n# fail 0\n'); return {status:0}
  }
  // The second run starts while the first one is in its first portion, and does all the others.
  const got=w.run('beside',{only:['pkg-video'],exec:exec(front,()=>w.run('beside',{back:true,only:['pkg-video'],exec:exec(rear)}))})
  assert.deepEqual(rear[0],files.slice(24)); assert.deepEqual(rear.at(-1),files.slice(0,6),'it cannot know what still runs, so the meeting portion may run twice')
  assert.deepEqual(front,[files.slice(0,6)],'the rest had passed'); assert.equal(got.code,0)
  assert.ok(readState(stateFile(w.tree,'beside')).packages[M],'the package passed as a whole')
})
// ---- --lines (acp.57) ----
// A door with no real time: start notes the job, wait ends the one that pick names (else the one that runs longest) and only then writes its report.
function door(w,pick=()=>undefined) {
  const d={log:[],most:0,names:()=>d.log.filter(l=>l[0]==='+').map(l=>l.slice(1)),
    start(said,options) {
      const command=said.filter(a=>!/^--wait-until=\d{4}-/.test(a))
      assert.equal(said.length-command.length,/gate-slot\.sh$/.test(said[1]) ? 1 : 0,'a gate command says how long it waits, as gateExec makes it')
      const job={name:options.log.split(/[\\/]/).at(-1).slice(0,-4),result:()=>job.ran,end:()=>{ job.ran=w.exec(command,options) }}
      d.live.push(job); d.most=Math.max(d.most,d.live.length); d.log.push('+'+job.name)
      return job
    },
    live:[],
    wait(active) {
      assert.deepEqual([...active],d.live,'the pool waits for every job that runs, and for no other')
      const job=pick(active,d) ?? active[0]
      d.live.splice(d.live.indexOf(job),1); job.end(); d.log.push('-'+job.name)
      return job
    }}
  return d
}
// Six groups of one file each beside a, b and dyn; the times on record make g3 the longest.
const G=n=>'vitest.g'+n+'.config.ts', six=Object.fromEntries([1,2,3,4,5,6].flatMap(n=>[[G(n),config('src/g'+n+'/*.test.ts')],['src/g'+n+'/x.test.ts',plain]]))
const scripts6={scripts:{...Object.fromEntries(['a','b','dyn'].map(n=>['test:'+n,'vitest run --config vitest.'+n+'.config.ts'])),...Object.fromEntries([1,2,3,4,5,6].map(n=>['test:g'+n,'vitest run --config '+G(n)]))}}
const wide=t=>world(t,{...six,'package.json':JSON.stringify(scripts6)})
const filesOf=w=>readState(stateFile(w.tree,'sweep')).files
test('--lines=1 is the run of before: the order of the list, one at a time, not a word more',t=>{
  const w=wide(t), d=door(w), list=['a','b','dyn','g1','g2','g3','g4','g5','g6'], short=l=>l.replace(/[ :(].*/,'')
  assert.equal(w.run('sweep',{lines:1,pool:d}).code,0)
  assert.deepEqual(d.log,[],'the pool is not asked'); assert.deepEqual(w.jobs.map(j=>j.name),list)
  assert.deepEqual(w.lines.map(l=>/^(?:green|passed) /.test(l) ? l.split(':')[0] : short(l)),['sweep',...list,'total',...list.map(n=>'green '+n),'all'])
})
test('three lines: never more than three at once, every group once, the longest first, all passes on record (measured: 1,463 files in a row, 11 a minute, 9 GB free)',t=>{
  const w=wide(t), first=door(w)
  assert.equal(w.run('sweep',{lines:3,pool:first}).code,0)
  assert.equal(first.most,3)
  assert.deepEqual(first.names().sort(),['a','b','dyn','g1','g2','g3','g4','g5','g6'])
  assert.deepEqual(Object.fromEntries(Object.entries(filesOf(w)).map(([k,v])=>[k,Object.keys(v).length])),
    {'vitest.a.config.ts':3,'vitest.b.config.ts':7,'vitest.dyn.config.ts':1,...Object.fromEntries([1,2,3,4,5,6].map(n=>[G(n),1]))})
  assert.match(w.lines.at(-1),/^all green; total: run 17 files/)
  // the next tip: the times decide the order, a file nobody has timed counts as a short one
  const state=readState(stateFile(w.tree,'sweep'))
  for (const [n,ms] of [[1,5000],[2,900000],[3,30],[4,40000],[5,70000],[6,10]]) state.times[G(n)]['src/g'+n+'/x.test.ts']=ms
  for (const n of ['a','b','dyn']) state.times['vitest.'+n+'.config.ts']={}
  writeState(stateFile(w.tree,'sweep'),state)
  w.commit(Object.fromEntries([1,2,3,4,5,6].map(n=>['src/g'+n+'/x.test.ts',plain+'// 2\n'])))
  const next=door(w); w.run('sweep',{lines:3,pool:next,only:['g1','g2','g3','g4','g5','g6']})
  assert.deepEqual(next.names(),['g2','g5','g4','g1','g3','g6'])
  assert.deepEqual(next.log.slice(0,5),['+g2','+g5','+g4','-g2','+g1'],'a line that is free takes the next one')
})
test('a red in one of three lines leaves the others to finish; exit 1, every pass on record',t=>{
  const w=wide(t); w.bad.add('src/g2/x.test.ts')
  const d=door(w), got=w.run('sweep',{lines:3,pool:d})
  assert.equal(got.code,1); assert.equal(d.names().length,9)
  assert.equal(filesOf(w)[G(2)]['src/g2/x.test.ts'],undefined)
  assert.equal(Object.keys(filesOf(w)).length,9); assert.ok(filesOf(w)[G(6)]['src/g6/x.test.ts'])
  assert.match(w.lines.at(-1),/^red; total/)
})
test('the tree changes while two groups run: neither proves anything, nothing else starts, exit 2; also when the change is gone again at the end of the second',t=>{
  const w=wide(t), list=['g1','g2','g3','g4']
  const d=door(w,(active,{log})=>{
    const ends=log.filter(l=>l[0]==='-').length
    if (ends===1) w.put('src/a/one.ts','moved') // g1 is proven, g2 and the next one run
    if (ends===2) w.git('checkout','-q','--','src/a/one.ts')
  })
  const got=w.run('sweep',{lines:2,pool:d,only:list})
  assert.equal(got.code,2)
  assert.deepEqual(d.log,['+g1','+g2','-g1','+g3','-g2','-g3'],'g4 never starts')
  assert.deepEqual(Object.keys(filesOf(w)),[G(1)])
  assert.deepEqual(w.lines.filter(l=>/proves nothing: a tracked file is dirty/.test(l)).map(l=>l.split(' ')[1]),['g2','g3'])
  assert.match(w.lines.at(-1),/^stopped or incomplete/)
})
test('a script that a test beside it writes and removes stops nothing; one that stays for 30 looks (about a minute) does (measured: one stopped a landing)',t=>{
  const w=wide(t), list=['g1','g2','g3','g4'], PLANT='scripts/tmp-plant-a.mjs'
  // plant runs when the first group ends, gone(n) at the n-th pause
  const go=(gone,plant=()=>w.put(PLANT,plain))=>{
    rmSync(stateFile(w.tree,'sweep'),{force:true}); let looks=0, done=false
    const d=door(w,()=>{ if (!done) plant(); done=true })
    return {d,...w.run('sweep',{lines:2,pool:d,only:list,pause:()=>gone(++looks)}),looks}
  }
  const took=f=>rmSync(join(w.tree,f),{force:true})
  let r=go(n=>{ if (n===3) took(PLANT) })
  assert.equal(r.code,0,w.lines.join('\n')); assert.equal(r.looks,3)
  assert.equal(Object.keys(filesOf(w)).length,4,'the group that ran beside it counts')
  // it stays: this group and the one beside it prove nothing, and no other starts
  r=go(()=>{})
  assert.equal(r.code,2); assert.equal(r.looks,30); assert.deepEqual(r.d.log,['+g1','+g2','-g1','-g2'])
  assert.deepEqual(filesOf(w),{}); assert.match(w.lines.find(l=>/^stopped, g1 /.test(l)),/an untracked script file in .*: scripts\/tmp-plant-a\.mjs$/)
  took(PLANT)
  // each file has its own minute: two tests one after the other are no stranger
  r=go(n=>{ if (n===20) { took(PLANT); w.put('scripts/tmp-plant-b.mjs',plain) } if (n===45) took('scripts/tmp-plant-b.mjs') })
  assert.equal(r.code,0); assert.equal(r.looks,45)
  // any other problem is no reason to look again
  r=go(()=>{ throw Error('looked again') },()=>{ w.put(PLANT,plain); w.put('src/a/one.ts','moved') })
  assert.equal(r.code,2); assert.match(w.lines.find(l=>/^stopped, g1 /.test(l)),/a tracked file is dirty/)
  took(PLANT); w.git('checkout','-q','--','src/a/one.ts')
  // --dry says it at once
  w.put(PLANT,plain); assert.match(w.run('sweep',{mode:'dry',pause:()=>{ throw Error('looked again') }}).refused,/untracked script/)
})
test('a group that another command has passed at this tip meanwhile is not run again, and of a group it has passed in part only the rest runs',t=>{
  const w=wide(t), more=['src/g2/y.test.ts','src/g2/z.test.ts'], tip=w.commit(Object.fromEntries(more.map(f=>[f,plain])))
  for (const lines of [1,2]) {
    rmSync(stateFile(w.tree,'sweep'),{force:true})
    // while the first group runs, the command beside it passes g1 and one file of g2
    const beside=()=>{ const s=readState(stateFile(w.tree,'sweep')); s.files[G(1)]={'src/g1/x.test.ts':tip}; s.files[G(2)]={[more[0]]:tip}; writeState(stateFile(w.tree,'sweep'),s) }
    let told=false
    const go={lines,only:['a','b','g1','g2'],pool:door(w,()=>{ if (!told) beside(); told=true })}
    const got=w.run('sweep',lines===1 ? {...go,exec:(c,o)=>{ if (!told) beside(); told=true; return w.exec(c,o) }} : go)
    assert.equal(got.code,0,w.lines.join('\n'))
    assert.deepEqual(w.ran.g1,undefined); assert.deepEqual(w.ran.g2,['src/g2/x.test.ts','src/g2/z.test.ts'])
    assert.ok(w.lines.includes('passed g1: in the run beside this one'))
    assert.deepEqual(Object.keys(filesOf(w)[G(2)]).sort(),['src/g2/x.test.ts',...more])
    // a pass of another tip is none
    assert.equal(filesOf(w)[G(1)]['src/g1/x.test.ts'],tip)
  }
})
test('stopped from outside: 125 runs once more at the end and takes one line away for good, never the last one; 77 takes none',t=>{
  const w=wide(t), list=['g1','g2','g3','g4','g5','g6'], stop=(code,names)=>{ const seen=new Set(); return (c,o)=>{
    const n=o.log.split(/[\\/]/).at(-1).slice(0,-4); if (names.includes(n) && !seen.has(n)) { seen.add(n); return {status:code} } return w.exec(c.map((a,i)=>i===2 ? a.replace(/-2$/,'') : a),o) } }
  const go=(code,names,lines=3)=>{ rmSync(stateFile(w.tree,'sweep'),{force:true}); const d=door({exec:stop(code,names)}); return {d,...w.run('sweep',{lines,pool:d,only:list})} }
  const running=d=>{ let n=0; return d.log.map(l=>n+=l[0]==='+' ? 1 : -1) }
  let r=go(125,['g1'])
  assert.equal(r.code,0); assert.equal(r.d.names().at(-1),'g1-2'); assert.equal(r.d.names().length,7)
  assert.ok(Math.max(...running(r.d).slice(r.d.log.indexOf('-g1')))===2,'two lines from then on')
  assert.deepEqual(w.lines.filter(l=>/ lines? from now on/.test(l)),['the memory guard stopped g1: 2 lines from now on'])
  assert.match(w.lines.find(l=>l.startsWith('INCOMPLETE g1')),/runs once more at the end/)
  r=go(125,['g1','g2','g3'])
  assert.equal(r.code,0); assert.deepEqual(w.lines.filter(l=>/ lines? from now on/.test(l)).map(l=>l.split(': ')[1]),['2 lines from now on','1 line from now on'])
  assert.equal(Math.max(...running(r.d).slice(r.d.log.indexOf('-g3'))),1)
  r=go(77,['g1'])
  assert.equal(r.code,0); assert.equal(r.d.names().at(-1),'g1-2'); assert.ok(!w.lines.some(l=>/ lines? from now on/.test(l)))
  // a second stop is left over
  r=go(125,['g1','g1-2']); assert.equal(r.code,2)
})
test('the whole Scenarios group runs alone, last; with --back it is the first',t=>{
  const w=world(t,{...six,'package.json':JSON.stringify({scripts:{...scripts6.scripts,'test:scenarios':'vitest run --config vitest.scenarios.config.ts'}}),
    'vitest.scenarios.config.ts':config('src/bp/*.test.ts'),'src/bp/x.test.ts':plain})
  const exec=(command,options)=>{
    if (!/scenarios/.test(options.log)) return w.exec(command,options)
    writeFileSync(join(options.cwd,command.at(-1).slice('--outputFile.json='.length)),JSON.stringify({success:true,numPassedTests:1,numFailedTests:0,
      testResults:[{name:join(w.tree,'src/bp/x.test.ts'),status:'passed',startTime:0,endTime:9e6,assertionResults:[]}]}))
    return {status:0}
  }
  const only=['g1','g2','scenarios','g3','g4'], d=door({exec})
  assert.equal(w.run('sweep',{lines:3,pool:d,only}).code,0)
  assert.deepEqual(d.log.slice(-2),['+scenarios','-scenarios']); assert.equal(d.live.length,0)
  w.commit({'src/bp/x.test.ts':plain+'// 2\n','src/g1/x.test.ts':plain+'// 2\n','src/g2/x.test.ts':plain+'// 2\n'})
  const back=door({exec}); w.run('sweep',{lines:3,back:true,pool:back,only})
  assert.deepEqual(back.log.slice(0,2),['+scenarios','-scenarios'])
  assert.deepEqual(back.names().slice(1).sort(),['g1','g2','g3','g4'])
})
test('three lines with real programs: they overlap, each writes its own log, and the run waits for all of them',t=>{
  const w=wide(t), main=mkdtempSync(join(tmpdir(),'acp carry main ')); t.after(()=>rmSync(main,{recursive:true,force:true}))
  mkdirSync(join(main,'scripts/framework'),{recursive:true})
  const at=join(main,'times.txt').replaceAll('\\','/'), fake=join(main,'fake.mjs').replaceAll('\\','/')
  writeFileSync(join(main,'scripts/framework/gate-slot.sh'),'"'+process.execPath.replaceAll('\\','/')+'" "'+fake+'" "$@"\n')
  writeFileSync(fake,[
    "import {appendFileSync,writeFileSync} from 'node:fs'",
    "if (!/^--wait-until=/.test(process.argv[2])) throw Error('no end of the wait')",
    "const n=/-g(\\d)$/.exec(process.argv[3])[1], out=process.argv.at(-1).slice('--outputFile.json='.length)",
    "appendFileSync('"+at+"','+'+n+'\\n'); console.log('log of '+n); await new Promise(r=>setTimeout(r,1500))",
    "writeFileSync(out,JSON.stringify({success:n!=='4',numPassedTests:1,numFailedTests:n==='4' ? 1 : 0,testResults:[{name:process.cwd()+'/src/g'+n+'/x.test.ts',status:n==='4' ? 'failed' : 'passed',startTime:0,endTime:5,assertionResults:[]}]}))",
    "appendFileSync('"+at+"','-'+n+'\\n'); process.exitCode=n==='4' ? 1 : 0",''].join('\n'))
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:path|systemroot|temp|tmp)$/i.test(k)))
  for (const [lines,least] of [[3,2],[1,1]]) {
    rmSync(stateFile(w.tree,'sweep'),{force:true}); rmSync(at,{force:true}); w.time+=60000
    const got=w.run('sweep',{lines,exec:undefined,main,env,only:['g1','g2','g3','g4']})
    assert.equal(got.code,1,w.lines.join('\n'))
    let n=0; const seen=readFileSync(at,'utf8').trim().split('\n'), most=Math.max(...seen.map(l=>n+=l[0]==='+' ? 1 : -1))
    assert.equal(seen.length,8); assert.equal(n,0); assert.ok(most>=least && most<=lines,'at once: '+most)
    assert.deepEqual([1,2,3,4].map(k=>Object.keys(filesOf(w)[G(k)] ?? {}).length),[1,1,1,0])
    assert.match(readFileSync(w.lines.find(l=>l.startsWith('green g1')).match(/\((.*)\)$/)[1],'utf8'),/log of 1/)
  }
})
test('--lines takes 1 to 9 and only with --run; any other word is refused before anything is looked at',()=>{
  const sha='1'.repeat(40), usage=/^Error: Expected --dry\|--run .*\[--lines=N\]/
  for (const l of ['--lines=0','--lines=x','--lines','--lines=','--lines=10']) assert.throws(()=>main(['--run',sha,'--part','sweep',l]),usage,l)
  assert.throws(()=>main(['--dry',sha,'--part','sweep','--lines=2']),usage)
})
test('--only runs the named groups and nothing else; a name that is no group is refused before any job',t=>{
  const w=world(t), wrong=w.run('sweep',{only:['nope']})
  assert.equal(wrong.code,2); assert.match(wrong.refused,/no group of --part sweep is called nope/); assert.deepEqual(w.jobs,[])
  w.run('sweep'); const all=w.jobs.length; assert.ok(all>1)
  const other=world(t), name=groupsOf(other.run('sweep',{mode:'dry'}).plan.map(p=>({name:p.group.name,config:p.group.config})),{})[0].name
  other.run('sweep',{only:[name]})
  assert.equal(other.jobs.length,1)
})
test('a package with atOnce:2 runs its files two at a time in the small line, never all at once in the queue (measured: 14.2 GB)',t=>{
  const w=world(t,{'service-a/test/b.test.mjs':plain,'service-a/test/a.test.mjs':plain,'service-a/test/fixtures/c.test.mjs':plain})
  const seen=[], exec=(command,{log})=>{ seen.push(command); writeFileSync(log,'# pass 3\n# fail 0\n# cancelled 0\n'); return {status:/light-run/.test(command[1]) ? 0 : 3} }
  w.run('beside',{exec})
  const [own]=seen.filter(c=>/light-run\.mjs$/.test(c[1]))
  assert.deepEqual(own.slice(own.indexOf('--')+1),['node','--test','--test-concurrency=2','service-a/test/a.test.mjs','service-a/test/b.test.mjs'])
  assert.ok(readState(stateFile(w.tree,'beside')).packages['service-a'],'its pass is on record')
})
test('a repair that changed only test files runs them and what can come to a test file; nothing else (measured: 1398 of 2323 files again)',t=>{
  const spawns="import {spawnSync} from 'node:child_process'\n", reads="import {readFileSync} from 'node:fs'\n", open="export const get=(f:string)=>readFileSync(f)\n"
  const w=world(t,{
    'src/b/__tests__/helper.ts':plain,'src/b/fixed.test.ts':plain,'src/b/uses.test.ts':"import './__tests__/helper'\n",
    'src/b/names.test.ts':"export const mine=['fixed.test.ts']\n",'src/b/lists.test.ts':"import {readdirSync} from 'node:fs'\nexport const all=(d:string)=>readdirSync(d)\n",
    'src/b/git.test.ts':spawns+"spawnSync('git',['grep','x'])\n",'src/b/probe.test.ts':spawns+"const ffprobe=(await import('node:os')).tmpdir()\nspawnSync(ffprobe,['-v','error'])\n",
    'src/b/hidden.test.ts':"export const load=(m:string)=>import(m)\n",'src/b/marked.test.ts':reads+open+"export const own=(n:string)=>get(n+'.test.ts')\n",
    'src/b/titled.test.ts':reads+open+"describe('the words of fixing.test.ts',()=>{})\n",'src/b/open.test.ts':reads+open,
    'src/b/listed.test.ts':reads+open+"export const list=()=>get('data/gate-files.json')\n",'data/gate-files.json':'["src/b/fixed.test.ts"]',
    'src/b/__tests__/near.ts':reads+open,'src/b/near.test.ts':"import './__tests__/near'\n"})
  w.run()
  // what the compiler, a bundler, a program, a listed folder or a computed import reads, nobody can say
  const always=['bundle','git','hidden','lists','spawn','sys','types'], after=files=>{ w.commit(files); w.run(); return (w.ran.b ?? []).map(f=>f.slice(6,-8)).sort() }
  assert.deepEqual(after({'src/b/fixed.test.ts':plain+'// 2\n'}),[...always,'fixed','listed','marked','names'].sort())
  assert.equal(w.ran.a,undefined)
  assert.match(w.lines.join('\n'),/runs a program/)
  // a helper of tests: also the tests that import it, and a path at run time beside it
  assert.deepEqual(after({'src/b/__tests__/helper.ts':plain+'// 2\n'}),[...always,'near','uses'].sort()) // Was (acp.55): 'marked' too; its path ends in .test.ts, the helper's does not
  // one file that is no test file: the rule for product code, every file that cannot be judged
  const all=after({'src/b/fixed.test.ts':plain,'src/a/one.ts':plain+'// 2\n'})
  for (const name of ['alias','open','probe','titled',...always]) assert.ok(all.includes(name),name)
  assert.deepEqual(w.ran.a,['src/a/one.test.ts'])
})

test('a repair of test files and walk files: a test that lists another folder, names another file or uses an everyday word keeps its green (measured: 1479 of 2431 files again)',t=>{
  const reads="import {readFileSync,readdirSync} from 'node:fs'\nimport path from 'node:path'\n", get="export const get=(f:string)=>readFileSync(f)\n"
  const walk="const walk=(d:string):string[]=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory() ? walk(path.join(d,e.name)) : [e.name])\n"
  const w=world(t,{
    'src/b/__tests__/helper.ts':plain,'src/b/fixed.test.ts':plain,'scripts/e2e-autotest/lib/pair.mjs':plain,'scripts/e2e-autotest/rows.json':'[]','docs/one.md':'x',
    'src/b/docs.test.ts':reads+walk+"walk(path.join(process.cwd(),'docs'))\n",'src/b/tree.test.ts':reads+walk+"walk('src')\n",'src/b/own.test.ts':reads+walk+"walk(path.join(process.cwd(),'src/b/__tests__'))\n",
    'src/b/point.test.ts':reads+get+"const cp=(n:number)=>n\ncp(1) // glob, watch, readdir\n",
    'src/b/other.test.ts':reads+get+"export const deck=()=>get('src/x/__tests__/fixtures/deck.json')\n",'src/b/joined.test.ts':reads+get+"export const f=(n:string)=>get(path.join('src/b','__tests__',n))\n",
    'src/b/walks.test.ts':reads+get+"export const rows=(n:string)=>get('scripts/e2e-autotest/'+n)\n",'src/b/walk.test.ts':reads+get+"export const rows=()=>get('scripts/e2e-autotest/rows-9.json')\n",
    'src/b/uses.test.ts':"import '../../scripts/e2e-autotest/lib/pair.mjs'\n",
    'src/b/page.test.ts':"export const inPage=(origin:string)=>import(`${origin}/vision/bundle.mjs`)\n",'src/b/plug.test.ts':"export const plug=(n:string)=>import(`./${n}/one.mjs`)\n",'src/b/x/one.mjs':plain})
  w.run()
  let last
  const always=['bundle','plug','spawn','sys','types'], after=files=>{ w.commit(files); last=w.run(); return (w.ran.b ?? []).map(f=>f.slice(6,-8)).sort() }
  // a walk file: what comes to the walk folder, by import or by a path at run time
  assert.deepEqual(after({'scripts/e2e-autotest/lib/pair.mjs':plain+'// 2\n'}),[...always,'walks','uses'].sort())
  assert.deepEqual(after({'scripts/e2e-autotest/rows.json':'[1]'}),[...always,'walks'].sort())
  assert.equal(w.ran.a,undefined)
  // a test helper: every folder above it, and a path that is joined from its folder
  assert.deepEqual(after({'src/b/__tests__/helper.ts':plain+'// 2\n'}),[...always,'joined','own','tree'].sort())
  const why=last.plan.find(p=>p.group.name==='b').verdict.why
  assert.deepEqual([why['src/b/tree.test.ts'],why['src/b/own.test.ts']],['always: lists src, which holds a changed file','always: lists src/b/__tests__, which holds a changed file'])
  // a word that many data files say, as a changed test called route.test.ts (its names were too long for one command on Windows)
  w.commit(Object.fromEntries(Array.from({length:700},(_,i)=>['data/a-long-name-of-a-record-that-says-fixed-'+i+'.md','fixed\n'])))
  w.run()
  assert.ok(after({'src/b/fixed.test.ts':plain+'// 1\n'}).includes('fixed'))
  // the walk that kept its green runs as soon as its own folder changes, and one product file beside the tests brings every doubtful file back
  assert.ok(after({'docs/one.md':'y','src/b/fixed.test.ts':plain+'// 2\n'}).includes('docs'))
  const all=after({'src/b/fixed.test.ts':plain,'src/a/one.ts':plain+'// 2\n'})
  for (const name of ['point','other','walk','page',...always]) assert.ok(all.includes(name),name)
})

test('a red leg of a package part marks its own file only; one that names no file of the part marks them all',()=>{
  const run=['pkg/test/a.test.mjs','pkg/test/b.test.mjs'], red=(name,where)=>'not ok 3 - '+name+'\n  ---\n  location: \''+where+'\'\n  ...\n'
  const inner="    not ok 1 - leg\n      ---\n      location: 'C:\\\\t\\\\pkg\\\\test\\\\a.test.mjs:9:3'\n", a=inner+red('a','C:\\\\t\\\\pkg\\\\test\\\\a.test.mjs:168:1')
  assert.deepEqual(redNodeFiles('ok 1 - x\n'+a+'ok 4 - y\n# fail 1\n',run,'C:/t',1),['pkg/test/a.test.mjs'])
  assert.equal(redNodeFiles(a+red('z','C:\\\\t\\\\pkg\\\\lib\\\\z.mjs:1:1'),run,'C:/t',2),null)
  assert.equal(redNodeFiles('not ok 5 - no place\nok 6 - y\n'+a,run,'C:/t',2),null)
  assert.equal(redNodeFiles('ok 1 - x\n# fail 1\n',run,'C:/t',1),null)
})
