import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { TOGETHER, codeMoved, main, readList, verdict, wrapped } from './end-batch.mjs'

const repo = () => {
  const d = mkdtempSync(join(tmpdir(), 'end-batch-')), g = (...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8' })
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false')
  writeFileSync(join(d, 'a.ts'), 'a\n'); writeFileSync(join(d, 'CARD.md'), '# card\n'); writeFileSync(join(d, '.gitignore'), '.deploy-temp\nlist.txt\n')
  g('add', '-A'); g('commit', '-q', '-m', 'a')
  return { d, g }
}
const list = (d, ...runs) => { const f = join(d, 'list.txt'); writeFileSync(f, ['tree=' + d, 'label=t-01', ...runs].join('\n')); return f }
const fake = (answers, seen = []) => async (command, cwd, log) => {
  seen.push(command)
  const key = Object.keys(answers).find((k) => command.includes(k)), [code, text] = answers[key]
  await new Promise((r) => setTimeout(r, 5)); writeFileSync(log, text); return code
}

test('e1 the list: tree, label and runs; a broken line, a double name or an empty list is refused', () => {
  assert.deepEqual(readList('tree=C:/x\n# note\nlabel=a-1\none :: npx vitest run a\n'), { tree: 'C:/x', label: 'a-1', env: {}, first: false, runs: [{ name: 'one', command: 'npx vitest run a' }] })
  assert.throws(() => readList('tree=C:/x\nlabel=a\nno command here'), /not a run line/)
  assert.throws(() => readList('tree=C:/x\nlabel=a\no :: x\no :: y'), /twice/)
  assert.throws(() => readList('tree=C:/x\nlabel=a'), /at least one/)
})
test('e2 the verdict reads vitest, node tests and types, and never calls an unstarted or empty run green', () => {
  assert.equal(verdict(0, ' Tests  22 passed (22)').state, 'green')
  assert.equal(verdict(0, '\u001b[2m Tests \u001b[22m 3 passed (3)').state, 'green')
  assert.equal(verdict(0, '# pass 14\n# fail 0').note, '14 passed, 0 failed')
  assert.equal(verdict(0, '# pass 0\n# fail 0').state, 'RED')
  assert.equal(verdict(0, ' Tests  4 skipped (4)').state, 'RED')
  const red = verdict(1, ' FAIL  src/a.test.ts > a1 it works\n FAIL  src/a.test.ts > a1 it works\n Tests  1 failed | 21 passed (22)')
  assert.deepEqual([red.state, red.failed.length], ['RED', 1])
  assert.equal(verdict(1, 'No test files found, exiting with code 1').note, 'no test file matched')
  assert.equal(verdict(75, '').state, 'NOT STARTED')
  assert.equal(verdict(125, ' Tests  1 failed').state, 'NOT STARTED')
  assert.equal(verdict(0, '[light-types] base x HEAD y dirty 0 result ok').state, 'green')
  assert.equal(verdict(0, '[light-types] base x HEAD y result errors').state, 'RED')
})
test('e3 everything but types goes through the small-run line', () => {
  assert.match(wrapped('npx vitest run a'), /light-run\.mjs" --wait-min=180 -- npx vitest run a$/)
  assert.match(wrapped('--need-gb=3 npm test'), /light-run\.mjs" --need-gb=3 --wait-min=180 -- npm test$/)
  assert.match(wrapped('npm test', true), /light-run\.mjs" --first --wait-min=180 -- npm test$/)
  assert.equal(readList('tree=C:/x\nlabel=a\nfirst=yes\nb :: npm test').first, true)
  assert.equal(wrapped('node "C:/x/light-types.mjs" --base=a'), 'node "C:/x/light-types.mjs" --base=a')
})
test('e4 all green: exit 0, a short result, and the card gets it in a commit of its own', async () => {
  const { d, g } = repo(), said = [], seen = []
  const code = await main([list(d, 'one :: npx vitest run a', 'two :: node --test b'), '--record=CARD.md'], { run: fake({ 'run a': [0, ' Tests  2 passed (2)'], 'test b': [0, '# pass 3\n# fail 0'] }, seen), say: (s) => said.push(s) })
  assert.equal(code, 0); assert.match(said[0], /2 of 2 green/); assert.equal(seen.length, 2)
  assert.match(readFileSync(join(d, 'CARD.md'), 'utf8'), /^# card\n\n## End runs\nend-batch t-01 at \w+: 2 of 2 green/)
  assert.match(g('log', '-1', '--format=%s'), /end runs, 2 of 2 green/); assert.equal(g('status', '--porcelain'), '')
})
test('e5 one red: exit 1, the failed names and the log are named, the others still run', async () => {
  const { d } = repo(), said = []
  const code = await main([list(d, 'one :: npx vitest run a', 'two :: node --test b')], { run: fake({ 'run a': [1, ' FAIL  a.test.ts > a1\n Tests  1 failed (1)'], 'test b': [0, '# pass 3\n# fail 0'] }), say: (s) => said.push(s) })
  assert.equal(code, 1); assert.match(said[0], /1 of 2 green/); assert.match(said[0], /one: RED.*one\.log/); assert.match(said[0], /a\.test\.ts > a1/)
})
test('e6 code that moved while the tests ran is not proven; a card that moved is fine; changed files are refused at the start', async () => {
  const { d, g } = repo(), said = []
  const moving = async (c, cwd, log) => { writeFileSync(join(d, 'a.ts'), 'b\n'); g('commit', '-q', '-am', 'b'); writeFileSync(log, ' Tests  1 passed (1)'); return 0 }
  assert.equal(await main([list(d, 'one :: x')], { run: moving, say: (s) => said.push(s) }), 1); assert.match(said[0], /NOT PROVEN/)
  assert.equal(codeMoved(['.planning/x.md', 'README.md', '']), false); assert.equal(codeMoved(['src/a.ts']), true); assert.equal(codeMoved(['docs/notes/a.md']), true)
  writeFileSync(join(d, 'a.ts'), 'c\n')
  assert.equal(await main([list(d, 'one :: x')], { run: moving, say: (s) => said.push(s) }), 2); assert.match(said[1], /NOT STARTED/)
})
test('e7 at most two runs of one batch at a time', async () => {
  const { d } = repo(); let now = 0, most = 0
  const run = async (c, cwd, log) => { now += 1; most = Math.max(most, now); await new Promise((r) => setTimeout(r, 10)); now -= 1; writeFileSync(log, ' Tests  1 passed (1)'); return 0 }
  await main([list(d, ...['a', 'b', 'c', 'd', 'e'].map((n) => n + ' :: x'))], { run, say: () => {} })
  assert.equal(most, TOGETHER)
})
test('e8 a value for the environment reaches every run of the batch, through a real shell', async () => {
  const { d } = repo(), said = [], real = []
  assert.deepEqual(readList('tree=C:/x\nlabel=a\nenv=CHECK_BRANCH=HEAD\no :: x').env, { CHECK_BRANCH: 'HEAD' })
  await main([list(d, 'env=END_BATCH_T=yes', 'one :: x')], { run: async (c, cwd, log, env) => { real.push(env); writeFileSync(log, ' Tests  1 passed (1)'); return 0 }, say: (s) => said.push(s) })
  assert.deepEqual(real, [{ END_BATCH_T: 'yes' }])
})
const GAVE = 'light-run: GAVE WAY to the heavy queue: held 4.4 GB, booked 3.0 GB, 4.9 GB free; neither green nor red; its next start asks for 4.8 GB\n'
test('e9 a run that gave way is not judged: it runs once more, after the rest of the list', async () => {
  assert.deepEqual(verdict(77, GAVE), { state: 'GAVE WAY', note: 'not judged: held 4.4 GB, booked 3.0 GB, 4.9 GB free', failed: [] })
  assert.equal(verdict(77, ' Tests  1 failed (1)').state, 'RED', 'the code 77 of the command itself')
  const go = async (second) => {
    const { d } = repo(), said = [], seen = []
    const run = async (c, cwd, log) => { const n = c.slice(-1), gives = n === 'a' && (second || !seen.includes('a')); seen.push(n); await new Promise((r) => setTimeout(r, 5)); writeFileSync(log, gives ? GAVE : ' Tests  1 passed (1)'); return gives ? 77 : 0 }
    const code = await main([list(d, 'one :: a', 'two :: b', 'three :: c', 'four :: d')], { run, say: (s) => said.push(s) })
    assert.equal(seen.length, 5); assert.equal(seen.lastIndexOf('a'), 4, 'at the end of the list'); return [code, said[0]]
  }
  const [code, text] = await go(false); assert.equal(code, 0); assert.match(text, /4 of 4 green\n- one: green, 1 passed \(1\) \(the first run gave way, not judged: held 4\.4 GB/)
  const [again, twice] = await go(true); assert.equal(again, 1); assert.match(twice, /3 of 4 green\n- one: GAVE WAY, not judged: held .*; it gave way twice: .*one\.log/)
})
test('e10 code that moved between a run and its repeat is not proven', async () => {
  const { d, g } = repo(), said = []; let n = 0
  const run = async (c, cwd, log) => { if (n++) { writeFileSync(log, ' Tests  1 passed (1)'); return 0 } writeFileSync(join(d, 'a.ts'), 'b\n'); g('commit', '-q', '-am', 'b'); writeFileSync(log, GAVE); return 77 }
  assert.equal(await main([list(d, 'one :: x')], { run, say: (s) => said.push(s) }), 1); assert.match(said[0], /1 of 1 green; NOT PROVEN/)
})
