import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cleanupTool, keep, whyKept } from './disk-keeper.mjs'

const world = (gib, folders, gain = 3, extra = {}) => {
  const calls = []
  let left = folders
  return { calls, free: () => gib, run: (a) => {
    calls.push(a.join(' '))
    if (extra[a.join(' ')]) return extra[a.join(' ')]
    if (a[0] === '--run' && left > 0) { left--; gib += gain; return { code: 0, out: 'CLEANUP removed C:/x, free C: 1 GB\n' } }
    return { code: 0, out: '' }
  } }
}

test('enough space: the tool is not started and the tick stays silent', () => {
  const w = world(65, 5)
  assert.deepEqual(keep({ coordinates: false, ...w }), [])
  assert.deepEqual(w.calls, [])
})
test('low: folders go one after the other until there is enough', () => {
  const w = world(60, 9)
  assert.match(keep({ coordinates: false, ...w })[0], /^DISK KEEPER: 2 folder\(s\) removed, 60 -> 66 GiB free$/)
  assert.deepEqual(w.calls, ['--run', '--run'])
})
test('a round ends after its limit', () => {
  const w = world(40, 99, 1)
  assert.match(keep({ coordinates: false, ...w })[0], /4 folder\(s\) removed, 40 -> 44/)
  assert.equal(w.calls.filter((c) => c === '--run').length, 4)
})
test('nothing to remove: the old scratch is tried, then the reasons are told, never silence', () => {
  const w = world(52, 0, 0, { '--dry': { code: 0, out: 'refused C:/a: dirty (git status)\nrefused C:/b: dirty (x)\nrefused C:/c: tip 1234 is not in dev\n' } })
  const [l] = keep({ coordinates: false, ...w })
  assert.deepEqual(w.calls, ['--run', '--scratch --run', '--dry'])
  assert.match(l, /Kept: 2 with unsaved changes, 1 code not merged yet -> free space/)
})
test('a tool that fails is an alarm', () => {
  const w = world(52, 0, 0, { '--run': { code: 1, out: 'boom' } })
  assert.match(keep({ coordinates: false, ...w })[0], /the tool FAILED: boom -> repair it now/)
})
test('while Codex coordinates, and in a dry call, nothing is started', () => {
  for (const o of [{ coordinates: true }, { coordinates: false, dry: true }]) {
    const w = world(40, 9)
    assert.equal(keep({ ...w, ...o }).length, 1)
    assert.deepEqual(w.calls, [])
  }
})
test('unreadable space is told', () => assert.match(keep({ coordinates: false, free: () => NaN, run: () => assert.fail() })[0], /unreadable/))
test('--force is never passed', () => {
  const w = world(40, 0)
  keep({ coordinates: false, ...w })
  assert.ok(w.calls.every((c) => !c.includes('force')))
})
test('no reasons in an empty list', () => assert.equal(whyKept(''), ''))
// The fault itself: the rule stood in the manual, no line of the tick started it.
test('the self tick starts the keeper', () => {
  const tick = readFileSync(new URL('./claude-self-tick.sh', import.meta.url), 'utf8')
  assert.match(tick, /^node "\$HERE\/disk-keeper\.mjs"/m)
})
test('without a cleanup tool a low disk is told with the setting to fill in, and enough space stays silent', () => {
  assert.match(keep({ coordinates: false, free: () => 60, run: '' })[0], /60 GiB free, cleaning starts under 65, but no cleanup tool is set \(cleanupTool in/)
  assert.deepEqual(keep({ coordinates: false, free: () => 65, run: '' }), [])
})
test('the tool comes from the setting or the environment; broken settings are never read as none', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'keeper-')); t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.equal(cleanupTool(root, {}), '')
  mkdirSync(join(root, '.planning')); const file = join(root, '.planning/acp-limits.json')
  writeFileSync(file, '{}'); assert.equal(cleanupTool(root, {}), '')
  writeFileSync(file, '{"cleanupTool":"tools/clean.mjs"}'); assert.equal(cleanupTool(root, {}), resolve(root, 'tools/clean.mjs'))
  assert.equal(cleanupTool(root, { ACP_CLEANUP_TOOL: 'other.mjs' }), resolve(root, 'other.mjs'))
  writeFileSync(file, '{'); assert.throws(() => cleanupTool(root, {}))
})
test('the command runs outside a project without a crash', () => {
  execFileSync(process.execPath, [new URL('./disk-keeper.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1').replaceAll('%20', ' '), '--dry'], { cwd: tmpdir(), stdio: 'pipe' })
})
