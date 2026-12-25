// landing-reads.mjs: the green of a test file goes on while nothing it really opened has changed.
// landing-carry judges from the text of a test what it COULD read; a test that walks src, or has a helper that does, could read everything. This is the
// other half: read-recorder.cjs notes in each vitest worker what the test file opened, listed and asked for, this file keeps it beside the green
// (TREE/.deploy-temp/landing-reads-PART.json) and says whether a change touches it. Why: measured, after a repair of ONE test file 403 files
// ran again, 335 of them because they, or a helper, list src.
// A program is a function of what it reads: with every read unchanged it takes the same way and gives the same answer. So the record counts only when the
// recorder saw everything. A test file that starts a program or a thread, loads a native module or opens a file that git does not track has no record of
// use ("blind") and is judged by its text, as before. LANDING_READS=off turns all of it off.
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,readdirSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const RECORDER=join(dirname(fileURLToPath(import.meta.url)),'read-recorder.cjs')
const VERSION=1
const slash=p=>String(p).replaceAll('\\','/'), low=p=>p.toLowerCase()
export const readsOn=(env=process.env)=>!/^(?:off|0|no|false)$/i.test(env.LANDING_READS ?? '')
export const readsFile=(tree,part)=>join(tree,'.deploy-temp','landing-reads-'+part+'.json')

// The environment of a group that is recorded. Its workers take these names out again before any test code runs.
export function readerEnv(env,{dir,tree}) {
  const own=env.NODE_OPTIONS ?? ''
  return {...env,NODE_OPTIONS:(own+' --require "'+slash(RECORDER)+'"').trim(),LANDING_READS_OPTIONS:own,LANDING_READS_DIR:dir,LANDING_READS_TREE:tree}
}

// ---- what a group wrote ----
// test file (lower case) -> its sets by kind, {blind} when the recorder said so or a worker of it did not end. A worker that ran two test files counts
// for both; a test file seen in two workers has the reads of both.
export function gather(dir) {
  const byTest=new Map()
  let names=[]
  try { names=readdirSync(dir) } catch { return byTest }
  for (const name of names) {
    const mine={}, tests=[]
    let waiting=[]
    for (const line of readFileSync(join(dir,name),'utf8').split('\n')) {
      const tab=line.indexOf('\t')
      if (tab!==1) continue
      const kind=line[0], what=line.slice(2)
      if (kind==='E') { tests.push(...waiting); waiting=[] }
      else if (kind==='f') waiting.push(what)
      else if (what || kind!=='b') (mine[kind] ??= new Set()).add(what)
    }
    for (const file of tests) {
      const key=low(file), have=byTest.get(key)
      if (!have) byTest.set(key,{...mine})
      else for (const kind of Object.keys(mine)) have[kind]=new Set([...have[kind] ?? [],...mine[kind]])
    }
  }
  return byTest
}

const parentOf=p=>p.slice(0,Math.max(0,p.lastIndexOf('/')))
const under=(p,dirs)=>{ for (let at=p;;at=parentOf(at)) { if (dirs.has(at)) return true; if (!at) return false } }
// The tracked files and folders of a reach context, lower case.
export function treeNames(ctx) {
  const files=new Set([...ctx.blob.keys()].map(low)), folders=new Set([''])
  for (const f of files) for (let d=parentOf(f);!folders.has(d);d=parentOf(d)) folders.add(d)
  return {files,folders,has:p=>files.has(p) || folders.has(p)}
}
// What a record keeps, all in lower case: {c opened, l listed, r listed with all below, a asked for, p those of them that were there although git does not track
// them} or {blind}. names: treeNames at the tip of the run; tree: to look at what git does not know.
export function digest(raw,{tree,names}) {
  if (!raw) return {blind:'no record of its reads'}
  if (raw.b) return {blind:[...raw.b].sort()[0]}
  if (raw.o) return {blind:'opens a file outside the tree ('+[...raw.o].sort()[0]+')'}
  const sets={c:new Set(),l:new Set(),r:new Set(),a:new Set(),p:new Set()}, made=new Set([...raw.w ?? []].map(low))
  const there=p=>{ try { return statSync(join(tree,p)) } catch { return null } }
  for (const path of raw.c ?? []) {
    const p=low(path)
    if (names.files.has(p)) { sets.c.add(p); continue }
    if (under(p,made)) continue // its own file, made in this run
    const now=there(path)
    if (now?.isFile()) return {blind:'opens '+path+', which git does not track'}
    sets.a.add(p)
  }
  for (const kind of 'lr') for (const path of raw[kind] ?? []) if (!under(low(path),made)) sets[kind].add(low(path))
  for (const path of raw.a ?? []) if (!under(low(path),made)) sets.a.add(low(path))
  // Presence stands in what was opened or listed already: a walk asks for every path it lists.
  for (const p of sets.a) if (sets.c.has(p) || sets.l.has(parentOf(p)) && names.has(p)) sets.a.delete(p)
  for (const p of sets.a) if (!names.has(p) && there(p)) sets.p.add(p)
  return sets
}

// ---- the record ----
// One table of paths, and per test file the numbers of its sets; equal sets are kept once and written as ranges ("4-9,12"). 300 walks of src are one row each.
const encode=ids=>{
  const out=[]
  for (let i=0;i<ids.length;i++) {
    const from=ids[i]
    while (ids[i+1]===ids[i]+1) i++
    out.push(from===ids[i] ? String(from) : from+'-'+ids[i])
  }
  return out.join(',')
}
const decode=text=>new Set(text ? text.split(',').flatMap(part=>{
  const [from,to=from]=part.split('-').map(Number)
  return Array.from({length:to-from+1},(_,i)=>from+i)
}) : [])
const empty=()=>({version:VERSION,paths:[],sets:[],rows:{}})
export function readReads(file) {
  try {
    const s=JSON.parse(readFileSync(file,'utf8'))
    return s?.version===VERSION && Array.isArray(s.paths) && Array.isArray(s.sets) && s.rows ? s : empty()
  } catch { return empty() }
}
// entries: [{config, test, sha, reads}] of a group that has just passed; reads is a digest. keep(config, test, sha) says which older rows still stand
// beside a green. The file on disk is read again first: two commands may write it by turns.
export function writeReads(file,entries,keep=()=>true) {
  const s=readReads(file), at=new Map(s.paths.map((p,i)=>[p,i])), setAt=new Map(s.sets.map((t,i)=>[t,i]))
  const fresh=new Set()
  for (const {reads} of entries) if (!reads.blind) for (const kind of 'clrap') for (const p of reads[kind]) if (!at.has(p)) fresh.add(p)
  // In order, so that a walk is a few ranges.
  for (const p of [...fresh].sort()) { at.set(p,s.paths.length); s.paths.push(p) }
  const number=set=>{
    const text=encode([...set].map(p=>at.get(p)).sort((a,b)=>a-b))
    if (!setAt.has(text)) { setAt.set(text,s.sets.length); s.sets.push(text) }
    return setAt.get(text)
  }
  for (const {config,test,sha,reads} of entries) (s.rows[config] ??= {})[test]=reads.blind ? {sha,blind:reads.blind} :
    {sha,...Object.fromEntries([...'clrap'].filter(k=>reads[k].size).map(k=>[k,number(reads[k])]))}
  const used=new Map(), sets=[]
  for (const [config,rows] of Object.entries(s.rows)) for (const [test,row] of Object.entries(rows)) {
    if (!keep(config,test,row.sha)) { delete rows[test]; continue }
    for (const kind of 'clrap') if (kind in row) {
      if (!used.has(row[kind])) { used.set(row[kind],sets.length); sets.push(s.sets[row[kind]]) }
      row[kind]=used.get(row[kind])
    }
  }
  const temp=file+'.'+process.pid+'.tmp'
  writeFileSync(temp,JSON.stringify({...s,sets}))
  renameSync(temp,file)
}
// After a group: its raw lines become rows, and the folder of raw lines goes (a full landing writes about 90 MB of them).
export function keepReads({tree,file,dir,config,passed,sha,names,keep}) {
  const raw=gather(dir)
  writeReads(file,passed.map(test=>({config,test,sha,reads:digest(raw.get(low(test)),{tree,names})})),keep)
  dropReads(dir)
}
export function dropReads(dir) {
  try { if (dir) rmSync(dir,{recursive:true,force:true}) } catch { /* a worker that is still ending holds its file */ }
}

// ---- the judgement ----
const EXTENSION=/\.(?:[cm]?[jt]sx?|json)$/
const stem=p=>p.replace(EXTENSION,'')
// The paths (files and folders, lower case) that are there on one side of a change only. blob: the tracked files of the new side.
export function movedPaths({root,from,to,blob}) {
  const names=execFileSync('git',['--no-optional-locks','diff','--name-only','--no-renames','--diff-filter=AD','-z',from,to],
    {cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:256*1024*1024}).split('\0').filter(Boolean)
  const added=names.filter(f=>blob.has(f)).map(low), deleted=names.filter(f=>!blob.has(f)).map(low), delta=new Map(), moved=new Set([...added,...deleted])
  const count=(list,n)=>{ for (const f of list) for (let d=parentOf(f);d;d=parentOf(d)) delta.set(d,(delta.get(d) ?? 0)+n) }
  count(added,1); count(deleted,-1)
  const now=new Map([...delta.keys()].map(d=>[d,0]))
  if (now.size) for (const f of blob.keys()) for (let d=parentOf(low(f));d;d=parentOf(d)) if (now.has(d)) now.set(d,now.get(d)+1)
  for (const [d,n] of now) if ((n>0)!==(n-delta.get(d)>0)) moved.add(d)
  return {moved,added}
}
// judge(config, test, sha, since) -> '' when nothing it opened has changed, a reason when something has, undefined when nobody can say (no record at
// that green, blind). since: {changed, from}; ctx: the reach context of the new tip.
export function readsJudge({tree,tip,ctx,record}) {
  const names=treeNames(ctx), ids=new Map(record.paths.map((p,i)=>[p,i])), sets=new Map(), disk=new Map()
  const setOf=n=>{ if (n===undefined) return null; if (!sets.has(n)) sets.set(n,decode(record.sets[n])); return sets.get(n) }
  const there=p=>{ if (!disk.has(p)) disk.set(p,existsSync(join(tree,p))); return disk.get(p) }
  const facts=since=>since.reads ??= (()=>{
    const {moved,added}=movedPaths({root:tree,from:since.from,to:tip,blob:ctx.blob})
    const changed=since.changed.map(f=>[ids.get(low(f)),f]).filter(([id])=>id!==undefined)
    // Which file './x' means depends on its neighbours: a new x.ts beside an x.tsx, or beside the folder x with its index, can take its place.
    const stems=new Set(added.filter(f=>EXTENSION.test(f)).flatMap(f=>[stem(f),stem(f)+'/index']))
    const rivals=stems.size ? record.paths.flatMap((p,id)=>EXTENSION.test(p) && stems.has(stem(p)) ? [[id,p]] : []) : []
    const asked=[...moved].map(p=>[ids.get(p),p]).filter(([id])=>id!==undefined)
    const listed=[...moved].flatMap(p=>{ const id=ids.get(parentOf(p)); return id===undefined ? [] : [[id,p]] })
    const below=[...moved].flatMap(p=>{
      const out=[]
      for (let d=parentOf(p);;d=parentOf(d)) { const id=ids.get(d); if (id!==undefined) out.push([id,p]); if (!d) return out }
    })
    return {moved,changed,rivals,asked,listed,below}
  })()
  // What git does not track and was asked for: there now as it was then, or not there now as it was not then.
  const elsewhere=new Map(), outsideGit=n=>{
    if (!elsewhere.has(n)) elsewhere.set(n,[...setOf(n)].map(id=>[id,record.paths[id]]).filter(([,p])=>!names.has(p)))
    return elsewhere.get(n)
  }
  const judge=(config,test,sha,since)=>{
    const row=record.rows[config]?.[test]
    if (!row || row.sha!==sha || row.blind || row.c===undefined) return undefined
    // It can change what stands in a file on this disk without a change of the file in git.
    if (since.changed.some(f=>/(?:^|\/)\.gitattributes$/.test(f))) return undefined
    const f=facts(since), hit=(kind,list)=>{ const set=setOf(row[kind]); return set && list.find(([id])=>set.has(id))?.[1] }
    const opened=hit('c',f.changed)
    if (opened) return 'it opens '+opened
    const rival=hit('c',f.rivals)
    if (rival) return 'a new file beside '+rival+', which it opens'
    const name=hit('l',f.listed) ?? hit('r',f.below)
    if (name) return 'it lists the folder of '+name
    const asked=hit('a',f.asked)
    if (asked) return 'it asks whether '+asked+' is there'
    if (row.a!==undefined) {
      const was=setOf(row.p) ?? new Set(), other=outsideGit(row.a).find(([id,p])=>!f.moved.has(p) && there(p)!==was.has(id))
      if (other) return 'it asks whether '+other[1]+' is there'
    }
    return ''
  }
  judge.blind=(config,test,sha)=>{ const row=record.rows[config]?.[test]; return row?.sha===sha ? row.blind ?? '' : 'no record of its reads' }
  return judge
}
