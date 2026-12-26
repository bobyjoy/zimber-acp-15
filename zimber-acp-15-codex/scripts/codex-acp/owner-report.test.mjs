import assert from 'node:assert/strict'
import test from 'node:test'
import { count, due, inRange, planStates, table, replacedPlans } from './owner-report.mjs'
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
  const now = count(planStates(branches, tracks, { from: 600 }), tracks)
  assert.deepEqual(now.nameless, ['800'])
  const text = table(now, { landed: 0, rows: [{ name: 'A', joined: 0, finished: 2, building: 0, open: 0 }] })
  assert.match(text, /\| A \| 1 \(\+1\) \| 1 \(-1\) \| 0 \| 0 \|/)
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
