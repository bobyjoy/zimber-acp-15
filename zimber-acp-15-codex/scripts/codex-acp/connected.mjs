#!/usr/bin/env node
// connected.mjs (acp.71): "built, not connected". From the program's entry points it follows the imports, name by name, and prints every
// source file and every exported name a change adds that no entry point reaches. Such a plan is never "done": nobody can use it yet.
//
//   node scripts/codex-acp/connected.mjs --base=REF [--sha=REF] [--plan=ID] [--json] [--record]
//
// Exit 0 connected, 3 built, not connected, 2 no answer. Settings: .planning/acp-limits.json, "connected" { entries, sources, tests }
// (globs; entries: what the framework, the server or a schedule starts by itself). No setting: the check is off and says so.
// The plan's own words are the one exception: `connected_by: ID[, ID]` in its PLAN.md head names the later plan that connects it. The
// named plan must have a PLAN.md of its own and no SUMMARY.md yet; the state is then "built, connected by ID". Work without a PLAN.md says it in
// its lane card: "connectedBy": "LANE", a card that exists.
// --record keeps the answer in the main checkout (.deploy-temp/connected/ID.json). Run it with --record at every join: the plan tracker then
// shows the state until the main line reaches the files.
// It reads text, it runs nothing. What it cannot see: a call behind a constant that is off, an optional argument no caller passes.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import ts from 'typescript'
import {frameworkUrl} from './layout.mjs'
import {importTargets,reachContext,readAt} from './sweep-readers.mjs'

const {globToRegExp}=await import(frameworkUrl('check-sizes.mjs'))
const VERSION=2
const CODE=/(?<!\.d)\.[cm]?[jt]sx?$/i
const ALL='*'

/** One source text -> its top-level names, what each uses, what runs on load, its imports and exports. */
export function moduleFacts(file,text) {
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)
  const bare=()=>Object.create(null)
  const decls=bare(), side=new Set(), imports=bare(), exports=bare(), stars=[], loads=new Set()
  const names=n=>ts.isIdentifier(n) ? [n.text] : n.elements.flatMap(e=>e.name ? names(e.name) : [])
  const has=(node,kind)=>(ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).some(m=>m.kind===kind)
  const spec=node=>node && ts.isStringLiteralLike(node) ? node.text : undefined
  // The names a run-time import takes: const {a}=await import(x), (await import(x)).a, import(x).then(m=>m.a) or .then(({a})=>...); else all.
  function taken(call) {
    const outer=n=>{ while (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent)) n=n.parent; return n }
    const of=name=>name && ts.isObjectBindingPattern(name) && name.elements.every(e=>!e.dotDotDotToken) ? name.elements.map(e=>(e.propertyName ?? e.name).text) : undefined
    const members=(name,body)=>{
      const out=[]; let whole=false
      const visit=n=>{
        if (ts.isIdentifier(n) && n.text===name && !(n.parent.name===n && !ts.isShorthandPropertyAssignment(n.parent))) {
          if (ts.isPropertyAccessExpression(n.parent) && n.parent.expression===n) out.push(n.parent.name.text); else whole=true
        }
        ts.forEachChild(n,visit)
      }
      visit(body)
      return whole ? undefined : out
    }
    const at=outer(call), p=at.parent
    let found
    if (ts.isPropertyAccessExpression(p) && p.name.text==='then' && ts.isCallExpression(p.parent) && p.parent.expression===p) {
      const fn=p.parent.arguments[0], arg=fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) ? fn.parameters[0]?.name : undefined
      if (arg) found=ts.isIdentifier(arg) ? members(arg.text,fn.body) : of(arg)
    } else if (at!==call && ts.isPropertyAccessExpression(p) && p.expression===at) found=[p.name.text]
    else if (at!==call && ts.isVariableDeclaration(p) && p.initializer===at) {
      let scope=p.parent.parent.parent
      found=ts.isIdentifier(p.name) ? scope && members(p.name.text,scope) : of(p.name)
    }
    return found ?? [ALL]
  }
  function uses(node,into) {
    if (!node) return into
    if (ts.isExpressionWithTypeArguments(node)) return uses(node.expression,into)
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return into
    if (ts.isIdentifier(node)) {
      const p=node.parent
      const label=p.name===node && !ts.isShorthandPropertyAssignment(p) || p.propertyName===node
      if (!label) into.add(node.text)
      return into
    }
    if (ts.isCallExpression(node)) {
      const callee=node.expression
      const path=callee.kind===ts.SyntaxKind.ImportKeyword || /^(?:require|require\.resolve)$/.test(callee.getText()) ? spec(node.arguments[0]) : undefined
      if (path) for (const name of taken(node)) into.add('import:'+name+':'+path)
    }
    // ns.name of a namespace import takes that one name.
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && imports[node.expression.text]?.name===ALL) {
      into.add('member:'+node.name.text+':'+node.expression.text); return into
    }
    // new URL('./worker.ts', import.meta.url): a file that starts by its path.
    if (ts.isNewExpression(node) && node.expression.getText()==='URL' && spec(node.arguments?.[0])?.startsWith('.')) into.add('import:*:'+spec(node.arguments[0]))
    ts.forEachChild(node,child=>{ uses(child,into) })
    return into
  }
  const add=(name,node,value=true)=>{
    const d=decls[name] ??= {uses:new Set(),value:false}
    d.value||=value
    if (value) uses(node,d.uses)
  }
  for (const s of tree.statements) {
    const out=has(s,ts.SyntaxKind.ExportKeyword), dflt=has(s,ts.SyntaxKind.DefaultKeyword)
    if (ts.isImportDeclaration(s)) {
      const from=spec(s.moduleSpecifier), clause=s.importClause
      if (!clause) { loads.add(from); continue }
      if (clause.isTypeOnly) continue
      const named=clause.namedBindings
      if (clause.name) imports[clause.name.text]={from,name:'default'}
      if (named && ts.isNamespaceImport(named)) imports[named.name.text]={from,name:ALL}
      else for (const e of named?.elements ?? []) if (!e.isTypeOnly) imports[e.name.text]={from,name:(e.propertyName ?? e.name).text}
      if (clause.name || !named || ts.isNamespaceImport(named) || named.elements.some(e=>!e.isTypeOnly)) loads.add(from)
    } else if (ts.isExportDeclaration(s)) {
      const from=spec(s.moduleSpecifier)
      if (s.isTypeOnly) continue
      if (from) loads.add(from)
      if (!s.exportClause) stars.push(from)
      else if (ts.isNamespaceExport(s.exportClause)) exports[s.exportClause.name.text]={from,name:ALL}
      else for (const e of s.exportClause.elements) if (!e.isTypeOnly)
        exports[e.name.text]=from ? {from,name:(e.propertyName ?? e.name).text} : {local:(e.propertyName ?? e.name).text}
    } else if (ts.isExportAssignment(s)) {
      add('default',s.expression); exports.default={local:'default'}
    } else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) add(s.name.text,s,false)
    else if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) {
      const name=s.name?.text ?? 'default'
      // An overload or a `declare` holds no code.
      add(name,s,!(ts.isFunctionDeclaration(s) && !s.body) && !has(s,ts.SyntaxKind.DeclareKeyword))
      if (out) exports[dflt ? 'default' : name]={local:name}
    } else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) for (const name of names(d.name)) {
      add(name,d)
      if (out) exports[name]={local:name}
    }
    else uses(s,side)
  }
  return {v:VERSION,decls:Object.fromEntries(Object.entries(decls).map(([n,d])=>[n,{value:d.value,uses:[...d.uses]}])),
    side:[...side],imports,exports,stars,loads:[...loads].filter(Boolean)}
}

// The facts of a text never change: one file in the main checkout serves every worktree and keeps what the last run used.
const key=(ctx,f)=>ctx.blob.get(f)+' '+createHash('sha1').update(f).digest('hex').slice(0,8)
const mainOf=tree=>dirname(git(tree,['rev-parse','--path-format=absolute','--git-common-dir']).trim())
const cacheOf=tree=>join(mainOf(tree),'.deploy-temp','connected-facts.json')
function openCache(tree) {
  try { const kept=JSON.parse(readFileSync(cacheOf(tree),'utf8')); if (kept.v===VERSION) return kept.facts } catch { /* the first run */ }
  return {}
}
function saveCache(tree,...all) {
  if (!all.some(ctx=>ctx.read)) return
  const facts={}
  for (const ctx of all) for (const [f,m] of ctx.modules ?? []) if (ctx.blob.has(f)) facts[key(ctx,f)]=m
  const file=cacheOf(tree), temp=file+'.'+process.pid
  try { mkdirSync(dirname(file),{recursive:true}); writeFileSync(temp,JSON.stringify({v:VERSION,facts})); renameSync(temp,file) } catch { /* only a cache */ }
}
function factsOf(ctx,files) {
  ctx.modules ??= new Map()
  const need=[]
  for (const f of files) {
    if (ctx.modules.has(f)) continue
    const kept=CODE.test(f) ? ctx.kept?.[key(ctx,f)] : moduleFacts('x.ts','')
    if (kept) ctx.modules.set(f,kept)
    else need.push(f)
  }
  if (!need.length) return
  ctx.read=true
  const texts=readAt(ctx,need)
  for (const f of need) ctx.modules.set(f,moduleFacts(f,texts.get(f) ?? ''))
}

/** Every top-level name the entry files reach: a Map path -> Set of names (a loaded file without a reached name keeps an empty set). */
export function reached(ctx,entries) {
  const live=new Map(), queue=[], target=(file,spec)=>importTargets(ctx,file,spec)
  const facts=f=>{ factsOf(ctx,[f]); return ctx.modules.get(f) }
  const load=f=>{
    if (live.has(f)) return
    live.set(f,new Set())
    const m=facts(f)
    // One git read for all files of this step.
    const next=m.loads.flatMap(s=>target(f,s))
    factsOf(ctx,next)
    next.forEach(load2)
    use(f,m.side)
  }
  const load2=f=>{ if (!live.has(f)) queue.push(()=>load(f)) }
  const mark=(f,name)=>{
    load(f)
    const names=live.get(f), d=facts(f).decls[name]
    if (!d || !Object.hasOwn(facts(f).decls,name) || names.has(name)) return
    names.add(name)
    use(f,d.uses)
  }
  const take=(f,name,seen=new Set())=>{
    if (seen.has(f+' '+name)) return
    seen.add(f+' '+name)
    load(f)
    const m=facts(f)
    if (name===ALL) {
      for (const n of Object.keys(m.exports)) take(f,n,seen)
      for (const s of m.stars) for (const t of target(f,s)) take(t,ALL,seen)
      return
    }
    const e=Object.hasOwn(m.exports,name) ? m.exports[name] : undefined
    if (e?.from) for (const t of target(f,e.from)) take(t,e.name,seen)
    else if (e) ref(f,e.local)
    else if (name!=='default') for (const s of m.stars) for (const t of target(f,s)) take(t,name,seen)
  }
  const ref=(f,name)=>{
    const m=facts(f)
    const at=/^(import|member):([^:]+):(.+)$/.exec(name)
    if (at) { for (const t of target(f,at[1]==='import' ? at[3] : m.imports[at[3]].from)) queue.push(()=>take(t,at[2])); return }
    if (Object.hasOwn(m.decls,name)) queue.push(()=>mark(f,name))
    else if (Object.hasOwn(m.imports,name)) { const i=m.imports[name]; for (const t of target(f,i.from)) queue.push(()=>take(t,i.name)) }
  }
  const use=(f,names)=>{ for (const n of names) ref(f,n) }
  factsOf(ctx,entries)
  for (const f of entries) queue.push(()=>{ load(f); take(f,ALL); for (const n of Object.keys(facts(f).decls)) mark(f,n) })
  while (queue.length) queue.pop()()
  return live
}

const git=(cwd,args)=>execFileSync('git',['--no-optional-locks',...args],{cwd,encoding:'utf8',maxBuffer:256*1024*1024,windowsHide:true,stdio:['ignore','pipe','pipe']})
export function settingsOf(tree) {
  try { return JSON.parse(readFileSync(join(tree,'.planning','acp-limits.json'),'utf8')).connected } catch { return undefined }
}
const some=(globs,f)=>(globs ?? []).some(g=>globToRegExp(g).test(f))

/** The answer for BASE..SHA: {off} or {state, files, names:[{file,names}], by, base, sha, plan}. */
export function connected({tree,base,sha='HEAD',plan,later=[],settings=settingsOf(tree)}) {
  if (!settings?.entries?.length) return {off:'no "connected" setting in .planning/acp-limits.json'}
  const from=git(tree,['merge-base',base,sha]).trim(), to=git(tree,['rev-parse',sha+'^{commit}']).trim()
  const rows=git(tree,['diff','--name-status','-M','-z',from,to]).split('\0')
  const changed=[]
  for (let i=0;i<rows.length-1;) {
    const kind=rows[i++][0], old=rows[i++], file=/[RC]/.test(kind) ? rows[i++] : old
    if (kind!=='D') changed.push({file,old:kind==='A' ? undefined : old})
  }
  const source=changed.filter(c=>CODE.test(c.file) && some(settings.sources ?? ['**'],c.file) && !some(settings.tests,c.file))
  const ctx=reachContext(tree,{rev:to})
  ctx.kept=openCache(tree)
  const answer={plan,base:from,sha:to,files:[],names:[]}
  if (source.length) {
    const live=reached(ctx,ctx.files.filter(f=>CODE.test(f) && some(settings.entries,f) && !some(settings.tests,f)))
    const before=Object.assign(reachContext(tree,{rev:from}),{kept:ctx.kept})
    factsOf(ctx,source.map(c=>c.file)); factsOf(before,source.filter(c=>c.old).map(c=>c.old))
    for (const {file,old} of source) {
      const m=ctx.modules.get(file), had=old ? before.modules.get(old).exports : {}
      const code=Object.values(m.decls).some(d=>d.value) || m.side.length>0 || Object.keys(m.exports).length>0 || m.stars.length>0
      if (!code) continue
      if (!old && !live.has(file)) { answer.files.push(file); continue }
      const dead=Object.entries(m.exports).filter(([n,e])=>!Object.hasOwn(had,n) && e.local && m.decls[e.local]?.value && !live.get(file)?.has(e.local) && !/test/i.test(n)).map(([n])=>n)
      if (!dead.length) continue
      if (!old && !live.get(file).size && !m.side.length) answer.files.push(file)
      else answer.names.push({file,names:dead})
    }
    saveCache(tree,ctx,before)
  }
  answer.by=[...new Set([...later,...named(tree,ctx,plan)])]
  answer.state=!answer.files.length && !answer.names.length ? 'connected' : answer.by.length ? 'built, connected by '+answer.by.join(', ') : 'built, not connected'
  return answer
}
/** The later plans the plan's own PLAN.md names (connected_by), each with a PLAN.md and no SUMMARY.md at that commit. */
function named(tree,ctx,plan) {
  if (!plan) return []
  const has=(id,end)=>ctx.files.find(f=>f.endsWith('/'+id+'-'+end+'.md'))
  const file=plan.split(/[,;\s]+/).map(id=>id && has(id,'PLAN')).find(Boolean)
  const line=file && /^---\n[^]*?^connected_by:[ \t]*\[?(.+?)\]?[ \t]*$[^]*?^---$/m.exec((readAt(ctx,[file]).get(file) ?? '').replace(/\r/g,''))?.[1]
  return (line ?? '').split(/[,\s]+/).map(v=>v.replace(/^["']|["']$/g,'')).filter(id=>id && id!==plan && has(id,'PLAN') && !has(id,'SUMMARY'))
}
export function linesFor(a,room=Infinity) {
  const lines=allLines(a)
  return lines.length<=room ? lines : [...lines.slice(0,room-1),'  and '+(lines.length-room+1)+' more']
}
function allLines(a) {
  if (a.off) return ['connected: not checked, '+a.off]
  if (a.state==='connected') return ['connected: every added source file and name is reached from an entry point']
  return [`${a.state.toUpperCase()}: ${a.files.length} added files and ${a.names.reduce((n,r)=>n+r.names.length,0)} added names no entry point reaches`+
    (a.by.length ? '' : '; the plan is not done: connect them, or name the later plan (connected_by: ID in its PLAN.md)'),
    ...a.files.map(f=>'  file '+f),...a.names.map(r=>'  name '+r.file+': '+r.names.join(', '))]
}

const folder=main=>join(main,'.deploy-temp','connected')
export function record(main,a) {
  if (a.off || !a.plan) return
  mkdirSync(folder(main),{recursive:true})
  const file=join(folder(main),(a.lane ?? a.plan).replace(/[^\w.-]+/g,'-')+'.json'), temp=file+'.'+process.pid
  writeFileSync(temp,JSON.stringify({...a,at:new Date().toISOString()},null,1)+'\n'); renameSync(temp,file)
}
/** For the register: the kept answers {lane, plan, state, open} whose files or names the main line still does not reach. */
export function openRecords(main,rev='HEAD') {
  if (!existsSync(folder(main))) return []
  const kept=readdirSync(folder(main)).filter(f=>f.endsWith('.json')).flatMap(f=>{
    try { return [JSON.parse(readFileSync(join(folder(main),f),'utf8'))] } catch { return [] }
  }).filter(a=>a.files?.length || a.names?.length)
  if (!kept.length) return []
  const settings=settingsOf(main)
  if (!settings?.entries?.length) return []
  const ctx=Object.assign(reachContext(main,{rev}),{kept:openCache(main)})
  const live=reached(ctx,ctx.files.filter(f=>CODE.test(f) && some(settings.entries,f) && !some(settings.tests,f)))
  const open=a=>a.files.filter(f=>!live.has(f) || !live.get(f).size && !ctx.modules.get(f).side.length).length+
    a.names.filter(r=>!ctx.blob.has(r.file) || r.names.some(n=>{ factsOf(ctx,[r.file]); return !live.get(r.file)?.has(ctx.modules.get(r.file).exports[n]?.local) })).length
  const states=kept.map(a=>({lane:a.lane,plan:a.plan,state:a.state,open:open(a)})).filter(r=>r.open)
  saveCache(main,ctx)
  return states
}

function cli(argv) {
  const opt=n=>argv.find(a=>a.startsWith('--'+n+'='))?.slice(n.length+3)
  if (!opt('base') || argv.some(a=>!/^--(?:base|sha|plan)=.+$|^--(?:json|record)$/.test(a)) || argv.includes('--record') && !opt('plan')) {
    console.error('Usage: connected.mjs --base=REF [--sha=REF] [--plan=ID] [--json] [--record]'); return 2
  }
  try {
    const tree=git(process.cwd(),['rev-parse','--show-toplevel']).trim()
    const a=connected({tree,base:opt('base'),sha:opt('sha'),plan:opt('plan')})
    if (argv.includes('--record')) record(mainOf(tree),a)
    console.log(argv.includes('--json') ? JSON.stringify(a,null,1) : linesFor(a).join('\n'))
    return a.off ? 2 : a.state==='built, not connected' ? 3 : 0
  } catch (e) { console.error('connected: no answer: '+String(e.stderr || e.message).trim().split('\n')[0]); return 2 }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=cli(process.argv.slice(2))
