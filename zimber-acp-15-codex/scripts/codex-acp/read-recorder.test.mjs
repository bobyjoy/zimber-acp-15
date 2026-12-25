// read-recorder.cjs: every way to open, list or ask for a file ends in the record, under its own kind.
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import test from 'node:test'
import {digest,gather,readerEnv} from './landing-reads.mjs'

const put=(dir,files)=>{ for (const [f,text] of Object.entries(files)) { mkdirSync(dirname(join(dir,f)),{recursive:true}); writeFileSync(join(dir,f),text) } }
// A stand-in for a vitest worker: BODY runs as the test file one.test.ts, then the worker says that it has ended, and AFTER runs.
async function worker(t,body,{after='',env={},name='vitest/dist/workers/forks.js'}={}) {
  const home=mkdtempSync(join(tmpdir(),'acp reads ')), tree=join(home,'tree'), out=join(home,'out')
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  put(tree,{'a.txt':'a','b.txt':'b','dir/x.txt':'x','dir/deep/y.txt':'y','m.cjs':"module.exports=require('./n.cjs')",'n.cjs':'module.exports=1',
    'e.mjs':"export {two} from './f.mjs'\n",'f.mjs':'export const two=2\n','data.json':'{"a":1}','.env.x':'','node_modules/p/i.txt':'p'})
  put(home,{'package.json':'{"type":"module"}',[name]:`
import fs,{readFileSync,existsSync,statSync,readdirSync,createReadStream,readFile,stat,realpathSync,globSync,opendirSync,mkdtempSync,writeFileSync,openSync,closeSync} from 'node:fs'
import * as fsp from 'node:fs/promises'
import child from 'node:child_process'
import {Worker} from 'node:worker_threads'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {promisify} from 'node:util'
import path from 'node:path'
const tree=process.cwd(), at=p=>path.join(tree,p), require=createRequire(at('x.js')), url=p=>at(p).replaceAll('\\\\','/')
globalThis.__vitest_worker__={ctx:{files:[{filepath:at('one.test.ts')}]},evaluatedModules:{idToModuleMap:new Map([
  [url('src/m.ts'),{file:url('src/m.ts')}],[url('src/raw.txt')+'?raw',{}],['\\0virtual',{}],['mock:x',{}]])}}
${body}
const done=()=>process.send({__vitest_worker_response__:true,type:'testfileFinished'})
done()
${after}
process.disconnect()
`})
  mkdirSync(out)
  const child=fork(join(home,name),[],{cwd:tree,env:readerEnv({...process.env,...env},{dir:out,tree}),stdio:['ignore','ignore','pipe','ipc']})
  let errors=''
  child.stderr.on('data',d=>{ errors+=d })
  const code=await new Promise(end=>child.once('exit',end))
  const raw=gather(out).get('one.test.ts'), of=kind=>[...raw?.[kind] ?? []].filter(p=>!/^src\/(?:m\.ts|raw\.txt)$/.test(p)).sort()
  return {code,errors,raw,of,tree,out}
}
const reads=(name,body,want)=>test(name,async t=>{
  const r=await worker(t,body)
  assert.equal(r.code,0,r.errors)
  assert.ok(r.raw,'no record')
  for (const [kind,list] of Object.entries({b:[],o:[],...want})) assert.deepEqual(r.of(kind),list,kind)
})

reads('content, by every door of node:fs',`
readFileSync('a.txt'); fs.readFileSync(at('dir/x.txt')); await fsp.readFile(pathToFileURL(at('b.txt')))
await new Promise(end=>createReadStream('dir/deep/y.txt').on('close',end).resume())
await new Promise(end=>new fs.ReadStream('n.cjs').on('close',end).resume())
await new Promise(end=>readFile('e.mjs',end)); await promisify(fs.readFile)('f.mjs')
closeSync(openSync('data.json')); await (await fsp.open('m.cjs')).close()
readFileSync(at('node_modules/p/i.txt')); process.loadEnvFile('.env.x')`,
{c:['.env.x','a.txt','b.txt','data.json','dir/deep/y.txt','dir/x.txt','e.mjs','f.mjs','m.cjs','n.cjs'],l:[],a:[]})

reads('names: a folder, a folder with all below, a glob',`
readdirSync('dir'); await fsp.readdir('dir/deep',{withFileTypes:true}); opendirSync(tree).closeSync()
readdirSync('dir',{recursive:true}); globSync('*.txt',{cwd:at('dir/deep')}); fs.mkdirSync('new')`,
{l:['','dir','dir/deep'],r:['dir','dir/deep'],c:[],w:['new']})

reads('asked for: exists, stat, realpath, access, also of what is not there',`
existsSync('a.txt'); existsSync('gone.txt'); statSync('b.txt').isFile(); await fsp.stat('dir'); realpathSync('dir/x.txt'); realpathSync.native('n.cjs')
await fsp.access('m.cjs'); await new Promise(end=>stat('e.mjs',end)); await promisify(fs.exists)('f.mjs'); statSync('none',{throwIfNoEntry:false})`,
{a:['a.txt','b.txt','dir','dir/x.txt','e.mjs','f.mjs','gone.txt','m.cjs','n.cjs','none'],c:[],l:[]})

reads('the size or the time of a file is its content, those of a folder are its names',`
if (statSync('a.txt').size!==1) throw Error('size'); if (!((await fsp.stat('b.txt')).mtimeMs>0)) throw Error('time')
if (!(fs.lstatSync('n.cjs').mtime instanceof Date)) throw Error('date'); void {...statSync('m.cjs')}
await new Promise(end=>stat('e.mjs',(error,s)=>{ void s.size; end() })); void statSync('dir').mtimeMs; if (typeof statSync('f.mjs',{bigint:true}).size!=='bigint') throw Error('bigint')`,
{c:['a.txt','b.txt','e.mjs','f.mjs','m.cjs','n.cjs'],l:['dir']})

reads('modules: what require() and an import() of node itself load, with all below',`
require('./m.cjs'); require('./data.json'); await new Function('p','return import(p)')(pathToFileURL(at('e.mjs')).href)`,
{c:['data.json','e.mjs','f.mjs','m.cjs','n.cjs']})
test('the modules that vitest handed over are opened files, without their query; a name that is no file is none',async t=>{
  assert.deepEqual([...(await worker(t,'')).raw.c].sort(),['src/m.ts','src/raw.txt'])
})

reads('a relative path means the folder of that moment',`process.chdir('dir'); readFileSync('x.txt'); process.chdir('deep'); readFileSync('y.txt'); existsSync('x.txt')`,
{c:['dir/deep/y.txt','dir/x.txt'],a:['dir/deep/x.txt']})

for (const [name,body,why] of [
  ['spawn',"await new Promise(end=>child.spawn(process.execPath,['-v']).on('exit',end))",/^runs a program \(node/],
  ['exec',"await promisify(child.exec)('git --version')",/^runs a program/],
  ['spawnSync',"child.spawnSync('git',['--version'])",/^runs a program \(git\)/],
  ['execSync',"child.execSync('git --version')",/^runs a program \(git\)/],
  ['execFileSync',"child.execFileSync('git',['--version'])",/^runs a program \(git\)/],
  ['a thread',"await new Promise(end=>new Worker('0',{eval:true}).on('exit',end))",/^starts a thread/],
  ['a native module',"try { process.dlopen({exports:{}},at('a.txt')) } catch {}",/^loads a native module \(a\.txt\)/],
  ['a link into the tree',"fs.symlinkSync(at('dir'),at('link'),'junction')",/^links to dir/],
  ['node:sqlite',"process.getBuiltinModule('node:sqlite')",/^uses node:sqlite/],
  ['a copy of a folder',"fs.cpSync('dir','copy',{recursive:true})",/^copies dir/],
  ['a glob out of its folder',"globSync('../*.txt',{cwd:at('dir')})",/^globs outside/],
]) test('blind: '+name,async t=>{
  const r=await worker(t,body)
  assert.equal(r.code,0,r.errors)
  assert.match(r.of('b').join(' '),why)
})
test('temp files, node itself and the packages are not worth a line',async t=>{
  const r=await worker(t,"const d=mkdtempSync(path.join(process.env.TEMP ?? '/tmp','acp-r-')); writeFileSync(path.join(d,'a'),'1'); readFileSync(path.join(d,'a')); fs.rmSync(d,{recursive:true}); statSync(process.execPath).size; readdirSync(at('node_modules/p'))")
  assert.equal(r.code,0,r.errors)
  for (const kind of 'clrawob') assert.deepEqual(r.of(kind),[],kind)
})

test('a read after the end of the test file is written at once, and counts',async t=>{
  const r=await worker(t,"const later=new Promise(end=>setTimeout(end,30)).then(()=>{ readFileSync('b.txt'); process.kill(process.pid,'SIGKILL') })",{after:'await later'})
  assert.notEqual(r.code,0)
  assert.deepEqual(r.of('c'),['b.txt'])
})
test('a worker that never came to the end of its test file has no record',async t=>{
  assert.equal((await worker(t,"readFileSync('a.txt'); process.kill(process.pid,'SIGKILL')")).raw,undefined)
})
test('two test files in one worker: the reads of both count for both',async t=>{
  const r=await worker(t,"readFileSync('a.txt')",{after:"globalThis.__vitest_worker__.ctx={files:[{filepath:at('two.test.ts')}]}; readFileSync('b.txt'); done()"})
  assert.deepEqual(r.of('c'),['a.txt','b.txt'])
  const two=gather(r.out).get('two.test.ts')
  assert.ok(two.c.has('a.txt') && two.c.has('b.txt'))
})
test('the test sees nothing of the recorder: its settings, its programs, the names and errors of node:fs',async t=>{
  const r=await worker(t,`if (Object.keys(process.env).some(k=>/LANDING_READS/i.test(k)) || process.env.NODE_OPTIONS!==process.env.WANT) throw Error('settings '+process.env.NODE_OPTIONS)
if (readFileSync.name!=='readFileSync' || readFileSync.length!==2 || typeof fs.realpathSync.native!=='function') throw Error('names')
let code; try { readFileSync('gone') } catch (e) { code=e.code } if (code!=='ENOENT') throw Error('errors')`,{env:{NODE_OPTIONS:'--no-deprecation',WANT:'--no-deprecation'}})
  assert.equal(r.code,0,r.errors)
})
test('it sleeps in every program that is no vitest worker',async t=>{
  const r=await worker(t,"if (!process.env.LANDING_READS_DIR) throw Error('awake'); readFileSync('a.txt')",{name:'main.js'})
  assert.equal(r.code,0,r.errors)
  assert.deepEqual(readdirSync(r.out),[])
})

test('digest: its own files are nothing, an untracked one makes it blind, a missing one is asked for',async t=>{
  const r=await worker(t,"writeFileSync('own.txt','1'); readFileSync('own.txt'); fs.mkdirSync('tmp-1/x',{recursive:true}); readdirSync('tmp-1'); try { readFileSync('gone.txt') } catch {} existsSync('dir/x.txt'); existsSync('e.mjs')")
  const names=files=>({files:new Set(files),folders:new Set(['','dir']),has:p=>files.includes(p) || p==='dir' || p===''})
  const kept=digest(r.raw,{tree:r.tree,names:names(['src/m.ts','src/raw.txt','dir/x.txt'])})
  assert.deepEqual(Object.fromEntries(Object.entries(kept).map(([k,v])=>[k,[...v].sort()])),
    {c:['src/m.ts','src/raw.txt'],l:[],r:[],a:['dir/x.txt','e.mjs','gone.txt'],p:['e.mjs']})
  writeFileSync(join(r.tree,'left.txt'),'x')
  assert.match(digest({c:new Set(['left.txt'])},{tree:r.tree,names:names([])}).blind,/left\.txt, which git does not track/)
  assert.match(digest({o:new Set(['C:/z'])},{tree:r.tree,names:names([])}).blind,/outside the tree/)
  assert.equal(digest(undefined,{}).blind,'no record of its reads')
})
