'use strict'

// The queue owns serialization. Start the command first and monitor the live job.
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { existsSync, readFileSync, rmSync } = require('node:fs')
const { freemem, tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { withMemory, supervise, jobType } = require('./heavy-memory.cjs')

function spawnJob(shell, args, env) {
  const options = { stdio: 'inherit', env, windowsHide: true }
  if (process.platform !== 'win32') return spawn(shell, args, { ...options, detached: true })

  // ProcessStartInfo takes a Windows command line. Match Node's quoting for
  // backslashes before a quote or the end of an argument. Never eval user input.
  env.ACP_JOB_SHELL = shell
  env.ACP_JOB_ARGS = args.map(a => '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"').join(' ')
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = readFileSync(join(__dirname, 'heavy-run.ps1'), 'utf8')
  return spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], options)
}

function run(shell, argv, free = freemem, interval = 250, observe = () => {}, stopGiB = 4) {
  const initial = free === freemem ? free() : 0
  const win = process.platform === 'win32'
  const env = { ...process.env }
  delete env.ACP_GATE_LABEL
  if (env.ACP_PREV_ARG_CONV) env.MSYS2_ARG_CONV_EXCL = env.ACP_PREV_ARG_CONV
  else delete env.MSYS2_ARG_CONV_EXCL
  delete env.ACP_PREV_ARG_CONV
  // PowerShell compiles the Job bindings on startup. Sample only after it has started Bash.
  const ready = win && join(tmpdir(), 'gate-slot-' + randomUUID())
  if (win) env.ACP_JOB_READY = ready
  // Keep the command and its arguments separate, including literal shell characters.
  const child = spawnJob(shell, ['-c', '"$@"', 'gate-slot', ...argv], env)
  function sample() {
    if (!win) return observe(Math.max(0, initial - freemem()))
    try { observe(Number(readFileSync(ready, 'utf8'))) } catch { /* between samples */ }
  }
  return new Promise((resolve, reject) => {
    let stopped = false
    let started = !win
    let escalation
    const timer = setInterval(() => {
      if (stopped || !child.pid || child.exitCode !== null || child.signalCode !== null) return
      if (!started) {
        if (!existsSync(ready)) return
        started = true
      }
      sample()
      if (!(free() < stopGiB * 1024 ** 3)) return
      stopped = true
      console.error('gate-slot: free RAM below ' + stopGiB + ' GiB, stopping owned job', child.pid)
      if (win) {
        // Closing the launcher's sole Job handle also stops detached descendants.
        child.kill()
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
      sample()
      if (win) rmSync(ready, { force: true })
      resolve(stopped ? 125 : (code ?? 1))
    })
  })
}

// Only an explicitly selected interactive shell may use the walk's 2 GiB stop.
function launch(args) {
  const signedInWalk = args[0] === '--signed-in-walk'
  const [shell, ...argv] = args.slice(signedInWalk ? 1 : 0)
  if (signedInWalk && (argv.length !== 4 || argv[0] !== 'bash' ||
      argv[1] !== '--noprofile' || argv[2] !== '--norc' || argv[3] !== '-i')) {
    throw new Error('Use --signed-in-walk only with bash --noprofile --norc -i')
  }
  return { shell, argv, signedInWalk }
}

function startHelper(shell, argv) {
  const env = { ...process.env }
  delete env.MSYS2_ARG_CONV_EXCL
  delete env.ACP_GATE_LABEL
  const ready = join(tmpdir(), 'gate-helper-' + randomUUID())
  env.ACP_JOB_READY = ready
  const child = spawnJob(shell, ['-c', '"$@"', 'gate-helper', ...argv], env)
  const helper = { done: false }
  const closed = new Promise(resolve => {
    child.on('error', () => { helper.code = 1 })
    child.once('close', code => {
      helper.done = true
      helper.code = code ?? 1
      rmSync(ready, {force:true})
      resolve()
    })
  })
  helper.stop = () => {
    if (child.pid && !helper.done) {
      if (process.platform === 'win32') child.kill()
      else process.kill(-child.pid, 'SIGTERM')
    }
    return closed
  }
  return helper
}

async function main(args) {
  const root = resolve(__dirname, '../..')
  const label = (process.env.ACP_GATE_LABEL || 'heavy').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0,100)
  if (args[0] === '--restartable') {
    const [,distance,shell,...argv] = args
    return supervise(root,label,Number(distance),()=>startHelper(shell,argv))
  }
  const { shell, argv, signedInWalk } = launch(args)
  if (!process.env.ACP_GATE_LABEL) return run(shell, argv)
  return withMemory(root, label, jobType(signedInWalk, argv),
    (observe, stopGiB) => run(shell, argv, freemem, 250, observe, stopGiB))
}
if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code },
    err => { console.error('gate-slot: command failed', err.message); process.exitCode = 1 })
}
module.exports = { run, launch, startHelper }
