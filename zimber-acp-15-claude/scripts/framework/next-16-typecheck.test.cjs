'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs')
const ts = require('typescript')
const { runTypeCheck } = require('next/dist/lib/typescript/runTypeCheck')
const { checkProject } = require('./next-16-typecheck.cjs')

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
