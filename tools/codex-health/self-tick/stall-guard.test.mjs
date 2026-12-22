import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { codexCoordinates, stallLine, monitorLine, gateLine, capacityLine, runningJobs, readTickets, helpersAtWork } from './stall-guard.mjs'
import { fingerprint } from '../../../zimber-acp-15-claude/scripts/framework/tick-watch.mjs'

const now = Date.parse('2030-01-22T00:10:00+03:00')
const doc = (at, word = 'yes') => `# x\nEffective: ${at}\nOwner's word: ${word}\n`
const over = { over: doc('2030-01-21T19:44:07+03:00'), overAt: 100, now }

test('Codex coordinates after a filled-in handover', () => {
  assert.equal(codexCoordinates({ ...over, back: '', backAt: 0 }), true)
  assert.equal(codexCoordinates({ ...over, back: doc('2030-01-17T10:00:00+03:00'), backAt: 50 }), true)
})
test('a newer filled-in handback ends it', () => {
  assert.equal(codexCoordinates({ ...over, back: doc('2030-01-21T23:00:00+03:00'), backAt: 200 }), false)
})
test('a newer handback that is a placeholder or not yet effective does not end it', () => {
  assert.equal(codexCoordinates({ ...over, back: doc('(fill in)', '(fill in)'), backAt: 200 }), true)
  assert.equal(codexCoordinates({ ...over, back: doc('2030-01-23T10:00:00+03:00'), backAt: 200 }), true)
})
test('a placeholder or future handover does not start it', () => {
  assert.equal(codexCoordinates({ over: doc('(fill in)', '(fill in)'), overAt: 100, back: '', backAt: 0, now }), false)
  assert.equal(codexCoordinates({ over: doc('2030-01-23T10:00:00+03:00'), overAt: 100, back: '', backAt: 0, now }), false)
})
test('an idle night is reported, a normal pause is not', () => {
  assert.match(stallLine({ coordinates: true, lastWrite: now - 46 * 60e3, now }), /^CODEX STALLED/)
  assert.equal(stallLine({ coordinates: true, lastWrite: now - 31 * 60e3, now }), '')
  assert.equal(stallLine({ coordinates: false, lastWrite: 0, now }), '')
  assert.match(stallLine({ coordinates: true, lastWrite: 0, now }), /not found/)
})
test('the waker sees a new line every half hour, not every tick', () => {
  const at = (m) => fingerprint(stallLine({ coordinates: true, lastWrite: now - m * 60e3, now }))
  assert.equal(at(61), at(75))
  assert.notEqual(at(61), at(95))
})
test('a monitor that never started or fell silent is named; a working one and a coordinating Codex are not', () => {
  assert.match(monitorLine({ coordinates: false, lastTrace: 0, now }), /^MONITOR SILENT.*at all/)
  assert.match(monitorLine({ coordinates: false, lastTrace: now - 80 * 60e3, now }), /for 1\.3 h/)
  assert.equal(monitorLine({ coordinates: false, lastTrace: now - 35 * 60e3, now }), '')
  assert.equal(monitorLine({ coordinates: true, lastTrace: 0, now }), '')
})

test('a queue where jobs wait and none runs is named after ten minutes, by its oldest ticket', () => {
  const tickets = [{ label: 'small', at: now - 5 * 60e3 }, { label: 'first', at: now - 31 * 60e3 }]
  assert.match(gateLine({ tickets, running: 0, now }), /GATE STUCK: 2 job\(s\) wait and none runs, the oldest first .*band 2/)
  assert.equal(gateLine({ tickets, running: 1, now }), '')
  assert.equal(gateLine({ tickets: tickets.slice(0, 1), running: 0, now }), '')
  assert.equal(gateLine({ tickets: [], running: 0, now }), '')
})
test('the ledger counts its active job and the peers beside it', () => {
  assert.equal(runningJobs({ active: { id: 'a' }, peers: [{ id: 'b' }] }), 2)
  assert.equal(runningJobs({ active: null, peers: [] }), 0)
  assert.equal(runningJobs({}), 0)
})
test('free memory with few helpers asks for more work, only from the side that coordinates', () => {
  assert.match(capacityLine({ coordinates: false, helpers: 1, freeGB: 13, now }), /CAPACITY FREE: 1 helper\(s\) at work, 13 GB free/)
  assert.equal(capacityLine({ coordinates: false, helpers: 3, freeGB: 13, now }), '')
  assert.equal(capacityLine({ coordinates: false, helpers: 1, freeGB: 5, now }), '')
  assert.equal(capacityLine({ coordinates: true, helpers: 0, freeGB: 13, now }), '')
})
test('tickets and working helpers are read from their files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'))
  mkdirSync(join(dir, 'queue')); mkdirSync(join(dir, 's1/subagents'), { recursive: true }); mkdirSync(join(dir, 's2'))
  writeFileSync(join(dir, 'queue/1-7'), 'lane-a winpid=7 start=2030-01-21T21:00:00Z v=3\n')
  writeFileSync(join(dir, 'queue/2-8'), '')
  assert.deepEqual(readTickets(join(dir, 'queue')), [{ label: 'lane-a', at: Date.parse('2030-01-21T21:00:00Z') }])
  assert.deepEqual(readTickets(join(dir, 'none')), [])
  for (const [n, ago] of [['new', 60], ['old', 3600]]) {
    const f = join(dir, 's1/subagents', n + '.jsonl')
    writeFileSync(f, '{}'); utimesSync(f, now / 1000 - ago, now / 1000 - ago)
  }
  assert.equal(helpersAtWork(dir, now), 1)
})
