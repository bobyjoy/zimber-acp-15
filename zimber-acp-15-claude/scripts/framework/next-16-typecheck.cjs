'use strict'
// Replay the Next 16.1.6 App Router type-checking stage in a fresh Node process.
// Resolve everything against the lane working directory, including next.config.ts.
const { createRequire } = require('node:module')
const { join } = require('node:path')
const { statSync } = require('node:fs')
const { PerformanceObserver } = require('node:perf_hooks')
const { setImmediate } = require('node:timers/promises')
const dir = process.cwd()
const local = createRequire(join(dir, 'package.json'))

// Next 16.1.6 calls program.emit() *before* getPreEmitDiagnostics(). With
// noEmit, that saves the pending file list, never the checked diagnostics.
// Run Next's checker with the lane compiler and keep its real builder so we
// can flush the completed state. No edits to installed modules or cache data.
async function checkProject(ts, options) {
  const { runTypeCheck } = local('next/dist/lib/typescript/runTypeCheck')
  const { dir, distDir, tsconfigPath, cacheDir, hasAppDir, isolatedDevBuild, appDir, pagesDir } = options
  let builder
  const compiler = { ...ts, createIncrementalProgram(...args) {
    builder = ts.createIncrementalProgram(...args)
    return builder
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
    console.log('[types-diagnostics]', JSON.stringify({ durationMs, checks, inputs: result?.inputFilesCount,
      files: result?.totalFilesCount, stagesMs, gcMs: Math.round(gcMs), gcCount, rss: process.memoryUsage().rss }))
  }
}

async function verify() {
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
    check = { version, result: await checkProject(ts, options) }
  } else check = await verifyTypeScriptSetup(options)
  console.log(JSON.stringify(check))
  if (!(check.result?.inputFilesCount > 0) || !(check.result.totalFilesCount >= check.result.inputFilesCount)) throw Error('Next type check missing input files')
}
if (require.main === module) verify().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { checkProject }
