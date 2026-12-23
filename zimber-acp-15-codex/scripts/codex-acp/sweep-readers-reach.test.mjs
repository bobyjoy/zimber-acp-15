import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {BOUNDED_READS,broadInput,reachFacts,reachContext,fileReaches,reachIndex,reachMeets} from './sweep-readers.mjs'

function repo(files) {
  const root=mkdtempSync(join(tmpdir(),'sr-reach-'))
  const git=(...a)=>execFileSync('git',a,{cwd:root,stdio:'pipe'})
  git('init','-q')
  for (const [f,text] of Object.entries(files)) { mkdirSync(dirname(join(root,f)),{recursive:true}); writeFileSync(join(root,f),text) }
  git('add','-A'); git('-c','user.email=a@b','-c','user.name=t','commit','-qm','x')
  return {root,done:()=>rmSync(root,{recursive:true,force:true})}
}
const reach=(r,tests)=>{
  const ctx=reachContext(r.root); ctx.cache=join(r.root,'.cache')
  return fileReaches(r.root,tests,ctx)
}

test('m3a: a literal toMatchFileSnapshot path is a read relative to the test file',()=>{
  const f=reachFacts('src/a/__tests__/x.test.ts',"expect(html).toMatchFileSnapshot('./__snapshots__/x.html')\nexpect(y).toMatchFileSnapshot('../fixtures/y.txt')")
  assert.deepEqual(f.always,[])
  assert.ok(f.reads.includes('src/a/__tests__/__snapshots__/x.html'))
  assert.ok(f.reads.includes('src/a/fixtures/y.txt'))
})
test('m3b: a non-literal toMatchFileSnapshot path makes the test always',()=>{
  const f=reachFacts('src/a/x.test.ts',"expect(html).toMatchFileSnapshot(name)")
  assert.equal(f.always.length,1)
})
test('m3c: the sibling __snapshots__ folder is in the reach',()=>{
  const r=repo({'src/a/__tests__/x.test.ts':"expect(1).toMatchSnapshot()",'src/a/__tests__/__snapshots__/x.test.ts.snap':'s'})
  try {
    const x=reach(r,['src/a/__tests__/x.test.ts']).get('src/a/__tests__/x.test.ts')
    assert.ok(x.paths.includes('src/a/__tests__/__snapshots__/'))
    assert.equal(reachMeets(x.paths,reachIndex(['src/a/__tests__/__snapshots__/x.test.ts.snap'])),'src/a/__tests__/__snapshots__/x.test.ts.snap')
  } finally { r.done() }
})

test('m1: a deleted file shadowed by another file for the same import still selects the test',()=>{
  const r=repo({'src/lib/u/index.ts':'export const a=2','src/lib/u.test.ts':"import {a} from './u'\nvoid a"})
  try {
    const x=reach(r,['src/lib/u.test.ts']).get('src/lib/u.test.ts')
    assert.equal(reachMeets(x.paths,reachIndex(['src/lib/u.ts'])),'src/lib/u.ts')
  } finally { r.done() }
})

test('m2: identical files in two folders each keep their own data.json in the reach (cache keyed by sha and path)',()=>{
  const body="import {readFileSync} from 'node:fs'\nimport {join} from 'node:path'\nreadFileSync(join(__dirname,'data.json'))"
  const r=repo({'a/x.test.ts':body,'b/x.test.ts':body,'a/data.json':'1','b/data.json':'2'})
  try {
    const first=reach(r,['a/x.test.ts']) // writes the cache entry for the shared blob
    assert.ok(first.get('a/x.test.ts').paths.includes('a/data.json'))
    const both=reach(r,['b/x.test.ts'])
        assert.ok(both.get('b/x.test.ts').paths.includes('b/data.json'))
    assert.ok(!both.get('b/x.test.ts').paths.includes('a/data.json'))
      } finally { r.done() }
})

test('b1: a service-a script is not a broad input',()=>{
  for (const p of ['service-a/sub/server.mjs','service-b/x.json','service-a/a.md']) assert.equal(broadInput(p),false,p)
})
test('b2: package files in the service folders stay broad',()=>{
  for (const p of ['service-a/package.json','service-a/sub/package.json','service-b/package-lock.json']) assert.equal(broadInput(p),true,p)
})
test('b3: config and env files in the service folders stay broad',()=>{
  for (const p of ['service-b/x.config.mjs','service-a/.env','service-a/tsconfig.json']) assert.equal(broadInput(p),true,p)
})
test('b4: a test importing a changed service-a file is reached; one that does not is not',()=>{
  const r=repo({'src/a/x.test.ts':"import '../../service-a/sub/server.mjs'",'src/b/y.test.ts':"import '../a/other'",'service-a/sub/server.mjs':'export {}','src/a/other.ts':'export {}'})
  try {
    const m=reach(r,['src/a/x.test.ts','src/b/y.test.ts'])
    const idx=reachIndex(['service-a/sub/server.mjs'])
    assert.equal(reachMeets(m.get('src/a/x.test.ts').paths,idx),'service-a/sub/server.mjs')
    assert.equal(reachMeets(m.get('src/b/y.test.ts').paths,idx),'')
  } finally { r.done() }
})

test('s1: a child process in a runtime import is lenient by default and cannot-judge with strict',()=>{
  const r=repo({'src/a/x.test.ts':"import './run'",'src/a/run.ts':"import {spawn} from 'node:child_process'\nvoid spawn",
    'src/a/y.test.ts':"import './z'",'src/a/z.ts':'export {}'})
  try {
    const tests=['src/a/x.test.ts','src/a/y.test.ts'], ctx=()=>{ const c=reachContext(r.root); c.cache=join(r.root,'.cache'); return c }
    const plain=fileReaches(r.root,tests,ctx())
    assert.equal(plain.get('src/a/x.test.ts').always,false)
    assert.deepEqual(plain,fileReaches(r.root,tests,ctx(),{}))
    const strict=fileReaches(r.root,tests,ctx(),{strict:true})
    assert.equal(strict.get('src/a/x.test.ts').always,true)
    assert.equal(strict.get('src/a/x.test.ts').why,'child_process in src/a/run.ts')
    assert.deepEqual(strict.get('src/a/x.test.ts').files.sort(),['src/a/run.ts','src/a/x.test.ts'])
    assert.equal(strict.get('src/a/y.test.ts').always,false)
  } finally { r.done() }
})

// acp.39: a file whose run-time paths were judged by hand, bound to one blob.
const FACE="import {existsSync} from 'node:fs'\nconst find=()=>[1].map(n=>existsSync(String(n)))\nexport const face=find\n"
const UNKNOWN='fs path known only at run time (existsSync)'
const faces={
  'vitest.a.config.ts':"import {defineConfig} from 'vitest/config'\nexport default defineConfig({test:{environment:'node',include:['src/a/*.test.ts']}})\n",
  'src/r/face.ts':FACE,
  'src/r/other.ts':FACE.replace('face','other'),
  'src/a/one.test.ts':"import '../r/face'",
  'src/a/two.test.ts':"import '../r/face'\nimport '../r/other'",
  'src/a/three.test.ts':"import {existsSync} from 'node:fs'\nimport '../r/face'\n[1].map(n=>existsSync(String(n)))",
  'src/a/four.test.ts':"import {execFileSync} from 'node:child_process'\nimport '../r/face'\nvoid execFileSync",
  'src/a/none.test.ts':'export {}',
}
const names=['one','two','three','four','none'].map(n=>'src/a/'+n+'.test.ts')
const context=r=>{ const c=reachContext(r.root); c.cache=join(r.root,'.cache'); return c }
const entry=(ctx,extra)=>({file:'src/r/face.ts',blob:ctx.blob.get('src/r/face.ts'),root:'node_modules',clears:[UNKNOWN],why:'test',...extra})
const always=(r,ctx,options)=>{ const m=fileReaches(r.root,names,ctx,options); return names.filter(n=>m.get(n).always).map(n=>n.slice(6,-8)) }

test('k1: an entry at its blob clears that file only; a second reason, in the test or in another file, stays always',()=>{
  const r=repo(faces)
  try {
    const ctx=context(r)
    assert.deepEqual(always(r,ctx,{bounded:[]}),['one','two','three','four'])
    assert.deepEqual(always(r,ctx,{bounded:[entry(ctx)]}),['two','three','four'])
    const two=fileReaches(r.root,names,ctx,{bounded:[entry(ctx)]}).get('src/a/two.test.ts')
    assert.equal(two.why,UNKNOWN+' in src/r/other.ts')
  } finally { r.done() }
})
test('k2: at another blob the entry is ignored, and a reason it does not name stays',()=>{
  const r=repo(faces)
  try {
    const ctx=context(r)
    assert.deepEqual(always(r,ctx,{bounded:[entry(ctx,{blob:'0'.repeat(40)})]}),['one','two','three','four'])
    assert.deepEqual(always(r,ctx,{bounded:[entry(ctx,{clears:['fs path known only at run time (openSync)']})]}),['one','two','three','four'])
  } finally { r.done() }
})
test("k3: the landing's strict carry takes no entry",()=>{
  const r=repo(faces)
  try {
    const ctx=context(r)
    assert.deepEqual(always(r,ctx,{bounded:[entry(ctx)],strict:true}),['one','two','three','four'])
  } finally { r.done() }
})
test('k4: a lock or package file runs every group whole, a file under the read root reaches the tests that read it',()=>{
  const r=repo(faces)
  try {
    const ctx=context(r), m=fileReaches(r.root,names,ctx,{bounded:[entry(ctx)]})
    for (const f of ['package.json','package-lock.json','node_modules/some-font/package.json']) assert.equal(broadInput(f),true,f)
    const met=f=>names.filter(n=>reachMeets(m.get(n).paths,reachIndex([f])))
    for (const f of ['node_modules/some-font/ttf/Some.ttf','src/node_modules/some-font/ttf/Some.ttf'])
      assert.deepEqual(met(f),names.filter(n=>!n.includes('none')),f)
    assert.ok(met('src/r/face.ts').includes('src/a/one.test.ts'))
  } finally { r.done() }
})
test('k5: each stored entry names exactly the reasons its file has at its blob',()=>{
  const cwd=dirname(fileURLToPath(import.meta.url))
  for (const b of BOUNDED_READS) {
    const text=execFileSync('git',['cat-file','blob',b.blob],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']})
    assert.deepEqual([...reachFacts(b.file,text).always].sort(),[...b.clears].sort(),b.file)
    assert.ok(b.why && b.root)
  }
})
