'use strict'
// Replay the Next 16.1.6 App Router type-checking stage in a fresh Node process.
// Resolve everything against the lane working directory, including next.config.ts.
const { createRequire } = require('node:module')
const { join, posix } = require('node:path')
const { statSync } = require('node:fs')
const { PerformanceObserver } = require('node:perf_hooks')
const { setImmediate } = require('node:timers/promises')
const dir = process.cwd()
const local = createRequire(join(dir, 'package.json'))

// Next reports no diagnostics from these files (runTypeCheck's regexIgnoredFile).
const TEST_FILE = /[\\/]__(?:tests|mocks)__[\\/]|(?<=[\\/.])(?:spec|test)\.[^\\/]+$/
// --part k/n: the whole run's root files, each owned by one part. Part 1 owns
// every file whose diagnostics Next reports; tests follow in path order over
// parts 2..n. Files that write the global scope (declarations, scripts, global
// or module augmentations, reference directives) join every part, and part 1
// also reads the first test importing each module no other root brings in, so
// no reported file loses a declaration the whole program would apply to it.
function splitRoots(ts, rootNames, n, options = {}, read = ts.sys.readFile) {
  const from = (options.baseUrl ?? options.pathsBasePath ?? options.dir ?? '').replaceAll('\\', '/')
  const base = name => name.replace(/\.(?:d\.)?[cm]?[jt]sx?$/, '').replace(/\/index$/, '')
  const bases = new Set(rootNames.map(base))
  function target(file, spec) {
    for (const [key, [to] = []] of Object.entries(options.paths ?? {})) {
      if (to && (key.endsWith('*') ? spec.startsWith(key.slice(0, -1)) : spec === key))
        return base(posix.join(from, to.replace('*', spec.slice(key.length - 1))))
    }
    return /^\.\.?(?:\/|$)/.test(spec) ? base(posix.join(posix.dirname(file), spec)) : spec
  }
  const owned = Array.from({ length: n }, () => []), shared = new Set(), first = new Set()
  const tests = new Map(), reached = new Set()
  for (const name of rootNames) {
    const text = read(name) ?? ''
    const info = ts.preProcessFile(text, true, true)
    if (/\.d\.[cm]?ts$/.test(name) || info.referencedFiles.length || info.typeReferenceDirectives.length ||
        info.libReferenceDirectives.length || /\bdeclare\s+(?:global\b|module\s*['"])/.test(text) ||
        !/^[ \t]*(?:import|export)\b/m.test(text)) shared.add(name)
    const keys = info.importedFiles.map(f => target(name, f.fileName))
    if (TEST_FILE.test(name)) tests.set(name, keys)
    else { owned[0].push(name); for (const key of keys) reached.add(key) }
  }
  ;[...tests.keys()].sort().forEach((name, i, all) => {
    owned[1 + Math.floor(i * (n - 1) / all.length)].push(name)
    for (const key of tests.get(name)) if (!reached.has(key) && !bases.has(key)) { reached.add(key); first.add(name) }
  })
  return owned.map((own, i) => {
    const roots = new Set([...own, ...shared, ...(i ? [] : first)])
    return { owned: own, roots: rootNames.filter(name => roots.has(name)) }
  })
}

// Next 16.1.6 calls program.emit() *before* getPreEmitDiagnostics(). With
// noEmit, that saves the pending file list, never the checked diagnostics.
// Run Next's checker with the lane compiler and keep its real builder so we
// can flush the completed state. No edits to installed modules or cache data.
// A part replaces only the root files Next hands to the compiler, and keeps
// its own build info beside the whole check's.
async function checkProject(ts, options, part) {
  const { runTypeCheck } = local('next/dist/lib/typescript/runTypeCheck')
  const { dir, distDir, tsconfigPath, cacheDir, hasAppDir, isolatedDevBuild, appDir, pagesDir } = options
  let builder, split, all
  const select = (rootNames, compilerOptions) => {
    if (!part) return rootNames
    all = rootNames.length
    split = splitRoots(ts, rootNames, part.n, { dir, ...compilerOptions })[part.k - 1]
    if (!split.owned.length) throw Error('Part ' + part.k + '/' + part.n + ' owns no root files')
    return split.roots
  }
  const info = o => part && o.tsBuildInfoFile ? { ...o, tsBuildInfoFile: o.tsBuildInfoFile + '.part' + part.k + 'of' + part.n } : o
  const compiler = { ...ts, createIncrementalProgram(args) {
    builder = ts.createIncrementalProgram({ ...args, rootNames: select(args.rootNames, args.options), options: info(args.options) })
    return builder
  }, createProgram(rootNames, compilerOptions, ...rest) {
    if (!Array.isArray(rootNames)) return ts.createProgram({ ...rootNames, rootNames: select(rootNames.rootNames, rootNames.options) })
    return ts.createProgram(select(rootNames, compilerOptions), compilerOptions, ...rest)
  } }
  const start = performance.now()
  let gcMs = 0, gcCount = 0, result
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) { gcMs += entry.duration; gcCount++ }
  })
  observer.observe({entryTypes: ['gc']})
  ts.performance.enable()
  try {
    result = await runTypeCheck(compiler, dir, distDir, join(dir, tsconfigPath || 'tsconfig.json'),
      cacheDir, hasAppDir, isolatedDevBuild, { app: appDir, pages: pagesDir })
    if (result.incremental) {
      if (!builder?.getCompilerOptions().noEmit) throw Error('Expected Next noEmit builder')
      const saved = builder.emit()
      if (saved.diagnostics.length) throw Error(ts.formatDiagnostics(saved.diagnostics, ts.createCompilerHost({})))
    }
    // Next counts the whole root list. A part reports what its own program read.
    if (part && split) result = { ...result, inputFilesCount: split.roots.length, part: part.k + '/' + part.n,
      partOwned: split.owned.length, allInputs: all }
    return result
  } finally {
    const durationMs = Math.round(performance.now() - start)
    const stagesMs = {}
    ts.performance.forEachMeasure((name, ms) => { stagesMs[name] = Math.round(ms) })
    const checks = ts.performance.getCount('beforeCheck')
    ts.performance.disable()
    // GC entries are delivered after synchronous compiler work returns.
    await setImmediate()
    await setImmediate()
    observer.disconnect()
    // The heap still holds the checked program here: heapUsed is the floor for a
    // heap cap, maxRss minus heapLimit the non-heap part of a capped run.
    const { heap_size_limit, used_heap_size } = require('node:v8').getHeapStatistics()
    console.log('[types-diagnostics]', JSON.stringify({ durationMs, checks, inputs: result?.inputFilesCount,
      files: result?.totalFilesCount, stagesMs, gcMs: Math.round(gcMs), gcCount, rss: process.memoryUsage().rss,
      maxRss: process.resourceUsage().maxRSS * 1024, heapLimit: heap_size_limit, heapUsed: used_heap_size }))
  }
}

async function verify(args = process.argv.slice(2)) {
  const split = args.length === 2 && args[0] === '--part' && /^([1-9])\/([2-9])$/.exec(args[1])
  if (args.length && !(split && +split[1] <= +split[2])) throw Error('Usage: next-16-typecheck.cjs [--part k/n]')
  const part = split && { k: +split[1], n: +split[2] }
  process.env.NODE_ENV = 'production' // Next CLI's local build mode
  const { PHASE_PRODUCTION_BUILD } = local('next/constants')
  const { default: loadConfig } = local('next/dist/server/config')
  const { findPagesDir } = local('next/dist/lib/find-pages-dir')
  const { verifyTypeScriptSetup } = local('next/dist/lib/verify-typescript-setup')
  const config = await loadConfig(PHASE_PRODUCTION_BUILD, dir, { silent: false, reactProductionProfiling: false, debugPrerender: false })
  const { appDir, pagesDir } = findPagesDir(dir)
  const { distDir } = config
  const options = {
    dir, distDir, cacheDir: join(dir, distDir, 'cache'),
    tsconfigPath: config.typescript.tsconfigPath,
    typeCheckPreflight: true,
    disableStaticImages: config.images.disableStaticImages,
    hasAppDir: Boolean(appDir), hasPagesDir: Boolean(pagesDir),
    isolatedDevBuild: config.experimental.isolatedDevBuild,
    appDir, pagesDir
  }
  console.log(JSON.stringify({next:local('next/package.json').version,ignoreBuildErrors:config.typescript.ignoreBuildErrors,...options}))
  if (config.typescript.ignoreBuildErrors || appDir !== join(dir,'src','app') || distDir !== '.next') throw Error('Unexpected app build settings')
  for (const name of ['types/validator.ts','types/routes.d.ts']) console.log(name,statSync(join(dir,distDir,name)).size,'bytes')
  // Split Next's setup and check calls only on the verified version. A
  // framework change always falls back to the original, complete checker.
  let check
  if (local('next/package.json').version === '16.1.6' && local('typescript/package.json').version === '5.9.3') {
    const { version } = await verifyTypeScriptSetup({ ...options, typeCheckPreflight: false })
    const ts = local('typescript')
    if (version !== ts.version) throw Error('Unexpected TypeScript setup')
    check = { version, result: await checkProject(ts, options, part) }
  } else if (part) throw Error('A part check needs the verified Next 16.1.6 and TypeScript 5.9.3')
  else check = await verifyTypeScriptSetup(options)
  console.log(JSON.stringify(check))
  if (!(check.result?.inputFilesCount > 0) || !(check.result.totalFilesCount >= check.result.inputFilesCount)) throw Error('Next type check missing input files')
}
if (require.main === module) verify().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { checkProject, splitRoots, TEST_FILE }
