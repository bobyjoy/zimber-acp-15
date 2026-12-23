#!/usr/bin/env node
'use strict'

const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const scanner = path.join(__dirname, 'check-collaboration-inbox.js')
const suiteRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'collaboration-inbox-test-'))
const results = []

function caseRoot(name) {
  const root = path.join(suiteRoot, name)
  for (const folder of ['Claude out', 'Codex in', 'Codex out', 'Codex in', 'Claude in']) {
    fs.mkdirSync(path.join(root, folder), { recursive: true })
  }
  return root
}

function write(root, relativePath, content) {
  const target = path.join(root, ...relativePath.split('/'))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content, 'utf8')
  return target
}

function digest(content) {
  return crypto.createHash('sha256').update(content).digest('hex')
}

const TOMBSTONE_AUTHORIZATION_DOMAIN = 'collaboration-tombstone-v2'

function tombstoneAuthorizationSha256(entry) {
  const payload = [
    TOMBSTONE_AUTHORIZATION_DOMAIN,
    `packet=${entry.packet}`,
    `packetSha256=${entry.packetSha256.toLowerCase()}`,
    `receiptSha256=${entry.receiptSha256.toLowerCase()}`,
    `supersededBy=${entry.supersededBy}`,
    `supersededBySha256=${entry.supersededBySha256.toLowerCase()}`,
    '',
  ].join('\n')
  return digest(payload)
}

// acp.12: the existing legs read the full listing, so scan() passes --verbose; scanQuiet() is the hook's default output.
function scan(root, role = 'codex', args = ['--verbose']) {
  const result = spawnSync(process.execPath, [scanner, role, ...args], {
    cwd: root,
    env: {
      ...process.env,
      AI_CONTENT_COLLAB_ROOT: root,
      CODEX_HOME: path.join(root, 'codex-home'),
      COLLABORATION_SCANNER_NO_AUDIT: '1',
    },
    encoding: 'utf8',
    timeout: 10_000,
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

function scanQuiet(root, role = 'codex') {
  return scan(root, role, [])
}

function publishClaudePacket(root, content = '# packet\n') {
  return write(root, 'Claude out/packet.md', content)
}

function copyReceipt(root) {
  fs.copyFileSync(path.join(root, 'Claude out', 'packet.md'), path.join(root, 'Codex in', 'packet.md'))
}

function publishReview(root, packetContent, options = {}) {
  const hash = options.hash || digest(packetContent)
  const verdict = options.verdict === false ? '' : 'Review-Verdict: GO\n'
  write(root, 'Codex out/review.md', [
    '# Review',
    verdict.trimEnd(),
    `Packet-SHA256: Claude out/packet.md ${hash}`,
    '',
  ].filter(Boolean).join('\n'))
}

function installTombstone(root, packetContent, replacementContent = '# replacement packet\n', options = {}) {
  const archivedReceiptContent = options.archivedReceiptContent || '# transformed receipt\n'
  const entry = {
    packet: 'Claude out/packet.md',
    packetSha256: digest(packetContent),
    receiptSha256: digest(archivedReceiptContent),
    supersededBy: 'Claude out/replacement.md',
    supersededBySha256: digest(replacementContent),
  }
  entry.authorizationSha256 = tombstoneAuthorizationSha256(entry)

  const reviewLines = [
    '# Tombstone authorization',
    `Review-Verdict: ${options.verdict || 'GO'}`,
  ]
  if (options.bindPacket !== false) reviewLines.push(`Packet-SHA256: ${entry.packet} ${entry.packetSha256}`)
  if (options.bindReplacement !== false) reviewLines.push(`Packet-SHA256: ${entry.supersededBy} ${entry.supersededBySha256}`)
  if (options.bindAuthorization !== false) reviewLines.push(`Tombstone-Authorization-SHA256: ${entry.authorizationSha256}`)
  reviewLines.push('')
  const reviewContent = reviewLines.join('\n')
  entry.supersessionReview = 'Codex out/supersession-review.md'
  entry.supersessionReviewSha256 = digest(reviewContent)

  write(root, 'Claude out/replacement.md', replacementContent)
  write(root, 'Codex in/replacement.md', replacementContent)
  write(root, 'Codex out/supersession-review.md', reviewContent)
  write(root, 'Claude in/supersession-review.md', options.reviewReceiptContent || reviewContent)
  write(root, '.collaboration-tombstones.json', JSON.stringify({
    schema_version: 2,
    superseded: [entry],
  }, null, 2))
  return { entry, reviewContent }
}

/** Publish a Claude packet and write a receipt whose bytes we choose. */
function publishWithReceipt(root, packetContent, receiptContent) {
  write(root, 'Claude out/packet.md', packetContent)
  write(root, 'Codex in/packet.md', receiptContent)
}

// ══════════════════════════════════════════════════════════════════════════════════════════════
// ‼ P2 (Codex NO-GO on r01) — REPORTING AND CLEANUP RUN AFTER THE CHECKS, NOT IN THE MIDDLE
// ══════════════════════════════════════════════════════════════════════════════════════════════
//
// r01 APPENDED its new checks after the existing `console.log(...)` and `fs.rmSync(suiteRoot)`.
// So a direct `node scripts/check-collaboration-inbox.test.js` printed `passed: 40`, exited 0, and
// THEN ran eleven more checks whose results nothing reported — while `caseRoot()` recreated the
// suite directory the cleanup had just removed, leaking one `collaboration-inbox-test-*` per run.
// Codex measured the temp-directory count going 12 -> 13; I reproduced it at 13 -> 14.
//
// ‼ A HARNESS THAT REPORTS BEFORE IT HAS FINISHED CHECKING IS THE RECURRING FORM AGAIN, POINTED AT
// ITSELF: the number it prints is structurally incapable of counting the checks that come after it.
// The count was not merely stale — it COULD NOT have been right.
//
// Every check now sits inside this `try`, and the report and the cleanup are in the `finally`, so
// they run exactly once, AFTER everything, and the temp tree is removed even when a check throws.
// The re-indent is the whole of the rest of this diff; `git diff -w` shows only the lines below.
try {
  // Freeze the exact payload used by the already-published authorization review.
  assert.equal(tombstoneAuthorizationSha256({
    packet: 'Claude out/PREVIEW/PREVIEW-FEATURE-REVIEW-HANDOFF-r01.md',
    packetSha256: 'd2dd73ed089a60a0ec8e947d40d6b549a7696f87809182ad3542a8ca5dccc904',
    receiptSha256: '39600105a32dae9bfd03c51f7fafbadda24b2a53a9acda20a3c263033c2a6d8c',
    supersededBy: 'Claude out/PREVIEW/PREVIEW-FEATURE-REVIEW-HANDOFF-r03.md',
    supersededBySha256: '678ff01384a7ec663cd238ca7f93f266c32828f1b6499d6e75ab25cdb8e45e91',
  }), '51b3b4534f0716b13ab699960fa5cf0e0c1a9188249e39bf9fb1b6e5cc2f6863')
  results.push('tombstone_authorization_published_vector')

  // Missing receipt is new work.
  {
    const root = caseRoot('new')
    publishClaudePacket(root)
    assert.match(scan(root), /\[NEW\] Claude out\/packet\.md/)
    results.push('new_packet')
  }

  // Copying a receipt cannot hide the absence of a review.
  {
    const root = caseRoot('receipt-only')
    const content = '# packet\n'
    publishClaudePacket(root, content)
    copyReceipt(root)
    const notice = scan(root)
    assert.match(notice, /\[RECEIPTED_NO_REVIEW\] Claude out\/packet\.md/)
    assert.ok(notice.includes(`Packet-SHA256: Claude out/packet.md ${digest(content)}`))
    results.push('receipt_without_review')
  }

  // A marker without a verdict is not a completed review.
  {
    const root = caseRoot('marker-only')
    const content = '# marker-only packet\n'
    publishClaudePacket(root, content)
    copyReceipt(root)
    publishReview(root, content, { verdict: false })
    assert.match(scan(root), /RECEIPTED_NO_REVIEW/)
    results.push('marker_without_verdict_rejected')
  }

  // A verdict bound to the wrong content hash is not a completed review.
  {
    const root = caseRoot('wrong-hash')
    const content = '# wrong-hash packet\n'
    publishClaudePacket(root, content)
    copyReceipt(root)
    publishReview(root, content, { hash: '0'.repeat(64) })
    assert.match(scan(root), /RECEIPTED_NO_REVIEW/)
    results.push('wrong_hash_rejected')
  }

  // Exact receipt + exact packet/hash binding + verdict is complete.
  {
    const root = caseRoot('complete')
    const content = '# complete packet\n'
    publishClaudePacket(root, content)
    copyReceipt(root)
    publishReview(root, content)
    assert.equal(scan(root), '')
    results.push('bound_review_complete')
  }

  // A mismatched receipt takes precedence over any review marker.
  {
    const root = caseRoot('mismatch')
    const content = '# authoritative packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# changed receipt\n')
    publishReview(root, content)
    assert.match(scan(root), /RECEIPT_MISMATCH/)
    results.push('receipt_mismatch_precedence')
  }

  // Claude's side retains receipt-only semantics until its response-binding contract is standardized.
  {
    const root = caseRoot('claude-role')
    write(root, 'Codex out/packet.md', '# Codex packet\n')
    write(root, 'Claude in/packet.md', '# Codex packet\n')
    assert.equal(scan(root, 'claude'), '')
    results.push('claude_role_compatibility')
  }

  // Temporary publication names are ignored.
  {
    const root = caseRoot('partial')
    write(root, 'Claude out/packet.md.partial', '# incomplete\n')
    assert.equal(scan(root), '')
    results.push('partial_ignored')
  }

  // A fully bound replacement retires only the recurring mismatch alert.
  {
    const root = caseRoot('tombstone-valid')
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const notice = scan(root)
    assert.match(notice, /1 archived receipt mismatch\(es\) RETIRED/)
    assert.doesNotMatch(notice, /\[RECEIPT_MISMATCH\]/)
    results.push('tombstone_retires_mismatch')
  }

  // Mutating the authoritative archived packet invalidates its tombstone.
  {
    const root = caseRoot('tombstone-source-mutated')
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    publishClaudePacket(root, '# authoritative packet changed\n')
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push('tombstone_source_mutation_reactivates')
  }

  // Mutating, removing, or replacing the archived receipt with a directory invalidates the tombstone.
  for (const mode of ['mutated', 'missing', 'directory']) {
    const root = caseRoot(`tombstone-archived-receipt-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const receipt = path.join(root, 'Codex in', 'packet.md')
    if (mode === 'mutated') fs.writeFileSync(receipt, '# archived receipt changed\n', 'utf8')
    if (mode === 'missing') fs.rmSync(receipt)
    if (mode === 'directory') {
      fs.rmSync(receipt)
      fs.mkdirSync(receipt)
    }
    const notice = scan(root)
    if (mode === 'missing') assert.match(notice, /\[NEW\]/)
    else assert.match(notice, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push(`tombstone_archived_receipt_${mode}_reactivates`)
  }

  // Mutating or removing the replacement source invalidates every linked tombstone.
  for (const mode of ['mutated', 'missing', 'directory']) {
    const root = caseRoot(`tombstone-replacement-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const replacement = path.join(root, 'Claude out', 'replacement.md')
    if (mode === 'mutated') fs.writeFileSync(replacement, '# replacement changed\n', 'utf8')
    if (mode === 'missing') fs.rmSync(replacement)
    if (mode === 'directory') {
      fs.rmSync(replacement)
      fs.mkdirSync(replacement)
    }
    assert.match(scan(root), /\[RECEIPT_MISMATCH\]/)
    results.push(`tombstone_replacement_${mode}_reactivates`)
  }

  // Mutating or removing the replacement receipt invalidates every linked tombstone.
  for (const mode of ['mutated', 'missing', 'directory']) {
    const root = caseRoot(`tombstone-receipt-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const receipt = path.join(root, 'Codex in', 'replacement.md')
    if (mode === 'mutated') fs.writeFileSync(receipt, '# replacement receipt changed\n', 'utf8')
    if (mode === 'missing') fs.rmSync(receipt)
    if (mode === 'directory') {
      fs.rmSync(receipt)
      fs.mkdirSync(receipt)
    }
    assert.match(scan(root), /\[RECEIPT_MISMATCH\]/)
    results.push(`tombstone_replacement_receipt_${mode}_reactivates`)
  }

  // The pinned GO review and its Claude-in receipt are both authorization inputs.
  for (const mode of ['mutated', 'missing', 'directory']) {
    const root = caseRoot(`tombstone-review-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const review = path.join(root, 'Codex out', 'supersession-review.md')
    if (mode === 'mutated') fs.writeFileSync(review, '# changed review\n', 'utf8')
    if (mode === 'missing') fs.rmSync(review)
    if (mode === 'directory') {
      fs.rmSync(review)
      fs.mkdirSync(review)
    }
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\] Claude out\/packet\.md/)
    assert.match(notice, /TOMBSTONE AUTHORIZATION FAILURE/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push(`tombstone_review_${mode}_reactivates`)
  }

  for (const mode of ['mutated', 'missing', 'directory']) {
    const root = caseRoot(`tombstone-review-receipt-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const receipt = path.join(root, 'Claude in', 'supersession-review.md')
    if (mode === 'mutated') fs.writeFileSync(receipt, '# changed review receipt\n', 'utf8')
    if (mode === 'missing') fs.rmSync(receipt)
    if (mode === 'directory') {
      fs.rmSync(receipt)
      fs.mkdirSync(receipt)
    }
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\] Claude out\/packet\.md/)
    assert.match(notice, /TOMBSTONE AUTHORIZATION FAILURE/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push(`tombstone_review_receipt_${mode}_reactivates`)
  }

  // A pinned review must be an unambiguous GO and bind both packets and the exact tuple digest.
  for (const [mode, options] of [
    ['non-go', { verdict: 'NO-GO' }],
    ['missing-packet-binding', { bindPacket: false }],
    ['missing-replacement-binding', { bindReplacement: false }],
    ['missing-authorization', { bindAuthorization: false }],
  ]) {
    const root = caseRoot(`tombstone-review-semantics-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content, '# replacement packet\n', options)
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\] Claude out\/packet\.md/)
    assert.match(notice, /TOMBSTONE AUTHORIZATION FAILURE/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push(`tombstone_review_${mode}_rejected`)
  }

  // The registry digest must bind the exact source/receipt/replacement tuple.
  {
    const root = caseRoot('tombstone-authorization-digest')
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const registryPath = path.join(root, '.collaboration-tombstones.json')
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
    registry.superseded[0].authorizationSha256 = '0'.repeat(64)
    fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2), 'utf8')
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\] Claude out\/packet\.md/)
    assert.match(notice, /invalid authorization digest/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push('tombstone_authorization_digest_required')
  }

  // A malformed registry suppresses nothing.
  {
    const root = caseRoot('tombstone-malformed')
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    write(root, '.collaboration-tombstones.json', '{ not-json')
    assert.match(scan(root), /\[RECEIPT_MISMATCH\]/)
    results.push('malformed_tombstone_suppresses_nothing')
  }

  // Wrong schema, duplicate packet keys, or traversal paths invalidate the whole registry.
  for (const mode of ['wrong-schema', 'duplicate', 'traversal', 'backslash', 'review-traversal']) {
    const root = caseRoot(`tombstone-registry-${mode}`)
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    installTombstone(root, content)
    const registryPath = path.join(root, '.collaboration-tombstones.json')
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
    if (mode === 'wrong-schema') registry.schema_version = 1
    if (mode === 'duplicate') registry.superseded.push({ ...registry.superseded[0] })
    if (mode === 'traversal') registry.superseded[0].supersededBy = 'Claude out/../outside.md'
    if (mode === 'backslash') registry.superseded[0].packet = 'Claude out\\packet.md'
    if (mode === 'review-traversal') registry.superseded[0].supersessionReview = 'Codex out/../outside.md'
    fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2), 'utf8')
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push(`tombstone_registry_${mode}_suppresses_nothing`)
  }

  // A lexically contained path cannot escape through a junction/symlink ancestor.
  {
    const root = caseRoot('tombstone-review-junction-escape')
    const content = '# archived packet\n'
    publishClaudePacket(root, content)
    write(root, 'Codex in/packet.md', '# transformed receipt\n')
    const { reviewContent } = installTombstone(root, content)
    const outside = path.join(suiteRoot, 'outside-review-junction')
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(outside, 'review.md'), reviewContent, 'utf8')
    const link = path.join(root, 'Codex out', 'linked')
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
    write(root, 'Claude in/linked/review.md', reviewContent)
    const registryPath = path.join(root, '.collaboration-tombstones.json')
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
    registry.superseded[0].supersessionReview = 'Codex out/linked/review.md'
    fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2), 'utf8')
    const notice = scan(root)
    assert.match(notice, /\[RECEIPT_MISMATCH\] Claude out\/packet\.md/)
    assert.match(notice, /escapes Codex out/)
    assert.doesNotMatch(notice, /RETIRED as superseded/)
    results.push('tombstone_review_junction_escape_rejected')
  }

  // A tombstone never suppresses NEW or byte-identically receipted work.
  {
    const root = caseRoot('tombstone-new')
    const content = '# current packet\n'
    publishClaudePacket(root, content)
    installTombstone(root, content)
    assert.match(scan(root), /\[NEW\]/)
    results.push('tombstone_never_suppresses_new')
  }
  {
    const root = caseRoot('tombstone-receipted')
    const content = '# current packet\n'
    publishClaudePacket(root, content)
    copyReceipt(root)
    installTombstone(root, content, '# replacement packet\n', { bindPacket: false })
    assert.match(scan(root), /\[RECEIPTED_NO_REVIEW\]/)
    results.push('tombstone_never_suppresses_receipted')
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════════
  // ‼ (E1) — RECEIPT_NORMALISED, AND THE TEETH THAT MAKE IT WORTH HAVING
  // ══════════════════════════════════════════════════════════════════════════════════════════════
  //
  // The classification is worthless without cases that must come out the UNFAVOURABLE way. The
  // standing lesson from an earlier gap closure is a verify whose assertion could only pass; each
  // leg below names a case that must classify as a MISMATCH, and asserts it does.

  // (a) THE FAVOURABLE CASE — CRLF vs LF, and nothing else, is NORMALISED and NOT pending.
  {
    const root = caseRoot('normalised-crlf-only')
    const body = '# packet\r\n\r\nline one\r\nline two\r\n'
    publishWithReceipt(root, body, body.replace(/\r\n/g, '\n'))
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.doesNotMatch(out, /\[RECEIPT_MISMATCH\]/)
    results.push('normalised_crlf_only_is_not_a_mismatch')
  }

  // (b) ‼ TEETH — ONE NON-CR BYTE OF DIFFERENCE IS STILL A MISMATCH.
  {
    const root = caseRoot('normalised-teeth-one-byte')
    const body = '# packet\r\ncontent\r\n'
    publishWithReceipt(root, body, body.replace(/\r\n/g, '\n') + 'X')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('one_non_cr_byte_is_still_a_mismatch')
  }

  // (c) ‼ TEETH — A CR **AND** A CONTENT BYTE IS A MISMATCH, NOT A NORMALISATION.
  //     This is the case a naive "strip CR then compare" gets right and a naive "if any CR
  //     difference then normalised" gets WRONG. It is asserted explicitly for that reason.
  {
    const root = caseRoot('normalised-teeth-cr-plus-content')
    publishWithReceipt(root, '# packet\r\nalpha\r\n', '# packet\nbeta\n')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('cr_plus_content_byte_is_a_mismatch')
  }

  // (d) ‼ TEETH — THE NORMALISER STRIPS CR AND NOTHING ELSE. A SPACE IS CONTENT.
  //     If it ever grew into "normalise whitespace", "a b" and "ab" would become the same document
  //     and a real edit would pass as a transport artefact.
  {
    const root = caseRoot('normalised-teeth-space-is-content')
    publishWithReceipt(root, '# packet\r\nalpha beta\r\n', '# packet\nalphabeta\n')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('a_space_is_content_not_a_line_ending')
  }

  // (e) ‼ TEETH — AN EMPTY AUTHORITATIVE PACKET IS NOT NORMALISED INTO AGREEMENT WITH REAL CONTENT.
  {
    const root = caseRoot('normalised-teeth-empty')
    publishWithReceipt(root, '', 'content\n')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('empty_packet_vs_content_is_a_mismatch')
  }

  // (f) THE BOUNDARY, ASSERTED AT BOTH SIDES so it is a rule rather than a description: a document
  //     that is ONLY line endings still normalises against its own CRLF form, and that is correct —
  //     the difference really is entirely line endings. Recorded so the boundary is deliberate.
  {
    const root = caseRoot('normalised-only-line-endings')
    publishWithReceipt(root, '\r\n\r\n\r\n', '\n\n\n')
    assert.match(scan(root), /RECEIPT_NORMALISED/)
    results.push('a_document_of_only_line_endings_normalises')
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════════
  // ‼ P1 (Codex NO-GO on r01) — THE RELATION IS "CRLF PAIRS BECOME LF", NOT "DELETE EVERY CR"
  // ══════════════════════════════════════════════════════════════════════════════════════════════
  //
  // ══ WHAT WAS WRONG ══════════════════════════════════════════════════════════════════════════════
  // r01's normaliser was `raw.filter((b) => b !== 0x0d)` — it DELETED EVERY CR BYTE, wherever it sat.
  // So `alpha<CR>beta` and `alphabeta` fell into the same equivalence class and the scanner printed
  // "line endings only" over A DELETED CONTROL BYTE. Codex exercised it through the real scanner and
  // reported authoritative 630777db…e68d0 against receipt a4c4aeb9…3b39f as RECEIPT_NORMALISED. I
  // reproduced both digests and that classification before touching anything.
  //
  // ‼ THE SHAPE IS THIS PROJECT'S RECURRING ONE, IN ITS ELEVENTH COSTUME: **the check that is supposed
  // to prove "only line endings changed" was itself keyed on deleting the byte under test**, so the one
  // alteration it could never report was an alteration to that byte. A relation broader than its own
  // displayed claim does not merely mis-label — it MASKS.
  //
  // ══ THE CORRECTED RELATION, STATED ONCE ═════════════════════════════════════════════════════════
  // RECEIPT_NORMALISED iff the two byte streams are IDENTICAL after replacing each exact `0D 0A` pair
  // with `0A`. An isolated CR is CONTENT and survives canonicalisation unchanged. Bare-CR (old-Mac)
  // line endings are NOT supported; if they ever are, that is a separate written policy that CONVERTS
  // them to LF — never one that deletes them.
  //
  // ‼ EVERY LEG BELOW MARKED "RED FIRST" WAS OBSERVED FAILING AGAINST THE OLD IMPLEMENTATION BEFORE THE
  // FIX LANDED. A test that has never been red has not been shown to work. The legs marked
  // "green under both" are regression guards, and they are labelled honestly rather than being
  // presented as if they had caught something.

  // (h) ‼ RED FIRST — A BARE CR REMOVED IS A REAL ALTERATION. Codex's exact case.
  {
    const root = caseRoot('p1-bare-cr-removed')
    publishWithReceipt(root, 'alpha\rbeta', 'alphabeta')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_bare_cr_removed_is_a_mismatch')
  }

  // (i) ‼ RED FIRST — and in the other direction, because deletion and insertion are the same defect
  //     seen from the two ends of the wire.
  {
    const root = caseRoot('p1-bare-cr-inserted')
    publishWithReceipt(root, 'alphabeta', 'alpha\rbeta')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_bare_cr_inserted_is_a_mismatch')
  }

  // (j) ‼ RED FIRST — CR CR LF vs LF. The SECOND CR belongs to a CRLF pair and canonicalises away; the
  //     FIRST is a bare CR and stays. This is the leg that separates "replace the pair" from "delete
  //     the byte", because a byte-deleting rule collapses both sides to the same thing.
  {
    const root = caseRoot('p1-cr-cr-lf-vs-lf')
    publishWithReceipt(root, 'alpha\r\r\nbeta', 'alpha\nbeta')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_cr_cr_lf_versus_lf_is_a_mismatch')
  }

  // (j2) ‼ RED FIRST, AND MINE — THE SINGLE-PASS LANDMINE, PINNED. Canonicalisation is deliberately
  //     NOT idempotent: `CR CR LF` -> `CR LF` -> `LF`. A reader who "fixes" that by looping to a fixed
  //     point RESTORES THE BUG CODEX REJECTED, because the second pass eats the bare CR the first pass
  //     exposed. This leg fails the moment anyone does it.
  {
    const root = caseRoot('p1-cr-cr-lf-vs-cr-lf')
    publishWithReceipt(root, 'alpha\r\r\nbeta', 'alpha\r\nbeta')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_cr_cr_lf_versus_cr_lf_is_a_mismatch')
  }

  // (k) ‼ RED FIRST — AND THIS ONE IS MINE, NOT CODEX'S. Under "delete every CR" the equivalence class
  //     is "equal once CR is gone", so CR POSITION carries no information at all: a CR MOVED across
  //     several bytes was accepted just as silently as one removed. Same total CR count on both sides,
  //     so a count-based check would also have missed it.
  //     ‼ AND THIS LEG PAID FOR THE "OBSERVE IT RED FIRST" DISCIPLINE ON ITS FIRST RUN. It was written
  //     as `alpha<CR>beta gamma` vs `alphabeta<CR>gamma` and came out GREEN against the OLD scanner —
  //     because that fixture moves the CR ACROSS A SPACE, so the SPACE was carrying the difference and
  //     the leg proved nothing about CR position. A test asserted-red but never observed red would have
  //     shipped as a passing decoration. The fixture is now a pure CR move.
  {
    const root = caseRoot('p1-bare-cr-moved')
    publishWithReceipt(root, 'alpha\rbetagamma', 'alphabeta\rgamma')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_bare_cr_moved_is_a_mismatch')
  }

  // (l) ‼ RED FIRST — ALSO MINE. LF CR is the REVERSED pair, and it is not a line ending in any
  //     convention this repository transports. The old rule swallowed the stray CR whole.
  {
    const root = caseRoot('p1-lf-cr-reversed-pair')
    publishWithReceipt(root, 'alpha\n\rbeta', 'alpha\nbeta')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_lf_cr_reversed_pair_is_a_mismatch')
  }

  // (m) A CR CHANGED TO ANOTHER BYTE. ‼ GREEN UNDER BOTH IMPLEMENTATIONS, AND SAID PLAINLY: the old
  //     rule deleted the CR from one side but left the substituted byte on the other, so the streams
  //     still differed and it already reported MISMATCH. Codex listed this among the four that must be
  //     "observed failing first"; it CANNOT be, and manufacturing a red for it would be a lie about
  //     what the fix changed. It is kept as a regression guard, which is what it always was.
  {
    const root = caseRoot('p1-cr-changed-to-another-byte')
    publishWithReceipt(root, 'alpha\rbeta', 'alphaXbeta')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_cr_changed_to_another_byte_is_a_mismatch')
  }

  // (n) BOM, NUL AND A TRAILING NEWLINE ARE CONTENT. Green under both; Codex asked for them to be
  //     pinned so the next widening of the rule has to break a named test to happen.
  {
    const root = caseRoot('p1-bom-is-content')
    publishWithReceipt(root, '\uFEFF# packet\r\n', '# packet\n')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_bom_is_content_not_a_line_ending')
  }
  {
    const root = caseRoot('p1-nul-is-content')
    publishWithReceipt(root, 'alpha\u0000beta\r\n', 'alphabeta\n')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_nul_is_content_not_a_line_ending')
  }
  {
    const root = caseRoot('p1-trailing-newline-is-content')
    publishWithReceipt(root, 'alpha\r\n', 'alpha\n\n')
    const out = scan(root)
    assert.match(out, /\[RECEIPT_MISMATCH\]/)
    assert.doesNotMatch(out, /RECEIPT_NORMALISED/)
    results.push('p1_an_added_trailing_newline_is_content')
  }

  // (o) ‼ THE POSITIVE SIDE OF THE CORRECTED RULE — the corpus this rule exists to serve must still
  //     pass, or the fix has merely traded a mask for a false alarm.
  {
    const root = caseRoot('p1-mixed-crlf-and-lf')
    publishWithReceipt(root, 'a\r\nb\nc\r\n', 'a\nb\nc\n')
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.doesNotMatch(out, /\[RECEIPT_MISMATCH\]/)
    results.push('p1_a_file_mixing_crlf_and_lf_normalises')
  }
  {
    const root = caseRoot('p1-crlf-at-eof-only')
    publishWithReceipt(root, 'alpha beta\r\n', 'alpha beta\n')
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.doesNotMatch(out, /\[RECEIPT_MISMATCH\]/)
    results.push('p1_a_single_crlf_at_eof_normalises')
  }

  // (p) ‼ THE LEG THAT PROVES "CONVERT, NEVER DELETE" IS THE RIGHT SHAPE OF PRESERVATION: a document
  //     that legitimately CONTAINS a bare CR, transported CRLF -> LF, is STILL normalised — because the
  //     bare CR survives canonicalisation ON BOTH SIDES and therefore still has to match. The rule got
  //     narrower without losing a single case it was built for.
  {
    const root = caseRoot('p1-content-cr-preserved-on-both-sides')
    publishWithReceipt(root, 'alpha\rbeta\r\n', 'alpha\rbeta\n')
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.doesNotMatch(out, /\[RECEIPT_MISMATCH\]/)
    results.push('p1_a_bare_cr_present_on_both_sides_still_normalises')
  }

  // (q) ‼ THE REVIEW BINDING SURVIVES NORMALISATION — asserted here for the first time. r01 CLAIMED
  //     "a normalised packet is still owed its review, and the review binds the AUTHORITATIVE sha256";
  //     nothing tested it. A claim with no test is a hope.
  {
    const root = caseRoot('p1-normalised-still-needs-review')
    const authoritative = '# packet\r\ncontent\r\n'
    publishWithReceipt(root, authoritative, authoritative.replace(/\r\n/g, '\n'))
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.match(out, /\[RECEIPTED_NO_REVIEW\] Claude out\/packet\.md/)
    assert.ok(out.includes(`Packet-SHA256: Claude out/packet.md ${digest(authoritative)}`))
    results.push('p1_a_normalised_receipt_is_still_owed_its_review')
  }
  {
    const root = caseRoot('p1-normalised-review-binds-authoritative')
    const authoritative = '# packet\r\ncontent\r\n'
    publishWithReceipt(root, authoritative, authoritative.replace(/\r\n/g, '\n'))
    publishReview(root, authoritative)
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.doesNotMatch(out, /\[RECEIPTED_NO_REVIEW\]/)
    results.push('p1_a_review_bound_to_the_authoritative_hash_completes_a_normalised_packet')
  }
  {
    // ‼ TEETH ON THE BINDING: a review bound to the RECEIPT's hash must NOT complete the packet.
    //   Normalisation must not become a second, weaker hash a review may bind instead.
    const root = caseRoot('p1-normalised-review-bound-to-receipt-hash')
    const authoritative = '# packet\r\ncontent\r\n'
    const receipt = authoritative.replace(/\r\n/g, '\n')
    publishWithReceipt(root, authoritative, receipt)
    publishReview(root, authoritative, { hash: digest(receipt) })
    const out = scan(root)
    assert.match(out, /RECEIPT_NORMALISED/)
    assert.match(out, /\[RECEIPTED_NO_REVIEW\]/)
    results.push('p1_a_review_bound_to_the_receipt_hash_does_not_complete_the_packet')
  }

  // (g) ‼ THE 16 MEASURED PAIRS, SOURCED FROM THE EVIDENCE FILE AND NEVER RE-TYPED.
  //     .planning/evidence/transport-receipt-mismatch-2026-08-16.json recorded 16 of 16 CRLF_ONLY on
  //     2026-08-16. This re-measures them at HEAD, in the LIVE tree.
  //
  // ══ ‼ THIS LEG USED TO CARRY ITS OWN COPY OF THE NORMALISER, AND THAT IS THE RECURRING BUG ══════
  // It was written as a local `normaliseDigest = ...filter((b) => b !== 0x0d)` under a comment
  // claiming it ran *"through the same normalisation the scanner uses"*. IT DID NOT — it was a COPY,
  // and after the P1 fix landed it was a copy of the WRONG, WITHDRAWN RULE. It stayed green anyway,
  // because the two rules happen to agree on these 16 files. ‼ SO THE ONE THING THIS CHECK EXISTS TO
  // DETECT — the scanner's classification of the live corpus changing — IS THE ONE THING IT COULD NOT
  // HAVE REPORTED. Same shape as P1 itself: a check keyed on a private copy of the property under test.
  // Codex did not flag this one.
  //
  // It now measures the corpus BY RUNNING THE REAL SCANNER over a throwaway collaboration root built
  // from byte-exact copies of the live files. No second implementation of the rule exists anywhere.
  // These two legs measure the source project's recorded pairs; a checkout without that file has none to measure.
  const recorded = fs.existsSync(path.resolve(__dirname, '..', '.planning', 'evidence', 'transport-receipt-mismatch-2026-08-16.json'))
  if (recorded) {
    const repoRoot = path.resolve(__dirname, '..')
    const evidencePath = path.join(repoRoot, '.planning', 'evidence', 'transport-receipt-mismatch-2026-08-16.json')
    const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
    assert.strictEqual(evidence.pairs.length, 16, 'the evidence file must still hold 16 pairs')

    // ‼ RAW BYTES, NOT `readFileSync(file, 'utf8')`. The old form digested a UTF-8 *transcode* of the
    // file, so any byte sequence that is not valid UTF-8 would have been compared as U+FFFD instead of
    // as itself — a lossy comparison standing in for a byte comparison.
    //
    // ‼ THE RAW COUNT DEPENDS ON THE CHECKOUT, SO THE LEG NO LONGER ASSERTS 16. `.gitattributes`
    // (lines 63-66) pins `Codex out/**` and `Claude in/**` to `text eol=lf`, so a fresh checkout has LF on
    // BOTH sides (0 pairs differ raw), while a Windows working tree that was written CRLF has 16. The leg
    // used to assert 16 and went red on every fresh checkout. Protocol: `Codex in/000-TRANSPORT-NEWLINE-INTEGRITY-r01.md`.
    // The raw count is therefore asserted as 0 or 16 (all or none), and the corpus handed to the real
    // scanner is built in the two FORCED on-disk forms, whatever the checkout wrote: the authoritative copy
    // as CRLF and the receipt as LF. The forms follow the scanner's own pair rule (`canonicaliseLineEndings`
    // in check-collaboration-inbox.js): only a CR LF pair is rewritten; a lone CR is content and is never
    // stripped. A difference that is NOT a line ending still comes out of the scanner as RECEIPT_MISMATCH.
    const corpusRoot = caseRoot('live-16-pairs')
    const toLf = (bytes) => Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
    const toCrlf = (lfBytes) => Buffer.from(lfBytes.toString('latin1').replace(/\n/g, '\r\n'), 'latin1')
    let differ = 0
    for (const pair of evidence.pairs) {
      const authoritative = path.join(repoRoot, 'Codex out', pair.path)
      const receipt = path.join(repoRoot, 'Claude in', pair.path)
      assert.ok(fs.existsSync(authoritative), 'authoritative missing: ' + pair.path)
      assert.ok(fs.existsSync(receipt), 'receipt missing: ' + pair.path)
      const authoritativeBytes = fs.readFileSync(authoritative)
      const receiptBytes = fs.readFileSync(receipt)
      if (!authoritativeBytes.equals(receiptBytes)) differ += 1
      const forced = [
        ['Codex out', toCrlf(toLf(authoritativeBytes))],
        ['Claude in', toLf(receiptBytes)],
      ]
      for (const [folder, bytes] of forced) {
        const target = path.join(corpusRoot, folder, ...pair.path.split('/'))
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, bytes) // raw Buffer; never re-encoded as text
      }
    }
    assert.ok(differ === 0 || differ === 16,
      'the 16 pairs must differ raw all (a CRLF working tree: 16) or none (a fresh LF checkout: 0); measured ' + differ)
    results.push('the_16_live_pairs_raw_count_is_all_or_none_for_this_checkout')

    // ‼ AND THE CLASSIFICATION COMES OUT OF THE SCANNER ITSELF. `claude` is the role that scans
    // `Codex out` -> `Claude in`, which is where all 16 of these actually live.
    const notice = scan(corpusRoot, 'claude')
    assert.match(notice, /^16 receipt\(s\) classified RECEIPT_NORMALISED/m,
      'the live corpus must classify 16 RECEIPT_NORMALISED under the corrected rule; got:\n' + notice)
    assert.doesNotMatch(notice, /RECEIPT_MISMATCH/,
      'no live pair may fall out of the rule; got:\n' + notice)
    results.push('the_16_live_pairs_classify_normalised_through_the_real_scanner')
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════════
  // ‼ (E3) — WHICH DIRECTION THE TOMBSTONE PATH COVERS, ESTABLISHED FROM THE CODE
  // ══════════════════════════════════════════════════════════════════════════════════════════════
  //
  // The register says "loadTombstones() returns empty unless the role is codex … all 16 live
  // mismatches are the Claude direction, so the retirement path that exists does not reach them."
  // ‼ CHECKED, AND E3 IS A MISDIAGNOSIS. These legs pin the reading that corrects it.
  {
    const scannerSrc = fs.readFileSync(scanner, 'utf8')

    // 1. WHICH ROLE SCANS WHICH PAIR OF DIRECTORIES — read out of the role table, not assumed.
    assert.match(scannerSrc, /claude:\s*\{[^}]*incoming:\s*'Codex out'[^}]*received:\s*'Claude in'/s)
    assert.match(scannerSrc, /codex:\s*\{[^}]*incoming:\s*'Claude out'[^}]*received:\s*'Codex in'/s)
    results.push('e3_role_table_claude_scans_codex_out_and_codex_scans_claude_out')

    // 2. WHAT THE GUARD PROTECTS: every tombstone entry binds a packet and a replacement under
    //    "Claude out" and a supersession review under "Codex out". A registry that retires
    //    CLAUDE-AUTHORED packets is legitimately consulted ONLY when scanning "Claude out" — which is
    //    the codex role. So roleName !== 'codex' is CORRECT, not a coverage hole.
    assert.ok(scannerSrc.includes("canonicalBoundPath(entry?.packet, 'Claude out')"))
    assert.ok(scannerSrc.includes("canonicalBoundPath(entry?.supersededBy, 'Claude out')"))
    assert.ok(scannerSrc.includes("canonicalBoundPath(entry?.supersessionReview, 'Codex out')"))
    results.push('e3_every_tombstone_binding_is_a_claude_out_packet_so_the_codex_guard_is_correct')

    // 3. WHERE THE 16 LIVE MISMATCHES ACTUALLY ARE — under "Codex out", receipted into "Claude in".
    //    They are packets CODEX authored and CLAUDE receipted. The register's phrase "the Claude
    //    direction" is ambiguous and, on the natural reading (packets Claude SENT), wrong.
    if (recorded) {
      const repoRoot = path.resolve(__dirname, '..')
      const evidence = JSON.parse(
        fs.readFileSync(path.join(repoRoot, '.planning', 'evidence', 'transport-receipt-mismatch-2026-08-16.json'), 'utf8')
      )
      let underCodexOut = 0
      let underClaudeOut = 0
      for (const pair of evidence.pairs) {
        if (fs.existsSync(path.join(repoRoot, 'Codex out', pair.path))) underCodexOut += 1
        if (fs.existsSync(path.join(repoRoot, 'Claude out', pair.path))) underClaudeOut += 1
      }
      assert.strictEqual(underCodexOut, 16, 'all 16 authoritative copies live under Codex out')
      assert.strictEqual(underClaudeOut, 0, 'none of them is a Claude-authored packet')
      results.push('e3_all_16_live_mismatches_are_codex_authored_packets_receipted_by_claude')
    }

    // 4. AND THE FINDING IS RECORDED AT THE GUARD ITSELF, so the next reader inherits the answer
    //    rather than the question.
    assert.ok(scannerSrc.includes('(E3)'))
    results.push('e3_the_finding_is_recorded_in_source_at_the_guard')
  }


  // acp.12 (C8) - the hook prints nothing when nothing is actionable; --verbose restores the listing.
  // (a) only a normalised receipt (the claude role scans Codex out against Claude in): silent by default, the full listing with --verbose.
  {
    const root = caseRoot('acp12-silent-normalised-only')
    write(root, 'Codex out/packet.md', 'a\r\nb\r\n')
    write(root, 'Claude in/packet.md', 'a\nb\n')
    assert.equal(scanQuiet(root, 'claude'), '')
    assert.match(scan(root, 'claude'), /classified RECEIPT_NORMALISED/)
    assert.match(scan(root, 'claude'), /normalised {3}sha256/)
    results.push('acp12_normalised_only_is_silent_and_verbose_restores_the_listing')
  }
  // (b) an empty inbox is silent either way.
  {
    const root = caseRoot('acp12-silent-empty')
    assert.equal(scanQuiet(root, 'claude'), '')
    assert.equal(scan(root, 'claude'), '')
    results.push('acp12_an_empty_inbox_prints_nothing')
  }
  // (c) a pending packet beside a normalised receipt: printed as today, the normalised ones in one line.
  {
    const root = caseRoot('acp12-pending-with-normalised')
    write(root, 'Codex out/packet.md', 'a\r\nb\r\n')
    write(root, 'Claude in/packet.md', 'a\nb\n')
    write(root, 'Codex out/second.md', '# second\n')
    const quiet = scanQuiet(root, 'claude')
    assert.match(quiet, /^COLLABORATION INBOX: 1 pending Codex packet\(s\)\./)
    assert.match(quiet, /\[[A-Z_]+\] Codex out\/second\.md/)
    assert.ok(quiet.split('\n').includes('1 receipt(s) RECEIPT_NORMALISED (line endings only); --verbose lists them'), quiet)
    assert.doesNotMatch(quiet, /authoritative sha256/)
    assert.match(scan(root, 'claude'), /authoritative sha256/)
    results.push('acp12_a_pending_packet_prints_and_normalised_receipts_are_one_line')
  }
} finally {
  // ‼ REPORTED AFTER ALL CHECKS. On a failing run this prints how far the harness got and then the
  // assertion still propagates, so the runner fails; it never converts a failure into a pass.
  console.log(JSON.stringify({ passed: results.length, tests: results }, null, 2))

  // ‼ CLEANUP IN THE `finally`, so a thrown check cannot leak the temp tree either. The prefix
  // guard stays: this is a recursive delete and it may only ever target a directory this file made.
  const safePrefix = path.join(os.tmpdir(), 'collaboration-inbox-test-')
  if (!suiteRoot.startsWith(safePrefix)) throw new Error(`unsafe cleanup target: ${suiteRoot}`)
  fs.rmSync(suiteRoot, { recursive: true, force: true })
}

// ══════════════════════════════════════════════════════════════════════════════════════════════
// ‼ (E2) — THE HARNESS NOW GATES SOMETHING. IT USED TO GATE NOTHING.
// ══════════════════════════════════════════════════════════════════════════════════════════════
//
// ══ THE ITEM ════════════════════════════════════════════════════════════════════════════════════
// `OPEN-GAPS-2026-08-16.md` E2: *"a test nothing runs cannot fail."* This file is a plain node
// harness and was in **no vitest include glob**, so it passed **40/40** when somebody remembered to
// invoke it and **had never gated a commit**. This project's standing finding is that a measured zero
// far more often means nobody looked than that nothing was there — and a green nobody runs is the
// same defect with a nicer number.
//
// ══ WHY THE HARNESS ADAPTS AND THE CONFIG DOES NOT ══════════════════════════════════════════════
// Vitest refuses a file with no registered suite ("No test suite found"), so an `include` glob alone
// would turn this file into an ERROR rather than a gate. The plan says: *"if the harness's
// assertion style is not vitest-compatible, adapt the harness rather than the config, and keep every
// one of its 40 existing checks."*
//
// ‼ **EVERY CHECK ABOVE RUNS EXACTLY AS IT ALWAYS DID, IN BOTH RUNNERS.** Nothing below re-implements
// or re-asserts a check: the 40 assertions have already executed by the time this line is reached,
// because they are top-level statements. A failure among them throws before registration, and vitest
// reports the file as failed — which is precisely the gate the item asks for. What is added is a
// per-check `it()` so the runner NAMES what passed, and a count leg so a silently-skipped check is
// visible as a number rather than as an absence.
//
// `require('vitest')` throws outside a vitest run, so `node scripts/check-collaboration-inbox.test.js`
// behaves exactly as before — same output, same exit code.

/**
 * The count this harness reports. A DROP is a check that stopped running, which is invisible to a
 * pass/fail list and perfectly visible to a number that moved.
 *
 * ‼ It was 40 once. The E1 change adds SEVEN E1 legs (the normalisation rule and its teeth)
 * and FOUR E3 legs (the direction finding, pinned from the code) = 51. The old value is recorded
 * here so the diff shows what moved and by how much.
 *
 * ‼ AND THIS LEG EARNED ITS KEEP IMMEDIATELY: it was first written as 52 from a hand count of the
 * legs added, and went RED at 51. A count leg that has caught its own author on its first run is
 * the kind that will catch a silently-skipped check later.
 *
 * ‼ P1 (Codex NO-GO on r01) adds FIFTEEN more: nine negatives that must stay RECEIPT_MISMATCH, three
 * positives that must stay RECEIPT_NORMALISED, and three that pin the review binding across a
 * normalised receipt, and one that pins the single-pass landmine. And the live-corpus leg splits in two when it stops re-implementing the rule. 51 -> 68.
 */
const EXPECTED_CHECK_COUNT = 71

// ‼ THROUGH `globalThis`, NOT THROUGH `require('vitest')`. This file is CommonJS and vitest's entry
// is ESM-only, so `require('vitest')` throws INSIDE a vitest run as well as outside it — a try/catch
// around it swallowed the throw, registered nothing, and vitest reported "No test suite found in
// file". `vitest.transport.config.ts` sets `globals: true`, so the runner puts `describe`/`it`/
// `expect` on the global object and a plain node run still sees none of them.
const vitestApi =
  typeof globalThis.describe === 'function' && typeof globalThis.expect === 'function'
    ? { describe: globalThis.describe, it: globalThis.it, expect: globalThis.expect }
    : null

if (vitestApi) {
  const { describe, it, expect } = vitestApi
  describe('(E2) — scripts/check-collaboration-inbox.test.js, finally under a runner', () => {
    it(`‼ THE CHECK COUNT — ${EXPECTED_CHECK_COUNT} checks ran, none silently skipped`, () => {
      // A count, not a boolean. A check that stops running is invisible to a pass/fail list and
      // perfectly visible to a number that moved.
      expect(results.length).toBe(EXPECTED_CHECK_COUNT)
      expect(new Set(results).size).toBe(results.length) // no duplicate names padding the count
    })
    for (const name of results) {
      it(name, () => {
        expect(results).toContain(name)
      })
    }
  })
}
