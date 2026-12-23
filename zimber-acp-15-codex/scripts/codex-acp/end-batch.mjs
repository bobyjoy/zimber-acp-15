#!/usr/bin/env node
// Runs the end tests of a plan after its builder has handed back, so no helper waits for them.
// Usage: node end-batch.mjs LISTFILE [--record=FILE]     (the coordinator starts it in the background, from any folder)
// Why: 30 to 70 small runs stood in line, and builders with 200k to 340k tokens of context waited for theirs.
// Every step after a wait paid for the whole context again: 40% of the cost of two hours was oversized helpers, 20% re-reads after a pause.
// LISTFILE, plain text: "tree=C:/...", "label=702-02", when needed "env=CHECK_BRANCH=HEAD" (for all its runs), "first=yes" only for a round of finished plans on its way into the home branch, then one run a line: "name :: command" (vitest and node tests; light-types waits by itself).
// Each run goes through the small-run line, two of one batch at a time. Green is exit 0 with at least one test run (or "result ok" for types).
// A run that gave way to the heavy queue (light-run, exit 77) runs once more at the end of the list; it books what it was measured at by then.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const TOGETHER = 2

export function readList(text) {
  const out = { tree: '', label: '', env: {}, first: false, runs: [] }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const head = /^(tree|label)=(.+)$/.exec(line)
    if (head) { out[head[1]] = head[2].trim(); continue }
    if (line === 'first=yes') { out.first = true; continue }
    const env = /^env=([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line)
    if (env) { out.env[env[1]] = env[2].trim(); continue }
    const m = /^([\w.-]+)\s*::\s*(.+)$/.exec(line)
    if (!m) throw new Error(`end-batch: not a run line: ${line.slice(0, 120)}`)
    if (out.runs.some((r) => r.name === m[1])) throw new Error(`end-batch: the name ${m[1]} stands twice`)
    out.runs.push({ name: m[1], command: m[2] })
  }
  if (!out.tree || !out.label || !out.runs.length) throw new Error('end-batch: the list needs tree=, label= and at least one "name :: command"')
  if (!/^[\w.-]+$/.test(out.label)) throw new Error('end-batch: the label may hold letters, digits, dot, dash and underscore')
  return out
}

/** What a finished run says. Pure: the exit code and the log. */
export function verdict(code, log) {
  const t = log.replace(/\u001b\[[0-9;]*m/g, '')
  if (code === 75) return { state: 'NOT STARTED', note: 'neither green nor red, run it again', failed: [] }
  if (code === 125) return { state: 'NOT STARTED', note: 'stopped by the memory guard, run it again', failed: [] }
  const gave = code === 77 && /^light-run: GAVE WAY.*?: (held [^;]+);/m.exec(t)
  if (gave) return { state: 'GAVE WAY', note: `not judged: ${gave[1]}`, failed: [] }
  const vitest = /^\s*Tests\s+(.+)$/m.exec(t), pass = /^(?:#|ℹ) pass (\d+)/m.exec(t), fail = /^(?:#|ℹ) fail (\d+)/m.exec(t), types = /\[light-types\].*result (\w+)/.exec(t)
  const note = vitest ? vitest[1].trim() : pass ? `${pass[1]} passed, ${fail ? fail[1] : 0} failed` : types ? `types ${types[1]}` : ''
  const failed = [...new Set([...t.matchAll(/^\s*(?:FAIL|not ok \d+ -|✖)\s+(.+)$/gm)].map((m) => m[1].trim().slice(0, 170)))]
  if (code !== 0) return { state: 'RED', note: note || (/No test files found/.test(t) ? 'no test file matched' : `exit ${code}, no count in the log`), failed }
  if (types) return { state: types[1] === 'ok' ? 'green' : 'RED', note, failed: [] }
  const ran = vitest ? /\d+ passed/.test(vitest[1]) : pass ? Number(pass[1]) > 0 : true
  return ran ? { state: 'green', note: note || 'exit 0', failed: [] } : { state: 'RED', note: `no test ran (${note})`, failed: [] }
}

/** Cards and plans may move while the tests run; code, tests and generated knowledge may not. */
export const codeMoved = (names) => names.some((n) => n && !n.startsWith('.planning/') && !/^[^/]+\.md$/.test(n))

/** Types bring their own wait; everything else goes through the small-run line. A run that needs more than 1.5 GB starts with "--need-gb=3 ". */
export function wrapped(command, first = false) {
  if (/light-(types|run)\.mjs/.test(command)) return command
  const need = /^(--need-gb=\d+(?:\.\d+)?)\s+/.exec(command)
  return `node "${join(HERE, 'light-run.mjs').replaceAll('\\', '/')}" ${first ? '--first ' : ''}${need ? `${need[1]} ` : ''}--wait-min=180 -- ${need ? command.slice(need[0].length) : command}`
}

const git = (tree, ...a) => execFileSync('git', ['-C', tree, ...a], { encoding: 'utf8' }).trim()
const start = (command, cwd, file, env) => new Promise((done) => {
  const fd = openSync(file, 'w')
  const child = spawn(command, { cwd, shell: true, env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] })
  const end = (code) => { try { closeSync(fd) } catch { /* closed */ } done(code) }
  child.on('error', () => end(127)); child.on('exit', (code) => end(code ?? 143))
})

export async function main(argv, { run = start, say = console.log } = {}) {
  const file = argv.find((a) => !a.startsWith('--')), record = argv.find((a) => a.startsWith('--record='))?.slice(9)
  if (!file) { say('end-batch: give the list file'); return 2 }
  const list = readList(readFileSync(file, 'utf8')), tree = resolve(list.tree)
  if (!existsSync(tree)) { say(`end-batch: no folder ${tree}`); return 2 }
  const dirty = () => git(tree, 'status', '--porcelain', '--untracked-files=no').split('\n').filter(Boolean).length
  const head = git(tree, 'rev-parse', '--short=10', 'HEAD'), out = join(tree, '.deploy-temp', 'end-batch', list.label), left = [...list.runs], done = []
  if (dirty()) { say(`end-batch ${list.label}: NOT STARTED, tracked files are changed in ${list.tree}; commit first`); return 2 }
  mkdirSync(out, { recursive: true })
  const lane = async () => {
    for (let r; (r = left.shift());) {
      const log = join(out, `${r.name}.log`), code = await run(wrapped(r.command, list.first), tree, log, list.env), v = verdict(code, existsSync(log) ? readFileSync(log, 'utf8') : '')
      if (v.state === 'GAVE WAY' && !r.again) { left.push({ ...r, again: v.note }); continue }
      if (r.again) v.note += v.state === 'GAVE WAY' ? '; it gave way twice: run it alone or through the heavy queue' : ` (the first run gave way, ${r.again})`
      done.push({ ...r, log, ...v })
    }
  }
  await Promise.all(Array.from({ length: TOGETHER }, lane))
  done.sort((a, b) => list.runs.findIndex((r) => r.name === a.name) - list.runs.findIndex((r) => r.name === b.name))
  const now = git(tree, 'rev-parse', '--short=10', 'HEAD'), moved = dirty() > 0 || (now !== head && codeMoved(git(tree, 'diff', '--name-only', head, now).split('\n'))), bad = done.filter((d) => d.state !== 'green')
  const lines = [`end-batch ${list.label} at ${head}: ${done.length - bad.length} of ${done.length} green${moved ? `; NOT PROVEN, the code changed meanwhile (${now})` : ''}`]
  for (const d of done) {
    lines.push(`- ${d.name}: ${d.state}, ${d.note}${d.state === 'green' ? '' : ` (${d.log.replaceAll('\\', '/')})`}`)
    for (const f of d.failed.slice(0, 5)) lines.push(`    ${f}`)
    if (d.failed.length > 5) lines.push(`    and ${d.failed.length - 5} more`)
  }
  writeFileSync(join(out, 'result.md'), `${lines.join('\n')}\n`)
  say(lines.join('\n'))
  if (record && !moved) {
    const card = join(tree, record), old = existsSync(card) ? `${readFileSync(card, 'utf8').trimEnd()}\n\n` : ''
    writeFileSync(card, `${old}## End runs\n${lines.join('\n').replaceAll(tree.replaceAll('\\', '/'), '.')}\n`)
    git(tree, 'add', '--', record)
    git(tree, 'commit', '-q', '-m', `docs(${list.label}): the end runs, ${done.length - bad.length} of ${done.length} green`, '--', record)
  }
  return bad.length || moved ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await main(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exitCode = 2 }
}
