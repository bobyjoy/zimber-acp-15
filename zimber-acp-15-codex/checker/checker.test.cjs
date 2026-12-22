'use strict'
// Smoke test: in an empty throwaway repository the collector, the assessor and the report run and name nothing of a project.
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process')
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'acp-checker-')),repo=path.join(dir,'repo'),run=path.join(dir,'run'),home=path.join(dir,'claude')
fs.mkdirSync(repo,{recursive:true});fs.mkdirSync(home)
const git=(...a)=>cp.execFileSync('git',['-C',repo,...a],{stdio:'pipe'})
git('init','-q','-b','main');git('-c','user.name=t','-c','user.email=t@example.invalid','commit','-q','--allow-empty','-m','start')
fs.cpSync(__dirname,run,{recursive:true})
fs.writeFileSync(path.join(run,'settings.json'),JSON.stringify({repo,homeBranch:'main',claudeHome:home,claudeProjects:{coordinator:'example'},taskName:'ExampleTask'}))
delete process.env.ACP_CHECKER_SETTINGS
const at=n=>require(path.join(run,n))

test('one sample of an empty repository: collected, assessed and reported',()=>{
  const {look}=at('collect.cjs'),{assess}=at('audit.cjs'),{report}=at('monitor.cjs')
  const {snap,next}=look(),a=assess(snap,{})
  snap.monitor={}
  assert.equal(next.n,1)
  assert.deepEqual(Object.keys(a.problems).filter(k=>k!=='disk'),[])
  const text=report(snap,a,{fixes:{},due:[]},Date.now()+1800000)
  assert.match(text,/Claude coordinates\. Local main [0-9a-f]{10}/)
  assert.doesNotMatch(text,/undefined|NaN/)
})

test('a note needs a major, verified issue with a saving above its cost',()=>{
  const {worth}=at('tracking.cjs')
  const p={kind:'waste',verified:true,qualityHeld:true,source:'two samples',unit:'tokens',cases:3,cost:100,total:1000,threshold:0.05,saving:90,write:10,read:10,fix:10}
  assert.equal(worth(p,{}),true)
  assert.equal(worth({...p,saving:30},{}),false)
  assert.equal(worth({...p,cases:1},{}),false)
  assert.equal(worth(p,{declined:'x'}),false)
})

test('the peer monitor format is read from the brief and the reference beside it',()=>{
  fs.mkdirSync(path.join(repo,'.claude/get-shit-done/references'),{recursive:true})
  fs.copyFileSync(path.join(__dirname,'..','..','zimber-acp-15-claude','.claude','get-shit-done','references','peer-monitor.md'),path.join(repo,'.claude/get-shit-done/references/peer-monitor.md'))
  const f=at('format.cjs').format()
  assert.equal(f.revision,1)
  assert.ok(f.dig.length>20&&f.acp.length>20)
})
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
