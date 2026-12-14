#!/usr/bin/env node
'use strict'

const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const monitor = path.join(__dirname, 'codex-collaboration-monitor.js')
const scanner = path.join(__dirname, 'check-collaboration-inbox.js')
const suiteRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-collab-monitor-test-'))
const stub = path.join(suiteRoot, 'runner-stub.js')

fs.writeFileSync(stub, String.raw`
'use strict'
const fs = require('fs')
const path = require('path')
const mode = process.argv[2]
const root = process.env.AI_CONTENT_COLLAB_ROOT
const lastMessage = process.env.CODEX_COLLAB_LAST_MESSAGE_PATH
let prompt = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => { prompt += chunk })
process.stdin.on('end', () => {
  const workItem = (prompt.match(/^Monitor work item: ([a-f0-9]+)$/m) || [])[1]
  const packetLines = [...prompt.matchAll(/^Packet-SHA256: (Claude out\/.+) ([a-f0-9]{64})$/gm)]
  if (!workItem || packetLines.length === 0) process.exit(9)

  const copyReceipts = () => {
    for (const match of packetLines) {
      const source = path.join(root, ...match[1].split('/'))
      const receipt = path.join(root, 'Codex in', ...match[1].slice('Claude out/'.length).split('/'))
      fs.mkdirSync(path.dirname(receipt), { recursive: true })
      fs.copyFileSync(source, receipt)
    }
  }
  const publishBoundReview = () => {
    const review = path.join(root, 'Codex out', 'monitor-test-' + workItem + '.md')
    fs.mkdirSync(path.dirname(review), { recursive: true })
    const lines = [
      '# Synthetic monitor review',
      '',
      'Review-Verdict: GO',
      'Monitor-Work-Item: ' + workItem,
      ...packetLines.map((match) => 'Packet-SHA256: ' + match[1] + ' ' + match[2]),
      'Runner-CWD: ' + process.cwd(),
      '',
      '## Verification evidence',
      '',
      'The isolated stub verified the frozen packet hashes, created byte-identical receipts, preserved the sender packets, published a marker-bound immutable artifact, and emitted the exact completion sentinel. This repeated text intentionally makes the synthetic artifact large enough to exercise the monitor substantive-output threshold rather than passing with a marker-only acknowledgement.',
      '',
      'No product code, planning files, databases, providers, deployments, remotes, or external systems were touched. The test asserts receipt completeness, source immutability, baseline output immutability, work-item binding, packet-hash binding, and sentinel binding.',
      '',
      'The synthetic verdict is scoped only to monitor protocol mechanics. It does not make claims about application implementation quality. '.repeat(8),
      '',
    ]
    fs.writeFileSync(review, lines.join('\n'))
  }
  const finish = (sentinel = true) => {
    fs.mkdirSync(path.dirname(lastMessage), { recursive: true })
    fs.writeFileSync(lastMessage, sentinel ? 'MONITOR_WORK_ITEM_COMPLETE ' + workItem + '\n' : 'INCOMPLETE\n')
  }

  if (mode === 'fail') process.exit(7)
  if (mode === 'receipt-only') {
    copyReceipts()
    finish(false)
    process.exit(0)
  }
  if (mode === 'unrelated-output') {
    copyReceipts()
    fs.mkdirSync(path.join(root, 'Codex out'), { recursive: true })
    fs.writeFileSync(path.join(root, 'Codex out', 'unrelated.md'), '# unrelated\n')
    finish(true)
    process.exit(0)
  }
  if (mode === 'mismatch-blocker') {
    publishBoundReview()
    finish(true)
    process.exit(0)
  }

  copyReceipts()
  publishBoundReview()
  if (mode === 'complete-with-new') {
    const later = path.join(root, 'Claude out', 'later.md')
    fs.writeFileSync(later, '# arrived during review\n')
  }
  if (mode === 'mutate-source') {
    const source = path.join(root, ...packetLines[0][1].split('/'))
    fs.appendFileSync(source, '\nchanged after freeze\n')
  }
  finish(true)
  process.exit(0)
})
`, 'utf8')

function caseRoot(name) {
  const root = path.join(suiteRoot, name)
  fs.mkdirSync(path.join(root, 'Claude out'), { recursive: true })
  fs.mkdirSync(path.join(root, 'Codex in'), { recursive: true })
  fs.mkdirSync(path.join(root, 'Codex out'), { recursive: true })
  return root
}

function publish(root, relative = '141/packet.md', text = '# packet\n') {
  const source = path.join(root, 'Claude out', ...relative.split('/'))
  fs.mkdirSync(path.dirname(source), { recursive: true })
  fs.writeFileSync(source, text)
  return source
}

function envFor(root, mode) {
  return {
    ...process.env,
    AI_CONTENT_COLLAB_ROOT: root,
    CODEX_HOME: path.join(root, 'codex-home'),
    CODEX_COLLAB_POLL_MS: '500',
    CODEX_COLLAB_QUIESCENCE_MS: '0',
    CODEX_COLLAB_STABILITY_SAMPLE_MS: '250',
    CODEX_COLLAB_RETRY_BACKOFF_MS: '60000',
    CODEX_COLLAB_REVIEW_TIMEOUT_MS: '60000',
    CODEX_COLLAB_MAX_ATTEMPTS: '2',
    CODEX_COLLAB_RUNNER_EXE: process.execPath,
    CODEX_COLLAB_RUNNER_ARGS_JSON: JSON.stringify([stub, mode]),
  }
}

function run(root, mode, envOverrides = {}) {
  return spawnSync(process.execPath, [monitor, '--once'], {
    cwd: root,
    env: { ...envFor(root, mode), ...envOverrides },
    encoding: 'utf8',
    timeout: 20_000,
  })
}

function scan(root) {
  return spawnSync(process.execPath, [scanner, 'codex'], {
    cwd: root,
    env: { ...process.env, AI_CONTENT_COLLAB_ROOT: root, CODEX_HOME: path.join(root, 'codex-home') },
    encoding: 'utf8',
    timeout: 10_000,
  }).stdout.trim()
}

function statePath(root) {
  return path.join(root, 'codex-home', 'collaboration-monitor', 'codex-background-state.json')
}

function ageState(root) {
  const file = statePath(root)
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  state.lastAttemptAt = '2000-01-01T00:00:00.000Z'
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n')
}

function events(root) {
  const file = path.join(root, 'codex-home', 'collaboration-monitor', 'codex-background-events.jsonl')
  return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse)
}

function publishManualReview(root, source, relative = 'manual-review.md') {
  const packetPath = path.relative(root, source).replace(/\\/g, '/')
  const hash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')
  const review = path.join(root, 'Codex out', ...relative.split('/'))
  fs.mkdirSync(path.dirname(review), { recursive: true })
  fs.writeFileSync(review, [
    '# Manual synthetic review',
    '',
    'Review-Verdict: GO',
    `Packet-SHA256: ${packetPath} ${hash}`,
    '',
  ].join('\n'))
}

const results = []

// A newly written sender path is not frozen until it has been quiescent for the configured window.
{
  const root = caseRoot('quiescence')
  const source = publish(root)
  const quiescentEnv = { CODEX_COLLAB_QUIESCENCE_MS: '60000' }
  const deferred = run(root, 'complete', quiescentEnv)
  assert.equal(deferred.status, 0, deferred.stderr)
  assert.match(scan(root), /Claude out\/141\/packet\.md/)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'packet_quiescing').length, 1)

  const old = new Date(Date.now() - 120_000)
  fs.utimesSync(source, old, old)
  const accepted = run(root, 'complete', quiescentEnv)
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.equal(scan(root), '')
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)
  results.push('quiescence_window')
}

// Receipt bytes are part of the frozen work identity and receive the same quiescence window.
{
  const root = caseRoot('receipt-quiescence')
  const source = publish(root)
  const old = new Date(Date.now() - 120_000)
  fs.utimesSync(source, old, old)
  const receipt = path.join(root, 'Codex in', '141', 'packet.md')
  fs.mkdirSync(path.dirname(receipt), { recursive: true })
  fs.writeFileSync(receipt, '# fresh mismatching receipt\n')
  const quiescentEnv = { CODEX_COLLAB_QUIESCENCE_MS: '60000' }

  assert.equal(run(root, 'mismatch-blocker', quiescentEnv).status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 0)
  fs.utimesSync(receipt, old, old)
  assert.equal(run(root, 'mismatch-blocker', quiescentEnv).status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)
  results.push('receipt_quiescence_window')
}

// Happy path: stable detection -> receipt -> marker-bound review -> sentinel.
{
  const root = caseRoot('happy')
  publish(root)
  const result = run(root, 'complete')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(scan(root), '')
  const finished = events(root).find((entry) => entry.event === 'review_finished')
  assert.equal(finished.receiptsComplete, true)
  assert.equal(finished.sourceSnapshotIntact, true)
  assert.equal(finished.baselineUnchanged, true)
  assert.equal(finished.sentinelPresent, true)
  assert.equal(finished.boundOutputs.length, 1)
  const review = fs.readFileSync(path.join(root, 'Codex out', finished.boundOutputs[0]), 'utf8')
  assert.ok(review.includes(`Runner-CWD: ${path.join(root, 'codex-home', 'collaboration-monitor', 'worker-workspace')}`))
  results.push('happy_path')
}

// The real default launcher must support the deliberately non-git isolation workspace.
{
  const root = caseRoot('default-launcher-contract')
  const result = spawnSync(process.execPath, [monitor, '--print-default-runner-args'], {
    cwd: root,
    env: envFor(root, 'complete'),
    encoding: 'utf8',
    timeout: 10_000,
  })
  assert.equal(result.status, 0, result.stderr)
  const args = JSON.parse(result.stdout)
  assert.ok(args.includes('--strict-config'))
  assert.ok(args.includes('features.hooks=false'))
  assert.ok(args.includes('--skip-git-repo-check'))
  assert.ok(args.includes('model_auto_compact_token_limit=90000'))
  assert.equal(args[args.indexOf('--sandbox') + 1], 'danger-full-access')
  results.push('isolated_default_launcher_contract')
}

// Receipt-only crash recovery: scanner itself retains the incomplete work and persisted state reruns it.
{
  const root = caseRoot('receipt-recovery')
  publish(root)
  assert.equal(run(root, 'receipt-only').status, 2)
  assert.match(scan(root), /RECEIPTED_NO_REVIEW/)
  ageState(root)
  assert.equal(run(root, 'complete').status, 0)
  const starts = events(root).filter((entry) => entry.event === 'review_started')
  assert.equal(starts.length, 2)
  results.push('receipt_only_recovery')
}

function seedOrphanedReview(root, source, attemptCount = 1) {
  const notice = scan(root)
  const stat = fs.statSync(source)
  const pending = [{
    path: path.relative(root, source).replace(/\\/g, '/'),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'),
  }]
  const signature = JSON.stringify({ notice, files: pending })
  const file = statePath(root)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({
    lastAttemptAt: new Date().toISOString(),
    lastAttemptSignature: signature,
    activeSignature: signature,
    activeNotice: notice,
    baselineOutSnapshot: {},
    attemptCount,
    handledSignature: null,
    pending,
    childPid: 2147483647,
  }, null, 2) + '\n')
}

// A receipt-only orphan is rediscovered even when no monitor active state survived.
{
  const root = caseRoot('orphan-receipt-recovery')
  const source = publish(root)
  const receipt = path.join(root, 'Codex in', '141', 'packet.md')
  fs.mkdirSync(path.dirname(receipt), { recursive: true })
  fs.copyFileSync(source, receipt)
  assert.match(scan(root), /RECEIPTED_NO_REVIEW/)
  assert.equal(run(root, 'complete').status, 0)
  assert.equal(scan(root), '')
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)
  results.push('orphan_receipt_rediscovered')
}

// A task hard-killed before it records a result retries on the next cycle despite fresh backoff state.
{
  const root = caseRoot('pre-result-hard-kill-recovery')
  const source = publish(root)
  seedOrphanedReview(root, source)

  const recovered = run(root, 'complete')
  assert.equal(recovered.status, 0, recovered.stderr)
  assert.equal(scan(root), '')
  const recorded = events(root)
  const recovery = recorded.find((entry) => entry.event === 'review_orphaned_recovery')
  assert.ok(recovery)
  assert.equal(recovery.childPid, 2147483647)
  assert.equal(recovery.previousAttempts, 1)
  assert.equal(recorded.filter((entry) => entry.event === 'review_started').length, 1)
  const finalState = JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
  assert.equal(finalState.activeSignature, null)
  assert.equal(finalState.lastResult.status, 'complete')
  assert.equal(finalState.lastResultSignature, finalState.lastAttemptSignature)
  results.push('pre_result_hard_kill_recovery')
}

// An unrelated new Markdown file cannot satisfy the work-item binding.
{
  const root = caseRoot('unrelated-output')
  publish(root)
  assert.equal(run(root, 'unrelated-output').status, 2)
  const finished = events(root).find((entry) => entry.event === 'review_finished')
  assert.deepEqual(finished.boundOutputs, [])
  results.push('unrelated_output_rejected')
}

// Frozen sender content cannot change under an active work item.
{
  const root = caseRoot('source-mutation')
  publish(root)
  assert.equal(run(root, 'mutate-source').status, 2)
  const finished = events(root).find((entry) => entry.event === 'review_finished')
  assert.equal(finished.sourceSnapshotIntact, false)
  const failedState = JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
  assert.equal(failedState.activeSignature, null)
  assert.equal(failedState.activeNotice, null)
  assert.equal(events(root).filter((entry) => entry.event === 'review_recovery_not_retryable').length, 1)
  assert.match(scan(root), /RECEIPT_MISMATCH/)
  assert.equal(run(root, 'mismatch-blocker').status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 2)
  results.push('source_mutation_rejected')
}

// Legacy state from an older monitor retained an impossible source-mutated recovery forever.
// It must be retired in-place and the current canonical packet signature must start at attempt 1.
{
  const root = caseRoot('legacy-source-mutation-state')
  const source = publish(root)
  seedOrphanedReview(root, source)
  const file = statePath(root)
  const legacyState = JSON.parse(fs.readFileSync(file, 'utf8'))
  legacyState.lastResult = { status: 'incomplete', sourceSnapshotIntact: false }
  legacyState.lastResultSignature = legacyState.activeSignature
  legacyState.childPid = null
  fs.writeFileSync(file, JSON.stringify(legacyState, null, 2) + '\n')
  fs.appendFileSync(source, '# changed current packet\n')

  assert.equal(run(root, 'complete').status, 0)
  assert.equal(scan(root), '')
  const finalState = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.notEqual(finalState.lastAttemptSignature, legacyState.activeSignature)
  assert.equal(finalState.attemptCount, 1)
  assert.equal(finalState.activeSignature, null)
  const superseded = events(root).find((entry) => entry.event === 'review_recovery_superseded')
  assert.ok(superseded)
  assert.equal(superseded.reason, 'source_snapshot_changed')
  results.push('legacy_source_mutation_state_retired')
}

// A packet arriving during review remains pending for the next cycle.
{
  const root = caseRoot('mid-run-arrival')
  publish(root)
  assert.equal(run(root, 'complete-with-new').status, 0)
  assert.match(scan(root), /Claude out\/later\.md/)
  results.push('mid_run_arrival_preserved')
}

// Receipt mismatch is handled once by a bound blocker/review, never overwritten or respent.
{
  const root = caseRoot('receipt-mismatch')
  const source = publish(root)
  const receipt = path.join(root, 'Codex in', '141', 'packet.md')
  fs.mkdirSync(path.dirname(receipt), { recursive: true })
  fs.writeFileSync(receipt, '# different receipt\n')
  assert.match(scan(root), /RECEIPT_MISMATCH/)
  assert.equal(run(root, 'mismatch-blocker').status, 0)
  assert.equal(fs.readFileSync(receipt, 'utf8'), '# different receipt\n')
  assert.equal(run(root, 'fail').status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)

  // Same status and sender bytes, but a different mismatching receipt, is a distinct work item.
  const firstHandledSignature = JSON.parse(fs.readFileSync(statePath(root), 'utf8')).handledSignature
  fs.writeFileSync(receipt, '# another different receipt\n')
  assert.match(scan(root), /RECEIPT_MISMATCH/)
  assert.equal(run(root, 'mismatch-blocker').status, 0)
  assert.equal(fs.readFileSync(receipt, 'utf8'), '# another different receipt\n')
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 2)
  const secondState = JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
  assert.notEqual(secondState.handledSignature, firstHandledSignature)
  assert.equal(secondState.attemptCount, 1)
  assert.ok(fs.existsSync(source))
  results.push('mismatch_handled_once_per_receipt_identity')
}

// When a completed aggregate shrinks, an unchanged/status-identical remainder was already bound by
// the completed review. Do not spend a second reviewer merely because resolved members disappeared.
{
  const root = caseRoot('handled-subset')
  const sourceA = publish(root, '141/a.md', '# packet a\n')
  const sourceB = publish(root, '148/b.md', '# packet b\n')
  for (const [source, relative] of [[sourceA, '141/a.md'], [sourceB, '148/b.md']]) {
    const receipt = path.join(root, 'Codex in', ...relative.split('/'))
    fs.mkdirSync(path.dirname(receipt), { recursive: true })
    fs.writeFileSync(receipt, '# different receipt\n')
    assert.notEqual(fs.readFileSync(source, 'utf8'), fs.readFileSync(receipt, 'utf8'))
  }
  assert.equal(run(root, 'mismatch-blocker').status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)

  fs.unlinkSync(sourceA)
  assert.match(scan(root), /Claude out\/148\/b\.md/)
  assert.equal(run(root, 'fail').status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)
  assert.equal(events(root).filter((entry) => entry.event === 'handled_pending_subset').length, 1)

  // A receipt-state change for the same sender identity is new work and must not be subset-deduped.
  fs.unlinkSync(path.join(root, 'Codex in', '148', 'b.md'))
  assert.match(scan(root), /\[NEW\] Claude out\/148\/b\.md/)
  assert.equal(run(root, 'complete').status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 2)
  results.push('handled_subset_without_receipt_state_masking')
}

// Two failed attempts open the circuit; the third cycle launches no reviewer.
{
  const root = caseRoot('circuit')
  publish(root)
  assert.equal(run(root, 'fail').status, 2)
  assert.equal(run(root, 'complete').status, 0)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 1)
  assert.equal(events(root).filter((entry) => entry.event === 'monitor_once_finished').at(-1).result, 'backoff')
  ageState(root)
  assert.equal(run(root, 'fail').status, 2)
  ageState(root)
  assert.equal(run(root, 'fail').status, 3)
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 2)
  assert.equal(events(root).filter((entry) => entry.event === 'review_circuit_open').length, 1)

  // A genuinely new packet changes the frozen packet set and must not remain starved behind the
  // exhausted signature. The new aggregate gets its own bounded attempt budget.
  publish(root, '148/later.md', '# later packet\n')
  const exhaustedSignature = JSON.parse(fs.readFileSync(statePath(root), 'utf8')).lastAttemptSignature
  assert.equal(run(root, 'complete').status, 0)
  assert.equal(scan(root), '')
  assert.equal(events(root).filter((entry) => entry.event === 'review_started').length, 3)
  assert.equal(events(root).filter((entry) => entry.event === 'review_circuit_yielded_to_fresh_scan').length, 1)
  const yieldedState = JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
  assert.notEqual(yieldedState.lastAttemptSignature, exhaustedSignature)
  assert.equal(yieldedState.attemptCount, 1)
  results.push('two_attempt_circuit_breaker')
}

// A receipt-state/identity transition is a new frozen work item even when the sender is unchanged,
// so it must escape an exhausted source signature with an attempt-1 budget.
{
  const root = caseRoot('circuit-receipt-transition')
  publish(root)
  assert.equal(run(root, 'fail').status, 2)
  ageState(root)
  assert.equal(run(root, 'fail').status, 2)
  ageState(root)
  assert.equal(run(root, 'fail').status, 3)
  const exhaustedSignature = JSON.parse(fs.readFileSync(statePath(root), 'utf8')).lastAttemptSignature

  const receipt = path.join(root, 'Codex in', '141', 'packet.md')
  fs.mkdirSync(path.dirname(receipt), { recursive: true })
  fs.writeFileSync(receipt, '# mismatching receipt appeared\n')
  assert.match(scan(root), /RECEIPT_MISMATCH/)
  assert.equal(run(root, 'mismatch-blocker').status, 0)
  assert.equal(fs.readFileSync(receipt, 'utf8'), '# mismatching receipt appeared\n')
  const finalState = JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
  assert.notEqual(finalState.lastAttemptSignature, exhaustedSignature)
  assert.equal(finalState.attemptCount, 1)
  assert.equal(events(root).filter((entry) => entry.event === 'review_circuit_yielded_to_fresh_scan').length, 1)
  results.push('circuit_receipt_transition')
}

// Resolving one member of an exhausted multi-packet set changes the exact set. The unresolved
// subset must receive a fresh bounded attempt instead of remaining behind the obsolete circuit.
{
  const root = caseRoot('circuit-subset-transition')
  const sourceA = publish(root, '141/a.md', '# packet a\n')
  publish(root, '148/b.md', '# packet b\n')
  assert.equal(run(root, 'fail').status, 2)
  ageState(root)
  assert.equal(run(root, 'fail').status, 2)
  ageState(root)
  assert.equal(run(root, 'fail').status, 3)

  const receiptA = path.join(root, 'Codex in', '141', 'a.md')
  fs.mkdirSync(path.dirname(receiptA), { recursive: true })
  fs.copyFileSync(sourceA, receiptA)
  publishManualReview(root, sourceA)
  const remaining = scan(root)
  assert.doesNotMatch(remaining, /Claude out\/141\/a\.md/)
  assert.match(remaining, /Claude out\/148\/b\.md/)

  assert.equal(run(root, 'complete').status, 0)
  assert.equal(scan(root), '')
  const finalState = JSON.parse(fs.readFileSync(statePath(root), 'utf8'))
  assert.equal(finalState.attemptCount, 1)
  assert.equal(events(root).filter((entry) => entry.event === 'review_circuit_yielded_to_fresh_scan').length, 1)
  results.push('circuit_subset_transition')
}

console.log(JSON.stringify({ passed: results.length, tests: results }, null, 2))

const safePrefix = path.join(os.tmpdir(), 'codex-collab-monitor-test-')
if (!suiteRoot.startsWith(safePrefix)) throw new Error(`unsafe cleanup target: ${suiteRoot}`)
fs.rmSync(suiteRoot, { recursive: true, force: true })
