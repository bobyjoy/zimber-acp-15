import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {connected,linesFor,moduleFacts,openRecords,record} from './connected.mjs'

const settings={entries:['app/**','start.ts'],sources:['app/**','lib/**'],tests:['**/*.test.*']}
function world(t) {
  const tree=mkdtempSync(join(tmpdir(),'acp connected '))
  t.after(()=>rmSync(tree,{recursive:true,force:true}))
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','core.autocrlf=false',...args],
    {cwd:tree,encoding:'utf8',windowsHide:true}).trim()
  const commit=files=>{
    for (const [f,text] of Object.entries(files)) { mkdirSync(dirname(join(tree,f)),{recursive:true}); writeFileSync(join(tree,f),text) }
    git('add','--',...Object.keys(files)); git('commit','-qm','fixture'); return git('rev-parse','HEAD')
  }
  git('init','-q','-b','dev')
  const base=commit({'.gitignore':'.deploy-temp/\n','.planning/acp-limits.json':JSON.stringify({connected:settings}),
    'app/page.tsx':"import {old} from '../lib/old'\nexport default function Page(){ return old() }\n",'lib/old.ts':'export const old=()=>1\n','start.ts':'export const run=1\n'})
  return {tree,git,commit,base,ask:(sha,opts)=>connected({tree,base,sha,...opts})}
}

test('a file only its own test imports is built, not connected; a file the page reaches through another is connected',t=>{
  const w=world(t)
  const a=w.ask(w.commit({'lib/dead.ts':'export const dead=1\n','lib/dead.test.ts':"import './dead'\n",'lib/deeper.ts':'export const deeper=1\n',
    'lib/dead-too.ts':"import {deeper} from './deeper'\nexport const x=deeper\n",
    'lib/live.ts':"import {leaf} from './leaf'\nexport function live(){ return leaf }\n",'lib/leaf.ts':'export const leaf=2\n',
    'app/page.tsx':"import {old} from '../lib/old'\nimport {live} from '../lib/live'\nexport default function Page(){ return old()+live() }\n"}))
  assert.equal(a.state,'built, not connected')
  assert.deepEqual(a.files,['lib/dead-too.ts','lib/dead.ts','lib/deeper.ts'])
  assert.deepEqual(a.names,[])
  assert.match(linesFor(a)[0],/^BUILT, NOT CONNECTED: 3 added files/)
  assert.equal(linesFor(a,3).length,3)
})
test('an import nobody uses, a name nobody calls and a type connect nothing',t=>{
  const w=world(t)
  // live.ts is loaded, but its only user is a function no page calls: the added file behind it is not reached either.
  const a=w.ask(w.commit({'lib/behind.ts':'export const behind=1\n','lib/types.ts':'export interface T { a: number }\n',
    'lib/old.ts':"import {behind} from './behind'\nimport type {T} from './types'\nexport const old=()=>1\nexport function next(v:T){ return behind }\nexport const _resetForTest=()=>0\n"}))
  assert.deepEqual([a.files,a.names],[['lib/behind.ts'],[{file:'lib/old.ts',names:['next']}]])
})
test('the ways a name is taken: star, rename, namespace, default, run-time import with its names, a file started by path, code on load',t=>{
  const w=world(t)
  const page=body=>body+"\nexport default function Page(){ return use() }\n"
  const a=w.ask(w.commit({
    'lib/star.ts':'export const s1=1\nexport const s2=1\n','lib/index.ts':"export * from './star'\nexport {d as renamed} from './default'\n",
    'lib/default.ts':'export const d=1\nexport default function main(){}\n','lib/space.ts':'export const n1=1\nexport const n2=1\n',
    'lib/late.ts':'export const l1=1\nexport const l2=1\nexport const l3=1\nexport const l4=1\n','lib/whole.ts':'export const w1=1\n',
    'lib/worker.ts':'export const job=1\n','lib/register.ts':"import {add} from './table'\nadd(1)\n",'lib/table.ts':'export const add=(n:number)=>n\n',
    'app/page.tsx':page(`import main from '../lib/default'
import {s1,renamed} from '../lib'
import * as space from '../lib/space'
import '../lib/register'
async function use(){ const {l1}=await import('../lib/late'); (await import('../lib/late')).l2; import('../lib/late').then(m=>m.l3); const all=await import('../lib/whole'); go(all)
  new Worker(new URL('../lib/worker.ts',import.meta.url)); return main()+s1+renamed+space.n1 }`),
  }))
  assert.deepEqual(a.names,[{file:'lib/late.ts',names:['l4']},{file:'lib/space.ts',names:['n2']},{file:'lib/star.ts',names:['s2']}])
  assert.deepEqual(a.files,[])
})
test('names of objects do not break the reader',()=>{
  const m=moduleFacts('a.ts','export const toString=1\nexport function constructor(){}\n')
  assert.deepEqual(Object.keys(m.exports),['toString','constructor'])
})
test('the plan names the later plan that connects it: only an open plan counts',t=>{
  const w=world(t), plan=by=>'---\nphase: 7\nconnected_by: '+by+'\n---\n# x\n', at=n=>'.planning/phases/7/'+n
  const sha=w.commit({'lib/dead.ts':'export const dead=1\n',[at('7-01-PLAN.md')]:plan('[7-02]'),[at('7-02-PLAN.md')]:'# later\n'})
  assert.equal(w.ask(sha,{plan:'7-01'}).state,'built, connected by 7-02')
  assert.equal(w.ask(sha).state,'built, not connected')
  assert.equal(w.ask(sha,{plan:'U7',later:['9001']}).state,'built, connected by 9001')
  const done=w.commit({[at('7-02-SUMMARY.md')]:'done\n'})
  assert.equal(w.ask(done,{plan:'7-01'}).state,'built, not connected')
  assert.equal(w.ask(w.commit({[at('7-01-PLAN.md')]:plan('7-99')}),{plan:'7-01'}).state,'built, not connected')
})
test('the register keeps the state until the main line reaches the files',t=>{
  const w=world(t)
  record(w.tree,{lane:'900',...w.ask(w.commit({'lib/dead.ts':'export const dead=1\n'}),{plan:'Row 7: x'})})
  record(w.tree,{lane:'901',plan:'fine',state:'connected',files:[],names:[]})
  assert.deepEqual(openRecords(w.tree),[{lane:'900',plan:'Row 7: x',state:'built, not connected',open:1}])
  w.commit({'app/other.tsx':"import {dead} from '../lib/dead'\nexport default ()=>dead\n"})
  assert.deepEqual(openRecords(w.tree),[])
})
test('no setting: off, said in words; the command ends 3 for not connected and 2 for no answer',t=>{
  const w=world(t), run=(...args)=>spawnSync(process.execPath,['--no-warnings',fileURLToPath(new URL('./connected.mjs',import.meta.url)),...args],
    {cwd:w.tree,encoding:'utf8',windowsHide:true})
  const sha=w.commit({'lib/dead.ts':'export const dead=1\n'})
  assert.equal(run('--base='+w.base).status,3)
  assert.equal(run('--base='+sha).status,0)
  assert.equal(run('--base=nothing').status,2)
  assert.match(connected({tree:w.tree,base:w.base,settings:null}).off,/no "connected" setting/)
})
