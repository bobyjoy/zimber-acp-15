'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { run } = require('./heavy-run.cjs')

const shell = process.platform === 'win32'
  ? join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : '/bin/bash'
const boundary = 4 * 1024 ** 3

test('exactly 4 GiB preserves arguments, starts the command and passes its exit code', async () => {
  let samples = 0
  const code = await run(shell, ['bash', '-c', '[[ "$1" == "a b" ]] || exit 3; sleep 0.3; exit 19', '_', 'a b'],
    () => { samples++; return boundary }, 20)
  assert.ok(samples > 0)
  assert.equal(code, 19)
})

test('stop an owned running test below 4 GiB, without touching unrelated processes', async () => {
  let samples = 0
  const code = await run(shell, ['bash', '-c', 'sleep 7; exit 9'],
    () => ++samples < 6 ? boundary : boundary - 1, 50)
  assert.equal(code, 125)
  assert.equal(samples, 6)
})
