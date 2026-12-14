#!/usr/bin/env node
/*
 * Stop-hook adapter for the collaboration inbox scanner.
 *
 * Stop hooks require JSON output. If a packet arrived during the active turn,
 * this adapter requests one continuation. `stop_hook_active` prevents loops.
 */
'use strict'

const path = require('path')
const { spawnSync } = require('child_process')

let hookInput = {}
try {
  const rawInput = require('fs').readFileSync(0, 'utf8').trim()
  if (rawInput) hookInput = JSON.parse(rawInput)
} catch {
  hookInput = {}
}

const scannerPath = path.join(__dirname, 'check-collaboration-inbox.js')
const scan = spawnSync(process.execPath, [scannerPath, 'codex'], {
  encoding: 'utf8',
  input: JSON.stringify(hookInput),
  timeout: 10_000,
  windowsHide: true,
})

if (scan.error || scan.status !== 0) {
  console.log(JSON.stringify({
    continue: true,
    systemMessage: 'The Claude collaboration inbox Stop-hook check failed; run the scanner manually before claiming the inbox is empty.',
  }))
  process.exit(0)
}

const notice = String(scan.stdout || '').trim()
if (!notice) {
  console.log(JSON.stringify({ continue: true }))
  process.exit(0)
}

if (hookInput.stop_hook_active === true) {
  console.log(JSON.stringify({
    continue: true,
    systemMessage: 'A Claude collaboration packet is still pending after the single automatic continuation. It will be surfaced again on the next prompt; do not report it as reviewed.',
  }))
  process.exit(0)
}

console.log(JSON.stringify({
  decision: 'block',
  reason: `${notice}\n\nThis packet arrived during the active turn. Continue now and handle it under the collaboration protocol before stopping.`,
}))
