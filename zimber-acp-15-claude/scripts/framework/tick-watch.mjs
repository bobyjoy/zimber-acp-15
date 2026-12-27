#!/usr/bin/env node
// tick-watch (acp.33): runs a tick command every N minutes and EXITS (so the Claude Code session whose
// run_in_background job it is gets re-invoked) only when a new wake line shows up, the tick command fails,
// or max-quiet minutes passed with no wake. Quiet runs cost no model tokens: they append a heartbeat to the log.
// Wake rules live in .planning/ACP-SETUP.md "## Tick wake rules (acp.33)" (json block); delete it and every run wakes.
// Never start it detached (start, nohup, a scheduled task): only a run_in_background job wakes a session.
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

const HERE = dirname(fileURLToPath(import.meta.url))
const MIN = 60e3, HOUR = 3600e3
export const USAGE = `usage: node scripts/framework/tick-watch.mjs --cmd "COMMAND" --state FILE [--every 30] [--max-quiet 240]
         [--seen-hours 6] [--rules FILE.json] [--root DIR] [--timeout SECONDS] [--once]
       node scripts/framework/tick-watch.mjs --status --state FILE
exit: 0 wake, 2 bad usage or another live instance holds the state, 3 quiet (--once only), 4 internal crash (prints the restart line);
      --status 0 alive, 1 dead`
const DEFAULTS = { wake: [], ignore: [], seenHours: 6, maxQuietMinutes: 240, everyMinutes: 30 }

export function wakeSetup(text) {
  const at = text.indexOf('## Tick wake rules (acp.33)')
  if (at < 0) return null
  const m = /```json\s*\n([\s\S]*?)\n```/.exec(text.slice(at))
  if (!m) return null
  let o
  try { o = JSON.parse(m[1]) } catch (e) { throw new Error('tick wake rules: bad json: ' + String(e.message).split('\n')[0]) }
  return { ...DEFAULTS, ...o }
}

// Disk and memory lines keep a level band (under 1, under 10, under 50, 50 and over; M counts as under 1),
// so a worsening level wakes again while a small drift inside a band stays one line.
function levelBand(line) {
  const m = /\b(?:disk|memory) free ([\d.]+)\s?(GB|G|M)\b/.exec(line)
  if (!m) return ''
  const v = m[2] === 'M' ? 0 : Number(m[1])
  return v < 1 ? ' [<1]' : v < 10 ? ' [<10]' : v < 50 ? ' [<50]' : ' [50+]'
}
// Collapses only measures and clock times, so "OVER a1 260k" and "OVER a1 283k" are one line; ids and exit codes stay.
export function fingerprint(line) {
  return String(line)
    .replace(/\(\d+(?:\.\d+)?\s*h\)/g, '(N h)')
    .replace(/\b\d{1,2}:\d{2}\b/g, 'T')
    .replace(/\b\d+(?:\.\d+)?\s?(?:GB|k|M|G|%|h|min)(?![A-Za-z0-9])/g, 'N')
    .replace(/\s+/g, ' ').trim() + levelBand(String(line))
}

const rx = (list) => list.map((p) => new RegExp(p))

export function decide(lines, state, now, setup) {
  if (state.quietSince == null) state.quietSince = now
  state.seen = state.seen || {}
  state.absent = state.absent || {}
  if (!setup) {
    state.lastWake = now; state.quietSince = now
    return { wake: true, reason: 'wake rules off: no setup block', newLines: [] }
  }
  const win = setup.seenHours * HOUR
  for (const k of Object.keys(state.seen)) if (now - state.seen[k] >= win) { delete state.seen[k]; delete state.absent[k] }
  const wake = rx(setup.wake), ignore = rx(setup.ignore)
  const newLines = [], present = new Set()
  for (const raw of lines) {
    const line = String(raw).replace(/\r$/, '')
    if (!line.trim() || ignore.some((r) => r.test(line)) || !wake.some((r) => r.test(line))) continue
    const fp = fingerprint(line)
    present.add(fp)
    if (fp in state.seen) continue
    state.seen[fp] = now
    newLines.push(line)
  }
  // a line gone from 2 consecutive runs was cleared: forget it, so its return wakes again
  for (const k of Object.keys(state.seen)) {
    if (/ \[(<1|<10|<50|50\+)\]$/.test(k)) continue // banded lines wake on a worse band; a drift in and out of the wake pattern must not re-wake
    if (present.has(k)) { delete state.absent[k]; continue }
    state.absent[k] = (state.absent[k] || 0) + 1
    if (state.absent[k] >= 2) { delete state.seen[k]; delete state.absent[k] }
  }
  if (newLines.length) { state.lastWake = now; state.quietSince = now; return { wake: true, reason: 'new wake line', newLines } }
  if (now - state.quietSince >= setup.maxQuietMinutes * MIN) {
    state.lastWake = now; state.quietSince = now
    return { wake: true, reason: 'quiet heartbeat', newLines: [] }
  }
  return { wake: false, reason: 'quiet', newLines: [] }
}

export function resolveSetup({ rules, root, flags = {} }) {
  let s
  if (rules) s = { ...DEFAULTS, ...JSON.parse(readFileSync(rules, 'utf8')) }
  else {
    const f = resolve(root, '.planning', 'ACP-SETUP.md')
    s = existsSync(f) ? wakeSetup(readFileSync(f, 'utf8')) : null
  }
  if (!s) return null
  if (flags.everyMinutes != null) s.everyMinutes = flags.everyMinutes
  if (flags.maxQuietMinutes != null) s.maxQuietMinutes = flags.maxQuietMinutes
  if (flags.seenHours != null) s.seenHours = flags.seenHours
  return s
}

const pidExists = (pid) => {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return {} } }
// Alive = the pid exists AND the last run is newer than every + timeout + 5 min AND the start token in the state
// matches the one in the lock file written at start (a killed watcher leaves a pid that Windows may reuse).
export function isAlive(stateFile, now = Date.now()) {
  const st = readJson(stateFile)
  if (!pidExists(st.pid) || !st.token) return false
  const lk = readJson(stateFile + '.lock')
  if (lk.token !== st.token || lk.pid !== st.pid) return false
  const limit = (st.everyMs ?? 30 * MIN) + (st.timeoutMs ?? 600e3) + 5 * MIN
  return typeof st.lastRun === 'number' && now - st.lastRun < limit
}
const hhmm = (t) => (t ? new Date(t).toTimeString().slice(0, 5) : 'never')
const readState = readJson
/** Rename, again for about 2 s while another program (an antivirus, a backup) holds the target for a moment. measured: one EPERM ended the watch. */
export function renameHeld(from, to, { rename = renameSync, pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  for (let i = 1; ; i++) {
    try { return rename(from, to) } catch (e) { if (i > 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e }
    pause(200)
  }
}
const writeState = (f, s) => {
  mkdirSync(dirname(f), { recursive: true })
  const tmp = f + '.' + process.pid + '.tmp'
  writeFileSync(tmp, JSON.stringify(s, null, 1)); renameHeld(tmp, f)
}
function takeLock(stateFile, token) {
  const lock = stateFile + '.lock'
  mkdirSync(dirname(lock), { recursive: true })
  for (let i = 0; i < 2; i++) {
    try { writeFileSync(lock, JSON.stringify({ pid: process.pid, token }), { flag: 'wx' }); return true } catch (e) {
      if (e.code !== 'EEXIST') throw e
      if (isAlive(stateFile)) return false
      try { unlinkSync(lock) } catch { /* taken over by another start */ }
    }
  }
  return false
}
const dropLock = (stateFile, token) => {
  try { if (readJson(stateFile + '.lock').token === token) unlinkSync(stateFile + '.lock') } catch { /* gone */ }
}

function parseArgs(argv) {
  const o = {}, val = { '--cmd': 'cmd', '--state': 'state', '--every': 'every', '--max-quiet': 'maxQuiet', '--seen-hours': 'seenHours',
    '--rules': 'rules', '--root': 'root', '--timeout': 'timeout' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--once') o.once = true
    else if (a === '--status') o.status = true
    else if (val[a]) { if (i + 1 >= argv.length) return null; o[val[a]] = argv[++i] }
    else return null
  }
  for (const k of ['maxQuiet', 'seenHours', 'timeout']) if (o[k] != null && !(Number(o[k]) >= 0)) return null
  if (o.every != null && !(Number(o.every) > 0)) return null
  return o
}

const q = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)
const restartLine = () => 'restart: ' + [process.execPath, ...process.argv.slice(1)].map(q).join(' ')

function trimLog(log) {
  try {
    const parts = readFileSync(log, 'utf8').split(/(?=^=== run )/m)
    if (parts.length > 200) writeFileSync(log, parts.slice(-200).join(''))
  } catch { /* no log yet */ }
}

// Descendants of rootPid in a process table [{pid, ppid, created (ms)}], parents before children. Only processes created
// at or after the spawn (minus 2 s clock skew) count, at every level: Windows keeps a dead parent's pid as ParentProcessId and reuses pids.
export function descendantsOf(rootPid, table, spawnedAt) {
  const since = spawnedAt - 2000, kids = new Map()
  for (const r of table) {
    if (!(r.created >= since)) continue
    const arr = kids.get(r.ppid) || []; arr.push(r.pid); kids.set(r.ppid, arr)
  }
  const order = [], queue = [rootPid], seen = new Set(queue)
  while (queue.length) {
    const p = queue.shift()
    for (const c of kids.get(p) || []) if (!seen.has(c)) { seen.add(c); order.push(c); queue.push(c) }
  }
  return order
}

// Kills the child first, then its descendants from the list already taken (top down). Never taskkill: a standing rule.
function killTree(child, spawnedAt) {
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone */ } }
    return
  }
  const r = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())" }'], { encoding: 'utf8', timeout: 20000 })
  const table = []
  for (const l of (r.stdout || '').split(/\r?\n/)) {
    const m = /^(\d+) (\d+) (\d+)$/.exec(l.trim())
    if (m) table.push({ pid: Number(m[1]), ppid: Number(m[2]), created: Number(m[3]) })
  }
  const order = descendantsOf(child.pid, table, spawnedAt)
  try { child.kill('SIGKILL') } catch { /* gone */ }
  for (const p of order) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
}

function runTick(cmd, cwd, timeoutMs) {
  return new Promise((done) => {
    const res = { stdout: '', stderr: '', status: null, timedOut: false, error: null }
    let child, settled = false, timer; const spawnedAt = Date.now()
    const finish = () => { if (!settled) { settled = true; clearTimeout(timer); done(res) } }
    try { child = spawn(cmd, { shell: true, cwd, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { res.error = e; return finish() }
    child.stdout.on('data', (d) => { if (res.stdout.length < 20e6) res.stdout += d })
    child.stderr.on('data', (d) => { if (res.stderr.length < 20e6) res.stderr += d })
    child.on('error', (e) => { res.error = e; finish() })
    child.on('close', (code) => { res.status = code; finish() })
    timer = setTimeout(() => { res.timedOut = true; killTree(child, spawnedAt); setTimeout(finish, 3000) }, timeoutMs)
  })
}

async function main(argv) {
  const o = parseArgs(argv)
  if (!o || (!o.status && (!o.cmd || !o.state)) || (o.status && !o.state)) { console.error(USAGE); return 2 }
  if (o.status) {
    const st = readState(o.state), a = isAlive(o.state)
    console.log(`${a ? 'alive pid ' + st.pid : 'dead'}, last run ${hhmm(st.lastRun)}`)
    return a ? 0 : 1
  }
  const token = randomBytes(8).toString('hex')
  if (!takeLock(o.state, token)) { console.error(`already running pid ${readState(o.state).pid}`); return 2 }
  try { return await loop(o, token) } finally { dropLock(o.state, token) }
}

async function loop(o, token) {
  const state = readState(o.state)
  const root = resolve(o.root || resolve(HERE, '..', '..'))
  const setup = resolveSetup({ rules: o.rules && resolve(o.rules), root, flags: {
    everyMinutes: o.every != null ? Number(o.every) : null, maxQuietMinutes: o.maxQuiet != null ? Number(o.maxQuiet) : null,
    seenHours: o.seenHours != null ? Number(o.seenHours) : null } })
  if (setup && !(setup.everyMinutes > 0)) { console.error('everyMinutes must be greater than 0'); return 2 }
  const every = (setup ? setup.everyMinutes : Number(o.every ?? DEFAULTS.everyMinutes)) * MIN
  const timeoutMs = Number(o.timeout ?? 600) * 1000
  const log = o.state + '.log'
  Object.assign(state, { pid: process.pid, token, everyMs: every, timeoutMs, lastRun: Date.now() })
  writeState(o.state, state)
  const finish = (code) => { state.pid = null; state.token = null; writeState(o.state, state); return code }
  for (;;) {
    const now = Date.now()
    state.lastRun = now; writeState(o.state, state)
    const r = await runTick(o.cmd, root, timeoutMs)
    const out = (r.stdout || '').trim() // stderr (node warnings) is logged only, never judged
    let failure = null
    if (r.timedOut) failure = 'timeout'
    else if (r.error) failure = 'spawn error ' + r.error.message.split('\n')[0]
    else if (r.status !== 0) failure = 'exit ' + r.status
    else if (!out) failure = 'empty output'
    const lines = out.split(/\r?\n/)
    const d = failure
      ? (state.lastWake = now, state.quietSince = now, { wake: true, reason: `tick command failed: ${failure} (log ${log})`, newLines: [] })
      : decide(lines, state, now, setup)
    mkdirSync(dirname(log), { recursive: true })
    appendFileSync(log, `=== run ${ISO(now)} ${d.wake ? 'WAKE ' + d.reason : 'heartbeat quiet'}\n${out}\n${(r.stderr || '').trim() ? '-- stderr: ' + (r.stderr || '').trim().split(/\r?\n/).slice(0, 5).join(' | ') + '\n' : ''}`)
    trimLog(log)
    if (d.wake) {
      console.log(d.reason)
      if (d.newLines.length) console.log(d.newLines.join('\n'))
      else if (failure) { if (out) console.log(lines.slice(-20).join('\n')) }
      else if (!setup) console.log(lines.slice(0, 40).join('\n'))
      console.log(`tick log: ${log}`)
      console.log(restartLine())
      return finish(0)
    }
    writeState(o.state, state)
    if (o.once) return finish(3)
    await new Promise((res) => setTimeout(res, every))
  }
}
const ISO = (t) => new Date(t).toISOString()

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    console.error('tick-watch crashed: ' + String(e && e.message || e).split('\n')[0])
    console.log(restartLine())
    process.exit(4)
  })
}
