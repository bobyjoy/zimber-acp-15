// The disk keeper: the self tick STARTS the cleanup, it does not only name it.
// Measured: a manual said "the self tick runs the cleanup", and no line of the tick did. Nothing had been removed for five days, 16 folders
// waited, and the disk reached the gate's floor of 50 GiB during a paid test.
//   node tools/codex-health/self-tick/disk-keeper.mjs            one round (does nothing while Codex coordinates)
//   node tools/codex-health/self-tick/disk-keeper.mjs --dry      says what it would do
// It deletes nothing itself: every removal is the tool's, with the tool's own refusals. It never passes --force.
// The tool is your own (the source project's is bound to its folders and not in this package): "cleanupTool" in .planning/acp-limits.json, a path
// from the main checkout, or ACP_CLEANUP_TOOL. It answers: --run removes at most ONE merged, clean, idle worktree and prints "CLEANUP removed
// PATH ..."; --scratch --run removes old scratch; --dry prints "refused PATH: REASON" for all it keeps. Exit 0 also when there is nothing to do.
// Settings: ACP_MAIN_REPO (default: the current folder), ACP_HOME_BRANCH (default: dev).
import { spawnSync } from 'node:child_process'
import { readFileSync, statfsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { codexCoordinates } from './stall-guard.mjs'

export const START = 65 // GiB free: clean below it, 7 before the warning (58) and 15 before the gate stops (50)
export const ROUNDS = 4 // folders in one round: the tick stays short, the next tick goes on

/** The cleanup tool of the project, or '' when none is set. Settings that cannot be read are said, never taken for "none". */
export function cleanupTool(root, env = process.env) {
  let name = env.ACP_CLEANUP_TOOL
  if (!name) try { name = JSON.parse(readFileSync(join(root, '.planning/acp-limits.json'), 'utf8')).cleanupTool } catch (e) { if (e.code !== 'ENOENT') throw e }
  return typeof name === 'string' && name ? resolve(root, name) : ''
}

/** The reasons of a --dry list, counted, the most frequent first. */
export function whyKept(text) {
  const n = new Map()
  for (const l of String(text).split(/\r?\n/)) {
    const m = /^refused .+?: ((?:dirty|tip|touched|holds|busy|detached|on an active card|locked).*)$/.exec(l)
    if (!m) continue
    const why = /^dirty/.test(m[1]) ? 'with unsaved changes' : /^tip .* not in/.test(m[1]) ? 'code not merged yet' : /^touched/.test(m[1]) ? 'touched too recently'
      : /^holds/.test(m[1]) ? 'holds another folder' : 'in use or without a branch'
    n.set(why, (n.get(why) || 0) + 1)
  }
  return [...n].sort((a, b) => b[1] - a[1]).map(([w, c]) => `${c} ${w}`).join(', ')
}

/** One round. `run(args)` starts the tool and gives {code, out}, null when no tool is set; `free()` gives GiB. Returns the lines for the tick. */
export function keep({ coordinates, free, run, dry = false, start = START, rounds = ROUNDS }) {
  const before = free()
  if (!Number.isFinite(before)) return ['DISK KEEPER: free space unreadable -> look now']
  if (before >= start) return []
  const need = `${before.toFixed(0)} GiB free, cleaning starts under ${start}`
  if (coordinates) return [`-- disk keeper: ${need}; Codex coordinates, its own keeper cleans`]
  if (!run) return [`DISK KEEPER: ${need}, but no cleanup tool is set (cleanupTool in .planning/acp-limits.json) -> free space now, old builds and merged folders first`]
  if (dry) return [`-- disk keeper (dry): ${need}; would start up to ${rounds} folder removals, then the old scratch`]
  let removed = 0, failed = ''
  for (let i = 0; i < rounds && free() < start; i++) {
    const r = run(['--run'])
    if (r.code !== 0) { failed = (r.out || 'no message').trim().split(/\r?\n/).at(-1).slice(0, 160); break }
    if (!/^CLEANUP removed /m.test(r.out)) break
    removed++
  }
  if (free() < start) {
    const r = run(['--scratch', '--run'])
    if (r.code !== 0 && !failed) failed = (r.out || 'no message').trim().split(/\r?\n/).at(-1).slice(0, 160)
  }
  const after = free()
  const line = `DISK KEEPER: ${removed} folder(s) removed, ${before.toFixed(0)} -> ${after.toFixed(0)} GiB free`
  if (failed) return [`${line}; the tool FAILED: ${failed} -> repair it now, nothing else cleans the disk`]
  if (after >= start) return [line]
  const kept = whyKept(run(['--dry']).out)
  return [`${line}; still under ${start}. Kept: ${kept || 'no reason given'} -> free space by hand now (old builds, test media over 3 days, merged folders)`]
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.env.ACP_MAIN_REPO || process.cwd(), home = process.env.ACP_HOME_BRANCH || 'dev'
  const git = (...a) => (spawnSync('git', ['--no-optional-locks', '-C', root, ...a], { encoding: 'utf8', windowsHide: true }).stdout || '').trim()
  const doc = (n) => { try { return { text: git('show', home + ':.planning/' + n), at: Number(git('log', '-1', '--format=%ct', home, '--', '.planning/' + n)) || 0 } } catch { return { text: '', at: 0 } } }
  const over = doc('HANDOVER-TO-CODEX.md'), back = doc('HANDBACK-TO-CLAUDE.md')
  let tool = '', broken = ''
  try { tool = cleanupTool(root) } catch (e) { broken = '.planning/acp-limits.json: ' + e.message }
  const lines = keep({
    coordinates: codexCoordinates({ over: over.text, overAt: over.at, back: back.text, backAt: back.at, now: Date.now() }),
    dry: process.argv.includes('--dry'),
    free: () => { try { const s = statfsSync(root); return s.bavail * s.bsize / 2 ** 30 } catch { return NaN } },
    run: broken ? () => ({ code: 1, out: broken }) : tool && ((args) => {
      const r = spawnSync(process.execPath, ['--no-warnings', tool, ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 150e3, maxBuffer: 1 << 26 })
      return { code: r.status ?? 1, out: (r.stdout || '') + (r.stderr || '') + (r.error ? '\n' + r.error.message : '') }
    }),
  })
  for (const l of lines) console.log(l)
}
