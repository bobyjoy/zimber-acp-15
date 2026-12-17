#!/usr/bin/env node
// plan-tracker.mjs - writes .planning/PLAN-TRACKER.md: every plan of the project across ALL sessions
// (dev, every worktree, the other repositories in .planning/tracker-sources.json) plus the master list's open rows.
// READ-ONLY on every source: only `git -C <path> ...` read commands and file reads. Writes one file: the output.
//
// Usage:  node scripts/framework/plan-tracker.mjs [--out FILE] [--self-test]
//
// Plan status (per phase/plan id, merged across worktrees, the most advanced wins):
//   DONE (merged)        SUMMARY on the repo's main line (main checkout unless repos[].mainRef is set)
//   BUILT, NOT MERGED    SUMMARY only on a lane branch / worktree
//   IN PROGRESS          a PROGRESS card named for the plan, or a phase-level card (one that names no plan) and no SUMMARY
//   PLANNED AND CHECKED  a CHECK file in the phase, no SUMMARY, no card
//   DRAFT                a PLAN only
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { scrub } from './handover.mjs'; // the one key scrub (second review N3): card next steps and titles are copied into a committed file

const ORDER = ['DONE (merged)', 'BUILT, NOT MERGED', 'IN PROGRESS', 'PLANNED AND CHECKED', 'DRAFT'];
const RANK = Object.fromEntries(ORDER.map((s, i) => [s, ORDER.length - i]));
const GIT_MAX = 512 * 1024 * 1024;

// Second review S3: every git child runs with GIT_OPTIONAL_LOCKS=0 (no index refresh, no index.lock in another session's worktree).
const GIT_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' };
// The owner's own worktree is never touched: no git, no file read.
export const SKIP_WORKTREE_RE = /(^|[\\/])acp-lane-501([\\/]|$)/i;
const excluded = (p) => SKIP_WORKTREE_RE.test(path.resolve(p));
function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: GIT_MAX, stdio: ['ignore', 'pipe', 'ignore'], env: GIT_ENV });
}
function gitTry(repo, args) { try { return git(repo, args); } catch { return null; } }
const norm = (p) => p.replace(/\\/g, '/');

export function listWorktrees(repo) {
  if (excluded(repo)) return null;
  const out = gitTry(repo, ['worktree', 'list', '--porcelain']);
  if (out === null) return null;
  const list = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const wt = { path: '', branch: 'detached', head: '' };
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) wt.path = norm(line.slice(9));
      else if (line.startsWith('HEAD ')) wt.head = line.slice(5);
      else if (line.startsWith('branch ')) wt.branch = line.slice(7).replace('refs/heads/', '');
    }
    if (wt.path && !SKIP_WORKTREE_RE.test(wt.path)) list.push(wt);
  }
  return list;
}

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// First sentence of the objective (or frontmatter title), at most 80 characters.
export function planTitle(text) {
  let t = '';
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (fm) { const m = fm[1].match(/^title:\s*(.+)$/m); if (m) t = m[1].replace(/^["']|["']$/g, ''); }
  if (!t) {
    const o = text.match(/<objective>\s*([\s\S]*?)(<\/objective>|$)/);
    if (o) t = o[1].split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' ');
  }
  if (!t) return '';
  const s = t.match(/^(.+?[.!?])(\s|$)/);
  t = (s ? s[1] : t).replace(/\s+/g, ' ').replace(/\|/g, '/');
  t = scrub(t);
  return t.length > 80 ? t.slice(0, 77) + '...' : t;
}

// First 3 lines of the "Next step" section of a card (fallback: its last non-empty line).
export function nextStep(text) {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex((l) => /^#{1,6}\s*next step/i.test(l.trim()) || /^\**next step\**:?/i.test(l.trim()));
  let out = [];
  if (i >= 0) {
    const inline = lines[i].replace(/^#{1,6}\s*/, '').replace(/^\**next step\**:?\s*/i, '').trim();
    if (inline) out.push(inline);
    for (let j = i + 1; j < lines.length && out.length < 3; j++) {
      if (/^#{1,6}\s/.test(lines[j])) break;
      if (lines[j].trim()) out.push(lines[j].trim());
    }
  }
  if (!out.length) { const ne = lines.map((l) => l.trim()).filter(Boolean); if (ne.length) out = [ne[ne.length - 1]]; }
  const s = scrub(out.join(' ')).replace(/\|/g, '/').replace(/\s+/g, ' ');
  return s.length > 220 ? s.slice(0, 217) + '...' : s;
}

const cardDateCache = new Map();
function cardDate(c) {
  // date of the newest commit touching the card; '' = never committed (untracked: live work)
  if (!cardDateCache.has(c.file)) cardDateCache.set(c.file, (gitTry(path.dirname(c.file), ['log', '-1', '--format=%cs', '--', path.basename(c.file)]) || '').trim());
  return cardDateCache.get(c.file);
}

// An explicit mainRef is a local branch name, full ref or full commit ID. No revision
// expressions, implicit remote HEAD, ambiguous short names or fallback to the checkout.
function configuredMain(repo, wts) {
  const ref = repo.mainRef;
  const fail = () => { throw new Error('Invalid, ambiguous or unavailable mainRef for ' + repo.name); };
  if (typeof ref !== 'string' || !ref || ref.startsWith('-') || ref === 'HEAD' ||
      gitTry(repo.path, ['rev-parse', '--show-prefix'])?.trim() !== '') fail();
  const full = ref.startsWith('refs/');
  const branch = full ? ref : 'refs/heads/' + ref;
  const names = new Set(full ? [ref] : [branch, 'refs/' + ref, 'refs/tags/' + ref, 'refs/remotes/' + ref]);
  const matches = (gitTry(repo.path, ['show-ref', '--', ref]) || '').trim().split(/\r?\n/)
    .map((line) => line.split(' '))
    .filter(([, name]) => names.has(name));
  const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(ref);
  if (oid ? matches.length !== 0 : matches.length !== 1 || matches[0][1] !== branch) fail();
  const target = oid ? ref : matches[0][0];
  const commit = gitTry(repo.path, ['rev-parse', '--verify', '--end-of-options', target + '^{commit}'])?.trim();
  if (!commit) fail();
  const main = wts.find((wt) => wt.head === commit && branch === 'refs/heads/' + wt.branch) || null;
  return { commit, main };
}

function scanRepo(repo, since) {
  const wts = listWorktrees(repo.path);
  const pinned = Object.hasOwn(repo, 'mainRef') ? configuredMain(repo, wts || []) : null;
  if (!wts || !wts.length) return { ...repo, unreachable: true };
  const main = pinned ? pinned.main : wts[0];
  const mainRef = pinned ? repo.mainRef : main.branch !== 'detached' ? main.branch : main.head;
  const target = pinned ? pinned.commit : mainRef;
  const head = (gitTry(repo.path, ['rev-parse', '--short=10', target]) || '').trim();
  const merged = new Set();
  const tree = gitTry(repo.path, ['ls-tree', pinned ? '-rz' : '-r', '--name-only', target, '--', '.planning/phases']);
  if (pinned && (!head || tree === null)) throw new Error('Cannot read mainRef for ' + repo.name);
  for (const f of (tree || '').split(pinned ? '\0' : /\r?\n/)) if (f.endsWith('-SUMMARY.md')) merged.add(f);
  const active = new Set(); // phase folders with any commit since `since` (any worktree)
  const unreachableWt = [];
  const plans = new Map(); // key phase|id
  const phases = new Map(); // phase -> {checks:Set, cards:[], places:Set}
  for (const wt of wts) {
    const phasesDir = path.join(wt.path, '.planning', 'phases');
    if (!isDir(wt.path)) { unreachableWt.push(wt.path); continue; }
    const log = gitTry(wt.path, ['log', `--since=${since}`, '--format=', '--name-only', '--', '.planning/phases']) || '';
    for (const f of log.split(/\r?\n/)) { const m = f.match(/^\.planning\/phases\/([^/]+)\//); if (m) active.add(m[1]); }
    if (!isDir(phasesDir)) continue;
    const place = `${wt.branch} @ ${wt.path}`;
    let committed;
    for (const ph of fs.readdirSync(phasesDir)) {
      const dir = path.join(phasesDir, ph);
      if (!isDir(dir)) continue;
      let files; try { files = fs.readdirSync(dir); } catch { continue; }
      const pinfo = phases.get(ph) || { checks: new Set(), cards: [], planIds: new Set() };
      phases.set(ph, pinfo);
      for (const f of files) {
        let m;
        if ((m = f.match(/^(.+?)-(PLAN|SUMMARY)\.md$/)) && !/-(PLAN-CHECK)/.test(f)) {
          const id = m[1];
          const key = `${ph}|${id}`;
          const p = plans.get(key) || { phase: ph, id, hasPlan: false, summaryMerged: false, summaryPlaces: [], places: new Set(), planFile: null, title: '' };
          plans.set(key, p);
          p.places.add(place);
          if (m[2] === 'PLAN') {
            p.hasPlan = true;
            if (!p.planFile || wt === main) { p.planFile = path.join(dir, f); }
            pinfo.planIds.add(id);
          } else {
            const rel = `.planning/phases/${ph}/${f}`;
            if (wt === main && merged.has(rel)) p.summaryMerged = true;
            else {
              p.summaryPlaces.push(place);
              // Only recommend merging a branch that actually contains the SUMMARY.
              // A dirty copy on the target itself is not a source branch.
              if (pinned && wt !== main && wt.branch !== 'detached' && !p.mergeFrom) {
                committed ??= new Set((gitTry(repo.path, ['ls-tree', '-rz', '--name-only', wt.head, '--', '.planning/phases']) || '').split('\0'));
                if (committed.has(rel)) p.mergeFrom = wt.branch;
              }
            }
          }
        } else if ((m = f.match(/^(.+?)-PROGRESS\.md$/)) || (m = f.match(/^PROGRESS\.md$/))) {
          pinfo.cards.push({ id: m[1] || '', file: path.join(dir, f), place, mtime: fs.statSync(path.join(dir, f)).mtimeMs });
        } else if (/CHECK/i.test(f) && f.endsWith('.md')) {
          pinfo.checks.add(f);
        }
      }
    }
  }
  // status per plan
  const rows = [];
  // The selected commit may have no checkout. Its SUMMARYs still count, even
  // when another checkout has only the PLAN or no copy of that phase at all.
  if (pinned) for (const file of merged) {
    const m = file.match(/^\.planning\/phases\/([^/]+)\/([^/]+)-SUMMARY\.md$/);
    if (!m || m[2].includes('-PLAN-CHECK')) continue;
    const [, phase, id] = m;
    plans.delete(phase + '|' + id);
    rows.push({ phase, id, status: 'DONE (merged)', where: [mainRef + ' @ ' + (main?.path || head)], next: '' });
  }
  for (const p of plans.values()) {
    if (!p.hasPlan && !p.summaryMerged && !p.summaryPlaces.length) continue;
    const info = phases.get(p.phase);
    const cardsFor = info.cards.filter((c) => c.id === p.id);
    let phaseCards = info.cards.filter((c) => !c.id || !info.planIds.has(c.id));
    let stale = false; let status; let next = ''; let where = [];
    if (p.summaryMerged) { status = 'DONE (merged)'; where = [`${mainRef} @ ${main.path}`]; }
    else if (p.summaryPlaces.length) {
      status = 'BUILT, NOT MERGED'; where = [...new Set(p.summaryPlaces)];
      const source = where[0].split(' @ ')[0];
      next = pinned && !p.mergeFrom
        ? source === 'detached' ? 'review SUMMARY in detached checkout' : 'review uncommitted SUMMARY on ' + source
        : `merge ${p.mergeFrom || source} into ${mainRef}`;
    } else if (cardsFor.length || phaseCards.some((c) => { const d = cardDate(c); return !d || d >= since; })) {
      // the same card is committed into many worktrees: the main checkout's copy wins, else the newest by file time
      const fresh = phaseCards.filter((c) => { const d = cardDate(c); return !d || d >= since; });
      const onMain = (card) => main && card.place.endsWith(' @ ' + main.path);
      const cand = (cardsFor.length ? cardsFor : fresh).slice().sort((a, b) => onMain(b) - onMain(a) || b.mtime - a.mtime);
      const c = cand[0];
      status = 'IN PROGRESS'; where = [c.place];
      next = nextStep(readText(c.file));
    } else if (info.checks.size) {
      if (phaseCards.length) stale = true; status = 'PLANNED AND CHECKED'; where = [...p.places]; next = 'execute (a plan check exists)'; }
    else { if (phaseCards.length) stale = true; status = 'DRAFT'; where = [...p.places]; next = 'plan check, then execute'; }
    rows.push({ phase: p.phase, id: p.id, status, where, next, planFile: p.planFile, stale });
  }
  return { ...repo, unreachable: false, main, mainRef, pinned: !!pinned, head, rows, active, unreachableWt, worktrees: wts.length };
}

const esc = (s) => String(s || '').replace(/\|/g, '/').replace(/\r?\n/g, ' ');
const whereText = (w) => {
  const short = w.map((x) => x.replace(/^(.*?) @ (.*)$/, (_, b, p) => `${b} @ ${p}`));
  return short.length > 2 ? `${short.slice(0, 2).join('; ')} (+${short.length - 2})` : short.join('; ');
};

export function parseMasterList(text) {
  const steps = [];
  let cur = null;
  let counted = 0;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(/^## (.+)$/);
    if (h) { cur = { name: h[1].trim(), rows: [] }; steps.push(cur); continue; }
    if (!cur || !/^\| M-\d+/.test(line)) continue;
    if (/^(Found already|Duplicates merged)/i.test(cur.name)) continue;
    const cols = line.split('|');
    const status = (cols[cols.length - 2] || '').trim();
    counted++;
    if (/^(DONE|DROPPED|ALREADY FIXED)/i.test(status)) continue;
    cur.rows.push({ id: cols[1].trim(), item: scrub((cols[4] || '').trim()).slice(0, 120), status: scrub(status).slice(0, 100) });
  }
  return { steps: steps.filter((s) => s.rows.length), open: steps.reduce((n, s) => n + s.rows.length, 0), total: counted };
}

export function readLaneState(dir, repoPath, mainRef) {
  if (excluded(dir) || excluded(repoPath)) return [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let j; try { j = JSON.parse(readText(path.join(dir, f)).replace(/^﻿/, '')); } catch { continue; }
    if (!j || !j.lane || j.lane === 'secondpc-trial' || !j.branch) continue;
    let inMain = false;
    try { execFileSync('git', ['-C', repoPath, 'merge-base', '--is-ancestor', j.sentTip, mainRef], { stdio: 'ignore', env: GIT_ENV }); inMain = true; } catch { inMain = false; }
    // Second review S6: the plans the lane's branch really changed (phase|id keys; phase|* for a card naming no plan), from
    // git diff --name-only <main>...<sentTip>; only those get the second-PC tag.
    const changed = new Set();
    for (const f of (gitTry(repoPath, ['diff', '--name-only', `${mainRef}...${j.sentTip}`, '--', '.planning/phases']) || '').split(/\r?\n/)) {
      const m = f.match(/^\.planning\/phases\/([^/]+)\/(.+?)-(PLAN|SUMMARY|PROGRESS)\.md$/);
      if (m) { changed.add(`${m[1]}|${m[2]}`); if (m[3] === 'PROGRESS') changed.add(`${m[1]}|*`); }
      else if ((f.match(/^\.planning\/phases\/([^/]+)\/PROGRESS\.md$/))) changed.add(`${f.split('/')[2]}|*`);
    }
    out.push({ lane: String(j.lane), branch: j.branch, worktree: j.worktree || '', sentAt: j.sentAt || '', sentTip: String(j.sentTip || '').slice(0, 10), inMain, changed });
  }
  return out.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

export function generate({ root, cfgPath, now = new Date() }) {
  if (excluded(root) || excluded(cfgPath)) throw new Error('Excluded tracker source');
  const cfg = JSON.parse(readText(cfgPath) || '{"repos":[],"since":"2026-11-20"}');
  const since = cfg.since || '2026-11-20';
  const repos = [{ name: cfg.selfName || '<PROJECT_NAME> (dev)', path: norm(root) }, ...(cfg.repos || []).map((r) => ({
    name: r.name, path: norm(r.path), ...(Object.hasOwn(r, 'mainRef') ? { mainRef: r.mainRef } : {}),
  }))];
  const results = repos.map((r) => {
    if (!excluded(r.path) && isDir(r.path)) return scanRepo(r, since);
    if (Object.hasOwn(r, 'mainRef')) throw new Error('Cannot verify mainRef for ' + r.name);
    return { ...r, unreachable: true };
  });
  // a SUMMARY merged on any repo's main line makes the same phase/plan DONE everywhere (lanes carry merged copies of dev's phases)
  const globalMerged = new Set();
  const pinnedMerged = new Set();
  for (const [i, r] of results.entries()) if (!r.unreachable) for (const x of r.rows) if (x.status === 'DONE (merged)') {
    const key = `${x.phase}|${x.id}`;
    globalMerged.add(key);
    if (Object.hasOwn(repos[i], 'mainRef')) pinnedMerged.add(key);
  }
  for (const [i, r] of results.entries()) {
    if (r.unreachable) continue;
    for (const x of r.rows) {
      const merged = Object.hasOwn(repos[i], 'mainRef') || x.status === 'BUILT, NOT MERGED' ? globalMerged : pinnedMerged;
      if (merged.has(`${x.phase}|${x.id}`)) { x.status = 'DONE (merged)'; x.next = ''; }
    }
  }
  // each non-DONE plan is listed once: under the repo where it is most advanced (ties: the earlier repo)
  const owner = new Map();
  results.forEach((r, i) => { if (r.unreachable) return; for (const x of r.rows) { if (x.status === 'DONE (merged)') continue; const k = `${x.phase}|${x.id}`; const o = owner.get(k); if (!o || RANK[x.status] > o.rank) owner.set(k, { i, rank: RANK[x.status] }); } });
  const doneKeys = new Set(globalMerged);
  for (const r of results) {
    if (r.unreachable) continue;
    const i = results.indexOf(r);
    r.rows = r.rows.filter((x) => x.status !== 'DONE (merged)' && owner.get(`${x.phase}|${x.id}`).i === i);
    r.staleCardPlans = r.rows.filter((x) => x.stale).length;
  }
  // second PC lanes (read-only: the lane-state json files only)
  const laneDir = cfg.laneStateDir || process.env.PLAN_TRACKER_LANE_DIR || '<HOME>/.claude/second-pc-link/lane-state';
  const main0 = results[0] && !results[0].unreachable ? results[0] : null;
  const lanes = readLaneState(laneDir, main0 ? main0.path : root, main0 ? main0.mainRef : 'dev');
  const laneByBranch = new Map(lanes.filter((l) => !l.inMain).map((l) => [l.branch, l]));
  for (const r of results) {
    if (r.unreachable) continue;
    for (const x of r.rows) {
      const extra = [];
      // only a plan the lane's branch actually changed carries the second-PC tag (a plan merely present in its worktree does not)
      for (const w of x.where) {
        const l = laneByBranch.get(w.split(' @ ')[0]);
        if (l && r === results[0] && (l.changed.has(`${x.phase}|${x.id}`) || (x.status === 'IN PROGRESS' && l.changed.has(`${x.phase}|*`)))) extra.push(`second PC lane ${l.lane} (${l.worktree})`);
      }
      if (extra.length) x.where = [...new Set([...extra, ...x.where])];
    }
  }
  const mlDir = path.join(root, '.planning');
  const mlName = cfg.masterList || fs.readdirSync(mlDir).filter((f) => /^MASTER-LIST-.*\.md$/.test(f)).sort().pop();
  const master = mlName ? parseMasterList(readText(path.join(mlDir, mlName))) : { steps: [], open: 0, total: 0 };
  return { results, master, mlName, since, now, doneKeys, lanes };
}

let FULL = false;
export function render({ results, master, mlName, since, now, doneKeys, lanes = [] }) {
  const L = [];
  L.push('# PLAN TRACKER', '');
  L.push(`Generated ${now.toISOString()} by scripts/framework/plan-tracker.mjs (do not edit by hand; regenerate with \`node scripts/framework/plan-tracker.mjs\`).`);
  L.push('Heads: ' + results.map((r) => `${r.name} ${r.unreachable ? 'NOT REACHABLE' : `${r.mainRef} @ ${r.head}`}`).join('; '), '');
  L.push('## How to read this and where to start', '');
  L.push('Every plan of the project is listed once with its status, where it lives (branch @ worktree) and how to continue it. Statuses: DONE (merged) = its SUMMARY is on the repo\'s main line; BUILT, NOT MERGED = its SUMMARY exists only on a lane branch; IN PROGRESS = a PROGRESS card exists (its "Next step" is copied); PLANNED AND CHECKED = a CHECK file exists, nothing built yet; DRAFT = a PLAN only. Where to start (Codex or any session): take the IN PROGRESS lanes first, in the order listed, then BUILT, NOT MERGED (merge them), then PLANNED AND CHECKED, then the master list\'s open rows in step order (they are work not yet planned). The second PC is a second worker with its own lanes (see "Second PC lanes" below and .planning/SECOND-PC-SECOND-WORKER.md); a plan whose branch is held there says so in "where". The rules are in AGENTS.md, .planning/codex/ACP-FOR-CODEX.md and .planning/BRIEF-RULES.md. Never work in another session\'s worktree without the handover; read the progress card named in "where" before continuing a lane. Phases with no activity since ' + since + ' and fully done are only counted.', '');
  // totals
  L.push('## Totals', '');
  const OPEN = ORDER.slice(1);
  const phasesDone = new Set([...doneKeys].map((k) => k.split('|')[0])).size;
  L.push(`DONE (merged), project-wide, counted once: ${doneKeys.size} plans in ${phasesDone} phases. Below, per repo: only plans not done, each listed under one repo.`, '');
  L.push('| Repo | ' + OPEN.join(' | ') + ' |', '|---|' + OPEN.map(() => '---:').join('|') + '|');
  for (const r of results) {
    if (r.unreachable) { L.push(`| ${r.name} | not reachable |  |  |  |`); continue; }
    const c = Object.fromEntries(ORDER.map((s) => [s, 0]));
    for (const x of r.rows) c[x.status]++;
    L.push(`| ${r.name} | ${OPEN.map((s) => c[s]).join(' | ')} |`);
  }
  L.push(`| Master list, open rows (not yet planned) | ${master.open} of ${master.total} rows |  |  |  |`, '');
  for (const r of results) {
    if (r.unreachable) continue;
    L.push(`## ${r.name}`, '');
    L.push(`Main line: ${r.mainRef} @ ${r.main?.path || r.head + ' (not checked out)'}; ${r.worktrees} worktrees.`, '');
    const listed = r.rows.slice();
    const sortKey = (x) => -RANK[x.status];
    listed.sort((a, b) => sortKey(a) - sortKey(b) || a.phase.localeCompare(b.phase, undefined, { numeric: true }) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    L.push('| phase | plan | title | status | where | next step |', '|---|---|---|---|---|---|');
    // IN PROGRESS: one row per plan. BUILT / PLANNED / DRAFT: one row per phase (its plan ids joined), so no phase is ever hidden;
    // only DRAFT phases are cut (they are the oldest, least certain work).
    // Second review S6: groups list NEWEST first (phases with commits since the cutoff first, then by phase number descending);
    // only DRAFT is cut, and the cut line says how many phases it hides and which they are.
    const CAP_DRAFT = 12; const hidden = {}; const hiddenWhich = {};
    const phaseOrder = (a, b) => ((r.active.has(b[0].phase) ? 1 : 0) - (r.active.has(a[0].phase) ? 1 : 0)) || b[0].phase.localeCompare(a[0].phase, undefined, { numeric: true });
    const rowsOut = [];
    for (const x of listed.filter((y) => y.status === 'IN PROGRESS').slice(0, FULL ? 1e9 : 40)) rowsOut.push({ phase: x.phase, ids: x.id, x });
    const inpHidden = listed.filter((y) => y.status === 'IN PROGRESS').length - rowsOut.length;
    if (inpHidden > 0) hidden['IN PROGRESS plans'] = inpHidden;
    for (const st of ['BUILT, NOT MERGED', 'PLANNED AND CHECKED', 'DRAFT']) {
      const byPh = new Map();
      // Pinned BUILT plans can require different actions in the same phase.
      for (const x of listed.filter((y) => y.status === st)) {
        const key = r.pinned && st === 'BUILT, NOT MERGED' ? x : x.phase;
        if (!byPh.has(key)) byPh.set(key, []);
        byPh.get(key).push(x);
      }
      const groups = [...byPh.values()].sort(phaseOrder);
      const keep = st === 'DRAFT' && !FULL ? groups.slice(0, CAP_DRAFT) : groups;
      if (keep.length < groups.length) {
        hidden['DRAFT phases'] = groups.length - keep.length;
        const rest = groups.slice(CAP_DRAFT).map((g) => g[0].phase);
        hiddenWhich['DRAFT phases'] = `the older ones, ${rest[rest.length - 1]} to ${rest[0]}`;
      }
      for (const g of keep) rowsOut.push({ phase: g[0].phase, ids: g.length > 4 ? `${g.slice(0, 3).map((y) => y.id).join(', ')} (+${g.length - 3})` : g.map((y) => y.id).join(', '), x: g[0] });
    }
    for (const { phase, ids, x } of rowsOut) {
      const title = x.planFile ? planTitle(readText(x.planFile)) : '';
      L.push(`| ${esc(phase)} | ${esc(ids)} | ${esc(title)} | ${x.status} | ${esc(whereText(x.where))} | ${esc(x.next)} |`);
    }
    if (Object.keys(hidden).length) L.push(`| ... | | not shown (run with --all for the full list): ${Object.entries(hidden).map(([k, v]) => `${v} ${k}${hiddenWhich[k] ? ` (${hiddenWhich[k]})` : ''}`).join(', ')} | | | |`);
    if (!listed.length) L.push('| (none) | | | | | |');
    L.push('');
    if (r.staleCardPlans) L.push(`${r.staleCardPlans} plans have a stale phase card (a card naming no plan, last committed before ${since}); they keep their other status.`, '');
  }
  L.push('## Second PC lanes', '', 'Second worker (second PC), one branch per lane; details and commands: .planning/SECOND-PC-SECOND-WORKER.md. Source: the lane-state json files (read only).', '');
  if (lanes.length) {
    L.push('| lane | branch | sent | sent tip | tip in dev | worktree on the second PC |', '|---|---|---|---|---|---|');
    for (const l of lanes) L.push(`| ${l.lane} | ${l.branch} | ${l.sentAt.slice(0, 16).replace('T', ' ')} | ${l.sentTip} | ${l.inMain ? 'yes' : 'NO (work not merged)'} | ${l.worktree} |`);
  } else L.push('No lane-state files found.');
  L.push('');
  L.push(`## Not yet planned: open rows of the master list (${mlName || 'none'})`, '');
  L.push('Order = the list\'s own order; these rows have no plan yet or are waiting.', '');
  for (const s of master.steps) {
    L.push(`### ${s.name} (${s.rows.length} open)`, '');
    for (const w of s.rows.slice(0, FULL ? 1e9 : 70)) L.push(`- ${w.id}: ${esc(w.item)} [${esc(w.status)}]`);
    if (s.rows.length > 70 && !FULL) L.push(`- ... and ${s.rows.length - 70} more`);
    L.push('');
  }
  const nr = [];
  for (const r of results) {
    if (r.unreachable) nr.push(`${r.name}: ${r.path}`);
    else for (const w of r.unreachableWt) nr.push(`${r.name} worktree: ${w}`);
  }
  L.push('## Not reachable', '', nr.length ? nr.map((x) => `- ${x}`).join('\n') : 'None.', '');
  return L.join('\n');
}

// ---------------------------------------------------------------- self-test
function selfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-tracker-'));
  const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const w = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'dev');
  sh(repo, 'config', 'user.email', 't@t'); sh(repo, 'config', 'user.name', 't');
  const P = (phase, id, obj) => w(path.join(repo, '.planning/phases', phase, `${id}-PLAN.md`), `---\nphase: ${phase}\n---\n<objective>\n${obj}\n</objective>\n`);
  P('01-alpha', '01-01', 'Merged work. More text.'); w(path.join(repo, '.planning/phases/01-alpha/01-01-SUMMARY.md'), 's');
  P('01-alpha', '01-02', 'Built on a lane.'); P('01-alpha', '01-03', 'In progress plan.'); P('01-alpha', '01-04', 'Draft plan.');
  P('02-beta', '02-01', 'Checked plan.'); w(path.join(repo, '.planning/phases/02-beta/02-CHECK.md'), 'c');
  for (let n = 80; n <= 93; n++) P(`${n}-draft`, `${n}-01`, `Draft phase ${n}.`);
  P('03-gamma', '03-01', 'Stale card plan.'); w(path.join(repo, '.planning/phases/03-gamma/03-PROGRESS.md'), '## Next step\nold');
  sh(repo, 'add', '-A'); execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: '2019-01-01T00:00:00', GIT_AUTHOR_DATE: '2019-01-01T00:00:00' } });
  const lane = path.join(tmp, 'lane');
  sh(repo, 'worktree', 'add', '-q', '-b', 'lane1', lane);
  w(path.join(lane, '.planning/phases/01-alpha/01-02-SUMMARY.md'), 's');
  sh(lane, 'add', '-A'); sh(lane, 'commit', '-q', '-m', 'lane summary');
  // a lane-only phase (nothing on the main line): two SUMMARYs, one PLAN without SUMMARY, a phase card
  for (const id of ['04-01', '04-02', '04-03']) w(path.join(lane, '.planning/phases/04-laneonly', `${id}-PLAN.md`), `<objective>
Lane plan ${id}.
</objective>
`);
  w(path.join(lane, '.planning/phases/04-laneonly/04-01-SUMMARY.md'), 's'); w(path.join(lane, '.planning/phases/04-laneonly/04-02-SUMMARY.md'), 's');
  sh(lane, 'add', '-A'); sh(lane, 'commit', '-q', '-m', 'lane-only phase');
  w(path.join(lane, '.planning/phases/04-laneonly/04-PROGRESS.md'), '## Next step\nfinish 04-03\n');
  const laneTip = sh(lane, 'rev-parse', 'HEAD').trim();
  const laneDir = path.join(tmp, 'lane-state');
  w(path.join(laneDir, '9.json'), JSON.stringify({ sentAt: '2026-12-11T10:00:00', branch: 'lane1', worktree: 'D:\\X-9', lane: '9', sentTip: laneTip }));
  w(path.join(laneDir, 'secondpc-trial.json'), JSON.stringify({ sentAt: '2026-12-05T10:00:00', branch: 'trial', worktree: 'D:\T', lane: 'secondpc-trial', sentTip: laneTip }));
  w(path.join(lane, '.planning/phases/01-alpha/01-03-PROGRESS.md'), '# card\n## Next step\nrun the end gate\nthen write the SUMMARY\n## Other\nignore\n');
  w(path.join(repo, '.planning/MASTER-LIST-T.md'), '## Step 1. First\n| M-001 | bug | a | Open item one | s | 1 | p | waits |\n| M-002 | bug | a | Done item | s | 1 | p | DONE 2026-12-10 |\n| M-003 | bug | a | Dropped | s | 1 | p | DROPPED |\n## Step 2. Second\n| M-004 | bug | a | Open two | s | 1 | p | ALREADY FIXED x |\n| M-005 | bug | a | Open three | s | 1 | p | in progress |\n## Found already done\n| M-006 | x | a | no | s | 1 | p | waits |\n');
  w(path.join(repo, '.planning/tracker-sources.json'), JSON.stringify({ repos: [{ name: 'Gone', path: path.join(tmp, 'missing') }], since: '2020-01-01', masterList: 'MASTER-LIST-T.md', laneStateDir: laneDir }));
  const data = generate({ root: repo, cfgPath: path.join(repo, '.planning/tracker-sources.json') });
  const st = Object.fromEntries(data.results[0].rows.map((r) => [r.id, r]));
  assert.ok(data.doneKeys.has('01-alpha|01-01') && !st['01-01'], 'DONE counted once, not listed');
  assert.equal(st['01-02'].status, 'BUILT, NOT MERGED');
  assert.match(st['01-02'].where.join(' '), /lane1/);
  assert.equal(st['01-03'].status, 'IN PROGRESS');
  assert.equal(st['01-03'].next, 'run the end gate then write the SUMMARY');
  assert.equal(st['04-01'].status, 'BUILT, NOT MERGED'); assert.equal(st['04-02'].status, 'BUILT, NOT MERGED');
  assert.equal(st['04-03'].status, 'IN PROGRESS'); assert.match(st['04-03'].where.join(' '), /lane1/); assert.equal(st['04-03'].next, 'finish 04-03');
  assert.ok(!data.doneKeys.has('04-laneonly|04-01'), 'a lane-only phase is never DONE');
  assert.equal(st['01-04'].status, 'DRAFT');
  assert.equal(st['03-01'].status, 'DRAFT', 'a stale phase card does not make a plan IN PROGRESS');
  assert.equal(data.results[0].staleCardPlans, 1);
  assert.deepEqual(data.lanes.map((l) => [l.lane, l.inMain]), [['9', false]], 'secondpc-trial skipped; tip not in dev');
  assert.ok(st['01-02'].where[0].startsWith('second PC lane 9 (D:'), st['01-02'].where[0]);
  assert.equal(st['02-01'].status, 'PLANNED AND CHECKED');
  assert.equal(planTitle(readText(st['01-04'].planFile)), 'Draft plan.');
  assert.equal(data.master.open, 2);
  assert.deepEqual(data.master.steps.map((s) => s.rows.map((r) => r.id)), [['M-001'], ['M-005']]);
  assert.equal(data.results[1].unreachable, true);
  const md = render(data);
  // second review N6: the two asserts had unescaped pipes and matched any text; escaped now, with a negative control
  assert.match(md, /\| 04-laneonly \| 04-01, 04-02 \|.*BUILT, NOT MERGED/);
  assert.match(md, /## Second PC lanes[\s\S]*\| 9 \| lane1 \|.*NO/);
  assert.doesNotMatch('nothing-here', /\| 04-laneonly \| 04-01, 04-02 \|.*BUILT, NOT MERGED/);
  assert.doesNotMatch('NO lane1 9', /## Second PC lanes[\s\S]*\| 9 \| lane1 \|.*NO/);
  // S6: drafts newest first with an honest cut line (14 draft phases, 12 shown); the second-PC tag only on plans the lane changed
  const dRows = md.split('\n').filter((l) => /^\| \d\d-draft /.test(l));
  // 16 draft phases, cap 12: the active 01-alpha first, then 93..83 newest first; 82, 81, 80 and 03-gamma are hidden and counted
  assert.equal(dRows.length, 11, 'cap of 12 draft phases (11 numbered ones plus the active 01-alpha)');
  assert.ok(dRows[0].startsWith('| 93-draft ') && dRows[10].startsWith('| 83-draft ') && !dRows.some((l) => /^\| (80|81|82)-draft /.test(l)), dRows[0]);
  assert.match(md, /4 DRAFT phases \(the older ones, 03-gamma to 82-draft\)/);
  assert.ok(!st['01-04'].where.some((x) => x.startsWith('second PC')), 'a plan the second PC lane never changed carries no second-PC tag');
  assert.ok(st['04-03'].where[0].startsWith('second PC lane 9'), 'a plan the lane added does');
  // N3: a key-like string in a card or title is scrubbed
  assert.equal(nextStep('## Next step\nset FAL_KEY=abcdefghijklmnop12 then Authorization: Bearer abcdefghijklmnopqr'), 'set FAL_KEY=[redacted] then Authorization: Bearer [redacted]');
  assert.equal(planTitle('<objective>\nUse OPENAI_API_KEY=sk-abcdefghijklmnopqrst. Done.\n</objective>'), 'Use OPENAI_API_KEY=[redacted]');
  // S3: git children hold no index lock and never touch the owner's 501 worktree
  const own = path.join(tmp, 'acp-lane-501');
  sh(repo, 'worktree', 'add', '-q', '-b', 'lane501', own);
  const idxOf = (wt) => path.resolve(wt, sh(wt, 'rev-parse', '--git-path', 'index').trim());
  const tt = new Date(Date.now() + 5000);
  for (const wt of [lane, own]) fs.utimesSync(path.join(wt, '.planning/phases/01-alpha/01-01-PLAN.md'), tt, tt);
  const idx0 = [lane, own].map((wt) => fs.statSync(idxOf(wt)).mtimeMs);
  const data2 = generate({ root: repo, cfgPath: path.join(repo, '.planning/tracker-sources.json') });
  assert.deepEqual([lane, own].map((wt) => fs.statSync(idxOf(wt)).mtimeMs), idx0, 'no index rewrite');
  assert.ok([lane, own].every((wt) => !fs.existsSync(`${idxOf(wt)}.lock`)), 'no index.lock');
  assert.equal(data2.results[0].worktrees, 2, 'the 501 worktree is not scanned');
  assert.match(md, /## Not reachable[\s\S]*Gone/);
  assert.match(md, /\| 01-alpha \| 01-03 \|.*IN PROGRESS/);
  // N9: the other repo is on a lane, with no checkout containing the main-line SUMMARYs.
  const other = path.join(tmp, 'other');
  fs.mkdirSync(other);
  sh(other, 'init', '-q', '-b', 'topic');
  sh(other, 'config', 'user.email', 't@t'); sh(other, 'config', 'user.name', 't');
  const otherPhase = path.join(other, '.planning/phases/05-other');
  w(path.join(otherPhase, '05-02-SUMMARY.md'), 'lane');
  w(path.join(other, '.planning/phases/01-alpha/01-01-PLAN.md'), 'merged on dev');
  sh(other, 'add', '--', '.planning'); sh(other, 'commit', '-qm', 'topic');
  const mainPath = path.join(tmp, 'stable');
  sh(other, 'worktree', 'add', '-q', '--orphan', '-b', 'stable', mainPath);
  w(path.join(mainPath, '.planning/phases/05-other/05-01-SUMMARY.md'), 'main only');
  w(path.join(mainPath, '.planning/phases/01-alpha/01-04-SUMMARY.md'), 'draft elsewhere');
  sh(mainPath, 'add', '--', '.planning'); sh(mainPath, 'commit', '-qm', 'stable');
  const stable = sh(mainPath, 'rev-parse', 'HEAD').trim();
  const cfgPath = path.join(tmp, 'sources.json');
  const track = (options) => {
    w(cfgPath, JSON.stringify({ repos: [{ name: 'Other', path: other, ...options }], laneStateDir: laneDir }));
    return generate({ root: repo, cfgPath });
  };
  w(path.join(mainPath, '.planning/phases/05-other/05-03-SUMMARY.md'), 'dirty main');
  const mounted = track({ mainRef: 'stable' });
  const mountedMd = render(mounted);
  assert.ok(mountedMd.includes('Main line: stable @ ' + norm(mainPath) + ';'));
  const builtRows = mountedMd.split('\n').filter((s) => s.startsWith('| 05-other |'));
  assert.equal(builtRows.length, 2, builtRows.join('\n'));
  assert.match(builtRows[0], /\| 05-02 \|.*BUILT, NOT MERGED \| topic @ .* \| merge topic into stable \|/);
  assert.match(builtRows[1], /\| 05-03 \|.*BUILT, NOT MERGED \| stable @ .* \| review uncommitted SUMMARY on stable \|/);
  const child = path.join(own, '.planning');
  const stat = fs.statSync;
  let touched = false;
  try {
    fs.statSync = (file, ...args) => {
      if (path.resolve(file) === child) touched = true;
      return stat(file, ...args);
    };
    assert.throws(() => track({ mainRef: 'dev', path: child }), /mainRef/);
  } finally { fs.statSync = stat; }
  assert.deepEqual({
    excludedChildAccess: touched || listWorktrees(child) !== null,
    staleDraft: mounted.results[1].rows.some((r) => r.id === '01-01'),
    dirtyNext: mounted.results[1].rows.find((r) => r.id === '05-03').next,
  }, { excludedChildAccess: false, staleDraft: false, dirtyNext: 'review uncommitted SUMMARY on stable' });
  assert.ok(!mounted.doneKeys.has('05-other|05-03'));
  sh(mainPath, 'switch', '-q', '--orphan', 'unrelated');
  const pinned = track({ mainRef: 'stable' });
  assert.ok(pinned.doneKeys.has('05-other|05-01'));
  assert.ok(pinned.doneKeys.has('01-alpha|01-04'));
  assert.ok(!pinned.results[0].rows.some((r) => r.id === '01-04'));
  assert.equal(pinned.results[1].rows.find((r) => r.id === '05-02').next, 'merge topic into stable');
  assert.ok(render(pinned).includes('Other stable @ ' + stable.slice(0, 10)));
  assert.match(render(pinned), /Main line: stable @ [0-9a-f]+ \(not checked out\);/);
  const unpinned = track({});
  assert.equal(unpinned.results[1].mainRef, 'topic');
  assert.ok(unpinned.doneKeys.has('05-other|05-02') && !unpinned.doneKeys.has('05-other|05-01'));
  assert.ok(track({ mainRef: stable }).doneKeys.has('05-other|05-01'));
  assert.ok(track({ mainRef: 'refs/heads/stable' }).doneKeys.has('05-other|05-01'));
  sh(other, 'tag', 'stable');
  assert.throws(() => track({ mainRef: 'missing' }), /mainRef/);
  assert.throws(() => track({ mainRef: 'stable', path: own }), /mainRef/);
  for (const mainRef of ['stable', '', null, false, '--help', 'topic^{tree}', sh(other, 'rev-parse', 'HEAD^{tree}').trim()]) {
    assert.throws(() => configuredMain({ path: other, mainRef }, []), /mainRef/);
  }
  // read-only: the lane worktree and repo are untouched by the run (status shows only our own test files)
  console.log('plan-tracker self-test: PASS (6 plan statuses, stale card, second PC lanes and tag, master list filter, not reachable, render, newest-first drafts, scrub, no index touch, 501 skipped, configured mainRef and refusal)');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup is best effort */ }
}

// ---------------------------------------------------------------- main
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const args = process.argv.slice(2);
  FULL = args.includes('--all');
  if (args.includes('--self-test')) selfTest();
  else {
    const top = norm(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: path.dirname(self), encoding: 'utf8' }).trim());
    const oi = args.indexOf('--out');
    const out = oi >= 0 ? args[oi + 1] : path.join(top, '.planning', 'PLAN-TRACKER.md');
    const data = generate({ root: top, cfgPath: path.join(top, '.planning', 'tracker-sources.json') });
    fs.writeFileSync(out, render(data));
    console.log(`wrote ${out}`);
    for (const r of data.results) {
      if (r.unreachable) { console.log(`${r.name}: NOT REACHABLE`); continue; }
      const c = Object.fromEntries(ORDER.map((s) => [s, 0]));
      for (const x of r.rows) c[x.status]++;
      console.log(`${r.name}: ${ORDER.slice(1).map((s) => `${s} ${c[s]}`).join(', ')}${r.staleCardPlans ? `; stale phase card: ${r.staleCardPlans}` : ''}`);
    }
    console.log(`DONE (merged), project-wide: ${data.doneKeys.size}`);
    console.log(`master list open rows: ${data.master.open}`);
  }
}
