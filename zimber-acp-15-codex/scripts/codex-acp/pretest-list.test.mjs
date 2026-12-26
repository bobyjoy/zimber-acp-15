import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {pretestLines,redsOf} from './pretest-list.mjs'

test('a config is loaded, not read as text: files added with push() are listed, comments are not, one nobody can load runs whole',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pretest-')), out=join(dir,'list.txt')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const put=(file,text)=>{ mkdirSync(dirname(join(dir,file)),{recursive:true}); writeFileSync(join(dir,file),text) }
  // Files added with .push() once stood in no early list. The head quotes another config's include: a reading of the text once put
  // eight files under the wrong config by it.
  put('vitest.x.config.ts',["// `vitest.config.ts` has `include: ['other/*.test.ts']`.","import {defineConfig} from 'vitest/config'",
    "const config=defineConfig({test:{environment:'node',include:['a/*.test.ts']}})","config.test!.include!.push('b/one.test.ts')",'export default config',''].join('\n'))
  put('vitest.odd.config.ts',"export {default} from './elsewhere'\n")
  put('package.json','{}')
  for (const f of ['a/p.test.ts','b/one.test.ts','b/two.test.ts','other/o.test.ts']) put(f,'export const x=1\n')
  const git=(...a)=>execFileSync('git',['-c','core.hooksPath=none','-c','user.name=F','-c','user.email=f@example.invalid',...a],{cwd:dir,windowsHide:true})
  git('init','-q'); git('add','-A'); git('commit','-qm','x')
  execFileSync(process.execPath,[fileURLToPath(new URL('./pretest-list.mjs',import.meta.url)),'--tip=HEAD','--since=HEAD','--whole=x','--out='+out],
    {cwd:dir,env:{...process.env,NODE_PATH:join(process.cwd(),'node_modules')},stdio:['ignore','pipe','pipe'],windowsHide:true})
  assert.deepEqual(readFileSync(out,'utf8').trim().split('\n'),[
    'part2 x :: npx vitest run --config vitest.x.config.ts a/p.test.ts b/one.test.ts',
    'part1 odd :: npx vitest run --config vitest.odd.config.ts'])
})
test('changed files stand first, the rest only for a whole config, and a file has one config',()=>{
  const configs=[{name:'one',matches:f=>f.startsWith('one/')},{name:'two',matches:f=>/^(?:one|two)\//.test(f)}]
  const files=['one/a.test.ts','one/b.test.ts','two/c.test.ts','two/d.test.ts','else/e.test.ts']
  assert.deepEqual(pretestLines(configs,files,new Set(['one/b.test.ts','two/d.test.ts','else/e.test.ts']),['one']),[
    'part1 one :: npx vitest run --config vitest.one.config.ts one/b.test.ts',
    'part1 two :: npx vitest run --config vitest.two.config.ts two/d.test.ts',
    'part2 one :: npx vitest run --config vitest.one.config.ts one/a.test.ts'])
})
test('the red lines of earlier lists name their files, green lines none',()=>{
  assert.deepEqual(redsOf('green a: 1 passed (x/a.test.ts)\nRED chat: 2 passed, red: src/a/b.1.test.ts, src/c/d.test.tsx (C:/logs/chat.log)\nred: src/no.test.ts'),['src/a/b.1.test.ts','src/c/d.test.tsx'])
})
test('a marker and an earlier red put an unchanged file into the list, no marker leaves it out; --skip leaves a config out',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pretest-')), out=join(dir,'list.txt'), lists=mkdtempSync(join(tmpdir(),'pretest-reds-'))
  t.after(()=>{ for (const d of [dir,lists]) rmSync(d,{recursive:true,force:true}) })
  const put=(file,text)=>{ mkdirSync(dirname(join(dir,file)),{recursive:true}); writeFileSync(join(dir,file),text) }
  const config=include=>"import {defineConfig} from 'vitest/config'\nexport default defineConfig({test:{environment:'node',include:['"+include+"']}})\n"
  put('vitest.config.ts',config('src/**/*.test.ts'))
  put('vitest.chat.config.ts',config('chat/**/*.test.ts'))
  put('src/marked.test.ts','// Stale pin: the stored list was taken again\n'); put('src/plain.test.ts',''); put('chat/red.test.ts','')
  const git=(...a)=>execFileSync('git',['-c','core.hooksPath=none','-c','user.name=F','-c','user.email=f@example.invalid',...a],{cwd:dir,windowsHide:true})
  git('init','-q'); git('add','-A'); git('commit','-qm','x')
  const run=(...a)=>{ execFileSync(process.execPath,[fileURLToPath(new URL('./pretest-list.mjs',import.meta.url)),'--tip=HEAD','--since=HEAD','--out='+out,...a],{cwd:dir,windowsHide:true}); return readFileSync(out,'utf8').trim() }
  const base='part1 base :: npx vitest run --config vitest.config.ts src/marked.test.ts'
  assert.equal(run(),'')
  assert.equal(run('--pins=no file holds this'),'')
  assert.equal(run('--pins=Stale pin'),base)
  writeFileSync(join(lists,'one.log'),'RED chat: 1 passed, red: chat/red.test.ts (x)\n')
  assert.deepEqual(run('--pins=Stale pin','--reds='+lists).split('\n').sort(),[base,'part1 chat :: npx vitest run --config vitest.chat.config.ts chat/red.test.ts'])
  assert.equal(run('--pins=Stale pin','--reds='+lists,'--skip=chat'),base)
})
