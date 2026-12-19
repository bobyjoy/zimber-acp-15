'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = require('node:fs')
const { preflight, roots } = require('./heavy-tsc-changes.cjs')

test('preflight checks changed roots with imported types and leaves project checking to Next', t => {
  const cwd = mkdtempSync(join(__dirname, '.ts-preflight-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=.git/no-hooks', '-c', 'commit.gpgsign=false', ...args], { cwd, windowsHide: true })
  const put = (name, body) => writeFileSync(join(cwd, name), body)
  const commit = () => { git('add', '--', 'src', 'tsconfig.json'); git('commit', '-qm', 'inputs') }
  git('init', '-q', '-b', 'dev')
  mkdirSync(join(cwd, 'src'))
  put('tsconfig.json', JSON.stringify({ compilerOptions: { types: [], strict: true, skipLibCheck: true } }))
  put('src/datum.ts', 'export const item = {}')
  put('src/old.ts', 'const stale: number = "bad"')
  commit()
  git('switch', '-qc', 'feature')
  assert.equal(preflight(cwd).inputs, 0)
  put('src/changed.ts', 'import {item} from "./datum"; export const x = item.left')
  put('src/ignored.test.ts', 'export const old: number = "bad"')
  commit()
  assert.deepEqual(roots(cwd).changed, ['src/changed.ts'])
  assert.throws(() => preflight(cwd), /TS2339.*left/)
  put('src/changed.ts', 'import {item} from "./datum"; export const x = item')
  commit()
  assert.equal(preflight(cwd).checks, 1)
})

// Type errors (TS2345, TS1501) in a changed test once surfaced only in the whole tsc after its queue.
test('--tests checks changed typed tests that tsconfig includes; the app-only path is unchanged', t => {
  const cwd = mkdtempSync(join(__dirname, '.ts-preflight-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=.git/no-hooks', '-c', 'commit.gpgsign=false', ...args], { cwd, windowsHide: true })
  const put = (name, body) => writeFileSync(join(cwd, name), body)
  const commit = () => { git('add', '--', 'src', 'scripts', 'tsconfig.json'); git('commit', '-qm', 'inputs') }
  git('init', '-q', '-b', 'dev')
  for (const dir of ['src', 'src/__tests__', 'scripts']) mkdirSync(join(cwd, dir))
  put('tsconfig.json', JSON.stringify({ compilerOptions: { types: [], strict: true, skipLibCheck: true, target: 'es2017' },
    include: ['**/*.ts'], exclude: ['scripts'] }))
  put('src/take.ts', 'export const take = (n: number) => n')
  put('scripts/keep.ts', '')
  commit()
  git('switch', '-qc', 'feature')
  put('src/app.ts', 'import {take} from "./take"; export const y = take(1)')
  put('src/take.test.ts', 'import {take} from "./take"; export const x = take("one")')
  put('src/__tests__/flags.ts', 'export const r = /a/d')
  put('scripts/outside.test.ts', 'export const n: number = "bad"')
  commit()
  // without --tests: the app file only, as before
  assert.deepEqual(roots(cwd).changed, ['src/app.ts'])
  assert.equal(preflight(cwd).checks, 1)
  // with --tests: each changed test's error fails early; a test tsconfig excludes is never checked
  const withTests = () => preflight(cwd, roots(cwd, undefined, { tests: true }))
  assert.throws(withTests, error => /take\.test\.ts.*TS2345/.test(error.message) &&
    /flags\.ts.*TS1501/.test(error.message) && !/outside\.test\.ts/.test(error.message))
  put('src/take.test.ts', 'import {take} from "./take"; export const x = take(1)')
  put('src/__tests__/flags.ts', 'export const r = /a/g')
  commit()
  assert.equal(withTests().checks, 3)
})
