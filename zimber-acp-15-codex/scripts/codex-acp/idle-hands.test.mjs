import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import idle from './idle-hands.cjs'
import { frameworkUrl } from './layout.mjs'
const { decide } = await import(frameworkUrl('tick-watch.mjs'))

const NOW = Date.parse('2030-01-15T19:24:00Z'), MIN = 60000
const ROW = (id, title) => `| 700-x | ${id}, ${id}b | ${title} | PLANNED AND CHECKED | dev @ C:/x | plan check, then execute |`
function world(t) {
  const dir = mkdtempSync(join(tmpdir(), 'idle-hands-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (name, minutes, text = '{}\n') => { const f = join(dir, name); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); const at = new Date(NOW - minutes * MIN); utimesSync(f, at, at) }
  const helper = (project, n, minutes = 1, tool = 'Edit') => put(`projects/${project}/s1/subagents/agent-${n}.jsonl`, minutes, `{"name":"${tool}"}\n`)
  put('projects/c--Main/s1.jsonl', 40); put('projects/c--Peer/s2.jsonl', 45); put('projects/C--Users-AppData-Local-Temp-x/s3.jsonl', 45); put('projects/c--Old/s4.jsonl', 3000)
  put('tracker.md', 0, ['| Repo | IN TRACK | BUILT, NOT MERGED | IN PROGRESS | PLANNED AND CHECKED | DRAFT |', ROW('701-01', 'the paid video test run'), ROW('702-01', 'a plain repair'), '| 703 | 703-01 | x | DRAFT | y | z |'].join('\n'))
  const say = (now = NOW) => idle.idleHands({ projects: join(dir, 'projects'), home: 'C--Main', tracker: join(dir, 'tracker.md'), now })
  return { put, helper, say }
}

test('two helpers write, a peer chat rests, a checked plan needs no paid check: said; with four writers, a busy peer or no such plan: nothing', (t) => {
  const w = world(t)
  w.helper('c--Main', 1); w.helper('c--Main', 2); w.helper('c--Main', 3, 1, 'Read'); w.helper('c--Main', 4, 30)
  assert.match(w.say(), /^LOW LOAD: fewer than 4 helpers write .*\[half hour \d+\]\nwriting work: 2 helpers write; c--Peer rests 45 min; 1 checked plans without a paid check, first 702-01$/)
  w.helper('c--Main', 5); w.helper('c--Main', 6); assert.equal(w.say(), '')
  const busy = world(t); busy.helper('c--Peer', 1, 2, 'Read'); assert.equal(busy.say(), '')
  const none = world(t); none.put('tracker.md', 0, ROW('701-01', 'the paid video test run')); assert.equal(none.say(), '')
})

test('the watcher hears it once in 30 minutes and again in the next, however the numbers move', (t) => {
  const w = world(t), state = {}, setup = { wake: ['LOW LOAD'], ignore: [], seenHours: 6, maxQuietMinutes: 240, everyMinutes: 30 }
  const wakes = [0, 5, 20, 30, 35, 60].map((m) => { if (m === 5) w.helper('c--Main', 1, -5); return decide(w.say(NOW + m * MIN).split('\n'), state, NOW + m * MIN, setup).newLines.length })
  // 19:24 is the end of a half hour, so 19:29 belongs to it and 19:44 to the next one
  assert.deepEqual(wakes, [1, 0, 1, 0, 0, 1])
})
