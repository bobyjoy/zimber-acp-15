import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { holders, parse, parseRaw, readPrograms, runsNow, treeOf, verdict } from './memory-holders.mjs'

const code = { name: 'Code', pid: 1, gb: 3.3 }, other = { name: 'node', pid: 2, gb: 0.7 }
const p = (pid, ppid, at, gb, name = 'chrome-headless-shell', ended = false) => ({ pid, ppid, at, gb, name, ended })

test('m1: the measured night wakes the coordinator and names the setting', () => {
  const s = verdict({ freeGb: 5.2, top: [code, { ...code, pid: 3 }, other] })
  assert.match(s, /^HIGH LOAD: Code holds? the memory the queue needs\. /)
  assert.match(s, /useSyntaxServer/)
  assert.equal(s.split('useSyntaxServer').length, 2, 'one advice for two programs of one name')
})
test('m2: a big program is no alarm while the queue has room; little memory without a big program is not its fault', () => {
  assert.doesNotMatch(verdict({ freeGb: 9, top: [code, other] }), /HIGH LOAD/)
  assert.doesNotMatch(verdict({ freeGb: 5, top: [other] }), /HIGH LOAD/)
})
test('m3: an unknown program gets the general advice', () => {
  assert.match(verdict({ freeGb: 3, top: [{ name: 'Teams', pid: 9, gb: 4 }] }), /find out what Teams does/)
})
test('m4: the memory of a program is the smaller of its private bytes and its working set', () => {
  const G = 2 ** 30
  assert.deepEqual(parse(`12|4|1798000000000|${3 * G}|${G / 2}|900|OneDrive.Sync.Service.exe\r\n13|12|1798000000500|${G}|${2 * G}|0|chrome-headless-shell.exe\r\n`), [
    { pid: 12, ppid: 4, at: 1798000000000, gb: 0.5, ended: false, name: 'OneDrive.Sync.Service' },
    { pid: 13, ppid: 12, at: 1798000000500, gb: 1, ended: true, name: 'chrome-headless-shell' },
  ])
})
test('m5: 350 small browsers of one run are one holder with the label of the run and what it asked for', () => {
  const rows = [p(50, 1, 100, 0.1, 'claude'), p(100, 50, 200, 0.1, 'node'), p(101, 100, 210, 0.1, 'node')]
  for (let i = 0; i < 350; i++) rows.push(p(1000 + i, i ? 1000 : 101, 300 + i, 0.03, 'chrome-headless-shell', i > 100))
  const top = holders(rows, [{ pid: 100, label: 'npm test in tree-a', askedGb: 3, at: 205 }])
  assert.equal(top[0].label, 'npm test in tree-a')
  assert.equal(top[0].count, 352); assert.equal(top[0].ended, 249); assert.equal(top[0].gb.toFixed(1), '10.7')
  assert.deepEqual(top.slice(1).map((t) => t.name), ['claude'])
  const [first, second, ...rest] = verdict({ freeGb: 0.5, top }).split('\n')
  assert.match(first, /^HIGH LOAD: our run "npm test in tree-a" holds the memory the queue needs\. /)
  assert.match(second, /^memory 0\.5 GB free, biggest: our run "npm test in tree-a" 10\.7 GB in 352 programs, asked for 3\.0 GB, 249 have ended and are not cleared yet/)
  assert.equal(rest.length, 0)
})
test('m6: a run within what it asked for is no alarm, and neither is an editor of many small programs', () => {
  assert.doesNotMatch(verdict({ freeGb: 3, top: [{ name: 'node', pid: 5, gb: 4.2, count: 9, maxGb: 3, label: 'types', askedGb: 4 }] }), /HIGH LOAD/)
  assert.match(verdict({ freeGb: 3, top: [{ name: 'node', pid: 5, gb: 4.2, count: 9, maxGb: 3, label: 'types' }] }), /HIGH LOAD/, 'nobody knows what it asked for')
  assert.doesNotMatch(verdict({ freeGb: 3, top: [{ name: 'Code', pid: 5, gb: 3.1, count: 35, maxGb: 0.8 }] }), /HIGH LOAD/)
  assert.match(verdict({ freeGb: 3, top: [{ name: 'chrome-headless-shell', pid: 5, gb: 4.4, count: 245, maxGb: 0.1, left: true }] }), /^HIGH LOAD: chrome-headless-shell holds.*\nmemory .*245 programs, .*the program that started them has ended/)
})
test('m7: the fixed line holds no number that moves; the numbers stand on a line of their own', () => {
  const at = (free, gb, count) => verdict({ freeGb: free, top: [{ name: 'node', pid: count, gb, count, maxGb: 1, label: 'npm test', askedGb: 3 }, { ...code, gb: gb / 2 }] }).split('\n')
  const a = at(0.5, 10, 350), b = at(1.7, 8, 210)
  assert.equal(a.length, 2); assert.equal(a[0], b[0]); assert.notEqual(a[1], b[1])
  assert.doesNotMatch(verdict({ freeGb: 9, top: [code] }), /\n/, 'nothing to say: one quiet line')
})
test('m8: a child older than its parent has a reused id: it belongs to nobody', () => {
  const rows = [p(100, 1, 500, 0.1, 'node'), p(200, 100, 600, 1), p(300, 100, 400, 5, 'Teams')]
  assert.equal(holders(rows, [{ pid: 100, label: 'x', askedGb: 1, at: 550 }]).find((t) => t.label === 'x').gb.toFixed(1), '1.1')
  assert.deepEqual(treeOf(rows, 100).map((r) => r.pid), [100, 200])
  assert.equal(holders([p(100, 1, 900, 3, 'Teams')], [{ pid: 100, label: 'x', askedGb: 1, at: 550 }])[0].label, undefined, 'a younger program took the id of an ended run')
})
test('m9: a program stays in the tree of its run when the program that started it has ended', () => {
  const known = new Map(), first = [p(100, 1, 500, 0.1, 'node'), p(200, 100, 600, 0.1, 'node'), p(300, 200, 700, 1)]
  assert.deepEqual(treeOf(first, 100, known).map((r) => r.pid), [100, 200, 300])
  // 200 has ended; 300 opened 301, and 302 was started by 200 just before its end. 400 is somebody else's.
  const later = [first[0], first[2], p(301, 300, 800, 1), p(302, 200, 810, 1), p(400, 7, 820, 9)]
  assert.deepEqual(treeOf(later, 100, known).map((r) => r.pid).sort(), [100, 300, 301, 302])
  // the id of 300 went to somebody else's program
  assert.deepEqual(treeOf([first[0], p(300, 7, 900, 9), p(303, 300, 901, 9)], 100, known).map((r) => r.pid), [100])
  assert.deepEqual(treeOf([p(400, 7, 820, 9)], 100), [])
})
test('m10: the runs of now come from the places of the small line and from the record of the queue', () => {
  const dir = mkdtempSync(join(os.tmpdir(), 'holders-')), places = join(dir, 'light-runs'), record = join(dir, 'record.json')
  mkdirSync(places)
  writeFileSync(join(places, '41.txt'), 'npm test --prefix a\nasked 3 GB in C:/work/tree-a\n')
  writeFileSync(join(places, 'long-42.txt'), 'npx vitest run b')
  writeFileSync(join(places, '1798055679514-43.wait'), '1 2 3'); writeFileSync(join(places, 'peaks.json'), '{}')
  utimesSync(join(places, '41.txt'), 1000, 1000); utimesSync(join(places, 'long-42.txt'), 1000, 1000)
  writeFileSync(record, JSON.stringify({ active: { pid: 7, label: '105-07-equal', need: 2 ** 30, startedAt: '2026-12-23T20:30:25.880Z' }, peers: [] }))
  assert.deepEqual(runsNow({ places, record }), [
    { pid: 41, label: 'npm test --prefix a in tree-a', askedGb: 3, at: 1000000 },
    { pid: 42, label: 'npx vitest run b', askedGb: undefined, at: 1000000 },
    { pid: 7, label: '105-07-equal', askedGb: 1, at: Date.parse('2026-12-23T20:30:25.880Z') },
  ])
  assert.deepEqual(runsNow({ places: join(dir, 'none'), record: join(dir, 'none.json') }), [])
})
test('m11: the list comes from one system call; when Windows refuses it, from the older and slower question', async () => {
  // Two programs as Windows writes them: the distance to the next one first, the name as an address inside the same block.
  const row = 304, base = 0x20000000000n, buf = Buffer.alloc(8 + 2 * row), G = 2 ** 30
  const put = (n, { pid, ppid, at, priv, work, handles, name, user = 0, kernel = 0 }) => {
    const o = 8 + n * row, big = (d, v) => buf.writeBigInt64LE(BigInt(v), o + d)
    buf.writeUInt32LE(n ? 0 : row, o); big(32, at ? (at + 11644473600000) * 1e4 + 6000 : 0); big(40, user); big(48, kernel); big(80, pid); big(88, ppid); buf.writeUInt32LE(handles, o + 96); big(144, work); big(200, priv)
    if (name) { buf.writeUInt16LE(name.length * 2, o + 56); big(64, base + BigInt(n * row + 256)); buf.write(name, o + 256, 'utf16le') }
  }
  buf.writeBigInt64LE(base, 0)
  put(0, { pid: 0, ppid: 0, at: 0, priv: 61440, work: 8192, handles: 0 }); put(1, { pid: 13, ppid: 12, at: 1798000000500, priv: 3 * G, work: G / 2, handles: 9, name: 'a.b.exe', user: 25000000, kernel: 5000000 })
  assert.deepEqual(parseRaw(buf)[1], { pid: 13, ppid: 12, at: 1798000000500, gb: 0.5, cpu: 3000, ended: false, name: 'a.b' })
  assert.deepEqual([parseRaw(buf)[0].at, parseRaw(buf)[0].name], [0, ''])
  const asked = [], ask = async (command) => { asked.push(command); if (asked.length === 1) throw new Error('refused'); return Buffer.from('12|4|1798000000000|1|2|900|x.exe\r\n') }
  assert.deepEqual((await readPrograms(ask)).map((r) => r.pid), process.platform === 'win32' ? [12] : [])
  if (process.platform !== 'win32') return
  const me = (await readPrograms()).find((r) => r.pid === process.pid)
  assert.equal(me.ppid, process.ppid); assert.equal(me.name, 'node'); assert.ok(me.gb > 0.01 && me.gb < 2, String(me.gb))
  assert.ok(Math.abs(me.at - (Date.now() - process.uptime() * 1000)) < 20000, String(me.at))
})
test('m12: with the times its programs were last seen, only what they surely started is theirs; a root whose id was given away has no tree', () => {
  const known = new Map([[200, 600]]), rows = [p(302, 200, 810, 1), p(303, 200, 990, 1)]
  assert.deepEqual(treeOf(rows, 100, new Map(known), new Map([[200, 900]])).map((r) => r.pid), [302], 'another program may have held the id 200 at 990')
  assert.deepEqual(treeOf([p(100, 7, 950, 9)], 100, new Map([[100, 500]])), [])
})
test('m13: a browser that a script of ours opened outside the line has a name of its own, and the editor above it is not blamed (three test groups stopped)', () => {
  const rows = [p(10, 1, 90, 0.3, 'Code'), p(50, 10, 100, 0.4, 'claude'), p(60, 50, 110, 0.01, 'bash'), p(100, 60, 200, 0.1, 'node'), p(101, 100, 210, 0.2, 'msedge'), p(102, 101, 215, 1, 'msedge'), p(400, 1, 50, 0.8, 'msedge')]
  for (let i = 0; i < 11; i++) rows.push(p(200 + i, 101, 220 + i, 0.2, 'msedge'))
  const t = holders(rows).find((x) => x.by)
  assert.equal(t.by, 100); assert.equal(t.count, 13); assert.equal(t.gb.toFixed(1), '3.4')
  const [first, second] = verdict({ freeGb: 4, top: holders(rows) }).split('\n')
  assert.match(first, /^HIGH LOAD: a browser outside the line holds the memory the queue needs\. .*light-run/)
  assert.doesNotMatch(first, /\d{3}/, 'no number that moves in the first line')
  assert.match(second, /a browser outside the line 3\.4 GB in 13 programs, started by node 100/)
  assert.equal(holders(rows, [{ pid: 100, label: 'x', askedGb: 3.5, at: 205 }]).find((x) => x.by), undefined, 'a run with a place in the line is no stranger')
})
