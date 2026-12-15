// Compare the visited screens only. The normal walk still owns the other gates.
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { appVersion } from './lane-admission.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const jsonFile = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))

const required = ['J1', 'J2'].map(job => ({
  device: 'phone', visit: 'phone-' + job, job, screen: job + '-assets'
}))
const sameVisit = (a, b) => a.device === b.device && a.visit === b.visit && a.job === b.job
const sameScreen = (a, b) => sameVisit(a, b) && a.screen === b.screen

function readWalk(dir) {
  const json = name => jsonFile(join(dir, name + '.json'))
  return {
    coverage: json('phone-coverage'), requests: json('requests'),
    chrome: json('chrome-errors'), errors: json('errors')
  }
}

function screenErrors(walk, target) {
  const { coverage, requests, chrome, errors } = walk
  const rows = coverage.screens.filter(row => sameScreen(row, target))
  const row = rows[0]
  if (rows.length !== 1 || row.complete !== true || row.view !== 'Canvas' ||
      !Number.isInteger(row.prior) || !Number.isInteger(row.request) || row.prior >= row.request) {
    throw new Error('incomplete visit')
  }
  for (const id of [row.prior, row.request]) {
    const matches = requests.filter(r => r.id === id && sameVisit(r, target))
    const r = matches[0]
    if (matches.length !== 1 || r.method !== 'GET' || r.assetJob !== target.job ||
        r.status !== 200 || r.finished !== true || r.failure ||
        (id === row.request && !sameScreen(r, target))) throw new Error('missing screen read')
  }
  // The same failure can appear in three streams. Deduplicate only within a
  // visit. Never match by HTTP status alone, by displayed text, or by time.
  const keys = new Set()
  let unknown = 0
  const responses = [...chrome.filter(e => e.event === 'response'), ...requests]
  for (const event of [...chrome, ...errors, ...requests.filter(r => r.status >= 400)]) {
    if (event.device === target.device && event.visit === target.visit &&
        (!event.screen || !event.job || event.job !== target.job)) {
      unknown++
      continue
    }
    if (!sameScreen(event, target)) continue
    const status = event.status
    const path = event.pathKey ?? event.resource?.pathKey
    if (!Number.isInteger(status) || status < 400 || status > 599 ||
        typeof path !== 'string' || !/^[0-9a-f]{20}$/.test(path)) {
      unknown++
      continue
    }
    // A console log without a verb needs a matching response on this visit.
    const verbs = new Set(responses.filter(e => sameScreen(e, target) &&
      e.status === status && (e.pathKey ?? e.resource?.pathKey) === path)
      .map(e => e.method).filter(Boolean))
    const verb = event.method || (verbs.size === 1 ? [...verbs][0] : null)
    if (!verb || !verbs.has(verb) || !/^(GET|HEAD|POST|OPTIONS|PUT|PATCH|DELETE)$/.test(verb)) {
      unknown++
      continue
    }
    keys.add(verb + ' ' + status + ' ' + path)
  }
  return { keys, unknown }
}

function validateWalk(walk, control) {
  const c = walk.coverage
  if (c.control !== control || !c.build || !c.serverHead || c.complete !== true ||
      c.serviceVerified !== true || c.teardownVerified !== true ||
      ![c.screens, walk.requests, walk.chrome, walk.errors].every(Array.isArray)) {
    throw new Error('incomplete control or lane evidence')
  }
}

function difference(baseline, actual) {
  const shared = [...actual].filter(key => baseline.has(key))
  const laneOnly = [...actual].filter(key => !baseline.has(key))
  const devOnly = [...baseline].filter(key => !actual.has(key))
  return { shared, laneOnly, devOnly }
}

export function compareWalkControl(dev, lane, expectedBuild, targets = required) {
  if (!expectedBuild || dev.coverage.build !== expectedBuild || !targets.length) {
    throw new Error('wrong control build')
  }
  validateWalk(dev, true)
  validateWalk(lane, false)
  const screens = targets.map(target => {
    const baseline = screenErrors(dev, target)
    const actual = screenErrors(lane, target)
    return { screen: target.screen, ...difference(baseline.keys, actual.keys),
      unknown: baseline.unknown + actual.unknown }
  })
  const separateFixes = screens.flatMap(s => s.shared.map(error => ({ screen: s.screen, error })))
  return { scope: 'visited screen HTTP errors only', screens, separateFixes,
    exit: screens.some(s => s.unknown) ? 2 : screens.some(s => s.laneOnly.length) ? 1 : 0 }
}

const fullSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const label = value => typeof value === 'string' && value.trim().length > 0
function signatures(errors) {
  if (!Array.isArray(errors) || !errors.every(label)) throw Error('Missing error signatures')
  return [...new Set(errors)].sort()
}

// Suite IDs identify the exact exercised selection and configuration. Error
// signatures must identify the failing test and cause, never just the exit code.
function scopes(kind, data, control) {
  const evidence = kind === 'walk' ? data.coverage : data
  if (evidence.control !== control || !fullSha(evidence.serverHead) ||
      evidence.complete !== true) throw Error('Incomplete evidence')
  let rows
  if (kind === 'walk') {
    validateWalk(data, control)
    rows = evidence.screens.map(({device, visit, job, screen}) => {
      const id = {device, visit, job, screen}
      if (!Object.values(id).every(label)) throw Error('Missing screen scope')
      const {keys, unknown} = screenErrors(data, id)
      if (unknown) throw Error('Unattributed errors')
      return {id, errors: [...keys].sort()}
    })
  } else {
    rows = data.sets.map(({id, complete, errors}) => {
      if (!label(id) || complete !== true) throw Error('Incomplete suite')
      return {id, errors: signatures(errors)}
    })
  }
  if (!rows.length || new Set(rows.map(r => JSON.stringify(r.id))).size !== rows.length) {
    throw Error('Missing or duplicate scope')
  }
  return {serverHead: evidence.serverHead, rows}
}

// Publish each exercised scope once. Concurrent readers see a whole record
// or a gap. Concurrent writers cannot silently replace a previous failure.
function publish(file, record) {
  const temp = file + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(record), {flag: 'wx'})
  try {
    linkSync(temp, file)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  } finally {
    unlinkSync(temp)
  }
}

export function sharedControl(cwd, action, kind, data) {
  if (!['check', 'record', 'compare'].includes(action) || !['walk', 'suite'].includes(kind)) {
    throw Error('Unknown control operation')
  }
  const record = action === 'record'
  const {serverHead, rows} = scopes(kind, data, record)
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000
  }).trim()
  const dev = git('rev-parse', '--verify', 'refs/heads/dev')
  const version = appVersion(cwd, dev)
  if (record && serverHead !== dev) {
    git('merge-base', '--is-ancestor', serverHead, dev)
    if (appVersion(cwd, serverHead) !== version) throw Error('Stale dev control')
  }
  const dir = join(cwd, '.deploy-temp', 'dev-controls', version)
  if (record) mkdirSync(dir, {recursive: true})
  const missing = [], results = [], separateFixes = []
  for (const {id, errors} of rows) {
    const key = JSON.stringify([kind, id])
    const file = join(dir, createHash('sha256').update(key).digest('hex') + '.json')
    if (record) publish(file, {version, serverHead, kind, id, errors})
    let saved
    try {
      saved = jsonFile(file)
    } catch (error) {
      if (record || error.code !== 'ENOENT') throw error
      missing.push(id)
      continue
    }
    if (saved.version !== version || !fullSha(saved.serverHead) ||
        JSON.stringify([saved.kind, saved.id]) !== key) throw Error('Wrong control')
    const baseline = signatures(saved.errors)
    if (record && JSON.stringify(baseline) !== JSON.stringify(errors)) throw Error('Conflicting control')
    const result = {id, controlHead: saved.serverHead}
    if (action === 'compare') {
      Object.assign(result, difference(new Set(baseline), new Set(errors)))
      for (const error of result.shared) separateFixes.push({id, error})
    }
    results.push(result)
  }
  if (git('rev-parse', '--verify', 'refs/heads/dev') !== dev) throw Error('Dev moved')
  return {version, kind, serverHead, missing, results, separateFixes,
    exit: missing.length ? 2 : results.some(r => r.laneOnly?.length) ? 1 : 0}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [dev, lane, expected] = process.argv.slice(2)
    if (process.argv.length !== 5) throw Error('Usage')
    const result = ['check', 'record', 'compare'].includes(dev)
      ? sharedControl(root, dev, lane, lane === 'walk' ? readWalk(expected) : jsonFile(expected))
      : compareWalkControl(readWalk(dev), readWalk(lane), expected)
    console.log(JSON.stringify(result))
    process.exitCode = result.exit
  } catch {
    console.error('Control incomplete or conflicting. Check dev version, scopes, services and teardown.')
    process.exitCode = 2
  }
}
