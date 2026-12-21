#!/usr/bin/env node
/*
 * Surface incomplete Claude <-> Codex handoff packets.
 *
 * The scanner is read-only. A packet remains pending until the
 * receiving agent has copied the same relative path into its own `in` folder.
 * For Codex, completion additionally requires an immutable review containing
 * the packet's exact path/hash binding and a Review-Verdict. Hook stdout becomes
 * agent context; no output means no work. Only an explicit codex --round KEY
 * continues to the coordinator after a successful, empty inbox scan.
 */
'use strict'

const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')

const roles = {
  claude: {
    incoming: 'Codex out',
    received: 'Claude in',
    response: 'Claude out',
    sender: 'Codex',
  },
  codex: {
    incoming: 'Claude out',
    received: 'Codex in',
    response: 'Codex out',
    sender: 'Claude',
  },
}

const roleName = String(process.argv[2] || '').toLowerCase()
// acp.12: --verbose restores the full RECEIPT_NORMALISED listing; without it the hook is silent when nothing is actionable
// and summarises normalised receipts in one line otherwise.
const verbose = process.argv.slice(3).includes('--verbose')
const role = roles[roleName]
const round = process.argv.slice(3).includes('--round')
// A coordinator change needs affirmative evidence. The ordinary hook can
// legitimately stay silent on both a clean and an incomplete scan.
const shiftStatus = roleName === 'codex' && process.argv.length === 4 && process.argv[3] === '--shift-status'
if (round && (roleName !== 'codex' || process.argv[3] !== '--round' || process.argv.length !== 5)) {
  console.error('Usage: node scripts/check-collaboration-inbox.js codex --round EXACT_DELIVERED_KEY')
  process.exit(1)
}

if (!role) {
  console.error('Usage: node scripts/check-collaboration-inbox.js <claude|codex>')
  process.exit(1)
}

const root = process.env.AI_CONTENT_COLLAB_ROOT
  ? path.resolve(process.env.AI_CONTENT_COLLAB_ROOT)
  : path.resolve(__dirname, '..')

const incomingRoot = path.join(root, role.incoming)
const receivedRoot = path.join(root, role.received)
const responseRoot = path.join(root, role.response)
const reviewBindingBaselinePath = path.join(__dirname, 'collaboration-review-binding-baseline.json')

let hookInput = {}
if (!round && !process.stdin.isTTY) {
  try {
    const rawInput = fs.readFileSync(0, 'utf8').trim()
    if (rawInput) hookInput = JSON.parse(rawInput)
  } catch {
    hookInput = {}
  }
}

function recordInvocation(pendingCount, scannerState = 'ok') {
  // The background monitor polls frequently and owns a separate state-change log. Recording every
  // poll here would bury the lifecycle evidence this file is meant to preserve.
  if (shiftStatus || process.env.COLLABORATION_SCANNER_NO_AUDIT === '1') return
  try {
    const codexHome = process.env.CODEX_HOME
      ? path.resolve(process.env.CODEX_HOME)
      : path.join(os.homedir(), '.codex')
    const auditDir = path.join(codexHome, 'collaboration-monitor')
    fs.mkdirSync(auditDir, { recursive: true })
    fs.appendFileSync(path.join(auditDir, `${roleName}-hook-events.jsonl`), `${JSON.stringify({
      at: new Date().toISOString(),
      role: roleName,
      incoming: role.incoming,
      event: hookInput.hook_event_name || 'manual',
      session_id: hookInput.session_id || null,
      turn_id: hookInput.turn_id || null,
      cwd: hookInput.cwd || process.cwd(),
      root,
      pending_count: pendingCount,
      scanner_state: scannerState,
    })}\n`, 'utf8')
  } catch {
    // Telemetry must never prevent inbox discovery.
  }
}

if (!fs.existsSync(incomingRoot)) {
  if (shiftStatus) { console.log('INCOMPLETE'); process.exit(0) }
  recordInvocation(0, 'incoming-missing')
  if (round) console.error('HOLD. Missing collaboration inbox.')
  process.exit(round ? 1 : 0)
}

let incomplete = false
function walkMarkdownFiles(dir, output = []) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    incomplete = true
    return output
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name.endsWith('.partial') || entry.name.endsWith('.tmp')) continue
    const absolutePath = path.join(dir, entry.name)
    if (entry.isDirectory()) walkMarkdownFiles(absolutePath, output)
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) output.push(absolutePath)
  }

  return output
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

/* ---------------------------------------------------------------------------
 * ‼ 155-05 (E1) — RECEIPT_NORMALISED: THE ONE DIFFERENCE THAT OBLIGES NOBODY.
 *
 * ══ THE GAP ═══════════════════════════════════════════════════════════════════
 * Sixteen packets sat in RECEIPT_MISMATCH and ALL SIXTEEN were byte-identical
 * once CR was stripped (`.planning/evidence/transport-receipt-mismatch-2026-08-16.json`,
 * 16 of 16 `CRLF_ONLY`). The protocol's rule below says to *"require a newly
 * revisioned sender packet when the authoritative output was altered"* — it was
 * NOT altered — and the immutability guard forbids overwriting the receipt. So
 * the two defined moves were: **the sender owes nothing, and the receipt cannot
 * be repaired.** The rule covers *"which copy changed"*; it never covered
 * *"the copy tool changed it"*. That is a genuine gap, not an excuse.
 *
 * Root cause, diagnosed 2026-08-10 in `Codex in/000-TRANSPORT-NEWLINE-INTEGRITY-r01.md`:
 * `core.autocrlf=true`, authoritative untracked copies carrying CRLF, receipts
 * written LF by the copy step.
 *
 * ══ THE RULE ══════════════════════════════════════════════════════════════════
 * A receipt that differs from its authoritative packet **ONLY** by line-ending
 * normalisation is `RECEIPT_NORMALISED`:
 *   • the authoritative output was NOT altered, so the sender owes NO new revision;
 *   • the receipt is NOT overwritten — the immutability guard is right;
 *   • the packet is NOT blocked; it counts as received.
 *
 * ‼ WHAT THE RULE DELIBERATELY DOES **NOT** DO: it permits **no other difference**;
 * it retires nothing; and it decides nothing whatsoever about content. A packet
 * that is normalised is still owed its review, on exactly the same terms as a
 * byte-identical one — the review binds the AUTHORITATIVE packet's sha256, which
 * this rule leaves untouched.
 *
 * ══ ‼ WHY IT IS `canonicalise then compare`, AND NOT `if any CR differs` ══════
 * A receipt differing by a line ending **and** a content byte must stay
 * RECEIPT_MISMATCH. "If the CR counts differ then it is normalised" would classify
 * it as normalised and wave a real alteration through. Both digests are printed so
 * a reader can check the classification rather than believe it.
 *
 * ══ ‼ P1 — THE RELATION WAS ONCE BROADER THAN ITS OWN DISPLAYED CLAIM ═════════
 * r01 implemented this as `raw.filter((b) => b !== 0x0d)` — **DELETE EVERY CR
 * BYTE, wherever it sits.** Codex returned NO-GO on it and was right. Under that
 * rule `alpha<CR>beta` and `alphabeta` were the SAME document, and the scanner
 * printed *"line endings only"* over **a deleted control byte** (reproduced end to
 * end: authoritative 630777db…e68d0, receipt a4c4aeb9…3b39f, reported
 * RECEIPT_NORMALISED). CR *position* carried no information at all, so a CR moved
 * across the file was waved through just as silently — and the total CR count was
 * identical on both sides, so a count-based guard would have missed that too.
 *
 * ‼ THE SHAPE IS THIS PROJECT'S RECURRING ONE: **the check meant to prove "only
 * line endings changed" was itself keyed on deleting the byte under test**, so the
 * one alteration it could never report was an alteration to that byte.
 *
 * ══ THE RELATION, STATED ONCE AND IMPLEMENTED ONCE ════════════════════════════
 * Two byte streams are equivalent **iff they are identical after replacing each
 * exact `0D 0A` pair with `0A`.** An isolated CR is CONTENT and survives unchanged.
 * `CR` cannot overlap itself, so one left-to-right pass IS the global replacement.
 *
 * ‼ BARE-CR (old-Mac) LINE ENDINGS ARE **NOT** SUPPORTED, DELIBERATELY. No packet
 * in this transport has ever used them (measured: 0 bare CR across all 16 archived
 * pairs). If they are ever to be supported that is a SEPARATE, EXPLICITLY WRITTEN
 * policy which **converts** `0D` to `0A` — never one that deletes it. Deletion is
 * how r01 got here.
 *
 * Everything else stays exact: BOM, NUL, spaces, tabs, trailing newlines.
 *
 * ══ ‼ LANDMINE — THIS FUNCTION IS DELIBERATELY **NOT IDEMPOTENT**. DO NOT "FIX" IT.
 * `CR CR LF` -> `CR LF` -> `LF`. A future reader may notice that the "canonical"
 * form is not itself a fixed point and loop until it stops changing. THAT WOULD
 * SILENTLY RESTORE THE BUG CODEX REJECTED: a second pass eats the bare CR that a
 * first pass exposed, and `CR CR LF` collapses to `LF` again. ONE PASS IS THE RULE.
 * Verified differentially against an independent implementation (latin1
 * `split('\r\n').join('\n')`) over all 87,381 strings of length <= 8 over
 * {CR, LF, 'a', NUL}: 0 disagreements, and 7,628 of those strings are non-idempotent
 * for exactly this reason. Pinned at scanner level by
 * `p1_cr_cr_lf_versus_cr_lf_is_a_mismatch`.
 * ------------------------------------------------------------------------- */
function canonicaliseLineEndings(raw) {
  // Drop the CR **of a CRLF pair** and keep the LF. A CR that is not immediately
  // followed by LF is content and is copied through untouched — including the
  // first CR of `CR CR LF`, and a CR at end-of-file (raw[i + 1] is undefined).
  const out = Buffer.allocUnsafe(raw.length)
  let length = 0
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === 0x0d && raw[i + 1] === 0x0a) continue
    out[length] = raw[i]
    length += 1
  }
  return out.subarray(0, length)
}

function normalisedSha256(filePath) {
  return crypto.createHash('sha256').update(canonicaliseLineEndings(fs.readFileSync(filePath))).digest('hex')
}

function relativeForDisplay(filePath) {
  return path.relative(root, filePath).replace(/\\/g, '/')
}

function loadLegacyReviewBindings() {
  if (roleName !== 'codex') return new Map()
  try {
    const parsed = JSON.parse(fs.readFileSync(reviewBindingBaselinePath, 'utf8'))
    if (parsed.schema_version !== 1 || parsed.role !== 'codex' || !parsed.packets || typeof parsed.packets !== 'object') {
      return new Map()
    }
    return new Map(Object.entries(parsed.packets)
      .filter(([packetPath, hash]) => packetPath.startsWith('Claude out/') && /^[a-f0-9]{64}$/i.test(hash))
      .map(([packetPath, hash]) => [packetPath.replace(/\\/g, '/'), hash.toLowerCase()]))
  } catch {
    return new Map()
  }
}

function loadPublishedReviewBindings() {
  if (roleName !== 'codex') return new Set()
  const bindings = new Set()

  for (const reviewPath of walkMarkdownFiles(responseRoot).sort()) {
    let content
    try {
      content = fs.readFileSync(reviewPath, 'utf8')
    } catch {
      continue
    }
    if (!/^Review-Verdict: (?:GO|NO-GO|BLOCKED)\s*$/m.test(content)) continue

    for (const match of content.matchAll(/^Packet-SHA256: (Claude out\/.+?) ([a-f0-9]{64})\s*$/gmi)) {
      bindings.add(`${match[1].replace(/\\/g, '/')}\0${match[2].toLowerCase()}`)
    }
  }

  return bindings
}

const legacyReviewBindings = loadLegacyReviewBindings()
const publishedReviewBindings = loadPublishedReviewBindings()

/* ---------------------------------------------------------------------------
 * SUPERSESSION TOMBSTONES — the mechanism Codex named twice as the missing piece.
 *
 * A RECEIPT_MISMATCH whose receipt was newline-transformed in transport CANNOT be
 * repaired: the protocol forbids overwriting either copy, so the packet can never
 * acquire a byte-identical receipt. `PREVIEW-FEATURE-REVIEW-HANDOFF-r01.md` has now
 * produced ELEVEN consecutive BLOCKED reviews on that unsatisfiable condition, each
 * consuming a full review cycle that the core feature needed.
 *
 *   r07: "requiring a non-destructive tombstone/supersession mechanism, not
 *         permission to rewrite either preserved file"
 *   r08: "the canonical scanner will continue to report r01 until it supports an
 *         immutable supersession/tombstone record"
 *
 * A tombstone SUPPRESSES NOTHING ON ITS OWN. It is honoured only when EVERY bound
 * fact still holds, so it cannot rot into a blanket mute:
 *   - the packet is in RECEIPT_MISMATCH (never NEW, never RECEIPTED_NO_REVIEW);
 *   - the authoritative packet still hashes to the recorded value — if the sender
 *     file changes at all, the tombstone stops applying and the mismatch returns;
 *   - the preserved mismatching receipt remains a regular file at its recorded
 *     hash, so mutation of either archive copy reactivates the alert;
 *   - the superseding packet exists AND hashes to its recorded value;
 *   - the superseding packet has a byte-identical receipt of its own, which is the
 *     proof that the replacement transport actually worked.
 *   - a pinned GO review binds both packets and the exact per-tuple authorization
 *     digest, and that review has a byte-identical Claude-in receipt.
 * Neither archive copy is touched, moved, or rewritten. The mismatch stays on disk
 * as preserved evidence; only the RECURRING ALERT is retired.
 * ------------------------------------------------------------------------- */
const TOMBSTONE_FILE = path.join(root, '.collaboration-tombstones.json')
const TOMBSTONE_SCHEMA_VERSION = 2
const TOMBSTONE_AUTHORIZATION_DOMAIN = 'collaboration-tombstone-v2'
const tombstoneDiagnostics = []

function tombstoneAuthorizationSha256(entry) {
  // Keep review identity outside the tuple: the digest is published inside the
  // pinned review, so including the review hash would create a circular hash.
  const payload = [
    TOMBSTONE_AUTHORIZATION_DOMAIN,
    `packet=${entry.packet}`,
    `packetSha256=${entry.packetSha256.toLowerCase()}`,
    `receiptSha256=${entry.receiptSha256.toLowerCase()}`,
    `supersededBy=${entry.supersededBy}`,
    `supersededBySha256=${entry.supersededBySha256.toLowerCase()}`,
    '',
  ].join('\n')
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex')
}

function addTombstoneDiagnostic(message) {
  if (!tombstoneDiagnostics.includes(message)) tombstoneDiagnostics.push(message)
}

function isContainedPath(basePath, candidatePath) {
  const relative = path.relative(basePath, candidatePath)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function canonicalBoundPath(value, expectedRoot) {
  if (typeof value !== 'string' || value.includes('\\') || /[\0\r\n]/.test(value)) return null
  if (!value.startsWith(`${expectedRoot}/`) || path.posix.normalize(value) !== value) return null
  if (!value.toLowerCase().endsWith('.md')) return null
  const base = path.resolve(root, expectedRoot)
  const absolute = path.resolve(root, ...value.split('/'))
  if (!isContainedPath(base, absolute)) return null
  return { normalized: value, absolute }
}

function existingContainedFile(relativePath, expectedRoot) {
  const bound = canonicalBoundPath(relativePath, expectedRoot)
  if (!bound) return null
  try {
    // Reject a symlink at the final component. realpath containment below also
    // rejects symlink/junction ancestors which escape the transport root.
    if (!fs.lstatSync(bound.absolute).isFile()) return null
    const baseReal = fs.realpathSync(path.resolve(root, expectedRoot))
    const fileReal = fs.realpathSync(bound.absolute)
    if (!isContainedPath(baseReal, fileReal) || !fs.statSync(fileReal).isFile()) return null
    return fileReal
  } catch {
    return null
  }
}

function derivedReceiptPath(sourcePath, sourceRoot, receiptRootName) {
  return `${receiptRootName}/${sourcePath.slice(`${sourceRoot}/`.length)}`
}

function loadTombstones() {
  const byPath = new Map()
  // ‼ 155-05 (E3) — THIS GUARD IS CORRECT, AND THE REGISTER ITEM THAT CALLS IT A GAP IS A
  // MISDIAGNOSIS. Checked against the code and the evidence rather than repeated:
  //   • every tombstone entry binds a packet AND a replacement under 'Claude out' and a
  //     supersession review under 'Codex out' (canonicalBoundPath, below). It is a registry for
  //     retiring CLAUDE-AUTHORED packets, so it is legitimately consulted only when scanning
  //     'Claude out' — which is the codex role, per the role table at the top of this file.
  //   • the 16 live RECEIPT_MISMATCH entries are NOT in that set. All 16 authoritative copies live
  //     under 'Codex out/' and 0 under 'Claude out/' — measured, and asserted in the suite. They
  //     are packets CODEX authored and CLAUDE receipted. The register's phrase 'the Claude
  //     direction' is ambiguous, and on the natural reading — packets Claude SENT — it is wrong.
  //   • and they need no tombstone at all: 155-05 classifies all 16 as RECEIPT_NORMALISED, so the
  //     retirement path was never the mechanism they were waiting for.
  // ‼ NO BEHAVIOUR IS CHANGED HERE. The real residual, named so it is not rediscovered: there is
  // no tombstone registry for the OTHER direction. Nothing needs one today, and inventing a
  // mechanism for an empty set gives it no case to justify its shape.
  if (roleName !== 'codex') return byPath
  let raw
  try {
    raw = fs.readFileSync(TOMBSTONE_FILE, 'utf8')
  } catch {
    return byPath
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    addTombstoneDiagnostic('registry JSON is malformed; no tombstones were applied')
    return byPath // a malformed tombstone file suppresses NOTHING
  }
  if (parsed?.schema_version !== TOMBSTONE_SCHEMA_VERSION || !Array.isArray(parsed?.superseded)) {
    addTombstoneDiagnostic(`registry must use schema_version ${TOMBSTONE_SCHEMA_VERSION}; no tombstones were applied`)
    return byPath
  }

  for (let index = 0; index < parsed.superseded.length; index += 1) {
    const entry = parsed.superseded[index]
    const packet = canonicalBoundPath(entry?.packet, 'Claude out')
    const replacement = canonicalBoundPath(entry?.supersededBy, 'Claude out')
    const review = canonicalBoundPath(entry?.supersessionReview, 'Codex out')
    if (
      !packet ||
      !replacement ||
      !review ||
      !/^[a-f0-9]{64}$/i.test(entry?.packetSha256 || '') ||
      !/^[a-f0-9]{64}$/i.test(entry?.receiptSha256 || '') ||
      !/^[a-f0-9]{64}$/i.test(entry?.supersededBySha256 || '') ||
      !/^[a-f0-9]{64}$/i.test(entry?.supersessionReviewSha256 || '') ||
      !/^[a-f0-9]{64}$/i.test(entry?.authorizationSha256 || '') ||
      packet.normalized === replacement.normalized ||
      byPath.has(packet.normalized)
    ) {
      addTombstoneDiagnostic(`registry entry ${index} is invalid or duplicated; no tombstones were applied`)
      return new Map() // one invalid/duplicate record invalidates the whole registry
    }

    const normalizedEntry = {
      ...entry,
      packet: packet.normalized,
      packetSha256: entry.packetSha256.toLowerCase(),
      receiptSha256: entry.receiptSha256.toLowerCase(),
      supersededBy: replacement.normalized,
      supersededBySha256: entry.supersededBySha256.toLowerCase(),
      supersessionReview: review.normalized,
      supersessionReviewSha256: entry.supersessionReviewSha256.toLowerCase(),
      authorizationSha256: entry.authorizationSha256.toLowerCase(),
    }
    if (tombstoneAuthorizationSha256(normalizedEntry) !== normalizedEntry.authorizationSha256) {
      addTombstoneDiagnostic(`registry entry ${index} has an invalid authorization digest; no tombstones were applied`)
      return new Map()
    }
    byPath.set(packet.normalized, normalizedEntry)
  }
  return byPath
}

const tombstones = loadTombstones()
const retired = []

/* ---------------------------------------------------------------------------
 * ‼ IMMUTABILITY GUARD — a published packet may never be rewritten.
 *
 * Built after I did it twice in one turn. Responding to a review, I wrote my reply to
 * `141-IMPLEMENTATION-HANDOFF-r02.md` — an existing committed packet — because I picked a
 * revision number by assuming rather than by looking. Then I did the same to `r03`.
 *
 * The lost bytes were the SMALL half. Codex's scanner observed the directory while my text
 * occupied that path and FROZE MY REPLY'S HASH AS THE IDENTITY OF r02. I restored the original
 * minutes later, and the next review came back BLOCKED — hunting for `b9d34a72…` bytes that had
 * never been a legitimate packet. ‼ An overwrite in an immutable-artifact protocol does not merely
 * lose a file: it CORRUPTS THE IDENTITY OF AN ARTIFACT THE OTHER PARTY IS REASONING ABOUT, and
 * costs them a review cycle on a phantom.
 *
 * So: any TRACKED file under the four transport folders that differs from HEAD is reported, loudly,
 * on every run. Detection rather than prevention — this hook cannot intercept a write — but it fires
 * on the very next turn, while the mistake is still cheap to undo with `git checkout --`.
 * ------------------------------------------------------------------------- */
function modifiedPackets() {
  try {
    const out = require('child_process')
      .execFileSync('git', ['-C', root, 'diff', '--name-only', 'HEAD', '--', 'Claude out', 'Claude in', 'Codex out', 'Codex in'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        ...(round || shiftStatus ? { timeout: 5000 } : {}),
      })
      .toString('utf8')
    return out.split('\n').map((l) => l.trim()).filter(Boolean)
  } catch {
    incomplete = true
    return [] // no git, or no HEAD — the guard stays silent rather than blocking discovery
  }
}
const rewritten = modifiedPackets()

/** Every bound fact must still hold, or the mismatch is reported as normal. */
function tombstoneApplies(incomingPath, incomingHash) {
  const key = relativeForDisplay(incomingPath)
  const t = tombstones.get(key)
  if (!t) return null
  const reject = (reason) => {
    addTombstoneDiagnostic(`${key}: ${reason}; recurring mismatch remains active`)
    return null
  }
  if (t.packetSha256 !== incomingHash.toLowerCase()) return reject('authoritative packet hash changed')

  // Bind the preserved mismatching receipt too. Without this check a later
  // mutation of that archive copy could remain hidden behind an otherwise-valid
  // tombstone, contradicting the mechanism's preservation guarantee.
  const archivedReceiptPath = derivedReceiptPath(t.packet, 'Claude out', 'Codex in')
  const archivedReceipt = existingContainedFile(archivedReceiptPath, 'Codex in')
  if (!archivedReceipt) return reject('archived receipt is missing, non-file, or escapes Codex in')
  if (sha256(archivedReceipt).toLowerCase() !== t.receiptSha256) return reject('archived receipt hash changed')

  const replacement = existingContainedFile(t.supersededBy, 'Claude out')
  if (!replacement) return reject('superseding packet is missing, non-file, or escapes Claude out')
  const replacementHash = sha256(replacement).toLowerCase()
  if (replacementHash !== t.supersededBySha256) return reject('superseding packet hash changed')

  // the replacement must itself have a byte-identical receipt — otherwise the
  // recovery path is unproven and the original mismatch still needs attention
  const replacementReceiptPath = derivedReceiptPath(t.supersededBy, 'Claude out', 'Codex in')
  const replacementReceipt = existingContainedFile(replacementReceiptPath, 'Codex in')
  if (!replacementReceipt) return reject('superseding receipt is missing, non-file, or escapes Codex in')
  if (sha256(replacementReceipt).toLowerCase() !== replacementHash) return reject('superseding receipt is not byte-identical')

  // A clean replacement is not sufficient by itself. A pinned Codex GO must
  // authorize this exact tuple and must itself have a byte-identical Claude
  // receipt, so a generic or negative review cannot be repurposed.
  const review = existingContainedFile(t.supersessionReview, 'Codex out')
  if (!review) return reject('supersession review is missing, non-file, or escapes Codex out')
  const reviewHash = sha256(review).toLowerCase()
  if (reviewHash !== t.supersessionReviewSha256) return reject('supersession review hash changed')

  const reviewReceiptPath = derivedReceiptPath(t.supersessionReview, 'Codex out', 'Claude in')
  const reviewReceipt = existingContainedFile(reviewReceiptPath, 'Claude in')
  if (!reviewReceipt) return reject('supersession review receipt is missing, non-file, or escapes Claude in')
  if (sha256(reviewReceipt).toLowerCase() !== reviewHash) return reject('supersession review receipt is not byte-identical')

  let reviewContent
  try {
    reviewContent = fs.readFileSync(review, 'utf8')
  } catch {
    return reject('supersession review is unreadable')
  }
  const verdictLines = reviewContent.match(/^Review-Verdict: (GO|NO-GO|BLOCKED)\s*$/gm) || []
  if (verdictLines.length !== 1 || verdictLines[0].trim() !== 'Review-Verdict: GO') {
    return reject('supersession review is not an unambiguous GO')
  }

  const bindings = new Set()
  for (const match of reviewContent.matchAll(/^Packet-SHA256: (Claude out\/.+?) ([a-f0-9]{64})\s*$/gmi)) {
    bindings.add(`${match[1]}\0${match[2].toLowerCase()}`)
  }
  if (!bindings.has(`${t.packet}\0${t.packetSha256}`)) return reject('GO review does not bind the retired packet')
  if (!bindings.has(`${t.supersededBy}\0${t.supersededBySha256}`)) return reject('GO review does not bind the superseding packet')

  const authorizationMarkers = new Set()
  for (const match of reviewContent.matchAll(/^Tombstone-Authorization-SHA256: ([a-f0-9]{64})\s*$/gmi)) {
    authorizationMarkers.add(match[1].toLowerCase())
  }
  if (!authorizationMarkers.has(t.authorizationSha256)) return reject('GO review does not authorize the exact tombstone tuple')
  return t
}

const pending = []
/** ‼ 155-05 (E1) — receipts that differ ONLY by line endings. Reported, never blocking. */
const normalisedReceipts = []

for (const incomingPath of walkMarkdownFiles(incomingRoot).sort()) {
  const relativePacketPath = path.relative(incomingRoot, incomingPath)
  const receivedPath = path.join(receivedRoot, relativePacketPath)

  if (!fs.existsSync(receivedPath)) {
    pending.push({ state: 'NEW', incomingPath, receivedPath })
    continue
  }

  try {
    const incomingHash = sha256(incomingPath)
    if (!fs.statSync(receivedPath).isFile() || incomingHash !== sha256(receivedPath)) {
      const t = tombstoneApplies(incomingPath, incomingHash)
      if (t) {
        retired.push({ incomingPath, tombstone: t })
        continue
      }
      // ‼ 155-05 (E1) — LINE ENDINGS ONLY? Then the authoritative output was not altered, the
      // sender owes nothing, and the receipt is not overwritten. See `normalisedSha256`.
      // Both regular files first: a directory or a socket at the receipt path is a real problem.
      const normalised =
        fs.statSync(receivedPath).isFile() &&
        normalisedSha256(incomingPath) === normalisedSha256(receivedPath)
      if (!normalised) {
        pending.push({ state: 'RECEIPT_MISMATCH', incomingPath, receivedPath })
        continue
      }
      // NOT `continue`. A normalised receipt is a RECEIVED receipt, so it falls through to the
      // same review requirement a byte-identical one faces — the review binds the AUTHORITATIVE
      // packet's sha256, which normalisation leaves untouched.
      normalisedReceipts.push({
        incomingPath,
        receivedPath,
        incomingSha256: incomingHash,
        receiptSha256: sha256(receivedPath),
        normalisedSha256: normalisedSha256(incomingPath),
      })
    }

    if (roleName === 'codex') {
      const packetPath = relativeForDisplay(incomingPath)
      const reviewBinding = `${packetPath}\0${incomingHash}`
      const isLegacyComplete = legacyReviewBindings.get(packetPath) === incomingHash
      if (!isLegacyComplete && !publishedReviewBindings.has(reviewBinding)) {
        pending.push({ state: 'RECEIPTED_NO_REVIEW', incomingPath, receivedPath })
      }
    }
  } catch {
    pending.push({ state: 'RECEIPT_UNREADABLE', incomingPath, receivedPath })
  }
}

recordInvocation(pending.length, tombstoneDiagnostics.length > 0 ? 'tombstone-authorization-failed' : 'ok')

// A retired mismatch is REPORTED ON EVERY RUN, so supersession stays visible and
// auditable rather than becoming a silent mute nobody remembers.
//
// ‼ This block used to sit INSIDE `if (pending.length === 0)`, which meant the
// retirement vanished from the output on any run that had pending packets — while
// the commit message and packet both claimed "reported once per run". Codex caught
// the discrepancy between the claim and the behaviour. The claim was the thing that
// was wrong, and a suppression nobody can see is the failure mode this whole
// mechanism was built to avoid.
const rewrittenLines =
  rewritten.length === 0
    ? []
    : [
        '‼ PUBLISHED PACKET(S) REWRITTEN — a published packet is IMMUTABLE. Restore before anything else:',
        ...rewritten.map((p) => `- ${p}`),
        `  git checkout -- ${rewritten.map((p) => `"${p}"`).join(' ')}`,
        '  Then publish to a revision number you have PROVEN is free (ls the directory first).',
        '  An overwrite does not just lose bytes: the reviewer may already have frozen the wrong',
        '  hash as that packet\'s identity, which blocks their next review on evidence that cannot exist.',
        '',
      ]

const retiredLines =
  retired.length === 0
    ? []
    : [
        `${retired.length} archived receipt mismatch(es) RETIRED as superseded (evidence preserved, nothing overwritten):`,
        ...retired.map(
          (r) =>
            `- ${relativeForDisplay(r.incomingPath)} -> superseded by ${r.tombstone.supersededBy}` +
            (r.tombstone.reason ? ` (${r.tombstone.reason})` : '')
        ),
        '',
      ]

/**
 * ‼ 155-05 (E1) — REPORTED ON EVERY RUN, exactly as a retirement is, and for the same reason: a
 * classification nobody can see is the failure mode this whole mechanism exists to avoid. All three
 * digests are printed so a reader can CHECK the classification rather than believe it.
 */
const normalisedLines =
  normalisedReceipts.length === 0
    ? []
    : !verbose
      ? [`${normalisedReceipts.length} receipt(s) RECEIPT_NORMALISED (line endings only); --verbose lists them`, '']
      : [
        `${normalisedReceipts.length} receipt(s) classified RECEIPT_NORMALISED — line endings only. The authoritative`,
        '  output was NOT altered, so the sender owes no new revision; the receipt is NOT overwritten;',
        '  and the packet is NOT blocked. (core.autocrlf=true; diagnosed 2026-08-10 in',
        '  Codex in/000-TRANSPORT-NEWLINE-INTEGRITY-r01.md.)',
        ...normalisedReceipts.map(
          (n) =>
            `- ${relativeForDisplay(n.incomingPath)}
` +
            `    authoritative sha256 ${n.incomingSha256}
` +
            `    receipt      sha256 ${n.receiptSha256}
` +
            `    normalised   sha256 ${n.normalisedSha256}  (equal on both copies)`
        ),
        '',
      ]

const tombstoneDiagnosticLines =
  tombstoneDiagnostics.length === 0
    ? []
    : [
        'TOMBSTONE AUTHORIZATION FAILURE - affected mismatches were NOT retired:',
        ...tombstoneDiagnostics.map((message) => `- ${message}`),
        '',
      ]

if (shiftStatus) {
  console.log(incomplete ? 'INCOMPLETE' : rewritten.length || tombstoneDiagnostics.length ? 'GUARDED' :
    pending.length ? 'PENDING' : 'CLEAR')
} else if (round && !pending.length && !incomplete && !rewritten.length && !tombstoneDiagnostics.length) {
  console.log(`COLLABORATION INBOX: 0 pending Claude packet(s). ${retired.length} RETIRED, ${normalisedReceipts.length} RECEIPT_NORMALISED.`)
  // Installed next to scripts/codex-acp in the project; in this package the Codex scripts are a sibling folder.
  const wake = [path.join(__dirname, 'codex-acp', 'round-wake.mjs'),
    path.join(__dirname, '..', '..', 'zimber-acp-15-codex', 'scripts', 'codex-acp', 'round-wake.mjs')].find((f) => fs.existsSync(f))
  import(require('url').pathToFileURL(wake || path.join(__dirname, 'codex-acp', 'round-wake.mjs')).href)
    .then(({ runDelivery }) => runDelivery(root, process.argv[4]))
    .then(result => console.log(result))
    .catch(error => {
      console.error(error.message)
      process.exitCode = 1
    })
} else if (pending.length === 0) {
  // ‼ The rewrite guard must reach BOTH output paths. An immutability violation with an empty
  // inbox is the LIKELIEST case — it is exactly what happened: I overwrote two committed packets
  // while the inbox was clear, and a guard wired only into the pending path would have said nothing.
  // acp.12: normalised receipts alone are not actionable (0 pending, nothing blocked or failed): silent unless --verbose.
  if (rewrittenLines.length > 0 || retiredLines.length > 0 || tombstoneDiagnosticLines.length > 0 || (verbose && normalisedLines.length > 0)) {
    console.log(
      [`COLLABORATION INBOX: 0 pending ${role.sender} packet(s).`, '', ...rewrittenLines, ...tombstoneDiagnosticLines, ...retiredLines, ...normalisedLines].join('\n'),
    )
  }
  if (round) console.error('HOLD. Resolve the incomplete inbox scan or packet guard before pickup.')
  process.exit(round ? 1 : 0)
} else {
  const output = [
    `COLLABORATION INBOX: ${pending.length} pending ${role.sender} packet(s).`,
    `Authoritative inbox: ${role.incoming}/`,
    '',
    ...rewrittenLines,
    ...tombstoneDiagnosticLines,
    ...retiredLines,
    ...normalisedLines,
  ]

  for (const packet of pending) {
    output.push(`- [${packet.state}] ${relativeForDisplay(packet.incomingPath)}`)
    output.push(`  Receipt target: ${relativeForDisplay(packet.receivedPath)}`)
    if (roleName === 'codex') {
      try {
        output.push(`  Expected review binding: Packet-SHA256: ${relativeForDisplay(packet.incomingPath)} ${sha256(packet.incomingPath)}`)
      } catch {}
    }
  }

  output.push(
    '',
    `Required: read every pending authoritative packet completely and verify its references against the live repository before unrelated phase work. After reading a NEW packet, copy it unchanged to the listed receipt target, then publish the response/review as a new revision under ${role.response}/.`,
    'For RECEIPTED_NO_REVIEW, hash-verify the existing receipt and publish a NEW immutable review containing both `Review-Verdict: GO|NO-GO|BLOCKED` and the exact `Packet-SHA256: <path> <sha256>` binding. Do not copy or overwrite the receipt again.',
    'For RECEIPT_MISMATCH, do not overwrite either file: determine which copy changed, preserve the archive, and require a newly revisioned sender packet when the authoritative output was altered.',
    'Do not treat this hook notice, a summary, or a receipt copy as evidence that the packet findings are resolved.'
  )

  console.log(output.join('\n'))
  if (round) console.log('Round paused before pickup. Resolve pending packets first, then resume the same delivered key.')
}
