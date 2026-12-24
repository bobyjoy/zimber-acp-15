'use strict'
// acp.52: a job that draws pages in a browser starts only when the processor has room, in the heavy queue and in the light line. Why: measured,
// three of them filled 12 cores (136 threads waiting) while 11 GB of memory was free, and both gates looked at memory alone.
// Run: node --test scripts/framework/page-jobs.test.cjs
process.env.ACP_PAGE_JOBS = '\\brenderer\\b.*(?:^|[\\s/.:-])tests?\\b'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { withMemory, drawsPages, FULL_SHARE, PAGES_WAIT_MS, NEXT_START_WALK, waiter } = require('./heavy-memory.cjs')
const GiB = 1024 ** 3

test('one list says which commands draw pages', () => {
  const yes = ['npm --prefix renderer/video test', 'npm.cmd --prefix renderer test', 'npx playwright test e2e/a.spec.ts',
    'node --test renderer/video/test/render.test.mjs', 'npm run test:e2e:guided', 'node scripts/stage-runner-a11y.mjs',
    'node .deploy-temp/102/page-shots.mjs', 'gate --signed-in-walk --next-start --free-look bash -i']
  const no = ['npm run test:chat', 'node node_modules/vitest/vitest.mjs run --config vitest.video.config.ts src/lib/lookup.test.ts',
    'npx tsc -p renderer/video/tsconfig.json', 'npx vitest run src/a11y.test.tsx', 'node next build', 'gate --signed-in-walk --next-start bash --noprofile --norc -i']
  for (const line of yes) assert.equal(drawsPages(line.split(' '), 'C:/tree'), true, line)
  for (const line of no) assert.equal(drawsPages(line.split(' '), 'C:/tree'), false, line)
  assert.equal(drawsPages(['node','--test','test/render.test.mjs'], 'C:\\tree\\renderer\\video'), true, 'by its folder')
})

function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'page-jobs-')), dir = join(root, '.planning/workstreams/dev')
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  fs.mkdirSync(dir, {recursive:true})
  fs.writeFileSync(join(dir, 'HEAVY-PAUSES.json'), JSON.stringify({pauses:[],
    peaks:{'npm-test:renderer/video':{bytes:2*GiB}, 'test:a':{bytes:GiB}, [NEXT_START_WALK]:{bytes:GiB}}}))
  const said = [], old = console.error
  console.error = (...a) => said.push(a.join(' '))
  t.after(() => { console.error = old })
  const name = '1797354600000000001-6161'
  const run = (type, busy, {heap = {pages:true}, gate = {}, wait = {ms:1800000}} = {}) => withMemory(root, 'job', type, async () => 0, () => 30*GiB, () => '',
    {name, ready:() => true, enter(){}, ...gate}, {available:() => 200*GiB}, heap, {...wait, busy:async () => busy})
  return {root, name, said, run, marker:join(root, '.deploy-temp/managed-work/waiting', name + '.cpu.json')}
}
const MOTION = 'npm-test:renderer/video'

test('a page job waits while the processor is full, says why once, lets a smaller job pass, and starts when there is room', async t => {
  const {root, name, said, run} = setup(t)
  assert.equal(await run(MOTION, FULL_SHARE), 76)
  assert.equal(await run(MOTION, 1), 76)
  assert.equal(said.filter(l => /the processor is full/.test(l)).length, 1)
  assert.match(said.join('\n'), /job waits: the processor is full \(85%\) and this job draws pages in a browser; it starts at \S+ at the latest/)
  assert.equal(waiter(root, name)?.need, 2*GiB, 'its marker lets a smaller job pass')
  assert.equal(await run(MOTION, FULL_SHARE - 0.01), 0)
})

test('it never waits for the processor longer than ten minutes', async t => {
  const {run, marker} = setup(t)
  assert.equal(await run(MOTION, 1), 76)
  const row = JSON.parse(fs.readFileSync(marker, 'utf8'))
  fs.writeFileSync(marker, JSON.stringify({...row, since:Date.now() - PAGES_WAIT_MS - 1}))
  assert.equal(await run(MOTION, 1), 0)
  assert.equal(PAGES_WAIT_MS, 600000)
  assert.equal(fs.existsSync(marker), false)
})

test('a job that draws no page, and a live run or walk that can buy something, never look at the processor', async t => {
  const {run} = setup(t)
  const never = {wait:{ms:1800000}}
  assert.equal(await run('test:a', 1, {...never, heap:{}}), 0)
  assert.equal(await run(NEXT_START_WALK, 1, {...never, heap:{}}), 0)
})
