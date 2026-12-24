import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./left-runs.cjs', import.meta.url))
const tick = (file) => spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, LEFT_RUNS_FILE: file, NODE_NO_WARNINGS: '1' } })

test('an ended run is told with its exit, a going one stays quiet in the list, an old one leaves it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'left-runs-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'left.txt'), log = (n) => join(dir, `${n}.log`), hourAgo = new Date(Date.now() - 3600e3)
  for (const n of ['ended', 'going', 'old']) writeFileSync(log(n), 'x')
  writeFileSync(`${log('ended')}.exit`, '1'); writeFileSync(`${log('old')}.exit`, '0'); utimesSync(`${log('old')}.exit`, hourAgo, hourAgo)
  writeFileSync(file, [log('ended'), log('going'), log('old'), log('ended'), ''].join('\n'))
  const r = tick(file)
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim(), `LOOK left runs ended: ${log('ended')} exit 1`)
  assert.equal(readFileSync(file, 'utf8'), `${log('ended')}\n${log('going')}\n`)
})

test('without a list there is nothing to say', () => {
  const r = tick(join(tmpdir(), 'no-such-left-runs.txt'))
  assert.equal(r.status, 0); assert.equal(r.stdout, '')
})
