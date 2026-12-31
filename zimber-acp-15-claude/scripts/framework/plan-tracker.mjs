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
// Next step: "hold: <reason>" when the lane card, the plan's newest CHECK verdict or its own card holds it; "plan check,
// then execute" when no CHECK verdict reviewed the plan's last commit; "ambiguous: <branches>" when several branches
// carry a SUMMARY, none inherited it at its creation (reflog) and none contains the others' tips; a lane card's current
// branch leads "where" with its tip read from git. Per-worktree git reads run side by side; no git call per card.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { scrub } from './handover.mjs'; // the one key scrub (second review N3): card next steps and titles are copied into a committed file

/** The plan ids a file name stands for: a joint summary (759-07-08) counts for each plan it names; a closed plan counts nowhere (acp.65). */
export function plansOf(name, closed = []) {
  const m = /^(\d+)((?:-\d{2}[a-z]?){2,})$/.exec(name);
  return (m ? m[2].slice(1).split('-').map((n) => `${m[1]}-${n}`) : [name]).filter((id) => !closed.includes(id));
}

const ORDER = ['DONE (merged)', 'IN TRACK', 'BUILT, NOT MERGED', 'IN PROGRESS', 'PLANNED AND CHECKED', 'DRAFT'];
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
// The per-worktree reads run side by side (a few at a time): stdout, or null when git fails.
const GIT_PARALLEL = Math.max(2, Math.min(8, (os.availableParallelism?.() || 4) - 1));
let gitRunning = 0;
const gitWaiting = [];
function gitAsync(repo, args) {
  return new Promise((done) => {
    const start = () => {
      gitRunning++;
      execFile('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: GIT_MAX, env: GIT_ENV, windowsHide: true }, (err, out) => {
        gitRunning--;
        done(err ? null : out);
        gitWaiting.shift()?.();
      });
    };
    if (gitRunning < GIT_PARALLEL) start(); else gitWaiting.push(start);
  });
}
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

// A phase card is fresh when its worktree committed it since the since date (the --since file list of that worktree,
// read once) or never committed it at all (untracked: live work). No git call per card.
function cardFresh(c, reads) {
  const r = reads.get(c.wt.path);
  const rel = norm(path.relative(c.wt.path, c.file));
  return !r || r.since.has(rel) || !r.tracked.has(rel);
}

// A CHECK file's verdict for one plan: the table row naming the plan, else (a file named for the plan only) the line
// saying "verdict" and the lines under it, else the first paragraph under the title. HOLD, HELD, FAIL, BLOCK(ERS) or
// NO-GO there is a hold; "0 BLOCKERS", "NON-BLOCKERS", "the FAIL line", a count of none ("BLOCKERS: 0", "FAIL 0",
// "BLOCKERS: none") and one already lifted ("earlier BLOCKERS resolved", "previously HELD, now released") are not.
const cased = (words) => words.flatMap((w) => [w, w[0].toUpperCase() + w.slice(1), w.toUpperCase()]).join('|');
const NONE = `(?!\\s*[:=(]?\\s*(?:0|${cased(['none', 'zero', 'nil'])})\\b(?![.,]?\\d))`;
const LIFTED = `(?!,?\\s+(?:(?:${cased(['now', 'since', 'all', 'were', 'are', 'was', 'is', 'been'])})\\s+)*(?:${cased(['resolved', 'released', 'lifted', 'cleared', 'fixed', 'closed'])})\\b)`;
const NEGATIVE = new RegExp(String.raw`(?<!NON-)(?<!\b(?:0|[Nn]o|NO|[Zz]ero) )\b(HOLD|HELD|FAIL(?:ED|S)?|BLOCK(?:ED|ERS?|S)?|NO[- ]GO)\b(?! line)` + NONE + LIFTED);
const plain = (s) => s.replace(/[*`|]/g, ' ').replace(/^\s*#+\s*/, '').replace(/\s+/g, ' ').trim();
export function checkVerdict(text, id, own) {
  const lines = text.split(/\r?\n/).slice(0, 80);
  const row = lines.find((l) => l.startsWith('|') && (l.split('|')[1] || '').trim().split(/\s+/)[0] === id);
  let region = row ? [row] : null;
  if (!region && own) {
    region = [];
    const v = lines.findIndex((l) => /\bverdict/i.test(l));
    if (v >= 0) {
      region.push(lines[v]);
      for (let j = v + 1; j < lines.length && region.length < 6 && !/^#{1,6}\s/.test(lines[j]); j++) if (lines[j].trim()) region.push(lines[j]);
    } else {
      let body = false;
      for (const l of lines.slice(1)) {
        if (!l.trim()) { if (body) break; continue; }
        if (/^#{1,6}\s/.test(l) && body) break;
        region.push(l);
        if (!/^#{1,6}\s/.test(l)) body = true;
      }
    }
  }
  if (!region) return null;
  const hit = region.map(plain).find((l) => NEGATIVE.test(l));
  if (!hit) return { hold: '' };
  return { hold: (hit.split(/(?<=[.!?])\s+/).find((s) => NEGATIVE.test(s)) || hit).slice(0, 140) };
}

// Lane cards (.planning/workstreams/dev/lanes/<lane>.json): a clause of state, next, decision or blocker that says
// held, hold or paused and names the plan (744-03, or 03d/04 for lane 743) holds it. The landing decision does not:
// a lane's landing HOLD says nothing about executing its plans. A time (paused 02:00-04:00) or a date (2026-12-04) is no
// plan number. The card's next field is its newest word: a hold there holds; a next clause that names the plan and
// says to re-plan, check or execute it lifts a hold sentence in the older fields (state, decision, blocker).
const HOLD_WORD = /\b(held|hold|paused)\b/i;
const NOT_HELD = /\b(no longer|not|never)\s+(held|paused|on hold)\b|\bhold\s+(lifted|released|cleared)\b/i;
const GO_ON = /\b(re-?plan(?:s|ned|ning)?|(?:plan[- ])?check(?:s|ed|ing)?|execut(?:e|es|ed|ing))\b/i;
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
const FULL_ID = /(?<![\w:-])(\d{2,4}-\d{2}[a-z]{0,2})(?![\w:-])/g;
const BARE_ID = new RegExp(String.raw`(?<![\w:-])(?<!${MONTH}\s+)(\d{2}[a-z]{0,2})(?![\w:-])(?!\s+${MONTH}\b)`, 'g');
export function laneHold(card, id) {
  if (!card || !id.startsWith(card.lane + '-')) return '';
  const short = id.slice(card.lane.length + 1);
  const clauses = (key) => typeof card[key] === 'string' ? card[key].split(/(?<=[.;!?])\s+|\r?\n/) : [];
  const names = (clause) => [...clause.matchAll(FULL_ID)].some((m) => m[1] === id) ||
    [...clause.matchAll(BARE_ID)].some((m) => m[1] === short);
  const held = (key) => {
    const clause = clauses(key).find((c) => HOLD_WORD.test(c) && !NOT_HELD.test(c) && names(c));
    return clause ? `lane card ${card.lane} ${key}: ${clause.trim().slice(0, 140)}` : '';
  };
  const own = held('next');
  if (own) return own;
  if (clauses('next').some((c) => GO_ON.test(c) && names(c))) return '';
  for (const key of ['state', 'decision', 'blocker']) { const h = held(key); if (h) return h; }
  return '';
}

export function readLaneCards(dir) {
  if (excluded(dir)) return [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)); } catch { return []; }
  const out = [];
  for (const f of files) {
    let j; try { j = JSON.parse(readText(path.join(dir, f)).replace(/^﻿/, '')); } catch { continue; }
    if (j && typeof j === 'object' && String(j.lane) === f.slice(0, -5)) out.push({ ...j, lane: String(j.lane) });
  }
  return out;
}

// A lane card names its phase's current branch: card.branch, or card.tree (a full path, or a short name such as 801
// matched like heavy-priority.cjs: the one worktree folder that is the name or ends with -name) checked out on a
// branch named for the lane. Its tip is read from git, never from the card's text.
function currentBranches(cards, wts, main, repoPath) {
  const current = new Map();
  for (const c of cards) {
    if (typeof c.repo === 'string' && c.repo && path.resolve(c.repo) !== path.resolve(repoPath)) continue;
    let hit = [];
    if (typeof c.branch === 'string' && c.branch) hit = wts.filter((w) => w.branch === c.branch);
    else if (typeof c.tree === 'string' && c.tree) {
      const t = norm(c.tree);
      hit = wts.filter((w) => t.includes('/') ? path.resolve(w.path) === path.resolve(t)
        : path.basename(w.path) === t || path.basename(w.path).endsWith('-' + t));
      if (hit.length === 1 && !hit[0].branch.startsWith(c.lane + '-')) hit = [];
    }
    if (hit.length === 1 && hit[0] !== main) current.set(c.lane, hit[0]);
  }
  return current;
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

async function scanRepo(repo, since, laneCards = [], closed = []) {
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
  // Per worktree, side by side: the files its commits since the since date touched, and the files its HEAD tracks.
  const reads = new Map();
  await Promise.all(wts.filter((wt) => isDir(wt.path)).map(async (wt) => {
    const [log, tracked] = await Promise.all([
      gitAsync(wt.path, ['log', `--since=${since}`, '--format=', '--name-only', '--', '.planning/phases']),
      gitAsync(wt.path, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', '.planning/phases']),
    ]);
    reads.set(wt.path, { log: log || '', since: new Set((log || '').split(/\r?\n/)), tracked: new Set((tracked || '').split('\0')) });
  }));
  for (const wt of wts) {
    const phasesDir = path.join(wt.path, '.planning', 'phases');
    if (!isDir(wt.path)) { unreachableWt.push(wt.path); continue; }
    const log = reads.get(wt.path)?.log || '';
    for (const f of log.split(/\r?\n/)) { const m = f.match(/^\.planning\/phases\/([^/]+)\//); if (m) active.add(m[1]); }
    if (!isDir(phasesDir)) continue;
    const place = `${wt.branch} @ ${wt.path}`;
    let committed;
    for (const ph of fs.readdirSync(phasesDir)) {
      const dir = path.join(phasesDir, ph);
      if (!isDir(dir)) continue;
      let files; try { files = fs.readdirSync(dir); } catch { continue; }
      const pinfo = phases.get(ph) || { checks: new Set(), checkFiles: new Map(), cards: [], planIds: new Set() };
      phases.set(ph, pinfo);
      for (const f of files) {
        let m;
        if ((m = f.match(/^(.+?)-(PLAN|SUMMARY)\.md$/)) && !/-(PLAN-CHECK)/.test(f)) for (const id of plansOf(m[1], closed)) {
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
            p.summaryRel ??= rel;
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
          pinfo.cards.push({ id: m[1] || '', file: path.join(dir, f), place, wt, mtime: fs.statSync(path.join(dir, f)).mtimeMs });
        } else if (/CHECK/i.test(f) && f.endsWith('.md')) {
          pinfo.checks.add(f);
          if (!pinfo.checkFiles.has(f) || wt === main) pinfo.checkFiles.set(f, path.join(dir, f));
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
    const phase = m[1];
    for (const id of plansOf(m[2], closed)) {
      plans.delete(phase + '|' + id);
      rows.push({ phase, id, status: 'DONE (merged)', where: [mainRef + ' @ ' + (main?.path || head)], next: '' });
    }
  }
  const current = currentBranches(laneCards, wts, main, repo.path);
  const laneCard = new Map(laneCards.map((c) => [c.lane, c]));
  // IN TRACK: the branches of main-repo track cards. A card with no branch (the landing card) names none and makes no git call.
  const trackBranches = new Set(laneCards.filter((c) => c.repo === undefined && typeof c.track === 'string' && c.track.trim() !== '' && typeof c.branch === 'string' && c.branch !== '').map((c) => c.branch));
  const texts = new Map(); const times = new Map(); const ancestry = new Map(); const changed = new Map();
  const contains = (b, o) => {
    if (!ancestry.has(b + '\0' + o)) ancestry.set(b + '\0' + o, gitTry(repo.path, ['merge-base', '--is-ancestor', 'refs/heads/' + o, 'refs/heads/' + b]) !== null);
    return ancestry.get(b + '\0' + o);
  };
  const textOf = (f) => { if (!texts.has(f)) texts.set(f, readText(f)); return texts.get(f); };
  // The branch point is the branch's own creation (its reflog's "branch: Created from" entry, never guessed): the
  // SUMMARY there, byte for byte the one at the tip, was inherited. No such entry: not proven, kept. Three git reads
  // per branch at most (its reflog, the phase files at its creation and at its tip), never one per plan.
  const births = new Map(); const phaseBlobs = new Map();
  const blobsAt = (rev) => {
    if (!phaseBlobs.has(rev)) {
      const map = new Map();
      for (const entry of (gitTry(repo.path, ['ls-tree', '-r', '-z', rev, '--', '.planning/phases']) || '').split('\0')) {
        const m = entry.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/);
        if (m) map.set(m[2], m[1]);
      }
      phaseBlobs.set(rev, map);
    }
    return phaseBlobs.get(rev);
  };
  const inherited = (b, rel) => {
    if (!births.has(b)) {
      const log = (gitTry(repo.path, ['reflog', 'show', '--format=%H%x09%gs', 'refs/heads/' + b, '--']) || '').trim().split(/\r?\n/);
      const [born, subject = ''] = log[log.length - 1].split('\t');
      births.set(b, /^[0-9a-f]{40}$/.test(born) && subject.startsWith('branch: Created from ') ? born : '');
    }
    const born = births.get(b);
    if (!born) return false;
    const atBirth = blobsAt(born).get(rel);
    return !!atBirth && atBirth === blobsAt('refs/heads/' + b).get(rel);
  };
  const timeOf = (f) => {
    if (!times.has(f)) {
      const t = (gitTry(path.dirname(f), ['log', '-1', '--format=%ct', '--', path.basename(f)]) || '').trim();
      let s = Number(t);
      if (!t) { try { s = fs.statSync(f).mtimeMs / 1000; } catch { s = 0; } }
      times.set(f, s);
    }
    return times.get(f);
  };
  // The newest CHECK verdict on this plan (a file named for it, or a phase check's table row naming it); at the same
  // commit time the plan's own file, then the higher revision (CHECK-2 over CHECK-1, CHECK-R4 over CHECK-R3). A check
  // older than the plan's last commit reviewed an earlier revision: it holds nothing and is no current verdict.
  const revision = (f) => Number((f.match(/CHECK-?R?(\d+)/i) || [])[1] || 0);
  const checkState = (p, info) => {
    let best = null;
    for (const [f, file] of info.checkFiles) {
      if (/CHECK-(FIXES|RESOLUTIONS)|CHECKPOINT|CHECKLIST/i.test(f)) continue;
      const own = f.startsWith(p.id + '-');
      const v = checkVerdict(textOf(file), p.id, own);
      if (!v) continue;
      const t = timeOf(file);
      if (!best || t > best.t || (t === best.t && (own && !best.own || own === best.own && revision(f) > revision(best.f))))
        best = { f, t, own, hold: v.hold };
    }
    if (!best || (p.planFile && best.t < timeOf(p.planFile))) return { hold: '', current: false };
    return { hold: best.hold ? `${best.f}: ${best.hold}` : '', current: true };
  };
  for (const p of plans.values()) {
    if (!p.hasPlan && !p.summaryMerged && !p.summaryPlaces.length) continue;
    const info = phases.get(p.phase);
    const cardsFor = info.cards.filter((c) => c.id === p.id);
    let phaseCards = info.cards.filter((c) => !c.id || !info.planIds.has(c.id));
    const lane = (p.phase.match(/^(\d+)-/) || [])[1];
    const cur = lane && current.get(lane);
    const curPlace = cur ? `${cur.branch} @ ${cur.path}` : '';
    // With a current branch, a phase card counts only from that branch and only when the branch changed it: the
    // main line's copy, or a copy the branch inherited, is older card text, not this plan's progress.
    if (cur) phaseCards = phaseCards.filter((c) => {
      if (c.place !== curPlace) return false;
      if (!changed.has(c.file)) {
        const rel = norm(path.relative(cur.path, c.file));
        const mine = (gitTry(cur.path, ['hash-object', '--', rel]) || '').trim();
        changed.set(c.file, !!mine && mine !== (gitTry(repo.path, ['rev-parse', '--verify', '-q', `${target}:${rel}`]) || '').trim());
      }
      return changed.get(c.file);
    });
    let stale = false; let status; let next = ''; let where = []; let card = null;
    if (p.summaryMerged) { status = 'DONE (merged)'; where = [`${mainRef} @ ${main.path}`]; }
    else if (p.summaryPlaces.length) {
      status = 'BUILT, NOT MERGED'; where = [...new Set(p.summaryPlaces)];
      const source = where[0].split(' @ ')[0];
      next = pinned && !p.mergeFrom
        ? source === 'detached' ? 'review SUMMARY in detached checkout' : 'review uncommitted SUMMARY on ' + source
        : `merge ${p.mergeFrom || source} into ${mainRef}`;
      // Several branches carry the SUMMARY. A branch whose SUMMARY is unchanged since its branch point (it already
      // held that SUMMARY when it was created) inherited it: drop it. Then advise merging only the remaining branch
      // whose tip contains all the others.
      let branches = [...new Set(where.map((w) => w.split(' @ ')[0]))].filter((b) => b !== 'detached' && b !== mainRef).sort();
      if (next.startsWith('merge ') && branches.length > 1) {
        const rel = p.summaryRel;
        const own = branches.filter((b) => !inherited(b, rel));
        if (own.length) branches = own;
        const tip = branches.find((b) => branches.every((o) => o === b || contains(b, o)));
        next = tip ? `merge ${tip} into ${mainRef}` : 'ambiguous: ' + branches.join(', ');
      }
      const inTrack = where.map((w) => w.split(' @ ')[0]).find((b) => b !== mainRef && trackBranches.has(b));
      if (inTrack) { status = 'IN TRACK'; next = `in track ${inTrack}; lands into ${mainRef} with the daily landing`; }
    } else if (cardsFor.length || phaseCards.some((c) => cardFresh(c, reads))) {
      // the same card is committed into many worktrees: the current branch's copy wins, then the main checkout's,
      // else the newest by file time
      const fresh = phaseCards.filter((c) => cardFresh(c, reads));
      const onMain = (c) => main && c.place.endsWith(' @ ' + main.path);
      const onCur = (c) => c.place === curPlace;
      const cand = (cardsFor.length ? cardsFor : fresh).slice().sort((a, b) => onCur(b) - onCur(a) || onMain(b) - onMain(a) || b.mtime - a.mtime);
      card = cand[0];
      status = 'IN PROGRESS'; where = [card.place];
      next = nextStep(readText(card.file));
    } else if (info.checks.size) {
      if (phaseCards.length) stale = true; status = 'PLANNED AND CHECKED'; where = [...p.places]; next = 'execute (a plan check exists)'; }
    else { if (phaseCards.length) stale = true; status = 'DRAFT'; where = [...p.places]; next = 'plan check, then execute'; }
    if (status !== 'DONE (merged)') {
      // No execute or merge step against a hold: the lane card, the newest check, or the plan's own card.
      let hold = laneHold(laneCard.get(lane), p.id);
      const check = status !== 'BUILT, NOT MERGED' && status !== 'IN TRACK' ? checkState(p, info) : null;
      if (!hold && check) hold = check.hold;
      // No verdict reviewed the plan's last commit: check it first, never execute straight away.
      if (!hold && status === 'PLANNED AND CHECKED' && !check.current) next = 'plan check, then execute';
      if (!hold && card) {
        const line = readText(card.file).split(/\r?\n/).slice(0, 8).map(plain).find((l) => /\b(PAUSED|ON HOLD|HELD)\b/.test(l));
        if (line) hold = `${path.basename(card.file)}: ` + (line.split(/(?<=[.!?])\s+/).find((s) => /\b(PAUSED|ON HOLD|HELD)\b/.test(s)) || line).slice(0, 140);
      }
      if (hold) next = 'hold: ' + scrub(hold).replace(/\|/g, '/');
      // the current branch first, with its tip read from git
      if (cur && status !== 'BUILT, NOT MERGED' && status !== 'IN TRACK' && where.includes(curPlace)) where = [`${curPlace} (tip ${cur.head.slice(0, 10)})`, ...where.filter((w) => w !== curPlace)];
    }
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

export async function generate({ root, cfgPath, now = new Date() }) {
  if (excluded(root) || excluded(cfgPath)) throw new Error('Excluded tracker source');
  const cfg = JSON.parse(readText(cfgPath) || '{"repos":[],"since":"2026-11-20"}');
  const since = cfg.since || '2026-11-20';
  const repos = [{ name: cfg.selfName || '<PROJECT_NAME> (dev)', path: norm(root) }, ...(cfg.repos || []).map((r) => ({
    name: r.name, path: norm(r.path), ...(Object.hasOwn(r, 'mainRef') ? { mainRef: r.mainRef } : {}),
  }))];
  // lane cards live in the main checkout (some are untracked there); a test or another layout names the folder
  const top = listWorktrees(root);
  const laneCards = readLaneCards(cfg.laneCardsDir || path.join(top && top.length ? top[0].path : root, '.planning', 'workstreams', 'dev', 'lanes'));
  // the plans that ended without landing, the same list as the owner's report
  const closed = JSON.parse(readText(path.join(root, '.planning/workstreams/dev/OWNER-REPORT.json')) || '{}').closed || [];
  const results = await Promise.all(repos.map(async (r) => {
    if (!excluded(r.path) && isDir(r.path)) return scanRepo(r, since, laneCards, closed);
    if (Object.hasOwn(r, 'mainRef')) throw new Error('Cannot verify mainRef for ' + r.name);
    return { ...r, unreachable: true };
  }));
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
      const merged = Object.hasOwn(repos[i], 'mainRef') || x.status === 'BUILT, NOT MERGED' || x.status === 'IN TRACK' ? globalMerged : pinnedMerged;
      if (merged.has(`${x.phase}|${x.id}`)) { x.status = 'DONE (merged)'; x.next = ''; }
    }
  }
  // A plan split into letters (one plan into two, lettered a and b) is done when every letter has its summary: an old branch
  // that still holds the whole plan does not reopen it.
  const letters = new Map();
  for (const r of results) if (!r.unreachable) for (const x of r.rows) {
    const m = /^(.*\d)([a-z])$/.exec(x.id);
    if (!m) continue;
    const k = `${x.phase}|${m[1]}`, of = letters.get(k) || letters.set(k, new Map()).get(k);
    of.set(m[2], Math.max(of.get(m[2]) || 0, RANK[x.status]));
  }
  for (const r of results) if (!r.unreachable) for (const x of r.rows) {
    const of = letters.get(`${x.phase}|${x.id}`);
    if (of?.has('a') && [...of.values()].every((rank) => rank >= RANK['BUILT, NOT MERGED'])) { x.status = 'DONE (merged)'; x.next = ''; }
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
  // acp.71: what a join found that no entry point reaches (connected.mjs), until the main line reaches it.
  const loose = { open: [] };
  if (main0?.main && fs.existsSync(path.join(main0.main.path, '.deploy-temp', 'connected'))) {
    try { loose.open = (await import('../codex-acp/connected.mjs')).openRecords(main0.main.path); } catch (e) { loose.why = e.message.split('\n')[0]; }
  }
  return { results, master, mlName, since, now, doneKeys, lanes, loose };
}

let FULL = false;
export function render({ results, master, mlName, since, now, doneKeys, lanes = [], loose = { open: [] } }) {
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
    if (r.unreachable) { L.push(`| ${r.name} | not reachable |  |  |  |  |`); continue; }
    const c = Object.fromEntries(ORDER.map((s) => [s, 0]));
    for (const x of r.rows) c[x.status]++;
    L.push(`| ${r.name} | ${OPEN.map((s) => c[s]).join(' | ')} |`);
  }
  L.push(`| Master list, open rows (not yet planned) | ${master.open} of ${master.total} rows |  |  |  |  |`, '');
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
    for (const st of ['IN TRACK', 'BUILT, NOT MERGED', 'PLANNED AND CHECKED', 'DRAFT']) {
      const byPh = new Map();
      // Pinned BUILT plans can require different actions in the same phase; a hold or an ambiguity never
      // shares a row with a plan whose step differs.
      for (const x of listed.filter((y) => y.status === st)) {
        const key = r.pinned && st === 'BUILT, NOT MERGED' ? x : x.phase + '\0' + x.next;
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
  if (loose.open.length || loose.why) {
    L.push('## Built, not connected', '', 'Nobody can use these yet: no entry point of the program reaches the files. They are not done, whatever the status above says.', '');
    if (loose.why) L.push(`No answer: ${esc(loose.why)}`, '');
    else L.push('| lane | plan | state | files not reached |', '|---|---|---|---|', ...loose.open.map((r) => `| ${esc(r.lane)} | ${esc(r.plan)} | ${esc(r.state)} | ${r.open} |`), '');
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
async function selfTest() {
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
  // a plan split into letters: every letter has its summary (08-01), one is still open (08-02), a follow-up is no split (08-03b)
  for (const id of ['08-01', '08-01a', '08-01b', '08-02', '08-02a', '08-02b', '08-03', '08-03b']) P('08-split', id, 'Split plan.');
  for (const id of ['08-01a', '08-01b', '08-02a', '08-03b']) w(path.join(repo, `.planning/phases/08-split/${id}-SUMMARY.md`), 's');
  P('03-gamma', '03-01', 'Stale card plan.'); w(path.join(repo, '.planning/phases/03-gamma/03-PROGRESS.md'), '## Next step\nold');
  // acp.65: one summary for two plans (09-07-08) counts for both; a closed plan (09-01, 09-02) counts nowhere
  for (const id of ['09-01', '09-02', '09-07', '09-08']) P('09-joint', id, 'Joint plan.');
  for (const id of ['09-02', '09-07-08']) w(path.join(repo, `.planning/phases/09-joint/${id}-SUMMARY.md`), 's');
  w(path.join(repo, '.planning/workstreams/dev/OWNER-REPORT.json'), JSON.stringify({ closed: ['09-01', '09-02'] }));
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
  // IN TRACK: a SUMMARY only on a track card's branch; a landing card with no branch makes no git call
  const trackWt = path.join(tmp, 'track');
  sh(repo, 'worktree', 'add', '-q', '-b', '9202-track-a', trackWt);
  w(path.join(trackWt, '.planning/phases/07-trk/07-01-PLAN.md'), '<objective>\nTrack plan.\n</objective>\n'); w(path.join(trackWt, '.planning/phases/07-trk/07-01-SUMMARY.md'), 's');
  sh(trackWt, 'add', '-A'); sh(trackWt, 'commit', '-q', '-m', 'track summary');
  const cardsDir = path.join(tmp, 'cards');
  w(path.join(cardsDir, '9202.json'), JSON.stringify({ lane: '9202', track: 'track-a', branch: '9202-track-a', tree: '9202' }));
  w(path.join(cardsDir, '9200.json'), JSON.stringify({ lane: '9200', track: 'landing' }));
  w(path.join(repo, '.planning/tracker-sources.json'), JSON.stringify({ repos: [{ name: 'Gone', path: path.join(tmp, 'missing') }], since: '2020-01-01', masterList: 'MASTER-LIST-T.md', laneStateDir: laneDir, laneCardsDir: cardsDir }));
  const data = await generate({ root: repo, cfgPath: path.join(repo, '.planning/tracker-sources.json') });
  const st = Object.fromEntries(data.results[0].rows.map((r) => [r.id, r]));
  assert.ok(data.doneKeys.has('01-alpha|01-01') && !st['01-01'], 'DONE counted once, not listed');
  assert.deepEqual(Object.keys(st).filter((id) => id.startsWith('08-')).sort(), ['08-02', '08-02b', '08-03'], 'a split plan is done when every letter has its summary');
  assert.deepEqual([Object.keys(st).filter((id) => id.startsWith('09-')), [...data.doneKeys].filter((k) => k.startsWith('09-')).sort()],
    [[], ['09-joint|09-07', '09-joint|09-08']], 'a joint summary counts for each plan it names; a closed plan counts nowhere');
  assert.equal(st['01-02'].status, 'BUILT, NOT MERGED');
  assert.match(st['01-02'].where.join(' '), /lane1/);
  assert.equal(st['07-01'].status, 'IN TRACK'); assert.match(st['07-01'].where.join(' '), /9202-track-a/);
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
  assert.doesNotMatch(md, /Built, not connected/);
  assert.match(render({ ...data, loose: { open: [{ lane: '9', plan: 'Row 3', state: 'built, not connected', open: 2 }] } }), /## Built, not connected[\s\S]*\| 9 \| Row 3 \| built, not connected \| 2 \|/);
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
  assert.match(md, /5 DRAFT phases \(the older ones, 03-gamma to 82-draft\)/);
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
  const data2 = await generate({ root: repo, cfgPath: path.join(repo, '.planning/tracker-sources.json') });
  assert.deepEqual([lane, own].map((wt) => fs.statSync(idxOf(wt)).mtimeMs), idx0, 'no index rewrite');
  assert.ok([lane, own].every((wt) => !fs.existsSync(`${idxOf(wt)}.lock`)), 'no index.lock');
  assert.equal(data2.results[0].worktrees, 3, 'the 501 worktree is not scanned'); // WAS 2 before the IN TRACK case added the track worktree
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
  const track = async (options) => {
    w(cfgPath, JSON.stringify({ repos: [{ name: 'Other', path: other, ...options }], laneStateDir: laneDir }));
    return generate({ root: repo, cfgPath });
  };
  w(path.join(mainPath, '.planning/phases/05-other/05-03-SUMMARY.md'), 'dirty main');
  const mounted = await track({ mainRef: 'stable' });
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
    await assert.rejects(track({ mainRef: 'dev', path: child }), /mainRef/);
  } finally { fs.statSync = stat; }
  assert.deepEqual({
    excludedChildAccess: touched || listWorktrees(child) !== null,
    staleDraft: mounted.results[1].rows.some((r) => r.id === '01-01'),
    dirtyNext: mounted.results[1].rows.find((r) => r.id === '05-03').next,
  }, { excludedChildAccess: false, staleDraft: false, dirtyNext: 'review uncommitted SUMMARY on stable' });
  assert.ok(!mounted.doneKeys.has('05-other|05-03'));
  sh(mainPath, 'switch', '-q', '--orphan', 'unrelated');
  const pinned = await track({ mainRef: 'stable' });
  assert.ok(pinned.doneKeys.has('05-other|05-01'));
  assert.ok(pinned.doneKeys.has('01-alpha|01-04'));
  assert.ok(!pinned.results[0].rows.some((r) => r.id === '01-04'));
  assert.equal(pinned.results[1].rows.find((r) => r.id === '05-02').next, 'merge topic into stable');
  assert.ok(render(pinned).includes('Other stable @ ' + stable.slice(0, 10)));
  assert.match(render(pinned), /Main line: stable @ [0-9a-f]+ \(not checked out\);/);
  const unpinned = await track({});
  assert.equal(unpinned.results[1].mainRef, 'topic');
  assert.ok(unpinned.doneKeys.has('05-other|05-02') && !unpinned.doneKeys.has('05-other|05-01'));
  assert.ok((await track({ mainRef: stable })).doneKeys.has('05-other|05-01'));
  assert.ok((await track({ mainRef: 'refs/heads/stable' })).doneKeys.has('05-other|05-01'));
  sh(other, 'tag', 'stable');
  await assert.rejects(track({ mainRef: 'missing' }), /mainRef/);
  await assert.rejects(track({ mainRef: 'stable', path: own }), /mainRef/);
  for (const mainRef of ['stable', '', null, false, '--help', 'topic^{tree}', sh(other, 'rev-parse', 'HEAD^{tree}').trim()]) {
    assert.throws(() => configuredMain({ path: other, mainRef }, []), /mainRef/);
  }
  assert.equal(st['01-02'].next, 'merge lane1 into dev', 'one branch carries the SUMMARY: merge it');
  await holdSelfTest(tmp);
  // read-only: the lane worktree and repo are untouched by the run (status shows only our own test files)
  console.log('plan-tracker self-test: PASS (6 plan statuses, stale card, second PC lanes and tag, master list filter, not reachable, render, newest-first drafts, scrub, no index touch, 501 skipped, configured mainRef and refusal, holds, ambiguous branches, current-branch tips)');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup is best effort */ }
}

// An earlier tracker advised merging 741-03 for 741-02 (neither branch contains the other's tip, 741-03
// paused), executing 743-04 (its newest check says Execution: HOLD) and cited 742's old phase card after the lane's
// restart. Each case here has that shape; 744-01 is a genuinely ready plan and keeps its step.
async function holdSelfTest(tmp) {
  const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const at = (cwd, when, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } });
  const w = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  const repo = path.join(tmp, 'holds');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'dev');
  sh(repo, 'config', 'user.email', 't@t'); sh(repo, 'config', 'user.name', 't');
  const ph = (phase, f) => path.join(repo, '.planning/phases', phase, f);
  const plan = (phase, id) => w(ph(phase, `${id}-PLAN.md`), `<objective>\nPlan ${id}.\n</objective>\n`);
  w(ph('742-probe-b', '742-CHECK-1.md'), '# 742 plan check 1\n\n## Verdict per plan\n\n| plan | verdict | blockers |\n|---|---|---|\n| 742-03 SHIP | BLOCKERS | B8-B13 |\n');
  at(repo, '2026-12-10T10:00:00', 'add', '-A'); at(repo, '2026-12-10T10:00:00', 'commit', '-qm', 'check 1');
  plan('741-probe', '741-02'); plan('741-probe', '741-03');
  plan('742-probe-b', '742-03');
  w(ph('742-probe-b', '742-PROGRESS.md'), '# 742 progress card\n\n## Next step\nTask 4 notes: DONE. END gate next (tip 0a1b2c3d4e).\n');
  plan('743-split', '743-04');
  plan('743-split', '743-05');
  w(ph('743-split', '743-04-CHECK-R4.md'), '# 743-04 Rev 4, second independent review\n\nPlan corrections: GO for the previously reported blockers. **Execution: HOLD.** This does not authorize implementation,\nany model call or deployment. The NO-GO in the plan is the preceding check.\n');
  plan('744-looks', '744-01'); w(ph('744-looks', '744-01-CHECK.md'), '# 744-01 check\n\n**GO for execution.** 0 BLOCKERS, APPROVED-WITH-NON-BLOCKERS, under the 250 FAIL line.\n');
  plan('744-looks', '744-03'); w(ph('744-looks', '744-03-CHECK.md'), '# 744-03 check\n\n## Verdict: PASS\n');
  // two revisions of one phase check in the same commit: the higher revision is the newer verdict
  plan('745-tie', '745-01'); plan('745-tie', '745-02');
  w(ph('745-tie', '745-CHECK-1.md'), '# 745 check 1\n\n| plan | verdict |\n|---|---|\n| 745-01 | BLOCKERS B1 |\n| 745-02 | PASS |\n');
  w(ph('745-tie', '745-CHECK-2.md'), '# 745 check 2\n\n| plan | verdict |\n|---|---|\n| 745-01 | PASS (BLOCKERS: 0) |\n| 745-02 | BLOCKERS B4 |\n');
  at(repo, '2026-12-12T10:00:00', 'add', '-A'); at(repo, '2026-12-12T10:00:00', 'commit', '-qm', 'plans');
  // 741: 741-02 built on its branch; 741-03's branch forked from it, then both moved on
  const a = path.join(tmp, 'acp-lane-801');
  sh(repo, 'worktree', 'add', '-q', '-b', '741-02-text', a);
  w(path.join(a, '.planning/phases/741-probe/741-02-SUMMARY.md'), 's'); sh(a, 'add', '-A'); sh(a, 'commit', '-qm', '741-02 summary');
  const b = path.join(tmp, 'acp-lane-802');
  sh(repo, 'worktree', 'add', '-q', '-b', '741-03-heavy', b, '741-02-text');
  w(path.join(b, '.planning/phases/741-probe/741-03-PROGRESS.md'), '# 741-03 progress card\n\nUpdated: 2026-12-12T05:58Z, executor 2. PAUSED: "[Gate setup] paused for 741-02\'s landing (coordinator)": no NEW gate-slot runs.\n\n## Next step\n1. the whole suite was queued before the hold.\n');
  sh(b, 'add', '-A'); sh(b, 'commit', '-qm', '741-03 card');
  w(path.join(a, '.planning/phases/741-probe/741-02-VERIFICATION.md'), 'v'); sh(a, 'add', '-A'); sh(a, 'commit', '-qm', '741-02 verified');
  // 742: the lane restarted today on its branch, fresh from dev; its card still holds an older tip
  const c = path.join(tmp, 'acp-lane-803');
  sh(repo, 'worktree', 'add', '-q', '-b', '742-example-lane', c);
  const lanes = path.join(repo, '.planning/workstreams/dev/lanes');
  w(path.join(lanes, '741.json'), JSON.stringify({ lane: '741', tree: '801', state: '741-02-text READY TO LAND' }));
  w(path.join(lanes, '742.json'), JSON.stringify({ lane: '742', tree: '803', branch: '742-example-lane', sha: '0a1b2c3d4e',
    state: '742-03 Task 1 RESTARTS TODAY in tree 803, fresh from dev. Tasks 2-5 wait for the release.' }));
  w(path.join(lanes, '744.json'), JSON.stringify({ lane: '744', tree: '805', state: 'Switch OFF, a migration unapplied, 744-03 held',
    landingDecision: 'HOLD: 744-01 landing waits' }));
  const cfgPath = path.join(tmp, 'holds-sources.json');
  w(cfgPath, JSON.stringify({ repos: [], since: '2020-01-01', laneStateDir: path.join(tmp, 'no-lane-state') }));
  const rows = async (out) => { const d = await generate({ root: repo, cfgPath }); if (out) out.md = render(d); return Object.fromEntries(d.results[0].rows.map((r) => [r.id, r])); };
  const tipOf = (wt) => sh(wt, 'rev-parse', 'HEAD').trim().slice(0, 10);
  const out = {};
  let st = await rows(out);
  assert.equal(st['741-02'].status, 'BUILT, NOT MERGED');
  assert.equal(st['741-02'].next, 'merge 741-02-text into dev', '741-03-heavy inherited the SUMMARY at its branch point: dropped');
  assert.equal(st['741-03'].status, 'IN PROGRESS');
  assert.match(st['741-03'].next, /^hold: 741-03-PROGRESS\.md: PAUSED: "\[Gate setup\] paused for 741-02's landing/);
  assert.equal(st['743-04'].status, 'PLANNED AND CHECKED');
  assert.equal(st['743-04'].next, 'hold: 743-04-CHECK-R4.md: Execution: HOLD.', 'never execute against a HOLD check');
  assert.equal(st['742-03'].status, 'PLANNED AND CHECKED', 'an inherited phase card is not this plan\'s progress');
  assert.equal(st['742-03'].next, 'plan check, then execute', 'the BLOCKERS row reviewed an earlier revision: no current verdict');
  assert.equal(st['742-03'].where[0], `742-example-lane @ ${norm(c)} (tip ${tipOf(c)})`);
  assert.ok(!JSON.stringify(st['742-03']).includes('0a1b2c3d4e'), 'no tip from older card text');
  assert.equal(st['744-01'].next, 'execute (a plan check exists)', 'a genuinely ready plan keeps its step');
  assert.equal(st['744-03'].next, 'hold: lane card 744 state: Switch OFF, a migration unapplied, 744-03 held');
  assert.equal(st['743-05'].next, 'plan check, then execute', 'the HOLD check names 743-04 only: 743-05 has no verdict');
  assert.equal(st['745-01'].next, 'execute (a plan check exists)', 'CHECK-2 beats CHECK-1 at the same commit time');
  assert.equal(st['745-02'].next, 'hold: 745-CHECK-2.md: 745-02 BLOCKERS B4');
  assert.match(out.md, /\| 743-split \| 743-04 \|.*\| hold: 743-04-CHECK-R4\.md: Execution: HOLD\. \|/);
  assert.match(out.md, /\| 743-split \| 743-05 \|.*\| plan check, then execute \|/, 'a held plan never shares a row with an unheld one');
  // the lane writes its plan card and moves on; 741-03's branch takes 741-02's tip
  w(path.join(c, '.planning/phases/742-probe-b/742-03-PROGRESS.md'), '# 742-03 card\n\n## Next step\nTask 2 settings rows\n');
  sh(c, 'add', '-A'); sh(c, 'commit', '-qm', '742-03 card');
  sh(b, 'merge', '-q', '--no-edit', '741-02-text');
  st = await rows();
  assert.equal(st['742-03'].status, 'IN PROGRESS');
  assert.equal(st['742-03'].next, 'Task 2 settings rows');
  assert.equal(st['742-03'].where[0], `742-example-lane @ ${norm(c)} (tip ${tipOf(c)})`);
  assert.equal(st['741-02'].next, 'merge 741-02-text into dev', 'the inherited copy stays dropped after 741-03-heavy takes the tip');
  // a third branch written fresh from dev with its own 741-02 SUMMARY: not inherited, so the advice is honest again
  const d = path.join(tmp, 'acp-lane-804');
  sh(repo, 'worktree', 'add', '-q', '-b', '741-02-redo', d, 'dev');
  w(path.join(d, '.planning/phases/741-probe/741-02-SUMMARY.md'), 'redo'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', '741-02 redo');
  assert.equal((await rows())['741-02'].next, 'ambiguous: 741-02-redo, 741-02-text');
  // verdict and lane-card readers on the real wordings
  assert.deepEqual(checkVerdict('# 747 check\n\nLint ok; WARN size 233 lines (over 220, under the 250 FAIL line).\n', '747-02', true), { hold: '' });
  assert.deepEqual(checkVerdict('---\nverdict: APPROVED-WITH-NON-BLOCKERS\n---\n', 'A-01', true), { hold: '' });
  assert.deepEqual(checkVerdict('# x\n\n## ISSUES FOUND: 0 blockers, 5 warnings\n', '9003-03', true), { hold: '' });
  for (const t of ['PASS (BLOCKERS: 0)', 'FAIL 0', 'BLOCKERS: none', 'earlier BLOCKERS resolved', 'previously HELD, now released'])
    assert.deepEqual(checkVerdict(`# x\n\n## Verdict: ${t}\n`, '1-01', true), { hold: '' }, t);
  for (const t of ['Execution: HOLD until B3 is resolved', 'BLOCKERS: 01a open', 'FAIL 2'])
    assert.equal(checkVerdict(`# x\n\n${t}\n`, '1-01', true).hold, t, t);
  assert.equal(checkVerdict('# x\n\n## Verdict: BLOCKERS (14 blockers, 18 warnings)\n', '743-01', true).hold, 'Verdict: BLOCKERS (14 blockers, 18 warnings)');
  assert.equal(checkVerdict('# x\n\n## Verdict: BLOCKERS\n', '743-04', false), null, 'a phase check without a row for the plan');
  const c743 = { lane: '743', decision: 'Local OFF only. Both switches false. 03d/04 held. Keep 43 retakes.' };
  assert.match(laneHold(c743, '743-04'), /03d\/04 held/);
  assert.equal(laneHold(c743, '743-43'), '');
  assert.equal(laneHold({ lane: '9001', landingDecision: 'HOLD: 01a Task 3 evidence open' }, '9001-01a'), '');
  assert.equal(laneHold({ lane: '746', decision: '746-02 is no longer held.' }, '746-02'), '');
  // times and dates are no plan numbers
  assert.equal(laneHold({ lane: '746', state: 'Gates paused 02:00-04:00 for the sweep.' }, '746-02'), '');
  assert.equal(laneHold({ lane: '746', state: 'Gates paused 02:00-04:00 for the sweep.' }, '746-04'), '');
  assert.equal(laneHold({ lane: '746', state: 'Held on 04 Dec, released 05 Dec.' }, '746-04'), '');
  assert.equal(laneHold({ lane: '746', state: 'Held since Dec 04 for the release.' }, '746-04'), '');
  assert.match(laneHold({ lane: '746', state: 'Held on 04 Dec: 746-04 waits.' }, '746-04'), /746-04 waits/);
  // the next field is the newest word: a re-plan/check/execute there lifts an older hold; a hold there holds
  assert.equal(laneHold({ ...c743, next: '743-04 re-plan and check, then execute.' }, '743-04'), '');
  assert.equal(laneHold({ ...c743, next: '743-04 executing in tree 806 (branch 743-04-split-on): before arms now; then 743-05.' }, '743-04'), '');
  assert.match(laneHold({ ...c743, next: '743-05 execute.' }, '743-04'), /decision: .*03d\/04 held/);
  assert.match(laneHold({ lane: '744', state: '744-03 ready.', next: 'Hold 744-03 for row-ID validation.' }, '744-03'), /^lane card 744 next: Hold 744-03/);
}

// ---------------------------------------------------------------- main
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const args = process.argv.slice(2);
  FULL = args.includes('--all');
  if (args.includes('--self-test')) await selfTest();
  else {
    const top = norm(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: path.dirname(self), encoding: 'utf8' }).trim());
    const oi = args.indexOf('--out');
    const out = oi >= 0 ? args[oi + 1] : path.join(top, '.planning', 'PLAN-TRACKER.md');
    const data = await generate({ root: top, cfgPath: path.join(top, '.planning', 'tracker-sources.json') });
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
