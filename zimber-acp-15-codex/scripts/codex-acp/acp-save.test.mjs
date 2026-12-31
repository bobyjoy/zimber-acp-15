import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { lessonProblems, saveAcp, verificationPlan, verificationTimeout } from './acp-save.mjs'

const card = '.planning/codex/WORKER-CARD.md'
const spec = 'scripts/codex-acp/order-status.test.mjs'
const passing = "import test from 'node:test'; test('card', () => {})\n"

function scratch(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'acp-save-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
  git('init', '-q', '-b', 'dev')
  git('config', 'user.name', 'Local test')
  git('config', 'user.email', 'local@example.invalid')
  git('config', 'commit.gpgSign', 'false')
  git('config', 'core.hooksPath', '.git/empty-hooks')
  const put = (path, text) => writeFileSync(join(cwd, path), text)
  mkdirSync(join(cwd, '.planning/codex'), {recursive:true})
  mkdirSync(join(cwd, 'scripts/codex-acp'), {recursive:true})
  put(card, 'initial\n')
  put(spec, passing)
  git('add', '--', card, spec)
  git('commit', '-qm', 'seed')
  put(card, 'updated\n')
  return { cwd, git, put }
}

test('one invocation saves selected green paths and leaves other staged work intact', t => {
  const {cwd, git, put} = scratch(t)
  put('separate.txt', 'other\n')
  git('add', '--', 'separate.txt')
  put('scripts/codex-acp/round-report.mjs', 'export const value = 1\n')
  put('scripts/codex-acp/round-report.test.mjs', passing)
  const files = [card, 'scripts/codex-acp/round-report.mjs', 'scripts/codex-acp/round-report.test.mjs']
  saveAcp(cwd, files)
  assert.deepEqual(git('diff', '--name-only', 'HEAD~', 'HEAD').split('\n'), files)
  assert.equal(git('diff', '--cached', '--name-only'), 'separate.txt')
  saveAcp(cwd, files)
  assert.equal(git('rev-list', '--count', 'HEAD'), '2')
})

test('red or empty tests and edits during the run cannot save a card', t => {
  const {cwd, git, put} = scratch(t)
  for (const body of [
    "import test from 'node:test'; test('red', () => { throw Error('failed') })\n",
    "import test from 'node:test'; test.skip('no checks', () => {})\n",
    passing + "import fs from 'node:fs'; fs.appendFileSync('" + card + "', 'concurrent')\n"
  ]) {
    put(spec, body)
    assert.throws(() => saveAcp(cwd, [card]), /Verification failed|confirmed passing|changed during/)
    assert.equal(git('rev-list', '--count', 'HEAD'), '1')
    assert.equal(git('diff', '--cached', '--name-only'), '')
  }
})

test('no broad selection, traversal, partial staging or lane branches', t => {
  const {cwd, git, put} = scratch(t)
  for (const path of ['.', 'scripts/codex-acp/*.mjs', '../WORKER-CARD.md', 'src/app.ts', ':/*']) {
    assert.throws(() => saveAcp(cwd, [path]), /explicit ACP/)
  }
  git('add', '--', card)
  put(card, 'later\n')
  assert.throws(() => saveAcp(cwd, [card]), /Partially staged/)
  git('branch', '-m', 'lane')
  assert.throws(() => saveAcp(cwd, [card]), /local dev/)
})

test('only the long Git fixture test run gets extra time, never its syntax checks', t => {
  const {cwd, put} = scratch(t)
  put('scripts/codex-acp/landing-carry.test.mjs', passing)
  const [check,tests] = verificationPlan(cwd, ['scripts/codex-acp/landing-carry.test.mjs'])
  assert.equal(verificationTimeout(check), 180000)
  assert.equal(verificationTimeout(tests), 600000)
  assert.equal(verificationTimeout(verificationPlan(cwd, [spec]).at(-1)), 180000)
})

test('deduplicates suites when several paths use the same test', t => {
  const {cwd} = scratch(t)
  assert.deepEqual(verificationPlan(cwd, [card, spec]).at(-1).filter(p => p === spec), [spec])
  assert.equal(verificationPlan(cwd, ['scripts/framework/landing-build.sh']).at(-1).at(-1),
    'scripts/framework/heavy-detached.test.cjs')
  assert.deepEqual(verificationPlan(cwd, ['scripts/framework/gate-slot.sh']).at(-1).slice(-2),
    ['scripts/framework/heavy-priority.test.cjs','scripts/framework/heavy-run.test.cjs'])
  assert.ok(verificationPlan(cwd, ['scripts/framework/gate-slot.test.sh']).at(-1)
    .includes('scripts/framework/heavy-ticket.test.cjs'))
  assert.throws(() => verificationPlan(cwd, ['scripts/framework/unknown.sh']), /No verification/)
  // codex-acp test files share nothing, three run at once; a selection with any other folder stays one at a time.
  assert.ok(verificationPlan(cwd, [card, spec]).at(-1).includes('--test-concurrency=3'))
  assert.ok(verificationPlan(cwd, [card, 'scripts/framework/gate-slot.sh']).at(-1).includes('--test-concurrency=1'))
})

test('a script syntax error leaves the entire selection out of the index', t => {
  const {cwd, git, put} = scratch(t)
  put(spec, 'export const ???\n')
  assert.throws(() => saveAcp(cwd, [card, spec]), /Verification failed/)
  assert.equal(git('diff', '--cached', '--name-only'), '')
  assert.equal(git('rev-list', '--count', 'HEAD'), '1')
})

test('acp.74: a lesson needs a named test, a day of its own and room on the page', t => {
  const {cwd, git, put} = scratch(t)
  const page = '.planning/codex/LESSONS.md', day = 24 * 3600000
  const line = '- A dead run keeps its greens. Check: `' + spec + '`.\n'
  put(page, '# Codex session lessons\n\n- An old rule.\n')
  git('add', '--', page)
  git('commit', '-qm', 'page')
  const later = Date.now() + day
  assert.deepEqual(lessonProblems(cwd, later), [], 'an unchanged page is fine')
  put(page, '# Codex session lessons\n\n- An old rule.\n' + line)
  assert.deepEqual(lessonProblems(cwd, later), [])
  assert.match(lessonProblems(cwd).join(), /already saved today/)
  assert.throws(() => saveAcp(cwd, [page]), /Lesson refused: a lesson was already saved today/)
  put(page, '# Codex session lessons\n\n| Window 57 | idle capacity | refill first |\n')
  assert.match(lessonProblems(cwd, later).join(), /no existing test named/)
  put(page, '# Codex session lessons\n\n' + line.replace(spec, 'scripts/none.test.mjs'))
  assert.match(lessonProblems(cwd, later).join(), /no existing test named/)
  put(page, '# Codex session lessons\n\n' + line + 'x'.repeat(8000).replace(/^/, '#') + '\n')
  assert.match(lessonProblems(cwd, later).join(), /8000 bytes/)
  put(page, '# Codex session lessons\n')
  assert.deepEqual(lessonProblems(cwd), [], 'taking lines out is always allowed')
})
