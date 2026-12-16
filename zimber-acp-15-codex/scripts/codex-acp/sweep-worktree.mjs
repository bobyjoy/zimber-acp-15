// Isolated sweep for a protected lane. From main dev, after --prepare in sweep-run.mjs:
//   git -C <assigned> worktree add --detach .deploy-temp/sweep-<first12> <full SHA>
//   Populate that worktree's own node_modules from the same lockfile, without app credentials.
//   node scripts/codex-acp/sweep-worktree.mjs --dry|--run <lane> <full SHA> <plan.json>
// Existing --watch in sweep-run.mjs reads the batch in the assigned lane. No path override.
import {execFileSync,spawnSync} from 'node:child_process'
import {appendFileSync,closeSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,
  readdirSync,realpathSync,renameSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chain,checkSweepDisk,localGroups,testEnv} from './sweep-run.mjs'
import {certify,firstFailure,inputKey,reuse} from './sweep-green.mjs'
import {admission} from './lane-admission.mjs'
import {appLanes} from './delivery-alarm.mjs'
import {frameworkFile} from './layout.mjs'

const file=fileURLToPath(import.meta.url), here=dirname(file), root=resolve(here,'../..')
const bash=process.env.ACP_BASH||'C:/Program Files/Git/bin/bash.exe'
const gate=frameworkFile('gate-slot.sh').replaceAll('\\','/')
const json=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
const git=(cwd,...args)=>execFileSync('git',['--no-replace-objects',...args],{
  cwd,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:16*1024*1024}).trim()
const common=dir=>resolve(git(dir,'rev-parse','--path-format=absolute','--git-common-dir'))
const direct=path=>realpathSync.native(path)===resolve(path)

export function verifyWorktree(main,assigned,branch,sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)||resolve(git(assigned,'rev-parse','--show-toplevel'))!==assigned||
      git(assigned,'branch','--show-current')!==branch||
      git(assigned,'rev-parse','HEAD')!==sha||common(main)!==common(assigned))
    throw Error('Expected the assigned branch at the full tested SHA')
  const cwd=join(assigned,'.deploy-temp','sweep-'+sha.slice(0,12))
  if (!existsSync(cwd)) throw Error('Missing isolated worktree '+cwd+' for '+sha)
  if (!direct(cwd)||!lstatSync(join(cwd,'.git')).isFile()||
      resolve(git(cwd,'rev-parse','--show-toplevel'))!==cwd||common(cwd)!==common(main)||
      resolve(readFileSync(join(git(cwd,'rev-parse','--absolute-git-dir'),'gitdir'),'utf8').trim())!==join(cwd,'.git')||
      git(cwd,'branch','--show-current')||git(cwd,'rev-parse','HEAD')!==sha||
      git(cwd,'status','--porcelain','--untracked-files=no'))
    throw Error('Expected a clean detached worktree at the assigned SHA')
  if (readdirSync(cwd).some(name=>/^\.env(?:\.|$)/i.test(name)&&name!=='.env.local.example'))
    throw Error('Use a test checkout without app credentials')
  for (const dir of ['node_modules','.deploy-temp']) {
    const path=join(cwd,dir)
    if (existsSync(path)&&!direct(path)) throw Error('Expected a local '+dir+' directory')
  }
  return cwd
}

export function invocation(lane,assigned,{args,name}) {
  return (id,base)=>[bash,gate,lane+'-'+name+'-'+id,...args,
    '--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000','--reporter=default','--reporter=json',
    '--outputFile.json='+join(assigned,base+'.json').replaceAll('\\','/')]
}

function main([mode,lane,sha,plan,...extra]) {
  const branch=appLanes.find(name=>name.split('-')[0]===lane)
  if (!['--dry','--run'].includes(mode)||!branch||!/^[a-f0-9]{40}$/.test(sha)||!plan||extra.length)
    throw Error('Expected --dry|--run <lane> <full SHA> <plan.json>')
  if (Object.keys(process.env).some(k=>/^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY)$/i.test(k)))
    throw Error('Unexpected Git checkout override')
  if (git(root,'branch','--show-current')!=='dev') throw Error('Use the main dev script')
  const board=join(root,'.planning/workstreams/dev')
  const card=json(join(board,'lanes',lane+'.json'))
  const tree=/^(?:.*[\\/]acp-lane-)?(\d{3})$/i.exec(card.tree)?.[1]
  if (!tree||tree==='501'||String(card.lane)!==lane) throw Error('Check assigned tree')
  // Lane worktrees sit next to the main checkout unless ACP_LANE_PARENT names their folder.
  const assigned=resolve(process.env.ACP_LANE_PARENT||dirname(root),'acp-lane-'+tree)
  const verify=()=>verifyWorktree(root,assigned,branch,sha)
  const env=testEnv(process.env),cwd=verify()
  if (!admission(root,branch,sha).ok) throw Error('Lane admission failed')
  const {commands,secondPc}=localGroups(json(plan),json(join(cwd,'package.json')).scripts)
  if (!commands.length) throw Error('No main PC assignment')
  for (const c of commands) if (!lstatSync(join(cwd,c.config)).isFile()) throw Error('Missing '+c.config)
  const tools=[file,...['sweep-run.mjs','sweep-green.mjs','sweep-plan.mjs','lane-admission.mjs',
    'delivery-alarm.mjs'].map(name=>join(here,name)),bash,gate,...['heavy-run.cjs','heavy-memory.cjs',
    'heavy-ticket.cjs','heavy-priority.cjs','heavy-run.ps1'].map(name=>join(dirname(gate),name)),
    process.execPath,join(dirname(process.execPath),'npm.cmd'),join(dirname(process.execPath),'node_modules/npm/package.json'),
    ...['.bin/vitest.cmd','vitest/package.json','vitest/dist/cli.js'].map(name=>join(cwd,'node_modules',name))]
  const keyFor=c=>inputKey({cwd,sha,env,tools,
    definition:[c.id,c.type,invocation(lane,assigned,c)('batch','output')]})
  if (!keyFor(commands[0])) throw Error('Cannot certify isolated test inputs')
  console.log({mode,cwd,mainPc:commands.map(c=>c.name),secondPc})
  if (mode==='--dry') {
    for (const {type} of commands) checkSweepDisk(type)
    return 0
  }
  const start=Date.now(),group=sha.slice(0,10)+'-'+start.toString(36)
  const dir='.deploy-temp/'+lane+'-batch-'+group,batch=join(assigned,dir)
  mkdirSync(batch)
  const record=row=>appendFileSync(join(root,'.deploy-temp','acceptance-'+lane+'.jsonl'),JSON.stringify(row)+'\n')
  record({kind:'start',end:start,source:'Isolated suite preparation '+group})
  const progress=row=>{
    writeFileSync(join(batch,'progress.tmp'),JSON.stringify(row))
    renameSync(join(batch,'progress.tmp'),join(batch,'progress.json'))
  }
  const pointer=name=>join(assigned,'.deploy-temp','sweep-worktree-'+lane+'-'+name)
  function hit(c) {
    progress({id:c.id,deadline:Date.now()+c.seconds*2000})
    verify()
    c.key=keyFor(c)
    if (!c.key) throw Error('Cannot certify isolated test inputs')
    const prior=reuse(pointer(c.name),assigned,{lane,...c,invocation:invocation(lane,assigned,c)})
    if (!prior) return false
    verify()
    const source=prior.log.replace(/\.log$/,'-receipt.json')
    appendFileSync(join(batch,'reused.jsonl'),JSON.stringify({name:c.name,sha,originalSha:prior.sha,source})+'\n')
    console.log('Reused full config',prior.sha,c.name,prior.passed,join(assigned,source))
    return true
  }
  function run(c) {
    const {name,type,key}=c,base=dir+'/'+name,log=base+'.log'
    const command=invocation(lane,assigned,c)(group,base),label=command[2]
    verify()
    checkSweepDisk(type)
    const attempt=join(batch,name+'-attempt.tmp')
    writeFileSync(attempt,group,{flag:'wx'})
    renameSync(attempt,pointer(name))
    const fd=openSync(join(assigned,log),'wx'),queued=Date.now()
    let result
    try {result=spawnSync(bash,command.slice(1),{cwd,env,windowsHide:true,stdio:['ignore',fd,fd]})}
    finally {closeSync(fd)}
    if (result.status!==0) console.error(firstFailure(readFileSync(join(assigned,log),'utf8'),env),join(assigned,log))
    const ledger=json(join(board,'HEAVY-PAUSES.json'))
    const peak=ledger.peaks[type]?.label===label?ledger.peaks[type]:null
    const job=ledger.last?.label===label?ledger.last:null
    const resumeOwed=ledger.pauses.some(p=>p.by===label&&!p.resumedAt)
    const report=join(assigned,base+'.json'),data=existsSync(report)?json(report):{}
    const receipt={sha,name,cwd,command,log,exit:result.status,peak,job,resumeOwed,queued,
      start:Date.parse(job?.startedAt)||data.startTime,end:Date.parse(job?.endedAt??peak?.time),
      passed:data.numPassedTests,failed:data.numFailedTests,skipped:data.numPendingTests,success:data.success,
      developmentKey:keyFor(c)===key?key:null}
    writeFileSync(join(assigned,base+'-receipt.json'),JSON.stringify(receipt)+'\n',{flag:'wx'})
    console.log(name,receipt.exit,receipt.passed,receipt.failed,receipt.skipped,log)
    if (result.error) throw result.error
    verify()
    if (!receipt.developmentKey) throw Error('Isolated test inputs changed')
    if (result.status===0&&!certify(pointer(name),assigned,base,{key,name,type,command}))
      throw Error('Incomplete isolated pass for '+name)
    return receipt
  }
  console.log('Batch',batch)
  let exit=2
  try {return exit=chain(commands,group,run,record,mode,hit)}
  finally {progress({exit})}
}

if (process.argv[1]&&resolve(process.argv[1])===file) {
  try {process.exitCode=main(process.argv.slice(2))}
  catch (error) {console.error(error.message);process.exitCode=2}
}
