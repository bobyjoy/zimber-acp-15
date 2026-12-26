// The self tick runs from git: no program of it reads its data from its own folder, and in a project every program it starts is tracked.
// Why: the tick once ran from an ignored folder and git held a second copy "to be copied in the same turn"; four files had drifted. One copy cannot drift.
// State, logs and lists of the tick lie in .deploy-temp/tick-watch of the main checkout. Run: node --test tools/codex-health/self-tick/self-tick-in-git.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), read = (f) => readFileSync(join(here, f), 'utf8')
const files = readdirSync(here).filter((f) => /\.(?:cjs|mjs|sh)$/.test(f) && !f.includes('.test.'))
const root = execFileSync('git', ['-C', here, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const tracked = new Set(execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').map((f) => basename(f)))
const started = (text) => [...text.matchAll(/([\w.-]+\.(?:mjs|cjs|sh))\b/g)].map((m) => m[1])

test('every program the self tick names is in git, none lies in an ignored folder', () => {
  const programs = new Set(files.flatMap((f) => started(read(f))))
  assert.ok(programs.size >= 5, `only ${programs.size} programs found, the reader is blind`)
  assert.deepEqual([...programs].filter((p) => !tracked.has(p)), [])
  assert.deepEqual(started('node "x/.deploy-temp/tick-watch/a.cjs"').filter((p) => !tracked.has(p)), ['a.cjs'])
})
test('no program reads its data from its own folder', () => {
  assert.deepEqual(files.filter((f) => /readFileSync\([^)]*__dirname|HERE\/[\w.-]+\.(?:json|txt|log)/.test(read(f))), [])
})
test('a failed run is listed until a later pass, and not while its lane is at work or its failure is understood', async (t) => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs'), { tmpdir } = await import('node:os')
  const repo = mkdtempSync(join(tmpdir(), 'tick-')); t.after(() => rmSync(repo, { recursive: true, force: true }))
  const rows = join(repo, '.deploy-temp', 'heavy-completions'), ago = (min) => new Date(Date.now() - min * 60000).toISOString()
  mkdirSync(rows, { recursive: true }); mkdirSync(join(repo, '.deploy-temp', 'tick-watch'))
  const put = (id, lane, label, code, min) => writeFileSync(join(rows, id + '.json'), JSON.stringify({ lane, label, code, endedAt: ago(min) }))
  put('1', '701', '701-unit', 1, 60); put('2', '702', '702-unit', 1, 60); put('3', '702', '702-unit-r2', 0, 50); put('4', '703', '703-unit', 1, 10); put('5', '704', '704-known', 1, 60)
  put('6', '705', '705-a.b', 1, 60)
  writeFileSync(join(repo, '.deploy-temp', 'tick-watch', 'heavy-classified.json'), '{"704-known":"tool"}')
  // a stand-in for the gate of the main checkout: the tick passes on what it names
  mkdirSync(join(repo, 'scripts', 'framework'), { recursive: true })
  writeFileSync(join(repo, 'scripts', 'framework', 'heavy-ticket.cjs'), "exports.tickNeverStarts = (base) => ['NEVER STARTS: stand-in ' + require('node:path').basename(base)]")
  const said = execFileSync(process.execPath, [join(here, 'tick-extras.cjs')], { encoding: 'utf8', cwd: repo, env: { ...process.env, ACP_MAIN_REPO: repo, ACP_SECOND_PC_LINK: join(repo, 'none') } })
  assert.deepEqual([...said.matchAll(/lane (\d+) /g)].map((m) => m[1]).sort(), ['701', '705'])
  assert.match(said, /^   NEVER STARTS: stand-in tick-/m)
})

// Measured: a broken escape put a piece of the program into the pattern, so a label with a dot never matched its own rerun.
test('a later run with a letter at the end clears the red one, also when the label holds a dot', () => {
  const text = readFileSync(join(here, 'tick-extras.cjs'), 'utf8')
  const part = text.slice(text.indexOf('const base = '), text.indexOf('\n', text.indexOf('const same = ')))
  const same = new Function(part + '\nreturn same')()
  assert.equal(same('walk-1.5c', 'walk-1.5'), true)
  assert.equal(same('walk-1x5c', 'walk-1.5'), false)
})
