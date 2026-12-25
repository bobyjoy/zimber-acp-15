import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { leftRuns } = createRequire(import.meta.url)('./left-runs.cjs')
const NOW = Date.parse('2026-01-15T12:00:00Z'), ago = (min) => new Date(NOW - min * 60000)

function world(t) {
  const dir = mkdtempSync(join(tmpdir(), 'left-runs-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'left.txt'), sessions = join(dir, 'sessions'), logs = []
  mkdirSync(sessions)
  return {
    root: join(dir, 'main'),
    logs,
    // run TREE NAME: a log in that tree; min: when it ended (null: it still goes)
    run(tree, name, min, exit = '0') {
      const folder = join(dir, tree, '.deploy-temp'), log = join(folder, name + '.log')
      mkdirSync(folder, { recursive: true }); writeFileSync(log, 'x'); utimesSync(log, ago(min ?? 0), ago(min ?? 0)); logs.push(log)
      if (min !== null) { writeFileSync(log + '.exit', exit); utimesSync(log + '.exit', ago(min), ago(min)) }
      return log
    },
    // helper SESSION TREE: a transcript that names the tree, last written that many minutes ago
    helper(session, tree, min) {
      const folder = join(sessions, session, 'subagents'), f = join(folder, tree.replace(/\W/g, '-') + '.jsonl')
      mkdirSync(folder, { recursive: true }); writeFileSync(f, JSON.stringify({ command: 'cd C:\\' + tree + '\\src' })); utimesSync(f, ago(min), ago(min))
    },
    // look(others, again): again = the list as the last look left it
    look(others, again) {
      if (!again) writeFileSync(file, [...logs, logs[0], ''].join('\n'))
      const line = leftRuns({ file, sessions, others, root: this.root, now: NOW })
      return { line, kept: readFileSync(file, 'utf8').split('\n').filter(Boolean) }
    },
  }
}

test('an ended run is told with its exit; a going one stays quiet in the list; an old one leaves it', (t) => {
  const w = world(t), ended = w.run('lane-1', 'ended', 10, '1'), going = w.run('lane-1', 'going', null)
  w.run('lane-1', 'old', 130)
  const { line, kept } = w.look()
  assert.equal(line, 'LOOK left runs ended: ' + ended + ' exit 1')
  assert.deepEqual(kept, [going])
})

test('a run is not told while its helper works in that tree, and goes when the helper worked on after its end; any session counts', (t) => {
  const w = world(t), busy = w.run('lane-1', 'busy', 10), alone = w.run('lane-3', 'alone', 10)
  w.run('lane-2', 'read', 40)
  w.helper('one', 'lane-1', 2); w.helper('two', 'lane-2', 20); w.helper('two', 'lane-3', 30)
  const { line, kept } = w.look()
  assert.equal(line, 'LOOK left runs ended: ' + alone + ' exit 0')
  assert.deepEqual(kept, [busy])
})

test('the runs of other chats are dropped by the setting; a run of the main checkout is told although every transcript names it', (t) => {
  const w = world(t), mine = w.run('main', 'mine', 10)
  w.run('their-lane', 'theirs', 10); w.helper('one', 'main', 1)
  const { line, kept } = w.look('[\\\\/]their-lane[\\\\/]')
  assert.equal(line, 'LOOK left runs ended: ' + mine + ' exit 0')
  assert.deepEqual(kept, [])
})

test('an end is told once: a later look, also by a fresh copy of the tool, says nothing; the same log run again is told again', (t) => {
  const w = world(t), ended = w.run('lane-1', 'ended', 10)
  assert.equal(w.look().line, 'LOOK left runs ended: ' + ended + ' exit 0')
  assert.equal(w.look(null, true).line, '')
  writeFileSync(join(w.root, '..', 'left.txt'), ended + '\n') // light-run --leave names it again
  assert.equal(w.look(null, true).line, 'LOOK left runs ended: ' + ended + ' exit 0')
})

test('more than four ends: four are named and go, the rest are named by the next look', (t) => {
  const w = world(t), logs = [1, 2, 3, 4, 5, 6].map((n) => w.run('lane-1', 'r' + n, 10))
  const first = w.look()
  assert.equal(first.line, 'LOOK left runs ended: ' + logs.slice(0, 4).map((l) => l + ' exit 0').join('; ') + '; and 2 more')
  assert.deepEqual(first.kept, logs.slice(4))
  assert.equal(w.look(null, true).line, 'LOOK left runs ended: ' + logs.slice(4).map((l) => l + ' exit 0').join('; '))
})

test('without a list there is nothing to say', () => {
  assert.equal(leftRuns({ file: join(tmpdir(), 'no-such-left-runs.txt'), sessions: tmpdir(), root: tmpdir() }), '')
})

test('a log in a scratch folder: quiet while its helper works there, told when no helper names its folder', (t) => {
  const w = world(t), folder = join(w.root, '..', 'scratch', 'logs', 't68'), log = join(folder, 'part.log')
  mkdirSync(folder, { recursive: true }); writeFileSync(log, 'x'); writeFileSync(log + '.exit', '1'); utimesSync(log + '.exit', ago(3), ago(3))
  w.logs.push(log)
  assert.match(w.look().line, /part\.log exit 1/)
  w.helper('one', 'logs\\t68', 1)
  assert.deepEqual(w.look(), { line: '', kept: [log] })
})
