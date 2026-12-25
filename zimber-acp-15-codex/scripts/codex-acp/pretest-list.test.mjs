import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {includesOf,pretestLines} from './pretest-list.mjs'

test('the include list is read without its comments',()=>{
  assert.deepEqual(includesOf("test: {\n include: ['a/**/*.test.ts',\n // 'old/*.test.ts'\n 'b/x.test.ts'],\n}"),['a/**/*.test.ts','b/x.test.ts'])
  // vitest.chat.config.ts quotes the include of another config in its head: eight files stood under the wrong config
  assert.deepEqual(includesOf("// `vitest.config.ts` has `include: ['market/**/*.test.ts']`. So\n// always pass --config.\ntest: {\n include: ['chat/**/*.test.ts'], // 376: why\n}"),['chat/**/*.test.ts'])
})
test('a file stands under the config that takes it, also when that config has no name',t=>{
  // A made-up project: the config of the chat quotes the include of the one without a name, and picomatch is a small stand-in.
  const tree=mkdtempSync(join(tmpdir(),'pretest-')), out=join(tree,'list.txt'), market=['a','b'].map(n=>'src/market/__tests__/'+n+'.test.ts')
  t.after(()=>rmSync(tree,{recursive:true,force:true}))
  const put=(file,text)=>{ mkdirSync(dirname(join(tree,file)),{recursive:true}); writeFileSync(join(tree,file),text) }
  const git=(...a)=>execFileSync('git',['-c','core.hooksPath=none','-c','user.name=F','-c','user.email=f@example.invalid','-c','core.autocrlf=false',...a],{cwd:tree,windowsHide:true})
  put('.gitignore','node_modules/\n'); put('package.json','{}')
  put('node_modules/picomatch/index.js',"module.exports=glob=>{ const r=new RegExp('^'+glob.replace(/\\*\\*\\/|\\*|\\./g,m=>({'**/':'(?:.*/)?','*':'[^/]*','.':'\\\\.'})[m])+'$'); return f=>r.test(f) }")
  put('vitest.config.ts',"test: {\n include: ['src/market/**/*.test.ts'],\n}")
  put('vitest.chat.config.ts',"// `vitest.config.ts` has `include: ['src/market/**/*.test.ts']`. So\n// always pass --config.\ntest: {\n include: ['src/chat/**/*.test.ts'],\n}")
  for (const f of [...market,'src/chat/c.test.ts']) put(f,'')
  git('init','-q'); git('add','-A'); git('commit','-qm','x')
  execFileSync(process.execPath,[fileURLToPath(new URL('./pretest-list.mjs',import.meta.url)),'--tip=HEAD','--since=HEAD','--whole=base,chat','--out='+out],{cwd:tree,windowsHide:true})
  const lines=Object.fromEntries(readFileSync(out,'utf8').trim().split('\n').map(l=>[l.split(' ')[1],l]))
  for (const f of market) assert.ok(lines.base?.includes(' '+f) && !lines.chat.includes(f),f)
  assert.match(lines.base,/ --config vitest\.config\.ts /)
})
test('changed files stand first, the rest only for a whole config, and a file has one config',()=>{
  const configs=[{name:'one',matches:f=>f.startsWith('one/')},{name:'two',matches:f=>/^(?:one|two)\//.test(f)}]
  const files=['one/a.test.ts','one/b.test.ts','two/c.test.ts','two/d.test.ts','else/e.test.ts']
  assert.deepEqual(pretestLines(configs,files,new Set(['one/b.test.ts','two/d.test.ts','else/e.test.ts']),['one']),[
    'part1 one :: npx vitest run --config vitest.one.config.ts one/b.test.ts',
    'part1 two :: npx vitest run --config vitest.two.config.ts two/d.test.ts',
    'part2 one :: npx vitest run --config vitest.one.config.ts one/a.test.ts'])
})
