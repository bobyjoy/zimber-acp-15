// Opt-in from main dev only. Keep both normal runners byte-identical: those
// files are part of the original key, including for protected worktrees.
// node scripts/codex-acp/sweep-catchup.mjs --dry|--run <lane> <full merge SHA> <original plan.json> [--worktree]
// After a red round, a lane's own fix: <full tested SHA> and --since <full green SHA>, the SHA the round's evidence was recorded on.
// A daily landing: <landing lane> <full landing tip SHA> and --train <track lane>:<full SHA>,..., each riding track's evidence SHA.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {appLanes} from './delivery-alarm.mjs'
import {admission,appInput,appVersion,isRecord} from './lane-admission.mjs'
import {inputKey,keyedEnv,reuse} from './sweep-green.mjs'
import {sweepPlan} from './sweep-plan.mjs'
import {localGroups,checkSweepDisk,testEnv} from './sweep-run.mjs'
import {invocation as isolatedInvocation,verifyWorktree} from './sweep-worktree.mjs'
import {broadInput,inspectReaders} from './sweep-readers.mjs'
import {frameworkFile} from './layout.mjs'

const file=fileURLToPath(import.meta.url),here=dirname(file),root=resolve(here,'../..')
const {readCard,homeOf,treeOf}=createRequire(import.meta.url)(frameworkFile('heavy-priority.cjs'))
const hash=/^[a-f0-9]{40}$/,day=86400000
const digest=value=>createHash('sha256').update(value).digest('hex')
const json=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
const paths=text=>text.split('\0').filter(Boolean)

function runGit(cwd,args,extra={}) {
  const result=spawnSync('git',['--no-replace-objects','--no-optional-locks',...args],{cwd,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',...extra},windowsHide:true,
    timeout:20000,maxBuffer:64*1024*1024,encoding:'utf8'})
  if (result.error || result.status!==0 && !(args[0]==='merge-tree' && result.status===1) ||
      result.stdout.includes('\uFFFD')) throw Error('Cannot bound Git '+args[0])
  return result
}
const git=(cwd,...args)=>runGit(cwd,args).stdout.trim()

// The lane's own record commits (a progress card) may sit on the catch-up merge.
export const recordsAbove=20
// home: the branch the lane lands into, from its card (absent = dev); the merged side must
// sit on the home's first parents.
export function mergeScope(cwd,sha,limit=recordsAbove,home='dev') {
  if (!hash.test(sha) || git(cwd,'rev-parse','HEAD')!==sha) throw Error('Expected the checked-out merge SHA')
  // Walk first parents down to the first two-parent commit, the catch-up merge. Each
  // commit above it has one parent and only Check 0 record paths (tests are not records),
  // which join the changed set.
  let merge=sha,parents=git(cwd,'show','-s','--format=%P',merge).split(' ')
  const above=new Set()
  for (let walked=0;parents.length===1;walked++) {
    if (!hash.test(parents[0])) throw Error('Expected a two-parent catch-up merge')
    if (walked>=limit) throw Error('Expected the catch-up merge within '+limit+' record commits')
    const files=paths(runGit(cwd,['diff','--no-ext-diff','--no-textconv','--no-renames','--name-only','-z',
      parents[0],merge,'--']).stdout)
    if (!files.every(isRecord)) throw Error('Expected only record commits above the catch-up merge')
    files.forEach(p=>above.add(p))
    merge=parents[0]
    parents=git(cwd,'show','-s','--format=%P',merge).split(' ')
  }
  const [parent,dev]=parents
  if (parents.length!==2 || !parents.every(p=>hash.test(p))) throw Error('Expected a two-parent catch-up merge')
  const base=git(cwd,'merge-base','--all',parent,dev)
  if (!hash.test(base) || [parent,dev].includes(base) ||
      !git(cwd,'rev-list','--first-parent','refs/heads/'+home,'^'+base).split(/\r?\n/).includes(dev))
    throw Error('Expected an unambiguous catch-up from local '+home)
  const mergedAt=Number(git(cwd,'show','-s','--format=%ct',merge))*1000
  if (!Number.isSafeInteger(mergedAt) || mergedAt<=0 || mergedAt>Date.now()) throw Error('Invalid merge time')
  const objects=git(cwd,'rev-parse','--path-format=absolute','--git-path','objects')
  const tmp=realpathSync.native(tmpdir()),scratch=mkdtempSync(join(tmp,'acp-catchup-merge-'))
  const env={GIT_OBJECT_DIRECTORY:scratch,GIT_ALTERNATE_OBJECT_DIRECTORIES:objects,GIT_INDEX_FILE:join(scratch,'index')}
  try {
    const diff=(a,b)=>paths(runGit(cwd,['diff','--no-ext-diff','--no-textconv','--no-renames',
      '--name-only','-z',a,b,'--'],env).stdout)
    const result=runGit(cwd,['merge-tree','--write-tree','--name-only','--no-messages','-z',parent,dev],env)
    const [tree,...conflicts]=paths(result.stdout)
    if (!hash.test(tree) || Boolean(result.status)!==Boolean(conflicts.length)) throw Error('Unknown conflicts')
    // Include both sides of moves, even when the resolution restores "ours".
    // Include paths touched and reverted on dev since the split. Only walk
    // dev's first parent: merged branches can contain older catch-up histories.
    const touched=paths(runGit(cwd,['log','--format=','--first-parent','--diff-merges=first-parent',
      '--no-renames','--no-ext-diff','--name-only','-z',base+'..'+dev,'--'],env).stdout)
    const incoming=[...new Set([...diff(base,dev),...touched])].sort()
    // The merge's own fields stay on the merge: the tested tree is sha, the
    // evidence parent is the merge's first parent, records above are changed.
    const resolved=diff(parent,merge),resolutions=diff(tree,merge)
    const changed=[...new Set([...incoming,...resolved,...conflicts,...resolutions,...above])].sort()
    return {sha,merge,parent,dev,base,mergedAt,incoming,resolved,conflicts,resolutions,above:[...above].sort(),changed}
  } finally {
    if (dirname(scratch)===tmp && realpathSync.native(scratch)===scratch) rmSync(scratch,{recursive:true})
  }
}

// A lane's own fix after a red round (catch-up rule 3): the scope is the single-parent
// delta from the green SHA, where the round's evidence was recorded, to the checked-out
// SHA. A merge in it is a catch-up and takes mergeScope. The green SHA plays the merge's
// first parent; the first commit after it, the merge time (evidence must predate it).
export function sinceScope(cwd,sha,green) {
  if (!hash.test(sha) || git(cwd,'rev-parse','HEAD')!==sha) throw Error('Expected the checked-out SHA')
  let commit='',base=''
  try {commit=hash.test(green)?git(cwd,'rev-parse','--verify','--quiet',green+'^{commit}'):''} catch {}
  if (commit!==green) throw Error('Expected the full green SHA of a commit')
  try {base=git(cwd,'merge-base',green,sha)} catch {}
  if (green===sha || base!==green) throw Error('Expected the green SHA to be an ancestor of the checked-out SHA')
  const rows=git(cwd,'rev-list','--reverse','--parents',green+'..'+sha).split(/\r?\n/).map(row=>row.split(' '))
  rows.forEach(([commit,...parents],i)=>{
    if (!hash.test(commit) || parents.length!==1 || parents[0]!==(i?rows[i-1][0]:green))
      throw Error('Expected only single-parent commits after the green SHA: a catch-up merge takes the merge path')
  })
  if (rows.at(-1)[0]!==sha) throw Error('Expected only single-parent commits after the green SHA')
  const mergedAt=Number(git(cwd,'show','-s','--format=%ct',rows[0][0]))*1000
  if (!Number.isSafeInteger(mergedAt) || mergedAt<=0 || mergedAt>Date.now()) throw Error('Invalid commit time')
  // The net change stands where the merge's resolution does. Paths changed and changed
  // back inside the delta join it, both names of a move too.
  const resolved=paths(runGit(cwd,['diff','--no-ext-diff','--no-textconv','--no-renames','--name-only','-z',
    green,sha,'--']).stdout)
  const touched=paths(runGit(cwd,['log','--format=','--no-renames','--no-ext-diff','--name-only','-z',
    green+'..'+sha,'--']).stdout)
  const changed=[...new Set([...resolved,...touched])].sort()
  return {since:green,sha,parent:green,commits:rows.map(([commit])=>commit),mergedAt,resolved,conflicts:[],above:[],changed}
}

function isAncestor(cwd,a,b) {
  const result=spawnSync('git',['--no-replace-objects','--no-optional-locks','merge-base','--is-ancestor',a,b],{cwd,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},windowsHide:true,timeout:20000})
  if (result.error || ![0,1].includes(result.status)) throw Error('Cannot bound Git merge-base')
  return result.status===0
}

// The train carry. On a landing tip (a branch cut from dev, riding tracks merged
// --no-ff), a riding track's evidence SHA plays the parent. What changed after it: the net diff to
// the tip; the files of every single-parent commit the tip holds beyond the parent (paths changed and
// changed back, both names of a move); and for each first-parent merge after the parent, its conflicted
// paths and the paths where its tree differs from the automatic merge of its two parents (an edit
// beyond both sides). A merge's diff against its other parent is not listed: for the track's own
// merge that diff is the track's tested work, and every other path it holds is in the lists above.
// mergedAt: the first first-parent commit that holds the parent (the track's merge).
export function trainScope(cwd,tip,parent) {
  if (!hash.test(tip) || git(cwd,'rev-parse','HEAD')!==tip) throw Error('Expected the checked-out landing tip')
  let commit=''
  try {commit=hash.test(parent)?git(cwd,'rev-parse','--verify','--quiet',parent+'^{commit}'):''} catch {}
  if (commit!==parent || parent===tip || !isAncestor(cwd,parent,tip))
    throw Error('Expected each riding track SHA to be an ancestor of the landing tip: '+String(parent).slice(0,10))
  const rows=git(cwd,'rev-list','--first-parent','--reverse','--parents',parent+'..'+tip).split(/\r?\n/)
    .filter(Boolean).map(row=>row.split(' '))
  if (!rows.length || rows.some(row=>!row.every(p=>hash.test(p)))) throw Error('Expected first-parent commits after the track')
  // The first-parent line holds the parent from one commit on: a binary search finds that commit.
  let low=0,high=rows.length-1
  while (low<high) {
    const middle=(low+high)>>1
    if (isAncestor(cwd,parent,rows[middle][0])) high=middle
    else low=middle+1
  }
  const mergedAt=Number(git(cwd,'show','-s','--format=%ct',rows[low][0]))*1000
  if (!Number.isSafeInteger(mergedAt) || mergedAt<=0 || mergedAt>Date.now()) throw Error('Invalid merge time')
  const objects=git(cwd,'rev-parse','--path-format=absolute','--git-path','objects')
  const tmp=realpathSync.native(tmpdir()),scratch=mkdtempSync(join(tmp,'acp-train-merge-'))
  const env={GIT_OBJECT_DIRECTORY:scratch,GIT_ALTERNATE_OBJECT_DIRECTORIES:objects,GIT_INDEX_FILE:join(scratch,'index')}
  try {
    const diff=(a,b)=>paths(runGit(cwd,['diff','--no-ext-diff','--no-textconv','--no-renames',
      '--name-only','-z',a,b,'--'],env).stdout)
    const resolved=diff(parent,tip)
    const touched=paths(runGit(cwd,['log','--format=','--no-merges','--no-renames','--no-ext-diff','--name-only','-z',
      parent+'..'+tip,'--'],env).stdout)
    const merges=[],conflicts=new Set(),resolutions=new Set()
    for (const [merge,...parents] of rows) {
      if (parents.length<2) continue
      if (parents.length>2) throw Error('Expected two-parent merges on the landing branch')
      const result=runGit(cwd,['merge-tree','--write-tree','--name-only','--no-messages','-z',...parents],env)
      const [tree,...files]=paths(result.stdout)
      if (!hash.test(tree) || Boolean(result.status)!==Boolean(files.length)) throw Error('Unknown conflicts')
      files.forEach(p=>conflicts.add(p))
      diff(tree,merge).forEach(p=>resolutions.add(p))
      merges.push(merge)
    }
    const changed=[...new Set([...resolved,...touched,...conflicts,...resolutions])].sort()
    return {train:true,sha:tip,parent,mergedAt,merges,resolved,touched:[...new Set(touched)].sort(),
      conflicts:[...conflicts].sort(),resolutions:[...resolutions].sort(),above:[],changed}
  } finally {
    if (dirname(scratch)===tmp && realpathSync.native(scratch)===scratch) rmSync(scratch,{recursive:true})
  }
}

// After a catch-up the build and full types always rerun. After a lane's own fix the build
// reruns when an app path changed; types also when a TypeScript file did (tsconfig types tests).
// R8: a .ts or .tsx file under the four exchange folders is a Check 0 record, yet the app
// tsconfig ("**/*.ts", "**/*.tsx") compiles it: an app path for the build and the types.
const typedExchange=p=>/^(?:Claude|Codex) (?:in|out)\/.+\.tsx?$/.test(p)
export function remainingGates(scope) {
  if (!scope.since) return ['build','signed-in walk','full types']
  const app=scope.changed.some(p=>appInput(p) || typedExchange(p))
  const typed=app || scope.changed.some(p=>!isRecord(p) && /\.(?:[cm]?[jt]sx?|json)$/.test(p))
  return [...app?['build']:[],'signed-in walk',...typed?['full types']:[]]
}

function regular(path) {
  const stat=lstatSync(path)
  if (!stat.isFile() || !stat.size || realpathSync.native(path)!==resolve(path)) throw Error('Indirect or empty input')
  return readFileSync(path)
}

// Reviewed scheduler-only changes. gate-slot.sh and heavy-run.cjs use queueOrder (heavy-priority.cjs) to choose the
// next ticket, never to change the test process. A proof keyed with a reviewed pair's "before" contents may carry
// over its "after" contents. List each pair as {revision, before, after}, before and after being sha256 hex of the
// file bytes. The source project pinned one reviewed revision; this package starts with none. All others miss.
export const reviewedQueueChanges=[]
const scheduler=frameworkFile('heavy-priority.cjs')
function queuePin(entries,pins) {
  const index=entries.findIndex(([path])=>path===scheduler)
  return index<0?undefined:pins.find(pin=>pin.after===entries[index][1])
}
export function originalQueue(entries,pins=reviewedQueueChanges) {
  const pin=queuePin(entries,pins)
  return pin?entries.map(entry=>entry[0]===scheduler?[scheduler,pin.before]:entry):null
}

// Recompute the original key with the parent tree and today's local inputs.
// Check the projection against the unmodified runner on the actual checkout.
// A format change, missing file or different tool/environment cannot grant reuse.
export function keys({cwd,sha,tools,env,definition}) {
  const others=paths(runGit(cwd,['ls-files','--others','-z','--','.',':(exclude)node_modules/**',
    ':(exclude)**/node_modules/**',':(exclude).deploy-temp/**',':(exclude).next/**']).stdout)
    .filter(p=>!/^(?:\.deploy-temp-npmci\.log|(?:ai-profile|search-profile-ai)-debug\.log|tsconfig\.tsbuildinfo)$/.test(p))
  const local=['node_modules/.package-lock.json','node_modules/vitest/vitest.mjs',...others].map(p=>join(cwd,p))
  const user=env.USERPROFILE || env.HOME
  const entries=[...local,...tools].map(p=>[p,digest(regular(p))])
  for (const p of [user&&join(user,'.npmrc'),env.npm_config_userconfig,env.npm_config_globalconfig,
    env.NPM_CONFIG_USERCONFIG,env.NPM_CONFIG_GLOBALCONFIG].filter(Boolean)) {
    try { entries.push([p,digest(regular(p))]) }
    catch (error) {if (error.code!=='ENOENT') throw error; entries.push([p,null])}
  }
  const runtime=[process.execPath,process.versions,process.platform,process.arch,
    keyedEnv(env)]
  const versions=new Map()
  const priorQueue=originalQueue(entries)
  function key(commit,group,queueOnly=false) {
    if (queueOnly && !priorQueue) return null
    if (!versions.has(commit)) versions.set(commit,[appVersion(cwd,commit),git(cwd,'rev-parse',commit+'^{tree}')])
    return digest(JSON.stringify([...versions.get(commit),cwd,group,queueOnly?priorQueue:entries,...runtime]))
  }
  if (key(sha,definition)!==inputKey({cwd,sha,tools,env,definition})) throw Error('Cannot verify current inputs')
  const normalized=entries.map(([p,value])=>[relative(cwd,p).startsWith('..')?p:relative(cwd,p),value])
  return {key,signature:digest(JSON.stringify([normalized,...runtime])),queueChange:queuePin(entries,reviewedQueueChanges)}
}

export function runnerInputs({assigned,cwd,lane,env,worktree},c) {
  const bash=process.env.ACP_BASH||'C:/Program Files/Git/bin/bash.exe',gate=frameworkFile('gate-slot.sh').replaceAll('\\','/')
  const tools=worktree?['sweep-worktree.mjs','sweep-run.mjs','sweep-green.mjs','sweep-plan.mjs',
    'lane-admission.mjs','delivery-alarm.mjs']:['sweep-run.mjs','sweep-green.mjs']
  const npm=[join(dirname(process.execPath),'npm.cmd'),join(dirname(process.execPath),'node_modules/npm/package.json')]
  const invocation=worktree?isolatedInvocation(lane,assigned,c):(id,base)=>[bash,gate,lane+'-'+c.name+'-'+id,...c.args,
    '--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000','--reporter=default',
    '--reporter=json','--outputFile.json='+base+'.json']
  const input={cwd,env,definition:[c.id,c.type,invocation('batch','output')],tools:[
    ...tools.map(name=>join(here,name)),bash,gate,...['heavy-run.cjs','heavy-memory.cjs','heavy-ticket.cjs',
      'heavy-priority.cjs','heavy-run.ps1'].map(name=>join(dirname(gate),name)),
    ...(worktree?[process.execPath,...npm]:[...npm,process.execPath]),
    ...['.bin/vitest.cmd','vitest/package.json','vitest/dist/cli.js'].map(name=>join(cwd,'node_modules',name))]}
  const pointer=join(assigned,'.deploy-temp','sweep-'+(worktree?'worktree':'dev')+'-'+lane+'-'+c.name)
  return {input,pointer,invocation}
}

// recorded: the tree a receipt without its own cwd was recorded in (a riding track's tree on --train).
function previous({worktree,cwd,assigned,lane,scope,params,current,old,priorCwd,recorded=cwd,tracked,now},c) {
  const {input,invocation,pointer}=params(c,priorCwd)
  const verify=key=>reuse(pointer,assigned,{lane,name:c.name,type:c.type,key,invocation})
  let key=old.key(scope.parent,input.definition),receipt=verify(key),schedulerChange
  if (!receipt) {
    key=old.key(scope.parent,input.definition,true)
    receipt=verify(key)
    if (receipt) schedulerChange=old.queueChange
  }
  if (!receipt || receipt.sha!==scope.parent || (receipt.cwd??recorded)!==priorCwd ||
      (worktree?receipt.start:receipt.end)>scope.mergedAt+999 || receipt.end>now) throw Error('No matching original parent proof')
  if (now-receipt.end>day) return {expired:true}
  const source=receipt.log.replace(/\.log$/,'-receipt.json')
  const parts=[source,receipt.log.replace(/\.log$/,'.json'),receipt.log].map(p=>regular(join(assigned,p)))
  const evidence=digest(parts.map(digest).join(''))
  if (!regular(pointer).toString().endsWith(' '+evidence) ||
      JSON.stringify(JSON.parse(parts[0]))!==JSON.stringify(receipt)) throw Error('Original proof changed')
  const files=JSON.parse(parts[1]).testResults.map(f=>{
    if (!f.assertionResults.length) throw Error('Empty test file')
    return relative(priorCwd,resolve(priorCwd,f.name)).replaceAll('\\','/')
  })
  const readers=inspectReaders({...scope,config:c.config,files,tracked,
    read:name=>regular(join(cwd,name)).toString('utf8')})
  const currentInputKey=current.key(scope.sha,input.definition)
  return {action:'carry',originalSha:scope.parent,source,key,currentInputKey,evidence,schedulerChange,end:receipt.end,
    passed:receipt.passed,skipped:receipt.skipped,...readers}
}

export function decide(opts) {
  if (opts.train) return trainDecide(opts)
  const {assigned,cwd,sha,worktree,since,home}=opts
  const scope=since?sinceScope(cwd,sha,since):mergeScope(cwd,sha,undefined,home)
  const priorCwd=worktree?join(assigned,'.deploy-temp','sweep-'+scope.parent.slice(0,12)):cwd
  return judge(opts,scope,priorCwd)
}

// --train (Decision 8): each group carries from the first riding track, oldest last landing first,
// whose pass is valid under the rules below on that track's own scope, with that track's tree as
// cwd and evidence; else it runs. A riding SHA that is no ancestor of the tip refuses the decision.
function trainDecide(opts) {
  const {cwd,sha,commands,train}=opts
  const order=[...train].sort((a,b)=>(a.at??'')<(b.at??'')?-1:(a.at??'')>(b.at??'')?1:0)
  const judged=order.map(track=>({track,decision:judge({...opts,lane:track.lane,assigned:track.tree},
    trainScope(cwd,sha,track.sha),track.tree,true)}))
  const groups=commands.map(({id,name},i)=>{
    const from=judged.find(({decision})=>decision.groups[i].action==='carry')
    if (from) return {...from.decision.groups[i],track:from.track.lane,cwd:from.track.tree}
    return {name,id,action:'run',reason:judged.map(({track,decision})=>track.lane+': '+decision.groups[i].reason).join('; ')}
  })
  const full=judged.every(({decision})=>decision.full)?judged.map(({track,decision})=>track.lane+': '+decision.full).join('; '):''
  const union=field=>[...new Set(judged.flatMap(({decision})=>decision.scope[field]))].sort()
  const scope={sha,train:judged.map(({track,decision})=>({lane:track.lane,sha:track.sha,tree:track.tree,at:track.at,
    mergedAt:decision.scope.mergedAt,changed:decision.scope.changed,full:decision.full})),
    resolved:union('resolved'),conflicts:union('conflicts'),changed:union('changed')}
  const retry=new Set(groups.filter(g=>g.action==='run').map(g=>g.id))
  return {sha,scope,full,remaining:remainingGates(scope),groups:groups.map(g=>full || g.action==='carry' && retry.has(g.id)?
    {name:g.name,id:g.id,action:'run',reason:full || 'Another member of this set needs a run'}:g)}
}

// The carry rules on one scope. separate: the evidence sits in another tree (priorCwd) whose local
// inputs must match this one's (an isolated worktree, or a riding track's tree on --train).
function judge(opts,scope,priorCwd,train=false) {
  const {assigned,cwd,sha,lane,commands,worktree,since,now=Date.now()}=opts
  const params=opts.params??((c,dir)=>runnerInputs({...opts,cwd:dir},c))
  const broad=scope.changed.find(broadInput)
  // An all-ours merge still runs everything; records above it do not change that.
  let full=broad?'Unbounded shared input '+broad:!scope.resolved.length?'No net tree change'+
    (since?' since the green SHA':scope.above.length?' from the catch-up merge, only records above it':''):''
  const groups=commands.map(({id,name})=>({id,name,action:'run'}))
  if (!full) try {
    const current=keys({...params(commands[0],cwd).input,sha})
    const old=worktree || train?keys({...params(commands[0],priorCwd).input,sha:scope.parent}):current
    if (current.signature!==old.signature) throw Error('Local inputs differ between worktrees')
    const tracked=new Set(paths(runGit(cwd,['ls-tree','-r','--name-only','-z',sha]).stdout))
    const recorded=train?priorCwd:cwd
    for (const [i,c] of commands.entries()) {
      try {
        const evidence=previous({worktree,cwd,assigned,lane,scope,params,current,old,priorCwd,recorded,tracked,now},c)
        if (evidence.expired) {full='Evidence older than daily sync';break}
        Object.assign(groups[i],evidence)
      } catch (error) {groups[i].reason=error.message}
    }
  } catch (error) {full=error.message}
  const retry=new Set(groups.filter(g=>g.action==='run').map(g=>g.id))
  return {sha,scope,full,remaining:remainingGates(scope),groups:groups.map(g=>full || retry.has(g.id)?
    {name:g.name,id:g.id,action:'run',reason:full || g.reason || 'Another member of this set needs a run'}:g)}
}

export function splitPlan({plan,commands,groups,full}) {
  const {mainPc,secondPc}=sweepPlan(plan)
  const carry=[],sets=[]
  for (const id of mainPc.sets) {
    const members=commands.filter(c=>c.id===id).map(c=>groups.find(g=>g.name===c.name))
    if (!full && members.length===id.split('+').length && members.every(g=>g?.action==='carry')) carry.push(...members)
    else sets.push({id,mainPcSeconds:plan.sets.find(s=>s.id===id).mainPcSeconds})
  }
  return {carry,local:{sets},secondPc:secondPc.sets}
}

export function catchup(opts) {
  const {mode,assigned,lane,verify,execute,plan,commands,sha}=opts
  verify()
  const decision=decide(opts)
  const {carry,local,secondPc}=splitPlan({...decision,plan,commands})
  const summary={sha,...decision.scope.since?{since:decision.scope.since}:{},
    ...decision.scope.train?{train:decision.scope.train.map(t=>t.lane)}:{},full:decision.full,
    carry:carry.map(g=>g.name),run:local.sets.map(s=>s.id),secondPc,remaining:decision.remaining}
  console.log(JSON.stringify({...summary,reasons:decision.groups.filter(g=>g.reason).map(g=>[g.name,g.reason])}))
  verify()
  if (mode==='--dry') return {...decision,summary,exit:0}
  if (mode!=='--run') throw Error('Expected --dry or --run')
  const temp=join(assigned,'.deploy-temp')
  mkdirSync(temp,{recursive:true})
  if (realpathSync.native(temp)!==resolve(temp)) throw Error('Expected local evidence directory')
  const dir=mkdtempSync(join(temp,lane+'-catchup-'+sha.slice(0,10)+'-'))
  const save=(name,data)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  console.log('Catch-up evidence',dir)
  save('decision.json',{...decision,summary,plan})
  save('local.json',local)
  const exit=local.sets.length?execute(join(dir,'local.json'),!decision.scope.resolved.length):0
  verify()
  if (carry.length) {
    const again=decide({...opts,commands:carry.map(g=>commands.find(c=>g.name===c.name))})
    if (again.full || JSON.stringify(again.groups)!==JSON.stringify(carry))
      throw Error('Carry evidence changed or expired. Repeat the catch-up decision.')
  }
  // Only provenance, never issue a green, advance a pointer or count reused time.
  save('result.json',{...summary,carry,exit})
  return {dir,exit}
}

export function parseArgs([mode,lane,sha,planPath,...extra]) {
  const usage='Expected --dry|--run <lane> <full merge or tested SHA> <original plan.json> [--worktree] [--since <full green SHA>]'+
    ' | --dry|--run <landing lane> <full landing tip SHA> <original plan.json> --train <track lane>:<full SHA>,...'
  let worktree=false,since,train
  for (let i=0;i<extra.length;i++) {
    if (extra[i]==='--worktree' && !worktree) worktree=true
    else if (extra[i]==='--since' && since===undefined && hash.test(extra[i+1]??'')) since=extra[++i]
    else if (extra[i]==='--train' && train===undefined && /^\d+:[a-f0-9]{40}(?:,\d+:[a-f0-9]{40})*$/.test(extra[i+1]??''))
      train=extra[++i].split(',').map(pair=>({lane:pair.split(':')[0],sha:pair.split(':')[1]}))
    else throw Error(usage)
  }
  // The train runs on the landing tree's own HEAD, never in an isolated copy or after a red round.
  if (train && (worktree || since || new Set(train.map(t=>t.lane)).size!==train.length)) throw Error(usage)
  const branch=appLanes.find(name=>name.split('-')[0]===lane)
  if (!['--dry','--run'].includes(mode) || !branch || !hash.test(sha) || !planPath) throw Error(usage)
  return {mode,lane,sha,planPath,worktree,since,train,branch}
}

function main(argv) {
  const {mode,lane,sha,planPath,worktree,since,train:riding,branch}=parseArgs(argv)
  if (Object.keys(process.env).some(k=>/^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(k)))
    throw Error('Unexpected Git checkout override')
  const card=json(join(root,'.planning/workstreams/dev/lanes',lane+'.json'))
  const tree=/^(?:.*[\\/]acp-lane-)?(\d{3})$/i.exec(card.tree)?.[1]
  if (!tree || tree==='501' || String(card.lane)!==lane) throw Error('Check assigned tree')
  // Lane worktrees sit next to the main checkout unless ACP_LANE_PARENT names their folder.
  const assigned=join(process.env.ACP_LANE_PARENT||dirname(root),'acp-lane-'+tree).replaceAll('\\','/'),env=testEnv(process.env)
  // The lane's home (absent = dev) bounds the catch-up merge and Check 0; the carry still runs from main dev.
  const home=homeOf(card)
  // Each riding track: a track card with a tree, where its own evidence lives; its last landing orders it.
  const train=riding?.map(({lane:id,sha:parent})=>{
    const row=readCard(root,id),at=row?.lastLanding?.at
    const path=row && typeof row.track==='string' && row.track.trim() && treeOf(row,root)
    if (!path || at!==undefined && typeof at!=='string') throw Error('Check riding track '+id+': a track card with a tree')
    return {lane:id,sha:parent,tree:path,at}
  })
  function verify() {
    if (git(root,'branch','--show-current')!=='dev' || !admission(root,branch,sha,home).ok)
      throw Error('Require main dev and Check 0')
    if (worktree) return verifyWorktree(root,resolve(assigned),branch,sha)
    if (resolve(git(assigned,'rev-parse','--show-toplevel'))!==resolve(assigned) ||
        resolve(git(assigned,'rev-parse','--path-format=absolute','--git-common-dir'))!==
          resolve(git(root,'rev-parse','--path-format=absolute','--git-common-dir')) ||
        git(assigned,'branch','--show-current')!==branch || git(assigned,'rev-parse','HEAD')!==sha ||
        git(assigned,'status','--porcelain','--untracked-files=no') ||
        ['.env','.env.local','.env.test','.env.test.local'].some(n=>existsSync(join(assigned,n))))
      throw Error('Expected clean assigned SHA without app credentials')
    return assigned
  }
  const cwd=verify(),plan=json(planPath)
  const {commands}=localGroups(plan,json(join(cwd,'package.json')).scripts)
  if (!commands.length) throw Error('No main PC assignment')
  for (const c of commands) {
    if (!lstatSync(join(cwd,c.config)).isFile()) throw Error('Missing '+c.config)
    if (mode==='--dry') checkSweepDisk(c.type)
  }
  function execute(local,sameTree) {
    const runner=join(here,worktree?'sweep-worktree.mjs':'sweep-run.mjs')
    // When ours won every conflict, prevent an exact-tree hit on the old parent.
    const runEnv=sameTree?{...process.env,ACP_CATCHUP_SHA:sha}:process.env
    const result=spawnSync(process.execPath,[runner,'--run',lane,sha,local],
      {cwd:root,env:runEnv,windowsHide:true,stdio:'inherit'})
    if (result.error || ![0,1,2].includes(result.status)) throw Error('Original sweep runner interrupted')
    return result.status
  }
  return catchup({mode,lane,sha,since,train,home,plan,assigned,cwd,env,worktree,commands,verify,execute}).exit
}

if (process.argv[1] && resolve(process.argv[1])===file) {
  try {process.exitCode=main(process.argv.slice(2))}
  catch (error) {console.error(error.message);process.exitCode=2}
}
