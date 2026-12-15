'use strict'
// Replay the Next 16.1.6 App Router type-checking stage in a fresh Node process.
// Resolve everything against the lane working directory, including next.config.ts.
const { createRequire } = require('node:module')
const { join } = require('node:path')
const { statSync } = require('node:fs')
const dir = process.cwd()
const local = createRequire(join(dir, 'package.json'))
process.env.NODE_ENV = 'production' // Next CLI's local build mode
async function verify() {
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
  const check = await verifyTypeScriptSetup(options)
  console.log(JSON.stringify(check))
  if (!(check.result?.inputFilesCount > 0) || !(check.result.totalFilesCount >= check.result.inputFilesCount)) throw Error('Next type check missing input files')
}
verify().catch(error => { console.error(error); process.exitCode = 1 })
