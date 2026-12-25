import assert from 'node:assert/strict'
import test from 'node:test'
import {listedFolders} from './listed-folders.mjs'

const FS="import {readdirSync,readFileSync} from 'node:fs'\nimport path from 'node:path'\nconst ROOT=process.cwd()\n"
const of=(text,file='src/lib/a/__tests__/x.test.ts')=>listedFolders(file,text)?.sort() ?? null
const same=(text,want)=>assert.deepEqual(of(FS+text),want,text)

test('the folders a walker of the file can list',()=>{
  same("for (const n of readdirSync(path.join(ROOT,'db/migrations'))) readFileSync(n)",['db/migrations'])
  same("const walk=(d:string):string[]=>readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory() ? walk(path.join(d,e.name)) : [e.name])\nwalk(path.join(ROOT,'src','app'))",['src/app'])
  same("function walk(d:string){ for (const n of readdirSync(d)) { const f=`${d}/${n}`; walk(f) } }\nwalk('src/lib/video')",['src/lib/video'])
  same("const DIRS=['src/app','src/components'] as const\nconst walk=(d:string)=>readdirSync(path.join(ROOT,d))\nfor (const d of DIRS) walk(d)\nwalk('docs')",['docs','src/app','src/components'])
  same("const walk=(d:string)=>readdirSync(d)\n;['src/app'].flatMap(walk); ['src/x'].forEach((d)=>walk(d))",['src/app','src/x'])
  // two callers of one helper that adds a part each time
  same("const list=(d:string)=>readdirSync(d)\nconst both=(q:string)=>{ list(path.join(q,'a')); list(path.join(q,'b')) }\nconst top=(z:string)=>both(z)\ntop('src/lib')",['src/lib/a','src/lib/b'])
  same("readdirSync(ROOT)",[''])
  same("const walk=(d:string)=>readdirSync(path.join(ROOT,d))\nfunction f(x:string){ walk(x) }\nfor (const q of [process.argv[2]]) readFileSync(q)\nf('src/lib')",['src/lib'])
  assert.deepEqual(of("import {fileURLToPath} from 'node:url'\nimport fs from 'node:fs'\nfs.readdirSync(fileURLToPath(new URL('./goldens',import.meta.url)))"),['src/lib/a/__tests__/goldens'])
})
test('a folder outside the tree holds no changed file; an everyday word is no listing',()=>{
  same("import {mkdtempSync} from 'node:fs'\nimport os from 'node:os'\nconst dir=mkdtempSync(path.join(os.tmpdir(),'x-'))\nreaddirSync(dir)",[])
  assert.deepEqual(of("const cp=(n:number)=>String.fromCodePoint(n)\ncp(3); page.watch({id:1})\n"),[])
  assert.deepEqual(of("import * as cp from 'node:child_process'\nimport {readFileSync} from 'node:fs'\ncp.execSync('x')\nfor (const [cp2,cp] of pairs) use(cp)\n".replace('* as cp','* as watch').replace('cp.execSync','watch.execSync')),[])
  assert.deepEqual(of("export const plain=1\n// readdirSync(everything)\n"),[])
})
test('anything it cannot follow is null, and the test runs',()=>{
  for (const text of [
    "export const walk=(d:string)=>readdirSync(d)\nwalk('src/app')", // other files call it too
    "const walk=(d:string)=>readdirSync(d)\nexport {walk}\nwalk('src/app')",
    "const walk=(d:string)=>readdirSync(d)\nhand(walk)\nwalk('src/app')",
    "const list=readdirSync\nlist('src/app')","hand({readdirSync})","hand(readdirSync)","import * as fs from 'node:fs'\nfs['readdirSync']('src/app')",
    "import {readdirSync as r} from 'node:fs'\nr('src/app')",
    "let d='src/app'\nd=other()\nreaddirSync(d)","readdirSync(process.env.DIR!)","readdirSync(path.dirname(given))",
    "const DIRS=['src/app']\nDIRS.push(more)\nfor (const d of DIRS) readdirSync(d)","const DIRS=['src/app']\nfill(DIRS)\nfor (const d of DIRS) readdirSync(d)",
    "const up=(d:string)=>{ readdirSync(d); up(path.join(d,'..')) }\nup('src/app/x')","readdirSync(path.join(ROOT,'..'))","readdirSync(path.resolve(ROOT,'src/app',given))",
    "const walk=(d:string)=>readdirSync(d)\n{ const {d}=given; walk(d) }\nwalk('src/app')",
    "import {globSync} from 'node:fs'\nglobSync('src/app/*.ts')","const {readdirSync:q}=await import('node:fs')\nq('src/app')","const {readdirSync:z,...all}=fs",
  ]) same(text,null)
  assert.deepEqual(of("const {readdirSync}=await import('node:fs')\nreaddirSync('src/app')"),['src/app'])
})
