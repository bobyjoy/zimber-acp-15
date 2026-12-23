// The changed-files type check of a plan or a joined round, outside the heavy queue: 8 to 75 seconds and 1 to 4 GB, measured on 17 runs.
// Usage, in the tree to check: node light-types.mjs --base=REF [--label=NAME] [--wait-min=60]
// It checks the app files and typed tests changed since REF with the framework's own check, behind light-run.
// Exit 0 green, 1 type errors, 2 wrong use, 75 never started (neither green nor red). Only the line "[light-types] ... result ok" is green.
// Why: twelve such checks waited 18 to 84 minutes in the heavy queue, 8 hours together, for about a minute of work each, and every waiting job
// itself keeps about ten small programs alive.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { frameworkFile } from './layout.mjs'
import { main as lightRun } from './light-run.mjs'

const SELF = fileURLToPath(import.meta.url)
const { roots, preflight } = createRequire(import.meta.url)(frameworkFile('heavy-tsc-changes.cjs'))
const git = (cwd, ...a) => execFileSync('git', ['--no-optional-locks', ...a], { cwd, encoding: 'utf8', windowsHide: true }).trim()
export const state = (cwd) => ({ head: git(cwd, 'rev-parse', '--short=10', 'HEAD'), dirty: git(cwd, 'status', '--porcelain', '-uno').split('\n').filter(Boolean).length })

/** Memory to ask for, from the number of files: the measured peaks plus a margin. */
export const needGb = (files) => (files <= 100 ? 2 : files <= 330 ? 2.6 : 4.3)

export function parse(argv) {
  const o = { label: 'types', waitMin: 60, child: false }
  for (const a of argv) {
    const m = /^--(base|label|wait-min)=(.+)$/.exec(a)
    if (a === '--child') o.child = true
    else if (m) o[m[1] === 'wait-min' ? 'waitMin' : m[1]] = m[2]
    else return null
  }
  return o.base ? o : null
}

export async function run(argv, { cwd = process.cwd(), start = lightRun, say = console.log } = {}) {
  const o = parse(argv)
  if (!o) { console.error('usage: node light-types.mjs --base=REF [--label=NAME] [--wait-min=60]'); return 2 }
  const files = roots(cwd, o.base, { tests: true }), n = files.changed.length + files.tests.length, before = state(cwd)
  if (!o.child) {
    say(`[light-types] ${o.label} ${n} files since ${o.base}`)
    const code = await start([`--need-gb=${needGb(n)}`, `--wait-min=${o.waitMin}`, '--', process.execPath, '--no-warnings', '--max-old-space-size=8192', SELF, '--child', ...argv], {})
    if (code === 75) say(`[light-types] ${o.label} NOT STARTED: neither green nor red`)
    return code
  }
  let result = 'ok', detail = ''
  try { detail = JSON.stringify(preflight(cwd, files)) } catch (e) { result = 'errors'; console.error(e.message) }
  const after = state(cwd)
  if (after.head !== before.head) result = 'moved'
  say(`[light-types] ${o.label} HEAD ${after.head} dirty ${after.dirty} base ${o.base} ${detail} result ${result}`)
  return result === 'ok' ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run(process.argv.slice(2))
