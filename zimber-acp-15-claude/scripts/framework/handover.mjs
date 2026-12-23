#!/usr/bin/env node
// scripts/framework/handover.mjs — GSD-ACP handover file writer .
//
//   node scripts/framework/handover.mjs --to codex    writes .planning/HANDOVER-TO-CODEX.md   (Claude Code limit reached: Codex continues)
//   node scripts/framework/handover.mjs --to claude   writes .planning/HANDBACK-TO-CLAUDE.md  (Claude Code is back: it takes the work again)
//   [--root DIR]  the repository (default: the current git top level); [--days N] plans added in the last N days count as in flight (default 21)
// The file is generated, holds no secrets (card text is scrubbed of key-like strings) and stays near 200 lines (lists are cut with a
// count). It is READ-ONLY on every worktree: only git -C <path> status/log/diff/ls-tree/rev-parse/worktree list, every git child with
// GIT_OPTIONAL_LOCKS=0 (no index rewrite, no index.lock), and file reads; the owner's acp-lane-501 worktree is skipped entirely
// (no git, no read). The one write is the output file in ROOT/.planning (--out FILE writes there instead and skips the tracker). Nothing here hands anything over by itself: it runs only when the owner or the coordinator says so.
// Node 22 ESM, builtins only. --self-test builds a temp repo and never writes into the real one.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

export const TARGETS = {
  codex: { file: '.planning/HANDOVER-TO-CODEX.md', title: 'Handover to Codex', who: 'Codex becomes the coordinator and developer (plan, check, execute, merge)' },
  claude: { file: '.planning/HANDBACK-TO-CLAUDE.md', title: 'Handback to Claude Code', who: 'Claude Code takes the coordinator and developer role back' },
};
export const MAX_LINES = 200;
export const MASTER_ROWS = 25;
const USAGE = 'usage: node scripts/framework/handover.mjs --to codex|claude [--root DIR] [--days N] [--no-tracker] [--out FILE] | --self-test | --help';
export const laneDirDefault = () => process.env.PLAN_TRACKER_LANE_DIR || '<HOME>/.claude/second-pc-link/lane-state';

/** Second PC lanes from the lane-state json files (read only; the trial lane is skipped). */
export function secondPcLanes(root, laneDir = laneDirDefault()) {
  let files = [];
  try { files = fs.readdirSync(laneDir).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(laneDir, f), 'utf8').replace(/^﻿/, '')); } catch { continue; }
    if (!j || !j.lane || j.lane === 'secondpc-trial' || !j.branch) continue;
    const inDev = git(root, ['merge-base', '--is-ancestor', String(j.sentTip), 'dev']).code === 0;
    out.push({ lane: String(j.lane), branch: j.branch, sentAt: String(j.sentAt || '').slice(0, 16).replace('T', ' '), inDev });
  }
  return out.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}
const HELP = `${USAGE}

--to codex   writes .planning/HANDOVER-TO-CODEX.md; --to claude writes .planning/HANDBACK-TO-CLAUDE.md (under ROOT, default the git top level).
Holds: the time and dev's head; the framework version; every worktree (branch, head, uncommitted tracked file names, its newest
*-PROGRESS.md card with that card's Next step); in-flight plans (a PLAN file added in the last N days without its SUMMARY); the
first ${MASTER_ROWS} master-list rows not marked DONE, DROPPED or ALREADY FIXED; the newest progress block of workstreams/dev/STATE.md; owner-only items; a fixed footer.
Read-only on every worktree (git -C only). Exit 0; 2 on bad usage.`;

// acp.13 second review S3: every git child runs with GIT_OPTIONAL_LOCKS=0 (a plain `git status` in another session's worktree
// rewrites its index and takes index.lock; a session committing at that moment fails). Same as acp.mjs.
function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return { code: r.error ? -1 : r.status, out: (r.stdout ?? '').replace(/\r/g, '') };
}

/** The owner's own worktree is never touched: no git, no file read (second review S3). */
export const SKIP_WORKTREE_RE = /(^|[\\/])acp-lane-501[\\/]?$/i;

/** Scrub anything shaped like a key, token or secret assignment (second review N3: NAME_KEY= names, Bearer, AIza, github_pat_, signkey-). */
export function scrub(s) {
  return s
    .replace(/\b(sk|pk|rk|fal|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}/gi, '[redacted]')
    .replace(/\b(?:github_pat_|signkey-(?:prod|test)-|AIza)[A-Za-z0-9_-]{10,}/g, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .replace(/\b([A-Za-z0-9_]*(?:key|token|secret|password|passwd))\b(\s*[:=]\s*)\S+/gi, '$1$2[redacted]');
}

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const readText = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/\r/g, ''); } catch { return ''; } };

/** { path, branch, head } for each worktree of the repository at root. */
export function worktrees(root) {
  const o = git(root, ['worktree', 'list', '--porcelain']).out;
  const list = [];
  let cur = null;
  for (const l of o.split('\n')) {
    if (l.startsWith('worktree ')) { cur = { path: l.slice(9).trim(), branch: '(detached)', head: '', prunable: false }; list.push(cur); }
    else if (cur && l.startsWith('HEAD ')) cur.head = l.slice(5, 15);
    else if (cur && l.startsWith('branch ')) cur.branch = l.slice(7).replace(/^refs\/heads\//, '');
    else if (cur && l.startsWith('prunable')) cur.prunable = true;
  }
  return list.filter((w) => !SKIP_WORKTREE_RE.test(w.path));
}

/** The Next step lines of a progress card file: { rel, next: [lines] }. */
export function cardNext(f, rel) {
  const lines = readText(f).split('\n');
  const at = lines.findIndex((l) => /^\s*(#+\s*|\*\*|-\s*)?next step/i.test(l));
  let next = [];
  if (at >= 0) {
    const first = lines[at].replace(/^\s*(#+\s*|\*\*|-\s*)?next steps?\**\s*:?\**\s*/i, '').trim();
    if (first) next.push(first);
    for (let i = at + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) if (lines[i].trim()) next.push(lines[i].trim());
  }
  return { rel, next: next.slice(0, 4).map((l) => cut(scrub(l), 160)) };
}

/** Uncommitted entries of a worktree under .planning/phases (tracked changes and new files): porcelain paths; .untracked = the new ones. */
function phaseChanges(wt) {
  const rows = git(wt, ['status', '--porcelain', '--untracked-files=all', '--', '.planning/phases']).out.split('\n').filter(Boolean);
  const clean = (x) => x.slice(3).replace(/^"|"$/g, '');
  const paths = rows.map(clean);
  paths.untracked = rows.filter((x) => x.startsWith('??')).map(clean);
  return paths;
}

/**
 * Second review S5: the lane's OWN card. Only the cards this lane's branch changed since dev (git diff --name-only dev...HEAD) or
 * holds uncommitted count; a card that only came in with a merge of dev is not the lane's. Newest by file time among those.
 * onDev: the worktree is on dev itself (no diff base): only its uncommitted cards count.
 */
export function laneCard(wt, { onDev = false, changes = null } = {}) {
  const files = new Set(changes ?? phaseChanges(wt));
  if (!onDev) for (const f of git(wt, ['diff', '--name-only', 'dev...HEAD', '--', '.planning/phases']).out.split('\n').map((x) => x.trim()).filter(Boolean)) files.add(f);
  let best = null;
  for (const f of files) {
    if (!/-PROGRESS\.md$/.test(f)) continue;
    const abs = path.join(wt, f);
    let m = 0;
    try { m = fs.statSync(abs).mtimeMs; } catch { continue; }
    if (!best || m > best.m) best = { m, abs, rel: f };
  }
  return best ? cardNext(best.abs, best.rel) : null;
}

/**
 * Second review S5: a PLAN is credited to the lane that ADDED it. range/ref: dev scans 'dev' alone; a lane scans 'dev..HEAD'.
 * Existence and SUMMARY are read from the git tree, so no other session's files are read. `untracked`: new uncommitted PLAN
 * files of the worktree, which belong to it as well.
 */
export function inFlight(wt, days, { range = 'dev..HEAD', ref = 'HEAD', untracked = [] } = {}) {
  const o = git(wt, ['log', `--since=${days}.days`, '--diff-filter=A', '--name-only', '--format=', range, '--', '.planning/phases']).out;
  const seen = new Set();
  const tree = new Set(git(wt, ['ls-tree', '-r', '--name-only', ref, '--', '.planning/phases']).out.split('\n').map((x) => x.trim()).filter(Boolean));
  for (const f of o.split('\n').map((x) => x.trim()).filter(Boolean)) {
    if (!/-PLAN\.md$/.test(f) || seen.has(f)) continue;
    if (tree.has(f) && !tree.has(f.replace(/-PLAN\.md$/, '-SUMMARY.md'))) seen.add(f);
  }
  for (const f of untracked) {
    if (/-PLAN\.md$/.test(f) && !seen.has(f) && !exists(path.join(wt, f.replace(/-PLAN\.md$/, '-SUMMARY.md')))) seen.add(f);
  }
  return [...seen].map((f) => f.replace(/^\.planning\/phases\//, ''));
}

export const LANES_REL = '.planning/HANDOVER-TO-CODEX-LANES.md';
const samePlace = (p) => { let r = path.resolve(p); try { r = fs.realpathSync.native(r); } catch { /* as written */ } return process.platform === 'win32' ? r.toLowerCase() : r; };

/**
 * Every worktree of the repository (the main folder included) that holds a lane handover: committed at HEAD and clean, so a
 * staged or later changed file counts for nothing. { file, wt, branch, commit (the file's last change), blob, main }.
 */
export function laneCandidates(repoPath) {
  const out = [];
  for (const w of worktrees(repoPath)) {
    if (!exists(w.path)) continue;
    const blob = git(w.path, ['rev-parse', '--verify', '-q', `HEAD:${LANES_REL}`]);
    if (blob.code !== 0) continue;
    const status = git(w.path, ['status', '--porcelain', '--', LANES_REL]);
    const file = path.resolve(w.path, LANES_REL);
    if (status.code !== 0 || status.out.trim() || !exists(file)) continue;
    const commit = git(w.path, ['log', '-1', '--format=%h', '--abbrev=10', '--', LANES_REL]).out.trim();
    out.push({ file: file.split(path.sep).join('/'), wt: w.path, branch: w.branch, commit, blob: blob.out.trim(), main: samePlace(w.path) === samePlace(repoPath) });
  }
  return out;
}

/**
 * What the lane line says. The main folder's own file hands its lanes over. A sibling's file is only a candidate the owner confirms,
 * and so is every file when two of them differ (the same content in several worktrees counts once, the main folder's first).
 */
function laneWords(repoPath) {
  const found = laneCandidates(repoPath).sort((a, b) => Number(b.main) - Number(a.main));
  const distinct = [...new Map([...found].reverse().map((c) => [c.blob, c])).values()].reverse();
  if (!distinct.length) return 'no lane handover yet: waits for Claude';
  if (distinct.length === 1 && distinct[0].main) return `Codex continues these from the lane handover ${distinct[0].file}`;
  return distinct.map((c) => `a lane handover was found in ${c.file} (${c.branch} ${c.commit}): confirm it with the owner before taking these lanes`).join('; ');
}

/**
 * The worktrees of the OTHER repositories plan-tracker reads (.planning/tracker-sources.json "repos"): branch, head, uncommitted
 * tracked file count, the *-PROGRESS.md cards each holds and the green-stop-*.patch files those cards name. Read-only
 * (git with GIT_OPTIONAL_LOCKS=0 and file reads); these sessions are not Codex's.
 */
export function otherLanes(root) {
  let repos = [];
  try { repos = JSON.parse(readText(path.join(root, '.planning', 'tracker-sources.json')).replace(/^﻿/, '')).repos ?? []; } catch { return []; }
  const out = [];
  for (const r of repos) {
    if (!r || !r.path || !exists(r.path)) continue;
    const lanesLine = laneWords(r.path);
    for (const w of worktrees(r.path)) {
      if (!exists(w.path)) continue;
      const dirty = git(w.path, ['status', '--porcelain', '--untracked-files=no']).out.split('\n').filter(Boolean).length;
      const cards = []; const patches = new Set();
      const base = path.join(w.path, '.planning', 'phases');
      let dirs = [];
      try { dirs = fs.readdirSync(base); } catch { /* no phases folder */ }
      for (const d of dirs) {
        let names = [];
        try { names = fs.readdirSync(path.join(base, d)); } catch { continue; }
        for (const n of names.filter((x) => /-PROGRESS\.md$/.test(x))) {
          cards.push(n);
          for (const m of readText(path.join(base, d, n)).matchAll(/[\w./-]*green-stop-[\w.-]+\.patch/g)) patches.add(m[0]);
        }
      }
      out.push({ repo: r.name ?? path.basename(r.path), path: w.path, branch: w.branch, head: w.head, dirty, cards, patches: [...patches], lanesLine });
    }
  }
  return out;
}

/** Master-list rows (| M-nnn | kind | area | what | source | plans | evidence | status |): { id, kind, area, what, status, text }. */
export function masterRows(root) {
  let name = '';
  try { name = fs.readdirSync(path.join(root, '.planning')).filter((n) => /^MASTER-LIST-.*\.md$/.test(n)).sort().pop() ?? ''; } catch { /* none */ }
  if (!name) return { name: '', rows: [] };
  const rows = [];
  for (const l of readText(path.join(root, '.planning', name)).split('\n')) {
    if (!/^\|\s*M-\d+\s*\|/.test(l)) continue;
    const c = l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((x) => x.trim());
    rows.push({ id: c[0], kind: c[1] ?? '', area: c[2] ?? '', what: c[3] ?? '', status: c[c.length - 1] ?? '', text: l });
  }
  return { name, rows };
}

/** The lines of the newest "progress" block of workstreams/dev/STATE.md (the first ## heading naming progress), heading included. */
export function stateBlock(root, max = 14) {
  const lines = readText(path.join(root, '.planning', 'workstreams', 'dev', 'STATE.md')).split('\n');
  const at = lines.findIndex((l) => /^##\s.*progress/i.test(l));
  if (at < 0) return { heading: '', lines: [], total: 0 };
  const body = [];
  for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) if (lines[i].trim()) body.push(lines[i]);
  return { heading: lines[at].replace(/^##\s*/, ''), lines: body.slice(0, max).map((l) => cut(scrub(l), 200)), total: body.length };
}

/** Master rows whose status says done, dropped or already fixed are not open (same rule as plan-tracker.mjs). */
export const CLOSED_RE = /^(DONE|DROPPED|ALREADY FIXED)/i;
const OWNER_RE = /owner(?:'s)?\s+(?:approval|word|decision|yes|ok|call|go)|owner[- ]only|his word|asks? the owner|ask the owner|owner (?:says|said|asked)|needs? the owner/i;

/** Build the handover text for root; `now` is injected by the self-test. */
/** B3: the two lines a human fills in; the file takes effect only when both are filled and it is committed on dev. */
export const EFFECTIVE_LINE = 'Effective: (time, filled when the owner gives his word)';
export const OWNER_WORD_LINE = "Owner's word: (his words, verbatim)";
export const TAKES_EFFECT_RULE = 'handover: this file takes effect only when BOTH lines "Effective:" and "Owner\'s word:" are filled in by hand and it is committed on dev; until then nothing changes hands';

export function build(root, to, { now = new Date(), days = 21, laneDir = laneDirDefault() } = {}) {
  const t = TARGETS[to];
  const L = [];
  const devHead = git(root, ['rev-parse', '--short=10', 'dev']).out.trim() || '(no dev branch)';
  const devSubject = git(root, ['log', '-1', '--format=%s', 'dev']).out.trim();
  const version = readText(path.join(root, '.claude', 'get-shit-done', 'VERSION')).trim() || 'unknown';
  L.push(`# ${t.title}`, '', EFFECTIVE_LINE, OWNER_WORD_LINE, '', `Generated ${now.toISOString()} by scripts/framework/handover.mjs (read-only; no secrets). ${t.who}.`,
    `- START HERE: .planning/PLAN-TRACKER.md (every plan with its status, where it lives and how to continue it; regenerated by this script unless --no-tracker)`,
    `- dev head: ${devHead} ${cut(scrub(devSubject), 100)}`, `- framework version: ${version}`, '');
  const all = git(root, ['worktree', 'list', '--porcelain']).out.split('\n').filter((l) => l.startsWith('worktree ')).length;
  const wts = worktrees(root);
  const skipped = all - wts.length;
  L.push(`## Worktrees (${wts.length}${skipped > 0 ? `; ${skipped} skipped: the owner's own, never touched` : ''})`);
  // Second review S5: EVERY worktree is listed (only the printed lines are capped); each lane reads its OWN card (the ones its branch
  // changed since dev, or uncommitted) and each in-flight plan goes to the lane that added it (dev: dev's own recent plans).
  const flightAll = [];
  const NEXT_MAX = wts.length > 12 ? 2 : 4;
  for (const w of wts) {
    if (!exists(w.path)) { L.push(`- ${w.path}: ${w.branch} ${w.head} (folder missing${w.prunable ? ', prunable' : ''})`); continue; }
    const dirty = git(w.path, ['status', '--porcelain', '--untracked-files=no']).out.split('\n').filter(Boolean).map((x) => x.slice(3));
    L.push(`- ${w.path}: ${w.branch} ${w.head}; uncommitted tracked: ${dirty.length ? `${dirty.length} (${dirty.slice(0, 4).join(', ')}${dirty.length > 4 ? ', ...' : ''})` : 'none'}`);
    const onDev = w.branch === 'dev';
    const changes = phaseChanges(w.path);
    const card = laneCard(w.path, { onDev, changes });
    if (card) {
      L.push(`  - card ${card.rel}`);
      if (card.next.length) for (const n of card.next.slice(0, NEXT_MAX)) L.push(`    next: ${n}`);
      else L.push('    next: (the card has no "Next step" section)');
    } else L.push('  - card: none of its own (none changed on this branch since dev)');
    const untracked = changes.untracked.filter((f) => /-PLAN\.md$/.test(f));
    const mine = onDev ? inFlight(w.path, days, { range: 'dev', ref: 'dev', untracked }) : inFlight(w.path, days, { range: 'dev..HEAD', ref: 'HEAD', untracked });
    for (const p of mine) flightAll.push({ lane: w.branch, p });
  }
  L.push('');
  const uniq = [...new Map(flightAll.map((x) => [x.p, x])).values()];
  L.push(`## In-flight plans (a PLAN added in the last ${days} days with no SUMMARY, credited to the lane that added it; ${uniq.length})`);
  for (const x of uniq.slice(0, 16)) L.push(`- ${x.p} (lane ${x.lane})`);
  if (uniq.length > 16) L.push(`- ... ${uniq.length - 16} more`);
  if (!uniq.length) L.push('- none');
  L.push('');
  const others = otherLanes(root);
  L.push(`## Other sessions' lanes (${others.length})`);
  for (const o of others) L.push(`- ${o.repo} ${o.path}: ${o.branch} ${o.head}; ${o.lanesLine}; uncommitted tracked: ${o.dirty}; cards: ${o.cards.length ? o.cards.slice(0, 4).join(', ') + (o.cards.length > 4 ? ` (+${o.cards.length - 4})` : '') : 'none'}${o.patches.length ? `; patches named: ${o.patches.slice(0, 3).join(', ')}` : ''}`);
  if (!others.length) L.push('- none (no other repository in .planning/tracker-sources.json is reachable)');
  L.push('');
  const lanes = secondPcLanes(root, laneDir);
  L.push(`## Second PC (a second worker; ${lanes.length} lanes)`);
  for (const l of lanes.slice(0, 8)) L.push(`- lane ${l.lane}: ${l.branch}, sent ${l.sentAt}, ${l.inDev ? 'sent tip in dev' : 'sent tip NOT in dev (work still on the second PC or unmerged)'}`);
  if (!lanes.length) L.push('- no lane-state files found');
  L.push('- how it works and its limits: .planning/SECOND-PC-SECOND-WORKER.md', '');
  const { name, rows } = masterRows(root);
  const open = rows.filter((r) => !CLOSED_RE.test(r.status));
  L.push(`## Master list: first ${Math.min(MASTER_ROWS, open.length)} of ${open.length} open rows (${name || 'no master list'}, in the owner's order)`);
  for (const r of open.slice(0, MASTER_ROWS)) L.push(`- ${r.id} [${r.kind}/${r.area}] ${cut(scrub(r.what), 110)} -- ${cut(scrub(r.status), 40)}`);
  L.push('');
  const st = stateBlock(root);
  L.push(`## STATE.md newest progress block${st.heading ? ` (${cut(st.heading, 80)})` : ''}`);
  for (const l of st.lines) L.push(l);
  if (st.total > st.lines.length) L.push(`- ... ${st.total - st.lines.length} more lines in .planning/workstreams/dev/STATE.md`);
  if (!st.lines.length) L.push('- (no progress block found)');
  L.push('');
  const ownerRows = open.filter((r) => OWNER_RE.test(r.text) || OWNER_RE.test(r.status));
  L.push(`## Owner-only items (open rows that need his approval or word; ${ownerRows.length})`);
  for (const r of ownerRows.slice(0, 12)) L.push(`- ${r.id} ${cut(scrub(r.what), 110)}`);
  if (ownerRows.length > 12) L.push(`- ... ${ownerRows.length - 12} more`);
  if (!ownerRows.length) L.push('- none found');
  L.push('', '## Read next',
    '- AGENTS.md (the rules for Codex), .planning/codex/ACP-FOR-CODEX.md (the runbook for each role), .planning/BRIEF-RULES.md (how to write a brief).',
    '- Money, deploys, pushes and data writes still need the owner\'s word; the balances rule and the prompt rules apply as written there.', '');
  const text = L.join('\n');
  return L.length > MAX_LINES ? `${L.slice(0, MAX_LINES - 1).join('\n')}\n... (cut at ${MAX_LINES} lines)\n` : `${text}\n`;
}

export function main(argv, { out = console.log, err = console.error, cwd = process.cwd(), now } = {}) {
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  let to = null;
  let root = null;
  let days = 21;
  let noTracker = false;
  let outFile = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--no-tracker') { noTracker = true; continue; }
    if (a === '--to' || a === '--root' || a === '--days' || a === '--out') {
      if (v === undefined || v.startsWith('--')) { err(`handover: ${a} needs a value`); return 2; }
      i++;
      if (a === '--out') outFile = v;
      else if (a === '--to') to = v;
      else if (a === '--root') root = v;
      else { if (!/^\d+$/.test(v) || Number(v) < 1) { err(`handover: --days ${v} is not a number of days`); return 2; } days = Number(v); }
    } else { err(`handover: unknown argument ${a}`); err(USAGE); return 2; }
  }
  if (outFile) noTracker = true; // second review S4: --out is the test/check mode and never rewrites the tracked PLAN-TRACKER.md
  if (!to || !TARGETS[to]) { err(`handover: --to must be codex or claude`); err(USAGE); return 2; }
  if (!root) {
    const top = git(cwd, ['rev-parse', '--show-toplevel']);
    if (top.code !== 0) { err('handover: not inside a git repository (use --root DIR)'); return 2; }
    root = top.out.trim();
  }
  if (!exists(path.join(root, '.planning'))) { err(`handover: ${root} has no .planning folder`); return 2; }
  const trackerScript = path.join(root, 'scripts', 'framework', 'plan-tracker.mjs');
  if (!noTracker && exists(trackerScript)) {
    const r = spawnSync(process.execPath, [trackerScript], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) err(`handover: plan-tracker.mjs failed (exit ${r.status}); PLAN-TRACKER.md may be old`);
    else out('handover: regenerated .planning/PLAN-TRACKER.md');
  }
  const text = build(root, to, { days, now });
  // --out FILE writes there instead (tests and checks use it; the default write into ROOT/.planning is only for an explicit real run)
  const file = outFile ? path.resolve(outFile) : path.join(root, TARGETS[to].file);
  fs.writeFileSync(file, text);
  out(`handover: wrote ${outFile ? file : TARGETS[to].file} (${text.split('\n').length - 1} lines)`);
  out(TAKES_EFFECT_RULE);
  return 0;
}

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'handover-'));
  const failures = [];
  let passed = 0;
  const expect = (label, cond, detail = '') => {
    if (cond) { passed++; out(`pass ${label}`); } else { failures.push(label); err(`FAIL ${label} ${detail}`); }
  };
  const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true });
  const g = (cwd, ...a) => { const r = run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], cwd); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  const wr = (base, rel, text) => { const p = path.join(base, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
  try {
    const repo = path.join(tmp, 'repo');
    const lane = path.join(tmp, 'lane');
    fs.mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'dev', '.');
    wr(repo, '.claude/get-shit-done/VERSION', '9.9.9-test\n');
    wr(repo, '.planning/MASTER-LIST-2026-12-10.md', ['# list', '| id | kind | area | what | source | plans | evidence | status |', '|---|---|---|---|---|---|---|---|',
      '| M-001 | ops | fw | Done thing | td/x | 0 | none | DONE 2026-12-10 |',
      '| M-098 | ops | fw | Dropped thing | td/x | 0 | none | DROPPED by the owner |',
      '| M-099 | ops | fw | Fixed thing | td/x | 0 | none | ALREADY FIXED in 600 |',
      ...Array.from({ length: 30 }, (_, i) => `| M-${String(i + 2).padStart(3, '0')} | bug | ui | Open item ${i + 2}${i === 4 ? ' needs the owner\'s approval first' : ''} | td/y | 1 | none | open |`)].join('\n') + '\n');
    wr(repo, '.planning/workstreams/dev/STATE.md', ['# state', '', '## 2026-12-11 progress (newest first)', '- first line api_key=sk-abcdefghijklmnop12345 here', '- second line', '', '## Older', '- old'].join('\n') + '\n');
    wr(repo, 'AGENTS.md', 'x\n');
    wr(repo, '.planning/phases/600-dev/600-01-PLAN.md', 'dev plan\n');
    wr(repo, '.planning/phases/600-dev/600-PROGRESS.md', '# dev card\n## Next step\nDEV-CARD-TEXT\n');
    wr(repo, 'scripts/framework/plan-tracker.mjs', "import fs from 'node:fs'; fs.writeFileSync('.planning/PLAN-TRACKER.md', 'stub');\n");
    g(repo, 'add', '-A');
    g(repo, 'commit', '-q', '-m', 'base');
    g(repo, 'worktree', 'add', '-q', '-b', 'lane-a', lane);
    const laneB = path.join(tmp, 'lane-b');
    g(repo, 'worktree', 'add', '-q', '-b', 'lane-b', laneB);
    const own501 = path.join(tmp, 'acp-lane-501');
    g(repo, 'worktree', 'add', '-q', '-b', 'lane-501', own501);
    // the dev card came into every lane with a merge of dev and its copy is the NEWEST file by time (the real-run failure of the second review)
    const future = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(lane, '.planning/phases/600-dev/600-PROGRESS.md'), future, future);
    fs.utimesSync(path.join(laneB, '.planning/phases/600-dev/600-PROGRESS.md'), future, future);
    wr(lane, '.planning/phases/700-demo/700-01-PLAN.md', 'plan\n');
    wr(lane, '.planning/phases/700-demo/700-02-PLAN.md', 'plan\n');
    wr(lane, '.planning/phases/700-demo/700-02-SUMMARY.md', 'done\n');
    wr(lane, '.planning/phases/700-demo/700-01-PROGRESS.md', ['# card', '## Done', '- a', '## Next step', 'Run the gates', 'then commit; token: abcdef123456 stays secret', '## Later', '- no'].join('\n') + '\n');
    g(lane, 'add', '-A');
    g(lane, 'commit', '-q', '-m', 'lane work');
    wr(lane, '.planning/phases/700-demo/700-02-SUMMARY.md', 'done changed\n');
    g(lane, 'add', '.planning/phases/700-demo/700-02-SUMMARY.md');
    const beforeStatus = g(lane, 'status', '--porcelain');
    // a second temp root: another repository (as plan-tracker reads from tracker-sources.json) with a worktree, a card naming a patch, one dirty file
    const repo2 = path.join(tmp, 'repo2');
    fs.mkdirSync(repo2);
    g(repo2, 'init', '-q', '-b', 'main2', '.');
    wr(repo2, 'a.txt', 'a\n');
    wr(repo2, '.planning/phases/9326-x/9326-05c-PROGRESS.md', '# card\nNext step: apply .deploy-temp/x/green-stop-1.patch then merge\n');
    g(repo2, 'add', '-A');
    g(repo2, 'commit', '-q', '-m', 'o');
    const lane2 = path.join(tmp, 'lane2');
    g(repo2, 'worktree', 'add', '-q', '-b', 'eng', lane2);
    wr(lane2, 'a.txt', 'changed\n');
    const repo3 = path.join(tmp, 'repo3');
    fs.mkdirSync(repo3);
    g(repo3, 'init', '-q', '-b', 'main3', '.');
    wr(repo3, '.planning/HANDOVER-TO-CODEX-LANES.md', 'lanes\n');
    g(repo3, 'add', '-A');
    g(repo3, 'commit', '-q', '-m', 'lanes');
    wr(repo, '.planning/tracker-sources.json', JSON.stringify({ repos: [{ name: 'Other', path: repo2 }, { name: 'Handed', path: repo3 }] }));
    const laneDir = path.join(tmp, 'lane-state');
    process.env.PLAN_TRACKER_LANE_DIR = laneDir;
    wr(tmp, 'lane-state/5.json', JSON.stringify({ sentAt: '2026-12-11T10:00:00', branch: 'lane-a', worktree: 'D:\X', lane: '5', sentTip: g(lane, 'rev-parse', 'HEAD').trim() }));
    wr(tmp, 'lane-state/secondpc-trial.json', JSON.stringify({ sentAt: '2026-12-05T10:00:00', branch: 'trial', lane: 'secondpc-trial', sentTip: 'x' }));
    const rc = main(['--to', 'codex', '--root', repo, '--no-tracker'], { out: () => {}, err: (s) => err(s), now: new Date('2026-12-11T10:00:00Z') });
    const file = path.join(repo, '.planning', 'HANDOVER-TO-CODEX.md');
    const text = exists(file) ? fs.readFileSync(file, 'utf8') : '';
    expect('h1 --to codex writes .planning/HANDOVER-TO-CODEX.md, exit 0', rc === 0 && text.startsWith('# Handover to Codex'));
    expect('h2 time, dev head, version', text.includes('2026-12-11T10:00:00.000Z') && /dev head: [0-9a-f]{10} base/.test(text) && text.includes('framework version: 9.9.9-test'), text.slice(0, 300));
    expect('h3 both worktrees with branch and head; the lane shows its uncommitted tracked name only', text.includes('Worktrees (3; 1 skipped') && text.includes(': dev ') && text.includes(': lane-a ') &&
      /lane-a [0-9a-f]{10}; uncommitted tracked: 1 \(.*700-02-SUMMARY\.md\)/.test(text), text);
    expect('h4 the newest card path with its Next step copied (and scrubbed), not the later section', text.includes('card .planning/phases/700-demo/700-01-PROGRESS.md') &&
      text.includes('next: Run the gates') && text.includes('next: then commit; token: [redacted]') && !text.includes('abcdef123456') && !text.includes('- no'));
    expect('h5 in-flight: the plan without a SUMMARY only', text.includes('700-demo/700-01-PLAN.md (lane lane-a)') && !text.includes('700-02-PLAN.md'));
    expect('h19 S5 a lane shows its OWN card (not the newer merged dev card); a lane with none says so; the dev plan goes to dev, not to a lane', !text.includes('600-dev/600-PROGRESS') && !text.includes('DEV-CARD-TEXT') &&
      /lane-b [0-9a-f]{10}; uncommitted tracked: none\n  - card: none of its own/.test(text) && text.includes('600-dev/600-01-PLAN.md (lane dev)') && !text.includes('600-01-PLAN.md (lane lane-'), text);
    expect('h20 S5 every worktree is listed (no cap of 14), the owner\'s 501 worktree is not', !text.includes('acp-lane-501') && (text.match(/^- .*: (dev|lane-a|lane-b) [0-9a-f]{10};/gm) || []).length === 3);
    expect('h27 other repositories: a section lists each worktree with branch, head, uncommitted count, cards and the named patch; read-only',
      text.includes("## Other sessions' lanes (3)") && text.includes('no lane handover yet: waits for Claude') && /Other .*lane2: eng [0-9a-f]{10}; [^;]*; uncommitted tracked: 1; cards: 9326-05c-PROGRESS\.md; patches named: .*green-stop-1\.patch/.test(text) &&
      /Other .*repo2: main2 [0-9a-f]{10}; uncommitted tracked: none|uncommitted tracked: 0/.test(text) && g(lane2, 'status', '--porcelain') === ' M a.txt\n', text);
    expect('h28 a repository with a committed .planning/HANDOVER-TO-CODEX-LANES.md: "Codex continues these from the lane handover <path>"; one without: "no lane handover yet: waits for Claude"',
      /Handed .*repo3: main3 [0-9a-f]{10}; Codex continues these from the lane handover \S*repo3\/\.planning\/HANDOVER-TO-CODEX-LANES\.md;/.test(text) && /Other .*repo2: main2 [0-9a-f]{10}; no lane handover yet: waits for Claude;/.test(text), text);
    expect('h21 S5 master rows marked DROPPED or ALREADY FIXED are not shown as open', !text.includes('M-098 [') && !text.includes('M-099 ['));
    const leaks = ['FAL_KEY=abcdefghijklmnop', 'OPENAI_API_KEY=sk-proj-abcdefghijkl', 'SUPABASE_SERVICE_ROLE_KEY: abcdef1234567890', 'Authorization: Bearer abcdefghij1234567890', 'AIzaSyA1234567890abcdefgh', 'github_pat_11AAAAAAAAAAAAAAAA', 'signkey-prod-0123456789abcdef'];
    expect('h22 N3 scrub catches NAME_KEY= names, Bearer tokens, AIza, github_pat_, signkey-', leaks.every((x) => !/abcdefghij|1234567890|11AAAA|0123456789abcdef/.test(scrub(x))), leaks.map(scrub).join(' | '));
    expect('h6 master list: DONE row left out, the first 25 open rows, a count of all open', !text.includes('M-001 [') && text.includes('first 25 of 30 open rows') && text.includes('M-026 [') && !text.includes('M-027 ['));
    expect('h7 STATE block copied and scrubbed; the older block left out', text.includes('second line') && text.includes('api_key=[redacted]') && !text.includes('sk-abcdefghijklmnop') && !text.includes('- old'));
    expect('h8 owner-only item found', /## Owner-only items.*; 1\)/.test(text) && text.includes('M-006 Open item 6'));
    expect('h9 the fixed footer', text.includes('AGENTS.md') && text.includes('.planning/codex/ACP-FOR-CODEX.md') && text.includes('.planning/BRIEF-RULES.md'));
    expect('h15 first line points to PLAN-TRACKER.md; Second PC block lists lane 5 not in dev, skips the trial, points to SECOND-PC-SECOND-WORKER.md', /START HERE: \.planning\/PLAN-TRACKER\.md/.test(text.split('\n').slice(0, 8).join('\n')) && text.includes('## Second PC (a second worker; 1 lanes)') && text.includes('lane 5: lane-a') && text.includes('NOT in dev') && !text.includes('secondpc-trial') && text.includes('.planning/SECOND-PC-SECOND-WORKER.md'), text.slice(0, 600));
    expect('h17 B3 the file starts with the two empty lines to fill by hand (Effective, Owner\'s word), right under the title',
      text.split('\n').slice(0, 4).join('\n') === `# Handover to Codex\n\n${EFFECTIVE_LINE}\n${OWNER_WORD_LINE}`, text.slice(0, 200));
    const said = [];
    main(['--to', 'codex', '--root', repo, '--no-tracker', '--out', path.join(tmp, 'say.md')], { out: (l) => said.push(l), err: () => {}, now: new Date('2026-12-11T10:00:00Z') });
    expect('h18 B3 stdout prints the rule: effective only when both lines are filled and committed on dev', said.includes(TAKES_EFFECT_RULE) && TAKES_EFFECT_RULE.includes('committed on dev'), said.join(' | '));
    const outTo = path.join(tmp, 'elsewhere.md');
    const rc3 = main(['--to', 'codex', '--root', repo, '--no-tracker', '--out', outTo], { out: () => {}, err: () => {}, now: new Date('2026-12-11T10:00:00Z') });
    expect('h16 --out writes only the named file (own root file left as it was)', rc3 === 0 && exists(outTo) && readText(outTo) === text);
    expect('h10 under about 200 lines', text.split('\n').length <= MAX_LINES + 1, String(text.split('\n').length));
    expect('h11 the lane worktree is untouched (same porcelain, no new file in it)', g(lane, 'status', '--porcelain') === beforeStatus && !exists(path.join(lane, '.planning', 'HANDOVER-TO-CODEX.md')));
    // S3: no index rewrite and no index.lock in any other worktree, and the owner's 501 worktree is not touched at all
    const idxOf = (wt) => path.resolve(wt, g(wt, 'rev-parse', '--git-path', 'index').trim());
    for (const wt of [lane, own501]) { wr(wt, 'f1.txt', 'one\n'); g(wt, 'add', 'f1.txt'); g(wt, 'commit', '-q', '-m', 'f1'); }
    const touchAll = () => { const t = new Date(Date.now() + 5000); for (const wt of [lane, own501]) fs.utimesSync(path.join(wt, 'f1.txt'), t, t); };
    touchAll();
    const mt = () => [lane, own501].map((wt) => fs.statSync(idxOf(wt)).mtimeMs);
    const before = mt();
    main(['--to', 'codex', '--root', repo, '--no-tracker', '--out', path.join(tmp, 'locks.md')], { out: () => {}, err: () => {}, now: new Date('2026-12-11T10:00:00Z') });
    const lockFree = [lane, own501].every((wt) => !exists(`${idxOf(wt)}.lock`));
    expect('h23 S3 a run leaves every other worktree index untouched (mtime) and takes no index.lock; the 501 worktree is skipped', before.join() === mt().join() && lockFree, `${before} vs ${mt()}`);
    g(lane, 'status', '--porcelain', '--untracked-files=no'); // control: a plain git status DOES rewrite the index, so h23 can see the difference
    expect('h24 S3 control: a plain git status in the lane rewrites its index (the test can see it)', fs.statSync(idxOf(lane)).mtimeMs !== before[0], String(before[0]));
    const trackerOut = path.join(repo, '.planning', 'PLAN-TRACKER.md');
    main(['--to', 'codex', '--root', repo, '--out', path.join(tmp, 'notracker.md')], { out: () => {}, err: () => {}, now: new Date('2026-12-11T10:00:00Z') });
    expect('h25 S4 --out implies --no-tracker: the tracked PLAN-TRACKER.md is not written', !exists(trackerOut));
    const rc2 = main(['--to', 'claude', '--root', repo], { out: () => {}, err: () => {}, now: new Date('2026-12-12T10:00:00Z') });
    expect('h26 S4 without --out the tracker is still regenerated', exists(trackerOut));
    expect('h12 --to claude writes .planning/HANDBACK-TO-CLAUDE.md (with the two empty lines under the title)', rc2 === 0 && /^# Handback to Claude Code\n\nEffective: \(time, filled when the owner gives his word\)\nOwner's word: \(his words, verbatim\)\n/.test(readText(path.join(repo, '.planning', 'HANDBACK-TO-CLAUDE.md'))));
    const quiet = [];
    expect('h13 bad usage: no --to, a wrong --to, an unknown flag, a missing root: exit 2', [[], ['--to', 'x'], ['--bogus'], ['--to', 'codex', '--root', path.join(tmp, 'nope')]]
      .every((a) => main(a, { out: () => {}, err: (s) => quiet.push(s), cwd: tmp }) === 2));
    // a long open list is cut at the cap
    const big = Array.from({ length: 40 }, (_, i) => `| M-${String(i + 100)} | bug | ui | Owner approval item ${i} | td | 1 | none | open |`);
    wr(repo, '.planning/MASTER-LIST-2026-12-11.md', ['| M-000 | a | b | c | d | 0 | e | open |', ...big].join('\n') + '\n');
    const t2 = build(repo, 'codex', { now: new Date('2026-12-11T10:00:00Z') });
    expect('h14 owner items cut with a count', t2.includes('... 28 more') && t2.split('\n').length <= MAX_LINES + 1);
    // The lane handover is looked for in every worktree of another repository, and only a clean commit counts
    const LANES = '.planning/HANDOVER-TO-CODEX-LANES.md';
    const none = 'no lane handover yet: waits for Claude';
    const confirm = (wt, branch) => `a lane handover was found in ${wt}/${LANES} (${branch} ${g(wt, 'log', '-1', '--format=%h', '--abbrev=10', '--', LANES).trim()}): confirm it with the owner before taking these lanes`;
    // one repository per leg: the main folder on m and one sibling per name; `say` answers each worktree's whole line, as printed
    const laneRepo = (id, names) => {
      const dir = path.join(tmp, id);
      fs.mkdirSync(dir);
      g(dir, 'init', '-q', '-b', 'm', '.');
      wr(dir, 'a.txt', 'a\n');
      g(dir, 'add', '-A');
      g(dir, 'commit', '-q', '-m', 'o');
      const top = (d) => g(d, 'rev-parse', '--show-toplevel').trim();
      const wts = [top(dir), ...names.map((n) => { const d = path.join(tmp, `${id}-${n}`); g(dir, 'worktree', 'add', '-q', '-b', n, d); return top(d); })];
      return wts;
    };
    const commit = (wt, body) => { wr(wt, LANES, body); g(wt, 'add', LANES); g(wt, 'commit', '-q', '-m', 'lanes'); };
    const say = (main) => {
      const at = path.join(tmp, 'w-root');
      wr(at, '.planning/tracker-sources.json', JSON.stringify({ repos: [{ name: 'W', path: main }] }));
      return build(at, 'codex', { now: new Date('2026-12-11T10:00:00Z'), laneDir: path.join(tmp, 'none') }).split('\n').filter((l) => l.startsWith('- W '));
    };
    const row = (wt, branch, words, dirty = 0) => `- W ${wt}: ${branch} ${g(wt, 'rev-parse', 'HEAD').slice(0, 10)}; ${words}; uncommitted tracked: ${dirty}; cards: none`;
    const same = (got, want) => [got.join('\n') === want.join('\n'), `\n got ${got.join('\n     ')}\n want ${want.join('\n      ')}`];

    const [m1, s1, s1b] = laneRepo('w1', ['s', 't']);
    commit(s1, 'lanes of s\n');
    const one = confirm(s1, 's');
    expect('w1 one committed sibling: every line names it as a candidate to confirm', ...same(say(m1), [row(m1, 'm', one), row(s1, 's', one), row(s1b, 't', one)]));
    g(s1b, 'merge', '-q', '--ff-only', 's');
    expect('w1b the same file in two worktrees is named once', ...same(say(m1), [row(m1, 'm', one), row(s1, 's', one), row(s1b, 't', one)]));

    const [m2, s2, t2b] = laneRepo('w2', ['s', 't']);
    commit(s2, 'lanes of s\n');
    commit(t2b, 'lanes of t\n');
    const two = `${confirm(s2, 's')}; ${confirm(t2b, 't')}`;
    expect('w2 two different siblings: both named, none granted', ...same(say(m2), [row(m2, 'm', two), row(s2, 's', two), row(t2b, 't', two)]));
    commit(m2, 'lanes of the main folder\n');
    const three = `${confirm(m2, 'm')}; ${two}`;
    expect('w2b the main folder\'s file and two others differ: all three named, the main folder\'s is not granted either', ...same(say(m2), [row(m2, 'm', three), row(s2, 's', three), row(t2b, 't', three)]));

    const [m3, s3] = laneRepo('w3', ['s']);
    for (const wt of [m3, s3]) { wr(wt, LANES, 'staged\n'); g(wt, 'add', LANES); }
    expect('w3 staged only: not found', ...same(say(m3), [row(m3, 'm', none, 1), row(s3, 's', none, 1)]));

    const [m4, s4] = laneRepo('w4', ['s']);
    for (const wt of [m4, s4]) { commit(wt, `lanes of ${wt}\n`); wr(wt, LANES, 'changed after the commit\n'); }
    expect('w4 committed, then changed: not found', ...same(say(m4), [row(m4, 'm', none, 1), row(s4, 's', none, 1)]));

    const [m5, s5] = laneRepo('w5', ['s']);
    commit(m5, 'lanes\n');
    const own = `Codex continues these from the lane handover ${path.resolve(m5, LANES).split(path.sep).join('/')}`;
    expect('w5 the main folder\'s committed file alone: today\'s line, byte for byte', ...same(say(m5), [row(m5, 'm', own), row(s5, 's', own)]));

    const [m6, s6] = laneRepo('w6', ['s']);
    expect('w6 none anywhere: today\'s line, byte for byte', ...same(say(m6), [row(m6, 'm', none), row(s6, 's', none)]));
  } finally {
    try { g(path.join(tmp, 'repo'), 'worktree', 'remove', '--force', path.join(tmp, 'lane')); } catch { /* removed with the temp folder */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const gone = !fs.existsSync(tmp);
  out(`self-test: ${passed} cases passed, ${failures.length} failed; the temp dir ${gone ? 'removed' : `left at ${tmp}`}`);
  return failures.length === 0 && gone ? 0 : 1;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = import.meta.filename ?? '';
if (invoked && (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self)) {
  process.exitCode = main(process.argv.slice(2));
}
