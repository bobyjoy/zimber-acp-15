import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {inspectReaders, broadInput} from './sweep-readers.mjs'

const config='vitest.small.config.ts', suite='src/lib/unit.test.ts'
const definition=`import path from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  test:{environment:'node',include:['src/lib/**/*.test.ts'],testTimeout:60_000},
  resolve:{alias:{'server-only':path.resolve(__dirname,'test/stubs/server-only.ts'),
    '@':path.resolve(__dirname,'src')}}
})`
const fixture={
  [config]:definition,
  [suite]:`import {test} from 'vitest'
    import {value} from '@/lib/index'
    test('value',()=>value())`,
  'src/lib/index.ts':"export {value} from './unit'",
  'src/lib/unit.ts':"import 'server-only'; export const value=()=>import('./leaf')",
  'test/stubs/server-only.ts':'export {}',
  'src/lib/leaf.ts':'export const answer = 42',
  'src/unused.ts':'export {}',
  '.planning/notes.md':'original'
}
function check(paths, changes={}, files=[suite]) {
  const tree={...fixture,...changes}
  return inspectReaders({config, files, tracked:new Set(Object.keys(tree)),
    changed:paths, read:path=>tree[path]})
}

test('requires a disjoint whole selection and follows aliases, re-exports, dynamic literals and stubs',()=>{
  assert.deepEqual(check(['src/unused.ts']).read.sort(),Object.keys(fixture)
    .filter(p=>!['src/unused.ts','.planning/notes.md'].includes(p)).sort())
  for (const path of [suite,config,'src/lib/index.ts','src/lib/unit.ts','src/lib/leaf.ts','test/stubs/server-only.ts'])
    assert.throws(()=>check([path]),/changed/)
  // The added or deleted path can be absent from the resolved tree.
  for (const path of ['src/lib/new.test.ts','src/lib/leaf.js','src/lib/leaf/index.ts','src/LIB/Leaf.ts'])
    assert.throws(()=>check([path]),/changed/)
  assert.throws(()=>check([],{ 'src/lib/lost.test.ts':'export {}' }),/selection/)
  assert.throws(()=>check([],{},[suite,suite]),/selection/)
})

test('bounds literal text and negative readers, including .planning outside the import graph',()=>{
  const reader={'src/lib/leaf.ts':`import { readFileSync, existsSync } from 'node:fs'
    readFileSync('.planning/notes.md','utf8')
    existsSync('docs/missing.md')`}
  const proof=check(['docs/other.md'],reader)
  assert.ok(proof.read.includes('.planning/notes.md'))
  assert.ok(proof.read.includes('docs/missing.md'))
  for (const path of ['.planning/notes.md','docs/missing.md','docs/missing.md/data'])
    assert.throws(()=>check([path],reader),/changed/)
})

test('unbounded readers, dynamic paths, unknown modules and non-literal configuration must run',()=>{
  for (const source of [
    "import {readFileSync} from 'node:fs'; readFileSync(input)",
    "import {readFileSync} from 'fs'; const f=readFileSync; f(file)",
    "import {readdirSync} from 'node:fs'; readdirSync('src')",
    "import {readFileSync} from 'node:fs'; readFileSync('../outside')",
    "import {readFileSync} from 'node:fs'; readFileSync('docs/node_modules/pkg/data.json')",
    "import {readFileSync} from 'node:fs'; readFileSync('tsconfig.tsbuildinfo')",
    "import * as v from 'vitest'; v['vi'].importActual(path)",
    "import fs from 'fs'; fs.readFileSync('docs/example')",
    "import {exec} from 'node:child_process'",
    "const x=import.meta.glob('src/**')",
    "const x=import(name)", "const x=require(path)", "vi.mock(file)",
    "import './unresolved'", "import 'other-reader'", "import {", "eval(expr)",
    "const f=process.getBuiltinModule('fs')"
  ]) assert.throws(()=>check(['src/unused.ts'],{[suite]:source}),undefined,source)
  for (const replacement of [
    "include:patterns", "include:['src/lib/**/*.test.ts'],setupFiles:['test/init.ts']",
    "include:['src/lib/**/*.test.ts'],...other"
  ]) assert.throws(()=>check([],{[config]:definition.replace("include:['src/lib/**/*.test.ts']",replacement)}))
})

test('conflict neighborhoods run, and a real pure config can be bounded without executing the tests',t=>{
  assert.throws(()=>inspectReaders({config,files:[suite],tracked:new Set(Object.keys(fixture)),
    changed:['src/lib/__tests__/elsewhere.ts'],conflicts:['src/lib/__tests__/elsewhere.ts'],read:p=>fixture[p]}),/conflict/)
  // The source project bounds one of its own pure configs on disk here. The package writes a small one to a temp folder.
  const dir=mkdtempSync(join(tmpdir(),'acp-readers-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const disk={'vitest.sample.config.ts':"import { defineConfig } from 'vitest/config'\n"+
    "export default defineConfig({test:{environment:'node',include:['src/lib/sample/**/*.test.ts']}})\n",
    'src/lib/sample/link.ts':"export const link = (id: string) => '/s/' + id\n",
    'src/lib/sample/link.test.ts':"import {test, expect} from 'vitest'\nimport {link} from './link'\n"+
      "test('link', () => expect(link('a')).toBe('/s/a'))\n"}
  for (const [name,text] of Object.entries(disk)) {
    mkdirSync(dirname(join(dir,name)),{recursive:true})
    writeFileSync(join(dir,name),text)
  }
  const names=Object.keys(disk).filter(p=>p.startsWith('src/'))
  const files=names.filter(p=>p.endsWith('.test.ts'))
  names.push('vitest.sample.config.ts')
  const proof=inspectReaders({config:'vitest.sample.config.ts',files,tracked:new Set(names),
    changed:['src/lib/other/jobs.ts','.planning/review.md'],read:name=>readFileSync(join(dir,name),'utf8')})
  assert.deepEqual(proof.read,names.sort())
})

test('configuration, global resolvers and unknown change domains require a full sweep',()=>{
  for (const path of ['package.json','package-lock.json','vitest.a.config.ts','tsconfig.json','.npmrc',
    'src/package.json','.gitattributes','other.xyz','src/lib/vite.config.js','src/lib/.env.test'])
    assert.equal(broadInput(path),true,path)
  for (const path of ['src/lib/leaf.ts','scripts/__tests__/walk.mjs','test/guards/rules.json',
    '.planning/notes.md','knowledge/notes/a.json','docs/a.md']) assert.equal(broadInput(path),false,path)
})
