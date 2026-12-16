'use strict'

// The ledger remains readable without the writer lock. Helpers own their
// children and retain the command in memory; no replay of commands on disk.
const fs = require('node:fs')
const { join } = require('node:path')
const { freemem } = require('node:os')
const { randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const GiB = 1024 ** 3
const MiB = 1024 ** 2
const diskFloor = 50 * GiB
const WAIT = 76 // Retry from the same FIFO ticket, never retry a started command.
const NEXT_START_WALK = 'signed-in-walk:next-start'
// A completed dev walk measured in the source project's pause ledger (HEAVY-PAUSES.json).
// Budget the entire measured tree until next start has a measurement of its own.
const WALK_BASELINE = Object.freeze({
  bytes: 13330804736, stopped: false, label: '627-dev-ui-ed61c97f9c', time: '2026-12-14T23:00:34.492Z',
})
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
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
    fs.renameSync(tmp, path)
  } finally { fs.rmSync(tmp, { force: true }) }
}
function state(root) {
  return read(list(root), { peaks: {}, pauses: [], active: null })
}

// Use SQLite's process lock (automatically released on exit) only around
// admission and completion. Reload the JSON *under* the lock on each write.
async function locked(root, action) {
  const { DatabaseSync } = require('node:sqlite')
  fs.mkdirSync(registry(root), {recursive:true})
  const db = new DatabaseSync(join(registry(root), 'admission.sqlite'))
  try {
    for (;;) {
      try { db.exec('BEGIN IMMEDIATE'); break }
      catch (error) {
        if (error.errcode !== 5) throw error // SQLITE_BUSY
        await delay(50)
      }
    }
    return await action(state(root))
  } finally { db.close() }
}

// Keep active as the first live job for older readers and legacy solo runs.
function running(data) {
  return [data.active, ...(data.peers || [])].filter(job => live(job?.pid))
}
function save(root, data, jobs) {
  data.active = jobs[0] || null
  data.peers = jobs.slice(1)
  write(list(root), data)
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
    const active = running(data)
    const orphaned = data.pauses.filter(p => !p.resumedAt && !active.some(job => job.id === p.job))
    const lines = active.map(job => job.label + ' stop ' + job.stopGiB + ' GiB')
    if (orphaned.length) lines.push('RESUME REQUIRED ' +
      orphaned.map(p => p.what + ' (' + p.by + ' ended)').join(', '))
    return lines.join(' | ')
  } catch { return 'RESUME CHECK unavailable: HEAVY-PAUSES.json' }
}
function jobType(walk, args) {
  if (walk) return 'signed-in-walk'
  // Only a named suite launched directly can share. Shell wrappers, browser
  // walks and mixed commands cannot borrow a suite peak from their arguments.
  if (/^(?:.*[\\/])?npm(?:\.cmd)?$/i.test(args[0]) && /^(run|run-script)$/.test(args[1]) &&
      /^test:[\w:-]+$/.test(args[2])) return args[2]
  const words = args.join(' ')
  const mode = /--experimental-build-mode (compile|generate)\b/.exec(words)
  if (mode) return 'build-' + mode[1]
  if (words.includes('next-16-typecheck.cjs')) return 'build-types'
  if (/\bbuild\b/.test(words)) return 'build'
  if (/\btsc\b/.test(words)) return 'typescript'
  return 'suite'
}
function needFor(peak) {
  // An incomplete run measured a lower bound. Reserve a margin for the next step.
  if (!Number.isSafeInteger(peak?.bytes) || peak.bytes <= 0) return 0
  return peak.stopped ? Math.ceil(peak.bytes * 1.1) : peak.bytes
}

// Measured in the source project on 16 Dec, allocated outputs in three lanes. Largest suite report + log
// 6.65 MiB, tsbuildinfo 12.05, production .next 488.35. Allow scratch
// copies too. Browser profiles reached 66.25 MiB plus captures and logs.
// One dev walk alone wrote >5,300 MiB in .next/dev from 06:55–06:59 UTC.
function baselineMiB(type) {
  if (type === 'signed-in-walk') return 5500
  if (type === NEXT_START_WALK || /^test:.*\b(e2e|playwright)\b/.test(type)) return 160
  if (type === 'build-types' || type === 'typescript' || type === 'build-generate') return 32
  if (/^test:/.test(type)) return 16
  return 512 // production compile/build or an unclassified exclusive command
}
function diskFree(root) {
  const {bavail,bsize} = fs.statfsSync(root)
  return bavail * bsize
}
// The queued snapshot owns this calculation. A measured MiB override covers
// the whole remaining command (including split stages), never the floor or peers.
function diskPlan(root, type, {data = state(root), peers = running(data), available = diskFree,
  following = [], measuredMiB = process.env.ACP_DISK_GROWTH_MIB} = {}) {
  function estimate(stage) {
    const prior = data.diskPeaks?.[stage]?.bytes
    return Math.max(baselineMiB(stage) * MiB, Number.isSafeInteger(prior) ? prior : 0)
  }
  const margin = bytes => Math.ceil(bytes * 1.25)
  const growth = measuredMiB === undefined
    ? margin([type, ...following].reduce((sum, stage) => sum + estimate(stage), 0))
    : margin(Number(measuredMiB) * MiB)
  if (!Number.isSafeInteger(growth) || growth <= 0 ||
      (measuredMiB !== undefined && !/^\d+(?:\.\d+)?$/.test(measuredMiB))) {
    throw Error('Expected a positive measured ACP_DISK_GROWTH_MIB')
  }
  // Host free-space deltas cannot identify what a particular peer has
  // already written. Reserve its full possible remainder, including older
  // pinned jobs whose ledger rows predate the disk field.
  const reserved = peers.reduce((sum, peer) => {
    const bytes = peer.disk?.growth
    return sum + (Number.isSafeInteger(bytes) && bytes > 0 ? bytes : margin(estimate(peer.type)))
  }, 0)
  const required = diskFloor + growth + reserved
  const free = available(root)
  if (!Number.isSafeInteger(free) || free < 0 || !Number.isSafeInteger(required)) {
    throw Error('Cannot determine disk budget')
  }
  const shortfall = Math.max(0, required - free)
  const reason = shortfall ? 'cannot admit ' + type + ' disk short ' + shortfall +
    (shortfall === 1 ? ' byte (' : ' bytes (') + Math.ceil(shortfall / MiB) + ' MiB rounded up). Free ' +
    free + ' bytes, need 50 GiB + ' +
    growth + ' bytes for job + ' + reserved + ' bytes for peers. Replan before retry.' : undefined
  return {free, growth, reserved, measuredMiB, shortfall, reason}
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

async function withMemory(root, label, type, execute, free = freemem, programs = ownerCandidates, gate, disk = {}) {
  const stopGiB = type === 'signed-in-walk' || type === NEXT_START_WALK ? 2 : 4
  const job = { id: randomUUID(), pid: process.pid, label, type, startedAt: stamp(), stopGiB }
  let code = 1, peak = 0, registered = false
  try {
    const status = await locked(root, async data => {
      const peers = running(data)
      if (gate && !gate.ready(peers)) return WAIT
      job.need = needFor(data.peaks[type])
      if (type === NEXT_START_WALK && !job.need) {
        job.need = needFor(WALK_BASELINE)
        job.baseline = WALK_BASELINE
      }
      job.shared = /^test:[\w:-]+$/.test(type) && !/\b(e2e|playwright|walk|build|watch)\b/i.test(type) && job.need > 0
      // The monitor records a peak, not current usage. Reserve the full
      // remaining worst case even for peers which have only just spawned.
      if (peers.length && (!job.shared || peers.some(p => !p.shared || !p.need))) return WAIT
      job.reserved = peers.reduce((sum, p) => sum + p.need, 0)
      const required = job.need + job.reserved + stopGiB * GiB
      if (peers.length && free() < required) return WAIT

      // Pauses remain exclusive. A helper resuming when its owner finishes
      // must not take memory reserved by another suite.
      const jobs = [...peers, job]
      for (const helper of helpers(root).sort((a,b) => b.distance - a.distance)) {
        if (free() >= required || peers.length) break
        job.shared = false
        const item = { what: helper.label, by: label, job: job.id, helper: helper.id, pausedAt: stamp() }
        data.pauses.push(item)
        save(root, data, jobs)
        registered = true
        if (!await acknowledged(root, item, true)) throw Error('Pause unconfirmed: ' + helper.label)
      }
      job.freeStart = free()
      if (peers.length && job.freeStart < required) return WAIT
      if (gate) job.slot = gate.slot
      // Re-read after the FIFO wait and any helper acknowledgements, under
      // the same admission lock as RAM. Refusal is terminal, never WAIT.
      job.disk = diskPlan(root, type, {...disk, data, peers})
      if (peers.length && !job.disk.shortfall) {
        job.disk.concurrent = true
        for (const peer of peers) if (peer.disk) peer.disk.concurrent = true
      }
      save(root, data, jobs)
      registered = true
      function refuse(resource, shortfall, reason) {
        job.refusal = { resource, shortfall, reason, refusedAt: stamp() }
        gate?.decision?.(job.refusal)
        return 75
      }
      if (job.disk.shortfall) {
        console.error('gate-slot: ' + job.disk.reason)
        return refuse('disk', job.disk.shortfall, job.disk.reason)
      }
      if (job.freeStart < required) {
        const missing = (required - job.freeStart) / GiB
        const reason = label + ' needs ' + (Math.ceil(missing*100)/100).toFixed(2) + ' GiB more'
        console.error('gate-slot: ' + reason + '. Open programs: ' + programs())
        return refuse('ram', required - job.freeStart, reason)
      }
      if (gate) gate.enter(job)
      job.admittedAt = stamp()
      gate?.decision?.({ admittedAt: job.admittedAt })
      if (job.baseline) console.error('gate-slot: ' + type + ' planning from completed dev walk ' +
        job.baseline.label + ' (' + job.baseline.bytes + ' bytes, ' + job.baseline.time + ')')
      console.error('gate-slot: ' + type + ' free ' + (job.freeStart/GiB).toFixed(2) + ' GiB, need ' +
        (job.need ? (job.need/GiB).toFixed(2) + ' GiB' : 'first real run') +
        ', peers ' + (job.reserved/GiB).toFixed(2) + ' GiB, reserve ' + stopGiB + ' GiB' +
        ', disk after projected writes ' + ((job.disk.free-job.disk.growth-job.disk.reserved)/GiB).toFixed(2) + ' GiB')
      return 0
    })
    if (status) return (code = status)
    // Sample at most once per second on the existing guard, plus at exit.
    // Unavailable telemetry after admission must not disable the RAM guard.
    let next = 0
    const observeDisk = () => {
      try {
        const remaining = (disk.available || diskFree)(root)
        if (Number.isSafeInteger(remaining) && remaining >= 0)
          job.disk.observed = Math.max(job.disk.observed || 0, job.disk.free - remaining)
      } catch { /* retain the preceding sample */ }
    }
    try {
      code = await execute(bytes => {
        peak = Math.max(peak, bytes || 0)
        if (Date.now() >= next) { next = Date.now() + 1000; observeDisk() }
      }, stopGiB)
    } finally { observeDisk() }
    return code
  } finally {
    if (registered) await locked(root, async data => {
      const current = running(data)
      // Never teach both peers the same host-wide growth. A peer can have
      // arrived and finished between this admission and this completion.
      if (current.find(p => p.id === job.id)?.disk?.concurrent) job.disk.concurrent = true
      if (job.disk?.observed && !job.disk.concurrent) {
        data.diskPeaks ??= {}
        data.diskPeaks[type] = {bytes:job.disk.observed, label, time:stamp()}
      }
      if (peak) {
        data.peaks[type] = { bytes: peak, stopped: code === 125, label, time: stamp() }
        if (job.baseline) {
          data.walkProfileChanges ??= []
          data.walkProfileChanges.push({
            time: stamp(), change: 'First measured ' + type + ' using the production build',
            label, planningBasis: 'Completed next dev walk, no savings assumed', baseline: job.baseline,
          })
        }
      }
      data.last = { ...job, endedAt: stamp(), code }
      const peers = current.filter(p => p.id !== job.id)
      save(root, data, peers) // release only our own helpers, including after errors
      const mine = data.pauses.filter(p => p.job === job.id)
      for (const item of mine) {
        if (await acknowledged(root, item, false)) item.resumedAt = stamp()
        else console.error('gate-slot: RESUME REQUIRED ' + item.what)
      }
      if (mine.length) save(root, data, peers)
    })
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
      const active = running(data)
      const pause = data.pauses.find(p => !p.resumedAt && p.helper === item.id && active.some(job => job.id === p.job))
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

module.exports = { withMemory, supervise, pauseAlert, jobType, needFor, NEXT_START_WALK, diskPlan }
