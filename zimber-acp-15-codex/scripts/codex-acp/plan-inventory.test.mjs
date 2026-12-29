import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {branchFiles} from './plan-inventory.mjs'

test('enumerates added evidence across aliases, old tracked branches and workstreams without a stale gate',t=>{
  const dir=mkdtempSync(join(tmpdir(),'acp-refs-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const git=(...args)=>execFileSync('git',['-c','user.name=fixture','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false','-c','core.hooksPath=none',...args],{cwd:dir,stdio:'pipe'})
  const phase='.planning/phases/811-example', draft='.planning/workstreams/drafts'
  git('init','-q','-b','dev')
  mkdirSync(join(dir,phase),{recursive:true})
  writeFileSync(join(dir,phase,'811-01-PLAN.md'),'plan')
  git('add','--',phase)
  git('commit','-qm','base')
  git('switch','-qc','track')
  mkdirSync(join(dir,draft),{recursive:true})
  writeFileSync(join(dir,draft,'19-PLAN.md'),'draft')
  writeFileSync(join(dir,phase,'811-01-PROGRESS.md'),'saved')
  git('add','--',phase,draft)
  git('commit','-qm','work')
  git('branch','alias')
  git('switch','-q','dev')
  const fresh=branchFiles(dir,{drafts:draft},Date.now()+10*86400000)
  assert.equal(fresh.branches.length,3)
  assert.deepEqual(fresh.branches.find(b=>b.branch==='alias').files,
    [phase+'/811-01-PROGRESS.md',draft+'/19-PLAN.md'])
  assert.deepEqual(branchFiles(dir,{},Date.now()).branches.find(b=>b.branch==='alias').files,[phase+'/811-01-PROGRESS.md'])
  assert.throws(()=>branchFiles(dir,{landed:'main'},Date.now()),/Missing main/)
  const later=branchFiles(dir,{tracks:[{branches:['track']}]},Date.now()+60*86400000)
  assert.deepEqual(later.omitted,['alias'])
  assert.ok(later.branches.some(b=>b.branch==='track'))
})
