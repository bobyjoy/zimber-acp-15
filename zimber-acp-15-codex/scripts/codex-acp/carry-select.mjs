// carry-select.mjs: what landing-carry.mjs asks about a change: which test files of a config it reaches, and what no import graph can see.
// Also its gate command: every one says how long it waits, and the caller gives its memory back before it waits.
import {createRequire} from 'node:module'
import {setFlagsFromString} from 'node:v8'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {frameworkFile} from './layout.mjs'
import {spawnLogged} from './run-beside.mjs'
import {readAt,reachIndex,reachMeets} from './sweep-readers.mjs'

const {waitUntil}=createRequire(import.meta.url)(frameworkFile('heavy-memory.cjs'))
// Broad: a change that may move resolution, discovery or the environment of every config.
export const PACKAGE_INPUT=/(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/i
const BROAD=/(?:^|\/)(?:tsconfig[^/]*|[^/]*\.config\.[^/]+|[^/]*\.d\.ts)$/i
// Every group has its own explicit --config. These root files have no other implicit Vitest consumers.
// Keep the default config, nested or unfamiliar names and deletions broad. All scoped paths still reach tests.
const SCOPED=/^(?:playwright|next|vitest\.[\w-]+(?:\.[\w-]+)*)\.config\.ts$/

// Git answers "no" with exit 1 or 128; a folder that is not there (ENOENT) is a no too.
// A git that never ran, crashed or lacked memory answered nothing: it is asked again, then the error goes up, so a busy PC is never read as "no".
export const gitNoAnswer=e=>e?.code!=='ENOENT' && (!Number.isInteger(e?.status) || e.status>128 || /out of memory|cannot allocate|mmap failed|unable to (fork|create thread)|resource temporarily/i.test(String(e.stderr ?? '')))
export function quietGit(run,tries=3) {
  for (let n=1;;n++) try { return run() } catch (e) { if (/empty argument/.test(String(e?.message)) || !gitNoAnswer(e)) return null; if (n>=tries) throw e }
}

// The ordinary reach recognises fs calls by name. A renamed reader or a wrapper can hide the call.
// Check the revision's source once on scoped changes only, including helpers in each test's closure.
// Keep explicit config strings and ambiguous readers even when the ordinary reach has no matching path.
const FS_SOURCE=/['"`](?:node:)?(?:fs(?:\/promises)?|fs-extra|graceful-fs)['"`]/
const FS_READ=/^(?:readFile|exists|open|l?stat|access|readdir|opendir|realpath|createReadStream|glob|watch|copyFile|cp)(?:Sync)?$/
export function uncertainFs(file,text,facts) {
  if (!FS_SOURCE.test(text)) return false
  if (!facts.reads.length && !facts.dirs.length) return true
  // One resolved read cannot vouch for other uses of fs. Accept only the direct calls tracked
  // by fileReaches. Passing a reader around, binding it or computing the member loses that proof.
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)
  const namespaces=new Set(), readers=new Set()
  for (const s of tree.statements) {
    if (!ts.isImportDeclaration(s) || !FS_SOURCE.test(s.moduleSpecifier.getText())) continue
    const clause=s.importClause, bindings=clause?.namedBindings
    if (clause?.name) namespaces.add(clause.name.text)
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text)
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) {
      if (item.propertyName || !FS_READ.test(item.name.text)) return true
      readers.add(item.name.text)
    }
  }
  const direct=node=>ts.isCallExpression(node.parent) && node.parent.expression===node && node.parent.arguments.length>0
  function uncertain(node) {
    if (ts.isImportDeclaration(node)) return
    if (ts.isStringLiteralLike(node) && FS_SOURCE.test(node.getText())) return true // require, dynamic import or re-export
    if (ts.isIdentifier(node)) {
      if (readers.has(node.text) && !direct(node)) return true
      if (namespaces.has(node.text)) {
        const member=node.parent
        if (!ts.isPropertyAccessExpression(member) || member.expression!==node ||
            !FS_READ.test(member.name.text) || !direct(member)) return true
      }
    }
    return ts.forEachChild(node,uncertain)
  }
  return ts.forEachChild(tree,uncertain)
}
function configReaders(reach,scoped) {
  if (!scoped.length) return null
  if (!reach.configReads) {
    const {ctx}=reach, uncertain=[], mentions=new Map()
    const sources=[...ctx.facts.keys()].filter(f=>/\.[cm]?[jt]sx?$/i.test(f))
    for (let i=0;i<sources.length;i+=256) for (const [file,text] of readAt(ctx,sources.slice(i,i+256))) {
      const facts=ctx.facts.get(file)
      if (text===undefined || facts.always.length || uncertainFs(file,text,facts)) {
        uncertain.push(file)
        continue
      }
      for (const m of text.matchAll(/\b((?:next|playwright|vitest\.[\w.-]+)\.config)(?:\.ts)?['"`]/gi)) {
        const path=m[1].toLowerCase()+'.ts'
        if (!mentions.has(path)) mentions.set(path,new Set())
        mentions.get(path).add(file)
      }
    }
    reach.configReads={uncertain,mentions}
  }
  const {uncertain,mentions}=reach.configReads
  const readers=new Set(uncertain)
  for (const file of scoped) for (const reader of mentions.get(file.toLowerCase()) ?? []) readers.add(reader)
  return reachIndex(readers)
}


// Since an earlier pass these paths changed: config -> {mode:'whole',why}, or {mode:'files',because: test file -> why}. A test file that is not in
// because reaches none of them. alwaysShare and a long command line do not matter here: the carry judges each file for itself.
export function changedSince({rows,reach},changed) {
  const broad=changed.filter(f=>PACKAGE_INPUT.test(f) || (BROAD.test(f) && !(SCOPED.test(f) && reach.ctx.blob.has(f))))
  const readers=broad.length ? null : configReaders(reach,changed.filter(f=>SCOPED.test(f))), index=reachIndex(changed)
  return new Map(rows.map(row=>{
    const whole=why=>[row.config,{mode:'whole',why}]
    if (broad.length) return whole('broad change: '+broad.slice(0,2).join(', ')+(broad.length>2 ? ' and '+(broad.length-2)+' more' : ''))
    if (index.exact.has(row.config.toLowerCase())) return whole('changed config: '+row.config)
    if (row.error) return whole('outside the include grammar: '+row.error)
    const because={}
    for (const file of row.tests) {
      const r=reach.tests.get(file), hit=reachMeets(r.paths,index), reader=!hit && !r.always && readers && reachMeets(r.paths,readers)
      if (index.exact.has(file.toLowerCase())) because[file]='changed test'
      else if (hit) because[file]='reaches '+hit
      else if (r.always) because[file]='always: '+r.why
      else if (reader) because[file]='possible config reader: '+reader
    }
    return [row.config,{mode:'files',because}]
  }))
}

// ---- the gate command ----
const WAIT_MS=45*60*1000
export function gateDeadline(ceiling,now=Date.now()) {
  const until=ceiling===undefined ? Infinity : waitUntil(ceiling,now)
  return new Date(Math.min(now+WAIT_MS,until)).toISOString()
}

// Keep the gate option outside the label and the measured test command.
export function gateCommand(command,ceiling,now=Date.now()) {
  if (!/(?:^|[\\/])gate-slot\.sh$/.test(command[1])) return command
  const flag='--wait-until=', prior=command[2]?.startsWith(flag)
  let until=gateDeadline(ceiling,now)
  if (prior) {
    const existing=gateDeadline(command[2].slice(flag.length),now)
    if (existing<until) until=existing
  }
  return [...command.slice(0,2),flag+until,...command.slice(prior ? 3 : 2)]
}

// A --run waits for each row in one synchronous line, so its event loop never idles and V8 never shrinks its heap: the garbage of the import graph
// and of each report stayed committed through every wait (up to 1 GB, which the queue then lacked). A full collection before the wait returns it. The
// collector comes from a new context created while --expose-gc is on, then the flag goes off again; a failure only skips the collection.
let collect
export function releaseMemory() {
  try {
    if (!collect) {
      setFlagsFromString('--expose-gc')
      try { collect=runInNewContext('gc') } finally { setFlagsFromString('--no-expose-gc') }
    }
    collect({type:'major',execution:'sync',flavor:'last-resort'})
  } catch { /* an optimisation: never fail a run over it */ }
}
// The default exec: bash runs the main checkout's gate, output to the log file. A .cmd goes through cmd.exe (run-beside.mjs).
export function gateExec(command,{cwd,log,waitUntil,env=process.env}) {
  return spawnLogged(gateCommand(command,waitUntil),{cwd,log,env})
}
