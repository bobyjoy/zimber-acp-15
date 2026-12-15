import test from 'node:test'
import assert from 'node:assert/strict'
import {sweepPlan} from './sweep-plan.mjs'

const unit = {id: 'unit', mainPcSeconds: 100, secondPcSeconds: 125}
const lint = {id: 'lint', mainPcSeconds: 40, secondPcSeconds: 90}
const walk = {id: 'walk', mainPcSeconds: 85}

test('balances predicted finish times across disjoint whole sets including main PC-only work', () => {
  const result = sweepPlan({sets: [unit, lint, walk]})
  assert.deepEqual(result, {mainPc: {sets: ['lint', 'walk'], finishSeconds: 125},
    secondPc: {sets: ['unit'], finishSeconds: 125}, finishSeconds: 125, gapSeconds: 0, exact: true})
})

test('counts existing work on both machines and avoids unnecessary delay', () => {
  const input = {sets: [walk, unit, lint], mainPcSeconds: 25, secondPcSeconds: 170}
  const result = sweepPlan(input)
  assert.deepEqual(result.secondPc.sets, [])
  assert.equal(result.finishSeconds, 250)
  const busy = sweepPlan({...input, mainPcSeconds: 400})
  assert.deepEqual(busy.mainPc.sets, ['walk'])
  assert.equal(busy.secondPc.finishSeconds, 385)
})

test('respects second PC only assignments', () => {
  const result = sweepPlan({sets: [unit, {id: 'pc', secondPcSeconds: 20}]})
  assert.equal(result.finishSeconds, 100)
  assert.deepEqual(result.secondPc.sets, ['pc'])
})

test('ambiguous estimates, missing eligibility and duplicate sets cannot produce a plan', () => {
  for (const sets of [[], [unit, unit], [{id: 'none'}], [{...unit, id: ' '}],
    [{...unit, secondPcSeconds: 0}], [{...unit, mainPcSeconds: '3'}]]) {
    assert.throws(() => sweepPlan({sets}))
  }
  assert.throws(() => sweepPlan({sets: [unit], mainPcSeconds: -1}))
})
