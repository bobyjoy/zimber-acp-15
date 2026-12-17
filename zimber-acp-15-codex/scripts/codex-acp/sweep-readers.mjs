// A deliberately small proof language. A reader we cannot resolve is a reason
// to run the whole group. Never load a lane's config or execute its sources.
import {posix as path} from 'node:path'
import {createRequire} from 'node:module'

// The proof parses sources with the typescript package (a dev dependency in the source project). Package-only: when it
// is missing the module still loads and every proof fails closed, so the whole group runs.
let ts=null
try {ts=createRequire(import.meta.url)('typescript')} catch {/* no proof without typescript */}

// The allowed roots, the '@' and 'server-only' aliases and the config shape below are the source project's (a Next.js
// app tested with Vitest). Adjust them to your project.
export function broadInput(file) {
  // Config, dependency, tooling at root, and unfamiliar paths may change
  // resolution, discovery or the environment before a test is loaded.
  return !/^(?:src|test|scripts|knowledge|docs|\.planning)\/[\w./ -]+\.(?:[cm]?[jt]sx?|json|md|txt)$/.test(file) ||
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

function properties(node,allowed) {
  if (!node || !ts.isObjectLiteralExpression(node)) throw Error('nonliteral config')
  const result=Object.create(null)
  for (const p of node.properties) {
    if (!ts.isPropertyAssignment(p) || !allowed.includes(p.name.text) || p.name.text in result)
      throw Error('unknown config option')
    result[p.name.text]=p.initializer
  }
  return result
}

function selection(config,text) {
  const statements=[...parse(config,text).statements],last=statements.pop()
  if (!last || !ts.isExportAssignment(last) || !ts.isCallExpression(last.expression) ||
      last.expression.expression.getText()!=='defineConfig' || last.expression.arguments.length!==1)
    throw Error('dynamic config')
  const imports=statements.map(node=>{
    if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) throw Error('config imports')
    return node.importClause?.getText().replace(/\s/g,'')+' '+node.moduleSpecifier.text
  })
  if (!imports.includes('{defineConfig} vitest/config') ||
      imports.some(s=>!['{defineConfig} vitest/config','path node:path'].includes(s))) throw Error('config imports')
  const {test,resolve}=properties(last.expression.arguments[0],['test','resolve'])
  const {environment,include,testTimeout,fileParallelism,pool}=properties(test,
    ['environment','include','testTimeout','fileParallelism','pool'])
  if (!environment || !ts.isStringLiteral(environment) || environment.text!=='node' ||
      testTimeout && !ts.isNumericLiteral(testTimeout) ||
      pool && (!ts.isStringLiteral(pool) || pool.text!=='forks') ||
      fileParallelism && !['true','false'].includes(fileParallelism.getText()) ||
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
  const globs=include.elements.map(e=>{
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
    return new RegExp('^'+pattern+'$','i')
  })
  return {globs,aliases}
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
    },observe)
  }
  selected.forEach(visit)
  return {files:selected,read:[...inputs].sort()}
}
