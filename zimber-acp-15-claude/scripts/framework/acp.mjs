#!/usr/bin/env node
// scripts/framework/acp.mjs — GSD-ACP status and install (phase 12, plan 12-09, acp.5; --ref 12-11, acp.6).
//
// One command brings the worktree of the CURRENT directory to dev's GSD-ACP version:
//   node "<REPO>/scripts/framework/acp.mjs" install
// It does what .planning/FRAMEWORK.md sections 5 (adopt) and 7 (update) do by hand: the guards, the
// re-pull of the six SHARED paths from dev, the checks, one commit by pathspec; then it prints the
// "For acp.N" lines and, for a stream not adopted yet, the steps left to do by hand. install --ref REF
// takes the six paths from a tag, branch or commit instead (a no-overlay checkout), to go back a version.
// Nothing runs it automatically: no hook, no start-up update. Node 22 ESM, builtins only; git and
// node run as argv arrays (no shell).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

/** The six SHARED paths of FRAMEWORK.md section 5 step 2 and section 7's re-pull, in that order. */
export const SHARED = [
  '.claude/commands/gsd',
  '.claude/agents',
  '.claude/get-shit-done',
  '.claude/hooks/gsd-check-update.js',
  'scripts/framework',
  '.planning/FRAMEWORK.md',
];
export const VERSION_PATH = '.claude/get-shit-done/VERSION';
export const FRAMEWORK_PATH = '.planning/FRAMEWORK.md';
export const HOME = 'dev';
export const SEE = 'see .planning/FRAMEWORK.md';
export const DEFAULT_TRAILER = 'Co-Authored-By: Claude <noreply@anthropic.com>';

const USAGE =
  'usage: node scripts/framework/acp.mjs status | install [--dry-run] [--ref REF] [--trailer "Co-Authored-By: ..."] | --self-test | --help';

const HELP = `${USAGE}

Works on the git worktree of the current directory; run it from your own worktree, never another
session's. The home of the framework is the branch dev.

  status              print the toplevel, branch, WS_ID, state (A digest, B no digest for WS_ID,
                      C no .planning/workstreams/), the local and dev VERSION, the index, the SHARED
                      dirty count and the plans in flight; exit 0
  install             refuse (exit 1, the reason) on a detached HEAD, a branch with a slash that has no
                      config.json "workstream" override and not exactly one digest whose frontmatter
                      branch: names it (that digest gives WS_ID), no dev branch or a dev VERSION without -acp.N,
                      a non-empty index, dirty SHARED paths (tracked or untracked) or a plan in flight
                      (a PROGRESS card with a PLAN and no SUMMARY; off dev, one committed here with the
                      content of dev or of the merge-base is dev's open plan and does not count);
                      on dev change nothing (exit 0). Else: state C archives STATE.md and ROADMAP.md;
                      when behind dev, re-pull the six SHARED paths, run the checks (VERSION, check-sizes,
                      lint-plan, outline, wait-run and usage --self-test, the porcelain) and commit once by
                      pathspec; a failed step restores the SHARED paths (exit 1). A file set whose self-tests all
                      passed on this machine is not tested again (~/.claude/framework-proven-sets.json); a
                      self-test that ran out of time is "not proven, try later" (exit 1). Then print dev's
                      "For acp.N" lines newer than the old version and the steps left for state B or C.
  --dry-run           with install: print the actions, write nothing
  --ref REF           with install: take the six SHARED paths from REF (a tag, branch or commit; back to
                      acp.5: --ref gsd-acp-1.11.1-acp.5) by git checkout --no-overlay (a file absent at
                      REF is removed), the checks with REF's VERSION, one commit "GSD-ACP VER from REF"
                      by the paths it took; runs on dev too. Refused: an unknown ref, a REF VERSION
                      without -acp.N, state C, and the index, SHARED-dirty and in-flight guards. The
                      local VERSION equal to REF's: nothing to do. A later plain install returns to dev's.
  --trailer TEXT      with install: the commit trailer (default "${DEFAULT_TRAILER}")
  --self-test         build a throwaway repo in the OS temp dir, run cases c1-c31, delete it

The six SHARED paths: ${SHARED.join(' ')}
Exit 0 on success, 1 on a refusal or a failed step, 2 on bad arguments.`;

class UsageError extends Error {}

// ---------------------------------------------------------------------------------------------
// git and node as argv arrays

/** Runs git in cwd; throws on a non-zero exit unless allowFail. No optional locks: a status in
 *  another session's checkout never takes the index lock. */
export function git(cwd, args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
  if (r.error) throw r.error;
  const res = { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  if (res.code !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} exited ${res.code}: ${res.stderr.trim().split('\n').slice(-3).join(' | ')}`);
  }
  return res;
}

/** A .sh check runs in Git Bash (on Windows the PATH's bash can be WSL); a .mjs check runs in this node. */
function checkRunner() {
  const gitBash = 'C:/Program Files/Git/bin/bash.exe';
  return process.platform === 'win32' && fs.existsSync(gitBash) ? gitBash : 'bash';
}

/** Runs a script of the target tree (a .mjs with this node binary, a .sh in Git Bash); a run over 5 minutes is killed (code -1).
 *  unproven: why the run says nothing about the script (over its time, never started, ended from outside); else undefined. */
function nodeRun(cwd, script, args) {
  const limit = Number(process.env.ACP_NODERUN_TIMEOUT_MS) || 300000;
  const r = spawnSync(script.endsWith('.sh') ? checkRunner() : process.execPath, [script, ...args], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: limit });
  const unproven = r.error?.code === 'ETIMEDOUT' ? `did not end within ${limit / 1000} s (more time: ACP_NODERUN_TIMEOUT_MS=900000)`
    : r.error ? `did not run (${r.error.message})` : r.status === null ? `was ended from outside (${r.signal})`
      : r.status === 75 ? `had too little free memory or no place to run (exit 75) ${tail(r.stdout ?? '', 1)}` : undefined;
  return { unproven, code: r.error ? -1 : r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}` };
}

function underShared(p) {
  return SHARED.some((s) => p === s || p.startsWith(`${s}/`));
}

/** Porcelain v1 -z entries: { xy, path, orig }. */
function parsePorcelain(raw) {
  const tokens = raw.split('\0').filter((t) => t !== '');
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const xy = t.slice(0, 2);
    const entry = { xy, path: t.slice(3), orig: null };
    if (xy[0] === 'R' || xy[0] === 'C') entry.orig = tokens[++i] ?? null;
    entries.push(entry);
  }
  return entries;
}

function porcelainRaw(top, paths = null) {
  const args = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];
  if (paths) args.push('--', ...paths);
  return git(top, args).stdout;
}

function localDate() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

function tail(text, n = 3) {
  return text.trim().split('\n').slice(-n).join(' | ');
}

// ---------------------------------------------------------------------------------------------
// reading FRAMEWORK.md and VERSION

/** N of "...-acp.N", else null. */
export function acpN(version) {
  const m = typeof version === 'string' ? version.match(/-acp\.(\d+)$/) : null;
  return m ? Number(m[1]) : null;
}

/** FRAMEWORK.md section 5 (the "## How to adopt" H2, else the fifth H2): steps 4 to 8 as written,
 *  unindented step lines and their continuation lines, never a line inside a fenced block. */
export function adoptSteps(frameworkText) {
  const lines = frameworkText.split(/\r?\n/);
  const h2 = [];
  lines.forEach((l, i) => { if (/^## /.test(l)) h2.push(i); });
  let start = lines.findIndex((l) => /^## How to adopt\b/.test(l));
  if (start < 0 && h2.length >= 5) start = h2[4];
  if (start < 0) return [];
  const next = h2.find((i) => i > start);
  const end = next === undefined ? lines.length : next;
  const steps = [];
  let fence = false;
  let on = false;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    if (/^\s*```/.test(l)) {
      if (on) break;
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (!on) {
      if (/^4\. /.test(l)) on = true;
      else continue;
    }
    if (l.trim() === '' || /^#/.test(l)) break;
    const m = l.match(/^(\d+)\. /);
    if (m && Number(m[1]) > 8) break;
    steps.push(l);
  }
  return steps;
}

/** FRAMEWORK.md's "For acp.N" lines with N above afterN, in file order. */
export function forLines(frameworkText, afterN) {
  return frameworkText.split(/\r?\n/).filter((l) => {
    const m = l.match(/^For acp\.(\d+)\b/);
    return m !== null && Number(m[1]) > afterN;
  });
}

function readVersion(top) {
  const p = path.join(top, VERSION_PATH);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim() : null;
}

/** Progress cards whose sibling NN-PLAN.md exists and NN-SUMMARY.md does not (146-L-LIVE-PROGRESS.md has no PLAN). */
export function plansInFlight(top) {
  const phases = path.join(top, '.planning', 'phases');
  if (!fs.existsSync(phases)) return [];
  const found = [];
  for (const d of fs.readdirSync(phases, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(phases, d.name);
    for (const f of fs.readdirSync(dir)) {
      const m = f.match(/^(.+)-PROGRESS\.md$/);
      if (!m) continue;
      if (fs.existsSync(path.join(dir, `${m[1]}-PLAN.md`)) && !fs.existsSync(path.join(dir, `${m[1]}-SUMMARY.md`))) {
        found.push(`.planning/phases/${d.name}/${f}`);
      }
    }
  }
  return found.sort();
}

/** The workstream folders whose STATE.md frontmatter "branch:" equals branch: [{ folder, wsId }], wsId its "workstream:" value or the folder name. */
function digestsForBranch(top, branch) {
  const root = path.join(top, '.planning', 'workstreams');
  if (!fs.existsSync(root)) return [];
  const found = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, d.name, 'STATE.md');
    if (!d.isDirectory() || !fs.existsSync(file)) continue;
    const front = fs.readFileSync(file, 'utf8').match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
    if (!front) continue;
    const value = (key) => front[1].match(new RegExp(`^${key}:[ \\t]*(.*?)[ \\t\\r]*$`, 'm'))?.[1].replace(/^(["'])(.*)\1$/, '$2') ?? '';
    if (value('branch') === branch) found.push({ folder: d.name, wsId: value('workstream') || d.name });
  }
  return found.sort((a, b) => a.folder.localeCompare(b.folder));
}

/** The cards of plansInFlight split into { own, devOpen }: off dev, a card committed here with the same
 *  content as on dev, or as at the merge-base (dev moved on, the lane never touched it), is dev's open plan.
 *  On dev, or with no dev, all are own. */
function splitInFlight(top, branch, devSha, cards) {
  const own = [];
  const devOpen = [];
  const blob = (rev, p) => git(top, ['rev-parse', '--verify', '--quiet', `${rev}:${p}`], { allowFail: true }).stdout.trim();
  const lane = branch !== HOME && !!devSha;
  const base = lane ? git(top, ['merge-base', 'HEAD', devSha], { allowFail: true }).stdout.trim() : '';
  for (const p of cards) {
    const devs = lane ? [blob(devSha, p), base && blob(base, p)].filter(Boolean) : [];
    const asDev = devs.length > 0 && porcelainRaw(top, [p]) === '' && devs.includes(blob('HEAD', p));
    (asDev ? devOpen : own).push(p);
  }
  return { own, devOpen };
}

/** Everything status prints and install guards on; read-only. */
function inspect(cwd) {
  const t = git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (t.code !== 0) return { error: `not inside a git worktree (${tail(t.stderr, 1)})` };
  const top = t.stdout.trim();
  const branch = git(top, ['branch', '--show-current']).stdout.trim();
  // load_workstream's rule (read-contract section 2): the config.json "workstream" override, else the branch.
  let override = '';
  try {
    const m = fs.readFileSync(path.join(top, '.planning', 'config.json'), 'utf8').match(/"workstream"\s*:\s*"([^"]*)"/);
    if (m) override = m[1];
  } catch {
    // no config.json: no override
  }
  // A branch with a slash is no folder name: the one digest that names it gives WS_ID.
  const digests = !override && branch.includes('/') ? digestsForBranch(top, branch) : [];
  const fromDigest = digests.length === 1 ? digests[0].wsId : '';
  const wsId = override || fromDigest || branch;
  const wsRoot = path.join(top, '.planning', 'workstreams');
  let state = null;
  if (wsId) state = fs.existsSync(path.join(wsRoot, wsId, 'STATE.md')) ? 'A' : fs.existsSync(wsRoot) ? 'B' : 'C';
  const local = readVersion(top);
  const localN = local === null ? -1 : (acpN(local) ?? 0);
  const ref = git(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${HOME}^{commit}`], { allowFail: true });
  const devSha = ref.code === 0 ? ref.stdout.trim() : null;
  let devVersion = null;
  if (devSha) {
    const s = git(top, ['show', `${devSha}:${VERSION_PATH}`], { allowFail: true });
    if (s.code === 0) devVersion = s.stdout.trim();
  }
  const devN = acpN(devVersion);
  const staged = git(top, ['diff', '--cached', '--name-only']).stdout.split('\n').filter(Boolean);
  const sharedDirty = parsePorcelain(porcelainRaw(top, SHARED));
  const { own: inFlight, devOpen } = splitInFlight(top, branch, devSha, plansInFlight(top));
  return { top, branch, override, digests, fromDigest, wsId, state, local, localN, devSha, devVersion, devN, staged, sharedDirty, inFlight, devOpen };
}

function stateText(c) {
  if (c.state === 'A') return `a digest: .planning/workstreams/${c.wsId}/STATE.md`;
  if (c.state === 'B') return `.planning/workstreams/ exists, no digest for ${c.wsId}`;
  if (c.state === 'C') return 'no .planning/workstreams/: not adopted yet';
  return 'no WS_ID';
}

// ---------------------------------------------------------------------------------------------
// status

function status(cwd, out, err) {
  const c = inspect(cwd);
  if (c.error) { err(`acp status: ${c.error}; ${SEE}`); return 1; }
  out(`toplevel: ${c.top}`);
  out(`branch: ${c.branch || '(detached HEAD)'}`);
  out(`WS_ID: ${c.wsId || '(none: detached HEAD and no override)'}${c.override ? ' (the config.json workstream override)' : c.fromDigest ? ` (from .planning/workstreams/${c.digests[0].folder}/STATE.md, whose branch: is this branch)` : ''}`);
  out(`state: ${c.state ?? '-'} (${stateText(c)})`);
  out(`local VERSION: ${c.local ?? 'none'}`);
  out(`dev VERSION: ${c.devVersion ?? 'none'}${c.devSha ? ` (dev at ${c.devSha.slice(0, 9)})` : ' (no branch dev)'}`);
  out(`behind dev: ${c.devN === null ? '-' : c.localN < c.devN ? 'yes' : 'no'}`);
  out(`index: ${c.staged.length === 0 ? 'clean' : `${c.staged.length} staged`}`);
  out(`SHARED dirty: ${c.sharedDirty.length}`);
  out(`plans in flight: ${c.inFlight.length === 0 ? 'none' : c.inFlight.join(', ')}`);
  if (c.devOpen.length > 0) out(`dev's open plans: ${c.devOpen.join(', ')}`);
  return 0;
}

// ---------------------------------------------------------------------------------------------
// install

const CHECKS = [
  ['scripts/framework/check-sizes.mjs', [], 'check-sizes'],
  ['scripts/framework/lint-plan.mjs', ['--self-test'], 'lint-plan --self-test'],
  ['scripts/framework/outline.mjs', ['--self-test'], 'outline --self-test'],
  ['scripts/framework/wait-run.mjs', ['--self-test'], 'wait-run --self-test'],
  ['scripts/framework/usage.mjs', ['--self-test'], 'usage --self-test'],
  // acp.13: a fourth element true = skipped when the version being installed does not hold the script (going back with --ref)
  ['scripts/framework/eval-compare.mjs', ['--self-test'], 'eval-compare --self-test', true],
  ['scripts/framework/handover.mjs', ['--self-test'], 'handover --self-test', true],
  ['scripts/framework/plan-tracker.mjs', ['--self-test'], 'plan-tracker --self-test', true],
  ['scripts/framework/gate-slot.test.sh', [], 'gate-slot test', true],
];

/** The one check that reads the tree itself: it runs at every install. The others are self-tests of the files they come with. */
const TREE_CHECK = 'check-sizes';

/** acp.45: the framework file sets whose self-tests all passed on this machine, beside the gate slots, outside git. The set is what Git holds
 *  for the SHARED paths at the commit, with the self-tests asked of it; one changed byte is another set. */
const provenFile = () => process.env.ACP_PROVEN_FILE || path.join(os.homedir(), '.claude', 'framework-proven-sets.json');
function provenSets() {
  try {
    const { sets } = JSON.parse(fs.readFileSync(provenFile(), 'utf8'));
    return Array.isArray(sets) ? sets.filter((s) => typeof s?.id === 'string') : [];
  } catch { return []; }
}
const setId = (top, sha) => createHash('sha256').update(git(top, ['ls-tree', sha, '--', ...SHARED]).stdout)
  .update(JSON.stringify(CHECKS.filter(([, , label]) => label !== TREE_CHECK))).digest('hex');
/** Keeps the last 20 sets. A record that cannot be written costs the next install its self-tests, nothing else. */
function rememberSet(id, version) {
  const file = provenFile();
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const sets = [...provenSets().filter((s) => s.id !== id), { id, version, at: new Date().toISOString() }].slice(-20);
    fs.writeFileSync(tmp, `${JSON.stringify({ sets }, null, 1)}\n`);
    fs.renameSync(tmp, file);
    return true;
  } catch { fs.rmSync(tmp, { force: true }); return false; }
}

function refuse(err, reason) {
  err(`acp install: refused: ${reason}; ${SEE}`);
  return 1;
}

/** The porcelain entries outside the six SHARED paths, one string. */
function outsideShared(raw) {
  return parsePorcelain(raw)
    .filter((e) => !underShared(e.path) || (e.orig !== null && !underShared(e.orig)))
    .map((e) => `${e.xy} ${e.path}${e.orig ? ` <- ${e.orig}` : ''}`)
    .join('\n');
}

/** git restore --source=HEAD --staged --worktree, path by path; then the porcelain must equal the recorded one. */
function restoreShared(top, porcelainBefore) {
  const problems = [];
  for (const p of SHARED) {
    const r = git(top, ['restore', '--source=HEAD', '--staged', '--worktree', '--', p], { allowFail: true });
    if (r.code !== 0) {
      // A path in neither HEAD nor the index (a checkout that failed early) has nothing to restore.
      const known = git(top, ['ls-files', '--', p]).stdout.trim() !== ''
        || git(top, ['ls-tree', '--name-only', 'HEAD', '--', p]).stdout.trim() !== '';
      if (known) problems.push(`${p}: ${tail(r.stderr, 1)}`);
    }
  }
  if (porcelainRaw(top) !== porcelainBefore) problems.push('the porcelain differs from the one recorded before install');
  return { ok: problems.length === 0, why: problems.join('; ') };
}

/** The re-pull from src { sha, version, name, paths, noOverlay }, the checks and the one commit by
 *  src.paths; any failure restores the SHARED paths. */
function repull(top, src, porcelainBefore, trailer, out, err) {
  const fail = (why) => {
    err(`acp install: ${why}`);
    const restored = restoreShared(top, porcelainBefore);
    if (restored.ok) {
      err(`acp install: the six SHARED paths restored from HEAD, the porcelain equals the one recorded before install, nothing committed; ${SEE}`);
    } else {
      err(`acp install: RESTORE INCOMPLETE (${restored.why}); read git status before anything else; ${SEE}`);
    }
    return { ok: false };
  };
  const short = src.sha.slice(0, 9);
  const overlay = src.noOverlay ? ['--no-overlay'] : [];
  const co = git(top, ['-c', 'core.longpaths=true', 'checkout', ...overlay, src.sha, '--', ...src.paths], { allowFail: true });
  if (co.code !== 0) return fail(`the re-pull failed: ${tail(co.stderr)}`);
  out(`re-pull: git -c core.longpaths=true checkout ${src.noOverlay ? '--no-overlay ' : ''}${src.name} -- ${src.paths.join(' ')}   (${src.name} at ${short}): ok`);
  const v = readVersion(top);
  if (v !== src.version) return fail(`check VERSION: ${v ?? 'none'} is not ${src.name}'s ${src.version}`);
  out(`check VERSION ${v}: ok`);
  const id = setId(top, src.sha);
  const proven = provenSets().find((s) => s.id === id);
  for (const [script, args, label, optional] of CHECKS) {
    if (proven && label !== TREE_CHECK) continue;
    if (optional && !fs.existsSync(path.join(top, script))) { out(`check ${label}: skipped (not in ${src.name})`); continue; }
    const r = nodeRun(top, script, args);
    if (r.unproven) return fail(`not proven, try later: check ${label} ${r.unproven}; this says nothing about the files`);
    if (r.code !== 0) return fail(`check ${label} exited ${r.code}: ${tail(r.text, 5)}`);
    out(`check ${label}: exit 0`);
  }
  if (proven) out(`self-tests: not run again, this exact file set passed them all on this machine (${proven.at})`);
  else if (!rememberSet(id, src.version)) out(`self-tests: all passed; the record ${provenFile()} could not be written, the next install runs them again`);
  const before = outsideShared(porcelainBefore);
  const after = outsideShared(porcelainRaw(top));
  if (after !== before) return fail(`check porcelain: it changed outside the six SHARED paths (before: ${before || 'none'}; after: ${after || 'none'})`);
  out('check porcelain: nothing new outside the six SHARED paths');
  const msg = `chore(framework): GSD-ACP ${src.version} from ${src.name}`;
  const cm = git(top, ['commit', '-q', '-m', msg, '-m', trailer, '--', ...src.paths], { allowFail: true });
  if (cm.code !== 0) return fail(`the commit failed: ${tail(`${cm.stderr}${cm.stdout}`)}`);
  const sha = git(top, ['rev-parse', '--short=9', 'HEAD']).stdout.trim();
  const files = git(top, ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD']).stdout.split('\n').filter(Boolean).length;
  const by = src.paths.length === SHARED.length ? 'the six SHARED paths' : src.paths.join(' ');
  out(`committed ${sha} ${msg} (${files} files, by pathspec: ${by})`);
  return { ok: true, sha };
}

/** An archive that exists for WS_ID under any date. */
function existingArchive(top, name, wsId) {
  const dir = path.join(top, '.planning', 'archived');
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).find((n) => n.startsWith(`${name}-`) && n.endsWith(`-${wsId}-pre-workstreams.md`)
    && /^\d{4}-\d{2}-\d{2}$/.test(n.slice(name.length + 1, n.length - `-${wsId}-pre-workstreams.md`.length)));
  return f ? `.planning/archived/${f}` : null;
}

/** State C: .planning/NAME.md copied verbatim, byte-compared, committed by its path. */
function archiveOne(top, src, dst, trailer) {
  const absSrc = path.join(top, src);
  const absDst = path.join(top, dst);
  fs.mkdirSync(path.dirname(absDst), { recursive: true });
  fs.copyFileSync(absSrc, absDst);
  const bytes = fs.readFileSync(absSrc);
  if (!bytes.equals(fs.readFileSync(absDst))) {
    fs.rmSync(absDst, { force: true });
    return { ok: false, why: `${dst} is not byte-equal to ${src}` };
  }
  let r = git(top, ['add', '--', dst], { allowFail: true });
  if (r.code === 0) {
    r = git(top, ['commit', '-q', '-m', `docs(framework): archive ${src} verbatim before the workstream layout`, '-m', trailer, '--', dst], { allowFail: true });
  }
  if (r.code !== 0) {
    git(top, ['rm', '-q', '--cached', '--force', '--ignore-unmatch', '--', dst], { allowFail: true });
    fs.rmSync(absDst, { force: true });
    return { ok: false, why: `the archive commit of ${dst} failed: ${tail(`${r.stderr}${r.stdout}`)}` };
  }
  return { ok: true, bytes: bytes.length, sha: git(top, ['rev-parse', '--short=9', 'HEAD']).stdout.trim() };
}

function newStreamSteps(c) {
  const ws = c.wsId;
  return [
    `New stream ${ws}: .planning/workstreams/ exists, ${ws}/STATE.md does not. Left for you (FRAMEWORK.md section 5, steps 4-8):`,
    `  1. Your row in .planning/STATE.md's Workstreams table (it replaces a "not adopted yet" row for ${ws}, if any) and your line under .planning/ROADMAP.md's Workstreams.`,
    `  2. .planning/workstreams/${ws}/STATE.md from .claude/get-shit-done/templates/workstream-state.md, with branch: ${c.branch} (and your worktree and memory dir).`,
    `  3. .planning/workstreams/${ws}/ROADMAP.md, your stream roadmap: one H2 per live phase (section 5 step 5).`,
    '  4. node scripts/framework/check-sizes.mjs exits 0; commit each file by explicit path.',
  ];
}

function install(cwd, opts, out, err) {
  const trailer = opts.trailer ?? DEFAULT_TRAILER;
  const dry = opts.dryRun;
  const c = inspect(cwd);
  if (c.error) return refuse(err, c.error);
  const { top } = c;
  // The guards, in order (FRAMEWORK.md sections 5 and 7).
  if (!c.branch) return refuse(err, 'detached HEAD: install commits on a branch; check out your branch first');
  if (c.branch.includes('/') && !c.override && !c.fromDigest) {
    const found = c.digests.length === 0 ? 'found none' : `found ${c.digests.length}: ${c.digests.map((d) => d.folder).join(', ')}`;
    return refuse(err, `the branch ${c.branch} has a slash, .planning/config.json sets no "workstream" override (read-contract section 2) and no single .planning/workstreams/*/STATE.md has the frontmatter line "branch: ${c.branch}" (${found})`);
  }
  let src = null;
  if (opts.ref) {
    // install --ref: dev's guards do not apply, and dev itself may go back a version.
    src = refSource(top, opts.ref);
    if (src.error) return refuse(err, src.error);
    if (c.state === 'C') return refuse(err, 'state C (no .planning/workstreams/): adopt from dev first, FRAMEWORK.md section 5');
  } else {
    if (!c.devSha) return refuse(err, `no branch ${HOME} in this repository (the framework's home)`);
    if (c.devN === null) {
      return refuse(err, `${HOME}'s VERSION ${c.devVersion === null ? 'is missing' : `"${c.devVersion}"`} does not end in -acp.N`);
    }
    if (c.branch === HOME) {
      out(`dev is the framework's home (${c.devVersion}): nothing to install here, nothing changed`);
      return 0;
    }
  }
  if (c.staged.length > 0) {
    return refuse(err, `the index is not empty (${c.staged.length} staged: ${c.staged.slice(0, 3).join(', ')}); commit or unstage them first`);
  }
  if (c.sharedDirty.length > 0) {
    const list = c.sharedDirty.slice(0, 5).map((e) => `${e.xy.trim()} ${e.path}`).join(', ');
    return refuse(err, `${c.sharedDirty.length} SHARED path(s) dirty, tracked or untracked (${list}); SHARED files are never edited on a branch (section 3)`);
  }
  if (c.inFlight.length > 0) {
    return refuse(err, `a plan is in flight (${c.inFlight.join(', ')}: a progress card whose PLAN exists and SUMMARY does not); finish it first`);
  }
  if (src) return installRef(c, src, dry, trailer, out, err);

  const behind = c.localN < c.devN;
  const date = localDate();
  const porcelainBefore = porcelainRaw(top);
  const devFw = git(top, ['show', `${c.devSha}:${FRAMEWORK_PATH}`], { allowFail: true }).stdout;
  out(`acp install${dry ? ' --dry-run' : ''}: ${top}, branch ${c.branch}, WS_ID ${c.wsId}, state ${c.state} (${stateText(c)})`);
  out(`local VERSION ${c.local ?? 'none'}; dev VERSION ${c.devVersion} (dev at ${c.devSha.slice(0, 9)}); ${behind ? 'behind' : 'current'}`);

  // State C: archive STATE.md and ROADMAP.md verbatim first, one commit each.
  const archives = [];
  if (c.state === 'C') {
    for (const name of ['STATE', 'ROADMAP']) {
      const src = `.planning/${name}.md`;
      const dst = `.planning/archived/${name}-${date}-${c.wsId}-pre-workstreams.md`;
      const had = existingArchive(top, name, c.wsId);
      if (had) { archives.push(had); out(`archive: ${had} exists, skipped`); continue; }
      if (!fs.existsSync(path.join(top, src))) { out(`archive: no ${src}, nothing to archive`); continue; }
      archives.push(dst);
      if (dry) { out(`dry-run: would copy ${src} to ${dst}, byte-compare, commit it by path`); continue; }
      const r = archiveOne(top, src, dst, trailer);
      if (!r.ok) {
        err(`acp install: ${r.why}; nothing else done; ${SEE}`);
        return 1;
      }
      out(`archived ${src} -> ${dst} (${r.bytes} bytes, byte-equal), commit ${r.sha}`);
    }
  }

  let committed = null;
  if (!behind) {
    out(`already at ${c.local} (dev: ${c.devVersion}): nothing to re-pull`);
  } else if (dry) {
    out(`dry-run: would run git -c core.longpaths=true checkout dev -- ${SHARED.join(' ')}   (dev at ${c.devSha.slice(0, 9)})`);
    out(`dry-run: would check VERSION = ${c.devVersion}, ${CHECKS.map(([, , label]) => label).join(', ')} (exit 0 each), nothing new outside the six paths`);
    out(`dry-run: would commit once: chore(framework): GSD-ACP ${c.devVersion} from dev -- ${SHARED.join(' ')}`);
  } else {
    const r = repull(top, { sha: c.devSha, version: c.devVersion, name: HOME, paths: SHARED, noOverlay: false }, porcelainBefore, trailer, out, err);
    if (!r.ok) return 1;
    committed = r.sha;
  }

  const newer = behind ? forLines(devFw, c.localN) : [];
  if (newer.length > 0) {
    out(`What you rewrite yourself (dev's FRAMEWORK.md section 7), the lines newer than ${c.local ?? 'none'}:`);
    for (const l of newer) out(l);
  }
  if (c.state === 'B') for (const l of newStreamSteps(c)) out(l);
  if (c.state === 'C') {
    out(`Adopt (state C): WS_ID: ${c.wsId}`);
    out(`archives: ${archives.length > 0 ? archives.join(', ') : 'none (no STATE.md or ROADMAP.md)'}`);
    out(`Left for you, dev's FRAMEWORK.md section 5 steps 4-8 (DATE=${date}, WS_ID=${c.wsId}):`);
    const steps = adoptSteps(devFw);
    if (steps.length === 0) out("(steps 4-8 not found; read them: git show dev:.planning/FRAMEWORK.md)");
    for (const l of steps) out(l);
  }
  out(`done${dry ? ' (dry-run, nothing written)' : ''}: ${committed ? `committed ${committed}` : 'no framework commit'}; state ${c.state}; VERSION ${dry ? (c.local ?? 'none') : readVersion(top) ?? 'none'}`);
  return 0;
}

/** install --ref's REF: { sha, version, n, name }, or { error } for an unknown ref or a VERSION without -acp.N. */
function refSource(top, ref) {
  const r = git(top, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFail: true });
  if (r.code !== 0) return { error: `unknown ref ${ref} (a tag, branch or commit of this repository; a separate clone fetches the tag first)` };
  const sha = r.stdout.trim();
  const s = git(top, ['show', `${sha}:${VERSION_PATH}`], { allowFail: true });
  const version = s.code === 0 ? s.stdout.trim() : null;
  const n = acpN(version);
  if (n === null) return { error: `${ref}'s VERSION ${version === null ? 'is missing' : `"${version}"`} does not end in -acp.N` };
  return { sha, version, n, name: ref };
}

/** install --ref after the guards: the SHARED paths known at REF or in the index, taken by a no-overlay
 *  checkout (a file absent at REF is removed), the checks with REF's VERSION, one commit by those paths. */
function installRef(c, src, dry, trailer, out, err) {
  const { top } = c;
  out(`acp install --ref ${src.name}${dry ? ' --dry-run' : ''}: ${top}, branch ${c.branch}, WS_ID ${c.wsId}, state ${c.state} (${stateText(c)})`);
  out(`local VERSION ${c.local ?? 'none'}; ${src.name} VERSION ${src.version} (${src.name} at ${src.sha.slice(0, 9)})`);
  if (c.local === src.version) {
    out(`already at ${c.local} (${src.name}): nothing to take`);
    out(`done: no framework commit; state ${c.state}; VERSION ${c.local}`);
    return 0;
  }
  const paths = SHARED.filter((p) => git(top, ['ls-tree', '--name-only', src.sha, '--', p]).stdout.trim() !== ''
    || git(top, ['ls-files', '--', p]).stdout.trim() !== '');
  const msg = `chore(framework): GSD-ACP ${src.version} from ${src.name}`;
  let committed = null;
  if (dry) {
    out(`dry-run: would run git -c core.longpaths=true checkout --no-overlay ${src.name} -- ${paths.join(' ')}   (${src.name} at ${src.sha.slice(0, 9)}; a file absent there is removed)`);
    out(`dry-run: would check VERSION = ${src.version}, ${CHECKS.map(([, , label]) => label).join(', ')} (exit 0 each), nothing new outside the six paths`);
    out(`dry-run: would commit once: ${msg} -- ${paths.join(' ')}`);
  } else {
    const r = repull(top, { ...src, paths, noOverlay: true }, porcelainRaw(top), trailer, out, err);
    if (!r.ok) return 1;
    committed = r.sha;
  }
  if (src.n > c.localN) {
    const newer = forLines(git(top, ['show', `${src.sha}:${FRAMEWORK_PATH}`], { allowFail: true }).stdout, c.localN);
    if (newer.length > 0) {
      out(`What you rewrite yourself (${src.name}'s FRAMEWORK.md section 7), the lines newer than ${c.local ?? 'none'}:`);
      for (const l of newer) out(l);
    }
  } else {
    out(`${dry ? 'dry-run: would be ' : ''}${src.n < c.localN ? 'downgraded' : 'changed'} from ${c.local ?? 'none'} to ${src.version}; a later plain install returns to dev's version`);
  }
  if (c.state === 'B') for (const l of newStreamSteps(c)) out(l);
  out(`done${dry ? ' (dry-run, nothing written)' : ''}: ${committed ? `committed ${committed}` : 'no framework commit'}; state ${c.state}; VERSION ${dry ? (c.local ?? 'none') : readVersion(top) ?? 'none'}`);
  return 0;
}

// ---------------------------------------------------------------------------------------------
// the CLI

function parseArgs(argv) {
  if (argv.length === 0) throw new UsageError('no command');
  const opts = { cmd: null, dryRun: false, trailer: null, ref: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--self-test' || a === '--help' || a === '-h') {
      if (argv.length !== 1) throw new UsageError(`${a} stands alone`);
      opts.cmd = a === '--self-test' ? 'self-test' : 'help';
    } else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--trailer') {
      if (i + 1 >= argv.length) throw new UsageError('--trailer needs a value');
      opts.trailer = argv[++i];
    } else if (a === '--ref') {
      if (opts.ref !== null) throw new UsageError('--ref given twice');
      const v = argv[i + 1];
      if (v === undefined || v === '' || v.startsWith('-')) throw new UsageError('--ref needs a value (a tag, branch or commit)');
      opts.ref = v;
      i++;
    } else if (a.startsWith('-')) throw new UsageError(`unknown flag ${a}`);
    else if (opts.cmd === null && (a === 'status' || a === 'install')) opts.cmd = a;
    else throw new UsageError(opts.cmd ? `unexpected argument ${a}` : `unknown command ${a}`);
  }
  if (!opts.cmd) throw new UsageError('no command');
  if ((opts.dryRun || opts.trailer !== null || opts.ref !== null) && opts.cmd !== 'install') {
    throw new UsageError('--dry-run, --trailer and --ref go with install');
  }
  if (opts.trailer !== null && (opts.trailer.trim() === '' || /[\r\n]/.test(opts.trailer))) {
    throw new UsageError('--trailer needs one non-empty line');
  }
  return opts;
}

/** The CLI. Returns the exit code; writes through out/err so the self-test can run it in-process. */
export function main(argv, { cwd = process.cwd(), out = console.log, err = console.error } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    err(`acp: ${e.message}`);
    err(USAGE);
    return 2;
  }
  if (opts.cmd === 'help') { out(HELP); return 0; }
  if (opts.cmd === 'self-test') return selfTest(out, err);
  try {
    return opts.cmd === 'status' ? status(cwd, out, err) : install(cwd, opts, out, err);
  } catch (e) {
    err(`acp: ${opts.cmd} stopped: ${e.message}; ${SEE}`);
    return 1;
  }
}

// ---------------------------------------------------------------------------------------------
// --self-test: a throwaway repo under os.tmpdir(), cases c1-c31

function stubFramework(n) {
  return [
    '# stub FRAMEWORK', '', '## What this is', '', `Version 1.11.1-acp.${n}.`, '',
    '## Layout', '', '## SHARED', '', '## What each role reads', '',
    '## How to adopt from another worktree', '',
    '1. Start clean (stub).', '2. Take the SHARED paths (stub).', '3. Archive your old state (stub).',
    "4. Take dev's indexes and ledger (stub).", '   Then ADD your row (stub).',
    '5. Your digest and stream roadmap (stub).', '6. config.json (stub).', '7. check-sizes (stub).',
    '8. Commit by explicit path (stub).', '',
    '### The prompt to paste', '', '```text', '  4. The second checkout line (stub prompt).',
    '  5. The digest (stub prompt).', '```', '',
    '## What not to do', '', '## How updates flow', '',
    ...(n >= 3 ? ['For acp.3: stub rule three.'] : []),
    'For acp.2: stub rule two.', '',
  ].join('\n');
}

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-selftest-'));
  const g = (...args) => git(tmp, args).stdout.trim();
  const write = (rel, text) => {
    const p = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  const read = (rel) => fs.readFileSync(path.join(tmp, rel), 'utf8');
  const exists = (rel) => fs.existsSync(path.join(tmp, rel));
  const head = () => g('rev-parse', 'HEAD');
  const porcelain = () => porcelainRaw(tmp);
  const count = (from) => g('rev-list', '--count', `${from}..HEAD`);
  const run = (argv) => {
    const got = [];
    const code = main(argv, { cwd: tmp, out: (s) => got.push(s), err: (s) => got.push(s) });
    return { code, text: got.join('\n') };
  };
  const commit = (msg, files) => { g('add', '--', ...files); g('commit', '-q', '-m', msg, '--', ...files); return head(); };
  const branchWith = (name, from, files) => {
    g('checkout', '-q', '-b', name, from);
    for (const [rel, text] of files) write(rel, text);
    return commit(`${name} setup`, files.map(([rel]) => rel));
  };
  const digest = (ws) => [`.planning/workstreams/${ws}/STATE.md`, `---\nworkstream: ${ws}\nbranch: ${ws}\n---\n`];
  const EXIT0 = 'process.exit(0);\n';
  const ids = {};
  const cases = [];
  const test = (id, name, fn) => cases.push({ id, name, fn });

  // Cases in run order; each leaves its branch clean for the next.
  test('c9', 'usage: no args, an unknown command, an unknown flag exit 2; status exits 0', (expect) => {
    expect(run([]).code === 2, 'no args did not exit 2');
    expect(run(['frobnicate']).code === 2, 'an unknown command did not exit 2');
    expect(run(['install', '--bogus']).code === 2, 'an unknown flag did not exit 2');
    const r = run(['status']);
    expect(r.code === 0 && r.text.includes('state: A'), `status: exit ${r.code} ${tail(r.text)}`);
  });

  test('c5', 'on dev: exit 0, nothing changes', (expect) => {
    g('checkout', '-q', HOME);
    const before = head();
    const p = porcelain();
    const r = run(['install']);
    expect(r.code === 0, `exit ${r.code}: ${tail(r.text)}`);
    expect(r.text.includes("dev is the framework's home"), 'no home message');
    expect(head() === before && porcelain() === p, 'HEAD or porcelain changed');
  });

  test('c1', 'install on a behind state-A branch: one SHARED-only commit, For acp.3 printed', (expect) => {
    g('checkout', '-q', 'feat');
    const before = head();
    write('src/app.txt', 'app dirty\n');
    try {
      const r = run(['install']);
      expect(r.code === 0, `exit ${r.code}: ${tail(r.text)}`);
      expect(read(VERSION_PATH).trim() === '1.11.1-acp.3', `VERSION ${read(VERSION_PATH).trim()}`);
      expect(count(before) === '1', `${count(before)} new commits`);
      const files = g('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').split('\n').filter(Boolean);
      expect(files.length > 0 && files.every(underShared), `non-SHARED paths in the commit: ${files.join(', ')}`);
      expect(files.includes('.claude/get-shit-done/templates/new.md'), 'the new file inside a SHARED dir is not in the commit');
      expect(files.includes('.claude/hooks/gsd-check-update.js'), 'the new SHARED path is not in the commit');
      const msg = g('log', '-1', '--format=%B');
      expect(msg.startsWith('chore(framework): GSD-ACP 1.11.1-acp.3 from dev') && msg.includes(DEFAULT_TRAILER), `message ${msg}`);
      expect(read('src/app.txt') === 'app dirty\n' && git(tmp, ['status', '--porcelain', '--', 'src/app.txt']).stdout.startsWith(' M'),
        'the dirty non-SHARED file was not left uncommitted');
      expect(r.text.includes('For acp.3: stub rule three.') && !r.text.includes('For acp.2: stub rule two.'), 'For acp lines');
    } finally {
      g('checkout', '--', 'src/app.txt');
    }
  });

  test('c2', 'install again: already, no commit', (expect) => {
    const before = head();
    const r = run(['install']);
    expect(r.code === 0 && r.text.includes('already'), `exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'HEAD or porcelain changed');
  });

  test('c6', 'detached HEAD: exit 1', (expect) => {
    g('checkout', '-q', '--detach', 'feat');
    try {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('detached HEAD') && r.text.includes(SEE), `exit ${r.code}: ${tail(r.text)}`);
    } finally {
      g('checkout', '-q', 'feat');
    }
  });

  test('c3', 'dirty SHARED paths (tracked, then untracked): exit 1, no commit, the untracked file intact', (expect) => {
    g('checkout', '-q', 'beta');
    const before = head();
    write('.claude/agents/gsd-a.md', 'edited\n');
    try {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('SHARED') && r.text.includes('dirty'), `tracked: exit ${r.code}: ${tail(r.text)}`);
      expect(head() === before, 'tracked: a commit was made');
    } finally {
      g('checkout', '--', '.claude/agents/gsd-a.md');
    }
    write('scripts/framework/extra.mjs', 'extra\n');
    try {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('SHARED') && r.text.includes('dirty'), `untracked: exit ${r.code}: ${tail(r.text)}`);
      expect(head() === before, 'untracked: a commit was made');
      expect(exists('scripts/framework/extra.mjs') && read('scripts/framework/extra.mjs') === 'extra\n', 'the untracked file was touched');
    } finally {
      fs.rmSync(path.join(tmp, 'scripts/framework/extra.mjs'), { force: true });
    }
    expect(porcelain() === '', 'beta not clean afterwards');
  });

  test('c12', 'a staged file: exit 1', (expect) => {
    const before = head();
    write('src/app.txt', 'staged\n');
    g('add', '--', 'src/app.txt');
    try {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('index'), `exit ${r.code}: ${tail(r.text)}`);
      expect(head() === before, 'a commit was made');
    } finally {
      g('reset', '-q', '--', 'src/app.txt');
      g('checkout', '--', 'src/app.txt');
    }
  });

  test('c13', "dev's VERSION without -acp: exit 1", (expect) => {
    const before = head();
    g('branch', '-f', HOME, ids.devbad);
    try {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('-acp'), `exit ${r.code}: ${tail(r.text)}`);
      expect(head() === before, 'a commit was made');
    } finally {
      g('branch', '-f', HOME, ids.dev3);
    }
  });

  test('c14', '--dry-run on a behind branch: HEAD and porcelain unchanged', (expect) => {
    const before = head();
    const p = porcelain();
    const r = run(['install', '--dry-run']);
    expect(r.code === 0 && r.text.includes('dry-run') && r.text.includes('checkout dev --'), `exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === p, 'HEAD or porcelain changed');
    expect(read(VERSION_PATH).trim() === '1.11.1-acp.2', 'VERSION changed');
  });

  test('c4', 'PLAN+PROGRESS without SUMMARY blocks; beside a SUMMARY or with no PLAN it does not', (expect) => {
    const before = head();
    const phases = path.join(tmp, '.planning', 'phases');
    try {
      write('.planning/phases/900-x/900-01-PLAN.md', 'plan\n');
      write('.planning/phases/900-x/900-01-PROGRESS.md', 'card\n');
      let r = run(['install']);
      expect(r.code === 1 && r.text.includes('in flight'), `in flight: exit ${r.code}: ${tail(r.text)}`);
      expect(head() === before, 'in flight: a commit was made');
      write('.planning/phases/900-x/900-01-SUMMARY.md', 'summary\n');
      r = run(['install', '--dry-run']);
      expect(r.code === 0, `beside a SUMMARY: exit ${r.code}: ${tail(r.text)}`);
      fs.rmSync(phases, { recursive: true, force: true });
      write('.planning/phases/146-live/146-L-LIVE-PROGRESS.md', 'card\n');
      r = run(['install', '--dry-run']);
      expect(r.code === 0, `no PLAN: exit ${r.code}: ${tail(r.text)}`);
    } finally {
      fs.rmSync(phases, { recursive: true, force: true });
    }
  });

  test('c7', 'state C: two archive commits and the re-pull; WS_ID and steps 4-8 printed', (expect) => {
    g('checkout', '-q', 'legacy');
    const before = head();
    const stateBytes = fs.readFileSync(path.join(tmp, '.planning/STATE.md'));
    const roadBytes = fs.readFileSync(path.join(tmp, '.planning/ROADMAP.md'));
    const r = run(['install']);
    expect(r.code === 0, `exit ${r.code}: ${tail(r.text)}`);
    expect(count(before) === '3', `${count(before)} new commits`);
    const a1 = `.planning/archived/STATE-${localDate()}-legacy-pre-workstreams.md`;
    const a2 = `.planning/archived/ROADMAP-${localDate()}-legacy-pre-workstreams.md`;
    expect(exists(a1) && fs.readFileSync(path.join(tmp, a1)).equals(stateBytes), 'the STATE archive is not byte-equal');
    expect(exists(a2) && fs.readFileSync(path.join(tmp, a2)).equals(roadBytes), 'the ROADMAP archive is not byte-equal');
    const subjects = g('log', '-3', '--format=%s').split('\n');
    expect(subjects[0].startsWith('chore(framework): GSD-ACP 1.11.1-acp.3') && subjects.slice(1).every((s) => s.includes('archive')),
      `subjects ${subjects.join(' | ')}`);
    expect(r.text.includes('WS_ID: legacy') && r.text.includes(a1) && r.text.includes(a2), 'WS_ID or the archive paths not printed');
    expect(r.text.includes("4. Take dev's indexes and ledger (stub).") && r.text.includes('   Then ADD your row (stub).')
      && r.text.includes('8. Commit by explicit path (stub).'), 'steps 4-8 not printed');
    expect(!r.text.includes('The second checkout line') && !r.text.includes('3. Archive your old state'), 'lines outside steps 4-8 printed');
    expect(read(VERSION_PATH).trim() === '1.11.1-acp.3' && porcelain() === '', 'VERSION or porcelain');
  });

  test('c10', 'state B and current: no commit, the new-stream steps printed', (expect) => {
    g('checkout', '-q', 'newcur');
    const before = head();
    const r = run(['install']);
    expect(r.code === 0 && r.text.includes('already'), `exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'HEAD or porcelain changed');
    expect(r.text.includes('New stream') && r.text.includes('branch: newcur') && r.text.includes('workstream-state.md'), 'steps not printed');
    expect(!exists('.planning/archived'), 'an archive was written');
  });

  test('c11', 'state B and behind: one commit, no archive, the steps printed', (expect) => {
    g('checkout', '-q', 'newb');
    const before = head();
    const r = run(['install']);
    expect(r.code === 0, `exit ${r.code}: ${tail(r.text)}`);
    expect(count(before) === '1' && read(VERSION_PATH).trim() === '1.11.1-acp.3', `${count(before)} commits`);
    expect(!exists('.planning/archived'), 'an archive was written');
    expect(r.text.includes('New stream') && r.text.includes('branch: newb'), 'steps not printed');
  });

  test('c8', "dev's check-sizes exits 1: exit 1, the SHARED paths restored, porcelain as before", (expect) => {
    g('checkout', '-q', 'gamma');
    const before = head();
    const p = porcelain();
    g('branch', '-f', HOME, ids.devfail);
    try {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('check-sizes') && r.text.includes('restored'), `exit ${r.code}: ${tail(r.text)}`);
      expect(read(VERSION_PATH).trim() === '1.11.1-acp.2', `VERSION ${read(VERSION_PATH).trim()}`);
      expect(!exists('.claude/get-shit-done/templates/new.md'), 'the added file is still there');
      expect(!exists('.claude/hooks/gsd-check-update.js'), 'the new SHARED path is still there');
      expect(porcelain() === p && head() === before, 'porcelain or HEAD differ from before');
    } finally {
      g('branch', '-f', HOME, ids.dev3);
    }
  });

  test('c16', 'install --ref acp2 on a newer branch: acp.2, the newer files gone, one commit of SHARED paths', (expect) => {
    g('checkout', '-q', 'down');
    const before = head();
    const r = run(['install', '--ref', 'acp2']);
    expect(r.code === 0, `exit ${r.code}: ${tail(r.text)}`);
    expect(read(VERSION_PATH).trim() === '1.11.1-acp.2', `VERSION ${read(VERSION_PATH).trim()}`);
    expect(!exists('.claude/get-shit-done/templates/new.md'), 'templates/new.md (only in acp.3) is still there');
    expect(!exists('.claude/hooks/gsd-check-update.js'), 'the hook (only in acp.3) is still there');
    expect(count(before) === '1', `${count(before)} new commits`);
    const files = g('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').split('\n').filter(Boolean);
    expect(files.length > 0 && files.every(underShared), `non-SHARED paths in the commit: ${files.join(', ')}`);
    const subject = g('log', '-1', '--format=%s');
    expect(subject === 'chore(framework): GSD-ACP 1.11.1-acp.2 from acp2', `subject ${subject}`);
    expect(git(tmp, ['diff', '--quiet', 'acp2', 'HEAD', '--', ...SHARED], { allowFail: true }).code === 0, 'the SHARED paths differ from acp2');
    expect(porcelain() === '', 'porcelain not empty');
    expect(r.text.includes('downgraded from 1.11.1-acp.3 to 1.11.1-acp.2'), 'no downgraded line');
  });

  test('c17', 'install --ref acp2 again: already; --ref dev --dry-run: the --no-overlay checkout printed, nothing written', (expect) => {
    const before = head();
    let r = run(['install', '--ref', 'acp2']);
    expect(r.code === 0 && r.text.includes('already'), `again: exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'again: HEAD or porcelain changed');
    r = run(['install', '--ref', HOME, '--dry-run']);
    expect(r.code === 0 && r.text.includes('--no-overlay'), `dry-run: exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'dry-run: HEAD or porcelain changed');
  });

  test('c18', 'install --ref: an unknown ref, a ref VERSION without -acp, state C: exit 1, HEAD unchanged', (expect) => {
    let before = head();
    let r = run(['install', '--ref', 'no-such']);
    expect(r.code === 1 && r.text.includes('no-such'), `unknown: exit ${r.code}: ${tail(r.text)}`);
    r = run(['install', '--ref', 'devbad']);
    expect(r.code === 1 && r.text.includes('-acp'), `devbad: exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'down: HEAD or porcelain changed');
    g('checkout', '-q', 'legacy');
    before = head();
    r = run(['install', '--ref', 'acp2']);
    expect(r.code === 1 && r.text.includes('adopt from dev first'), `state C: exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'state C: HEAD or porcelain changed');
  });

  test('c19', 'usage: --ref without a value, --ref with status, --ref twice: exit 2', (expect) => {
    let r = run(['install', '--ref']);
    expect(r.code === 2 && r.text.includes('--ref needs'), `no value: exit ${r.code}: ${tail(r.text)}`);
    r = run(['install', '--ref', '--dry-run']);
    expect(r.code === 2 && r.text.includes('--ref needs'), `a flag as the value: exit ${r.code}: ${tail(r.text)}`);
    r = run(['status', '--ref', 'acp2']);
    expect(r.code === 2 && r.text.includes('go with install'), `status: exit ${r.code}: ${tail(r.text)}`);
    r = run(['install', '--ref', 'acp2', '--ref', 'acp2']);
    expect(r.code === 2 && r.text.includes('--ref given twice'), `twice: exit ${r.code}: ${tail(r.text)}`);
  });

  test('c20', 'install --ref acp2 on dev: one commit, acp.2; dev reset; a plain install prints the home message', (expect) => {
    g('checkout', '-q', HOME);
    const before = head();
    try {
      const r = run(['install', '--ref', 'acp2']);
      expect(r.code === 0, `exit ${r.code}: ${tail(r.text)}`);
      expect(count(before) === '1', `${count(before)} new commits`);
      expect(read(VERSION_PATH).trim() === '1.11.1-acp.2', `VERSION ${read(VERSION_PATH).trim()}`);
    } finally {
      g('reset', '-q', '--hard', ids.dev3);
    }
    const r = run(['install']);
    expect(r.code === 0 && r.text.includes("dev is the framework's home"), `plain: exit ${r.code}: ${tail(r.text)}`);
  });

  test('c15', "the REAL FRAMEWORK.md (dev, this script's repo): steps 4-8, no prompt lines", (expect) => {
    const own = path.dirname(import.meta.filename);
    // A checkout without the home branch (this package before adoption) reads the FRAMEWORK.md shipped beside the scripts.
    let text;
    try { text = git(own, ['show', `${HOME}:${FRAMEWORK_PATH}`]).stdout; }
    catch { text = fs.readFileSync(path.join(own, '..', '..', 'FRAMEWORK.md'), 'utf8'); }
    const steps = adoptSteps(text);
    expect(steps.length > 0 && steps[0].startsWith("4. Take dev's indexes"), `first line ${steps[0]}`);
    expect(['5', '6', '7', '8'].every((n) => steps.some((l) => l.startsWith(`${n}. `))), 'a step of 5-8 missing');
    expect(!steps.some((l) => /^\s+\d+\.\s/.test(l)), 'an indented prompt line');
    expect(!steps.some((l) => /^(9|[1-3])\. /.test(l)), 'a step outside 4-8');
  });

  let setupError = null;
  try {
    g('init', '-q', '-b', HOME, '.');
    for (const [k, v] of [['core.autocrlf', 'false'], ['user.name', 'acp self-test'], ['user.email', 'acp-self-test@example.invalid'],
      ['commit.gpgsign', 'false'], ['core.longpaths', 'true']]) g('config', k, v);
    // dev at acp.2: stub SHARED files (no hook yet), the indexes, a non-SHARED file.
    const base = [
      [VERSION_PATH, '1.11.1-acp.2'], ['.claude/get-shit-done/templates/t.md', 't\n'],
      ['.claude/commands/gsd/c.md', 'c\n'], ['.claude/agents/gsd-a.md', 'a\n'],
      ['scripts/framework/check-sizes.mjs', EXIT0], ['scripts/framework/lint-plan.mjs', EXIT0], ['scripts/framework/outline.mjs', EXIT0],
      ['scripts/framework/wait-run.mjs', EXIT0], ['scripts/framework/usage.mjs', EXIT0],
      ['scripts/framework/eval-compare.mjs', EXIT0], ['scripts/framework/handover.mjs', EXIT0], ['scripts/framework/gate-slot.test.sh', 'exit 0\n'],
      [FRAMEWORK_PATH, stubFramework(2)], ['.planning/STATE.md', '# state\n'], ['.planning/ROADMAP.md', '# roadmap\n'],
      ['.planning/config.json', '{}\n'], ['src/app.txt', 'app\n'],
    ];
    for (const [rel, text] of base) write(rel, text);
    ids.base = commit('base acp.2', base.map(([rel]) => rel));
    branchWith('feat', ids.base, [digest('feat')]);
    branchWith('beta', ids.base, [digest('beta')]);
    branchWith('gamma', ids.base, [digest('gamma')]);
    branchWith('newb', ids.base, [digest('other')]);
    g('branch', 'legacy', ids.base);
    // dev at acp.3: a new file inside a SHARED dir, a whole new SHARED path, dev's own digest.
    g('checkout', '-q', HOME);
    const dev3 = [
      [VERSION_PATH, '1.11.1-acp.3'], [FRAMEWORK_PATH, stubFramework(3)], ['.claude/get-shit-done/templates/new.md', 'new\n'],
      ['.claude/hooks/gsd-check-update.js', '// hook\n'], digest('dev'),
    ];
    for (const [rel, text] of dev3) write(rel, text);
    ids.dev3 = commit('dev acp.3', dev3.map(([rel]) => rel));
    g('branch', 'newcur', ids.dev3);
    // install --ref (c16-c20): the tag acp2 at acp.2, and a state-A branch at acp.3 to take back to it.
    g('tag', '-a', 'acp2', '-m', 'acp2', ids.base);
    branchWith('down', ids.dev3, [digest('down')]);
    ids.devbad = branchWith('devbad', ids.dev3, [[VERSION_PATH, '1.11.1']]);
    ids.devfail = branchWith('devfail', ids.dev3, [['scripts/framework/check-sizes.mjs', 'process.exit(1);\n']]);
    g('checkout', '-q', HOME);
  } catch (e) {
    setupError = e;
  }

  test('c21', 'S3 nodeRun kills a script that runs over its timeout (a hung check cannot hold install forever)', (expect) => {
    write('hang.mjs', 'setTimeout(() => {}, 20000);\n');
    process.env.ACP_NODERUN_TIMEOUT_MS = '700';
    const t0 = Date.now();
    let r;
    try { r = nodeRun(tmp, path.join(tmp, 'hang.mjs'), []); } finally { delete process.env.ACP_NODERUN_TIMEOUT_MS; fs.rmSync(path.join(tmp, 'hang.mjs'), { force: true }); }
    expect(r.code === -1 && Date.now() - t0 < 10000, `code ${r.code} after ${Date.now() - t0} ms: ${r.text}`);
  });

  // Slash branches and dev's own open plans (c22-c29).
  const slashDigest = (folder, branch, ws = folder) => [`.planning/workstreams/${folder}/STATE.md`,
    `---\n${ws ? `workstream: ${ws}\n` : ''}branch: ${branch}\n---\n`];
  const card = (nn, text = 'card\n') => [[`.planning/phases/900-x/${nn}-PLAN.md`, 'plan\n'], [`.planning/phases/900-x/${nn}-PROGRESS.md`, text]];
  const rel900 = (nn) => `.planning/phases/900-x/${nn}-PROGRESS.md`;
  /** dev = acp.3 plus its own open cards, and a behind lane holding the same cards (as after a merge of dev). */
  const withDevCards = (lane, fn) => {
    const devc = branchWith(`${lane}-devcards`, ids.dev3, [...card('900-01'), ...card('900-02')]);
    g('branch', '-f', HOME, devc);
    try {
      branchWith(lane, ids.base, [digest(lane), ...card('900-01'), ...card('900-02')]);
      fn();
    } finally {
      for (const [rel] of card('900-09')) fs.rmSync(path.join(tmp, rel), { force: true });
      g('checkout', '-q', '-f', 'feat');
      g('branch', '-f', HOME, ids.dev3);
    }
  };

  test('c22', 'a slash branch takes WS_ID from the one digest with its branch: (workstream value, else folder name)', (expect) => {
    branchWith('claude/lane-a', ids.dev3, [slashDigest('a-dir', 'claude/lane-a', 'a-stream'), slashDigest('a-stream', 'other')]);
    let r = run(['status']);
    expect(r.text.includes('WS_ID: a-stream') && r.text.includes('state: A'), `workstream value: ${r.text}`);
    r = run(['install']);
    expect(r.code === 0 && r.text.includes('WS_ID a-stream'), `install: exit ${r.code}: ${tail(r.text)}`);
    branchWith('claude/lane-b', ids.dev3, [slashDigest('b-dir', 'claude/lane-b', null)]);
    r = run(['install']);
    expect(r.code === 0 && r.text.includes('WS_ID b-dir'), `folder name: exit ${r.code}: ${tail(r.text)}`);
    expect(porcelain() === '', 'porcelain not empty');
  });

  test('c23', 'a slash branch with no matching digest: exit 1, the search named', (expect) => {
    branchWith('claude/lane-none', ids.dev3, [slashDigest('near', 'claude/lane-none-2')]);
    const before = head();
    const r = run(['install']);
    expect(r.code === 1 && r.text.includes('has a slash') && r.text.includes('.planning/workstreams/*/STATE.md')
      && r.text.includes('"branch: claude/lane-none"') && r.text.includes('found none'), `exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'HEAD or porcelain changed');
  });

  test('c24', 'a slash branch with two matching digests: exit 1, both named', (expect) => {
    branchWith('claude/lane-two', ids.dev3, [slashDigest('two-a', 'claude/lane-two'), slashDigest('two-b', 'claude/lane-two')]);
    const before = head();
    const r = run(['install']);
    expect(r.code === 1 && r.text.includes('found 2') && r.text.includes('two-a') && r.text.includes('two-b'), `exit ${r.code}: ${tail(r.text)}`);
    expect(head() === before && porcelain() === '', 'HEAD or porcelain changed');
  });

  test('c25', 'the config.json workstream override wins over a matching digest', (expect) => {
    branchWith('claude/lane-ovr', ids.dev3, [slashDigest('matched', 'claude/lane-ovr'), digest('forced'),
      ['.planning/config.json', '{"workstream": "forced"}\n']]);
    const r = run(['status']);
    expect(r.text.includes('WS_ID: forced') && r.text.includes('override') && !r.text.includes('WS_ID: matched'), r.text);
    expect(run(['install']).code === 0, 'install did not exit 0');
  });

  test('c26', "a lane holding only dev's open cards installs; status lists them apart; on dev they still block", (expect) => {
    withDevCards('lane26', () => {
      let r = run(['status']);
      expect(r.text.includes('plans in flight: none') && r.text.includes(`dev's open plans: ${rel900('900-01')}, ${rel900('900-02')}`), r.text);
      const before = head();
      r = run(['install']);
      expect(r.code === 0 && count(before) === '1', `install: exit ${r.code}: ${tail(r.text)}`);
      g('checkout', '-q', HOME);
      r = run(['install', '--ref', 'acp2']);
      expect(r.code === 1 && r.text.includes('in flight') && r.text.includes(rel900('900-01')), `on dev: exit ${r.code}: ${tail(r.text)}`);
    });
  });

  test('c27', "a lane's own card, uncommitted then committed, blocks; only it is listed", (expect) => {
    withDevCards('lane27', () => {
      for (const [rel, text] of card('900-09')) write(rel, text);
      const before = head();
      let r = run(['install']);
      expect(r.code === 1 && r.text.includes('in flight') && r.text.includes(rel900('900-09')) && !r.text.includes(rel900('900-01')),
        `uncommitted: exit ${r.code}: ${tail(r.text)}`);
      expect(head() === before, 'uncommitted: a commit was made');
      const own = commit('own card', card('900-09').map(([rel]) => rel));
      r = run(['install']);
      expect(r.code === 1 && r.text.includes(rel900('900-09')) && !r.text.includes(rel900('900-01')), `committed: exit ${r.code}: ${tail(r.text)}`);
      expect(head() === own, 'committed: a commit was made');
    });
  });

  test('c28', "dev's card changed in the lane, uncommitted then committed, blocks", (expect) => {
    withDevCards('lane28', () => {
      write(rel900('900-02'), 'card, task 2 done here\n');
      let r = run(['install']);
      expect(r.code === 1 && r.text.includes(rel900('900-02')) && !r.text.includes(rel900('900-01')), `uncommitted: exit ${r.code}: ${tail(r.text)}`);
      const own = commit('card moved', [rel900('900-02')]);
      r = run(['install']);
      expect(r.code === 1 && r.text.includes(rel900('900-02')) && !r.text.includes(rel900('900-01')), `committed: exit ${r.code}: ${tail(r.text)}`);
      expect(head() === own, 'committed: a commit was made');
    });
  });

  test('c29', "dev moved its card after the lane took it in: the untouched copy does not block, a changed one does", (expect) => {
    const taken = branchWith('dev29-old', ids.dev3, card('900-02'));
    const moved = branchWith('dev29-new', taken, [[rel900('900-02'), 'card, task 5 done on dev\n']]);
    g('branch', '-f', HOME, moved);
    try {
      branchWith('lane29', taken, [digest('lane29')]);
      let r = run(['install']);
      expect(r.code === 0, `untouched: exit ${r.code}: ${tail(r.text)}`);
      write(rel900('900-02'), 'card, changed in the lane\n');
      commit('card changed here', [rel900('900-02')]);
      r = run(['install']);
      expect(r.code === 1 && r.text.includes(rel900('900-02')), `changed: exit ${r.code}: ${tail(r.text)}`);
    } finally {
      g('checkout', '-q', '-f', 'feat');
      g('branch', '-f', HOME, ids.dev3);
    }
  });

  // The record of the sets whose self-tests passed (c30, c31): acp.45. The stub usage.mjs leaves one line per run.
  const runsFile = path.join(tmp, '.git', 'self-test-runs');
  const runs = () => (fs.existsSync(runsFile) ? fs.readFileSync(runsFile, 'utf8').length : 0);
  const counting = (then) => `process.getBuiltinModule('node:fs').appendFileSync(${JSON.stringify(runsFile)}, 'x');\n${then}`;
  /** dev = acp.3 with this usage --self-test; each lane is behind it and has nothing else open. */
  const withUsage = (id, text, lanes, fn) => {
    const home = branchWith(`dev-${id}`, ids.dev3, [['scripts/framework/usage.mjs', text]]);
    g('branch', '-f', HOME, home);
    try {
      for (const lane of lanes) branchWith(lane, ids.base, [digest(lane)]);
      fn();
    } finally {
      delete process.env.ACP_NODERUN_TIMEOUT_MS;
      g('checkout', '-q', '-f', 'feat');
      g('branch', '-f', HOME, ids.dev3);
    }
  };

  test('c30', 'a set whose self-tests all passed here is not tested again; another set is; the tree check always runs', (expect) => {
    fs.rmSync(runsFile, { force: true });
    withUsage('30', counting('process.exit(0);\n'), ['lane30a', 'lane30b'], () => {
      g('checkout', '-q', 'lane30a');
      let r = run(['install']);
      expect(r.code === 0 && runs() === 1, `first: exit ${r.code}, ${runs()} runs: ${tail(r.text)}`);
      g('checkout', '-q', 'lane30b');
      r = run(['install']);
      expect(r.code === 0 && runs() === 1, `the same set: exit ${r.code}, ${runs()} runs: ${tail(r.text)}`);
      expect(/self-tests: not run again/.test(r.text) && r.text.includes('check check-sizes: exit 0'), `the same set, the words: ${r.text}`);
      expect(read(VERSION_PATH).trim() === '1.11.1-acp.3', 'the same set was not installed');
    });
    withUsage('30n', counting('process.exit(0); // another set\n'), ['lane30c'], () => {
      const r = run(['install']);
      expect(r.code === 0 && runs() === 2, `another set: exit ${r.code}, ${runs()} runs: ${tail(r.text)}`);
    });
  });

  test('c31', 'a self-test over its time is "not proven, try later", never failed; it and a red leave no record', (expect) => {
    fs.rmSync(runsFile, { force: true });
    withUsage('31', counting('if (!process.env.ACP_STUB_QUICK) setTimeout(() => {}, 20000);\n'), ['lane31'], () => {
      const before = head();
      process.env.ACP_NODERUN_TIMEOUT_MS = '1500';
      let r = run(['install']);
      delete process.env.ACP_NODERUN_TIMEOUT_MS;
      expect(r.code === 1 && r.text.includes('not proven, try later') && !/failed|exited/.test(r.text), `over its time: exit ${r.code}: ${r.text}`);
      expect(head() === before && porcelain() === '', 'over its time: HEAD or porcelain changed');
      process.env.ACP_STUB_QUICK = '1';
      fs.rmSync(runsFile, { force: true });
      try { r = run(['install']); } finally { delete process.env.ACP_STUB_QUICK; }
      expect(r.code === 0 && runs() === 1, `the next try: exit ${r.code}, ${runs()} runs: ${tail(r.text)}`);
    });
    fs.rmSync(runsFile, { force: true });
    // 75 is a check's own word for it: the gate test whose jobs the memory guard ended.
    withUsage('31m', counting('process.exit(75);\n'), ['lane31m'], () => {
      const r = run(['install']);
      expect(r.code === 1 && r.text.includes('not proven, try later') && !/failed|exited/.test(r.text), `75: exit ${r.code}: ${tail(r.text)}`);
    });
    fs.rmSync(runsFile, { force: true });
    withUsage('31r', counting('process.exit(1);\n'), ['lane31r'], () => {
      for (const n of [1, 2]) {
        const r = run(['install']);
        expect(r.code === 1 && runs() === n && r.text.includes('exited 1'), `red ${n}: exit ${r.code}, ${runs()} runs: ${tail(r.text)}`);
      }
    });
  });

  let passed = 0;
  let failed = 0;
  const provenBefore = process.env.ACP_PROVEN_FILE;
  process.env.ACP_PROVEN_FILE = path.join(tmp, '.git', 'proven-sets.json');
  try {
    for (const c of cases) {
      const problems = [];
      const expect = (cond, what) => { if (!cond) problems.push(what); };
      try {
        if (setupError) throw setupError;
        c.fn(expect);
      } catch (e) {
        problems.push(`threw: ${String(e.message).split('\n')[0]}`);
      }
      if (problems.length === 0) { passed++; out(`pass ${c.id} ${c.name}`); }
      else { failed++; err(`FAIL ${c.id} ${c.name}: ${problems.join('; ')}`); }
    }
  } finally {
    if (provenBefore === undefined) delete process.env.ACP_PROVEN_FILE;
    else process.env.ACP_PROVEN_FILE = provenBefore;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const gone = !fs.existsSync(tmp);
  if (!gone) err(`FAIL the temp dir ${tmp} was not removed`);
  out(`self-test: ${passed} cases passed, ${failed} failed; the temp dir ${gone ? 'removed' : 'LEFT'}`);
  return failed === 0 && gone ? 0 : 1;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = import.meta.filename ?? '';
if (invoked && (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self)) {
  process.exitCode = main(process.argv.slice(2));
}
