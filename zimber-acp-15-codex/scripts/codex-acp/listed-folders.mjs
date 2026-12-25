// listed-folders.mjs (acp.55): the folders one source file can list, from its text alone, or null when one is not certain.
// landing-carry.mjs asks it after a change of test files only: a test that lists db/migrations cannot come to a changed test file.
// It adds to sweep-readers' staticValue what a walker of folders needs: the function that calls itself for each folder below, a loop over a
// written list, a folder handed in by the callers of the same file. Every form it does not know gives null, and the test runs.
import ts from 'typescript'
import {posix as path} from 'node:path'
import {inTree,staticValue} from './sweep-readers.mjs'

export const LISTING=/^(?:readdir|opendir|glob|cp|watch)(?:Sync)?$/
const FS=/^(?:node:)?(?:fs(?:\/promises)?|fs-extra|graceful-fs)$/, FS_TEXT=/['"`](?:node:)?(?:fs(?:\/promises)?|fs-extra|graceful-fs)['"`]/
// Everyday words too: in a file that never names fs they are something else (a point on a curve, a watcher of a page).
const WORD=/^(?:glob|cp|watch)$/
const JOIN=/^(?:(?:path|nodePath)\.)?(?:posix\.|win32\.)?(join|resolve)$/, TEMP=/^(?:\w+\.)?(?:tmpdir|mkdtemp|mkdtempSync)$/
const EACH=new Set(['map','flatMap','forEach','filter','some','every','find'])
// What a list may be used for and still hold only what was written into it.
const READS=new Set([...EACH,'includes','indexOf','length','join','slice','entries','reduce'])
const OUTSIDE='/outside', STEPS=4000
const bare=node=>{
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node) ||
    ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression?.(node))) node=node.expression
  return node
}
const isConst=d=>ts.isVariableDeclarationList(d.parent) && Boolean(d.parent.flags & ts.NodeFlags.Const)
const isExported=node=>(ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).some(m=>m.kind===ts.SyntaxKind.ExportKeyword)
const holdsScope=n=>ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) || ts.isCaseBlock(n) || ts.isFunctionLike(n) || ts.isForOfStatement(n) ||
  ts.isForInStatement(n) || ts.isForStatement(n) || ts.isCatchClause(n) || ts.isClassLike(n)
const isImport=n=>ts.isImportSpecifier(n) || ts.isNamespaceImport(n) || ts.isImportClause(n) || ts.isImportEqualsDeclaration(n)

export function listedFolders(file,text) {
  const hasFs=FS_TEXT.test(text), counts=name=>LISTING.test(name) && (hasFs || !WORD.test(name))
  if (!(text.match(/\b(?:readdir|opendir|glob|cp|watch)(?:Sync)?\b/g) ?? []).some(counts)) return []
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true), fold=staticValue(file,tree)
  const uses=new Map(), names=new Map(), scopes=new Map(), sites=[]
  const add=(map,key,value)=>(map.get(key) ?? map.set(key,[]).get(key)).push(value)
  const scopeOf=node=>{ let at=node.parent; while (at && !holdsScope(at)) at=at.parent; return at }
  ;(function collect(node) {
    if (ts.isIdentifier(node)) {
      add(uses,node.text,node)
      const p=node.parent
      if (p.name===node && (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) ||
        ts.isClassLike(p) || ts.isEnumDeclaration(p) || isImport(p))) { add(names,node.text,p); scopes.set(p,ts.isFunctionExpression(p) ? p : scopeOf(p)) }
    }
    ts.forEachChild(node,collect)
  })(tree)
  // The one declaration an identifier means, or undefined.
  const meaning=id=>{
    for (let at=id.parent;at;at=at.parent) {
      const here=(names.get(id.text) ?? []).filter(d=>scopes.get(d)===at)
      if (here.length) return here.length===1 ? here[0] : undefined
    }
  }
  // const {readdirSync}=await import('node:fs') is an import; const [cp,n]=pair has nothing to do with fs.
  const taken=b=>{
    const from=bare(b.parent.parent.initializer)
    return ts.isArrayBindingPattern(b.parent) ? 'own' : !b.propertyName && !b.dotDotDotToken && ts.isVariableDeclaration(b.parent.parent) && from && ts.isCallExpression(from) &&
      /^(?:import|require)$/.test(from.expression.getText()) && from.arguments[0] && ts.isStringLiteralLike(from.arguments[0]) && FS.test(from.arguments[0].text) ? 'fs' : ''
  }
  // Every use of a listing function must be a plain call of it: handed on, renamed or taken out of fs, nobody can say what it lists.
  for (const [name,ids] of uses) if (counts(name)) for (const id of ids) {
    const p=id.parent
    if (ts.isImportSpecifier(p)) { if (p.propertyName) return null; continue }
    if (ts.isPropertyAccessExpression(p) && p.name===id) {
      if (!ts.isCallExpression(p.parent) || p.parent.expression!==p) return null
      if (p.parent.arguments.length) sites.push([name,p.parent])
      continue
    }
    if (ts.isBindingElement(p) && p.name===id) { if (!taken(p)) return null; continue }
    // a key ({watch: false}), the member of a type, or a name of the file's own: its value is read where it stands
    if (p.name===id && !ts.isShorthandPropertyAssignment(p)) continue
    const own=meaning(id)
    if (own && (ts.isNamespaceImport(own) || ts.isImportClause(own)) && !FS.test((ts.isImportClause(own) ? own.parent : own.parent.parent).moduleSpecifier.text)) continue
    if (own && !isImport(own) && !(ts.isBindingElement(own) && taken(own)!=='own')) continue
    if (!ts.isCallExpression(p) || p.expression!==id) return null
    if (p.arguments.length) sites.push([name,p])
  }
  let byName=false
  ;(function strings(node) {
    if (ts.isStringLiteralLike(node) && LISTING.test(node.text) && (ts.isElementAccessExpression(node.parent) || ts.isBindingElement(node.parent))) byName=true
    if (!byName) ts.forEachChild(node,strings)
  })(tree)
  if (byName) return null

  // The elements of a written list that nothing in the file adds to, else null.
  function elements(node) {
    node=bare(node)
    if (!node) return null
    if (ts.isArrayLiteralExpression(node)) {
      const out=[]
      for (const e of node.elements) {
        const more=ts.isSpreadElement(e) ? elements(e.expression) : [e]
        if (!more) return null
        out.push(...more)
      }
      return out
    }
    const d=ts.isIdentifier(node) && meaning(node)
    if (!d || !ts.isVariableDeclaration(d) || !isConst(d) || !d.initializer) return null
    const kept=uses.get(node.text).every(id=>id===d.name || meaning(id)!==d || ts.isSpreadElement(id.parent) || ts.isForOfStatement(id.parent) ||
      ts.isPropertyAccessExpression(id.parent) && (id.parent.name===id || READS.has(id.parent.name.text)))
    return kept ? elements(d.initializer) : null
  }
  const busy=new Set()
  let steps=0
  const each=nodes=>{
    const out=[]
    for (const n of nodes) { const v=folders(n); if (!v) return null; out.push(...v) }
    return out
  }
  // Every folder (or part of a path) the expression can be, null when one is not known. A function that calls itself with a path below its own adds
  // nothing: that call stands in BUSY and gives an empty list.
  function folders(raw) {
    const node=bare(raw)
    if (!node || ++steps>STEPS) return null
    const plain=fold.value(node)
    if (plain!==undefined) return [plain]
    if (busy.has(node)) return []
    busy.add(node)
    try { return look(node) } finally { busy.delete(node) }
  }
  function look(node) {
    if (ts.isConditionalExpression(node)) return each([node.whenTrue,node.whenFalse])
    const start=ts.isTemplateExpression(node) || ts.isBinaryExpression(node) && node.operatorToken.kind===ts.SyntaxKind.PlusToken ? fold.prefix(node) : undefined
    if (start!==undefined) return [start]
    // `${dir}/${name}`
    if (ts.isTemplateExpression(node) && !node.head.text && /^\//.test(node.templateSpans[0].literal.text) && !/\.\./.test(node.getText()))
      return folders(node.templateSpans[0].expression)
    if (ts.isCallExpression(node)) {
      const callee=node.expression.getText().replace(/\s/g,''), how=JOIN.exec(callee)?.[1]
      if (TEMP.test(callee)) return [OUTSIDE]
      if (!how || !node.arguments.length) return null
      let out=folders(node.arguments[0])
      for (const part of node.arguments.slice(1)) {
        const known=!ts.isSpreadElement(part) && folders(part)
        // join() stays below what is known so far; resolve() may jump to any absolute path, and a step up from an unknown depth goes anywhere.
        if (!known || !known.length) return how==='join' && !/['"`/]\.\./.test(node.getText()) ? out : null
        if (known.some(v=>/(?:^|\/)\.\.(?:\/|$)/.test(v))) return null
        out=out && out.flatMap(a=>known.map(b=>how==='join' ? path.join(a,b) : path.resolve('/@root',a,b)))
      }
      return out
    }
    if (!ts.isIdentifier(node)) return null
    const d=meaning(node)
    if (!d) return null
    if (ts.isVariableDeclaration(d)) {
      if (ts.isVariableDeclarationList(d.parent) && ts.isForOfStatement(d.parent.parent)) { const list=elements(d.parent.parent.expression); return list && each(list) }
      return isConst(d) && d.initializer ? folders(d.initializer) : null
    }
    return ts.isParameter(d) && !d.dotDotDotToken ? handed(d) : null
  }
  // What the callers in this file hand in for one parameter.
  function handed(param) {
    const fn=param.parent, i=fn.parameters.indexOf(param), over=call=>ts.isPropertyAccessExpression(call.expression) && EACH.has(call.expression.name.text) && i===0
    if (ts.isCallExpression(fn.parent) && fn.parent.arguments[0]===fn && over(fn.parent)) { const list=elements(fn.parent.expression.expression); return list && each(list) }
    const home=ts.isFunctionDeclaration(fn) ? fn : ts.isVariableDeclaration(fn.parent) && isConst(fn.parent) ? fn.parent : null
    if (!home?.name || !ts.isIdentifier(home.name) || isExported(home===fn ? fn : home.parent.parent)) return null
    const out=[]
    for (const id of uses.get(home.name.text)) {
      if (id===home.name || meaning(id)!==home) continue
      const call=id.parent
      if (call.name===id && ts.isPropertyAccessExpression(call)) continue
      if (!ts.isCallExpression(call)) return null
      let got=null
      if (call.expression===id) got=folders(call.arguments[i] ?? param.initializer)
      else if (call.arguments[0]===id && over(call)) { const list=elements(call.expression.expression); got=list && each(list) }
      if (!got) return null
      out.push(...got)
    }
    return out
  }
  const result=new Set()
  for (const [name,call] of sites) {
    // a pattern is no folder
    const got=/^glob/.test(name) || call.arguments.some(ts.isSpreadElement) ? null : folders(call.arguments[0])
    if (!got) return null
    for (const v of got) {
      if (v===OUTSIDE || v.startsWith(OUTSIDE+'/')) continue
      const flat=path.normalize(v.replace(/^file:\/\//,''))
      if (flat==='/' || /^\.\.(?:\/|$)/.test(flat)) return null // a folder above the tree holds the tree
      const at=inTree(v)
      if (at!==null) result.add(at)
    }
  }
  return [...result]
}
