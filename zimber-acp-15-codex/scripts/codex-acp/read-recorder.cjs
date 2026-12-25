// read-recorder.cjs: what a vitest test file really opened under the tree, for landing-carry.mjs.
// Loaded into every node program of a landing group through NODE_OPTIONS; it wakes only in a vitest worker process (one per test file), takes its
// own settings out of the environment there, so that no program a test starts sees them, and wraps node:fs before anything else has loaded it.
// Written to LANDING_READS_DIR, one text file per worker, a line per new fact, KIND TAB PATH (relative to the tree, forward slashes):
//   f a test file of this worker    c opened or imported    l listed    r listed with everything below    a asked for (exists, stat)
//   w written, made or moved here   o opened outside the tree    b why this worker cannot be judged by its reads    E a test file has ended
// A worker with two test files (no isolation) writes one file with two f lines: its reads count for both. Lines after E are reads of a promise
// that nobody waited for; they are written at once, because vitest ends a worker by force. A file without a last E proves nothing.
// Not seen from here, so the worker says b: a program or a thread that the test starts, a native module (.node) other than sharp, node:wasi, node:sqlite.
// Written for Vitest 4 and Node 22.15 or later. With older ones no worker leaves a record, and each test file is judged by its text.
// Nothing here may change a test: a fault of the recorder costs the record (b, or no last E), never the test.
'use strict'
const {isMainThread}=require('node:worker_threads')
const dir=process.env.LANDING_READS_DIR, tree=process.env.LANDING_READS_TREE
if (dir && tree && isMainThread && /[\\/]vitest[\\/]dist[\\/]workers[\\/]\w+\.js$/.test(process.argv[1] ?? '')) {
  try { install() } catch { /* no record of this worker: its test file is judged by its text, as without the recorder */ }
}

function install() {
  const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), Module=require('node:module'), child=require('node:child_process')
  const threads=require('node:worker_threads'), {fileURLToPath}=require('node:url')
  if (process.env.LANDING_READS_OPTIONS) process.env.NODE_OPTIONS=process.env.LANDING_READS_OPTIONS; else delete process.env.NODE_OPTIONS
  for (const key of ['LANDING_READS_DIR','LANDING_READS_TREE','LANDING_READS_OPTIONS']) delete process.env[key]

  // ---- the file ----
  const {writeSync}=fs, fd=fs.openSync(path.join(dir,process.pid+'-'+Date.now().toString(36)+'.txt'),'a')
  let lines=[], ended=false
  const flush=()=>{
    if (!lines.length) return
    const text=lines.join('\n')+'\n'
    lines=[]
    try { writeSync(fd,text) } catch { /* a full disk: without its last E the file proves nothing */ }
  }
  const say=(kind,what)=>{ lines.push(kind+'\t'+what); if (ended || lines.length>=512) flush() }
  const once=new Set(), blind=why=>{ if (!once.has(why)) { once.add(why); say('b',why) } }
  process.on('exit',flush)

  // ---- a path ----
  const fold=s=>process.platform==='win32' ? s.toLowerCase() : s, folder=p=>fold(path.resolve(p))+path.sep
  const root=folder(tree), rootLength=root.length, quiet=[os.tmpdir(),path.dirname(process.execPath),process.env.SystemRoot].filter(Boolean).map(folder)
  try { quiet.push(folder(fs.realpathSync.native(os.tmpdir()))) } catch { /* no temp folder */ }
  const MODULES=path.sep+'node_modules'+path.sep
  // A path goes through here once per kind; the raw string is remembered, because a walk asks for the same ones again and again.
  const seen={}
  for (const kind of 'clrawo') seen[kind]=new Set()
  function note(kind,raw) {
    let p=raw
    if (typeof p!=='string') {
      if (p===undefined || p===null || typeof p==='number') return
      try { p=p instanceof Uint8Array ? Buffer.from(p).toString() : fileURLToPath(p) } catch { return } // node itself refuses it
    }
    const known=seen[kind], absolute=/^[a-z]:|^\//i.test(p)
    if (absolute && known.has(p)) return
    const full=path.resolve(p.startsWith('\\\\?\\') ? p.slice(4) : p)
    if (absolute) known.add(p)
    const key=fold(full)
    if ((key+path.sep).includes(MODULES) || known.has(key+'|')) return
    known.add(key+'|')
    if ((key+path.sep).startsWith(root)) return say(kind,full.slice(rootLength).replaceAll('\\','/'))
    if ((kind==='c' || kind==='l' || kind==='r') && !quiet.some(q=>(key+path.sep).startsWith(q))) say('o',full.replaceAll('\\','/'))
  }

  // ---- node:fs ----
  // The copy keeps the name, the length and what hangs on the function (realpathSync.native, the promisify versions).
  function wrap(home,name,before,after) {
    const own=home[name]
    if (typeof own!=='function') return
    const copy={[name](...args) {
      try { before(args) } catch (error) { blind('the recorder failed at '+name+': '+error?.message) }
      return after ? after(Reflect.apply(own,this,args),args) : Reflect.apply(own,this,args)
    }}[name]
    for (const key of Reflect.ownKeys(own)) if (key!=='prototype') Object.defineProperty(copy,key,Object.getOwnPropertyDescriptor(own,key))
    home[name]=copy
  }
  // The answer of a function with a callback, seen before the callback gets it.
  const calling=(args,look)=>{
    const last=args.length-1, back=args[last]
    if (typeof back==='function') args[last]=function (...answer) { return Reflect.apply(back,this,look(...answer)) }
  }
  const both=(names,before)=>{ for (const name of names) { wrap(fs,name,before); wrap(fs,name+'Sync',before); wrap(fs.promises,name,before) } }
  const first=kind=>args=>note(kind,args[0])
  const writes=flags=>typeof flags==='string' ? /[wa+]/.test(flags) : typeof flags==='number' && (flags&3)!==0
  both(['readFile','readlink'],first('c'))
  wrap(process,'loadEnvFile',args=>note('c',args[0] ?? '.env'))
  wrap(fs,'openAsBlob',first('c'))
  const opening=args=>{
    const flags=args[1]
    if (!writes(flags)) return note('c',args[0])
    typeof flags==='string' && flags[0]==='w' ? note('w',args[0]) : start(args[0])
    if (typeof flags!=='string' || !/^[wa]x?s?$/.test(flags)) note('c',args[0])
  }
  both(['open'],opening)
  wrap(fs,'createReadStream',first('c'))
  wrap(fs,'createWriteStream',first('w'))
  both(['writeFile'],first('w'))
  // Only what it made itself is the test's own: never a file or folder that was there before, nor the folder a new one stands in.
  const {existsSync,statSync}=fs, start=p=>{ try { if (!existsSync(p)) note('w',p) } catch { /* node refuses the path */ } }
  both(['appendFile'],args=>start(args[0]))
  const fresh=made=>{ note('w',made); return made }, nothing=()=>{}
  const folderMade=(made,args)=>{ note('w',args[1]?.recursive ? made : args[0]); return made }
  wrap(fs,'mkdtempSync',nothing,fresh)
  wrap(fs,'mkdtemp',args=>calling(args,(error,made)=>[error,fresh(made)]))
  wrap(fs.promises,'mkdtemp',nothing,answer=>answer.then(fresh))
  wrap(fs,'mkdirSync',nothing,folderMade)
  wrap(fs,'mkdir',args=>{ const asked=[...args]; calling(args,(error,made)=>[error,error ? made : folderMade(made,asked)]) })
  wrap(fs.promises,'mkdir',nothing,(answer,args)=>answer.then(made=>folderMade(made,args)))
  both(['copyFile'],args=>{ note('c',args[0]); note('w',args[1]) })
  both(['rename'],args=>{ note('c',args[0]); note('w',args[0]); note('w',args[1]) })
  // A copy of a folder, a link into the tree: what is read through them is not seen file by file.
  both(['cp'],args=>{ note('w',args[1]); inside(args[0]) && blind('copies '+shown(args[0])) })
  both(['symlink','link'],args=>{ note('w',args[1]); inside(args[0]) && blind('links to '+shown(args[0])) })
  both(['watch','watchFile'],args=>inside(args[0]) && blind('watches '+shown(args[0])))
  const shown=p=>{ try { return path.relative(tree,path.resolve(typeof p==='string' ? p : fileURLToPath(p))).replaceAll('\\','/') || 'the tree' } catch { return 'a path' } }
  const inside=p=>{ try { const key=fold(path.resolve(typeof p==='string' ? p : fileURLToPath(p)))+path.sep; return key.startsWith(root) && !key.includes(MODULES) } catch { return true } }
  const listing=args=>note(args[1]?.recursive ? 'r' : 'l',args[0])
  both(['readdir','opendir'],listing)
  // glob reads the folders below its cwd through node's own inner calls.
  const globbing=args=>[].concat(args[0]).every(p=>typeof p==='string' && !/^[a-z]:|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(p)) ?
    note('r',args[1]?.cwd ?? process.cwd()) : blind('globs outside its folder')
  both(['glob'],globbing)
  both(['access','realpath'],first('a'))
  wrap(fs,'exists',first('a')); wrap(fs,'existsSync',first('a'))
  if (typeof fs.realpathSync.native==='function') wrap(fs.realpathSync,'native',first('a'))
  if (typeof fs.realpath.native==='function') wrap(fs.realpath,'native',first('a'))

  // stat says that a path is there; its size and times say what is in it. So the first look at one of those counts as opened.
  const TOLD=['size','blocks','mtimeMs','ctimeMs','mtimeNs','ctimeNs']
  const watched=(stats,p)=>{
    if (!stats || typeof stats!=='object' || !inside(p)) return stats
    const kind=stats.isDirectory() ? 'l' : 'c' // a folder's time changes with the names in it
    for (const key of TOLD) {
      const value=stats[key]
      if (value===undefined) continue
      Object.defineProperty(stats,key,{configurable:true,enumerable:true,get() { note(kind,p); return value },
        set(next) { Object.defineProperty(stats,key,{configurable:true,enumerable:true,writable:true,value:next}) }})
    }
    return stats
  }
  // A relative path means the folder of this moment, also when the size is asked for later.
  const fixed=p=>typeof p==='string' ? path.resolve(p) : p
  for (const name of ['stat','lstat']) {
    wrap(fs,name+'Sync',first('a'),(stats,args)=>watched(stats,fixed(args[0])))
    wrap(fs,name,args=>{
      note('a',args[0])
      const p=fixed(args[0])
      calling(args,(error,stats)=>[error,watched(stats,p)])
    })
    wrap(fs.promises,name,first('a'),(answer,args)=>{ const p=fixed(args[0]); return answer.then(stats=>watched(stats,p)) })
  }

  // ---- what cannot be seen from here ----
  const program=file=>'runs a program ('+path.basename(String(file ?? '')).slice(0,60)+')'
  const {ChildProcess}=child
  wrap(ChildProcess.prototype,'spawn',args=>blind(program(args[0]?.file)))
  wrap(child,'spawnSync',args=>blind(program(args[0])))
  wrap(child,'execFileSync',args=>blind(program(args[0])))
  wrap(child,'execSync',args=>blind(program(/^\s*"?([^"\s]+)/.exec(String(args[0]))?.[1])))
  threads.Worker=class Worker extends threads.Worker {
    constructor(...args) { blind('starts a thread'); super(...args) }
  }
  // sharp hangs below many modules of the app, and most tests never call it (measured: 7 of 19 test files were blind for it alone). It takes its paths through three
  // doors, in one object. What it could open besides (the links of an SVG file, the fonts of a setting) makes the worker blind; an SVG text has no such links.
  const PICTURE=/\.(?:png|jpe?g|webp|avif|gif|tiff?|hei[cf]|icc|icm)$/i
  const isFile=p=>{ try { return Boolean(statSync(p,{throwIfNoEntry:false})?.isFile()) } catch { return false } }
  const pictures=(value,key='',depth=0)=>{
    if (typeof value==='string') {
      if (key==='fileOut') { if (value) note('w',value) }
      else if (value && (key==='file' || value.length<1024 && isFile(value))) { note('c',value); PICTURE.test(value) || blind('sharp opens '+shown(value)) }
    } else if (value && typeof value==='object' && !ArrayBuffer.isView(value) && depth<6) for (const k of Object.keys(value)) pictures(value[k],k,depth+1)
  }
  wrap(process,'dlopen',args=>{
    if (!/^sharp-[\w.-]+\.node$/.test(path.basename(String(args[1])))) blind('loads a native module ('+path.basename(String(args[1])).slice(0,60)+')')
  },(answer,args)=>{
    if (/^sharp-[\w.-]+\.node$/.test(path.basename(String(args[1])))) for (const door of ['metadata','stats','pipeline']) {
      if (typeof args[0].exports[door]!=='function') blind('a sharp without '+door)
      wrap(args[0].exports,door,([options])=>{
        if (process.env.FONTCONFIG_FILE || process.env.FONTCONFIG_PATH) blind('sharp with fonts of a setting')
        pictures(options)
      })
    }
    return answer
  })
  Module.syncBuiltinESMExports()

  // ---- the modules ----
  // vitest reads an imported file in its main process and hands it over; the worker keeps a map of all it got. What node itself loads (require(),
  // an import() made inside new Function) passes the resolve hook.
  Module.registerHooks({resolve(name,context,next) {
    const found=next(name,context)
    if (found.url?.startsWith('file:')) note('c',new URL(found.url))
    return found
  }})
  const files=new Set(), modules=new Set()
  const look=()=>{
    const state=globalThis.__vitest_worker__
    for (const file of state?.ctx?.files ?? []) if (!files.has(file.filepath)) { files.add(file.filepath); say('f',shown(file.filepath)) }
    if (!state?.evaluatedModules?.idToModuleMap) return blind('vitest shows no list of its modules')
    for (const [id,module] of state.evaluatedModules.idToModuleMap) if (!modules.has(id)) {
      modules.add(id)
      const file=(module.file || id).replace(/[?#].*$/,'').replace(/^file:\/\/\/?(?=[a-z]:)/i,'').replace(/^\/@fs\/(?=[a-z]:)/i,'')
      if (/^(?:[a-z]:)?[\\/]/i.test(file) && !file.startsWith('/@')) note('c',file)
    }
  }
  const {send,moduleLoadList}=process
  process.send=function (message,...rest) {
    if (message?.__vitest_worker_response__ && message.type==='testfileFinished') try {
      const own=moduleLoadList.find(name=>/^NativeModule (?:wasi|sqlite)$/.test(name))
      if (own) blind('uses node:'+own.slice(13))
      look()
      say('E','')
      flush()
      ended=true
    } catch { /* without an E there is no record */ }
    return Reflect.apply(send,this,[message,...rest])
  }
}
