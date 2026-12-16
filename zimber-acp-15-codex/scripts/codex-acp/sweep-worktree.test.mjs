import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {verifyWorktree,invocation} from './sweep-worktree.mjs'
import {localGroups} from './sweep-run.mjs'

const git=(cwd,...args)=>execFileSync('git',['-c','core.hooksPath=disabled-hooks','-c','user.name=Test',
  '-c','user.email=test@example.invalid',...args],{cwd,encoding:'utf8',windowsHide:true}).trim()

function fixture(t) {
  const parent=realpathSync.native(tmpdir())
  const dir=mkdtempSync(join(parent,'acp-sweep-worktree-'))
  t.after(()=>{
    if (dirname(dir)===parent&&realpathSync.native(dir)===dir) rmSync(dir,{recursive:true})
  })
  const main=join(dir,'dev'),assigned=join(dir,'assigned'),branch='626-test'
  git(dir,'init','-q','-b','dev',main)
  writeFileSync(join(main,'.gitignore'),'.deploy-temp/\n.env.local\n')
  writeFileSync(join(main,'.env.local.example'),'')
  writeFileSync(join(main,'source'),'original')
  git(main,'add','--','.gitignore','.env.local.example','source')
  git(main,'commit','-qm','base')
  const sha=git(main,'rev-parse','HEAD')
  git(main,'worktree','add','-q','-b',branch,assigned,sha)
  writeFileSync(join(assigned,'source'),'protected')
  writeFileSync(join(assigned,'.env.local'),'')
  mkdirSync(join(assigned,'.deploy-temp'))
  const cwd=join(assigned,'.deploy-temp','sweep-'+sha.slice(0,12))
  return {main,assigned,branch,sha,cwd,verify:()=>verifyWorktree(main,assigned,branch,sha)}
}

test('accepts only a separate clean checkout and rechecks edits without touching the assigned files',t=>{
  const {main,assigned,branch,sha,cwd,verify}=fixture(t)
  assert.throws(verify,/Missing isolated worktree/)
  git(main,'worktree','add','-q','--detach',cwd,sha)
  assert.equal(verify(),cwd)
  assert.throws(()=>verifyWorktree(main,assigned,branch,sha.slice(0,12)),/assigned branch/)
  assert.throws(()=>verifyWorktree(main,assigned,branch+'-other',sha),/assigned branch/)
  writeFileSync(join(cwd,'.env.local'),'')
  assert.throws(verify,/credentials/)
  writeFileSync(join(cwd,'source'),'changed')
  assert.throws(verify,/clean detached/)
  assert.equal(readFileSync(join(assigned,'source'),'utf8'),'protected')
  assert.equal(git(assigned,'status','--porcelain'),'M source')
  assert.equal(readFileSync(join(assigned,'.env.local'),'utf8'),'')
})

test('rejects a clean detached sibling at another commit even for an identical tree',t=>{
  const {main,cwd,verify}=fixture(t)
  git(main,'commit','--allow-empty','-qm','same tree')
  git(main,'worktree','add','-q','--detach',cwd,'HEAD')
  assert.throws(verify,/clean detached/)
})

test('an attached branch, a foreign repository or a moved lane cannot stand in for the assigned commit',t=>{
  const {main,assigned,sha,cwd,verify}=fixture(t)
  git(main,'worktree','add','-q','-b','other',cwd,sha)
  assert.throws(verify,/clean detached/)
  const foreign=join(dirname(main),'other-repo')
  git(main,'init','-q',foreign)
  assert.throws(()=>verifyWorktree(foreign,assigned,'626-test',sha),/assigned branch/)
  git(assigned,'commit','--allow-empty','-qm','advanced')
  assert.throws(verify,/assigned branch/)
})

test('keeps the original config, gate and test flags and writes reports to the assigned lane',()=>{
  // The original project's package.json script this test needs (a fixture, so the test runs without the app).
  const scripts={'test:media':'vitest run --config vitest.media.config.ts'}
  const {commands}=localGroups({sets:[{id:'media+owner-fixes',mainPcSeconds:60}]},scripts)
  for (const command of commands) {
    const base='.deploy-temp/626-batch-example/'+command.name
    const [bash,gate,label,...args]=invocation('626',resolve('.'),command)('example',base)
    assert.match(bash,/\/bash\.exe$/)
    assert.match(gate,/\/scripts\/framework\/gate-slot\.sh$/)
    assert.equal(label,'626-'+command.name+'-example')
    assert.deepEqual(args,[...command.args,'--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000',
      '--reporter=default','--reporter=json','--outputFile.json='+resolve(base+'.json').replaceAll('\\','/')])
  }
})
