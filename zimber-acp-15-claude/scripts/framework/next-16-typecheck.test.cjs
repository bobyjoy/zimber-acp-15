'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { join, dirname } = require('node:path')
const { tmpdir } = require('node:os')
const { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } = require('node:fs')
// next and typescript are the adopting project's own packages; without them there is nothing to check.
let ts, checkProject
try {
  ts = require('typescript')
  require.resolve('next/dist/lib/typescript/runTypeCheck')
  ;({ checkProject } = require('./next-16-typecheck.cjs'))
} catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error }
const skip = !checkProject && 'next and typescript are not installed'
if (skip) { test('next-16 type check', { skip }, () => {}); return }

test('real Next check persists semantic results and invalidates a consumer after a dependency changes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'next-ts-cache-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (name, body) => writeFileSync(join(dir, name), body)
  const opts = { dir, distDir: '.next', cacheDir: dir, hasAppDir: true, isolatedDevBuild: true }
  const check = () => checkProject(ts, opts)
  const pending = () => JSON.parse(readFileSync(join(dir, '.tsbuildinfo'))).changeFileSet?.length ?? 0
  put('tsconfig.json', JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, incremental: true, types: [], lib: ['es2017'], skipLibCheck: true },
    include: ['*.ts']
  }))
  put('item.ts', 'export const item = {left: 42}')
  put('consumer.ts', 'import {item} from "./item"; export const left: number = item.left')
  const legacy = await runTypeCheck(ts, dir, '.next', join(dir, 'tsconfig.json'), dir, true, true)
  assert.equal(legacy.inputFilesCount, 2)
  assert.equal(pending(), legacy.totalFilesCount)
  assert.deepEqual(await check(), legacy)
  assert.equal(pending(), 0)
  assert.deepEqual(await check(), legacy)
  put('item.ts', 'export const item = {}')
  await assert.rejects(check, /left/)
  put('item.ts', 'export const item = {left: 99}')
  assert.deepEqual(await check(), legacy)
  assert.equal(pending(), 0)
})

const { splitRoots, TEST_FILE } = require('./next-16-typecheck.cjs')
const repo = join(__dirname, '..', '..')
test('parts of the real app config own every root file exactly once, with Next’s own test rule', t => {
  const source = readFileSync(require.resolve('next/dist/lib/typescript/runTypeCheck'), 'utf8')
  const next = [String.raw`[\\/]__(?:tests|mocks)__[\\/]`, String.raw`(?<=[\\/.])(?:spec|test)\.[^\\/]+$`]
  for (const rule of next) assert.ok(source.includes('/' + rule + '/'), rule)
  assert.equal(TEST_FILE.source, next.join('|'))
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(join(repo, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, repo)
  const roots = parsed.fileNames, options = { dir: repo, ...parsed.options }
  const tests = roots.filter(name => TEST_FILE.test(name))
  assert.ok(roots.length >= 5000 && tests.length >= 2000 && roots.length - tests.length >= 2000, roots.length + ' roots')
  for (const n of [2, 3, 4]) {
    const parts = splitRoots(ts, roots, n, options)
    const owned = parts.flatMap(part => part.owned)
    assert.equal(parts.length, n)
    assert.equal(owned.length, roots.length)
    assert.equal(new Set(owned).size, roots.length)
    assert.deepEqual([...owned].sort(), [...roots].sort())
    assert.deepEqual(parts[0].owned, roots.filter(name => !TEST_FILE.test(name)))
    // Beyond its own files a test part reads only the files every part reads.
    const all = new Set(roots), extra = parts.map(({ owned, roots }) => roots.filter(name => !owned.includes(name)))
    const shared = roots.filter(name => parts.every(part => part.roots.includes(name)))
    for (const [i, part] of parts.entries()) {
      assert.ok(part.owned.length > 0 && part.roots.every(name => all.has(name)))
      assert.ok(part.owned.every(name => part.roots.includes(name)))
      if (i) assert.ok(extra[i].every(name => shared.includes(name)))
    }
    assert.ok(extra[0].length > 0 && extra[0].every(name => TEST_FILE.test(name)))
    if (n === 3) {
      t.diagnostic(JSON.stringify({ roots: roots.length, tests: tests.length, shared: shared.length, partOneReads: extra[0].length,
        partOne: parts[0].roots.length, parts: parts.map(part => part.roots.length) }))
      const reversed = splitRoots(ts, [...roots].reverse(), n, options)
      assert.deepEqual(reversed.map(part => [...part.owned].sort()), parts.map(part => [...part.owned].sort()))
    }
  }
})

function project(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'next-ts-part-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (name, body) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  put('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, noEmit: true, incremental: true, types: [],
    lib: ['es2017'], skipLibCheck: true, module: 'esnext', moduleResolution: 'bundler' }, include: ['*.ts'] }))
  for (const [name, body] of Object.entries(files)) put(name, body)
  const opts = { dir, distDir: '.next', cacheDir: dir, hasAppDir: true, isolatedDevBuild: true }
  return { dir, put, check: part => checkProject(ts, opts, part),
    whole: () => runTypeCheck(ts, dir, '.next', join(dir, 'tsconfig.json'), dir, true, true) }
}

test('each part checks its own roots, keeps its own build info and fails on a reported error', async t => {
  const { dir, put, check, whole } = project(t, {
    'item.ts': 'export const item = {left: 42}',
    'app.ts': 'import {item} from "./item"; export const left: number = item.left',
    'a.test.ts': 'import {item} from "./item"; export const bad: string = item.left',
    'b.test.ts': 'import {left} from "./app"; export const ok = left',
    'c.test.ts': 'export const c = 1',
  })
  assert.equal((await whole()).inputFilesCount, 5)
  const info = readFileSync(join(dir, '.tsbuildinfo'))
  for (const k of [1, 2, 3]) {
    const result = await check({ k, n: 3 })
    assert.equal(result.part, k + '/3')
    assert.equal(result.allInputs, 5)
    assert.equal(result.partOwned, k === 1 ? 2 : k === 2 ? 2 : 1)
    assert.equal(result.inputFilesCount, result.partOwned)
    assert.ok(existsSync(join(dir, '.tsbuildinfo.part' + k + 'of3')))
  }
  assert.deepEqual(readFileSync(join(dir, '.tsbuildinfo')), info)
  put('item.ts', 'export const item = {}')
  await assert.rejects(check({ k: 1, n: 3 }), /left/)
})

const settings = { 'settings.d.ts': 'interface Settings { optional?: number }', 'use.ts': 'export const s: Settings = {}',
  'z.test.ts': 'export const z = 2' }
const augment = 'export declare const tag: number; declare global { interface Settings { required: string } }'
for (const [name, files, reader] of [
  ['a test-only script that redeclares an app global', { 'globals.ts': 'let shared = "a"', 'app.ts': 'export const x = 1',
    'g.test.ts': 'let shared = 1', 'z.test.ts': 'export const z = 2' }, 'g.test.ts'],
  ['a package only a test imports', { ...settings, 'node_modules/aug/package.json': '{"name":"aug","types":"index.d.ts"}',
    'node_modules/aug/index.d.ts': augment, 'c.test.ts': 'import {tag} from "aug"; export const t = tag' }, 'c.test.ts'],
  ['a non-root module only a test imports', { ...settings, 'lib/extra.ts': augment.replace('declare const', 'const') + ' = 1',
    'e.test.ts': 'import {tag} from "./lib/extra"; export const e = tag' }, 'e.test.ts'],
]) {
  test('part 1 still sees ' + name + ', so the split never passes what the whole check fails', async t => {
    const { dir, check, whole } = project(t, files)
    await assert.rejects(whole(), /redeclare|required/)
    await assert.rejects(check({ k: 1, n: 2 }), /redeclare|required/)
    const roots = Object.keys(files).filter(file => /^\w+(\.d)?(\.test)?\.ts$/.test(file)).map(file => join(dir, file).replaceAll('\\', '/'))
    const [first] = splitRoots(ts, roots, 2, { dir })
    assert.ok(first.roots.some(file => file.endsWith('/' + reader)) && !first.owned.some(file => file.endsWith('/' + reader)))
    assert.ok(!first.roots.some(file => file.endsWith('/z.test.ts')))
  })
}
