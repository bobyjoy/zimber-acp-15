// Needs the typescript package (the reader proof). c1-c9: stored-copies.mjs on a small temp repository; the gate is replaced by a function, no vitest runs here.
import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {commandsOf,freeEvals,holdsCopy,learn,namedFiles,planLimit,runCopies,storedCopies,wideRefusal} from './stored-copies.mjs'

const HASH='0123456789abcdef'
const config=glob=>`import { defineConfig } from 'vitest/config'\nexport default defineConfig({ test: { environment: 'node', include: ['${glob}'] } })\n`
const FILES={
  '.gitignore':'.deploy-temp/\n',
  'vitest.a.config.ts':config('src/a/**/*.test.ts'),
  'vitest.b.config.ts':config('src/b/**/*.test.ts'),
  'src/lib/words.ts':'export const words = 1\n',
  'src/lib/form.ts':"import { words } from './words'\nexport const form = words\n",
  'src/lib/other.ts':'export const other = 1\n',
  // a hash in the test itself, two imports away from the changed file
  'src/a/__tests__/hash.test.ts':`import { form } from '../../lib/form'\nexpect(form).toBe('${HASH}')\n`,
  // stored sizes
  'src/a/__tests__/size.test.ts':"import { form } from '../../lib/form'\nexpect(form).toEqual([1652, 1758])\n",
  // the hash sits in the test's own data module
  'src/a/__tests__/start-values.ts':`export const START = '${HASH}'\n`,
  'src/a/__tests__/data.test.ts':"import { form } from '../../lib/form'\nimport { START } from './start-values'\nexpect(form).toBe(START)\n",
  // reads the change but stores nothing
  'src/a/__tests__/plain.test.ts':"import { form } from '../../lib/form'\nexpect(form).toBe(1)\n",
  // stores a copy of something the change does not reach
  'src/b/__tests__/far.test.ts':`import { other } from '../../lib/other'\nexpect(other).toBe('${HASH}')\n`,
  'src/b/__tests__/slow.test.ts':`import { form } from '../../lib/form'\nexpect(form).toBe('${HASH}')\n`,
  // in no config
  'src/c/__tests__/lost.test.ts':`import { form } from '../../lib/form'\nexpect(form).toBe('${HASH}')\n`,
}
function repo(t) {
  const root=mkdtempSync(join(tmpdir(),'acp stored copies '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore']}).trim()
  const put=(file,text)=>{ mkdirSync(dirname(join(root,file)),{recursive:true}); writeFileSync(join(root,file),text) }
  git('init','-q'); git('config','user.email','t@t'); git('config','user.name','t'); git('config','core.autocrlf','false')
  for (const [file,text] of Object.entries(FILES)) put(file,text)
  git('add','-A'); git('commit','-qm','base')
  const base=git('rev-parse','HEAD')
  put('src/lib/words.ts','export const words = 2\n')
  git('add','-A'); git('commit','-qm','change')
  return {root,base,git,put}
}
const known={slow:{'src/b/__tests__/slow.test.ts':40},failed:[],other:1}
const names=files=>files.map(f=>f.split('/').at(-1)).sort()

test('c1: a stored copy is a hash or a list of sizes, not a colour, a word or a plain count',()=>{
  for (const text of [`x('${HASH}')`,'x("9f9f004cd224")','toEqual([1652, 1758, 1787])','`'+HASH.repeat(4)+'`']) assert.equal(holdsCopy(text),true,text)
  for (const text of ["x('#a1b2c3')","x('effaced')",'toHaveLength(3)','toEqual([1, 2])','toBe(1652)']) assert.equal(holdsCopy(text),false,text)
})

test('c2: takes the stored copies the change reaches, grouped by config; names the slow one and the one in no config',t=>{
  const {root,base}=repo(t)
  const s=storedCopies({tree:root,base,known})
  assert.deepEqual(s.groups.map(g=>[g.config,names(g.files)]),[['vitest.a.config.ts',['data.test.ts','hash.test.ts','size.test.ts']]])
  assert.deepEqual(names(s.slow),['slow.test.ts'])
  assert.deepEqual(names(s.unplaced),['lost.test.ts'])
  assert.equal(s.seconds,3)
  // A slow file that failed this way before runs, and so does every slow one with --slow.
  for (const more of [{known:{...known,failed:['src/b/__tests__/slow.test.ts']}},{known,slow:true}]) {
    const all=storedCopies({tree:root,base,...more})
    assert.deepEqual([all.slow.length,all.groups.length,all.seconds],[0,2,43])
  }
})

test('c3: a change not committed yet counts, and a change that reaches nothing selects nothing',t=>{
  const {root,git,put}=repo(t), head=git('rev-parse','HEAD')
  assert.equal(storedCopies({tree:root,base:head,known}).files,0)
  put('src/lib/other.ts','export const other = 2\n')
  const s=storedCopies({tree:root,base:head,known})
  assert.deepEqual(names(s.groups.flatMap(g=>g.files)),['far.test.ts'])
  assert.deepEqual(s.uncommitted,['src/lib/other.ts'])
})

test('c4: one command per config with one worker and full paths; a long list is split, never cut',()=>{
  const files=Array.from({length:300},(_,i)=>'src/lib/some/long/folder/name/__tests__/file-'+i+'.test.ts')
  const list=commandsOf({gate:'C:/main/scripts/framework/gate-slot.sh',label:'x',groups:[{config:'vitest.a.config.ts',name:'a',files}]})
  assert.ok(list.length>1)
  for (const c of list) {
    assert.ok(c.command.join(' ').length<7800)
    assert.deepEqual(c.command.slice(1,8),['C:/main/scripts/framework/gate-slot.sh','x-copies-'+c.name,'npx.cmd','vitest','run','--config','vitest.a.config.ts'])
    assert.ok(c.command.includes('--maxWorkers=1'))
  }
  assert.deepEqual(list.flatMap(c=>c.command.filter(a=>a.endsWith('.test.ts'))),files)
})

test('c5: a run counts from the reports, and a group without a report is never a pass',async t=>{
  const {root,base}=repo(t), s=storedCopies({tree:root,base,known,slow:true}), lines=[]
  const report=(rows)=>JSON.stringify({numPassedTests:rows.filter(r=>!r[1]).length,numFailedTests:rows.filter(r=>r[1]).length,
    testResults:[{name:'C:/x/src/a/__tests__/hash.test.ts',status:rows.some(r=>r[1]) ? 'failed' : 'passed',
      assertionResults:rows.map(([title,why])=>({title,status:why ? 'failed' : 'passed',failureMessages:why ? [why] : []}))}]})
  let now=0, most=0
  const exec=write=>async (command,{cwd})=>{
    most=Math.max(most,++now)
    await new Promise(r=>setTimeout(r,20))
    now--
    const text=write(command)
    if (text) writeFileSync(join(cwd,command.find(a=>a.startsWith('--outputFile.json=')).split('=')[1]),text)
    return {status:text ? 0 : 75}
  }
  const run=write=>{ lines.length=0; return runCopies({tree:root,label:'x',selection:s,exec:exec(write),print:l=>lines.push(l)}) }
  assert.equal(await run(()=>report([['one']])),0)
  assert.equal(most,2) // both groups stood in the queue together
  assert.match(lines.at(-1),/^stored copies: 4 files, 2 tests, 0 failed/)
  assert.equal(await run(()=>report([['one'],['two',"AssertionError: expected 'aaaaaaaaaaaaaaaa' to be 'bbbbbbbbbbbbbbbb'"]])),1)
  assert.match(lines.at(-1),/^stored copies: 4 files, 4 tests, 2 failed \(2 stored copies\)/)
  assert.ok(lines.some(l=>l.includes('hash.test.ts | two | ')))
  // The second group never started: an earlier report of it must not stand in for a result.
  assert.equal(await run(c=>c.includes('vitest.a.config.ts') ? report([['one']]) : ''),1)
  assert.match(lines.at(-1),/1 group gave no result: b/)
  // Every test of a group skipped: that is no pass.
  assert.equal(await run(c=>c.includes('vitest.a.config.ts') ? report([['one']]) : report([])),1)
  assert.match(lines.at(-1),/1 group gave no result: b/)
  // A free eval set is really run, whatever its variable is called, and never in the paid mode of the shell.
  mkdirSync(join(root,'evals'),{recursive:true})
  writeFileSync(join(root,'evals/x.eval.ts'),"const MODE = process.env.SUMMARY_EVAL ?? '', OUT = process.env.SUMMARY_EVAL_OUT\nif (process.env.PLANNER_EVALS === 'live') spend(process.env.PROVIDER_KEY)\n")
  assert.deepEqual(freeEvals(['bash','x','evals/x.eval.ts','--maxWorkers=1'],root),{SUMMARY_EVAL:'scripted',SUMMARY_EVAL_OUT:'.deploy-temp/stored-copies/summary_eval-result.json',PLANNER_EVALS:'scripted'})
  assert.deepEqual(freeEvals(['bash','x','src/a/__tests__/hash.test.ts'],root),{})
})

test('c8: a list of your own runs as one gate job per config, and a file in no config is named',async t=>{
  const {root}=repo(t), s=namedFiles({tree:root,files:['src/a/__tests__/hash.test.ts','src/b/__tests__/far.test.ts','src/c/__tests__/lost.test.ts']})
  assert.deepEqual([s.files,s.unplaced],[2,['src/c/__tests__/lost.test.ts']])
  const commands=[]
  const exec=async(command,{cwd})=>{ commands.push(command); writeFileSync(join(cwd,command.find(a=>a.startsWith('--outputFile.json=')).split('=')[1]),
    JSON.stringify({numPassedTests:1,numFailedTests:0,testResults:[]})) }
  assert.equal(await runCopies({tree:root,label:'x',selection:s,exec,print:()=>{},out:'.deploy-temp/named-files/x',kind:'files'}),0)
  assert.deepEqual(commands.map(c=>c[2]).sort(),['x-files-a','x-files-b'])
  assert.ok(commands.every(c=>c.some(a=>a.startsWith('--outputFile.json=.deploy-temp/named-files/x/'))))
})

test('c9: one plan may not start a wide run; the joined code may, and the limit is the repository\'s own',t=>{
  assert.equal(wideRefusal({files:12,limit:12}),'')
  assert.match(wideRefusal({files:13,limit:12}),/^refused: 13 test files .* at most 12\..*--round/)
  assert.equal(wideRefusal({files:300,limit:12,round:true}),'')
  const {root,base,put}=repo(t), tool=fileURLToPath(new URL('./stored-copies.mjs',import.meta.url))
  assert.equal(planLimit(root),12)
  put('.planning/acp-limits.json','{"planTestFiles":1}')
  assert.equal(planLimit(root),1)
  put('list.txt','src/a/__tests__/hash.test.ts\nsrc/b/__tests__/far.test.ts\n')
  // Refused before anything reaches the gate, by both doors.
  for (const args of [['--files','list.txt','--label','x'],['--base',base,'--run']]) {
    const r=spawnSync(process.execPath,[tool,...args],{cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,GATE_SLOTS_DIR:join(root,'no-gate')}})
    assert.equal(r.status,3,r.stderr)
    assert.match(r.stderr,/refused: \d+ test files are a wide run/)
  }
  assert.equal(existsSync(join(root,'no-gate')),false)
})
test('c6: learn keeps the slow stored copies and the files that failed this way, and forgets files that are gone',t=>{
  const {root}=repo(t)
  const row=(file,ms,message)=>({name:'C:/tree/'+file,startTime:0,endTime:ms,assertionResults:[{title:'t',status:message ? 'failed' : 'passed',failureMessages:[message ?? '']}]})
  const reports=[{dir:'check-1',report:{testResults:[row('src/b/__tests__/slow.test.ts',40000),row('src/a/__tests__/plain.test.ts',90000),
    row('src/a/__tests__/hash.test.ts',1000,"expected 'aaaaaaaaaaaaaaaa' to be 'bbbbbbbbbbbbbbbb'")]}}]
  const out=learn({tree:root,reports,known:{slow:{'src/gone.test.ts':9},failed:['src/gone.test.ts','src/a/__tests__/size.test.ts']}})
  assert.deepEqual(out.slow,{'src/b/__tests__/slow.test.ts':40})
  assert.deepEqual(out.failed,['src/a/__tests__/hash.test.ts','src/a/__tests__/size.test.ts'])
  assert.equal(out.other,1)
})

test('c7: a table of path and hash read in a loop is named; the gate is the one beside the tool, whatever repository the lane is in',t=>{
  const {root,git,put}=repo(t)
  put('src/b/__tests__/table.ts',`export const PINS = [['src/lib/words.ts', '${HASH}']]\n`)
  put('src/b/__tests__/gate.test.ts',"import { readFileSync } from 'node:fs'\nimport { PINS } from './table'\nfor (const [file, id] of PINS) expect(hash(readFileSync(file))).toBe(id)\n")
  // names the changed file but stores no copy
  put('src/b/__tests__/talk.test.ts',"import { readFileSync } from 'node:fs'\nfor (const file of ['src/lib/words.ts'].map(String)) expect(readFileSync(file)).toBeTruthy()\n")
  git('add','-A'); git('commit','-qm','gates')
  const base=git('rev-parse','HEAD')
  put('src/lib/words.ts','export const words = 3\n')
  const s=storedCopies({tree:root,base,known})
  const files=names(s.groups.flatMap(g=>g.files))
  assert.ok(files.includes('gate.test.ts'))
  assert.ok(!files.includes('talk.test.ts'))
  assert.ok(!names(s.unjudged).includes('gate.test.ts'))
  const gate=commandsOf({label:'x',groups:s.groups})[0].command[1]
  assert.match(gate,/\/scripts\/framework\/gate-slot\.sh$/)
  assert.ok(existsSync(gate))
})
