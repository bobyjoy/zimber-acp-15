// release-check: one planted case per rule, in a temporary repository with a made-up word list. Every planted value is joined
// from parts, so this file itself stays clean under the check.
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {after,test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {checkCommits,checkTree,readWords} from './release-check.mjs'

const WORD=['Blue','Heron'].join(' '), words=readWords('# made up\n'+WORD+'\n')
const made=[]
after(()=>{ for (const d of made) rmSync(d,{recursive:true,force:true}) })

function repo(files,{message='a change',email=['t','example.invalid'].join('@')}={}) {
  const root=mkdtempSync(join(tmpdir(),'release-check-')); made.push(root)
  const git=(...a)=>execFileSync('git',a,{cwd:root,stdio:'ignore',windowsHide:true})
  git('init','-q'); git('config','user.name','t'); git('config','user.email',email); git('config','commit.gpgsign','false')
  for (const [path,body] of Object.entries(files)) { mkdirSync(dirname(join(root,path)),{recursive:true}); writeFileSync(join(root,path),body) }
  git('add','-A'); git('commit','-qm',message)
  return root
}
const reasons=r=>[...new Set(r.hits.map(h=>h.why))]

const CASES=[
  ['a private word','docs/a.md','the '+WORD.toLowerCase().replace(' ','-')+' job','a private word'],
  ['an address','docs/a.md',['write to someone','mail-host.io'].join('@'),'an e-mail address'],
  ['a key shape','docs/a.md',['sk','proj','Qz7Wm2Lp9Xv4Tn8Rk3'].join('-'),'a key shape'],
  ['a plan number in prose','docs/a.md','fixed in '+['phase','412'].join(' '),'a plan number'],
  ['a diary date','docs/a.md','seen on '+['3','March'].join(' '),'a diary date'],
  ["a user's folder",'docs/a.md',['C:','Users','somebody','work'].join('/'),"a user's folder"],
  ['an app folder','tools/src/a.ts','x','an app folder or a file kind that is not framework'],
  ['a foreign place','elsewhere/a.md','x','a place the package does not have'],
  ['a binary file','docs/a.bin',Buffer.from([1,0,2]),'a binary file, read by nobody'],
]
for (const [name,path,body,why] of CASES) test('the tree: '+name+' is refused',()=>{
  assert.deepEqual(reasons(checkTree(repo({[path]:body}),words)),[why])
})

test('the tree: numbers and dates in test data, and a clean page, pass',()=>{
  const root=repo({'tools/a.test.mjs':"const row='"+['phase','412'].join(' ')+"'\n",'docs/a.md':'a clean page\n'})
  assert.deepEqual(checkTree(root,words).hits,[])
})

test('commits: the message is read',()=>{
  const r=checkCommits(repo({'docs/a.md':'x'},{message:'for '+WORD}),'HEAD',words)
  assert.deepEqual(reasons(r),['a private word'])
})

test('commits: the identity is read',()=>{
  const r=checkCommits(repo({'docs/a.md':'x'},{email:['someone','mail-host.io'].join('@')}),'HEAD',words)
  assert.deepEqual(reasons(r),['an e-mail address'])
  assert.ok(r.hits.every(h=>h.at.endsWith(' identity')))
})

test('no word list is exit 2, never clean',()=>{
  const cli=join(dirname(fileURLToPath(import.meta.url)),'release-check.mjs')
  const r=spawnSync(process.execPath,[cli,'--words',join(tmpdir(),'no-such-word-list')],{encoding:'utf8',windowsHide:true})
  assert.equal(r.status,2)
  assert.match(r.stderr,/not checked/)
})
