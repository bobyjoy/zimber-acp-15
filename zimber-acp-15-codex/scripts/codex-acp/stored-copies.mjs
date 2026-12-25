// stored-copies: the tests a plan runs at its END because they hold a stored copy of an old result (a hash of markup or
// schemas, a list of sizes) and read a file the plan changed. An intended change makes such a copy out of date; found here
// it costs minutes, found in the merge check it costs hours (in the source project, of 71 failed tests in 14 days of merge checks 43 were these).
//   node scripts/codex-acp/stored-copies.mjs --base REF [--head REV] [--slow]            the selection and its commands
//   node scripts/codex-acp/stored-copies.mjs --base REF --run [--round] [--slow] [--label NAME] [--wait-until=ISO]   --round: the joined code; without it a wide run is refused
//   node scripts/codex-acp/stored-copies.mjs --files LIST.txt --label NAME    your own list of test files, whole paths, each config a gate job of its own
//     runs them through the gate, up to four groups in its queue at once, one worker each; exit 0 all passed, 1 a red or a group
//     without a result
//   node scripts/codex-acp/stored-copies.mjs --learn     renews stored-copies.json from the merge checks' reports on this machine (acp-limits.json, checkReports)
// REF: the branch the plan started from; for a round of several plans, its track. It never rewrites a stored value: look at
// each difference, confirm it is intended, then re-take it with a "Was" note.
// The reach is the sweep's own (sweep-readers.mjs). Not covered: node:test files, and tests whose reads nobody can
// bound and that no import ties to the change (counted in the output; the merge check runs them).
import {execFileSync,spawn} from 'node:child_process'
import {closeSync,existsSync,mkdirSync,openSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fileReaches,reachContext,reachIndex,reachMeets,readAt} from './sweep-readers.mjs'
import {leftBehind} from './repin-join.mjs'
import {survey} from './sweep-survey.mjs'
import {frameworkFile,frameworkUrl} from './layout.mjs'
const {checkReds,checkReports,storedCopyRed}=await import(frameworkUrl('efficiency.mjs'))

const BASH=process.env.ACP_BASH || 'C:/Program Files/Git/bin/bash.exe', CMD_CAP=7800, SLOW=5, AT_ONCE=4, WAIT_HOURS=6
const DATA=fileURLToPath(new URL('./stored-copies.json',import.meta.url))
// The gate beside this tool, never the lane's own repository (a lane of another repository has no queue there). A copy in a
// worktree hands over to the one shared queue by itself.
const GATE=frameworkFile('gate-slot.sh')
const slash=p=>String(p).replaceAll('\\','/')
const git=(cwd,args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',maxBuffer:256*1024*1024,windowsHide:true,
  stdio:['ignore','pipe','pipe']}).trim()
const lines=text=>text.split('\n').filter(Boolean)

const OUT='.deploy-temp/stored-copies'
// Named test files, one shareable gate command per config: a list of your own never needs a bash script around vitest, which the
// gate cannot measure and so must run alone.
export function namedFiles({tree,files}) {
  const wanted=new Set(files.map(slash)), {rows}=survey(tree,reachContext(tree,{rev:'HEAD'})), placed=new Set(rows.flatMap(r=>r.tests ?? []))
  const groups=rows.map(r=>({config:r.config,name:r.name,files:(r.tests ?? []).filter(f=>wanted.has(f))})).filter(g=>g.files.length)
  return {groups,files:[...wanted].filter(f=>placed.has(f)).length,slow:[],unplaced:[...wanted].filter(f=>!placed.has(f))}
}

const COPY=/['"`][0-9a-f]{12,64}['"`]|\[ ?\d{3,}(?:, ?\d{3,})+/
export const holdsCopy=text=>COPY.test(text)
// What a test stores: in itself, in the test data and helpers it imports, in the data files it reads by name.
const SIDE=/(?:^|\/)(?:__tests__|__fixtures__|fixtures|test)\/|\.test\.|\.(?:json|txt|md)$/
// Named: a test that stores a copy and names a changed file in that same text (a table of path and hash). Its reads may be
// unbounded (a table read in a loop), so the import and read graph alone would not tie it to the change.
function copyHolders(ctx,reach,tests,changed=[]) {
  const near=new Map(tests.map(t=>[t,[t,...reach.get(t).near.filter(f=>ctx.blob.has(f) && SIDE.test(f))]]))
  const holds=new Map(), names=new Set()
  for (const [file,text] of readAt(ctx,[...new Set([...near.values()].flat())])) {
    holds.set(file,holdsCopy(text ?? ''))
    if (holds.get(file) && changed.some(c=>c!==file && text.includes(c))) names.add(file)
  }
  const holders=tests.filter(t=>near.get(t).some(f=>holds.get(f)))
  return {holders,named:new Set(holders.filter(t=>near.get(t).some(f=>names.has(f))))}
}

const TEST=/^[^.].*\.test\.tsx?$/
export function storedCopies({tree,base,head,known,slow=false}) {
  const from=git(tree,['merge-base',base,head ?? 'HEAD'])
  const uncommitted=head ? [] : [...lines(git(tree,['diff','--name-only','--no-renames','HEAD'])),...lines(git(tree,['ls-files','--others','--exclude-standard']))]
  const changed=[...new Set([...lines(git(tree,['diff','--name-only','--no-renames',from,head ?? 'HEAD'])),...uncommitted])]
  const ctx=reachContext(tree,{rev:head ?? 'HEAD'}), {rows,reach}=survey(tree,ctx), index=reachIndex(changed)
  const placed=new Set(rows.flatMap(r=>r.tests ?? []))
  const loose=ctx.files.filter(f=>TEST.test(f) && !placed.has(f))
  const all=new Map([...reach.tests,...fileReaches(tree,loose,ctx)])
  const {holders,named}=copyHolders(ctx,all,[...all.keys()],changed), tied=f=>named.has(f) || reachMeets(all.get(f).paths,index), met=holders.filter(tied)
  const failed=new Set(known.failed), late=f=>!slow && known.slow[f]!==undefined && !failed.has(f)
  const unplaced=met.filter(f=>!placed.has(f)), runs=new Set(met.filter(f=>placed.has(f) && !late(f)))
  const groups=rows.map(r=>({config:r.config,name:r.name,files:(r.tests ?? []).filter(f=>runs.has(f))})).filter(g=>g.files.length)
  return {from,changed,uncommitted,groups,files:runs.size,seconds:Math.round([...runs].reduce((sum,f)=>sum+(known.slow[f] ?? known.other),0)),
    slow:met.filter(f=>placed.has(f) && late(f)),slowSeconds:Math.round(met.filter(f=>placed.has(f) && late(f)).reduce((sum,f)=>sum+known.slow[f],0)),
    unplaced,unread:rows.filter(r=>r.error).map(r=>r.config+' ('+r.error+')'),
    unjudged:holders.filter(f=>placed.has(f) && all.get(f).always && !tied(f))}
}

// One gate command per config; a list longer than cmd.exe takes becomes several commands.
export function commandsOf({gate=GATE,label,groups,dir=OUT,kind='copies'}) {
  const out=[]
  for (const g of groups) {
    let part=0
    const command=files=>{
      const name=g.name+(part ? '-'+(part+1) : '')
      return {name,command:[BASH,slash(gate),label+'-'+kind+'-'+name,'npx.cmd','vitest','run','--config',g.config,
        ...files,'--maxWorkers=1','--reporter=json','--outputFile.json='+dir+'/'+name+'.json']}
    }
    let files=[]
    for (const file of g.files) {
      if (files.length && command([...files,file]).command.join(' ').length>=CMD_CAP-60) { out.push(command(files)); part++; files=[] }
      files.push(file)
    }
    out.push(command(files))
  }
  return out
}

// An eval set runs nothing until its own variable names a mode. Scripted costs nothing; a paid mode is never inherited from the shell.
export function freeEvals(command,cwd) {
  const env={}
  for (const f of command.filter(a=>a.endsWith('.eval.ts')))
    for (const [,name,out] of readFileSync(join(cwd,f),'utf8').matchAll(/process\.env\.([A-Z_]*EVALS?)(_OUT)?\b/g))
      if (out) env[name+out]='.deploy-temp/stored-copies/'+name.toLowerCase()+'-result.json' // some refuse to run without one
      else env[name]='scripted'
  return env
}

// The gate decides what fits beside what; several tickets at once cost one turn in a busy queue, not one turn per group.
function gateRun(command,{cwd,log,waitUntil}) {
  const until=waitUntil ?? new Date(Date.now()+WAIT_HOURS*3600000).toISOString(), fd=openSync(log,'w')
  return new Promise(done=>{
    const child=spawn(command[0],[command[1],'--wait-until='+until,...command.slice(2)],{cwd,windowsHide:true,stdio:['ignore',fd,fd],
      env:{...process.env,GATE_FOR_PID:String(process.pid),...freeEvals(command,cwd)}}) // a stopped run must not leave its groups in the queue
    child.on('error',done).on('close',done)
  }).finally(()=>closeSync(fd))
}

export async function runCopies({tree,label,selection,waitUntil,exec=gateRun,print=console.log,out=OUT,kind}) {
  const dir=join(tree,out), missing=[], reds=[]
  mkdirSync(dir,{recursive:true})
  let tests=0
  const queue=commandsOf({label,groups:selection.groups,dir:out,kind})
  const one=async c=>{
    const file=join(dir,c.name+'.json')
    rmSync(file,{force:true}) // an earlier report must not stand in for this run
    await exec(c.command,{cwd:tree,log:join(dir,c.name+'.log'),waitUntil})
    let r
    try { r=JSON.parse(readFileSync(file,'utf8')) } catch { missing.push(c.name); print(c.name+': no result, see '+slash(join(dir,c.name+'.log'))); return }
    const ran=r.numPassedTests+r.numFailedTests
    tests+=ran
    const broken=r.testResults.filter(s=>s.status==='failed' && !s.assertionResults.some(a=>a.status==='failed'))
    for (const s of broken) reds.push({file:s.name,title:'the file did not run',message:s.message ?? ''})
    for (const s of r.testResults) for (const a of s.assertionResults) if (a.status==='failed') reds.push({file:s.name,title:a.title,message:a.failureMessages?.[0] ?? ''})
    print(c.name+': '+r.numPassedTests+' passed, '+r.numFailedTests+' failed'+(broken.length ? ', '+broken.length+' files did not run' : ''))
    if (!ran && !broken.length) missing.push(c.name) // a group that ran nothing proves nothing
  }
  await Promise.all(Array.from({length:AT_ONCE},async()=>{ while (queue.length) await one(queue.shift()) }))
  for (const r of reds) print('  '+slash(r.file).split('/').at(-1)+' | '+r.title+' | '+r.message.replace(/\s+/g,' ').slice(0,200))
  if (reds.length) print('Look at each difference. Intended: re-take the value with a "Was" note. Not intended: fix the code. Never re-take one unseen.')
  print((kind ? 'named files: ' : 'stored copies: ')+selection.files+' files, '+tests+' tests, '+reds.length+' failed'+(reds.length ? ' ('+reds.filter(r=>storedCopyRed(r.message)).length+' stored copies)' : '')+
    (selection.slow.length ? '; '+selection.slow.length+' slow files left to the merge check' : '')+
    (selection.unplaced.length ? '; '+selection.unplaced.length+' files in no config' : '')+
    (missing.length ? '; '+missing.length+' group'+(missing.length>1 ? 's' : '')+' gave no result: '+missing.join(', ') : ''))
  return reds.length || missing.length ? 1 : 0
}

// The slow stored copies (middle time of a file, at least SLOW seconds) and the files that failed this way in a merge check.
export function learn({tree,reports,known}) {
  const ctx=reachContext(tree), here=f=>ctx.blob.has(f), times=new Map()
  // A report names files by their full path in another worktree: the longest tail this repository knows.
  const rel=name=>{ for (let p=slash(name),i;;p=p.slice(i+1)) { if (here(p)) return p; if ((i=p.indexOf('/'))<0) return slash(name) } }
  for (const {report} of reports) for (const s of report.testResults ?? []) {
    const file=rel(s.name)
    if (here(file)) times.set(file,[...times.get(file) ?? [],(s.endTime-s.startTime || 0)/1000])
  }
  const middle=new Map([...times].map(([f,a])=>[f,a.sort((x,y)=>x-y)[a.length>>1]]))
  const seconds={...Object.fromEntries(Object.entries(known.slow).filter(([f])=>here(f) && !middle.has(f))),...Object.fromEntries(middle)}
  const {holders}=copyHolders(ctx,fileReaches(tree,Object.keys(seconds),ctx),Object.keys(seconds))
  const fast=holders.filter(f=>seconds[f]<SLOW)
  return {slow:Object.fromEntries(holders.filter(f=>seconds[f]>=SLOW).sort().map(f=>[f,Math.round(seconds[f])])),
    failed:[...new Set([...known.failed,...checkReds(reports).filter(r=>r.stored).map(r=>rel(r.file))])].filter(here).sort(),
    other:fast.length ? +(fast.reduce((sum,f)=>sum+seconds[f],0)/fast.length).toFixed(1) : known.other ?? 1}
}

// A wide run belongs to the joined code. Run per plan it is done again by the round and again before the home branch, and its
// waiting groups keep everybody else's work out of the queue. A plan runs its own few tests; --round says "this is the joined code".
export const wideRefusal=({files,limit,round})=>round || files<=limit ? '' : 'refused: '+files+' test files are a wide run, and one plan runs at most '+limit+
  '. Run the new tests, the named ones and the direct ones; write the rest on the SUMMARY line "Owed to the round:". The one who joins the plans adds --round.'
// planTestFiles in the repository's .planning/acp-limits.json; 12 without the file or the value.
export function planLimit(tree) {
  const file=join(tree,'.planning','acp-limits.json')
  return (existsSync(file) ? JSON.parse(readFileSync(file,'utf8')).planTestFiles : undefined) ?? 12
}

async function cli(argv) {
  const flags=new Set(['--run','--slow','--learn','--round']), valued=['--base','--head','--label','--files'], opt={}
  for (let i=0;i<argv.length;i++) {
    if (flags.has(argv[i])) opt[argv[i].slice(2)]=true
    else if (valued.includes(argv[i]) && argv[i+1] && !argv[i+1].startsWith('-')) opt[argv[i].slice(2)]=argv[++i]
    else if (argv[i].startsWith('--wait-until=')) opt.waitUntil=argv[i].slice(13)
    else opt.bad=true
  }
  if (opt.bad || [opt.learn,opt.base,opt.files].filter(Boolean).length!==1 || (opt.run && opt.head)) {
    console.error('usage: node scripts/codex-acp/stored-copies.mjs --base REF [--head REV] [--slow] | --base REF --run [--round] [--slow] [--label NAME] [--wait-until=ISO] | --files LIST.txt --label NAME [--round] [--wait-until=ISO] | --learn')
    return 2
  }
  const tree=git(process.cwd(),['rev-parse','--show-toplevel']), {about,...known}=JSON.parse(readFileSync(DATA,'utf8'))
  if (opt.learn) {
    const {checkReports:prefix}=JSON.parse(readFileSync(join(tree,'.planning','acp-limits.json'),'utf8'))
    const next=learn({tree,reports:checkReports(tree,0,prefix),known})
    writeFileSync(DATA,JSON.stringify({about,...next},null,1)+'\n')
    console.log('stored-copies.json: '+Object.keys(next.slow).length+' slow files, '+next.failed.length+' that failed before')
    return 0
  }
  if (opt.files) {
    const s=namedFiles({tree,files:readFileSync(opt.files,'utf8').split(/\s+/).filter(Boolean)}), label=(opt.label ?? 'files').replace(/[^\w-]/g,'-')
    for (const f of s.unplaced) console.log('in no config: '+f)
    const no=wideRefusal({files:s.files,limit:planLimit(tree),round:opt.round})
    if (no) { console.error(no); return 3 }
    const code=await runCopies({tree,label,selection:s,waitUntil:opt.waitUntil,out:'.deploy-temp/named-files/'+label,kind:'files'})
    return s.unplaced.length ? 1 : code
  }
  const s=storedCopies({tree,base:opt.base,head:opt.head,known,slow:opt.slow})
  const label=(opt.label ?? (git(tree,['branch','--show-current']) || 'detached')).replace(/[^\w-]/g,'-')
  const list=(what,files)=>{ if (files.length) console.log(what+':\n'+files.map(f=>'  '+f).join('\n')) }
  console.log('stored copies the change reaches ('+s.changed.length+' changed files since '+s.from.slice(0,10)+'): '+s.files+' files in '+s.groups.length+
    ' configs, about '+s.seconds+' s of tests'+(s.seconds>240 ? ' (a wide change: over the usual two minutes)' : ''))
  list('slow, left to the merge check, about '+s.slowSeconds+' s (--slow runs them too)',s.slow)
  list('in no config this command can read, run them by hand',s.unplaced)
  for (const u of s.unread) console.log('config not read: '+u)
  if (s.unjudged.length) console.log(s.unjudged.length+' more read files nobody can name and nothing ties them to the change: the merge check runs them')
  if (s.uncommitted.some(f=>/\.[cm]?[jt]sx?$/.test(f))) console.log('not committed yet, imports are read from the last commit: '+s.uncommitted.filter(f=>/\.[cm]?[jt]sx?$/.test(f)).join(', '))
  if (!opt.head) list('an old value that the change renewed in another file still stands here, renew it',leftBehind({cwd:tree,base:s.from}))
  if (opt.run) {
    const no=wideRefusal({files:s.files,limit:planLimit(tree),round:opt.round})
    if (no) { console.error(no); return 3 }
    return runCopies({tree,label,selection:s,waitUntil:opt.waitUntil})
  }
  for (const c of commandsOf({label,groups:s.groups})) console.log(c.command.map(a=>/\s/.test(a) ? '"'+a+'"' : a).join(' '))
  return 0
}
if (process.argv[1] && slash(process.argv[1]).toLowerCase().endsWith('/stored-copies.mjs')) process.exitCode=await cli(process.argv.slice(2))
