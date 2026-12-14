#!/usr/bin/env node
/*
 * Wake a separate, non-interactive Codex review when Claude publishes a packet while the IDE chat
 * is idle. Lifecycle hooks cannot wake an idle thread; they remain the fast path for SessionStart,
 * UserPromptSubmit and Stop. This process is the idle-time fallback.
 *
 * Safety:
 *   - the canonical read-only scanner decides whether work exists;
 *   - a single-instance lock prevents duplicate monitors;
 *   - a run lock prevents overlapping Codex reviewers;
 *   - a packet must be quiescent and have the same content signature on two polls before launch;
 *   - nested hooks are disabled and the child environment is sanitized;
 *   - Windows sandbox helper failure currently requires danger-full-access, but the prompt limits
 *     writes to receipts/reviews/test artifacts and forbids product/external mutations;
 *   - completion is bound to frozen source hashes, immutable-output hashes, a work marker and sentinel;
 *   - two bounded attempts, backoff and a hard timeout prevent an unchanged packet spending forever.
 */
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { spawn, spawnSync } = require('child_process')

const root = path.resolve(process.env.AI_CONTENT_COLLAB_ROOT || path.join(__dirname, '..'))
const scanner = path.join(__dirname, 'check-collaboration-inbox.js')
const monitorDir = process.env.CODEX_COLLAB_MONITOR_DIR
  ? path.resolve(process.env.CODEX_COLLAB_MONITOR_DIR)
  : path.join(
    process.env.CODEX_HOME ? path.resolve(process.env.CODEX_HOME) : path.join(os.homedir(), '.codex'),
    'collaboration-monitor'
  )
const runDir = path.join(monitorDir, 'runs')
const workerWorkspace = path.join(monitorDir, 'worker-workspace')
const monitorLock = path.join(monitorDir, 'codex-background-monitor.lock')
const reviewLock = path.join(monitorDir, 'codex-background-review.lock')
const statePath = path.join(monitorDir, 'codex-background-state.json')
const eventLog = path.join(monitorDir, 'codex-background-events.jsonl')
const heartbeatPath = path.join(monitorDir, 'codex-background-heartbeat.json')
const once = process.argv.includes('--once')
const pollMs = Math.max(500, Number(process.env.CODEX_COLLAB_POLL_MS || 15_000))
const quiescenceMs = Math.max(0, Number(process.env.CODEX_COLLAB_QUIESCENCE_MS || 60_000))
const stabilitySampleMs = Math.max(250, Number(
  process.env.CODEX_COLLAB_STABILITY_SAMPLE_MS || Math.min(pollMs, 2_000)
))
const retryBackoffMs = Math.max(60_000, Number(process.env.CODEX_COLLAB_RETRY_BACKOFF_MS || 15 * 60_000))
const reviewTimeoutMs = Math.max(60_000, Number(process.env.CODEX_COLLAB_REVIEW_TIMEOUT_MS || 30 * 60_000))
const maxAttempts = Math.max(1, Number(process.env.CODEX_COLLAB_MAX_ATTEMPTS || 2))
const reasoningEffort = String(process.env.CODEX_COLLAB_REASONING_EFFORT || 'medium')
const autoCompactTokenLimit = Math.max(40_000, Number(process.env.CODEX_COLLAB_AUTO_COMPACT_TOKENS || 90_000))

fs.mkdirSync(runDir, { recursive: true })
fs.mkdirSync(workerWorkspace, { recursive: true })
fs.writeFileSync(path.join(workerWorkspace, 'AGENTS.md'), [
  '# Bounded collaboration review worker',
  '',
  `The authoritative repository is ${root}.`,
  'This workspace exists only to prevent unrelated repository-local skills and agent catalogs from flooding an unattended review context.',
  'Follow the exact frozen-packet prompt. Work only in the authoritative repository using absolute paths or an explicit command working directory.',
  'Never modify product code, GSD plans, sender packets, existing Codex output, databases, providers, deployments, remotes, or external systems.',
  'Permitted writes are byte-identical Codex in receipts, a new immutable Codex out Markdown review, and ordinary local test artifacts.',
  '',
].join('\n'), 'utf8')

function appendEvent(event, detail = {}) {
  fs.appendFileSync(eventLog, `${JSON.stringify({ at: new Date().toISOString(), event, pid: process.pid, root, ...detail })}\n`)
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(filePath, value) {
  const temp = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, filePath)
}

function writeHeartbeat(stage, detail = {}) {
  writeJson(heartbeatPath, {
    at: new Date().toISOString(),
    stage,
    pid: process.pid,
    root,
    once,
    ...detail,
  })
}

function processExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function orphanedActiveReview(state, signature) {
  const childPid = Number(state.childPid)
  if (!state.activeSignature || state.activeSignature !== signature || !state.activeNotice) return null
  if (!Number.isInteger(childPid) || childPid <= 0 || processExists(childPid)) return null

  const hasMatchingResult = Boolean(state.lastResult) && (
    state.lastResultSignature === signature ||
    (!state.lastResultSignature && state.lastAttemptSignature === signature)
  )
  return hasMatchingResult ? null : { childPid }
}

function acquireLock(filePath, kind) {
  try {
    const fd = fs.openSync(filePath, 'wx')
    fs.writeFileSync(fd, `${JSON.stringify({ pid: process.pid, at: new Date().toISOString(), kind })}\n`)
    fs.closeSync(fd)
    return true
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      const current = readJson(filePath, {})
      const childPid = Number(current.childPid)
      const ownerPid = processExists(childPid) ? childPid : Number(current.pid)
      if (!processExists(ownerPid)) {
        try { fs.unlinkSync(filePath) } catch {}
        return acquireLock(filePath, kind)
      }
      return false
    }
    throw error
  }
}

function terminateChildTree(child) {
  if (!child || !Number.isInteger(child.pid)) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 })
    } else {
      child.kill('SIGKILL')
    }
  } catch {
    try { child.kill() } catch {}
  }
}

function releaseLock(filePath) {
  try {
    const current = readJson(filePath, {})
    if (Number(current.pid) === process.pid) fs.unlinkSync(filePath)
  } catch {}
}

function scanInbox() {
  const payload = JSON.stringify({
    hook_event_name: 'BackgroundMonitor',
    session_id: `background-${process.pid}`,
    cwd: root,
  })
  const result = spawnSync(process.execPath, [scanner, 'codex'], {
    cwd: root,
    encoding: 'utf8',
    input: payload,
    timeout: 15_000,
    windowsHide: true,
    env: { ...process.env, AI_CONTENT_COLLAB_ROOT: root, COLLABORATION_SCANNER_NO_AUDIT: '1' },
  })
  if (result.error || result.status !== 0) {
    const reason = result.error?.message || String(result.stderr || `scanner exit ${result.status}`).trim()
    throw new Error(reason)
  }
  return String(result.stdout || '').trim()
}

function pendingFiles(notice) {
  const files = []
  for (const match of notice.matchAll(/^- \[(NEW|RECEIPTED_NO_REVIEW|RECEIPT_MISMATCH|RECEIPT_UNREADABLE)\] (.+)$/gm)) {
    const receiptStatus = match[1]
    const absolute = path.resolve(root, match[2].replace(/\//g, path.sep))
    if (absolute === root || !absolute.startsWith(`${root}${path.sep}`)) continue
    const relative = path.relative(root, absolute).replace(/\\/g, '/')
    const receiptRelative = relative.startsWith('Claude out/')
      ? relative.slice('Claude out/'.length)
      : ''
    const receiptPath = receiptRelative
      ? path.join(root, 'Codex in', ...receiptRelative.split('/'))
      : ''
    let receipt = { status: receiptStatus, missing: true }
    if (receiptPath) {
      try {
        const receiptStat = fs.statSync(receiptPath)
        if (receiptStat.isFile()) {
          receipt = {
            status: receiptStatus,
            size: receiptStat.size,
            mtimeMs: receiptStat.mtimeMs,
            sha256: crypto.createHash('sha256').update(fs.readFileSync(receiptPath)).digest('hex'),
          }
        } else {
          receipt = { status: receiptStatus, unreadable: true }
        }
      } catch {
        receipt = fs.existsSync(receiptPath)
          ? { status: receiptStatus, unreadable: true }
          : { status: receiptStatus, missing: true }
      }
    }
    try {
      const stat = fs.statSync(absolute)
      const sha256 = crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')
      files.push({
        path: relative,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        sha256,
        receipt,
      })
    } catch {
      files.push({ path: relative, missing: true, receipt })
    }
  }
  return files
}

function signatureFor(notice) {
  return JSON.stringify({ notice, files: pendingFiles(notice) })
}

function workItemFor(signature) {
  return crypto.createHash('sha256').update(signature).digest('hex').slice(0, 16)
}

function noticeFromSignature(signature) {
  try {
    const parsed = JSON.parse(signature)
    return typeof parsed.notice === 'string' ? parsed.notice : ''
  } catch {
    return ''
  }
}

function signatureHasFrozenHashes(signature) {
  try {
    const parsed = JSON.parse(signature)
    return Array.isArray(parsed.files) && parsed.files.length > 0 &&
      parsed.files.every((file) => typeof file.sha256 === 'string' && file.sha256.length === 64)
  } catch {
    return false
  }
}

function frozenPacketIdentities(signature) {
  try {
    const parsed = JSON.parse(signature)
    if (!Array.isArray(parsed.files)) return []
    return parsed.files
      .filter((file) => file && typeof file.path === 'string' && typeof file.sha256 === 'string')
      .map((file) => JSON.stringify({
        path: file.path,
        sha256: file.sha256,
        receiptStatus: file.receipt?.status || null,
        receiptSha256: file.receipt?.sha256 || null,
        receiptMissing: file.receipt?.missing === true,
        receiptUnreadable: file.receipt?.unreadable === true,
      }))
  } catch {
    return []
  }
}

function frozenPacketSetsDiffer(currentSignature, previousSignature) {
  const current = new Set(frozenPacketIdentities(currentSignature))
  const previous = new Set(frozenPacketIdentities(previousSignature))
  if (current.size !== previous.size) return true
  return [...current].some((identity) => !previous.has(identity))
}

function frozenPacketStatuses(signature) {
  try {
    const notice = JSON.parse(signature)?.notice
    if (typeof notice !== 'string') return new Map()
    return new Map([...notice.matchAll(/^- \[(NEW|RECEIPTED_NO_REVIEW|RECEIPT_MISMATCH|RECEIPT_UNREADABLE)\] (Claude out\/.+)$/gm)]
      .map((match) => [match[2], match[1]]))
  } catch {
    return new Map()
  }
}

function unchangedSubsetOfHandled(currentSignature, handledSignature) {
  const current = frozenPacketIdentities(currentSignature)
  if (current.length === 0) return false
  const handled = new Set(frozenPacketIdentities(handledSignature))
  if (!current.every((identity) => handled.has(identity))) return false

  // Receipt state is part of the work. A NEW->MISMATCH or MISMATCH->NEW transition must not be
  // hidden merely because the authoritative source bytes stayed unchanged.
  const currentStatuses = frozenPacketStatuses(currentSignature)
  const handledStatuses = frozenPacketStatuses(handledSignature)
  return [...currentStatuses].every(([packetPath, status]) => handledStatuses.get(packetPath) === status)
}

function youngestPacketAgeMs(signature, now = Date.now()) {
  try {
    const parsed = JSON.parse(signature)
    if (!Array.isArray(parsed.files) || parsed.files.length === 0) return Number.NaN
    const mtimes = parsed.files.flatMap((file) => {
      const values = [Number(file.mtimeMs)]
      if (Number.isFinite(Number(file.receipt?.mtimeMs))) values.push(Number(file.receipt.mtimeMs))
      return values
    })
    if (mtimes.some((mtimeMs) => !Number.isFinite(mtimeMs))) return Number.NaN
    return now - Math.max(...mtimes)
  } catch {
    return Number.NaN
  }
}

function codexOutSnapshot() {
  const outRoot = path.join(root, 'Codex out')
  const files = {}
  function walk(dir) {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const relative = path.relative(outRoot, absolute).replace(/\\/g, '/')
        files[relative] = crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')
      }
    }
  }
  walk(outRoot)
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)))
}

function receiptsCompleteForNotice(notice) {
  const entries = [...notice.matchAll(/^- \[(NEW|RECEIPTED_NO_REVIEW|RECEIPT_MISMATCH|RECEIPT_UNREADABLE)\] (Claude out\/(.+))$/gm)]
  if (entries.length === 0) return false
  for (const match of entries) {
    if (match[1] !== 'NEW' && match[1] !== 'RECEIPTED_NO_REVIEW') continue
    const source = path.resolve(root, match[2].replace(/\//g, path.sep))
    const receipt = path.resolve(root, 'Codex in', match[3].replace(/\//g, path.sep))
    const sourceRoot = path.join(root, 'Claude out')
    const receiptRoot = path.join(root, 'Codex in')
    if (!source.startsWith(`${sourceRoot}${path.sep}`) || !receipt.startsWith(`${receiptRoot}${path.sep}`)) return false
    try {
      const sourceHash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')
      const receiptHash = crypto.createHash('sha256').update(fs.readFileSync(receipt)).digest('hex')
      if (sourceHash !== receiptHash) return false
    } catch {
      return false
    }
  }
  return true
}

function sourcesUnchanged(signature) {
  try {
    const parsed = JSON.parse(signature)
    if (!Array.isArray(parsed.files) || parsed.files.length === 0) return false
    return parsed.files.every((file) => {
      if (!file || typeof file.path !== 'string' || typeof file.sha256 !== 'string') return false
      const absolute = path.resolve(root, file.path.replace(/\//g, path.sep))
      const sourceRoot = path.join(root, 'Claude out')
      if (!absolute.startsWith(`${sourceRoot}${path.sep}`)) return false
      const current = crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')
      return current === file.sha256
    })
  } catch {
    return false
  }
}

function frozenPacketLines(signature) {
  try {
    return JSON.parse(signature).files.map((file) => `Packet-SHA256: ${file.path} ${file.sha256}`)
  } catch {
    return []
  }
}

function sanitizedRunnerEnv() {
  const allowed = [
    'PATH', 'PATHEXT', 'SystemRoot', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
    'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
    'PROGRAMDATA', 'PROGRAMFILES', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'PSModulePath', 'HTTP_PROXY', 'HTTPS_PROXY',
    'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CODEX_HOME',
  ]
  const env = { AI_CONTENT_COLLAB_ROOT: root }
  for (const name of allowed) {
    if (typeof process.env[name] === 'string') env[name] = process.env[name]
  }
  return env
}

function findCodexExe() {
  if (process.env.CODEX_COLLAB_RUNNER_EXE) return path.resolve(process.env.CODEX_COLLAB_RUNNER_EXE)
  const extensionRoot = path.join(os.homedir(), '.vscode', 'extensions')
  const candidates = []
  try {
    for (const name of fs.readdirSync(extensionRoot)) {
      if (!name.startsWith('openai.chatgpt-')) continue
      const exe = path.join(extensionRoot, name, 'bin', 'windows-x86_64', 'codex.exe')
      if (fs.existsSync(exe)) candidates.push({ exe, mtimeMs: fs.statSync(exe).mtimeMs })
    }
  } catch {}
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  if (candidates[0]) return candidates[0].exe
  throw new Error('Codex CLI was not found under ~/.vscode/extensions/openai.chatgpt-*')
}

function reviewerPrompt(notice, signature, workItem, attemptCount) {
  const packetHashes = frozenPacketLines(signature)
  return [
    'A background collaboration monitor detected Claude handoff packets while the IDE chat was idle.',
    '',
    notice,
    '',
    `Monitor work item: ${workItem}`,
    `Bounded attempt: ${attemptCount} of ${maxAttempts}`,
    `Every NEW Codex out Markdown artifact created for this run must contain the exact line: Monitor-Work-Item: ${workItem}`,
    ...packetHashes,
    'The NEW Codex out artifact must also reproduce every Packet-SHA256 line above exactly.',
    '',
    'Act as the independent Codex reviewer/tester under the authoritative AGENTS.md collaboration rule.',
    `The authoritative repository is ${root}. Your process starts in a small isolation workspace; use absolute paths or set each command's working directory to that repository.`,
    'Process ONLY the frozen packet set listed above: verify its referenced commit/files in this repository, copy it byte-for-byte to the matching Codex in path, and publish a NEW immutable review revision under Codex out. Leave any packet that arrives later unreceipted for the next monitor cycle.',
    'This may be a recovery after receipts were copied but the review process failed. Process every exact packet listed above and publish at least one NEW immutable Codex out Markdown artifact covering all of them. Existing receipts must be hash-verified; do not copy them again and never overwrite a mismatch.',
    'BOUND THE REVIEW: do not load repository-local skills, agent catalogs, workflow manuals, every phase plan, or entire large logs. Read each frozen packet completely, then inspect only the commits/files/tests it references. Use targeted searches and cap every diagnostic output to 200 lines. Never dump an entire diff or large source file into context. Prefer focused executable counterexamples over broad exploration.',
    'Before deep work, search Codex out for this exact Monitor-Work-Item marker. If a substantive marker-bound review was already created after the frozen baseline by an interrupted attempt, verify it and finish missing checks instead of duplicating the review.',
    'Reserve time and context to publish. At roughly 15 minutes, stop further exploration and write the evidence-supported verdict you have. If verification cannot be completed safely, publish a clear BLOCKED verdict rather than consuming the context without an artifact.',
    'The CLI uses danger-full-access only because the native Windows workspace sandbox is failing. That is not authorization to expand scope: writes are limited to protocol receipts, NEW Codex out review Markdown, and ordinary local test artifacts.',
    'Do not modify Claude-owned product code or GSD plans. Do not contact production databases, run migrations, invoke paid providers, deploy, push, or make network calls. Safe local static analysis, tests, typecheck, build, and Playwright against an already-local test target are allowed when relevant.',
    'If a packet is malformed, unverifiable, or requires authority, preserve it as pending and publish a blocker report rather than guessing.',
    'The new review must be substantive (at least 1,000 bytes) and contain a line `Review-Verdict: GO`, `Review-Verdict: NO-GO`, or `Review-Verdict: BLOCKED`, plus findings and verification evidence.',
    'Before finishing, run the canonical scanner again. A non-clean result is allowed only for packets that arrived after this frozen work item; report them without receiving them.',
    `Your final response must contain the exact sentinel: MONITOR_WORK_ITEM_COMPLETE ${workItem}`,
  ].join('\n')
}

function defaultRunnerArgs(lastMessagePath) {
  return [
    '--strict-config', '-c', 'features.hooks=false', '-c', `model_reasoning_effort="${reasoningEffort}"`,
    '-c', `model_auto_compact_token_limit=${autoCompactTokenLimit}`,
    '--ask-for-approval', 'never', '--sandbox', 'danger-full-access',
    'exec', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '--output-last-message', lastMessagePath, '-',
  ]
}

async function runReviewer(notice, signature, baselineOutSnapshot, attemptCount) {
  if (!acquireLock(reviewLock, 'review')) {
    appendEvent('review_skipped_locked', { signature })
    return { status: 'locked' }
  }

  let stdoutFd = null
  let stderrFd = null
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const stdoutPath = path.join(runDir, `${stamp}-stdout.log`)
    const stderrPath = path.join(runDir, `${stamp}-stderr.log`)
    const lastMessagePath = path.join(runDir, `${stamp}-last-message.md`)
    stdoutFd = fs.openSync(stdoutPath, 'a')
    stderrFd = fs.openSync(stderrPath, 'a')
    const exe = findCodexExe()
    const workItem = workItemFor(signature)
    let args
    if (process.env.CODEX_COLLAB_RUNNER_ARGS_JSON) {
      args = JSON.parse(process.env.CODEX_COLLAB_RUNNER_ARGS_JSON)
      if (!Array.isArray(args) || !args.every((v) => typeof v === 'string')) {
        throw new Error('CODEX_COLLAB_RUNNER_ARGS_JSON must be a JSON string array')
      }
    } else {
      // Approval and sandbox are global Codex options. Keep them before the
      // `exec` subcommand; current Windows CLI builds reject them after it.
      // Nested lifecycle hooks are redundant here and can create Stop loops.
      // Native Windows workspace-write currently fails during helper setup, so
      // use the same danger-full-access profile as the active reviewer while
      // constraining authority in the generated prompt above.
      args = defaultRunnerArgs(lastMessagePath)
    }

    appendEvent('review_started', {
      signature, workItem, attemptCount, exe, stdoutPath, stderrPath,
      workerWorkspace, reasoningEffort, autoCompactTokenLimit,
    })
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(exe, args, {
        cwd: workerWorkspace,
        env: {
          ...sanitizedRunnerEnv(),
          CODEX_COLLAB_LAST_MESSAGE_PATH: lastMessagePath,
          CODEX_COLLAB_WORK_ITEM: workItem,
        },
        windowsHide: true,
        stdio: ['pipe', stdoutFd, stderrFd],
      })
      writeJson(reviewLock, {
        pid: process.pid,
        childPid: child.pid,
        at: new Date().toISOString(),
        kind: 'review',
        signature,
      })
      const activeState = readJson(statePath, {})
      if (activeState.activeSignature === signature) {
        writeJson(statePath, { ...activeState, childPid: child.pid })
      }
      let settled = false
      let timer = null
      const finish = (value) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        resolve(value)
      }
      timer = setTimeout(() => {
        appendEvent('review_timed_out', { signature, workItem, reviewTimeoutMs })
        terminateChildTree(child)
        finish(124)
      }, reviewTimeoutMs)
      child.once('error', (error) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        reject(error)
      })
      child.once('close', (code) => finish(code ?? 1))
      child.stdin.end(reviewerPrompt(notice, signature, workItem, attemptCount), 'utf8')
    })
    const remaining = scanInbox()
    const clean = remaining.length === 0
    const receiptsComplete = receiptsCompleteForNotice(notice)
    const sourceSnapshotIntact = sourcesUnchanged(signature)
    const currentOutSnapshot = codexOutSnapshot()
    const newOutputs = Object.keys(currentOutSnapshot).filter((relativePath) => !(relativePath in baselineOutSnapshot))
    const baselineUnchanged = Object.entries(baselineOutSnapshot)
      .every(([relativePath, hash]) => currentOutSnapshot[relativePath] === hash)
    const marker = `Monitor-Work-Item: ${workItem}`
    const boundOutputs = newOutputs.filter((relativePath) => {
      try {
        const content = fs.readFileSync(path.join(root, 'Codex out', relativePath), 'utf8')
        return Buffer.byteLength(content, 'utf8') >= 1_000 &&
          /^Review-Verdict: (?:GO|NO-GO|BLOCKED)$/m.test(content) &&
          content.includes(marker) && frozenPacketLines(signature).every((line) => content.includes(line))
      } catch { return false }
    })
    let lastMessage = ''
    try { lastMessage = fs.readFileSync(lastMessagePath, 'utf8') } catch {}
    const sentinelPresent = lastMessage.includes(`MONITOR_WORK_ITEM_COMPLETE ${workItem}`)
    const complete = exitCode === 0 && receiptsComplete && sourceSnapshotIntact && baselineUnchanged &&
      boundOutputs.length > 0 && sentinelPresent
    appendEvent('review_finished', {
      signature, workItem, exitCode, clean, receiptsComplete, sourceSnapshotIntact,
      baselineUnchanged, newOutputs, boundOutputs, sentinelPresent,
      remaining: clean ? [] : pendingFiles(remaining),
    })
    return {
      status: complete ? 'complete' : 'incomplete',
      exitCode,
      clean,
      receiptsComplete,
      sourceSnapshotIntact,
      baselineUnchanged,
      newOutputs,
      boundOutputs,
      sentinelPresent,
      workItem,
    }
  } finally {
    if (stdoutFd !== null) fs.closeSync(stdoutFd)
    if (stderrFd !== null) fs.closeSync(stderrFd)
    releaseLock(reviewLock)
  }
}

async function stablePendingNotice() {
  const first = scanInbox()
  if (!first) return null
  const firstSignature = signatureFor(first)
  const firstAgeMs = youngestPacketAgeMs(firstSignature)
  if (!Number.isFinite(firstAgeMs) || firstAgeMs < quiescenceMs) {
    appendEvent('packet_quiescing', { signature: firstSignature, ageMs: firstAgeMs, quiescenceMs })
    return null
  }
  await new Promise((resolve) => setTimeout(resolve, stabilitySampleMs))
  const second = scanInbox()
  if (!second) return null
  const secondSignature = signatureFor(second)
  if (firstSignature !== secondSignature) {
    appendEvent('packet_not_stable', { firstSignature, secondSignature })
    return null
  }
  const secondAgeMs = youngestPacketAgeMs(secondSignature)
  if (!Number.isFinite(secondAgeMs) || secondAgeMs < quiescenceMs) {
    appendEvent('packet_quiescing', { signature: secondSignature, ageMs: secondAgeMs, quiescenceMs })
    return null
  }
  return { notice: second, signature: secondSignature }
}

async function cycle() {
  const state = readJson(statePath, {})
  const scanned = await stablePendingNotice()
  // Persisted active work wins even when receipts already made the scanner clean.
  // Do not key recovery on `lastResult`: a crash can occur after the pre-run
  // state write but before any result exists.
  const terminalSourceMutation = state.lastResult?.status === 'incomplete' &&
    state.lastResult?.sourceSnapshotIntact === false
  let recoveryNotice = state.activeNotice || (
    state.lastResult?.status === 'incomplete' && !terminalSourceMutation
      ? noticeFromSignature(state.activeSignature || state.lastAttemptSignature || '')
      : ''
  )
  const persistedRecoverySignature = state.activeSignature || state.lastAttemptSignature || ''
  let recoverySignature = recoveryNotice
    ? (signatureHasFrozenHashes(persistedRecoverySignature)
      ? persistedRecoverySignature
      : signatureFor(recoveryNotice))
    : ''

  // A frozen source mutation can never be repaired by replaying the same work item. Older
  // monitor versions retained this state forever, allowing it to starve every newer packet.
  if (recoveryNotice && terminalSourceMutation &&
      (!state.lastResultSignature || state.lastResultSignature === recoverySignature)) {
    appendEvent('review_recovery_superseded', {
      signature: recoverySignature,
      replacementSignature: scanned?.signature || null,
      reason: 'source_snapshot_changed',
    })
    writeJson(statePath, {
      ...state,
      activeSignature: null,
      activeNotice: null,
      baselineOutSnapshot: null,
      childPid: null,
    })
    recoveryNotice = ''
    recoverySignature = ''
  }

  let pending = recoveryNotice
    ? { notice: recoveryNotice, signature: recoverySignature }
    : scanned
  let usingRecovery = Boolean(recoveryNotice)
  if (!pending) return 'clean'

  // The circuit is scoped to one exact frozen packet set. A stable scanner result containing a
  // new or changed packet must make forward progress instead of sitting behind that old circuit.
  const recoveryAttempts = state.lastAttemptSignature === recoverySignature
    ? Math.max(0, Number(state.attemptCount || 0))
    : 0
  if (usingRecovery && recoveryAttempts >= maxAttempts && scanned &&
      scanned.signature !== recoverySignature &&
      frozenPacketSetsDiffer(scanned.signature, recoverySignature)) {
    appendEvent('review_circuit_yielded_to_fresh_scan', {
      signature: recoverySignature,
      replacementSignature: scanned.signature,
      attempts: recoveryAttempts,
      maxAttempts,
    })
    pending = scanned
    usingRecovery = false
  }

  if (!usingRecovery && state.handledSignature === pending.signature) return 'handled_pending'
  if (!usingRecovery && state.handledSignature &&
      unchangedSubsetOfHandled(pending.signature, state.handledSignature)) {
    appendEvent('handled_pending_subset', {
      signature: pending.signature,
      previousHandledSignature: state.handledSignature,
    })
    writeJson(statePath, {
      ...state,
      handledSignature: pending.signature,
      pending: pendingFiles(pending.notice),
    })
    return 'handled_pending'
  }
  const orphanedReview = orphanedActiveReview(state, pending.signature)
  const lastAttemptAt = Date.parse(state.lastAttemptAt || '')
  if (!orphanedReview && state.lastAttemptSignature === pending.signature && Number.isFinite(lastAttemptAt) && Date.now() - lastAttemptAt < retryBackoffMs) {
    return 'backoff'
  }
  const previousAttempts = state.lastAttemptSignature === pending.signature
    ? Math.max(0, Number(state.attemptCount || 0))
    : 0
  if (previousAttempts >= maxAttempts) {
    appendEvent('review_circuit_open', { signature: pending.signature, attempts: previousAttempts, maxAttempts })
    return 'circuit_open'
  }
  if (orphanedReview) {
    appendEvent('review_orphaned_recovery', {
      signature: pending.signature,
      childPid: orphanedReview.childPid,
      previousAttempts,
    })
  }
  const attemptCount = previousAttempts + 1
  const baselineOutSnapshot = state.activeSignature === pending.signature &&
    state.baselineOutSnapshot && typeof state.baselineOutSnapshot === 'object' && !Array.isArray(state.baselineOutSnapshot)
    ? state.baselineOutSnapshot
    : codexOutSnapshot()
  writeJson(statePath, {
    lastAttemptAt: new Date().toISOString(),
    lastAttemptSignature: pending.signature,
    activeSignature: pending.signature,
    activeNotice: pending.notice,
    baselineOutSnapshot,
    attemptCount,
    handledSignature: state.handledSignature || null,
    lastResult: null,
    lastResultSignature: null,
    pending: pendingFiles(pending.notice),
  })
  const result = await runReviewer(pending.notice, pending.signature, baselineOutSnapshot, attemptCount)
  const retryableIncomplete = result.status !== 'complete' && result.sourceSnapshotIntact !== false
  if (result.status !== 'complete' && !retryableIncomplete) {
    appendEvent('review_recovery_not_retryable', {
      signature: pending.signature,
      reason: 'source_snapshot_changed',
    })
  }
  writeJson(statePath, {
    lastAttemptAt: new Date().toISOString(),
    lastAttemptSignature: pending.signature,
    activeSignature: retryableIncomplete ? pending.signature : null,
    activeNotice: retryableIncomplete ? pending.notice : null,
    baselineOutSnapshot: retryableIncomplete ? baselineOutSnapshot : null,
    attemptCount,
    handledSignature: result.status === 'complete' && !result.clean ? pending.signature : null,
    lastResult: result,
    lastResultSignature: pending.signature,
    childPid: null,
    pending: result.clean ? [] : pendingFiles(scanInbox()),
  })
  return result.status
}

async function main() {
  if (!acquireLock(monitorLock, 'monitor')) {
    appendEvent('monitor_duplicate_refused')
    process.exit(0)
  }
  appendEvent('monitor_started', {
    once, pollMs, quiescenceMs, stabilitySampleMs, retryBackoffMs, reviewTimeoutMs, maxAttempts,
  })
  writeHeartbeat('started', { pollMs, quiescenceMs, stabilitySampleMs })
  const cleanup = () => releaseLock(monitorLock)
  process.once('exit', cleanup)
  process.once('SIGINT', () => { cleanup(); process.exit(0) })
  process.once('SIGTERM', () => { cleanup(); process.exit(0) })
  try {
    do {
      try {
        const result = await cycle()
        writeHeartbeat('cycle_finished', { result })
        if (once) {
          appendEvent('monitor_once_finished', { result })
          process.exit(result === 'incomplete' ? 2 : result === 'circuit_open' ? 3 : 0)
        }
      } catch (error) {
        appendEvent('monitor_error', { error: error instanceof Error ? error.stack || error.message : String(error) })
        writeHeartbeat('cycle_error', { error: error instanceof Error ? error.message : String(error) })
        if (once) throw error
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs))
    } while (!once)
  } finally {
    cleanup()
  }
}

if (process.argv.includes('--print-default-runner-args')) {
  console.log(JSON.stringify(defaultRunnerArgs('LAST_MESSAGE_PATH')))
  process.exit(0)
}

main().catch((error) => {
  appendEvent('monitor_fatal', { error: error instanceof Error ? error.stack || error.message : String(error) })
  console.error(error)
  process.exit(1)
})
