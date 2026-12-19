'use strict'
// Early diagnostics for the changed app files. The full Next check still owns
// all inputs, including consumers, generated routes and project diagnostics.
// --tests also checks the changed typed tests that
// tsconfig.json includes; the landing build preflight stays app-only (Next
// excludes tests).
const { execFileSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { createRequire } = require('node:module')
const { join, resolve } = require('node:path')

const TEST = /(?:^|\/)__(?:tests|mocks)__\/|[./](?:spec|test)\.[^/]+$/
const TYPED_TEST = /(?:(?:^|\/)__tests__\/.*|[./](?:spec|test))\.tsx?$/

function roots(cwd, base = 'refs/heads/dev', { tests = false } = {}) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024
  }).split('\0').filter(Boolean)
  // Match the project's tsconfig boundaries and Next's test exclusion.
  const diff = git('diff', '--no-renames', '--name-only', '--diff-filter=AMT', '-z', base + '...HEAD', '--')
  const changed = diff.filter(name => /^(?:src\/.*|[^/]+)\.tsx?$/.test(name) && !TEST.test(name))
  const ambient = git('ls-files', '-z', '--', 'src/*.d.ts', ':(top,glob)*.d.ts')
  if (existsSync(join(cwd, 'next-env.d.ts'))) ambient.push('next-env.d.ts')
  // Candidates only: preflight keeps those the project's tsconfig includes.
  return tests ? { changed, ambient, tests: diff.filter(name => TYPED_TEST.test(name)) } : { changed, ambient }
}

function preflight(cwd, { changed, ambient, tests } = roots(cwd)) {
  const start = performance.now()
  if (!changed.length && !tests?.length) return { inputs: 0, checks: 0, durationMs: 0 }
  const ts = createRequire(join(cwd, 'package.json'))('typescript')
  const config = ts.readConfigFile(join(cwd, 'tsconfig.json'), ts.sys.readFile)
  if (config.error) throw Error(ts.formatDiagnostic(config.error, ts.createCompilerHost({})))
  if (tests?.length) {
    const key = name => {
      const slashed = resolve(cwd, name).replaceAll('\\', '/')
      return ts.sys.useCaseSensitiveFileNames ? slashed : slashed.toLowerCase()
    }
    const project = new Set(ts.parseJsonConfigFileContent(config.config, ts.sys, cwd).fileNames.map(key))
    changed = [...changed, ...tests.filter(name => project.has(key(name)))]
    if (!changed.length) return { inputs: 0, checks: 0, durationMs: Math.round(performance.now() - start) }
  }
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
  const args = process.argv.slice(2)
  try {
    if (args.some(arg => arg !== '--tests')) throw Error('usage: node scripts/framework/heavy-tsc-changes.cjs [--tests]')
    const cwd = process.cwd()
    console.log('[types-preflight]', JSON.stringify(preflight(cwd, roots(cwd, undefined, { tests: args.includes('--tests') }))))
  }
  catch (error) { console.error('[types-preflight]', error.message); process.exitCode = 1 }
}
module.exports = { roots, preflight }
