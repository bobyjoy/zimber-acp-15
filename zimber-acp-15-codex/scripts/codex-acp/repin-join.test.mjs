import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { repin } from './repin-join.mjs'

const TOOL = fileURLToPath(new URL('./repin-join.mjs', import.meta.url))
const D = 'src/gates/__tests__/'
const id = (text) => { const b = Buffer.from(text); return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex') }
const SETTINGS = { repin: { pinned: '^(src|scripts)/', tests: ['src/**/*.test.ts'], first: ['src/lib/first.test.ts'], gateDir: D,
  firstInGates: '^(handoff|identity)', gates: '^phase-gate\\.\\d+\\.test\\.ts$', generated: ['generated-list'] } }
const FIRST = SETTINGS.repin.first[0]

// Two rounds that changed one file each, one pin of that file in both (the conflict), then the merge.
function world(t) {
  const dir = mkdtempSync(join(tmpdir(), 'repin-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).toString()
  const put = (files) => { for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text) } }
  const commit = (files) => { put(files); git('add', '-A'); git('commit', '-qm', 'x') }
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't'); git('config', 'core.autocrlf', 'false')
  const a0 = 'export const a = 0\n', b0 = 'export const b = 0\n', a1 = 'export const a = 1\n', b1 = 'export const b = 1\n', gen = 'g0\n'
  const pins = (a) => `const A = '${id(a)}'\n// was '${id(a0)}'\nconst N = 1 // '${id(a0)}'\n`
  const handoff = (b) => `const B = "${id(b).slice(0, 12)}"\n`
  commit({
    '.planning/acp-limits.json': JSON.stringify({ repin: SETTINGS.repin }),
    'src/a.ts': a0, 'src/b.ts': b0, 'src/generated-list.json': gen,
    'src/t/pins.test.ts': pins(a0), 'src/t/gen.test.ts': `const G = '${id(gen)}'\n`,
    [FIRST]: `const A = '${id(a0)}'\n`, [D + 'handoff-x.test.ts']: handoff(b0),
    [D + 'phase-gate.1.test.ts']: `const H = '${id(handoff(b0))}'\n`,
  })
  git('switch', '-qc', 'other'); commit({ 'src/b.ts': b1, 'src/t/pins.test.ts': pins(a0).replace('N = 1', 'N = 3'), 'src/generated-list.json': 'g1\n' })
  git('switch', '-q', 'main'); commit({ 'src/a.ts': a1, 'src/t/pins.test.ts': pins(a1).replace('N = 1', 'N = 2') })
  assert.throws(() => git('merge', '--no-edit', 'other'))
  const read = (p, root = dir) => readFileSync(join(root, p), 'utf8')
  return { dir, git, read, a0, a1, b0, b1, gen, handoff, pins }
}
const files = (root) => readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name)).sort().map((p) => [p.slice(root.length), readFileSync(p, 'utf8')])
const run = (tool, cwd, ...args) => execFileSync(process.execPath, [tool, ...args], { cwd }).toString()

test('a conflict in a pin takes our side, ids of either side are taken anew in order, comments and generated files stay', (t) => {
  const w = world(t), lines = repin({ cwd: w.dir, label: 'j1', writeConflicts: true })
  // our side of the conflict; the old id of a.ts in a comment line and after // stays
  assert.equal(w.read('src/t/pins.test.ts'), w.pins(w.a1).replace('N = 1', 'N = 2'))
  const handoff = `const B = "${id(w.b1).slice(0, 12)}" /* j1, Was ${id(w.b0).slice(0, 12)} */\n` // known on HEAD, changed by the other side
  assert.equal(w.read(D + 'handoff-x.test.ts'), handoff)
  assert.equal(w.read(D + 'phase-gate.1.test.ts'), `const H = '${id(handoff)}' /* j1, Was ${id(w.handoff(w.b0)).slice(0, 12)} */\n`) // gate after the file it holds
  assert.equal(w.read('src/t/gen.test.ts'), `const G = '${id(w.gen)}'\n`)
  // the old id of a.ts is still the one of the other side, so the file that goes first is renewed
  assert.equal(w.read(FIRST), `const A = '${id(w.a1)}' /* j1, Was ${id(w.a0).slice(0, 12)} */\n`)
  assert.deepEqual(lines, ['gen.test.ts <-  LEFT generated', 'first.test.ts <- a.ts ', 'handoff-x.test.ts <- b.ts ', 'phase-gate.1.test.ts <- handoff-x.test.ts '])
})

test('an id that only the other side knew is taken anew, and --generated takes the generated file too', (t) => {
  const w = world(t)
  writeFileSync(join(w.dir, 'src/t/theirs.test.ts'), `const B = '${id(w.b1)}'\n`); w.git('add', 'src/t/theirs.test.ts')
  writeFileSync(join(w.dir, 'src/b.ts'), 'export const b = 2\n')
  repin({ cwd: w.dir, label: 'j1', writeConflicts: true, generated: true })
  assert.equal(w.read('src/t/theirs.test.ts'), `const B = '${id('export const b = 2\n')}' /* j1, Was ${id(w.b1).slice(0, 12)} */\n`)
  assert.equal(w.read('src/t/gen.test.ts'), `const G = '${id('g1\n')}' /* j1, Was ${id(w.gen).slice(0, 12)} */\n`)
})

test('a comment line and a comment keep an id that is out of date', (t) => {
  const w = world(t), text = ` * '${id(w.b0)}'\n// '${id(w.b0)}'\nx() /* '${id(w.b0)}' */\nx() // '${id(w.b0)}'\n`
  writeFileSync(join(w.dir, 'src/t/c.test.ts'), text); w.git('add', 'src/t/c.test.ts')
  repin({ cwd: w.dir, label: 'j1', writeConflicts: true })
  assert.equal(w.read('src/t/c.test.ts'), text)
})

test('--dry prints what a run prints and writes nothing', (t) => {
  const w = world(t), before = files(w.dir)
  const dry = run(TOOL, w.dir, 'j1', '--write-conflicts', '--dry')
  assert.deepEqual(files(w.dir), before)
  assert.equal(dry, run(TOOL, w.dir, 'j1', '--write-conflicts'))
  assert.match(dry, /phase-gate\.1\.test\.ts <- handoff-x/)
})
