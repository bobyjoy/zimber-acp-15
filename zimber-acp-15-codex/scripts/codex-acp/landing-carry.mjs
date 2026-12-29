// landing-carry.mjs: a landing runs only the test files whose inputs changed since each file last passed in the
// landing tree, plus every file that cannot be judged; a package beside the app runs only when something it reads changed.
//   --dry TIP --part sweep|beside [--full]   what would run, per group; nothing is written
//   --run TIP --part sweep|beside [--full]   runs it through the heavy gate; exit 0 all green, 1 a red, 2 stopped, incomplete or refused
//   ... --lines=N                            with --run: N groups at once (3; 1 = one after the other), the longest first, the whole Scenarios group alone
//   ... --back                               a second --run beside a first one that is in its portions: it starts at the last one (measured: nine
//                                            portions one after the other were three hours); what passed meanwhile is left out
//   --tree=DIR --lane=NAME                   the landing tree and the lane its gate labels begin with; without them the lane card whose track is "landing"
// --dry and --run start from the main checkout. sweep holds the configs with an npm script of their own (test:NAME), beside all the rest; the two parts
// may run side by side.
// Settings: landingCarry in .planning/acp-limits.json (nothing set: only the vitest configs, no packages):
//   sweep      names of configs without a script of their own that belong to the sweep part all the same
//   always     node test files that run at every landing
//   packages   [{dir, files, folders, text, atOnce, each}]: a folder with its own package.json and test/*.test.mjs. files and folders are what its tests
//              read outside dir (files with all they import, text: files read as plain text only); declare them by hand, a read that is not declared is carried wrongly until the weekly full round. atOnce: N files at once
//              through the small line; each: N files a portion, each portion proves its files. Without the two its own "npm test" runs in the queue.
//   portions   names of configs that run in portions beside "scenarios", the slowest suite
// After a repair that changed only test files, a file that cannot be judged runs again only when it can come to a test file (testReaders).
// A run also records what each test file really opened (landing-reads.mjs); while none of that has changed, the green goes on, whatever its
// text could reach. LANDING_READS=off: neither recorded nor asked.
// State: TREE/.deploy-temp/landing-green-PART.json, the commit at which each file, whole config (*) or package last passed.
// Everything runs again after 7 days, with --full, after a changed Node or lock file, and with no earlier record.
// What the carry does not see: a read hidden inside an installed package (TOOL names the known ones). The weekly full round does.
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename,dirname,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {changedSince,gateCommand,gateDeadline,gateExec,quietGit,releaseMemory,uncertainFs} from './carry-select.mjs'
import {dropReads,keepReads,readReads,readerEnv,readsFile,readsJudge,readsOn,treeNames} from './landing-reads.mjs'
import {frameworkFile} from './layout.mjs'
import {listedFolders} from './listed-folders.mjs'
import {leftBehind} from './repin-join.mjs'
import {besideExec} from './run-beside.mjs'
import {fileReaches,reachContext,reachIndex,reachMeets,readAt} from './sweep-readers.mjs'
import ts from 'typescript'
import {testEnv} from './sweep-run.mjs'
import {survey} from './sweep-survey.mjs'

const require=createRequire(import.meta.url)
const {trackCards,treeOf}=require(frameworkFile('heavy-priority.cjs'))
const {WAIT_UNTIL_MAX_MS}=require(frameworkFile('heavy-memory.cjs'))
const FILE=fileURLToPath(import.meta.url), ROOT=resolve(FILE,'../../..')
const BASH=process.env.ACP_BASH || (process.platform==='win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash'), VITEST='node_modules/vitest/vitest.mjs'
const VERSION=1, WEEK=7*24*3600000, MINUTE=60000
// CreateProcess takes 32767 characters; the vitest run starts as node, never through cmd.exe and its 8191.
export const LIST_CAP=30000
const FLAGS={sweep:['--no-cache','--allowOnly=false','--maxWorkers=1','--testTimeout=240000'],beside:[]}
// ACP_LANDING_CARRY (the settings as JSON) is for tests and for a one-time run.
const SET=(()=>{
  if (process.env.ACP_LANDING_CARRY) return JSON.parse(process.env.ACP_LANDING_CARRY)
  let text
  try { text=readFileSync(join(ROOT,'.planning/acp-limits.json'),'utf8') } catch { return {} } // no settings: the vitest configs only
  return JSON.parse(text).landingCarry ?? {}
})()
const NO_SCRIPT=new Set(SET.sweep), ALWAYS=SET.always ?? [], PACKAGES=new Map((SET.packages ?? []).map(p=>[p.dir,p]))
const ENV_FILES=['.env','.env.local','.env.test','.env.test.local']
// Rule c: tools that read project files themselves, so the reach sees none of those reads.
const TOOL=/^(?:esbuild|vite|vite-node|vitest\/node|tsx|ts-node|jiti|rollup|webpack|tailwindcss|@tailwindcss\/[\w-]+|playwright|@playwright\/test)(?:\/|$)/
const COMPILER=/\b(?:createProgram|createCompilerHost)\b|\bts\s*\.\s*sys\b/
const SCRIPT=/\.[cm]?[jt]sx?$/i

const slash=p=>String(p).replaceAll('\\','/')
const git=(cwd,...args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',windowsHide:true,
  maxBuffer:256*1024*1024,stdio:['ignore','pipe','pipe']}).trim()
const tryGit=(cwd,...args)=>quietGit(()=>git(cwd,...args))
const json=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
const samePath=(a,b)=>slash(resolve(a)).toLowerCase()===slash(resolve(b)).toLowerCase()
const isLanding=card=>String(card.track).trim().toLowerCase()==='landing'

// ---- the groups ----
// sweep: every config with its own test:NAME script (sweep-run localGroups) and those the settings name. beside: the rest.
export function groupsOf(rows,scripts={}) {
  const groups=rows.map(row=>{
    const type='test:'+row.name.replace(/^scenarios-/,'scenarios:')
    const own=scripts[type]==='vitest run --config '+row.config && !scripts['pre'+type] && !scripts['post'+type]
    return {...row,kind:'vitest',part:own || NO_SCRIPT.has(row.name) ? 'sweep' : 'beside',...(own ? {script:type} : {})}
  })
  // The whole Scenarios group last: it needs the PC alone.
  return groups.sort((a,b)=>(a.name==='scenarios')-(b.name==='scenarios') || (a.name<b.name ? -1 : 1))
}
const testsOf=(ctx,dir)=>[...ctx.blob.keys()].filter(f=>f.startsWith(dir+'/test/') && /^[^/]+\.test\.mjs$/.test(f.slice(dir.length+6))).sort()
const besideJobs=ctx=>[
  ...ALWAYS.filter(file=>ctx.blob.has(file)).map(file=>[file,file.split('/').at(-1).replace(/\.test\.[cm]?js$/,'')])
    .map(([file,stem])=>({kind:'always',name:'node-'+stem,config:'node:'+stem,tests:[file]})),
  ...[...PACKAGES.values()].filter(p=>ctx.blob.has(p.dir+'/package.json')).map(({dir,atOnce,each})=>({kind:'package',name:'pkg-'+dir.split('/').at(-1),dir,
    ...(each ? {split:testsOf(ctx,dir),each} : atOnce && {files:testsOf(ctx,dir),atOnce})})),
]

// ---- a repair that changed only test files (acp.51) ----
// Measured: a repair of nine test files asked for 1398 of 2323 files again (about 90 minutes), nearly all because a child process or a
// path known only at run time sits somewhere under them. To read another test file a program needs its path, and a path comes from an import or
// a path the reach reads, from a literal that holds the mark of test files, from a listed folder, from another program, or from a data file that names
// the test file. The files with none of these keep their green. Any changed file of another kind (a fixture, a snapshot, product code): the rule above.
export const TEST_FILE=/(?:(?:^|\/)__tests__\/(?:.*\/)?[^/]+|\.(?:test|spec))\.[cm]?[jt]sx?$/
// The scripts of the test walks count with them (acp.55): no vitest file runs them but by a path of the same kinds.
export const WALK_FILE=/^scripts\/e2e-autotest\//
const MARK=/__tests__|\.(?:test|spec)(?:$|\.)|e2e-autotest/i
// A child process is harmless only as a media tool; anything else (git, node, a shell, a name from a variable) can read the tree.
const PROGRAM=/^(?:git|node|tsx|npx|npm|bash|sh|cmd|powershell|pwsh|vitest)(?:\.exe|\.cmd)?(?:\s|$)/, MEDIA=/\bff(?:mpeg|probe)/i
const TITLE=/^(?:describe|it|test|vi)$/
function literals(file,text) {
  const out=[]
  const visit=node=>{
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) return
    // A specifier is an edge of the reach, a title is no path: skip the first literal of import(), require(), vi.mock(), describe(), it.each()().
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      let callee=node.expression
      while (ts.isCallExpression(callee) || ts.isPropertyAccessExpression(callee)) callee=callee.expression
      if (callee.kind===ts.SyntaxKind.ImportKeyword || ts.isIdentifier(callee) && (callee.text==='require' || TITLE.test(callee.text))) {
        node.arguments.slice(1).forEach(visit)
        return
      }
    }
    // A pattern (/x/) makes no path: it picks one out of a list, a program's answer or a data file, and each of those is judged for itself.
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(slash(node.text))
    ts.forEachChild(node,visit)
  }
  visit(ts.createSourceFile(file,text,ts.ScriptTarget.Latest,false))
  return out
}
// import(`${origin}/vision/bundle.mjs`): a program from outside the tree when no tracked file ends so (a page that a browser opens).
function importsOutside(file,text,tracked) {
  let ok=true
  ;(function visit(node) {
    const to=ts.isCallExpression(node) && node.expression.kind===ts.SyntaxKind.ImportKeyword && node.arguments[0]
    if (to && !ts.isStringLiteralLike(to)) {
      const end=ts.isTemplateExpression(to) ? to.templateSpans.at(-1).literal.text.toLowerCase() : ''
      if (!/^\/.+\.[cm]?js$/.test(end) || tracked.some(f=>('/'+f.toLowerCase()).endsWith(end))) ok=false
    }
    ts.forEachChild(node,visit)
  })(ts.createSourceFile(file,text,ts.ScriptTarget.Latest,false))
  return ok
}
// What one file can do to come to the path of a changed file: {way} when it runs a program or reads what nobody can say, {folders} it lists,
// {marks} the literals that name test files or the walk folder.
export function pathSigns(file,text,facts,tracked=[]) {
  if (!SCRIPT.test(file)) return {}
  if (text===undefined) return {way:'unreadable'}
  let words
  const said=pattern=>(words ??= literals(file,text)).filter(w=>pattern.test(w)), out={}
  if (MARK.test(text) || /\.(?:test|spec)\b(?!\s*\()/.test(text)) out.marks=said(MARK)
  // A browser opens only the page or file it is given.
  const tool=facts.imports.find(m=>TOOL.test(m) && !/playwright/.test(m)), hidden=facts.always.find(r=>/^(?:computed|unparsable|not tracked|import\.meta|reads the tree root|worker_threads)/.test(r) &&
    !(r==='computed import' && importsOutside(file,text,tracked)))
  const loose=uncertainFs(file,text,facts), unseen=facts.always.length || loose
  if (hidden) out.way=hidden
  else if (tool || COMPILER.test(text)) out.way='reads project files through '+(tool ?? 'the compiler')
  else if (!(out.folders=listedFolders(file,text))) out.way='lists a folder nobody can name'
  else if (facts.always.some(r=>/^(?:child_process|execa|cross-spawn)/.test(r)) && (!MEDIA.test(text) || /process\.execPath/.test(text) || said(PROGRAM).length)) out.way='runs a program'
  if (unseen) out.unseen=true
  return out
}
// Can a path made with this literal be a changed one? What a path is joined from stands in it (acp.55: 'src/x/__tests__/fixtures/deck.json' made 60 files run
// again after a change of other tests). A literal that holds the name of a changed file (a list in one text) counts too.
const leadsTo=(word,changed)=>{
  const w=word.toLowerCase().replace(/^(?:\.{1,2}\/)+/,'')
  return /\/\.{1,2}\//.test(w) || changed.some(c=>c.includes(w) || w.includes(c.slice(c.lastIndexOf('/')+1)))
}
// test -> why it runs again after CHANGED (test files and walk files only), or ''.
export function testReaders(root,tip,ctx,reach,changed) {
  const signs=new Map(), sources=[...new Set([...reach.tests.values()].flatMap(r=>r.files))]
  for (let i=0;i<sources.length;i+=256) for (const [file,text] of readAt(ctx,sources.slice(i,i+256))) signs.set(file,pathSigns(file,text,ctx.facts.get(file),ctx.files))
  const small=changed.map(f=>f.toLowerCase()), leads=new Map(), leading=f=>{
    if (!leads.has(f)) leads.set(f,(signs.get(f).marks ?? []).some(w=>leadsTo(w,small)))
    return leads.get(f)
  }
  // The words go in by stdin: thousands of data files say "route", and as arguments they were too long for Windows (acp.55). Exit 1 is no match.
  const naming=words=>{
    if (!words.length) return []
    const r=spawnSync('git',['--no-optional-locks','grep','-lIF','-f','-',tip,'--'],{cwd:root,input:words.join('\n')+'\n',encoding:'utf8',windowsHide:true,maxBuffer:256*1024*1024})
    if (r.error || r.status>1) throw r.error ?? Error('git grep: '+r.stderr)
    return r.stdout.split('\n').filter(Boolean).map(f=>f.slice(tip.length+1))
  }
  const stem=file=>file.split('/').at(-1).replace(/(?:\.(?:test|spec))?\.[cm]?[jt]sx?$/,'')
  const named=naming([...new Set(changed.map(stem))]), scripts=new Set(named.filter(f=>SCRIPT.test(f)))
  const data=new Set(named.filter(f=>!SCRIPT.test(f))), lists=[...new Set([...data].map(f=>f.split('/').at(-1)))], near=naming(lists).filter(f=>signs.get(f)?.unseen || TEST_FILE.test(f))
  const dataNames=new Set([...readAt(ctx,near)].filter(([file,text])=>literals(file,text).some(w=>lists.some(name=>w.includes(name)))).map(([file])=>file))
  // A helper without the mark in its name can be read from its own folder by a bare name.
  const rooms=[...new Set(changed.filter(f=>!/\.(?:test|spec)\./.test(f)).map(f=>WALK_FILE.test(f) ? 'scripts/e2e-autotest/' : f.slice(0,f.indexOf('__tests__/')+10)))]
  return test=>{
    const files=reach.tests.get(test).files, side=files.filter(f=>f===test || TEST_FILE.test(f)), at=f=>f===test ? '' : ' in '+f
    const names=side.find(f=>scripts.has(f))
    if (names) return 'names a changed test'+at(names)
    const way=files.find(f=>signs.get(f).way)
    if (way) return signs.get(way).way+at(way)
    const folders=files.flatMap(f=>(signs.get(f).folders ?? []).map(dir=>({f,dir,under:/^\.?$/.test(dir) ? '' : dir.toLowerCase()+'/'})))
    const holds=folders.find(l=>small.some(c=>c.startsWith(l.under)))
    if (holds) return 'lists '+(holds.dir || 'the tree')+', which holds a changed file'+at(holds.f)
    if (!files.some(f=>signs.get(f).unseen)) return ''
    const mark=files.find(leading)
    if (mark) return 'a path at run time and a name of test files'+at(mark)
    const under=[...reach.tests.get(test).paths.filter(p=>p.endsWith('/') && !p.endsWith('/__snapshots__/')).map(p=>p.toLowerCase()),...folders.map(l=>l.under)]
    const list=reach.tests.get(test).paths.find(p=>data.has(p)) ?? files.find(f=>dataNames.has(f)) ?? [...data].find(d=>under.some(u=>d.toLowerCase().startsWith(u)))
    if (list) return 'a data file that names a changed test: '+list
    const room=rooms.find(r=>files.some(f=>f.startsWith(r)))
    return room ? 'a path at run time beside the changed helper in '+room : ''
  }
}

// ---- the judgement ----
// Everything that is the same for every group: the strict survey at TIP, and what changed since an older pass.
export function facts(root,tip,ctx=reachContext(root,{rev:tip})) {
  const {rows,reach}=survey(root,ctx,{strict:true})
  const diffs=new Map(), blind=new Map(), packages=new Map()
  const own={root,tip,ctx,rows,reach}
  // The files changed between an older pass and the tip (the net diff of the two trees: a dropped track's sha is no ancestor),
  // or null when git no longer has that commit.
  own.since=sha=>{
    if (!diffs.has(sha)) {
      const there=/^[0-9a-f]{40}$/.test(sha) && tryGit(root,'cat-file','-e',sha+'^{commit}')!==null
      const changed=there ? git(root,'diff','--name-only','--no-renames','-z',sha,tip).split('\0').filter(Boolean) : null
      diffs.set(sha,changed && {from:sha,changed,index:reachIndex(changed),testsOnly:changed.length>0 && changed.every(file=>TEST_FILE.test(file) || WALK_FILE.test(file)),
        configs:changedSince({rows,reach},changed)})
    }
    return diffs.get(sha)
  }
  // Rule c: the files whose reads the reach cannot see.
  const seeAll=()=>{
    const sources=[...new Set([...reach.tests.values()].flatMap(r=>r.files))].filter(f=>SCRIPT.test(f))
    for (let i=0;i<sources.length;i+=256) for (const [file,text] of readAt(ctx,sources.slice(i,i+256))) {
      const f=ctx.facts.get(file), tool=f.imports.find(m=>TOOL.test(m))
      if (text===undefined) blind.set(file,'unreadable')
      else if (tool) blind.set(file,'reads project files through '+tool)
      else if (COMPILER.test(text)) blind.set(file,'reads project files through the compiler')
      else if (uncertainFs(file,text,f)) blind.set(file,'uncertain fs use')
    }
    blind.done=true
  }
  own.blindIn=test=>{
    if (!blind.done) seeAll()
    const file=reach.tests.get(test).files.find(f=>blind.has(f))
    return file ? blind.get(file)+(file===test ? '' : ' in '+file) : ''
  }
  // '' when nothing the test file opened at its last pass has changed, else what has, or undefined when no record can say (then its text decides).
  // The files its imports reach today stay in force beside the record, and vite alone knows what an import.meta.glob listed.
  const globs=new Map()
  own.opened=(config,test,sha,since)=>{
    if (!own.reads) return undefined
    const files=reach.tests.get(test).files
    if (!globs.has(test)) globs.set(test,files.some(f=>ctx.facts.get(f).always.includes('import.meta.glob')))
    if (globs.get(test)) return undefined
    const told=own.reads(config,test,sha,since), hit=told==='' && files.find(f=>since.index.exact.has(f.toLowerCase()))
    return hit ? 'reaches '+hit : told
  }
  own.testReader=(test,since)=>(since.reader ??= testReaders(root,tip,ctx,reach,since.changed))(test)
  own.packageInputs=dir=>{
    if (!packages.has(dir)) packages.set(dir,packageInputs(root,ctx,dir))
    return packages.get(dir)
  }
  return own
}

// Everything a package's own suite reads: its folder whole, the root manifests, its declared outside files and what they reach.
export function packageInputs(root,ctx,dir) {
  const {files=[],folders=[],text=[]}=PACKAGES.get(dir) ?? {}
  const reach=files.length ? fileReaches(root,files,ctx,{strict:true}) : new Map()
  return {paths:[dir+'/','package.json','package-lock.json',...folders,...text,...new Set([...reach.values()].flatMap(r=>r.paths))],
    blind:[...reach.values()].find(r=>r.always)?.why ?? ''}
}

const listable=(group,run)=>(PORTIONED.has(group.name) || run.join(' ').length<LIST_CAP) && run.every(test=>/^[\w./@+-]+$/.test(test))
// One group against the shas its files last passed at: {run, why (file -> reason), carried, done, blind, whole}, byReads: those of carried whose record of
// opened files says so.
// A key whose sha is the tip passed here already and never runs twice at one tip (rule a).
export function judge(f,group,known={}) {
  if (group.kind==='package') {
    const sha=known[group.dir], out={run:[],why:{},carried:[],done:[],blind:[],whole:true}
    const say=reason=>{ out.run.push(group.dir); out.why[group.dir]=reason; return out }
    if (sha===f.tip) { out.done.push(group.dir); return out }
    const since=sha && f.since(sha)
    if (!since) return say('no earlier pass')
    if (!PACKAGES.has(group.dir)) return say('not a carried package')
    const inputs=f.packageInputs(group.dir), hit=reachMeets(inputs.paths,since.index)
    if (hit) return say('changed input '+hit)
    if (inputs.blind) { out.blind.push(group.dir); return say('cannot judge: '+inputs.blind) }
    out.carried.push(group.dir)
    return out
  }
  // No include grammar: one key for the config, and it runs whole at every new tip.
  if (group.error) return known['*']===f.tip ? {run:[],why:{},carried:[],done:['*'],blind:[],whole:true} :
    {run:['*'],why:{'*':'outside the include grammar: '+group.error},carried:[],done:[],blind:['*'],whole:true}
  const why={}, blind=[], rest=[], done=[], byReads=[]
  for (const test of group.tests) {
    const sha=known[test]
    if (sha===f.tip) { done.push(test); continue }
    if (group.kind==='always') { why[test]='always runs'; continue }
    const since=sha && f.since(sha)
    if (!since) { why[test]='no earlier pass'; continue }
    const picked=since.configs.get(group.config)
    // Only this file: since ITS last pass nobody can say what the change reaches. (Measured: one file that had not run for two days made 65 others run again that had passed that hour.)
    if (!picked || picked.mode==='whole') { why[test]=picked?.why ?? 'not judged'; continue }
    const because=picked.because?.[test]
    const told=because==='changed test' ? undefined : f.opened?.(group.config,test,sha,since)
    if (told!==undefined) {
      if (told) why[test]=told
      else { rest.push(test); byReads.push(test) }
      continue
    }
    if (since.testsOnly && (!because || because.startsWith('always: '))) {
      const how=f.testReader(test,since)
      if (how) { why[test]='always: '+how; blind.push(test) }
      else rest.push(test)
      continue
    }
    if (because) {
      why[test]=because
      if (because.startsWith('always: ')) blind.push(test)
      continue
    }
    const unseen=f.blindIn(test)
    if (unseen) { why[test]='always: '+unseen; blind.push(test) }
    else rest.push(test)
  }
  const run=group.tests.filter(test=>test in why), carried=rest
  // Vitest takes the list on its command line: over the cap, or a name the gate's shell would read as a pattern, the group runs whole.
  // A group that starts in parts (PORTIONED) never has its whole list on one line (measured: 398 files again, half an hour of slow ones just passed).
  if (run.length && !listable(group,run) && run.length<group.tests.length) {
    for (const test of [...carried,...done]) why[test]='the file list does not fit a command line'
    return {run:[...group.tests],why,carried:[],done:[],blind,whole:true,byReads:[]}
  }
  return {run,why,carried,done,blind,whole:run.length===group.tests.length,byReads}
}

// ---- the state ----
export function envKey(tree,part) {
  const locks=['',...[...PACKAGES.keys()].map(dir=>dir+'/')].map(dir=>{
    try { return createHash('sha256').update(readFileSync(join(tree,dir,'node_modules/.package-lock.json'))).digest('hex') } catch { return null }
  })
  return createHash('sha256').update(JSON.stringify([process.version,process.platform,process.arch,FLAGS[part],
    part==='sweep' ? testEnv({}) : {},locks])).digest('hex')
}
export const stateFile=(tree,part)=>join(tree,'.deploy-temp','landing-green-'+part+'.json')
export function readState(file) {
  try {
    const s=json(file)
    return s && typeof s==='object' && s.files && s.packages ? s : null
  } catch { return null }
}
export function writeState(file,state) {
  const temp=file+'.'+process.pid+'.tmp'
  writeFileSync(temp,JSON.stringify(state))
  renameSync(temp,file)
}
// Rule a: the state to judge by, and why it starts anew ('' when it goes on). times (measured milliseconds) prove nothing and stay.
export function stateFor(state,{env,tip,full=false,now=Date.now()}) {
  const age=now-Date.parse(state?.fullAt)
  const why=!state ? 'no earlier record' : state.version!==VERSION || state.env!==env ? 'Node, a lock file or a test flag changed' :
    !(age>=0 && age<=WEEK) ? 'the last full round is over 7 days old' : full && state.fullTip!==tip ? '--full' : ''
  return why ? {why,state:{version:VERSION,env,fullAt:new Date(now).toISOString(),fullTip:tip,files:{},packages:{},times:state?.times ?? {}}} :
    {why,state}
}
const knownOf=(state,group)=>group.kind==='package' ? state.packages : state.files[group.config] ?? {}

// ---- one job ----
// The slowest suite is the one group that never fitted: 336 files in one run booked 7.2 GB beside a reserve of 4, on a PC that had 8 to 9 free all night.
// The same files in portions, one after the other through the small line, need about 2 GB each. A portion that did not start keeps the others' passes.
// Another group fits, but in one run of 25 to 50 minutes the memory guard stopped it twice in that night and every pass was lost. A file that is
// known to take over 3 minutes runs alone and last, so a stop takes no other file with it.
export const PORTION=56, SLOW_FILE=3*60_000
const PORTIONED=new Set(['scenarios',...SET.portions ?? []])
// A package with "each" takes over 30 minutes in one run; a guard stop at minute 30 lost all of it. Its files go some at a time, one after the
// other as its own script runs them. A portion that passed at this tip is kept in state.parts; the package passes when every file has.
export function portions(group,verdict,times={},parts,tip) {
  if (group.split?.length && verdict.run.length) {
    const have=new Set(parts?.tip===tip ? parts.files : []), left=group.split.filter(f=>!have.has(f)), {split,each,...rest}=group
    return Array.from({length:Math.ceil(left.length/each)},(_,i)=>left.slice(i*each,(i+1)*each))
      .map((run,i)=>({group:{...rest,files:run,partOf:split},verdict:{...verdict,run,portion:true},name:group.name+'-p'+(i+1)}))
  }
  if (group.kind!=='vitest' || !PORTIONED.has(group.name) || group.error || verdict.run.length<=PORTION*1.5) return [{group,verdict,name:group.name}]
  const slow=verdict.run.filter(f=>times[f]>SLOW_FILE), quick=verdict.run.filter(f=>!slow.includes(f))
  const n=Math.ceil(quick.length/PORTION), size=Math.ceil(quick.length/n)
  return [...Array.from({length:n},(_,i)=>quick.slice(i*size,(i+1)*size)),...slow.map(f=>[f])]
    .map((run,i)=>({group,verdict:{...verdict,run,whole:false,portion:true},name:group.name+'-p'+(i+1)}))
}
export function commandOf({main,label,group,verdict,part,out}) {
  const gate=[BASH,slash(join(main,'scripts/framework/gate-slot.sh')),label]
  // One package's own script started a program for each of its 30 test files, about 11 at once: 14.2 GB, which that PC never had
  // free, so the queue could not start it and held the group behind it for 45 minutes. The same files two at a time go through the small line.
  const light=gb=>['node',slash(join(main,'scripts/codex-acp/light-run.mjs')),'--first','--need-gb='+gb,'--wait-min=180','--']
  if (group.files?.length) return [...light(4),'node','--test','--test-concurrency='+(group.partOf ? 1 : group.atOnce),...group.files]
  if (group.kind==='package') return [...gate,'npm.cmd','--prefix',group.dir,'test']
  if (group.kind==='always') return [...gate,'node','--test','--test-concurrency=1',...group.tests]
  const tail=[...FLAGS[part],'--reporter=default','--reporter=json','--outputFile.json='+out]
  if (verdict.whole && group.script) return [...gate,'npm.cmd','run',group.script,'--',...tail]
  return [...(verdict.portion ? light(3) : gate),'node',VITEST,'run','--config',group.config,...(verdict.whole ? [] : verdict.run),...tail]
}
// What a finished job proves: {passed, failed, times} by key, or {incomplete}. A pass is exit 0, a complete report, zero failed
// and every requested file in it. A red run with a complete report proves the files it shows as passed.
// The files of a part of a package that hold a red, from node's own test log (measured: one leg over its 25 s under load marked six files red, and
// their 47 minutes would have run again). null when one red names no file of the part: then the whole part stays red.
export function redNodeFiles(text,run,tree,fail) {
  const lines=text.split(/\r?\n/), tops=lines.flatMap((l,i)=>/^not ok \d+ /.test(l) ? [i] : [])
  const files=tops.map(i=>{
    const end=lines.findIndex((l,j)=>j>i && /^\S/.test(l)), at=lines.slice(i+1,end<0 ? undefined : end).find(l=>/^ {2}location: '/.test(l))
    const path=at && slash(at.slice(at.indexOf("'")+1,at.lastIndexOf("'")).replaceAll('\\\\','\\')).replace(/:\d+:\d+$/,'').toLowerCase()
    return path && run.find(k=>slash(join(tree,k)).toLowerCase()===path)
  })
  return fail>0 && tops.length>0 && files.every(Boolean) ? [...new Set(files)] : null
}
// The memory guard stopped it (125), or it gave way to a job of the queue (77): nothing is wrong with the group itself, so one more turn at the end of the list,
// when what stood beside it has ended (measured: two groups were left to the coordinator, twice in 20 minutes).
const GUARD=125, STOPPED_FROM_OUTSIDE=[GUARD,77]
// acp.64: the queue's "never started". Such a group runs once more at the end of the same list: by then what held it up has mostly ended
// (measured: two groups gave up behind a signed-in walk, and the list went on without them).
const NOT_STARTED=75
export function outcome({tree,group,verdict,code,report,log}) {
  if (code!==0 && code!==1) return {incomplete:'exit '+code}
  if (group.kind!=='vitest') {
    let text=''
    try { text=readFileSync(log,'utf8') } catch { /* judged below */ }
    const count=word=>{ const all=[...text.matchAll(new RegExp('^\\S+ '+word+' (\\d+)\\s*$','gm'))]; return all.length ? Number(all.at(-1)[1]) : null }
    const pass=count('pass'), fail=count('fail'), cancelled=count('cancelled')
    if (pass===null || fail===null) return {incomplete:'no test counts in the log'}
    if (code===0 && pass>0 && fail===0 && !cancelled) return {passed:verdict.run,failed:[],times:{}}
    const bad=code===1 && !cancelled && group.partOf ? redNodeFiles(text,verdict.run,tree,fail) : null
    if (bad) return {passed:verdict.run.filter(k=>!bad.includes(k)),failed:bad,shown:bad,times:{}}
    return code===1 ? {passed:[],failed:verdict.run,times:{}} : {incomplete:'exit 0 with '+pass+' passed, '+fail+' failed, '+cancelled+' cancelled'}
  }
  let r
  try { r=json(report) } catch { return {incomplete:'no complete report'} }
  if (!Array.isArray(r.testResults) || !Number.isInteger(r.numPassedTests) || !Number.isInteger(r.numFailedTests)) return {incomplete:'no complete report'}
  const at=new Map(r.testResults.map(t=>[slash(relative(tree,t.name)),t]))
  const good=t=>t.status==='passed' && !(t.assertionResults ?? []).some(a=>a.status==='failed')
  const wanted=verdict.run.filter(k=>k!=='*'), missing=wanted.filter(k=>!at.has(k))
  if (missing.length) return {incomplete:missing.length+' requested files are not in the report, first '+missing[0]}
  const times=Object.fromEntries([...at].map(([k,t])=>[k,Math.max(0,Math.round(t.endTime-t.startTime)) || 0]))
  const bad=[...at].filter(([,t])=>!good(t)).map(([k])=>k)
  if (code===0) return r.success!==true || r.numFailedTests || bad.length || !r.numPassedTests && group.error ?
    {incomplete:'exit 0 with a report that is not green'} : {passed:verdict.run,failed:[],times}
  // A red outside any file (an unhandled error): nobody can say which file it belongs to.
  if (!bad.length || group.error) return {passed:[],failed:verdict.run,shown:bad,times}
  return {passed:wanted.filter(k=>!bad.includes(k)),failed:bad,shown:bad,times}
}

// ---- several lines (acp.57) ----
// Measured: 1,463 files in a row, one group after the other, 90 minutes at 11 files a minute while 9 to 13 GB were free and no group waited for the queue.
export const LINES=3
// A file costs this much beside its recorded time (its start and its imports): 1.3 s, the middle of 60 groups.
const FILE_START=1300, UNKNOWN_PACKAGE=60*MINUTE
export function sizeOf({group,verdict},times={}) {
  if (group.kind==='package') return (times.packages?.[group.dir] ?? UNKNOWN_PACKAGE)*(group.partOf ? verdict.run.length/group.partOf.length : 1)
  const known=times[group.config] ?? {}, files=verdict.run.includes('*') ? Object.keys(known) : verdict.run
  return files.reduce((sum,k)=>sum+(known[k] ?? 0)+FILE_START,0)
}
// The whole Scenarios config, the one group the queue admits alone: nothing of ours runs beside it.
const isAlone=({group,verdict})=>group.name==='scenarios' && Boolean(group.script) && verdict.whole
// The two doors: one line holds everything up until its command has ended, as before; several start their commands beside each other (run-beside.mjs).
// Both give a gate command its --wait-until, which gateExec adds itself.
const manyLines=pool=>({start:(command,options)=>pool.start(gateCommand(command),options),wait:active=>pool.wait(active)})
const oneLine=exec=>({start:(command,options)=>{ const ran=exec(command,options); return {result:()=>ran} },wait:([first])=>first})

// ---- the summary lines ----
function mostFrequent(reasons) {
  const n=new Map()
  for (const r of reasons) { const key=r.replace(/^always: /,'').split('; ')[0].replace(/ in \S+$/,''); n.set(key,(n.get(key) ?? 0)+1) }
  return [...n].sort((a,b)=>b[1]-a[1])[0]?.[0] ?? ''
}
const savedMs=(state,group,verdict)=>{
  const times=state.times?.[group.kind==='package' ? 'packages' : group.config] ?? {}
  return verdict.carried.reduce((sum,k)=>sum+(times[k] ?? 0),0)
}
function line(group,verdict) {
  const why=verdict.blind.length ? ' ('+mostFrequent(verdict.blind.map(k=>verdict.why[k]))+')' : ''
  return group.name+': run '+verdict.run.length+(verdict.run.length && verdict.whole ? ' (whole)' : '')+', carried '+verdict.carried.length+
    (verdict.byReads?.length ? ' (by what they opened '+verdict.byReads.length+')' : '')+
    ', cannot-judge '+verdict.blind.length+why+(verdict.done.length ? ', passed here already '+verdict.done.length : '')+
    (group.kind==='package' && verdict.run.length ? ': '+verdict.why[group.dir] : '')
}

// ---- --dry and --run ----
// A test may write a script into the tree and remove it again (two tests plant a scripts/tmp-*.mjs for a second or
// two). Beside other groups such a file is seen now and then, so an untracked script alone is looked at again, and it is a stranger only when the same file
// is there at LOOKS looks more, about a minute. Everything else stops at once.
const LOOKS=30, aMoment=()=>{ Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2000) }
function treeProblem(tree,tip,{looks=0,pause=aMoment}={}) {
  for (let seen=new Map();;pause()) {
    if (tryGit(tree,'rev-parse','HEAD')!==tip) return 'HEAD of '+tree+' is not '+tip
    if (git(tree,'status','--porcelain','--untracked-files=no')) return 'a tracked file is dirty in '+tree
    const scripts=git(tree,'ls-files','--others','--exclude-standard','-z').split('\0').filter(f=>SCRIPT.test(f) && f!=='next-env.d.ts')
    const stays=scripts.find(f=>(seen.get(f) ?? 0)>=looks)
    if (stays) return 'an untracked script file in '+tree+': '+stays
    const env=ENV_FILES.find(name=>existsSync(join(tree,name)))
    if (env) return tree+' holds '+env+' (use a test checkout without app credentials)'
    if (!scripts.length) return ''
    seen=new Map(scripts.map(f=>[f,(seen.get(f) ?? 0)+1]))
  }
}
export function landingCarry({main,tree,lane,tip,part,mode='dry',full=false,file,back=false,only,lines=1,exec=gateExec,pool,now=()=>Date.now(),env=process.env,
  pause,waitUntil:listUntil,print=console.log}) {
  const refuse=reason=>{ print('refused: '+reason); return {code:2,refused:reason} }
  if (!/^[0-9a-f]{40}$/.test(tip)) return refuse('expected the full 40-character tip')
  if (!FLAGS[part]) return refuse('expected --part sweep or --part beside')
  const treeNow=()=>treeProblem(tree,tip,{looks:mode==='run' ? LOOKS : 0,pause}), problem=treeNow()
  if (problem) return refuse(problem)
  // The sweep's environment refuses unsafe overrides, as sweep-run does.
  let runEnv
  try { runEnv=part==='sweep' ? testEnv(env) : env } catch (e) { return refuse(e.message) }
  // acp.64: each gate command keeps its own --wait-until (45 minutes). Behind a job nothing runs beside, the gate lets that time start again, to
  // the end of the whole list: --wait-until, or 12 hours, the longest the gate takes.
  try { if (listUntil) gateDeadline(listUntil) } catch (e) { return refuse(e.message) }
  runEnv={...runEnv,ACP_GATE_LIST_UNTIL:listUntil ?? new Date(Date.now()+WAIT_UNTIL_MAX_MS).toISOString()}
  file ??= stateFile(tree,part)
  const key=envKey(tree,part), begin=stateFor(readState(file),{env:key,tip,full,now:now()})
  let state=begin.state
  const f=facts(tree,tip), reading=readsOn(env), readsAt=join(dirname(file),basename(readsFile(tree,part)))
  if (reading) f.reads=readsJudge({tree,tip,ctx:f.ctx,record:readReads(readsAt)})
  const scripts=JSON.parse(readAt(f.ctx,['package.json']).get('package.json') ?? '{}').scripts
  const groups=[...groupsOf(f.rows,scripts).filter(g=>g.part===part && (g.error || g.tests.length)),...(part==='beside' ? besideJobs(f.ctx) : [])]
    .filter(g=>!only || only.includes(g.name))
  // Two commands with different --only groups may run side by side: each writes its passes into the record it reads again. No name may be a typo.
  const lost=(only ?? []).filter(name=>!groups.some(g=>g.name===name))
  if (lost.length) return refuse('no group of --part '+part+' is called '+lost.join(', '))
  print(part+' at '+tip.slice(0,10)+': '+(begin.why ? 'everything runs, '+begin.why : 'last full round '+state.fullAt+' at '+String(state.fullTip).slice(0,10)))
  const plan=groups.map(group=>({group,verdict:judge(f,group,knownOf(state,group))}))
  for (const {group,verdict} of plan) print(line(group,verdict))
  const sum=pick=>plan.reduce((n,p)=>n+pick(p),0), files=p=>p.group.kind==='package' ? 0 : 1
  const total='total: run '+sum(p=>files(p)*p.verdict.run.length)+' files, carried '+sum(p=>files(p)*p.verdict.carried.length)+' files, about '+
    Math.round(sum(p=>savedMs(state,p.group,p.verdict))/MINUTE)+' minutes saved'+
    (part==='beside' ? '; packages run '+sum(p=>(1-files(p))*p.verdict.run.length)+', carried '+sum(p=>(1-files(p))*p.verdict.carried.length) : '')
  print(total)
  // Seconds now instead of a red an hour into the run.
  const home=tryGit(main,'rev-parse','HEAD')
  try { for (const l of leftBehind({cwd:tree,base:home && tryGit(tree,'merge-base',home,tip) || state.fullTip})) print(l+' (an old value: renew it, or its test is red later in this run)') }
  catch { print('old copies of renewed values: not looked, git gave no answer') } // a look, never a reason to stop
  if (mode!=='run') return {code:0,plan,total}
  mkdirSync(join(tree,'.deploy-temp'),{recursive:true})
  const dir='.deploy-temp/'+lane+'-land-'+tip.slice(0,10)+'-'+part+'-'+now().toString(36)
  mkdirSync(join(tree,dir),{recursive:true})
  if (begin.why) writeState(file,state)
  // The file on disk is the record: read it again before each change, so nothing a second run wrote is lost.
  const onDisk=()=>{
    const disk=readState(file)
    return disk && disk.version===state.version && disk.env===state.env && disk.fullAt===state.fullAt ? disk : state
  }
  const change=edit=>{
    state=onDisk()
    edit(state)
    writeState(file,state)
  }
  releaseMemory()
  let red=false, stopped=false, halt=''
  const jobs=plan.filter(p=>p.verdict.run.length).flatMap(p=>portions(p.group,p.verdict,state.times?.[p.group.config],state.parts?.[p.group.dir],tip)), results=[]
  if (lines>1) {
    const size=new Map(jobs.map(j=>[j,sizeOf(j,state.times)]))
    jobs.sort((a,b)=>isAlone(a)-isAlone(b) || size.get(b)-size.get(a))
    print(lines+' lines, the '+(back ? 'short' : 'long')+'est group first')
  }
  if (back) jobs.reverse()
  // What another command has passed at this tip since the plan was made is not run again.
  const leftOf=job=>{
    const {group,verdict}=job, s=onDisk(), known=knownOf(s,group), part=group.partOf && s.parts?.[group.dir]
    const run=verdict.run.filter(k=>group.partOf ? part?.tip!==tip || !part.files.includes(k) : known[k]!==tip)
    if (run.length===verdict.run.length || run.length && group.kind==='vitest' && !listable(group,run)) return job
    return {...job,group:group.partOf ? {...group,files:run} : group,verdict:{...verdict,run,...(group.kind==='vitest' && {whole:false})}}
  }
  const start=job=>{
    const {group,verdict,name,again}=job, log=join(tree,dir,name+(again ? '-2' : '')+'.log'), started=now()
    // The whole Scenarios config in the shared sweep's exact form: only that one the queue admits alone with a 2 GiB reserve (soloCapacity in
    // heavy-run.cjs, for the lanes of ACP_SOLO_LANES). Under a label of its own it asked for 11.3 GB and waited beside 9 free.
    const alone=isAlone(job) && tip.slice(0,10)+'-'+started.toString(36)
    const out=(alone ? '.deploy-temp/'+lane+'-batch-'+alone : dir)+'/'+name+'.json'
    if (alone) mkdirSync(join(tree,dirname(out)),{recursive:true})
    const label=alone ? lane+'-scenarios-'+alone : lane+'-land-'+tip.slice(0,10)+'-'+name+(again ? '-2' : '')
    const reads=reading && group.kind==='vitest' && !group.error && log.replace(/\.log$/,'-reads')
    if (reads) mkdirSync(reads,{recursive:true})
    return {job,log,out,started,reads,run:door.start(commandOf({main,label,group,verdict,part,out}),{cwd:tree,log,env:reads ? readerEnv(runEnv,{dir:reads,tree}) : runEnv})}
  }
  let names
  const end=({job,log,out,started,reads,run})=>{
    const {group,verdict,name,again}=job, ran=run.result()
    // A changed tree makes every job void that ran during it, also one that ends when the change is gone again.
    halt ||= treeNow()
    if (halt) { print('stopped, '+name+' proves nothing: '+halt); stopped=true; dropReads(reads); return }
    const got=ran.error ? {incomplete:ran.error.message} : outcome({tree,group,verdict,code:ran.status,report:join(tree,out),log})
    results.push({name,code:ran.status,...got})
    if (got.incomplete) {
      dropReads(reads)
      const later=!again && (STOPPED_FROM_OUTSIDE.includes(ran.status) || ran.status===NOT_STARTED)
      print('INCOMPLETE '+name+': '+got.incomplete+' ('+slash(log)+')'+(later ? '; it runs once more at the end of the list' : ''))
      if (later) jobs.push({group,verdict,name,again:true}); else stopped=true
      if (ran.status===GUARD && lines>1) print('the memory guard stopped '+name+': '+--lines+(lines>1 ? ' lines' : ' line')+' from now on')
      return
    }
    change(s=>{
      if (group.partOf) {
        const old=s.parts?.[group.dir], p=old?.tip===tip ? old : {tip,files:[],ms:0}
        p.files=[...new Set([...p.files,...got.passed])]; p.ms+=now()-started
        s.parts={...s.parts,[group.dir]:p}
        const all=group.partOf.every(f=>p.files.includes(f))
        if (all) { s.packages[group.dir]=tip; ((s.times ??= {}).packages ??= {})[group.dir]=p.ms } else delete s.packages[group.dir]
        return
      }
      const known=group.kind==='package' ? s.packages : s.files[group.config] ??= {}
      for (const k of got.passed) known[k]=tip
      for (const k of got.failed) delete known[k]
      if (group.kind==='vitest' && group.tests) for (const k of Object.keys(known)) if (!group.tests.includes(k)) delete known[k]
      s.times ??= {}
      const times=s.times[group.kind==='package' ? 'packages' : group.config] ??= {}
      Object.assign(times,group.kind==='package' ? {[group.dir]:now()-started} : got.times)
    })
    if (reads) try {
      keepReads({tree,file:readsAt,dir:reads,config:group.config,passed:got.passed,sha:tip,names:names ??= treeNames(f.ctx),keep:(config,test,sha)=>state.files[config]?.[test]===sha})
    } catch (e) { print('what '+name+' opened is not kept: '+e.message) } // its files are judged by their text next time
    if (got.failed.length) red=true
    print((got.failed.length ? 'RED ' : 'green ')+name+': '+got.passed.length+' passed'+
      (got.failed.length ? ', red: '+(got.shown?.length ? got.shown : got.failed).join(', ') : '')+' ('+slash(log)+')')
  }
  const door=lines>1 ? manyLines(pool ?? besideExec({env:runEnv})) : oneLine(exec), active=[]
  while (active.length || jobs.length && !halt) {
    const at=halt || active.length>=lines || active.some(a=>isAlone(a.job)) ? -1 : jobs.findIndex(j=>!active.length || !isAlone(j))
    if (at<0) {
      const run=door.wait(active.map(a=>a.run))
      end(active.splice(active.findIndex(a=>a.run===run),1)[0])
      continue
    }
    const job=leftOf(jobs.splice(at,1)[0])
    if (!job.verdict.run.length) { print('passed '+job.name+': in the run beside this one'); continue }
    halt=treeNow()
    if (halt) { print('stopped: '+halt); stopped=true; continue }
    active.push(start(job))
  }
  const code=stopped ? 2 : red ? 1 : 0
  print((code===0 ? 'all green' : code===1 ? 'red' : 'stopped or incomplete: run the same command again to go on')+'; '+total)
  return {code,plan,total,results,state}
}

// ---- the command line ----
// The main checkout of the repository that holds this file: the first worktree git lists.
const mainOf=cwd=>slash(git(cwd,'worktree','list','--porcelain').split(/\r?\n/).find(l=>l.startsWith('worktree ')).slice(9))
export function main(argv,print=console.log) {
  const usage='Expected --dry|--run <full tip SHA> --part sweep|beside [--full] [--only GROUP,GROUP] [--back] [--lines=N] [--wait-until=ISO] [--tree=DIR] [--lane=NAME]'
  const [mode,...rest]=argv, words=[], opts={}
  for (let i=0;i<rest.length;i++) {
    if (rest[i]==='--full') opts.full=true
    else if (rest[i]==='--back') opts.back=true
    else if (/^--lines=[1-9]$/.test(rest[i])) opts.lines=Number(rest[i].slice(8))
    else if (/^--(?:tree|lane)=./.test(rest[i])) opts[rest[i].slice(2,6)]=rest[i].slice(7)
    else if (rest[i].startsWith('--wait-until=')) opts.until=rest[i].slice(13)
    else if (['--part','--only'].includes(rest[i])) {
      if (rest[i+1]===undefined) throw Error(usage)
      ;(opts[rest[i].slice(2)] ??= []).push(rest[++i])
    } else if (rest[i].startsWith('--')) throw Error(usage)
    else words.push(rest[i])
  }
  if (!['--dry','--run'].includes(mode) || words.length!==1 || opts.part?.length!==1 || (opts.lines || opts.until) && mode!=='--run') throw Error(usage)
  const main=mainOf(ROOT)
  if (!samePath(main,ROOT)) throw Error('Run it from the main checkout '+main)
  const card=!opts.tree && trackCards(main).find(isLanding), tree=opts.tree ? resolve(opts.tree) : card && treeOf(card,main)
  if (!tree || !existsSync(tree)) throw Error(opts.tree ? 'No folder '+tree : 'No lane card whose track is "landing" with a tree: name the landing tree with --tree=DIR')
  return landingCarry({main,tree,lane:opts.lane ?? String(card?.lane ?? 'landing'),tip:words[0],part:opts.part[0],mode:mode.slice(2),full:opts.full,back:opts.back,lines:opts.lines ?? LINES,only:opts.only?.flatMap(o=>o.split(',')),waitUntil:opts.until,print}).code
}
if (process.argv[1] && samePath(process.argv[1],FILE)) {
  try { process.exitCode=main(process.argv.slice(2)) }
  catch (error) { console.error(error.message); process.exitCode=2 }
}
