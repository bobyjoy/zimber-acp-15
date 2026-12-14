'use strict'

// The queue owns serialization. Start the command first and monitor the live job.
const { spawn, spawnSync } = require('node:child_process')
const { freemem } = require('node:os')
const { join } = require('node:path')

function run(shell, argv, free = freemem, interval = 250) {
  const win = process.platform === 'win32'
  const env = { ...process.env }
  if (env.ACP_PREV_ARG_CONV) env.MSYS2_ARG_CONV_EXCL = env.ACP_PREV_ARG_CONV
  else delete env.MSYS2_ARG_CONV_EXCL
  delete env.ACP_PREV_ARG_CONV
  // Keep the command and its arguments separate, including literal shell characters.
  const child = spawn(shell, ['-c', '"$@"', 'gate-slot', ...argv], {
    stdio: 'inherit', env, detached: !win, windowsHide: true
  })
  return new Promise((resolve, reject) => {
    let stopped = false
    let escalation
    const timer = setInterval(() => {
      if (stopped || !child.pid || child.exitCode !== null || child.signalCode !== null) return
      if (!(free() < 4 * 1024 ** 3)) return
      stopped = true
      console.error('gate-slot: free RAM below 4 GiB, stopping owned job', child.pid)
      if (win) {
        // Never select by process name. Wait for taskkill before releasing the slot.
        const kill = join(process.env.SystemRoot, 'System32', 'taskkill.exe')
        const args = ['/PID', String(child.pid), '/T']
        const result = spawnSync(kill, args, { windowsHide: true, timeout: 3000 })
        if (result.status !== 0) {
          const forced = spawnSync(kill, [...args, '/F'], { windowsHide: true })
          if (forced.status !== 0) console.error('gate-slot: check owned job cleanup', child.pid)
        }
      } else {
        const stopGroup = signal => {
          try { process.kill(-child.pid, signal) } catch (e) {
            if (e.code !== 'ESRCH') console.error('gate-slot: check owned job cleanup', child.pid)
          }
        }
        stopGroup('SIGTERM')
        escalation = setTimeout(() => stopGroup('SIGKILL'), 2000)
      }
    }, interval)
    child.once('error', error => { clearInterval(timer); reject(error) })
    child.once('close', code => {
      clearInterval(timer)
      clearTimeout(escalation)
      resolve(stopped ? 125 : (code ?? 1))
    })
  })
}

if (require.main === module) {
  run(process.argv[2], process.argv.slice(3)).then(code => { process.exitCode = code },
    err => { console.error('gate-slot: command failed', err.code); process.exitCode = 1 })
}
module.exports = { run }
