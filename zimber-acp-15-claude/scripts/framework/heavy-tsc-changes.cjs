'use strict'
// Early diagnostics for the changed app files. The full Next check still owns
// all inputs, including consumers, generated routes and project diagnostics.
const { execFileSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { createRequire } = require('node:module')
const { join } = require('node:path')

function roots(cwd, base = 'refs/heads/dev') {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024
  }).split('\0').filter(Boolean)
  // Match the project's tsconfig boundaries and Next's test exclusion.
  const changed = git('diff', '--no-renames', '--name-only', '--diff-filter=AMT', '-z', base + '...HEAD', '--')
    .filter(name => /^(?:src\/.*|[^/]+)\.tsx?$/.test(name) &&
      !/(?:^|\/)__(?:tests|mocks)__\/|[./](?:spec|test)\.[^/]+$/.test(name))
  const ambient = git('ls-files', '-z', '--', 'src/*.d.ts', ':(top,glob)*.d.ts')
  if (existsSync(join(cwd, 'next-env.d.ts'))) ambient.push('next-env.d.ts')
  return { changed, ambient }
}

function preflight(cwd, { changed, ambient } = roots(cwd)) {
  const start = performance.now()
  if (!changed.length) return { inputs: 0, checks: 0, durationMs: 0 }
  const ts = createRequire(join(cwd, 'package.json'))('typescript')
  const config = ts.readConfigFile(join(cwd, 'tsconfig.json'), ts.sys.readFile)
  if (config.error) throw Error(ts.formatDiagnostic(config.error, ts.createCompilerHost({})))
  const { options, fileNames, errors } = ts.parseJsonConfigFileContent({
    ...config.config, files: [...new Set([...ambient, ...changed])], include: []
  }, ts.sys, cwd)
  const program = ts.createProgram(fileNames, { ...options, noEmit: true })
  for (const name of changed) {
    const file = program.getSourceFile(join(cwd, name))
    if (!file) throw Error('Missing changed TypeScript input ' + name)
    errors.push(...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file))
  }
  if (errors.length) throw Error(ts.formatDiagnostics(errors, ts.createCompilerHost(options)))
  return { inputs: changed.length, files: program.getSourceFiles().length, checks: changed.length,
    durationMs: Math.round(performance.now() - start), rss: process.memoryUsage().rss }
}

if (require.main === module) {
  try { console.log('[types-preflight]', JSON.stringify(preflight(process.cwd()))) }
  catch (error) { console.error('[types-preflight]', error.message); process.exitCode = 1 }
}
module.exports = { roots, preflight }
