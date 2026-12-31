// One local command owns the verification and the path-limited commit.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAcpFile, nodeTestConcurrency } from './acp-files.mjs'

const here = fileURLToPath(import.meta.url)
const root = resolve(dirname(here), '../..')
const suite = 'scripts/codex-acp/'

function git(cwd, ...args) {
  const result = spawnSync('git', ['--literal-pathspecs', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 60000
  })
  if (result.status !== 0) throw new Error(result.error?.message || result.stderr.trim().slice(-400) ||
    result.stdout.trim().slice(-400) || 'Git failed')
  return result.stdout.trimEnd()
}

function checkPaths(cwd, files) {
  if (!files.length) throw new Error('Provide the ACP paths you own after --')
  for (const file of files) {
    if (!/^[\w. /-]+$/.test(file) || file.startsWith('-') ||
        file.split('/').some(part => !part || part === '.' || part === '..') || !isAcpFile(file)) {
      throw new Error('Not an explicit ACP source path: ' + file)
    }
    const full = join(cwd, file)
    if (!lstatSync(full).isFile() || relative(realpathSync(cwd), realpathSync(full)).replaceAll('\\', '/') !== file) {
      throw new Error('Expected a regular file in this checkout: ' + file)
    }
  }
}

// acp.74: 47 of 129 framework commits in four days were lessons and no join followed from them.
// A lesson is one line that names the test which would have caught the fault, saved once a day, on a page with a limit.
const lessons = '.planning/codex/LESSONS.md', lessonLimit = 8000
export function lessonProblems(cwd, now = Date.now()) {
  const text = readFileSync(join(cwd, lessons), 'utf8')
  const old = spawnSync('git', ['show', 'HEAD:' + lessons], { cwd, encoding: 'utf8', windowsHide: true })
  const known = new Set((old.status === 0 ? old.stdout : '').split(/\r?\n/))
  const added = text.split(/\r?\n/).filter(line => /^(?!#|<!--)\S/.test(line) && !known.has(line))
  if (!added.length) return []
  const problems = []
  const size = Buffer.byteLength(text)
  if (size > lessonLimit) problems.push(`${size}/${lessonLimit} bytes, take an old line out for the new one`)
  for (const line of added) {
    const check = /Check: `(scripts\/[\w./-]+\.test\.[cm]?js)`/.exec(line)?.[1]
    if (!check || !existsSync(join(cwd, check))) problems.push('no existing test named by "Check:" in: ' + line.slice(0, 80))
  }
  const day = ms => new Date(ms + 3 * 3600000).toISOString().slice(0, 10)
  const last = Number(git(cwd, 'log', '-1', '--format=%ct', '--', lessons)) * 1000
  if (last && day(last) === day(now)) problems.push('a lesson was already saved today, bundle them')
  return problems
}

function snapshot(cwd, files) {
  if (git(cwd, 'branch', '--show-current') !== 'dev' ||
      relative(realpathSync(cwd), realpathSync(git(cwd, 'rev-parse', '--show-toplevel'))) !== '') {
    throw new Error('Use the local dev checkout')
  }
  for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge']) {
    if (existsSync(resolve(cwd, git(cwd, 'rev-parse', '--git-path', name)))) {
      throw new Error('Finish the existing Git operation first')
    }
  }
  checkPaths(cwd, files)
  const staged = git(cwd, 'diff', '--cached', '--name-only', '-z', '--', ...files).split('\0')
  for (const file of staged.filter(Boolean)) {
    if (git(cwd, 'diff', '--name-only', '--', file)) throw new Error('Partially staged: ' + file)
  }
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(file).update('\0').update(createHash('sha256').update(readFileSync(join(cwd, file))).digest())
  }
  return git(cwd, 'rev-parse', 'HEAD') + ':' + hash.digest('hex')
}

export function verificationPlan(cwd, files) {
  const tests = new Set()
  const checks = []
  for (const file of files) {
    if (file.endsWith('.md')) {
      tests.add(suite + 'order-status.test.mjs')
      continue
    }
    if (/^scripts\/framework\/gate-(?:slot|slot\.test|queue\.test)\.sh$/.test(file)) {
      tests.add('scripts/framework/heavy-ticket.test.cjs')
      tests.add('scripts/framework/heavy-priority.test.cjs')
      tests.add('scripts/framework/heavy-run.test.cjs')
      continue
    }
    if (file === 'scripts/framework/landing-build.sh') {
      // Includes bash -n and parity with the detached full type checker.
      tests.add('scripts/framework/heavy-detached.test.cjs')
      continue
    }
    if (!/\.[cm]?js$/.test(file)) throw new Error('No verification mapping for ' + file)
    checks.push(['--check', file])
    const test = file.replace(/(?:\.test)?(\.[cm]?js)$/, '.test$1')
    if (existsSync(join(cwd, test))) tests.add(test)
    else if (file.startsWith(suite)) tests.add(suite + 'round-report.test.mjs')
    else throw new Error('Missing test for ' + file)
  }
  return checks.concat([['--test', '--test-reporter=tap', nodeTestConcurrency([...tests]), ...tests]])
}

// A suite that builds a fresh Git repository per scenario can pass three minutes on Windows even alone. It keeps its full set and gets a
// finite cap of ten. Yours: ACP_LONG_SUITES, file names with commas between them.
const long = (process.env.ACP_LONG_SUITES || 'landing-carry.test.mjs').split(',').map(name => suite + name.trim())
export function verificationTimeout(args) {
  return args[0] === '--test' && long.some(name => args.includes(name)) ? 600000 : 180000
}

function verify(cwd, files) {
  const folder = join(cwd, '.deploy-temp')
  mkdirSync(folder, { recursive: true })
  const log = join(folder, 'acp-save-' + Date.now() + '-' + process.pid + '.log')
  const fd = openSync(log, 'wx')
  console.log('Verification log ' + log)
  const env = { ...process.env, TEST_MODE: 'true', NODE_ENV: 'test' }
  delete env.NODE_TEST_CONTEXT
  let totals
  try {
    for (const args of verificationPlan(cwd, files)) {
      const run = spawnSync(process.execPath, args, {
        cwd, windowsHide: true, timeout: verificationTimeout(args), stdio: ['ignore', fd, fd],
        env
      })
      if (run.status !== 0) throw new Error(run.error?.message || 'Verification failed (' + run.status + ')')
    }
  } finally {
    closeSync(fd)
    totals = readFileSync(log, 'utf8')
    console.log(totals.split(/\r?\n/).filter(line =>
      /^(not ok |# (tests|pass|fail|skipped|cancelled) )/.test(line)).slice(-20).join('\n'))
  }
  if (!/^# pass [1-9]\d*\s*$/m.test(totals) || /^# (fail|cancelled) [1-9]/m.test(totals)) {
    throw new Error('No confirmed passing test run')
  }
}

export function saveAcp(cwd, input) {
  const files = [...new Set(input)].sort()
  const before = snapshot(cwd, files)
  if (files.includes(lessons)) {
    const problems = lessonProblems(cwd)
    if (problems.length) throw new Error('Lesson refused: ' + problems.join('; '))
  }
  if (!git(cwd, 'status', '--porcelain', '--untracked-files=all', '--', ...files)) {
    console.log('No ACP edits in the requested paths')
    return
  }
  verify(cwd, files)
  if (snapshot(cwd, files) !== before) throw new Error('HEAD or tested files changed during verification')
  git(cwd, 'add', '--', ...files)
  git(cwd, 'diff', '--cached', '--check', '--', ...files)
  if (snapshot(cwd, files) !== before) throw new Error('HEAD or tested files changed before commit')
  const message = 'acp: verify and save ' + files.map(file => file.split('/').at(-1)).join(', ')
  console.log(git(cwd, 'commit', '--only', '-m', message.slice(0, 120), '--', ...files))
  const changed = git(cwd, 'diff-tree', '--no-commit-id', '-r', '--name-only', '-z', 'HEAD').split('\0').filter(Boolean)
  if (changed.some(file => !files.includes(file))) throw new Error('Unexpected path in commit, inspect HEAD')
  console.log('Saved on local dev ' + git(cwd, 'rev-parse', '--short=10', 'HEAD') + ' (' + changed.length + ' paths)')
}

if (process.argv[1] && resolve(process.argv[1]) === here) {
  try {
    if (process.argv[2] !== '--') throw new Error('Usage: node scripts/codex-acp/acp-save.mjs -- <relative paths>')
    saveAcp(root, process.argv.slice(3))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
