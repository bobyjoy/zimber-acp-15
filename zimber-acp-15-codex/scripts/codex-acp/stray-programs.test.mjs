import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { byPid, commandsOf, parentOf, readPrograms } from './memory-holders.mjs'
import { busy, finder, look, RULE, shown } from './stray-programs.mjs'

const MIN = 60000, T0 = Date.UTC(2030, 0, 15, 16, 21)
const p = (pid, ppid, at, cpu, name = 'bash', ended = false) => ({ pid, ppid, at, cpu, gb: 0.01, name, ended })
const FOLDERS = ['My App', 'Side tool']

/** One look at invented programs. commands: id to command line; gone: the folders that do not exist; box keeps what the look before remembered. */
const seen = async ({ rows, commands = {}, runs = [], gone = [], now, box }) => {
  const byId = byPid(rows), asked = []
  const said = await look({ rows, parentOf: (q) => parentOf(byId, q), runs, file: join(box, 'busy.json'), folders: FOLDERS, now, exists: (f) => !gone.includes(f),
    commandsOf: async (pids) => { asked.push(...pids); return new Map(pids.map((id) => [id, commands[id]]).filter(([, c]) => c)) } })
  return { said, asked }
}
const box = () => mkdtempSync(join(os.tmpdir(), 'stray-'))

test('s1: a waiting gate of a deleted test folder on a whole core is named with its id, start and command, at the first look already', async () => {
  const b = box(), command = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe --noprofile --norc /tmp/gate-slot-test.Ab12/repo/scripts/framework/../../.deploy-temp/gate-1/gate-slot.sh g28-head bash -c "touch build.ran"'
  const at = (now) => seen({ rows: [p(23308, 77, T0, (now - T0) * 0.98)], commands: { 23308: command }, gone: [os.tmpdir().replaceAll('\\', '/') + '/gate-slot-test.Ab12/repo/scripts/framework/../../.deploy-temp/gate-1'], now, box: b })
  assert.deepEqual((await at(T0 + 9 * MIN)).said, [], 'a young program is not judged')
  const one = (await at(T0 + 40 * MIN)).said, two = (await at(T0 + 80 * MIN)).said
  assert.equal(one.length, 2)
  assert.match(one[0], /^LOOK a program of ours on no list: 23308 since 15 Jan \d\d:21, busy without a pause, its folder is gone: C:\\Program Files\\Git/)
  assert.equal(one[1], 'on no list: 23308 1.0 of a core for 40 min')
  assert.equal(two[0], one[0], 'the line that wakes the coordinator does not move')
  assert.equal(two[1], 'on no list: 23308 1.0 of a core for 80 min')
})

test('s2: the share counts from look to look: a program that was calm for hours is named 30 minutes after it became busy, and no more once it is calm', () => {
  const H = 60 * MIN, row = (cpu) => [p(5, 1, T0, cpu)]
  let r = busy(row(MIN), {}, T0 + 10 * H)
  assert.equal(r.hot.size, 0)
  r = busy(row(MIN + 0.9 * 20 * MIN), r.next, T0 + 10 * H + 20 * MIN)
  assert.equal(r.hot.size, 0, '20 minutes are not 30')
  r = busy(row(MIN + 0.9 * 45 * MIN), r.next, T0 + 10 * H + 45 * MIN)
  assert.equal(r.hot.get(5).minutes, 45)
  const short = busy(row(MIN + 0.9 * 45 * MIN), r.next, T0 + 10 * H + 46 * MIN)
  assert.deepEqual(short.next[5], r.next[5], 'a second look a minute later forgets nothing')
  r = busy(row(MIN + 0.9 * 45 * MIN + MIN), r.next, T0 + 10 * H + 75 * MIN)
  assert.equal(r.hot.size, 0)
  assert.equal(busy([p(5, 1, T0 + 11 * H, 1)], r.next, T0 + 11 * H + 31 * MIN).hot.size, 0, 'an id given to a later program starts anew')
  assert.equal(busy([{ ...p(5, 1, T0, 9 * H), cpu: undefined }, p(6, 1, T0, 9 * H, 'x', true), p(0, 0, 0, 9 * H)], {}, T0 + 9 * H).hot.size, 0)
})

test('s3: a job of the queue, a run of the small line, and all they started are on the list; a stranger is not ours', async () => {
  const now = T0 + 60 * MIN, C = 'node "C:/My-App-498/scripts/x.mjs"', hot = 59 * MIN
  const rows = [p(10, 1, T0, 0, 'node'), p(11, 10, T0 + 1, hot, 'node'), p(20, 1, T0, hot, 'node'), p(30, 1, T0, hot, 'game'), p(1, 0, 1, 0, 'explorer')]
  const { said, asked } = await seen({ rows, runs: [{ pid: 10, at: T0 + 5 }, { pid: 20, at: T0 - 5 }], commands: { 11: C, 20: C, 30: 'C:\\Games\\play.exe' }, now, box: box() })
  assert.equal(said.filter((l) => l.startsWith('LOOK')).length, 1)
  assert.match(said[0], / 20 since /, 'its record is older than the program: the id was given away')
  assert.ok(!asked.includes(11))
})

test('s4: left alone: the starter has ended and the folder is gone; with one of the two it is not named', async () => {
  const now = T0 + 15 * MIN, dead = 'node C:/My-App-499/scripts/a.mjs --out=C:/My-App-498/x', live = 'node C:/My-App-498/scripts/a.mjs'
  const rows = [p(1, 0, 1, 0, 'explorer'), p(2, 99, T0, 5), p(3, 1, T0, 5), p(4, 99, T0, 5), p(5, 99, T0 + 14 * MIN, 5)]
  const { said } = await seen({ rows, commands: { 1: 'explorer', 2: dead, 3: dead, 4: live, 5: dead }, gone: ['C:/My-App-499/scripts'], now, box: box() })
  assert.equal(said.length, 2)
  assert.match(said[0], / 2 since .*, its folder is gone: node C:\/My-App-499\//)
  assert.equal(said[1], 'on no list: 2 bash, no folder')
})

test('s5: the first folder of ours in a command line, however it is written', () => {
  const f = finder(FOLDERS, 'C:\\Me\\AppData\\Local\\Temp')
  assert.equal(f('bash "C:\\My App\\scripts\\framework\\a b.sh" x'), 'C:/My App/scripts/framework')
  assert.equal(f('bash /c/My-App-498/a.sh'), 'C:/My-App-498')
  assert.equal(f("bash -c 'cd C:/My-App-498 && node x'"), 'C:/My-App-498')
  assert.equal(f('node "C:/Side tool-two/s/x.py"'), 'C:/Side tool-two/s')
  assert.equal(f('bash /tmp/gate-x.1/repo/a.sh'), 'C:/Me/AppData/Local/Temp/gate-x.1/repo')
  assert.equal(f('node C:\\Me\\AppData\\Local\\Temp\\v\\t.mjs'), 'C:/Me/AppData/Local/Temp/v')
  for (const other of ['node C:\\x\\tsserver.js --c C:\\Me\\AppData\\Local\\Temp\\vscode-typescript\\1.tmp', 'C:/Games/tmp/x.exe', 'node server.mjs', 'x D:/data/tmp/y']) assert.equal(f(other), null, other)
})

test('s6: no key is printed, and never more than 120 characters', () => {
  const key = 'abcdefghijklmnopqrstuvwxyz123456'
  for (const c of [`node a --api-key ${key}`, `node a --token=${key}`, `X_KEY=${key} node a`, `node a sk-${key}`, `node a https://me:${key}@host/x`, `curl -H "Authorization: Bearer ${key}"`]) assert.ok(!shown(c).includes('abcdef'), shown(c))
  const cut = shown(`node ${'x'.repeat(RULE.length - 15)} sk-${key}`)
  assert.equal(cut.length, RULE.length); assert.ok(!cut.includes('abc'), cut)
})

test('s7: at most four are named, the busiest first; the rest is a number', async () => {
  const now = T0 + 60 * MIN, rows = [1, 2, 3, 4, 5, 6].map((n) => p(n, 99, T0 + n * MIN, 58 * MIN, 'node'))
  const { said } = await seen({ rows, commands: Object.fromEntries(rows.map((r) => [r.pid, `node C:/My-App-498/${r.pid}.mjs`])), now, box: box() })
  assert.deepEqual(said.map((l) => /(?:list: )(\d)/.exec(l)[1]), ['1', '2', '3', '4', '1'])
  assert.match(said[4], /; and 2 more$/)
})

test('s8: this PC tells the processor time and the command line of a real program', { skip: process.platform !== 'win32' }, async () => {
  const end = Date.now() + 400; while (Date.now() < end); // some processor time of our own
  const me = (await readPrograms()).find((r) => r.pid === process.pid), used = process.cpuUsage()
  assert.ok(me.cpu > 200 && me.cpu <= (used.user + used.system) / 1000 + 50, `${me.cpu} ${JSON.stringify(used)}`)
  assert.match((await commandsOf([process.pid])).get(process.pid), /stray-programs\.test\.mjs/)
  assert.equal(readFileSync(new URL('./stray-programs.mjs', import.meta.url), 'utf8').includes('.kill('), false, 'it only names')
})
