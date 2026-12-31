// A deliberately small proof language. A reader we cannot resolve is a reason
// to run the whole group. Never load a lane's config or execute its sources.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join as nativeJoin,posix as path} from 'node:path'
import {createRequire} from 'node:module'

// The proof parses sources with the typescript package (a dev dependency in the source project). Package-only: when it
// is missing the module still loads and every proof fails closed, so the whole group runs.
let ts=null
try {ts=createRequire(import.meta.url)('typescript')} catch {/* no proof without typescript */}

// The allowed roots, the '@' and 'server-only' aliases and the config shape below are the source project's (a Next.js
// app tested with Vitest). Adjust them to your project.


// Framework prose under .claude/ is text a test can only read by a literal
// path. Its settings, hooks and any other file there stay broad.
const safe=file=>!file.split('/').some(s=>/^\.\.?$|[. ]$/.test(s))
const prose=file=>/^\.claude\/(?:[\w./ -]+\.(?:md|txt)|get-shit-done\/VERSION)$/.test(file) && safe(file)
// The Claude and Codex exchange folders hold packets and landing-check records:
// text there is read only by a literal path. Any other file there stays broad.
const exchange=file=>/^(?:Claude|Codex) (?:in|out)\/[\w./ -]+\.(?:md|txt|json)$/.test(file) && safe(file)
// AGENTS.md is rules text a test reads only by a literal path, like the packets. The
// gate's .sh and .ps1 scripts run from the main checkout, never inside a test group: a test depends
// on one only by a literal read or by starting a child process, which the reader proof never bounds.
const rules=file=>file==='AGENTS.md'
const runner=file=>/^scripts\/framework\/[\w./ -]+\.(?:sh|ps1)$/.test(file) && safe(file)

export function broadInput(file) {
  // service-a and service-b scripts and data are read by app tests only through imports or fs reads, which the reach code tracks, so they are bounded like src; their package, config and env files stay broad below.
  // Config, dependency, tooling at root, and unfamiliar paths may change
  // resolution, discovery or the environment before a test is loaded.
  return !(/^(?:src|test|scripts|knowledge|docs|\.planning|service-a|service-b)\/[\w./ -]+\.(?:[cm]?[jt]sx?|json|md|txt)$/.test(file) ||
      prose(file) || exchange(file) || rules(file) || runner(file)) ||
    /(?:^|\/)(?:package(?:-lock)?\.json|[jt]sconfig[^/]*\.json|[^/]*\.config\.[^/]+|\.env[^/]*|[^/]*\.d\.ts)$/i.test(file)
}

function parse(file,text) {
  if (!ts) throw Error('install the typescript package to bound readers')
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true)
  if (tree.parseDiagnostics.length || tree.referencedFiles.length ||
      /@vitest-|@jest-environment|@vite-ignore|@jsxImportSource/.test(text))
    throw Error('unsupported syntax or directive in '+file)
  return tree
}

function properties(node,allowed,short=[]) {
  if (!node || !ts.isObjectLiteralExpression(node)) throw Error('nonliteral config')
  const result=Object.create(null)
  for (const p of node.properties) {
    // A shorthand (env,) only where the caller names it: the reach grammar's env constant.
    if (ts.isShorthandPropertyAssignment(p) && short.includes(p.name.text) && !p.objectAssignmentInitializer && !(p.name.text in result)) {
      result[p.name.text]=p.name
      continue
    }
    if (!ts.isPropertyAssignment(p) || !allowed.includes(p.name.text) || p.name.text in result)
      throw Error('unknown config option')
    result[p.name.text]=p.initializer
  }
  return result
}

// The extra shapes only the landing reads (wide): the config held in a const and extended by
// config.test!.include!.push lines before or after export default config (acp.61: the export hands over the
// const's own object, so a later push reaches vitest too), and env constants filled by vite's loadEnv.
// Each is matched whole; any other statement still refuses the config.
const envRead=/^process\.env\.[A-Z_][A-Z0-9_]*===$/
function envCondition(node,flags) {
  if (ts.isIdentifier(node)) return flags.has(node.text)
  if (!ts.isBinaryExpression(node)) return false
  if (node.operatorToken.kind===ts.SyntaxKind.BarBarToken)
    return envCondition(node.left,flags) && envCondition(node.right,flags)
  return envRead.test(node.left.getText()+node.operatorToken.getText()) && ts.isStringLiteral(node.right)
}
function wideShape(statements,last,late) {
  // After the export only pushes: an import, a const (an export above its const is an error at run time) or a second export there refuses.
  if (late.some(node=>!ts.isExpressionStatement(node))) throw Error('dynamic config')
  const flags=new Set(), envs=new Set(), imports=[], pushed=[]
  let call=last.expression, name=null
  for (const node of [...statements,...late]) {
    if (ts.isImportDeclaration(node) && !name && !flags.size && !envs.size) { imports.push(node); continue }
    if (ts.isVariableStatement(node) && !name && !node.modifiers && node.declarationList.flags&ts.NodeFlags.Const &&
        node.declarationList.declarations.length===1) {
      const {name:id,type,initializer:value}=node.declarationList.declarations[0]
      if (ts.isIdentifier(id) && !type && value && !flags.has(id.text) && !envs.has(id.text)) {
        if (ts.isCallExpression(value) && value.expression.getText()==='defineConfig') { name=id.text; call=value; continue }
        if (ts.isConditionalExpression(value) && envCondition(value.condition,flags) &&
            value.whenTrue.getText()==="loadEnv('development', __dirname, '')" && value.whenFalse.getText()==='{}') {
          envs.add(id.text); continue
        }
        if (envCondition(value,flags)) { flags.add(id.text); continue }
      }
    }
    if (name && ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
        node.expression.expression.getText()===name+'.test!.include!.push' && node.expression.arguments.length) {
      pushed.push(...node.expression.arguments); continue
    }
    throw Error('dynamic config')
  }
  if (name && (!ts.isIdentifier(call=last.expression) || call.text!==name)) throw Error('dynamic config')
  if (name) call=statements.find(n=>ts.isVariableStatement(n) && n.declarationList.declarations[0].name.text===name)
    .declarationList.declarations[0].initializer
  return {call,imports,pushed,envs}
}

function selection(config,text,wide=false) {
  const statements=[...parse(config,text).statements],at=wide ? statements.findIndex(ts.isExportAssignment) : statements.length-1
  const late=statements.splice(at+1),last=statements.pop()
  if (at<0 || !last || !ts.isExportAssignment(last)) throw Error('dynamic config')
  const shape=wide ? wideShape(statements,last,late) : {call:last.expression,imports:statements,pushed:[],envs:new Set()}
  if (!ts.isCallExpression(shape.call) || shape.call.expression.getText()!=='defineConfig' || shape.call.arguments.length!==1)
    throw Error('dynamic config')
  const imports=shape.imports.map(node=>{
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) throw Error('config imports')
    return node.importClause?.getText().replace(/\s/g,'')+' '+node.moduleSpecifier.text
  })
  if (!imports.includes('{defineConfig} vitest/config') ||
      imports.some(s=>!['{defineConfig} vitest/config','path node:path',...(wide ? ['{loadEnv} vite'] : [])].includes(s)))
    throw Error('config imports')
  const {test,resolve}=properties(shape.call.arguments[0],['test','resolve'])
  const {environment,include,testTimeout,fileParallelism,pool,execArgv,exclude,env,hookTimeout,globals}=properties(test,
    ['environment','include','testTimeout','fileParallelism','pool','execArgv',...(wide ? ['exclude','env','hookTimeout','globals'] : [])],wide ? ['env'] : [])
  if (env && !(ts.isIdentifier(env) && shape.envs.has(env.text)) || hookTimeout && !ts.isNumericLiteral(hookTimeout) ||
      exclude && !ts.isArrayLiteralExpression(exclude) || globals && globals.kind!==ts.SyntaxKind.TrueKeyword ||
      !environment || !ts.isStringLiteral(environment) || environment.text!=='node' ||
      testTimeout && !ts.isNumericLiteral(testTimeout) ||
      pool && (!ts.isStringLiteral(pool) || pool.text!=='forks') ||
      fileParallelism && !['true','false'].includes(fileParallelism.getText()) ||
      // A heap size changes no selection; any other worker argument stays unknown.
      execArgv && (!ts.isArrayLiteralExpression(execArgv) || execArgv.elements.some(e=>!ts.isStringLiteral(e) || !/^--max-old-space-size=\d+$/.test(e.text))) ||
      !include || !ts.isArrayLiteralExpression(include) || !include.elements.length)
    throw Error('unknown config values')
  const aliases=new Map()
  if (resolve) {
    if (!imports.includes('path node:path')) throw Error('missing path import')
    const {alias}=properties(resolve,['alias'])
    for (const [name,value] of Object.entries(properties(alias,['@','server-only']))) {
      const target=name==='@'?'src':'test/stubs/server-only.ts'
      if (!ts.isCallExpression(value) || value.expression.getText()!=='path.resolve' ||
          value.arguments.length!==2 || value.arguments[0].getText()!=='__dirname' ||
          !ts.isStringLiteral(value.arguments[1]) || value.arguments[1].text!==target)
        throw Error('unknown alias')
      aliases.set(name,target)
    }
  }
  const glob=(e,flags)=>{
    if (!ts.isStringLiteral(e) || !/^[\w./*-]+$/.test(e.text) || e.text.includes('..') ||
        e.text.startsWith('/') || e.text.includes('//') || e.text.includes('***'))
      throw Error('unknown selection')
    // Restrict the grammar to simple path segments. Precompile once for large
    // trees, where reparsing each glob for every tracked path is expensive.
    const pattern=e.text.split('/').map((part,i,all)=>{
      if (part==='**' && i<all.length-1) return '(?:[^/]+/)*'
      if (part.includes('**')) throw Error('unknown glob')
      return part.replaceAll('.','\\.').replaceAll('*','[^/]*')+(i===all.length-1?'':'/')
    }).join('')
    return new RegExp('^'+pattern+'$',flags)
  }
  const globs=[...include.elements,...shape.pushed].map(e=>glob(e,'i'))
  if (!exclude) return {globs,aliases,envs:shape.envs}
  // Case-sensitive: an exclude that matches too little only runs a file more.
  const out=exclude.elements.map(e=>ts.isStringLiteral(e) && e.text==='**/node_modules/**' ? /(?:^|\/)node_modules\// : glob(e,''))
  return {globs:globs.map(g=>({test:file=>g.test(file) && !out.some(x=>x.test(file))})),aliases,envs:shape.envs}
}
// The include grammar alone, for tools that map a set to its test files.
export const includeGlobs=(config,text)=>selection(config,text).globs
// The wider grammar of the landing's lenient reach. The old evidence carry (inspectReaders) keeps the narrow one.
export const reachGlobs=(config,text)=>selection(config,text,true).globs
// The same for the landing's carry (acp.61), which takes only the file list from here: whether a green goes on is judged by what the file opened or
// can reach, never by this grammar. Not a config with an environment of its own (evals): no record says under which one a file last passed.
export function carryGlobs(config,text) {
  const {globs,envs}=selection(config,text,true)
  if (envs.size) throw Error('an environment from outside the config')
  return globs
}

// Limit external imports to modules whose tested surface has no project-file
// discovery. Unknown packages, subprocesses, globbing and indirect fs calls run.
const allowed=new Set(['zod','node:assert','node:assert/strict','node:path',
  'node:path/posix','node:util','node:buffer','node:url','node:crypto'])
const blocked=new Set(['eval','Function','global','globalThis','window','process','__dirname','__filename',
  'require','module','fetch','Worker','WebAssembly','vi','toMatchSnapshot','toMatchFileSnapshot',
  'toMatchInlineSnapshot','constructor','Reflect'])
function scan(file,text,dependency,observe) {
  const tree=parse(file,text),readers=new Set()
  for (const node of tree.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue
    const spec=node.moduleSpecifier
    if (!spec) continue
    if (!ts.isStringLiteral(spec)) throw Error('computed module')
    if (spec.text==='vitest') {
      const bindings=node.importClause?.namedBindings
      if (node.importClause?.name || !bindings || !ts.isNamedImports(bindings) ||
          bindings.elements.some(item=>!['describe','it','test','expect','assert','beforeEach','afterEach',
            'beforeAll','afterAll','suite'].includes((item.propertyName??item.name).text)))
        throw Error('unbounded Vitest reader in '+file)
      continue
    }
    if (!['fs','node:fs'].includes(spec.text)) {
      dependency(spec.text)
      continue
    }
    const bindings=node.importClause?.namedBindings
    if (node.importClause?.name || !bindings || !ts.isNamedImports(bindings))
      throw Error('unbounded filesystem reader in '+file)
    for (const item of bindings.elements) {
      if (item.propertyName || !['readFileSync','existsSync'].includes(item.name.text))
        throw Error('unbounded filesystem reader in '+file)
      readers.add(item.name.text)
    }
  }
  function visit(node) {
    if (ts.isMetaProperty(node) || ts.isImportEqualsDeclaration(node) ||
        ts.isIdentifier(node) && blocked.has(node.text)) throw Error('unbounded reader in '+file)
    if (ts.isIdentifier(node) && readers.has(node.text) && !ts.isImportSpecifier(node.parent)) {
      const call=node.parent
      if (!ts.isCallExpression(call) || call.expression!==node || !call.arguments.length ||
          !ts.isStringLiteral(call.arguments[0])) throw Error('indirect text reader in '+file)
      const name=call.arguments[0].text
      if (broadInput(name) || path.normalize(name)!==name ||
          name.split('/').some(s=>/[. ]$/.test(s) || /^(?:node_modules|\.git|\.deploy-temp|\.next)$/i.test(s)))
        throw Error('unbounded text path in '+file)
      observe(name)
    }
    if (ts.isCallExpression(node) && node.expression.kind===ts.SyntaxKind.ImportKeyword) {
      const spec=node.arguments[0]
      if (!spec || !ts.isStringLiteral(spec)) throw Error('dynamic import in '+file)
      dependency(spec.text)
    }
    ts.forEachChild(node,visit)
  }
  visit(tree)
}

export function inspectReaders({config,files,tracked,changed,conflicts=[],read}) {
  const lower=changed.map(p=>p.toLowerCase()), inputs=new Set(), visited=new Set()
  const nearby=conflicts.map(p=>path.dirname(p).replace(/\/__tests__$/,'').toLowerCase()+'/')
  function guard(name) {
    const key=name.toLowerCase()
    if (lower.some(p=>p===key || p.startsWith(key+'/') || key.startsWith(p+'/')) ||
        nearby.some(prefix=>key.startsWith(prefix))) throw Error('changed input or conflict near '+name)
  }
  function observe(name) {guard(name);inputs.add(name)}
  // Gitignored text under .claude (worktrees, skills) never shows in a diff, so a
  // literal reader of it could never select its group: only tracked prose bounds.
  // An exchange packet not yet committed is the same: only a tracked packet bounds.
  function reader(file) {
    return name=>{
      if (name.toLowerCase().startsWith('.claude/') && !tracked.has(name))
        throw Error('untracked framework text read in '+file)
      if (/^(?:claude|codex) (?:in|out)\//.test(name.toLowerCase()) && !tracked.has(name))
        throw Error('untracked exchange text read in '+file)
      // AGENTS.md and the gate scripts (R7) the same: only a tracked file shows in a diff.
      if ((rules(name) || runner(name)) && !tracked.has(name))
        throw Error('untracked rules text read in '+file)
      observe(name)
    }
  }
  observe(config)
  const {globs,aliases}=selection(config,read(config))
  const matches=file=>globs.some(glob=>glob.test(file))
  if (lower.some(matches)) throw Error('changed selection')
  const selected=[...tracked].filter(matches).sort()
  if (!selected.length || JSON.stringify(selected)!==JSON.stringify([...files].sort()))
    throw Error('incomplete or different selection')
  function visit(file) {
    if (visited.has(file)) return
    visited.add(file)
    observe(file)
    if (file.endsWith('.json')) return
    if (!/\.[cm]?[jt]sx?$/.test(file)) throw Error('unknown source type')
    scan(file,read(file),spec=>{
      if (allowed.has(spec)) return
      let base
      if (spec.startsWith('./') || spec.startsWith('../')) base=path.join(path.dirname(file),spec)
      else if (spec.startsWith('@/') && aliases.has('@')) base=path.join('src',spec.slice(2))
      else if (aliases.has(spec)) base=aliases.get(spec)
      if (!base || base.startsWith('../') || !/^[\w./ -]+$/.test(base))
        throw Error('unresolved import in '+file)
      const candidates=[base]
      if (!/\.[cm]?[jt]sx?$|\.json$/.test(base)) {
        for (const ext of ['.ts','.tsx','.js','.jsx','.mts','.mjs','.json']) candidates.push(base+ext,base+'/index'+ext)
        if (tracked.has(base+'/package.json')) throw Error('package resolver in '+file)
      } else if (/\.[cm]?jsx?$/.test(base)) {
        candidates.push(base.replace(/js(x?)$/,'ts$1'),base.replace(/\.js$/,'.tsx'))
      }
      // Check absent resolution candidates as well, even after a deletion
      // or when a conflict was resolved by keeping the original file.
      for (const name of candidates) guard(name)
      const targets=candidates.filter(name=>tracked.has(name))
      if (!targets.length) throw Error('unresolved import in '+file)
      targets.forEach(visit)
    },reader(file))
  }
  selected.forEach(visit)
  return {files:selected,read:[...inputs].sort()}
}

// The lenient file-level reach for a plan's landing into its track. It never proves a carry:
// inspectReaders above stays the rule for carrying heavy evidence into dev. Per test file: the static import closure
// by the same resolver (relative, the @/ alias, a literal dynamic import or require, a vi.mock literal), literal fs
// read paths and literal readdir folder prefixes. A path fixed before the run folds to a literal (staticValue: the
// tree root process.cwd(), __dirname, import.meta, path join/resolve, URL, a const declared once). A computed import or
// an fs path known only at run time anywhere in that closure makes the file always (it runs every time; why names it);
// a child process (PROCESS_MODULES) does only in the test file itself or a test helper (TEST_HELPER), never in a
// runtime module the test imports (this check is the lenient one; the daily landing's full sweep
// and inspectReaders' strict proof stay unchanged and catch a miss). The facts of each file are
// cached by its blob sha in .deploy-temp/track-land-cache/BLOBSHA.json: a closure cached under the test file's blob
// alone would go stale when a file it imports changes, so the closure is rebuilt from the per-blob facts each run.
const REACH_VERSION=7 // 7 (acp.24): a dot folder in a literal read path keeps its dot (.planning/x stayed planning/x in v6 facts)
const SCRIPT=/\.[cm]?[jt]sx?$/i
const FS_MODULES=new Set(['fs','node:fs','fs/promises','node:fs/promises','fs-extra','graceful-fs'])
const PROCESS_MODULES=new Set(['child_process','node:child_process','worker_threads','node:worker_threads','execa',
  'cross-spawn'])
// The always reasons a process module gives, and the files where it counts besides the test file itself.
const PROCESS_REASONS=new Set([...PROCESS_MODULES].map(m=>m.replace(/^node:/,'')))
const TEST_HELPER=/(?:^|\/)(?:__tests__|fixtures|test)\/|\.test\.[^/]+$/i
const FILE_READS=new Set(['readFileSync','readFile','existsSync','exists','statSync','stat','lstatSync','lstat',
  'accessSync','access','createReadStream','openSync','open','realpathSync','realpath','copyFileSync','copyFile'])
const DIR_READS=new Set(['readdirSync','readdir','opendirSync','opendir','globSync','glob','cpSync','cp','watch'])
const MOCKS=new Set(['mock','doMock','unmock','doUnmock','importActual','importMock'])
const DEFAULT_ALIASES=[['@','src'],['server-only','test/stubs/server-only.ts']]
const literalText=node=>node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined
// The tree root in folded values: a test's process.cwd() is the vitest root, the tree root.
const ROOT_MARK='/@root'
const PATH_CALLS=/^(?:path\.(?:posix\.|win32\.)?|posix\.|nodePath\.)?(join|resolve|dirname|basename|normalize)$|^(?:url\.)?(fileURLToPath|pathToFileURL)$/

// A value fixed before the run, as a string, else undefined: string literals, templates and + of known parts,
// process.cwd(), __dirname, __filename, import.meta (url, dirname, filename), path join/resolve/dirname/basename/
// normalize, new URL(x, base), fileURLToPath, pathToFileURL (.href, .pathname), and a const declared once in the file
// (a parameter, a binding or a second declaration of the name makes it unknown). Paths under the root start ROOT_MARK.
// A named local helper's parameters take the folded arguments of each of its call sites (envs); prefix gives the
// known folder of a path whose tail is known only at run time (path.join(DIR, name), `${DIR}/${name}.json`).
export function staticValue(file,tree) {
  const consts=new Map(), unknown=new Set(), declared=new Map(), refs=new Map()
  const fileAbs=ROOT_MARK+'/'+file, dirAbs=path.dirname(fileAbs)
  const declare=name=>declared.set(name,(declared.get(name) ?? 0)+1)
  ;(function collect(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name=node.name.text
      declare(name)
      const constant=ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const)
      if (constant && node.initializer && !consts.has(name)) consts.set(name,node.initializer)
      else unknown.add(name)
    } else if ((ts.isParameter(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) {
      unknown.add(node.name.text)
      declare(node.name.text)
    } else if (ts.isFunctionDeclaration(node) && node.name) declare(node.name.text)
    else if (ts.isIdentifier(node)) {
      const p=node.parent
      const named=p && p.name===node && (ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isParameter(p) ||
        ts.isBindingElement(p) || ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) ||
        ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isImportSpecifier(p))
      if (!named) (refs.get(node.text) ?? refs.set(node.text,[]).get(node.text)).push(node)
    }
    ts.forEachChild(node,collect)
  })(tree)
  for (const name of unknown) consts.delete(name)
  const busy=new Set(), NONE=new Map()
  const fromUrl=v=>v?.startsWith('file://') ? v.slice(7) : undefined
  function value(node,env=NONE) {
    if (!node) return
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) ||
        ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression?.(node)) return value(node.expression,env)
    const text=literalText(node)
    if (text!==undefined) return text.replaceAll('\\','/')
    if (ts.isTemplateExpression(node)) {
      let out=node.head.text
      for (const span of node.templateSpans) {
        const part=value(span.expression,env)
        if (part===undefined) return
        out+=part+span.literal.text
      }
      return out
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.PlusToken) {
      const a=value(node.left,env), b=value(node.right,env)
      return a===undefined || b===undefined ? undefined : a+b
    }
    if (ts.isIdentifier(node)) {
      if (env.has(node.text)) return env.get(node.text)
      if (node.text==='__dirname') return dirAbs
      if (node.text==='__filename') return fileAbs
      const init=consts.get(node.text)
      if (!init || busy.has(node.text)) return
      busy.add(node.text)
      try { return value(init) } finally { busy.delete(node.text) }
    }
    if (ts.isPropertyAccessExpression(node)) {
      const at=node.getText().replace(/\s/g,'')
      if (at==='import.meta.url') return 'file://'+fileAbs
      if (at==='import.meta.dirname') return dirAbs
      if (at==='import.meta.filename') return fileAbs
      if (node.name.text==='href') return value(node.expression,env)
      if (node.name.text==='pathname') { const v=value(node.expression,env); return fromUrl(v) ?? v }
      return
    }
    if (ts.isNewExpression(node) && node.expression.getText()==='URL') {
      const [a,b]=node.arguments ?? []
      const target=value(a,env)
      if (target===undefined) return
      if (!b) return target.startsWith('file://') ? target : undefined
      const base=fromUrl(value(b,env))
      if (base===undefined) return
      return 'file://'+(target.startsWith('/') ? target : path.join(path.dirname(base),target))
    }
    if (ts.isCallExpression(node)) {
      const callee=node.expression.getText().replace(/\s/g,'')
      if (callee==='process.cwd' && !node.arguments.length) return ROOT_MARK
      const m=PATH_CALLS.exec(callee)
      if (!m) return
      const args=node.arguments.map(a=>value(a,env))
      if (!args.length || args.some(a=>a===undefined)) return
      if (/^[a-z]:/i.test(args[0])) return
      switch (m[1] ?? m[2]) {
        case 'join': return path.join(...args)
        case 'resolve': return path.resolve(ROOT_MARK,...args)
        case 'dirname': return path.dirname(args[0])
        case 'basename': return path.basename(...args)
        case 'normalize': return path.normalize(args[0])
        case 'fileURLToPath': return fromUrl(args[0])
        case 'pathToFileURL': return 'file://'+path.resolve(ROOT_MARK,args[0])
      }
    }
  }
  // The known folder of a path whose tail is known only at run time, else undefined.
  function prefix(node,env=NONE) {
    if (!node) return
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return prefix(node.expression,env)
    if (ts.isTemplateExpression(node)) {
      let out=node.head.text
      for (const span of node.templateSpans) {
        const part=value(span.expression,env)
        if (part===undefined) return out.includes('/') ? out.slice(0,out.lastIndexOf('/')) : undefined
        out+=part+span.literal.text
      }
      return
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.PlusToken) {
      const a=value(node.left,env)
      if (a===undefined) return prefix(node.left,env)
      return value(node.right,env)===undefined && a.includes('/') ? a.slice(0,a.lastIndexOf('/')) : undefined
    }
    if (ts.isCallExpression(node)) {
      const m=PATH_CALLS.exec(node.expression.getText().replace(/\s/g,''))
      if (!m || !['join','resolve'].includes(m[1])) return
      const known=[]
      for (const a of node.arguments) {
        const v=ts.isSpreadElement(a) ? undefined : value(a,env)
        if (v===undefined) break
        known.push(v)
      }
      if (!known.length || known.length===node.arguments.length) return
      return m[1]==='join' ? path.join(...known) : path.resolve(ROOT_MARK,...known)
    }
  }
  // The nearest enclosing function: {fn, name} (name null for an anonymous one or one with a non-plain parameter).
  function helperOf(node) {
    for (let at=node.parent; at; at=at.parent) {
      if (!(ts.isArrowFunction(at) || ts.isFunctionExpression(at) || ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at))) continue
      let name=null
      if (ts.isFunctionDeclaration(at) && at.name) name=at.name.text
      else if (!ts.isFunctionDeclaration(at) && !ts.isMethodDeclaration(at) && ts.isVariableDeclaration(at.parent) &&
        ts.isIdentifier(at.parent.name)) name=at.parent.name.text
      if (at.parameters.some(p=>!ts.isIdentifier(p.name) || p.dotDotDotToken)) name=null
      return {fn:at,name}
    }
    return null
  }
  // Every binding of the parameters along the helper's call sites, or null when one is unknown. The top level and an
  // anonymous function take the empty binding (a reference to their parameters stays unknown).
  // An exported helper is called from other files with arguments this file never shows.
  const exportedBy=node=>(ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).some(m=>m.kind===ts.SyntaxKind.ExportKeyword)
  const exported=fn=>ts.isFunctionDeclaration(fn) ? exportedBy(fn) :
    Boolean(fn.parent?.parent?.parent && ts.isVariableStatement(fn.parent.parent.parent) && exportedBy(fn.parent.parent.parent))
  function envs(helper,depth=0) {
    if (!helper || !helper.name) return [NONE]
    if (depth>3 || declared.get(helper.name)!==1 || exported(helper.fn)) return null
    const out=[]
    for (const id of refs.get(helper.name) ?? []) {
      const call=id.parent
      if (!ts.isCallExpression(call) || call.expression!==id) return null
      const outer=envs(helperOf(call),depth+1)
      if (!outer) return null
      for (const env of outer) {
        const bound=new Map(env)
        helper.fn.parameters.forEach((p,i)=>{
          const v=i<call.arguments.length ? value(call.arguments[i],env) : value(p.initializer,env)
          if (v!==undefined) bound.set(p.name.text,v)
        })
        out.push(bound)
        if (out.length>256) return null
      }
    }
    return out
  }
  // Every value the node takes, or null when one is unknown.
  function values(node) {
    // A value that needs no parameter is one value, whatever function holds it.
    const plain=value(node)
    if (plain!==undefined) return [plain]
    const list=envs(helperOf(node))
    if (!list) return null
    const out=[]
    for (const env of list) {
      const v=value(node,env)
      if (v===undefined) return null
      if (!out.includes(v)) out.push(v)
    }
    return out
  }
  return {value,values,prefix:node=>prefix(node)}
}
// A folded value as a path in the tree: root-relative, null outside the tree (it never shows in a diff), '' the root.
export function inTree(v) {
  let at=(v.startsWith('file://') ? v.slice(7) : v).replaceAll('\\','/')
  if (at===ROOT_MARK || at.startsWith(ROOT_MARK+'/')) at=at.slice(ROOT_MARK.length+1)
  else if (at.startsWith('/') || /^[a-z]:/i.test(at)) return null
  at=path.normalize(at || '.').replace(/^\.(?:\/|$)/,'').replace(/\/+$/,'')
  return at==='..' || at.startsWith('../') ? null : at
}

// The facts of one source text: its module specifiers, literal reads and folder prefixes, and its always reasons.
export function reachFacts(file,text) {
  const facts={v:REACH_VERSION,imports:[],reads:[],dirs:[],always:[]}
  let tree
  try { tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true) } catch { tree=null }
  if (!tree || tree.parseDiagnostics?.length) { facts.always.push('unparsable source'); return facts }
  const fold=staticValue(file,tree)
  let fsUsed=false
  const calls=[]
  const always=reason=>{ if (!facts.always.includes(reason)) facts.always.push(reason) }
  const module=(spec,how)=>{
    if (spec===undefined) return always('computed '+how)
    // A folded absolute specifier (a file URL or a path under the root) is kept root-relative behind ROOT_MARK.
    if (spec.startsWith('file://') || spec.startsWith('/')) {
      const at=inTree(spec)
      if (at) facts.imports.includes(ROOT_MARK+'/'+at) || facts.imports.push(ROOT_MARK+'/'+at)
      return
    }
    const bare=spec.replace(/[?#].*$/,'')
    if (PROCESS_MODULES.has(bare)) return always(bare.replace(/^node:/,''))
    if (FS_MODULES.has(bare)) { fsUsed=true; return }
    if (!facts.imports.includes(bare)) facts.imports.push(bare)
  }
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      module(literalText(node.moduleSpecifier),'import')
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      modules.push({how:'require',node:node.moduleReference.expression})
    } else if (ts.isCallExpression(node)) {
      const callee=node.expression, first=node.arguments[0]
      const name=ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : ''
      if (callee.kind===ts.SyntaxKind.ImportKeyword) modules.push({how:'import',node:first})
      else if (ts.isIdentifier(callee) && callee.text==='require' || callee.getText()==='require.resolve' ||
          ts.isCallExpression(callee) && /^(?:module\.)?createRequire$/.test(callee.expression.getText()))
        modules.push({how:'require',node:first})
      else if (ts.isPropertyAccessExpression(callee) && callee.expression.getText()==='vi' && MOCKS.has(name))
        modules.push({how:'vi.'+name,node:first})
      else if (ts.isPropertyAccessExpression(callee) && ts.isMetaProperty(callee.expression) && name==='glob')
        always('import.meta.glob')
      else if ((FILE_READS.has(name) || DIR_READS.has(name)) && first) calls.push({name,node:first})
      else if (name==='toMatchFileSnapshot' && ts.isPropertyAccessExpression(callee)) snapshots.push(first)
    }
    ts.forEachChild(node,visit)
  }
  const modules=[], snapshots=[]
  visit(tree)
  // toMatchFileSnapshot(path) reads a file relative to the test file's folder, fs imported or not.
  for (const node of snapshots) {
    const list=node ? fold.values(node) : null
    if (!list) { always('toMatchFileSnapshot path known only at run time'); continue }
    for (const v of list) {
      const rooted=v.startsWith(ROOT_MARK) || v.startsWith('file://') || v.startsWith('/') || /^[a-z]:/i.test(v)
      const at=inTree(rooted ? v : path.join(path.dirname(file),v.replaceAll('\\','/')))
      if (at && !facts.reads.includes(at)) facts.reads.push(at)
    }
  }
  for (const {how,node} of modules) {
    const list=node ? fold.values(node) : null
    if (!list) always('computed '+how)
    else for (const spec of list) module(spec,how)
  }
  if (fsUsed) for (const {name,node} of calls) {
    const dir=DIR_READS.has(name)
    const record=(at,asDir)=>{
      const list=asDir ? facts.dirs : facts.reads
      if (!list.includes(at)) list.push(at)
    }
    const list=fold.values(node)
    if (list) {
      for (const v of list) {
        // A path outside the tree (absolute elsewhere, a drive, ..) never shows in a diff: it bounds nothing.
        const at=inTree(v)
        if (at===null) continue
        // A folder read of the tree root sees every top-level name.
        if (at==='') { if (dir) always('reads the tree root ('+name+')'); continue }
        record(at,dir)
      }
      continue
    }
    // A known folder with a tail known only at run time reads under that folder.
    const known=fold.prefix(node), at=known===undefined ? undefined : inTree(known)
    if (at) record(at,true)
    else if (at!==null) always('fs path known only at run time ('+name+')')
  }
  return facts
}

// The tracked files of REV in ROOT (path -> blob sha) and the per-run memo of facts and resolved edges.
export function reachContext(root,{rev='HEAD',aliases=DEFAULT_ALIASES}={}) {
  const out=execFileSync('git',['--no-optional-locks','ls-tree','-r','-z','--full-tree',rev],
    {cwd:root,encoding:'utf8',maxBuffer:512*1024*1024,windowsHide:true,stdio:['ignore','pipe','pipe']})
  const blob=new Map(), lower=new Map()
  for (const entry of out.split('\0')) {
    const m=/^\d+ blob ([0-9a-f]{40,64})\t([^]+)$/.exec(entry)
    if (!m) continue
    blob.set(m[2],m[1])
    lower.set(m[2].toLowerCase(),m[2])
  }
  return {root,rev,aliases:new Map(aliases),blob,lower,files:[...blob.keys()],facts:new Map(),edges:new Map(),
    cache:nativeJoin(root,'.deploy-temp','track-land-cache')}
}

// Blob texts by sha through one git cat-file --batch per chunk.
function blobTexts(root,shas) {
  const texts=new Map()
  for (let i=0;i<shas.length;i+=1000) {
    const out=execFileSync('git',['--no-optional-locks','cat-file','--batch'],{cwd:root,input:shas.slice(i,i+1000).join('\n')+'\n',
      maxBuffer:1024*1024*1024,windowsHide:true,stdio:['pipe','pipe','pipe']})
    let at=0
    while (at<out.length) {
      const nl=out.indexOf(10,at)
      if (nl<0) break
      const [sha,type,size]=out.toString('utf8',at,nl).split(' ')
      if (type==='missing' || size===undefined) { at=nl+1; continue }
      texts.set(sha,out.toString('utf8',nl+1,nl+1+Number(size)))
      at=nl+1+Number(size)+1
    }
  }
  return texts
}
// The texts of tracked files at the context's REV, by path.
export function readAt(ctx,files) {
  const texts=blobTexts(ctx.root,[...new Set(files.map(f=>ctx.blob.get(f)).filter(Boolean))])
  return new Map(files.map(f=>[f,texts.get(ctx.blob.get(f))]))
}

// Facts built from __dirname or import.meta.url depend on the file's path: the key is the blob sha plus the path.
const cacheKey=(sha,file)=>sha+'-'+createHash('sha1').update(file).digest('hex').slice(0,16)+'.json'
function loadFacts(ctx,files) {
  const need=[]
  for (const file of files) {
    if (ctx.facts.has(file)) continue
    const sha=ctx.blob.get(file)
    if (!sha) { ctx.facts.set(file,{v:REACH_VERSION,imports:[],reads:[],dirs:[],always:['not tracked at '+ctx.rev]}); continue }
    if (!SCRIPT.test(file)) { ctx.facts.set(file,{v:REACH_VERSION,imports:[],reads:[],dirs:[],always:[]}); continue }
    try {
      const cached=JSON.parse(readFileSync(nativeJoin(ctx.cache,cacheKey(sha,file)),'utf8'))
      if (cached?.v===REACH_VERSION && ['imports','reads','dirs','always'].every(k=>Array.isArray(cached[k]))) {
        ctx.facts.set(file,cached)
        continue
      }
    } catch { /* not cached yet */ }
    need.push(file)
  }
  if (!need.length) return
  const texts=readAt(ctx,need)
  try { mkdirSync(ctx.cache,{recursive:true}) } catch { /* the cache is an optimisation */ }
  for (const file of need) {
    const facts=reachFacts(file,texts.get(file) ?? '')
    ctx.facts.set(file,facts)
    const target=nativeJoin(ctx.cache,cacheKey(ctx.blob.get(file),file)), temp=target+'.'+process.pid+'.tmp'
    try { writeFileSync(temp,JSON.stringify(facts)); renameSync(temp,target) } catch { /* the cache is an optimisation */ }
  }
}

// One module specifier of FILE: its tracked targets and the candidate names, or undefined for a package.
function edge(ctx,file,spec) {
  let base
  if (spec.startsWith(ROOT_MARK+'/')) base=spec.slice(ROOT_MARK.length+1)
  else if (spec==='.' || spec==='..' || spec.startsWith('./') || spec.startsWith('../')) base=path.join(path.dirname(file),spec)
  else if (spec.startsWith('@/') && ctx.aliases.has('@')) base=path.join(ctx.aliases.get('@'),spec.slice(2))
  else if (ctx.aliases.has(spec)) base=ctx.aliases.get(spec)
  // A package (node_modules) changes only through package.json or the lockfile, which run every config.
  if (!base || base.startsWith('../') || base==='..') return
  base=base.replace(/\/+$/,'')
  const candidates=[base]
  if (!/\.[cm]?[jt]sx?$|\.json$/i.test(base)) {
    for (const ext of ['.ts','.tsx','.js','.jsx','.mts','.mjs','.cts','.cjs','.json'])
      candidates.push(base+ext,base+'/index'+ext)
  } else if (/\.[cm]?jsx?$/i.test(base)) {
    candidates.push(base.replace(/js(x?)$/i,'ts$1'),base.replace(/\.js$/i,'.tsx'))
  }
  const targets=[...new Set(candidates.map(c=>ctx.lower.get(c.toLowerCase())).filter(Boolean))]
  return {targets,candidates}
}
export function importTargets(ctx,file,spec) { return edge(ctx,file,spec.replace(/[?#].*$/,''))?.targets ?? [] }
// The resolved edges of a file: per specifier its tracked targets, or (none) the candidate names an added file takes.
function edgesOf(ctx,file) {
  if (ctx.edges.has(file)) return ctx.edges.get(file)
  const edges=(ctx.facts.get(file)?.imports ?? []).map(spec=>edge(ctx,file,spec)).filter(Boolean)
  ctx.edges.set(file,edges)
  return edges
}

// Loads the facts of every file the roots reach, one git read per level of the import graph.
function prepare(ctx,roots) {
  const queued=new Set(roots)
  let frontier=[...queued]
  while (frontier.length) {
    loadFacts(ctx,frontier)
    const next=[]
    for (const file of frontier) for (const {targets} of edgesOf(ctx,file)) for (const target of targets)
      if (!queued.has(target)) { queued.add(target); next.push(target) }
    frontier=next
  }
}

// acp.39: files whose run-time paths a person proved bounded, each at one exact blob. At another blob the entry is ignored and the
// file is cannot-judge again. clears names the reasons it answers: any other reason of the file, and every reason of another file,
// stays. root is a folder name: the file's reads lie in such a folder at the tree root or beside one of the file's parent folders.
// To renew one after an edit: read every path the file can open, and every caller that passes it one, then store the new blob.
// Empty in this package. An entry looks like this (values made up):
//   {file:'src/render/fonts.ts',blob:'<the 40 characters of git rev-parse HEAD:src/render/fonts.ts>',root:'node_modules',
//    clears:['fs path known only at run time (existsSync)'],why:'both reads lie in the installed font package; no exported function takes a path'}
export const BOUNDED_READS=[]

// The reach of many test files at once: path -> {paths, always, why}. paths holds the closure's files, literal read
// paths and folder prefixes (ending in /); a changed path meets the reach when it equals one or lies under one.
// strict (for a landing that keeps earlier passes): a child process counts anywhere in the closure, and files lists the closure itself.
export function fileReaches(root,testFiles,ctx=reachContext(root),{strict=false,bounded=BOUNDED_READS}={}) {
  prepare(ctx,testFiles)
  // The landing's strict carry takes no such entry: it stays the net under a wrong one.
  const judged=new Map(strict ? [] : bounded.filter(b=>ctx.blob.get(b.file)===b.blob).map(b=>[b.file,b]))
  const result=new Map()
  for (const testFile of testFiles) {
    const seen=new Set(), paths=new Set(), why=[]
    const stack=[testFile]
    while (stack.length) {
      const file=stack.pop()
      if (seen.has(file)) continue
      seen.add(file)
      paths.add(file)
      if (file===testFile) paths.add(path.dirname(file)+'/__snapshots__/')
      const facts=ctx.facts.get(file)
      const known=judged.get(file)
      if (known) for (let dir=path.dirname(file);;dir=path.dirname(dir)) {
        paths.add(path.join(dir,known.root)+'/')
        if (dir==='.') break
      }
      for (const reason of facts.always) {
        if (known?.clears.includes(reason)) continue
        if (file===testFile) why.push(reason)
        else if (strict || !PROCESS_REASONS.has(reason) || TEST_HELPER.test(file)) why.push(reason+' in '+file)
      }
      for (const read of facts.reads) paths.add(read)
      for (const dir of facts.dirs) paths.add(dir+'/')
      for (const {targets,candidates} of edgesOf(ctx,file)) {
        stack.push(...targets)
        for (const name of candidates) paths.add(name)
      }
    }
    // near: the test file, what it reads itself and what it imports itself (not what those import).
    const own=ctx.facts.get(testFile)
    const near=[testFile,path.dirname(testFile)+'/__snapshots__/',...own.reads,...own.dirs.map(d=>d+'/'),
      ...edgesOf(ctx,testFile).flatMap(e=>[...e.targets,...e.candidates])]
    result.set(testFile,{paths:[...paths].sort(),near,always:why.length>0,
      why:why.slice(0,3).join('; ')+(why.length>3 ? '; '+(why.length-3)+' more' : ''),...(strict ? {files:[...seen]} : {})})
  }
  return result
}
export function fileReach(root,testFile,ctx) { return fileReaches(root,[testFile],ctx).get(testFile) }
// The changed path a reach meets (case-insensitive), else ''. index: reachIndex(changed), built once per plan.
export function reachIndex(changed) {
  const exact=new Map(), under=new Map()
  for (const file of changed) {
    const key=file.toLowerCase()
    exact.set(key,file)
    const parts=key.split('/')
    for (let i=1;i<parts.length;i++) {
      const folder=parts.slice(0,i).join('/')+'/'
      if (!under.has(folder)) under.set(folder,file)
    }
  }
  return {exact,under}
}
export function reachMeets(paths,index) {
  for (const p of paths) {
    const key=p.toLowerCase()
    const hit=key.endsWith('/') ? index.under.get(key) : index.exact.get(key) ?? index.under.get(key+'/')
    if (hit!==undefined) return hit
  }
  return ''
}
