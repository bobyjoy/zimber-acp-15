'use strict'

// Only the holder of the shared heavy slot writes this ledger. Helpers own
// their children and retain the command in memory; no replay of commands on disk.
const fs = require('node:fs')
const { join } = require('node:path')
const { freemem } = require('node:os')
const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const GiB = 1024 ** 3
const stamp = () => new Date().toISOString()
const list = root => join(root, '.planning', 'workstreams', 'dev', 'HEAVY-PAUSES.json')
const registry = root => join(root, '.deploy-temp', 'managed-work')
const live = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}
function read(path, fallback) {
  try { return JSON.parse(fs.readFileSync(path, 'utf8')) }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
}
function write(path, value) {
  const tmp = path + '.' + randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  fs.renameSync(tmp, path)
}
function state(root) {
  return read(list(root), { peaks: {}, pauses: [], active: null })
}
function helpers(root) {
  const dir = registry(root)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).map(name => {
    try { return read(join(dir, name), null) } catch { return null }
  }).filter(item => item && live(item.pid))
}
function pauseAlert(root) {
  try {
    const data = state(root)
    const active = live(data.active?.pid) ? data.active : null
    const orphaned = data.pauses.filter(p => !p.resumedAt && p.job !== active?.id)
    const lines = []
    if (active) lines.push(active.label + ' stop ' + active.stopGiB + ' GiB')
    if (orphaned.length) lines.push('RESUME REQUIRED ' +
      orphaned.map(p => p.what + ' (' + p.by + ' ended)').join(', '))
    return lines.join(' | ')
  } catch { return 'RESUME CHECK unavailable: HEAVY-PAUSES.json' }
}
function jobType(walk, args) {
  if (walk) return 'signed-in-walk'
  const words = args.join(' ')
  const mode = /--experimental-build-mode (compile|generate)\b/.exec(words)
  if (mode) return 'build-' + mode[1]
  if (words.includes('next-16-typecheck.cjs')) return 'build-types'
  if (/\bbuild\b/.test(words)) return 'build'
  if (/\btsc\b/.test(words)) return 'typescript'
  return /\btest:[\w:-]+/.exec(words)?.[0] || 'suite'
}
function needFor(peak) {
  // An incomplete run measured a lower bound. Reserve a margin for the next step.
  if (!peak?.bytes) return 0
  return peak.stopped ? Math.ceil(peak.bytes * 1.1) : peak.bytes
}
function ownerCandidates() {
  if (process.platform !== 'win32') return 'check open apps'
  // Only process names and aggregate memory. No window titles, commands or PID actions.
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object WorkingSet64 -Descending | Select-Object -First 4 | ForEach-Object { $_.ProcessName + ' ' + [math]::Round($_.WorkingSet64/1GB,2) + ' GiB' }"],
    { windowsHide: true, timeout: 5000, encoding: 'utf8' }).trim().split(/\r?\n/).join(', ')
  } catch { return 'visible program measurements unavailable' }
}
async function acknowledged(root, item, paused) {
  const until = Date.now() + 15000
  do {
    const actual = helpers(root).find(h => h.id === item.helper)
    if (!actual) return false
    if (paused ? actual.pausedBy === item.job : !actual.pausedBy) return true
    await delay(250)
  } while (Date.now() < until)
  return false
}

async function withMemory(root, label, type, execute, free = freemem, programs = ownerCandidates) {
  const data = state(root)
  if (live(data.active?.pid)) throw Error('Heavy job already active')
  // Only the exclusive interactive walk has a lower stop. Pass this same
  // value to the live monitor so admission and the running job agree.
  const stopGiB = type === 'signed-in-walk' ? 2 : 4
  const job = { id: randomUUID(), pid: process.pid, label, type, startedAt: stamp(), stopGiB }
  const last = data.peaks[type]
  job.need = needFor(last)
  data.active = job
  const save = () => write(list(root), data)
  const mine = () => data.pauses.filter(p => p.job === job.id)
  save()
  let code = 1
  try {
    const required = job.need + stopGiB * GiB
    // Only opt-in, restart-safe work owned by our own supervisor can be paused.
    for (const helper of helpers(root).sort((a,b) => b.distance - a.distance)) {
      if (free() >= required) break
      const item = { what: helper.label, by: label, job: job.id, helper: helper.id, pausedAt: stamp() }
      data.pauses.push(item)
      save()
      if (!await acknowledged(root, item, true)) throw Error('Pause unconfirmed: ' + helper.label)
    }
    job.freeStart = free()
    if (job.freeStart < required) {
      const missing = (required - job.freeStart) / GiB
      console.error('gate-slot: ' + label + ' needs ' + (Math.ceil(missing*100)/100).toFixed(2) +
        ' GiB more. Open programs: ' + programs())
      return (code = 75)
    }
    console.error('gate-slot: ' + type + ' free ' + (job.freeStart/GiB).toFixed(2) + ' GiB, need ' +
      (job.need ? (job.need/GiB).toFixed(2) + ' GiB' : 'first real run') + ', reserve ' + stopGiB + ' GiB')
    save()
    let peak = 0
    const observe = bytes => { peak = Math.max(peak, bytes || 0) }
    try {
      code = await execute(observe, stopGiB)
      return code
    } finally {
      if (peak) data.peaks[type] = { bytes: peak, stopped: code === 125, label, time: stamp() }
    }
  } finally {
    data.last = { ...job, endedAt: stamp(), code }
    data.active = null
    save() // immediately release every helper, even on failure, guard stop or launch error
    for (const item of mine()) {
      if (await acknowledged(root, item, false)) item.resumedAt = stamp()
      else console.error('gate-slot: RESUME REQUIRED ' + item.what)
    }
    save()
  }
}

// The parent alone can stop and restart its own child. If the heavy launcher
// disappears, PID liveness releases the pause even before a coordinator round.
async function supervise(root, label, distance, start) {
  if (!Number.isSafeInteger(distance) || distance < 0) throw Error('Invalid merge distance')
  const item = { id: randomUUID(), label, distance, pid: process.pid }
  const path = join(registry(root), item.id + '.json')
  fs.mkdirSync(registry(root), {recursive:true})
  let worker
  try {
    for (;;) {
      const data = state(root)
      const pause = live(data.active?.pid) && data.pauses.find(p => p.job === data.active.id && p.helper === item.id)
      if (pause && !item.pausedBy) {
        if (worker) { await worker.stop(); worker = null }
        item.pausedBy = pause.job
        write(path, item)
      } else if (!pause && !worker) {
        worker = start()
        item.pausedBy = null
        write(path, item)
      }
      if (worker && worker.done) return worker.code
      await delay(250)
    }
  } finally {
    if (worker && !worker.done) await worker.stop()
    fs.rmSync(path, {force:true})
  }
}

module.exports = { withMemory, supervise, pauseAlert, jobType, needFor }
