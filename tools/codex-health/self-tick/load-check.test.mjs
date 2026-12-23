// Run: node --test tools/codex-health/self-tick/load-check.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { busyHelpers, countTickets, highLoadLine, lowLoadLine } from './load-check.mjs'

test('tickets: running and ended programs are told apart, a reservation is no waiter', () => {
  const texts = ['unit pid=1 winpid=10 start=x', 'e2e pid=2 winpid=11 start=x', 'lint pid=12 start=x', 'gate-held winpid=10', '']
  assert.deepEqual(countTickets(texts, (pid) => pid !== 11), { live: 2, ended: 1 })
  assert.deepEqual(countTickets([`a winpid=${process.pid} start=x`]), { live: 1, ended: 0 })
})
test('HIGH LOAD needs a full processor and a long queue together', () => {
  assert.match(highLoadLine({ busy: 99, live: 20, ended: 6 }), /^HIGH LOAD: /)
  assert.doesNotMatch(highLoadLine({ busy: 99, live: 20, ended: 5 }), /HIGH LOAD/)
  assert.doesNotMatch(highLoadLine({ busy: 80, live: 60, ended: 6 }), /HIGH LOAD/)
})
test('LOW LOAD only while the owner has lifted the cap, and a line nobody can read is said', () => {
  const now = Date.parse('2030-01-01T12:00:00Z'), setup = 'x\n- Unlimited: until 2030-01-01T18:00:00Z, least busy helpers 6 (words)\n'
  assert.equal(lowLoadLine({ setup: 'no such line', helpers: 0, now }), '')
  assert.match(lowLoadLine({ setup, helpers: 5, now }), /^LOW LOAD: fewer than 6 .*now 5/)
  assert.equal(lowLoadLine({ setup, helpers: 6, now }), 'helpers busy 6, minimum 6')
  assert.match(lowLoadLine({ setup, helpers: 0, now: now + 7 * 3600e3 }), /has ended/)
  assert.match(lowLoadLine({ setup: '- Unlimited: until tomorrow, least busy helpers 6\n', helpers: 0, now }), /^Error: /)
})
test('only helpers of this repository that wrote lately count', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'acp-load-')), repo = join(root, 'my repo')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [project, name, age] of [[resolve(repo).replace(/[^A-Za-z0-9]/g, '-'), 'a', 60], [resolve(repo).replace(/[^A-Za-z0-9]/g, '-'), 'b', 900], ['other', 'c', 60]]) {
    const dir = join(root, 'projects', project, 'session', 'subagents'), f = join(dir, name + '.jsonl')
    mkdirSync(dir, { recursive: true }); writeFileSync(f, ''); utimesSync(f, Date.now() / 1000 - age, Date.now() / 1000 - age)
  }
  assert.equal(busyHelpers(join(root, 'projects'), repo), 1)
})
