import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareWalkControl, sharedControl } from './compare-walk-control.mjs'

function visit(control) {
  const screens = ['J1', 'J2'].map((job, i) => ({
    device: 'phone', visit: 'phone-' + job, job, screen: job + '-assets',
    view: 'Canvas', complete: true, request: i * 2 + 2, prior: i * 2 + 1
  }))
  const coverage = { control, serverHead: control ? 'main' : 'test', build: control ? 'dev' : 'lane',
    complete: true, serviceVerified: true, teardownVerified: true, screens }
  const requests = screens.flatMap(row => [row.prior, row.request].map(id => ({
    ...row, id, method: 'GET', status: 200, finished: true, assetJob: row.job
  })))
  const chrome = screens.map((row, i) => ({
    ...row, event: 'response', status: 404, method: 'GET', pathKey: String(i).repeat(20)
  }))
  const errors = chrome.map(({ method, ...row }) => ({ ...row, event: 'log', kind: 'error' }))
  return { coverage, requests, errors, chrome }
}

test('reports identical phone failures once per screen as separate dev fixes', () => {
  const result = compareWalkControl(visit(true), visit(false), 'dev')
  assert.equal(result.exit, 0)
  assert.deepEqual(result.separateFixes.map(f => f.screen), ['J1-assets', 'J2-assets'])
})

test('a different path, status or verb is never a dev match', () => {
  for (const change of [{ pathKey: '1'.repeat(20) }, { status: 500 }, { method: 'POST' }]) {
    const lane = visit(false)
    Object.assign(lane.chrome[0], change)
    lane.errors = []
    const result = compareWalkControl(visit(true), lane, 'dev')
    assert.equal(result.exit, 1)
    assert.equal(result.screens[0].laneOnly.length, 1)
  }
})

test('a request record can confirm a console error without a Chrome response', () => {
  const lane = visit(false)
  lane.requests.push(...lane.chrome.map(({ pathKey, ...r }) => ({ ...r, resource: { pathKey } })))
  lane.chrome = []
  assert.equal(compareWalkControl(visit(true), lane, 'dev').separateFixes.length, 2)
})

test('an absent error is reported as dev-only, never shared', () => {
  const lane = visit(false)
  lane.chrome = []
  lane.errors = []
  const result = compareWalkControl(visit(true), lane, 'dev')
  assert.equal(result.separateFixes.length, 0)
  assert.equal(result.screens[1].devOnly.length, 1)
})

test('unattributed errors need investigation, even for the same status', () => {
  for (const change of [{pathKey: null}, {status: null}, {screen: null}, {job: null}]) {
    const lane = visit(false)
    Object.assign(lane.errors[0], change)
    assert.equal(compareWalkControl(visit(true), lane, 'dev').exit, 2)
  }
  const dev = visit(true)
  dev.chrome = []
  assert.equal(compareWalkControl(dev, visit(false), 'dev').exit, 2)
})

test('a stale build, missing visit or failed setup prevents a verdict', () => {
  for (const change of [{control: false}, {build:'other'}, {screens: []},
    {complete:false}, {teardownVerified:false}, {serviceVerified:false}]) {
    const dev = visit(true)
    Object.assign(dev.coverage, change)
    assert.throws(() => compareWalkControl(dev, visit(false), 'dev'))
  }
})

test('requires two distinct completed reads of the correct job on each device visit', () => {
  for (const change of [{finished:false}, {assetJob:'different'}, {status:503}, {method:'PUT'},
    {failure:'aborted'}, {device:'desktop'}, {visit:'other'}]) {
    const lane = visit(false)
    Object.assign(lane.requests[3], change)
    assert.throws(() => compareWalkControl(visit(true), lane, 'dev'))
  }
})

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'acp-control-'))
  t.after(() => rmSync(cwd, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', windowsHide: true}).trim()
  git('init', '-q', '-b', 'dev')
  const commit = (file, value) => {
    writeFileSync(join(cwd, file), value)
    git('add', '--', file)
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'change', '--', file)
    return git('rev-parse', 'HEAD')
  }
  return {cwd, commit, dev: commit('app.js', 'initial')}
}

test('one dev result covers multiple lanes across record commits, only missing scopes need work', t => {
  const {cwd, commit, dev} = repository(t)
  const run = (action, data) => sharedControl(cwd, action, 'suite', data)
  const first = {id: 'unit/test-a', complete: true, errors: ['test-a: read failed']}
  const second = {id: 'unit/test-b', complete: true, errors: []}
  const source = {control: true, complete: true, serverHead: dev, sets: [first]}
  const lane = {...source, control: false, serverHead: '1'.repeat(40), sets: [first, second]}
  assert.deepEqual(run('check', lane).missing, [first.id, second.id])
  run('record', source)
  commit('AGENTS.md', 'housekeeping')
  const gap = run('compare', lane)
  assert.equal(gap.exit, 2)
  assert.deepEqual(gap.missing, [second.id])
  assert.equal(run('record', {...source, sets: [second]}).exit, 0)
  assert.equal(run('check', lane).exit, 0)
  const other = run('compare', {...lane, serverHead: '2'.repeat(40),
    sets: [first, {...second, errors: first.errors}]})
  assert.equal(other.exit, 1)
  assert.deepEqual(other.results[1].laneOnly, first.errors)
  assert.deepEqual(other.separateFixes, [{id: first.id, error: first.errors[0]}])
  assert.throws(() => run('record', {...source, sets: [{...first, errors: []}]}), /Conflicting/)
  assert.equal(run('compare', lane).exit, 0)
  commit('app.js', 'updated')
  assert.deepEqual(run('check', lane).missing, [first.id, second.id])
  assert.throws(() => run('record', source), /Stale/)
})

test('shared screen evidence requires exact visits and keeps error identity', t => {
  const {cwd, dev} = repository(t)
  const run = (action, data) => sharedControl(cwd, action, 'walk', data)
  const control = visit(true), lane = visit(false)
  control.coverage.serverHead = dev
  lane.coverage.serverHead = '3'.repeat(40)
  run('record', control)
  assert.equal(run('compare', lane).separateFixes.length, 2)
  lane.errors = []
  lane.chrome[0].method = 'POST'
  assert.equal(run('compare', lane).exit, 1)
  for (const row of [...lane.coverage.screens, ...lane.requests, ...lane.chrome]) {
    if (row.job === 'J1') row.device = 'desktop'
  }
  const gap = run('check', lane)
  assert.equal(gap.exit, 2)
  assert.deepEqual(gap.missing, [{device: 'desktop', visit: 'phone-J1', job: 'J1', screen: 'J1-assets'}])
  control.chrome[0].pathKey = null
  assert.throws(() => run('record', control), /Unattributed/)
})

test('invalid or ambiguous reports cannot populate the shared cache', () => {
  const row = {id: 'unit', complete: true, errors: []}
  for (const sets of [[], [row, row], [{...row, complete: false}], [{...row, errors: ['']}], [{...row, errors: null}]]) {
    assert.throws(() => sharedControl('.', 'record', 'suite',
      {control: true, complete: true, serverHead: '4'.repeat(40), sets}), /scope|Incomplete|Missing/)
  }
})
