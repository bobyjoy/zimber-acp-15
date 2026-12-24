// Run: node --test scripts/codex-acp/big-jobs.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { count, kindOf, main, readJobs, table, trackOf, warning } from './big-jobs.mjs'

const NOW = Date.parse('2026-01-15T15:00:00Z'), at = (min) => new Date(NOW - min * 60000).toISOString()
// A job by minutes before NOW: queued, let in (null: never), ended.
const job = (label, queued, start, end, code = 0) => ({ label, queuedAt: at(queued), ...(start !== null && { admittedAt: at(start) }), endedAt: at(end), code })
function home(rows) {
  const root = mkdtempSync(join(os.tmpdir(), 'big-jobs-')), dir = join(root, '.deploy-temp/heavy-completions')
  mkdirSync(dir, { recursive: true })
  rows.forEach((row, i) => writeFileSync(join(dir, `${i}.json`), JSON.stringify(row)))
  return { root, dir }
}
const told = (root, now = NOW) => { const out = []; assert.equal(main(['--tick'], { root, now, log: (l) => out.push(l) }), 0); return out }

test('b1: a job that left three records counts once, with its earliest start in the line', () => {
  const { dir } = home([job('102-walk-1', 60, 50, 10), job('102-walk-1', 61, 50, 10), { ...job('102-walk-1', 60, 50, 9.9), queuedAt: undefined, startedAt: at(62) }, job('102-walk-1', 200, 190, 170)])
  const jobs = readJobs(dir, NOW - 3600000 * 6, NOW)
  assert.equal(jobs.length, 2)
  assert.equal(jobs[0].queued, Date.parse(at(62)))
  assert.equal(readJobs(dir, NOW - 3600000, NOW).length, 1, 'only what ended in the time asked for')
})
test('b2: waiting behind a kind counts each moment once, however many of its jobs ran', () => {
  const { dir } = home([job('102-walk-1', 61, 60, 30), job('104-look-2', 61, 60, 20), job('900-land-x-suite', 60, 20, 10), job('101-x', 60, null, 40, 143)])
  const by = count(readJobs(dir, 0, NOW), kindOf)
  assert.equal(by['look at the app'].jobs, 2)
  assert.equal(Math.round(by['look at the app'].waited * 60), 40 + 20)
  assert.equal(Math.round(by['look at the app'].longest), 40)
  assert.equal(by['other tests'].lost, 1)
  assert.equal(by['landing tests'].waited, 0)
  assert.match(table('kind', by).split('\n')[1], /^look at the app +2 +1\.2 +40 +1\.0 +0$/)
})
test('b3: kinds and tracks by the label', () => {
  const kinds = { '900-walk-build-compile-0123456789-1': 'app build', '102-kb-build': 'other build', '104-07-live': 'live run', '107-walk-0123': 'look at the app',
    '105-05-tsc-end': 'type check', '900-land-a9': 'landing tests', '103-chat': 'other tests' }
  for (const [label, kind] of Object.entries(kinds)) assert.equal(kindOf(label), kind, label)
  assert.equal(kindOf('108-video-x', [['video tests', 'video']]), 'video tests', 'a kind of the project stands before the general ones')
  const tracks = [{ name: 'A', phases: ['100-150', '900'] }, { name: 'B', phases: ['200'] }]
  assert.equal(trackOf('106-looks', tracks), 'A')
  assert.equal(trackOf('200-x', tracks), 'B')
  assert.equal(trackOf('x-9', tracks), 'other')
})
test('b4: the tick speaks when one kind made others wait over two hours, once in six hours, with the three questions', () => {
  const { root } = home([job('102-walk-1', 100, 99, 30), job('104-a', 98, 30, 25), job('105-b', 98, 30, 20)])
  const [line, more] = told(root)
  assert.equal(more, undefined)
  assert.match(line, /^BIG JOBS, last 6 h: others waited 2\.3 h behind 1 jobs of the kind "look at the app" \(longest 69 min\)\. Answer three questions: is it needed at all, must it be whole, may it share its place\?/)
  assert.deepEqual(told(root, NOW + 3600000), [])
})
test('b5: more than a quarter without a result speaks too; few jobs, short waits and an empty queue are silent', () => {
  const rows = (lost, n) => Array.from({ length: n }, (_, i) => job(`104-t${i}`, 100 - i * 5, 100 - i * 5, 99 - i * 5, i < lost ? 125 : 0))
  assert.match(told(home(rows(3, 8)).root)[0], /3 of 8 big jobs ended without a result/)
  assert.deepEqual(told(home(rows(2, 8)).root), [])
  assert.deepEqual(told(home(rows(3, 5)).root), [])
  assert.deepEqual(told(home([]).root), [])
  assert.equal(warning([]), '')
})
