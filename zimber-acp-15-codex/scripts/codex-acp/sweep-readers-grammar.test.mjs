import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {includeGlobs,inspectReaders,reachGlobs,reachContext,reachIndex,reachMeets} from './sweep-readers.mjs'
import {survey} from './sweep-survey.mjs'

// Four config shapes a real repository uses. One the grammar cannot read sends its whole group to every merge check.
const alias="  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },\n"
const head="import path from 'node:path'\n\nimport { defineConfig } from 'vitest/config'\n\n"
const envHead=head.replace("\n\nimport { define","\n\nimport { loadEnv } from 'vite'\nimport { define")
const evalConfig=(env,include)=>envHead+env+"\n\nexport default defineConfig({\n  test: {\n    environment: 'node',\n    include: ['"+include+
  "'],\n    testTimeout: 600000,\n    hookTimeout: 600000,\n    env,\n  },\n"+alias+"})\n"
const CONFIGS={
  'vitest.orders.config.ts':head+"export default defineConfig({\n  test: {\n    testTimeout: 60_000, // slow imports\n    environment: 'node',\n    include: ['src/lib/orders/*.test.ts'],\n"+
    "    exclude: ['src/lib/orders/*.browser.test.ts', '**/node_modules/**'],\n  },\n"+alias+"})\n",
  'vitest.bug-fixes.config.ts':head+"const config = defineConfig({\n  test: {\n    environment: 'node',\n    include: ['src/**/*.first.test.ts'],\n  },\n"+alias+"})\n\n"+
    "config.test!.include!.push('src/**/*.second.test.ts')\nconfig.test!.include!.push('src/lib/auth/__tests__/pushed-last.test.ts')\n\nexport default config\n",
  'vitest.evals.config.ts':evalConfig("const env = process.env.PLANNER_EVALS === 'live' ? loadEnv('development', __dirname, '') : {}",'evals/**/*.eval.ts'),
  'vitest.style-eval.config.ts':evalConfig("const needsEnv = process.env.STYLE_EVAL === 'live' || process.env.STYLE_EVAL_DB === '1'\nconst env = needsEnv ? loadEnv('development', __dirname, '') : {}",'evals/style/**/*.style-eval.ts'),
}
const real=name=>CONFIGS[name]
const WIDE=Object.keys(CONFIGS)
const picks=(name,file)=>reachGlobs(name,real(name)).some(g=>g.test(file))

test('reach selection reads the four configs, the strict grammar still refuses them',()=>{
  for (const name of WIDE) {
    assert.ok(reachGlobs(name,real(name)).length,name)
    assert.throws(()=>includeGlobs(name,real(name)),name)
  }
  assert.ok(picks('vitest.orders.config.ts','src/lib/orders/a.test.ts'))
  assert.ok(!picks('vitest.orders.config.ts','src/lib/orders/a.browser.test.ts'))
  assert.ok(!picks('vitest.orders.config.ts','src/lib/orders/stages/a.test.ts'))
  assert.ok(picks('vitest.bug-fixes.config.ts','src/lib/a.first.test.ts'))
  assert.ok(picks('vitest.bug-fixes.config.ts','src/lib/auth/__tests__/pushed-last.test.ts'))
  assert.ok(!picks('vitest.bug-fixes.config.ts','src/lib/a.test.ts'))
  assert.ok(picks('vitest.evals.config.ts','evals/planner/run.eval.ts'))
  assert.ok(picks('vitest.style-eval.config.ts','evals/style/a.style-eval.ts'))
})

test('a shape the wider grammar does not know still refuses the whole config',()=>{
  const pushes=real('vitest.bug-fixes.config.ts'), evals=real('vitest.evals.config.ts'), orders=real('vitest.orders.config.ts')
  const refuses=(text,from,to)=>{
    const changed=text.replace(from,to)
    assert.notEqual(changed,text,String(from))
    assert.throws(()=>reachGlobs('c.ts',changed),undefined,String(to))
  }
  refuses(pushes,'export default config','config.test!.exclude=[]\nexport default config')
  refuses(pushes,'export default config','config.test!.include!.pop()\nexport default config')
  refuses(pushes,'export default config','export default other')
  refuses(pushes,"push('src/**/*.second.test.ts')",'push(extra)')
  refuses(pushes,'const config','let config')
  refuses(evals,"loadEnv('development', __dirname, '') : {}","load() : {}")
  refuses(evals,"process.env.PLANNER_EVALS === 'live' ?",'decide() ?')
  refuses(evals,'    env,','    env: other,')
  refuses(evals,'hookTimeout: 600000','setupFiles: []')
  refuses(orders,"'**/node_modules/**'","'src/**'")
  refuses(orders,"'**/node_modules/**'",'skip')
})

function repo(files) {
  const dir=mkdtempSync(join(tmpdir(),'sr-grammar-'))
  const git=(...a)=>execFileSync('git',a,{cwd:dir,stdio:'pipe'})
  git('init','-q')
  for (const [f,text] of Object.entries(files)) { mkdirSync(dirname(join(dir,f)),{recursive:true}); writeFileSync(join(dir,f),text) }
  git('add','-A'); git('-c','user.email=a@b','-c','user.name=t','commit','-qm','x')
  return {dir,done:()=>rmSync(dir,{recursive:true,force:true})}
}

test('the lenient survey selects a group by files, a test reading a changed file as text included; the strict carry does not',()=>{
  const name='vitest.orders.config.ts', reader='src/lib/orders/reader.test.ts'
  const r=repo({[name]:real(name),'src/lib/orders/words.ts':'export const a=1',
    [reader]:"import {readFileSync} from 'node:fs'\nreadFileSync('src/lib/orders/words.ts','utf8')",
    'src/lib/orders/other.test.ts':'export const b=2','src/lib/orders/old.browser.test.ts':'export const c=3'})
  try {
    const context=()=>Object.assign(reachContext(r.dir),{cache:join(r.dir,'.cache')})
    const lenient=survey(r.dir,context())
    assert.deepEqual(lenient.rows[0].tests,['src/lib/orders/other.test.ts',reader])
    const changed=reachIndex(['src/lib/orders/words.ts'])
    assert.ok(reachMeets(lenient.reach.tests.get(reader).paths,changed))
    assert.ok(!reachMeets(lenient.reach.tests.get('src/lib/orders/other.test.ts').paths,changed))
    const strict=survey(r.dir,context(),{strict:true})
    assert.equal(strict.rows[0].tests,undefined)
    assert.match(strict.rows[0].error,/unknown config option/)
  } finally { r.done() }
})

test('the strict evidence carry refuses the four configs exactly as before',()=>{
  const why={'vitest.orders.config.ts':'unknown config option','vitest.bug-fixes.config.ts':'dynamic config',
    'vitest.evals.config.ts':'config imports','vitest.style-eval.config.ts':'config imports'}
  for (const name of WIDE)
    assert.throws(()=>inspectReaders({config:name,files:[],tracked:new Set([name]),changed:[],read:real}),{message:why[name]},name)
})
