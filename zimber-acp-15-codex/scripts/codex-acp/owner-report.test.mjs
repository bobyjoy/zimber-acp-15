import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { count, due, inRange, main, openWork, planStates, table, replacedPlans, workReport } from './owner-report.mjs'
import { frameworkUrl } from './layout.mjs'
const { plansOf } = await import(frameworkUrl('plan-tracker.mjs'))

const p = (id, k) => `.planning/phases/${id.split('-')[0]}-x/${id}-${k}.md`
const tracks = [{ name: 'A', branches: ['a', 'a-round-2'], phases: ['650-660'] }, { name: 'B', branches: ['b'], phases: ['700'] }]
const branches = [
  { branch: 'dev', files: [p('650-01', 'PLAN'), p('650-01', 'SUMMARY'), p('651-01', 'PLAN'), p('700-01', 'PLAN'), p('700-02', 'PLAN'), p('800-01', 'PLAN'), p('12-01', 'PLAN')] },
  { branch: 'a-round-2', files: [p('650-01', 'SUMMARY'), p('651-01', 'SUMMARY')] },
  { branch: 'work', files: [p('652-01', 'PLAN'), p('652-01', 'SUMMARY'), p('700-01', 'PROGRESS')] },
]
test('o1: each plan has one state: landed, in the track, waits, being built, not started', () => {
  const by = Object.fromEntries(planStates(branches, tracks, { from: 600 }).map((x) => [x.id, `${x.track}:${x.state}`]))
  assert.deepEqual(by, { '650-01': 'A:landed', '651-01': 'A:joined', '700-01': 'B:building', '700-02': 'B:open', '800-01': ':open', '652-01': 'A:finished' })
})
test('o2: a phase without a track is named, and the change since the last table is shown', () => {
  const now = openWork(branches, { tracks, from: 600 }, { sessions: [] })
  assert.deepEqual(now.nameless, ['800'])
  const text = table(now, { landed: 0, rows: [{ name: 'A', joined: 0, finished: 2, building: 0, open: 0 }] })
  assert.match(text, /\| A \| 1 \(\+1\) \| 1 \(-1\) \| 0 \| 0 \| 0 \| 0 \|/)
  assert.match(text, /in dev 1 \(\+1\)/)
  assert.match(text, /NO TRACK NAMED for phase 800/)
})
test('o3: due after the hours, at once after a landing, never at night', () => {
  const noon = new Date(2026, 11, 23, 12).getTime(), last = { at: noon - 2 * 3600e3, landed: 5 }
  assert.equal(due({ last, landed: 5, now: noon }), '')
  assert.match(due({ last, landed: 9, now: noon }), /^4 plans landed/)
  assert.match(due({ last, landed: 5, now: noon + 2 * 3600e3 }), /4\.0 h old/)
  assert.equal(due({ last, landed: 9, now: new Date(2026, 11, 24, 3).getTime() }), '')
  assert.match(due({ last: null, landed: 9, now: noon }), /no table/)
})
test('o4: a phase range', () => {
  assert.equal(inRange('655', '650-660'), true); assert.equal(inRange('661', '650-660'), false); assert.equal(inRange('700', '700'), true)
})
test('o5: a joined round that holds several tracks counts each plan for the track that names its phase', () => {
  const shared = tracks.map((t) => ({ ...t, branches: [...t.branches, 'round'] }))
  const by = Object.fromEntries(planStates([{ branch: 'round', files: [p('651-02', 'SUMMARY'), p('700-03', 'SUMMARY'), p('800-02', 'SUMMARY')] }], shared, { from: 600 }).map((x) => [x.id, `${x.track}:${x.state}`]))
  assert.deepEqual(by, { '651-02': 'A:joined', '700-03': 'B:joined', '800-02': 'A:joined' })
})
test('o6: a card of a part without its own plan counts through its parent plan', () => {
  const by = Object.fromEntries(planStates([{ branch: 'x', files: [p('651-02', 'PLAN'), p('651-02a', 'PROGRESS'), p('651-03', 'SUMMARY'), p('651-03b', 'PROGRESS'), p('651-04a', 'PROGRESS')] }], tracks, { from: 600 }).map((x) => [x.id, x.state]))
  assert.deepEqual(by, { '651-02': 'building', '651-03': 'finished', '651-04a': 'building' })
})
test('o7: a plan that another plan replaced is no open work', () => {
  const by = Object.fromEntries(planStates([{ branch: 'x', files: [p('651-02', 'PLAN'), p('651-03', 'PLAN'), p('651-03', 'SUMMARY'), p('651-04', 'PLAN')] }], tracks, { from: 600, replaced: ['651-02', '651-03', '999-01'] }).map((x) => [x.id, x.state]))
  assert.deepEqual(by, { '651-03': 'finished', '651-04': 'open' })
  const git = () => 'dev:.planning/phases/634-x/634-01-PLAN.md\ndev:.planning/phases/634-x/634-02-PLAN.md\n'
  assert.deepEqual(replacedPlans(git), ['634-01', '634-02'])
  assert.deepEqual(replacedPlans(() => { throw new Error('1') }), [])
})
test('o8: a plan joined through the round of another track counts for the track that names its phase, without a branch of its own', () => {
  const three = [...tracks, { name: 'C', branches: [], phases: ['9300-9399'] }]
  const by = Object.fromEntries(planStates([{ branch: 'a', files: [p('9331-04', 'SUMMARY')] }, { branch: 'other:x', files: [p('9337-01', 'SUMMARY')] }], three, { from: 600 }).map((x) => [x.id, `${x.track}:${x.state}`]))
  assert.deepEqual(by, { '9331-04': 'C:joined', '9337-01': 'C:finished' })
})
test('o9: a plan split into letters is done when every letter has its summary', () => {
  const files = [p('651-01', 'PLAN'), p('651-01a', 'SUMMARY'), p('651-01b', 'SUMMARY'), p('651-02', 'PLAN'), p('651-02a', 'SUMMARY'), p('651-02b', 'PLAN'), p('651-03', 'PLAN'), p('651-03b', 'SUMMARY')]
  const by = Object.fromEntries(planStates([{ branch: 'x', files }], tracks, { from: 600 }).map((x) => [x.id, x.state]))
  assert.deepEqual(by, { '651-01a': 'finished', '651-01b': 'finished', '651-02': 'open', '651-02a': 'finished', '651-02b': 'open', '651-03': 'open', '651-03b': 'finished' })
})
test('o10: a closed plan counts nowhere, also when a branch holds its summary; a joint summary counts for each plan it names', () => {
  const files = [p('651-01', 'PLAN'), p('651-01', 'SUMMARY'), p('651-02', 'PLAN'), p('651-07', 'PLAN'), p('651-08', 'PLAN'), p('651-07-08', 'SUMMARY'), p('9900-02c-1', 'SUMMARY')]
  const by = Object.fromEntries(planStates([{ branch: 'x', files }], tracks, { from: 600, closed: ['651-01', '651-02'] }).map((x) => [x.id, x.state]))
  assert.deepEqual(by, { '651-07': 'finished', '651-08': 'finished' })
  assert.deepEqual(plansOf('759-07-08a-09'), ['759-07', '759-08a', '759-09'])
  assert.deepEqual(plansOf('759-07-08', ['759-07']), ['759-08'])
  assert.deepEqual(plansOf('712-06-DBCONTRACT'), ['712-06-DBCONTRACT'])
})

const NOW = Date.parse('2026-12-29T09:00:00Z')
const live = (name, lastCall = NOW) => ({ name, role: 'helper', status: 'active', lastCall })
test('o11: a saved card alone is paused; only a helper with a fresh model call works, and its name stands in the table', () => {
  const row = (sessions) => openWork(branches, { tracks, from: 600 }, { sessions, now: NOW }).rows.find((r) => r.name === 'B')
  assert.deepEqual([row([]).working, row([]).paused, row([]).open], [0, 1, 1])
  const busy = row([live('p700_01__fix')])
  assert.deepEqual([busy.working, busy.paused, busy.workers], [1, 0, ['p700_01__fix']])
  assert.equal(row([live('p700_01__fix', NOW - 11 * 60000)]).working, 0)
  assert.match(table(openWork(branches, { tracks, from: 600 }, { sessions: [live('p700_01__fix')], now: NOW })), /\| B \| 0 \| 0 \| 1 \| 0 \| 1 \| 0 \| p700_01__fix \|/)
})
test('o12: without a helper list the table says what it cannot know', () => {
  assert.match(table(openWork(branches, { tracks, from: 600 })), /No Codex helper list here/)
  assert.doesNotMatch(table(openWork(branches, { tracks, from: 600 }, { sessions: [] })), /No Codex helper list/)
})
test('o13: work without a plan file is listed once, a draft waits for its review, a release row is no plan', () => {
  const rule = (stage) => ({ stage, area: 'x', reason: 'next step' })
  const policy = { rules: new Map([['U19', rule('plan')], ['U20', rule('plan')], ['S1', rule('release')], ['700-02', rule('build')]]) }
  const files = ['.planning/workstreams/drafts/19-PLAN.md']
  const here = openWork([...branches, { branch: 'x', files }], { tracks, from: 600, drafts: '.planning/workstreams/drafts' }, { policy, sessions: [], now: NOW })
  assert.deepEqual(here.listed, ['U19 (draft written, review pending)', 'U20 (no plan yet)'])
  assert.equal(here.work.find((w) => w.id === 'U19').step, 'review')
  assert.equal(here.work.find((w) => w.id === '700-02').step, 'build')
  assert.match(table(here), /Listed work outside the tracks: U19 .*U20/)
})
test('o14: a real repository: the table works without a work list, the round report refuses to call that "nothing to do"', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'acp-owner-')); t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (f, text) => { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text) }
  const git = (...a) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', ...a], { cwd: root, stdio: 'pipe' })
  git('init', '-q', '-b', 'dev')
  put(p('700-01', 'PLAN'), 'plan'); put(p('700-02', 'PLAN'), 'plan'); put('.planning/workstreams/dev/OWNER-REPORT.json', JSON.stringify({ tracks }))
  put('.deploy-temp/keep', '')
  git('add', '--', '.planning'); git('commit', '-qm', 'base'); git('switch', '-qc', 'b'); put(p('700-01', 'SUMMARY'), 'done'); git('add', '--', '.planning'); git('commit', '-qm', 'work'); git('switch', '-q', 'dev')
  const thread = process.env.CODEX_THREAD_ID; delete process.env.CODEX_THREAD_ID; t.after(() => { if (thread) process.env.CODEX_THREAD_ID = thread })
  const said = []
  assert.equal(await main(['--sent'], { root, log: (l) => said.push(l) }), 0)
  assert.match(said[0], /\| B \| 1 \| 0 \| 0 \| 0 \| 1 \| 0 \|/)
  assert.throws(() => workReport(root, Date.now(), []), /PARALLEL-WORK\.md/)
  put('.planning/codex/PARALLEL-WORK.md', 'Holds reviewed 2026-12-29T09:00:00Z. Check again after a day.\n\n| Item | Step | Area | Next |\n|---|---|---|---|\n| 700-02 | build | forms | Start it |\n')
  assert.deepEqual(workReport(root, Date.now(), []).work.map((w) => [w.id, w.step, w.area]), [['700-02', 'build', 'forms']])
})
