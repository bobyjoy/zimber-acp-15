// Plan only. Supply measured seconds on each eligible host, including setup.
// Omit secondPcSeconds for main PC-only sets. Top-level loads are seconds remaining.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

function seconds(value, minimum) {
  if (!Number.isSafeInteger(value) || value < minimum) throw Error('Expected whole seconds')
  return value
}

const finish = p => Math.max(p.mainPc, p.secondPc)
const gap = p => Math.abs(p.mainPc - p.secondPc)
const byFinish = (a, b) => finish(a) - finish(b) || gap(a) - gap(b)

export function sweepPlan({sets, mainPcSeconds = 0, secondPcSeconds = 0}) {
  if (!Array.isArray(sets) || !sets.length) throw Error('Supply whole test sets')
  const ids = new Set()
  let plans = [{mainPc: seconds(mainPcSeconds, 0), secondPc: seconds(secondPcSeconds, 0), choices: ''}]
  let exact = true
  for (const {id, mainPcSeconds: mainPc, secondPcSeconds: secondPc} of sets) {
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || ids.has(id)) {
      throw Error('Expected distinct set IDs')
    }
    ids.add(id)
    if (mainPc === undefined && secondPc === undefined) throw Error('No eligible machine for set')
    if (mainPc !== undefined) seconds(mainPc, 1)
    if (secondPc !== undefined) seconds(secondPc, 1)
    const next = []
    for (const p of plans) {
      if (mainPc !== undefined) next.push({mainPc: seconds(p.mainPc + mainPc, 0),
        secondPc: p.secondPc, choices: p.choices + 'L'})
      if (secondPc !== undefined) next.push({mainPc: p.mainPc,
        secondPc: seconds(p.secondPc + secondPc, 0), choices: p.choices + 'P'})
    }
    // Drop assignments that another assignment beats on both machines.
    // Bound the frontier on very large sweeps, retaining a range of splits.
    next.sort((a, b) => a.mainPc - b.mainPc || a.secondPc - b.secondPc)
    plans = []
    for (const p of next) if (!plans.length || p.secondPc < plans.at(-1).secondPc) plans.push(p)
    if (plans.length > 4096) {
      exact = false
      const best = plans.reduce((a, b) => byFinish(a, b) <= 0 ? a : b)
      plans = plans.filter((p, i) => p === best || i % 2 === 0 || i === plans.length - 1)
    }
  }
  const best = plans.sort(byFinish)[0]
  const assigned = host => sets.filter((_, i) => best.choices[i] === host).map(set => set.id)
  return {mainPc: {sets: assigned('L'), finishSeconds: best.mainPc},
    secondPc: {sets: assigned('P'), finishSeconds: best.secondPc},
    finishSeconds: finish(best), gapSeconds: gap(best), exact}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: sweep-plan.mjs <input.json>')
    console.log(JSON.stringify(sweepPlan(JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, '')))))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
