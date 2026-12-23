import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { needGb, parse, run } from './light-types.mjs'

const ts = dirname(createRequire(import.meta.url).resolve('typescript/package.json'))
function tree() {
  const d = mkdtempSync(join(os.tmpdir(), 'light-types-')), git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: d, stdio: 'pipe' })
  mkdirSync(join(d, 'src')); mkdirSync(join(d, 'node_modules')); symlinkSync(ts, join(d, 'node_modules', 'typescript'), 'junction')
  writeFileSync(join(d, 'package.json'), '{}'); writeFileSync(join(d, '.gitignore'), 'node_modules\n')
  writeFileSync(join(d, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ['src'] }))
  writeFileSync(join(d, 'src', 'a.ts'), 'export const a: number = 1\n')
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base'); git('branch', 'base')
  return { d, commit(text) { writeFileSync(join(d, 'src', 'b.ts'), text); git('add', '-A'); git('commit', '-qm', 'x') } }
}
const child = async (d) => { const out = []; const code = await run(['--child', '--base=base', '--label=t'], { cwd: d, say: (s) => out.push(s) }); return { code, text: out.join('\n') } }

test('t1: green only with its result line', async () => {
  const t = tree(); t.commit('import { a } from "./a"\nexport const b: number = a\n')
  const r = await child(t.d)
  assert.equal(r.code, 0); assert.match(r.text, /dirty 0 base base .*"inputs":1.* result ok$/)
})
test('t2: a type error is red', async () => {
  const t = tree(); t.commit('import { a } from "./a"\nexport const b: string = a\n')
  const r = await child(t.d)
  assert.equal(r.code, 1); assert.match(r.text, /result errors$/)
})
test('t3: it starts itself behind light-run with the memory for its size, and 75 is neither green nor red', async () => {
  const t = tree(); t.commit('export const b = 2\n')
  const out = []; let given
  const code = await run(['--base=base'], { cwd: t.d, say: (s) => out.push(s), start: async (a) => { given = a; return 75 } })
  assert.equal(code, 75); assert.equal(given[0], '--need-gb=2'); assert.ok(given.includes('--child')); assert.match(out.at(-1), /NOT STARTED/)
  assert.deepEqual([needGb(50), needGb(300), needGb(400)], [2, 2.6, 4.3])
})
test('t4: a missing base or an unknown option is refused', async () => {
  assert.equal(parse([]), null); assert.equal(parse(['--base=x', '--fast']), null); assert.equal(await run(['--fast']), 2)
})
