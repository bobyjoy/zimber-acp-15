// landing-reads.mjs from end to end: real vitest runs under the recorder in a small landing tree, then a change after which each test file runs or
// keeps its green. Needs Vitest 4 in the project, and says so when it is not there; the two picture cases need sharp and stay out without it.
import assert from 'node:assert/strict'
import {spawnSync,execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {closeSync,existsSync,mkdirSync,mkdtempSync,openSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {readReads,readsFile,readsOn,writeReads} from './landing-reads.mjs'
import {besideExec} from './run-beside.mjs'

process.env.ACP_LANDING_CARRY='{}' // no settings: landing-carry.mjs reads them when it loads
const {landingCarry,readState,stateFile}=await import('./landing-carry.mjs')

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const folderOf=name=>{ try { return dirname(createRequire(import.meta.url).resolve(name+'/package.json')) } catch { return '' } }
const VITEST=folderOf('vitest'), FOUR=VITEST && parseInt(JSON.parse(readFileSync(join(VITEST,'package.json'),'utf8')).version)>=4, SHARP=Boolean(folderOf('sharp'))
const config=(glob,more='')=>"import {defineConfig} from 'vitest/config'\nexport default defineConfig({test:{environment:'node',include:['"+glob+"']"+more+"}})\n"
const HEAD="import {expect,test} from 'vitest'\nimport * as fs from 'node:fs'\nimport path from 'node:path'\nconst src=path.resolve('src')\n"
const WALK="export const walk=(dir:string):string[]=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory() ? walk(path.join(dir,e.name)) : [path.join(dir,e.name)])\n"
const spec=body=>HEAD+body
const FILES={
  '.gitignore':'.deploy-temp/\nleft/\n','package.json':JSON.stringify({type:'module',scripts:{'test:a':'vitest run --config vitest.a.config.ts','test:two':'vitest run --config vitest.two.config.ts'}}),
  'vitest.a.config.ts':config('src/a/*.test.ts'),'vitest.two.config.ts':config('src/two/*.test.ts'),
  // Walks src and opens every .ts file; walks src and opens one; the same through a helper module.
  'src/a/walk.test.ts':spec(WALK+"test('walk',()=>{ expect(walk(src).filter(f=>f.endsWith('.ts')).map(f=>fs.readFileSync(f,'utf8')).join('')).toContain('single') })\n"),
  'src/a/one.test.ts':spec(WALK+"test('one',()=>{ expect(fs.readFileSync(walk(src).find(f=>f.endsWith('single.ts'))!,'utf8')).toContain('single') })\n"),
  'src/a/helper.test.ts':"import {expect,test} from 'vitest'\nimport {single} from '../lib/find'\ntest('helper',()=>{ expect(single()).toContain('single') })\n",
  'src/lib/find.ts':"import * as fs from 'node:fs'\nimport path from 'node:path'\n"+WALK+"export const single=()=>fs.readFileSync(walk(path.resolve('src')).find(f=>f.endsWith('single.ts'))!,'utf8')\n",
  // Asks for a file that is there and one that is not; asks for the size.
  'src/a/ask.test.ts':spec("test('ask',()=>{ for (const n of ['asked','later']) expect(fs.existsSync(path.join(src,'lib',n+'.ts'))).toBe(n==='asked') })\n"),
  'src/a/size.test.ts':spec("test('size',()=>{ expect(fs.statSync(path.join(src,'lib',['asked','ts'].join('.'))).size).toBeGreaterThan(0) })\n"),
  // An import by a name made at run time, a read that nobody waits for, a snapshot, a program, an import.meta.glob.
  'src/a/dynamic.test.ts':"import {expect,test} from 'vitest'\ntest('dynamic',async()=>{ const n=['dyn','amic'].join(''); expect((await import(`../lib/${n}.ts`)).x).toBe(1) })\n",
  'src/a/late.test.ts':spec("test('late',()=>{ setImmediate(()=>fs.readFileSync(path.join(src,'lib',['la','te'].join('')+'-read.ts'))) })\n"),
  'src/a/snap.test.ts':spec("test('snap',()=>{ expect(fs.readdirSync('data').length).toMatchSnapshot() })\n"),
  'src/a/__snapshots__/snap.test.ts.snap':"// Vitest Snapshot v1, https://vitest.dev/guide/snapshot.html\n\nexports[`snap 1`] = `1`;\n",
  'src/a/program.test.ts':"import {execFileSync} from 'node:child_process'\nimport {expect,test} from 'vitest'\ntest('program',()=>{ expect(execFileSync(process.execPath,['-p','1'],{encoding:'utf8'}).trim()).toBe('1') })\n",
  'src/a/glob.test.ts':"import {expect,test} from 'vitest'\ntest('glob',()=>{ expect(Object.keys(import.meta.glob('../../data/*.txt')).length).toBe(1) })\n",
  // sharp: a picture by its path, and a vector file, which can name more files.
  'src/a/picture.test.ts':spec("import sharp from 'sharp'\ntest('picture',async()=>{ expect((await sharp(path.resolve('pics',['dot','png'].join('.'))).resize(2).toBuffer({resolveWithObject:true})).info.width).toBe(2) })\n"),
  'src/a/vector.test.ts':spec("import sharp from 'sharp'\ntest('vector',async()=>{ expect((await sharp(path.resolve('pics',['dot','svg'].join('.'))).metadata()).width).toBe(3) })\n"),
  'pics/dot.png':Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64'),
  'pics/dot.svg':'<svg xmlns="http://www.w3.org/2000/svg" width="3" height="3"/>',
  // Opens a file that git does not know.
  'src/a/left.test.ts':spec("test('left',()=>{ expect(fs.readFileSync(path.join(['le','ft'].join(''),'a.txt'),'utf8')).toBe('1') })\n"),
  // Two test files in one worker: the first opens the file, the second only uses what the first left in the module.
  'src/two/a.test.ts':"import {expect,test} from 'vitest'\nimport {kept} from '../lib/kept'\ntest('a',()=>{ expect(kept()).toContain('single') })\n",
  'src/two/b.test.ts':"import {expect,test} from 'vitest'\nimport {kept} from '../lib/kept'\ntest('b',()=>{ expect(kept()).toContain('single') })\n",
  'src/lib/kept.ts':"import * as fs from 'node:fs'\nlet text=''\nexport const kept=()=>text ||= fs.readFileSync(['src','lib','single.ts'].join('/'),'utf8')\n",
  'src/lib/single.ts':"export const single='single'\n",'src/lib/asked.ts':'export const asked=1\n','src/lib/dynamic.ts':'export const x=1\n','src/lib/late-read.ts':'export const l=1\n',
  'src/lib/other.ts':'export const other=1\n','src/other/elsewhere.test.ts':'export const e=1\n','data/x.txt':'x',
}
if (!SHARP) for (const name of Object.keys(FILES)) if (/^pics\/|\/(?:picture|vector)\.test/.test(name)) delete FILES[name]
// A landing tree below this one, so that vitest is found; the gate and the small line are left out, vitest is real.
function world(t) {
  mkdirSync(join(ROOT,'.deploy-temp'),{recursive:true})
  const tree=mkdtempSync(join(ROOT,'.deploy-temp','acp-reads-'))
  t.after(()=>rmSync(tree,{recursive:true,force:true,maxRetries:5}))
  const git=(...a)=>execFileSync('git',['-c','core.hooksPath=none','-c','user.name=F','-c','user.email=f@example.invalid','-c','core.autocrlf=false',...a],{cwd:tree,encoding:'utf8',windowsHide:true}).trim()
  const put=(file,text)=>{ mkdirSync(dirname(join(tree,file)),{recursive:true}); writeFileSync(join(tree,file),text) }
  const commit=files=>{
    for (const [file,text] of Object.entries(files)) text===null ? rmSync(join(tree,file)) : put(file,text)
    git('add','-A'); git('commit','-qm','x','--allow-empty')
    return git('rev-parse','HEAD')
  }
  git('init','-q','-b','landing')
  put('left/a.txt','1')
  const w={tree,put,commit,first:commit(FILES),lines:[],ran:[]}
  const exec=(command,{cwd,log,env})=>{
    const at=command.findIndex(a=>a==='npm.cmd' || a==='node'), args=command.slice(at+1), name=args[0]==='run' ? args[1].slice(5) : /vitest\.(\w+)\.config/.exec(args.join(' '))[1]
    const rest=args[0]==='run' ? ['run','--config','vitest.'+name+'.config.ts',...args.slice(3)] : args.slice(1), fd=openSync(log,'w')
    w.ran.push([name,...rest.filter(a=>/\.test\.ts$/.test(a))])
    try { return spawnSync(process.execPath,[join(VITEST,'vitest.mjs'),...rest,...(name==='two' ? ['--no-isolate'] : [])],{cwd,env,windowsHide:true,stdio:['ignore',fd,fd]}) }
    finally { closeSync(fd) }
  }
  w.go=(mode,env={})=>{
    w.lines=[]; w.ran=[]
    return landingCarry({main:'C:/main',tree,lane:'799',tip:git('rev-parse','HEAD'),part:'sweep',mode,exec,env:{...process.env,NODE_OPTIONS:'',...env},pause:()=>{},print:l=>w.lines.push(l)})
  }
  // The short names of the files that run after a change of FILES, and why. The change is taken back again.
  w.after=(files,env)=>{
    commit(files)
    const {plan}=w.go('dry',env), why=Object.assign({},...plan.map(p=>p.verdict.why))
    git('reset','-q','--hard',w.first)
    const short=f=>f.replace(/^src\/(?:a\/)?|\.test\.ts$/g,'')
    return {run:Object.keys(why).map(short).sort(),why:Object.fromEntries(Object.entries(why).map(([k,v])=>[short(k),v]))}
  }
  return w
}
test('a group that runs beside others gets its own environment, the others the shared one',t=>{
  const dir=mkdtempSync(join(tmpdir(),'acp-beside-')), door=besideExec({env:{...process.env,ACP_X:'shared'}})
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const said=['own',undefined].map((x,i)=>{
    const log=join(dir,i+'.log'), run=door.start([process.execPath,'-p','process.env.ACP_X'],{cwd:dir,log,...(x && {env:{...process.env,ACP_X:x}})})
    door.wait([run],60000)
    return readFileSync(log,'utf8').trim()
  })
  assert.deepEqual(said,['own','shared'])
})

const BLIND=['glob','left','program',...(SHARP ? ['vector'] : [])] // judged by their text, as without the recorder

test('what a test file opened decides; everything it could reach did before',{skip:!FOUR && 'Vitest 4 is not installed'},async t=>{
  const w=world(t), r=w.go('run')
  assert.equal(r.code,0,w.lines.join('\n')+'\n'+readdirSync(join(w.tree,'.deploy-temp')).filter(d=>d.startsWith('799')).flatMap(d=>readdirSync(join(w.tree,'.deploy-temp',d)).filter(f=>f.endsWith('.log')).map(f=>readFileSync(join(w.tree,'.deploy-temp',d,f),'utf8'))).join('\n'))
  const rows=readReads(readsFile(w.tree,'sweep')).rows, row=(name,group='a')=>rows['vitest.'+group+'.config.ts']['src/'+group+'/'+name+'.test.ts']
  await t.test('the record: a row per green file, blind with its reason, no raw lines left',()=>{
    assert.match(row('program').blind,/^runs a program \(node/)
    assert.match(row('left').blind,/^opens left\/a\.txt, which git does not track/)
    if (SHARP) assert.match(row('vector').blind,/^sharp opens pics\/dot\.svg/)
    for (const name of [...(SHARP ? ['picture'] : []),'walk','one','helper','ask','size','dynamic','late','snap','glob']) { assert.equal(row(name).blind,undefined,name); assert.equal(row(name).sha,w.first) }
    assert.deepEqual(readdirSync(join(w.tree,'.deploy-temp')).filter(d=>d.startsWith('799')).flatMap(d=>readdirSync(join(w.tree,'.deploy-temp',d))).filter(f=>f.endsWith('-reads')),[])
  })
  const runs=(name,files,want)=>t.test(name,()=>{
    const got=w.after(files), before=w.after(files,{LANDING_READS:'off'})
    assert.deepEqual(got.run.filter(f=>!BLIND.includes(f)),want,JSON.stringify(got.why,null,1))
    for (const f of BLIND) assert.equal(got.why[f],before.why[f],f)
  })
  await runs('a changed test file elsewhere: only the walk that opens every file runs',{'src/other/elsewhere.test.ts':'export const e=2\n'},['walk'])
  await runs('a changed file that is only asked for: the walk, and the test that wants its size',{'src/lib/asked.ts':'export const asked=22\n'},['size','walk'])
  await runs('the one file that some open',{'src/lib/single.ts':"export const s='single'\n"},['helper','one','two/a','two/b','walk'])
  await runs('a new file in a listed folder',{'src/lib/new.ts':'export const n=1\n'},['helper','one','walk'])
  await runs('a new file in a new folder: the folder above has a new name in it',{'src/new/deep/n.txt':'1'},['helper','one','walk'])
  await runs('a deleted file',{'src/lib/other.ts':null},['helper','one','walk'])
  await runs('a renamed file',{'src/lib/other.ts':null,'src/lib/othr.ts':FILES['src/lib/other.ts']},['helper','one','walk'])
  await runs('a file that a test looked for in vain is there now',{'src/lib/later.ts':'export const n=1\n'},['ask','helper','one','walk'])
  await runs('the module of an import with a name made at run time',{'src/lib/dynamic.ts':'export const x=1 // same\n'},['dynamic','walk'])
  await runs('a new neighbour that takes the place of an imported file',{'src/lib/dynamic.mjs':'export const x=1\n'},['dynamic','helper','one','walk'])
  await runs('a file opened after the end of the test',{'src/lib/late-read.ts':'export const l=2\n'},['late','walk'])
  await runs('the helper that does the reading',{'src/lib/find.ts':FILES['src/lib/find.ts']+'// x\n'},['helper','walk'])
  await runs('a stored snapshot',{'src/a/__snapshots__/snap.test.ts.snap':FILES['src/a/__snapshots__/snap.test.ts.snap']+'\n'},['snap'])
  await runs('a new file beside a listed one outside src',{'data/y.txt':'y'},['snap'])
  if (SHARP) await runs('a picture that sharp opened by its path',{'pics/dot.png':Buffer.from('x')},['picture'])
  await runs('nothing that anybody opened',{'notes.md':'x'},[])
  await t.test('a changed .gitattributes can change files on this disk without a change in git: the text decides',()=>{
    const files={'.gitattributes':'*.md text\n'}
    assert.deepEqual(w.after(files),w.after(files,{LANDING_READS:'off'}))
  })
  await t.test('two test files in one worker: the second, that found the text in the module, runs too when the file changes',()=>{
    assert.equal(row('b','two').c,row('a','two').c)
  })
  await t.test('the reason names the file; the group line counts what the record carried',()=>{
    assert.match(w.after({'src/lib/single.ts':"export const s='single'\n"}).why.one,/^it opens src\/lib\/single\.ts$/)
    assert.match(w.after({'src/lib/new.ts':'1'}).why.one,/^it lists the folder of src\/lib\/new\.ts$/)
    assert.match(w.after({'src/lib/later.ts':'1'}).why.ask,/^it asks whether src\/lib\/later\.ts is there$/)
    w.after({'notes.md':'x'})
    assert.ok(w.lines.some(l=>new RegExp('^a: run '+BLIND.length+', carried '+(SHARP ? 9 : 8)+' \\(by what they opened '+(SHARP ? 9 : 8)+'\\), cannot-judge '+BLIND.length+' ').test(l)),w.lines.join('\n'))
    w.after({'notes.md':'x'},{LANDING_READS:'off'})
    assert.ok(w.lines.some(l=>/^a: run \d+, carried \d, cannot-judge /.test(l)),w.lines.join('\n'))
  })
  await t.test('a file outside git that was asked for is gone or new',()=>{
    const file=readsFile(w.tree,'sweep'), text=readFileSync(file,'utf8'), test='src/a/ask.test.ts', known=readReads(file)
    const sets=Object.fromEntries('clra'.split('').map(k=>[k,new Set()]))
    writeReads(file,[{config:'vitest.a.config.ts',test,sha:w.first,reads:{...sets,c:new Set([test]),a:new Set(['left/a.txt','left/b.txt']),p:new Set(['left/a.txt'])}}])
    assert.ok(!w.after({'notes.md':'x'}).run.includes('ask'))
    w.put('left/b.txt','1'); assert.match(w.after({'notes.md':'x'}).why.ask,/left\/b\.txt is there/); rmSync(join(w.tree,'left/b.txt'))
    rmSync(join(w.tree,'left/a.txt')); assert.match(w.after({'notes.md':'x'}).why.ask,/left\/a\.txt is there/); w.put('left/a.txt','1')
    writeFileSync(file,text); assert.deepEqual(readReads(file),known)
  })
  await t.test('LANDING_READS=off, a missing record and a record of another green: every file is judged by its text, word for word',()=>{
    const files={'src/other/elsewhere.test.ts':'export const e=2\n'}, file=readsFile(w.tree,'sweep'), text=readFileSync(file,'utf8')
    const same=()=>w.lines.slice(1), off=w.after(files,{LANDING_READS:'off'}), offLines=same()
    for (const name of ['walk','one','helper','program']) assert.ok(off.run.includes(name),name+' '+off.run)
    rmSync(file); assert.deepEqual(w.after(files),off); assert.deepEqual(same(),offLines)
    writeFileSync(file,text.replaceAll(w.first,'0'.repeat(40))); assert.deepEqual(w.after(files),off); assert.deepEqual(same(),offLines)
    writeFileSync(file,text)
    assert.ok(readsOn({}) && readsOn({LANDING_READS:'on'}) && !readsOn({LANDING_READS:'0'}))
  })
  await t.test('a run after a change: the carried rows keep their green and their record, the others get new ones',()=>{
    const tip=w.commit({'src/other/elsewhere.test.ts':'export const e=2\n'})
    assert.equal(w.go('run').code,0,w.lines.join('\n'))
    assert.deepEqual(w.ran.map(([g,...files])=>[g,...files.filter(f=>!BLIND.some(b=>f.endsWith('/'+b+'.test.ts')))]),[['a','src/a/walk.test.ts']])
    const now=readReads(readsFile(w.tree,'sweep')).rows['vitest.a.config.ts'], green=readState(stateFile(w.tree,'sweep')).files['vitest.a.config.ts']
    for (const [file,r] of Object.entries(now)) assert.equal(r.sha,green[file],file)
    assert.equal(now['src/a/walk.test.ts'].sha,tip); assert.equal(now['src/a/one.test.ts'].sha,w.first)
  })
  await t.test('a red has no record, and off records nothing',()=>{
    w.commit({'src/lib/single.ts':"export const s='x'\n"})
    assert.equal(w.go('run').code,1)
    assert.equal(readReads(readsFile(w.tree,'sweep')).rows['vitest.a.config.ts']['src/a/one.test.ts'],undefined)
    w.commit({'src/lib/single.ts':FILES['src/lib/single.ts']})
    rmSync(readsFile(w.tree,'sweep'))
    assert.equal(w.go('run',{LANDING_READS:'off'}).code,0,w.lines.join('\n'))
    assert.ok(!existsSync(readsFile(w.tree,'sweep')))
  })
})
