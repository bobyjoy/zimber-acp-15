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

test('framework prose under .claude is narrow: only a group that reads it by a literal path runs',()=>{
  const doc='.claude/get-shit-done/references/coordinator.md',version='.claude/get-shit-done/VERSION'
  for (const path of [doc,version,'.claude/agents/gsd-executor.md','.claude/notes.txt'])
    assert.equal(broadInput(path),false,path)
  // No test reads the framework text: the group carries (decide() runs a group only when this throws).
  const carried=check([doc,version])
  assert.deepEqual(carried.files,[suite])
  assert.ok(!carried.read.includes(doc) && carried.read.length>=6)
  // A literal reader of tracked text is observed, so a change to that text selects the group.
  const reader={'src/lib/leaf.ts':`import { readFileSync, existsSync } from 'node:fs'
    readFileSync('${doc}','utf8')
    existsSync('${version}')`,[doc]:'text',[version]:'1'}
  const proof=check(['docs/other.md'],reader)
  assert.ok(proof.read.includes(doc) && proof.read.includes(version))
  for (const path of [doc,version,'.claude/get-shit-done/references']) assert.throws(()=>check([path],reader),/changed/,path)
  // Executable or configuring files, odd names and unsafe segments stay broad and cannot be bounded readers.
  for (const path of ['.claude/settings.json','.claude/settings.local.json','.claude/hooks/x.cjs','.claude/x.ps1',
    '.claude/hooks/x.sh','.claude/hooks/x.js','.claude/get-shit-done/bin/x.mjs','.claude/VERSION','.claude/get-shit-done/OTHER',
    '.claude/a/../x.md','.claude/./x.md','.claude/a./x.md','.claude/a /x.md','.claude/x.md.','.claude/x.md ','.CLAUDE/x.md'])
    assert.equal(broadInput(path),true,path)
  for (const name of ['.claude/a/../x.md','.claude/a./x.md','.claude/a /x.md','.claude/settings.json','.claude/hooks/x.cjs'])
    assert.throws(()=>check([],{'src/lib/leaf.ts':`import {readFileSync} from 'node:fs'; readFileSync('${name}')`}),
      /unbounded text path/,name)
})

test('exchange packets are narrow: only a group that reads one by a literal path runs',()=>{
  const packet='Claude in/2026-12-17-CODEX-TO-CLAUDE-review-r01.md',reply='Codex out/2026-12-18/notice-r02.json'
  for (const path of [packet,reply,'Claude out/a.txt','Codex in/x/y.md']) assert.equal(broadInput(path),false,path)
  // No test reads an exchange packet: the group carries (decide() runs a group only when this throws).
  const carried=check([packet,reply])
  assert.deepEqual(carried.files,[suite])
  assert.ok(!carried.read.includes(packet) && carried.read.length>=6)
  // A literal reader of a tracked packet is observed, so a change to that packet selects the group.
  const reader={'src/lib/leaf.ts':`import { readFileSync, existsSync } from 'node:fs'
    readFileSync('${packet}','utf8')
    existsSync('${reply}')`,[packet]:'text',[reply]:'{}'}
  const proof=check(['docs/other.md'],reader)
  assert.ok(proof.read.includes(packet) && proof.read.includes(reply))
  for (const path of [packet,reply,'Claude in','Codex out/2026-12-18']) assert.throws(()=>check([path],reader),/changed/,path)
  // Other kinds, other folders, another case and unsafe segments stay broad and cannot be bounded readers.
  for (const path of ['Claude in/x.ps1','Codex out/x.mjs','Codex in/x.png','Claude out/package.json','Codex out/a.config.json',
    'Claude in/../x.md','Claude in/./x.md','Claude in/a./x.md','Claude in/a /x.md','Claude in/x.md.','Claude in/x.md ',
    'claude in/x.md','CODEX OUT/x.md','Claude  in/x.md','Claude in.md','Claude/in/x.md','Codex inbox/x.md'])
    assert.equal(broadInput(path),true,path)
  for (const name of ['Claude in/../x.md','Claude in/a./x.md','claude in/x.md','Codex out/x.mjs'])
    assert.throws(()=>check([],{'src/lib/leaf.ts':`import {readFileSync} from 'node:fs'; readFileSync('${name}')`}),
      /unbounded text path/,name)
  // A packet not yet committed never shows in a diff: its reader cannot bound the group.
  assert.throws(()=>check(['docs/other.md'],{'src/lib/leaf.ts':
    `import {readFileSync} from 'node:fs'; readFileSync('Codex out/new.md')`}),/untracked exchange text/)
})

test('a .claude prose reader bounds only a tracked file: gitignored text never shows in a diff',()=>{
  const tracked='.claude/agents/gsd-executor.md'
  const read=name=>({'src/lib/leaf.ts':`import {readFileSync, existsSync} from 'node:fs'
    readFileSync('${name}','utf8')
    existsSync('docs/missing.md')`})
  const proof=check(['docs/other.md'],{...read(tracked),[tracked]:'text'})
  assert.ok(proof.read.includes(tracked))
  for (const name of ['.claude/skills/x/y.md','.claude/worktrees/lane/notes.md',tracked])
    assert.throws(()=>check(['docs/other.md'],read(name)),/untracked framework text/,name)
})
