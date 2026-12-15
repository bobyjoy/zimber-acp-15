#!/usr/bin/env node
// scripts/codex-acp/lint-plan.mjs — GSD-ACP plan lint (phase 189, acp.4; phase_kind: feature, acp.8; pin_retakes, acp.9).
//
// The deterministic checks plan-phase runs (its step 9b) on every new or revised plan before
// the plan checker: frontmatter keys, the file and task counts, the files each task names,
// the behaviour delta (file, test:, pins:, old:), the gate table, the baseline card, the size
// caps. The checker does not re-derive what this proves. Node 22 ESM, node builtins only.
// Contract: .claude/get-shit-done/references/read-contract.md section 9.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { frameworkUrl } from './layout.mjs';
const { countLines, PLAN_EXCEPTION } = await import(frameworkUrl('check-sizes.mjs'));

/** Rule ids, as printed on FAIL lines. */
export const RULES = ['fm', 'f-files', 'f-code', 'f-tasks', 't-files', 't-card', 'p-retakes', 'delta', 'd-pins', 'd-old', 'gates',
  'c-card', 'size', 'assume', 'evidence', 'strikes', 'user-sees', 'extra-plan', 'evals', 'n-before', 'n-tests'];
/** Second review N2: the only rules the owner's acp_off switch can turn off: the acp.13 features (evals Q7 and the two probe checks). */
export const OFF_ALLOWED = ['evals', 'n-before', 'n-tests'];
/** The text of dev's COMMITTED .planning/config.json (git show dev:.planning/config.json), '' when there is none. */
function gitDevConfig(root) {
  try { return execFileSync('git', ['show', 'dev:.planning/config.json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; }
}
/**
 * Size contract C1 (acp.12, quality-rules.md), for plans created on or after NEW_RULES_FROM: a plan warns over `warn` lines and
 * FAILS over `fail` lines or `bytes`; a frontmatter "size_waiver: <reason>" turns that FAIL into a warning. A feature plan
 * (phase_kind: feature) has its own set. An older plan keeps the old caps (SIZE_OLD): the check-sizes backstop.
 */
export const SIZE_PLAN = { warn: 150, fail: 180, bytes: 25000 };
export const SIZE_FEATURE = { warn: 220, fail: 250, bytes: 40000 };
export const SIZE_OLD = { lines: 250, bytes: 40000, excLines: 400, excBytes: 60000 };
/** acp.12: rules assume (Q1) and user-sees (Q6) apply to plans created on or after this date (YYYY-MM-DD). */
export const NEW_RULES_FROM = '2026-12-10';
/** acp.13: rule evals (Q7) applies to plans created on or after this date (YYYY-MM-DD). */
export const EVALS_FROM = '2026-12-11';
/** acp.14 N8: stricter per-set evidence and a non-waivable ceiling only after 2026-12-12. */
export const ACP14_FROM = '2026-12-13';
/** acp.12: a feature plan numbered above this carries extra_plan: (gsd-planner.md, Feature phases). */
export const FEATURE_PLANS_MAX = 4;
export const ASSUME_HEADING = '## Assumptions (outside our code)';
export const ASSUME_NONE = '- none: the plan relies only on our own code';
export const FM_KEYS = ['phase', 'plan', 'type', 'wave', 'depends_on', 'files_modified', 'autonomous', 'must_haves'];
/** files_modified: 15+ always fails, size_exception or not. */
export const FILES_MAX = 14;
/** A code plan (any non-.md path outside .planning/ and .claude/) fits one executor run. */
export const CODE_FILES_MAX = 10;
export const CODE_TASKS_MAX = 3;
/**
 * acp.8: a plan of a feature phase carries "phase_kind: feature" (gsd-planner.md scope_estimation, Feature phases).
 * It may hold up to 6 tasks, each naming its progress-card step (t-card); f-code does not apply; FILES_MAX still does.
 * No key: the caps above, unchanged.
 */
export const PHASE_KINDS = ['feature'];
export const FEATURE_TASKS_MAX = 6;
const CARD_STEP = /progress card|-PROGRESS\.md/i;
/**
 * acp.9: frontmatter pin_retakes lists test files whose ONLY change is Rule 5 pin re-takes (the new value read from the
 * gate's own failure, under a WAS note, no logic). They are not in files_modified and not counted in any file cap; each is
 * an existing test file: under __tests__/, a *.test.* or *.spec.* name, or a phase-gate file.
 */
export function isTestPath(p) {
  const q = normPath(p);
  const base = q.split('/').pop();
  return q.split('/').includes('__tests__') || /\.(test|spec)\./.test(base) || /^phase-gate\b/.test(base);
}
/** Where d-old looks for tests still holding an old literal, and the directories it never enters. */
export const TEST_ROOTS = ['src', 'service-a/test', 'scripts', 'tests'];
export const SKIP_DIRS = new Set(['node_modules', '.review-artifacts', '.planning', '.next', '.git']);

const USAGE = 'usage: node scripts/codex-acp/lint-plan.mjs [--probe] PLAN [PLAN ...] | --self-test | --help';

const HELP = `${USAGE}

Run from the repository root: pins and the d-old search resolve from it.
Prints "ok PATH" for a clean plan, else one "FAIL PATH rule: detail" line per failure
(per bad line for delta, d-pins and d-old). Exit 0 when every plan is clean, 1 when any
fails, 2 on bad usage (no PLAN, an unknown flag, a PLAN path that does not exist).
Rules: ${RULES.join(', ')}.
A plan with "phase_kind: feature" (acp.8) may hold up to ${FEATURE_TASKS_MAX} tasks, f-code does not apply (f-files
still does), and t-card asks each auto task to name its progress-card step.
"pin_retakes: [paths]" (acp.9) lists pins-only test re-takes: not in files_modified, not counted in any file cap; p-retakes
asks each to be an existing test file (under __tests__/, *.test.* or *.spec.*, or phase-gate*).
acp.12 size (C1, plans created on or after ${NEW_RULES_FROM}): a plan warns over ${SIZE_PLAN.warn} lines and FAILS over ${SIZE_PLAN.fail} lines or
${SIZE_PLAN.bytes} bytes; a feature plan warns over ${SIZE_FEATURE.warn} and FAILS over ${SIZE_FEATURE.fail} lines or ${SIZE_FEATURE.bytes} bytes; "size_waiver: <reason>" turns that
FAIL into a "WARN PATH size: ..." line. An older plan keeps ${SIZE_OLD.lines} lines / ${SIZE_OLD.bytes} bytes (${SIZE_OLD.excLines} / ${SIZE_OLD.excBytes} with size_exception or size_waiver). assume (Q1) wants the
section "${ASSUME_HEADING}" with probed A-lines; evidence (Q2) and strikes (Q3) read follows_failure: and
.planning/FAILURES.md; user-sees (Q6) wants a "User sees:" line in <success_criteria>; assume and user-sees apply to plans created
on or after ${NEW_RULES_FROM}; extra-plan wants extra_plan: on a feature plan numbered above ${FEATURE_PLANS_MAX}.
acp.13 evals (Q7, plans created on or after ${EVALS_FROM}): when a files_modified path matches a glob of .planning/ai-surfaces.json ({"globs": [...]}; no file, no rule),
the plan needs frontmatter evals: <names> and a section headed exactly "## Evals" that is not empty; each name is in the first column of the table in .planning/EVALS.md or is
the last segment of a FOLDER entry (ending in / or with no extension) the plan lists in files_modified (a plan that builds a new set); a row marked "to be built" needs that folder;
a set whose "compare-ready" cell (the last column) is yes needs an eval-compare.mjs line with --before, --after and --max-drop in ## Evals, any other set at least one command in backticks;
invalid JSON in .planning/ai-surfaces.json is a FAIL. A valid created: date in the frontmatter decides alone whether a plan is new.
The owner's off switch: "acp_off": ["evals", ...] in dev's COMMITTED .planning/config.json (git show dev:.planning/config.json; a branch's own file does not count, a difference warns); only evals, n-before and n-tests can be switched off: a listed rule does not run; one line "rule NAME switched off" is printed; an unknown or non-switchable name warns.
A created: date more than one day older than the plan's first commit (today when uncommitted) FAILs (fm) and the commit date decides.
From ${ACP14_FROM}, split above ${PLAN_EXCEPTION.lines} lines or ${PLAN_EXCEPTION.bytes} bytes even with a size_waiver.
For multiple sets, label each block in ## Evals with its set name (e.g. "- planner-quality:"). Each yes set needs its own
comparison. Each other set needs its own backticked invocation, e.g. \`npm run eval:planner\`.
  --probe      also re-count the plan's claims at HEAD, on every line outside fences and the
                frontmatter (plan-phase step 9b passes it; an executor's lint does not):
                a backticked command then (N before), the command one of grep -c [-F -E -i -v
                -w -x] PATTERN FILE, wc -l FILE, wc -c FILE, wc -l < FILE, wc -c < FILE, run
                without a shell: another count or a missing FILE is FAIL n-before;
                a test file's path then (N tests before): its test( / it( lines; another
                count is "WARN PATH n-tests: ..." and never changes the exit code (a line
                count is not the runner's count); a file with .each, a t.test( line or a
                test in a loop is not probed; (N after wave K) is never probed. Then per
                plan "probe PATH: C claims checked, U not probed".
  --self-test   build a fixture tree in the OS temp dir, assert the verdicts, delete it`;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isFile(p) {
  return fs.existsSync(p) && fs.statSync(p).isFile();
}

function unquote(s) {
  const t = s.trim();
  return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t;
}

/** A path as a plan writes it: no quotes or backticks, forward slashes, no leading ./ */
function normPath(p) {
  return unquote(p).replace(/`/g, '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

/** The plan's lines, each flagged when it sits inside a ``` or ~~~ fence. */
function readDoc(text) {
  const lines = text.split(/\r?\n/);
  const fenced = [];
  let inFence = false;
  for (const l of lines) {
    const fence = /^\s*(```|~~~)/.test(l);
    fenced.push(inFence || fence);
    if (fence) inFence = !inFence;
  }
  return { lines, fenced };
}

/** The first <tag> opened at a line start outside a fence, to its </tag>: { lines: [{ n, text }] }. */
function section(doc, tag) {
  const open = new RegExp(`^\\s*<${tag}(?:\\s[^>]*)?>`);
  const close = `</${tag}>`;
  for (let i = 0; i < doc.lines.length; i++) {
    if (doc.fenced[i] || !open.test(doc.lines[i])) continue;
    const out = [];
    for (let j = i; j < doc.lines.length; j++) {
      const text = j === i ? doc.lines[j].replace(open, '') : doc.lines[j];
      const k = text.indexOf(close);
      if (k >= 0) {
        if (text.slice(0, k).trim()) out.push({ n: j + 1, text: text.slice(0, k) });
        return { lines: out };
      }
      if (j > i || text.trim()) out.push({ n: j + 1, text });
    }
    return { lines: out };
  }
  return null;
}

/** Each <task ...> element opened at a line start outside a fence, with the paths in its <files>. */
function tasks(doc) {
  const out = [];
  const open = /^\s*<task(?:\s|>)/;
  for (let i = 0; i < doc.lines.length; i++) {
    if (doc.fenced[i] || !open.test(doc.lines[i])) continue;
    let end = doc.lines.length - 1;
    for (let j = i; j < doc.lines.length; j++) if (doc.lines[j].includes('</task>')) { end = j; break; }
    const body = doc.lines.slice(i, end + 1);
    const at = body.findIndex((l) => /^\s*<files>/.test(l));
    const m = at >= 0 ? /<files>([\s\S]*?)<\/files>/.exec(body.slice(at).join('\n')) : null;
    const auto = !/type\s*=\s*["']checkpoint/.test(doc.lines[i]);
    out.push({ n: i + 1, auto, text: body.join('\n'), files: m ? m[1].split(/[,\n]/).map(normPath).filter(Boolean) : [] });
    i = end;
  }
  return out;
}

/** The YAML frontmatter's top-level keys: key -> { value, items }; null without a closed block. */
export function frontmatter(lines) {
  if (lines[0] !== '---') return null;
  const keys = new Map();
  let cur = null;
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i];
    if (l === '---') return keys;
    const k = /^([A-Za-z_][\w-]*):(.*)$/.exec(l);
    if (k) { cur = { value: k[2].trim(), items: [] }; keys.set(k[1], cur); continue; }
    const it = /^\s+-\s+(.*)$/.exec(l);
    if (it && cur) cur.items.push(it[1].trim());
  }
  return null;
}

function listOf(entry) {
  if (!entry) return [];
  if (entry.value.startsWith('[')) {
    return entry.value.replace(/^\[|\]$/g, '').split(',').map(normPath).filter(Boolean);
  }
  return entry.items.map(normPath).filter(Boolean);
}

/** A code path: not .md and outside .planning/ and .claude/. */
export function isCodePath(p) {
  const q = normPath(p);
  return !/\.md$/i.test(q) && !q.startsWith('.planning/') && !q.startsWith('.claude/');
}

/** The top-level (...) groups of s; inside a group a double quote shields parentheses. */
export function groups(s) {
  const out = [];
  let depth = 0;
  let start = -1;
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (depth > 0 && c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === '(') { if (depth++ === 0) start = i; }
    else if (c === ')' && depth > 0 && --depth === 0) out.push({ start, end: i, inner: s.slice(start + 1, i) });
  }
  return out;
}

/** s split on sep at depth 0 and outside double quotes. */
function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === '(') depth++;
    else if (c === ')' && depth > 0) depth--;
    else if (c === sep && depth === 0) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out;
}

const KEY = /^\s*(test|pins|old)\s*:([\s\S]*)$/;

/** A delta parenthetical's fields: the file part, then test:, pins:, old: (null when absent). */
export function fields(inner) {
  const f = { file: '', test: null, pins: null, old: null };
  let cur = 'file';
  for (const seg of splitTop(inner, ';')) {
    const m = KEY.exec(seg);
    if (m) { cur = m[1]; f[cur] = m[2].trim(); }
    else if (cur === 'file') f.file = f.file ? `${f.file};${seg}` : seg;
    else f[cur] = `${f[cur]}; ${seg.trim()}`;
  }
  f.file = f.file.trim();
  return f;
}

/** For "none, <why>": null when v is not none, else whether a reason follows. */
function noneReason(v) {
  const m = /^none\b([\s\S]*)$/i.exec(v.trim());
  if (!m) return null;
  return m[1].replace(/^[\s,;:.-]+/, '').trim().length > 0;
}

const KIND = /^\s*(?:[-*]\s+)?(ADDED|MODIFIED|REMOVED)\s*:/;

/** The delta lines: the <behaviour_delta> block, else the objective's ADDED/MODIFIED/REMOVED lines. */
function deltaLines(doc) {
  const block = section(doc, 'behaviour_delta');
  const src = block ?? section(doc, 'objective');
  const out = [];
  for (const { n, text } of src ? src.lines : []) {
    const m = KIND.exec(text);
    if (m) out.push({ n, kind: m[1], body: text.slice(m[0].length).trim() });
    else if (block && out.length && /^\s+\S/.test(text)) out[out.length - 1].body += ` ${text.trim()}`;
  }
  return { present: Boolean(block) || out.length > 0, lines: out };
}

/** "REMOVED: nothing", optionally followed by one parenthetical; "nothing but X" is not it. */
export function isRemovedNothing(kind, body) {
  if (kind !== 'REMOVED') return false;
  const m = /^nothing\b([\s\S]*)$/i.exec(body.trim());
  if (!m) return false;
  const rest = m[1].trim();
  if (!rest) return true;
  const g = groups(rest);
  return g.length === 1 && g[0].start === 0 && g[0].end === rest.length - 1;
}

/** Every test file below TEST_ROOTS: *.test.* or under a __tests__/ directory; SKIP_DIRS never entered. */
function walkTests(root) {
  const found = [];
  const visit = (rel) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of entries) {
      if (d.isSymbolicLink()) continue;
      const r = `${rel}/${d.name}`;
      if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) visit(r); }
      else if (d.isFile() && (/\.test\./.test(d.name) || r.split('/').includes('__tests__'))) found.push(r);
    }
  };
  for (const r of TEST_ROOTS) visit(r);
  return found;
}

function testFiles(ctx) {
  if (!ctx.tests) ctx.tests = walkTests(ctx.root);
  return ctx.tests;
}

function readTest(ctx, rel) {
  if (!ctx.texts.has(rel)) ctx.texts.set(rel, fs.readFileSync(path.join(ctx.root, rel), 'utf8'));
  return ctx.texts.get(rel);
}

/** A file named in a delta parenthetical: a token with an extension. */
const FILE_TOKEN = /[A-Za-z0-9_][\w@~./-]*\.[A-Za-z][A-Za-z0-9]{0,5}\b/;
/** A pin: path:N or path:N-M, optionally followed by words. */
const PIN = /^([^\s:]+):(\d+)(?:-(\d+))?(?![\w.-])/;
/** A card the context names: *-BASELINE.md, optionally @-prefixed. */
const CARD = /@?([^\s`'"()<>*@]+-BASELINE\.md)/g;

/** pins: the problems and the pinned paths. */
function checkPins(v, ctx) {
  const bad = [];
  const paths = [];
  if (v === null) return { bad: ['no pins: (path:line of each test pinning the old behaviour, or none, <why>)'], paths };
  if (v === '') return { bad: ['an empty pins:'], paths };
  const none = noneReason(v);
  if (none === false) bad.push('pins: none without a reason');
  if (none !== null) return { bad, paths };
  for (const item of v.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = PIN.exec(item);
    if (!m) { bad.push(`pin "${item}" is not path:line or path:N-M`); continue; }
    const rel = normPath(m[1]);
    paths.push(rel);
    const abs = path.resolve(ctx.root, rel);
    if (!isFile(abs)) { bad.push(`${rel} does not exist`); continue; }
    const n = countLines(fs.readFileSync(abs, 'utf8'));
    const lo = Number(m[2]);
    const hi = m[3] ? Number(m[3]) : lo;
    if (lo < 1 || hi < lo || hi > n) bad.push(`${rel}:${m[2]}${m[3] ? `-${m[3]}` : ''} is outside its ${n} lines`);
  }
  return { bad, paths };
}

/** old: the FAIL details (per bad line, then per test file still holding a literal outside the pins). */
function checkOld(v, pinned, ctx, where) {
  if (v === null) return [`${where}: no old: ("<literal>" or none, <why>)`];
  const none = noneReason(v);
  if (none === false) return [`${where}: old: none without a reason`];
  if (none) return [];
  const lits = [...v.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  if (!lits.length) return [`${where}: old: needs a quoted literal ("...") or none, <why>`];
  if (lits.includes('')) return [`${where}: an empty old literal`];
  const out = [];
  for (const lit of lits) {
    for (const rel of testFiles(ctx)) {
      if (!pinned.has(rel) && readTest(ctx, rel).includes(lit)) {
        out.push(`${rel} still holds the old value, not in pins (${where}: "${lit}")`);
      }
    }
  }
  return out;
}

/** The <verification> section has a table with an "expected" column and a digit in one of its rows. */
function cells(row) {
  const s = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out = [];
  let cur = '';
  let tick = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '`') tick = !tick;
    if (c === '|' && !tick) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

function hasGateTable(sec) {
  const rows = sec ? sec.lines.map((l) => l.text) : [];
  for (let i = 0; i + 1 < rows.length; i++) {
    if (!/^\s*\|/.test(rows[i]) || !/^\s*\|?\s*:?-{3,}/.test(rows[i + 1])) continue;
    const col = cells(rows[i]).findIndex((c) => /expected/i.test(c));
    if (col < 0) continue;
    for (let j = i + 2; j < rows.length && /^\s*\|/.test(rows[j]); j++) {
      if (/\d/.test(cells(rows[j])[col] ?? '')) return true;
    }
  }
  return false;
}

/** A frontmatter value that is one value, an inline [a, b] list or a YAML list: the paths, trailing slashes dropped. */
function singleOrList(entry) {
  if (!entry) return [];
  const raw = entry.value.startsWith('[') || !entry.value ? listOf(entry) : [normPath(entry.value)];
  return raw.map((p) => p.replace(/\/+$/, '')).filter(Boolean);
}

/** .planning/FAILURES.md table rows: | date | plan | criterion | approach | pack | result |; [] without the file. */
function failureRows(root) {
  const file = path.join(root, '.planning', 'FAILURES.md');
  if (!isFile(file)) return [];
  const out = [];
  for (const l of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!/^\s*\|/.test(l)) continue;
    const c = cells(l);
    if (c.length < 6 || /^date$/i.test(c[0]) || c.every((x) => x === '' || /^:?-{2,}:?$/.test(x))) continue;
    out.push({ date: c[0].trim(), criterion: c[2].trim(), approach: c[3].trim().toLowerCase(), pack: normPath(c[4]).replace(/\/+$/, '') });
  }
  return out;
}

/** The first commit date (YYYY-MM-DD) of a file, '' when uncommitted, null when git is unavailable. */
function gitFirstCommitDate(abs, root) {
  try {
    const o = execFileSync('git', ['log', '--diff-filter=A', '--format=%as', '--', abs], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const all = o.split(/\r?\n/).filter(Boolean);
    return all.length ? all[all.length - 1] : '';
  } catch {
    return null;
  }
}

/** Resolve all rule cutoffs from the same first-commit lookup. Undated drafts use today, including on a cutoff day. */
function planDate(abs, fm, ctx, fail) {
  const created = fm?.get('created') ? unquote(fm.get('created').value) : '';
  const first = (ctx.firstCommit ?? gitFirstCommitDate)(abs, ctx.root);
  const fallback = first || todayIso(ctx);
  if (/^\d{4}-\d{2}-\d{2}/.test(created)) {
    // An impossible date can yield a NaN backdating gap. Only grandfather real calendar days for new files.
    const iso = created.slice(0, 10);
    if (fallback >= ACP14_FROM && new Date(iso).toJSON()?.slice(0, 10) !== iso) return fallback;
    const back = backdatedCreated(fm, ctx, first);
    if (!back) return iso;
    fail('fm', back);
  }
  return fallback;
}

const todayIso = (ctx) => (ctx.today ?? new Date().toLocaleDateString('sv-SE'));
const dayNumber = (iso) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86400000);

/** A written reason can include a quoted issue number. Blank strings, YAML nulls and comments alone do not count. */
function waiverReason(raw) {
  const quoted = /^(["'])(.*)\1(?:\s+#.*)?$/.exec(raw);
  if (quoted) return quoted[2].trim();
  const reason = raw.replace(/(?:^|\s)#.*$/, '').trim();
  return /^(?:null|~)$/i.test(reason) ? '' : reason;
}

/** '' or a message: the plan's created: date is more than one day older than its first commit (today when it is not committed). */
function backdatedCreated(fm, ctx, first) {
  const created = fm?.get('created') ? unquote(fm.get('created').value) : '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(created) || first === null) return '';
  const real = first || todayIso(ctx);
  const gap = dayNumber(real) - dayNumber(created);
  return gap > 1 ? `created: ${created.slice(0, 10)} is ${gap} days older than the plan's first commit (${real}${first ? '' : ', today: not committed yet'}); the commit date decides, so remove the created: line or give the true date` : '';
}

/** acp.13: a glob as a RegExp over posix paths: ** crosses folders (a trailing slash-** matches the folder's content), * stays in one segment, ? is one character. */
export function globToRegExp(glob) {
  const g = normPath(glob);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += '.+^${}()|[]\\'.includes(c) ? `\\${c}` : c;
  }
  return new RegExp(`^${re}$`);
}

/** acp.13: the globs of .planning/ai-surfaces.json ({"globs": [...]}); { globs: [] } when the file is missing (the rule is then silent), { error } when it is not valid JSON. */
function aiSurfaceGlobs(root) {
  const f = path.join(root, '.planning', 'ai-surfaces.json');
  if (!isFile(f)) return { globs: [] };
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { globs: Array.isArray(j?.globs) ? j.globs.filter((x) => typeof x === 'string' && x.trim()) : [] };
  } catch (e) {
    return { globs: [], error: String(e.message).split('\n')[0] };
  }
}

/** acp.13: the rows of the table in .planning/EVALS.md: Map(set name -> { ready: 'yes' | 'no', tbd: the row says "to be built" }). The "compare-ready" column is read by its header name (no column: no). */
function evalSetRows(root) {
  const f = path.join(root, '.planning', 'EVALS.md');
  const rows = new Map();
  if (!isFile(f)) return rows;
  const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
  const isSep = (r) => /^\s*\|?\s*:?-{3,}/.test(r);
  let readyAt = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i]) || isSep(lines[i])) continue;
    if (isSep(lines[i + 1] ?? '')) { readyAt = cells(lines[i]).findIndex((c) => /^compare-ready$/i.test(c.replace(/`/g, '').trim())); continue; } // the header row
    const cs = cells(lines[i]);
    const first = cs[0]?.replace(/`/g, '').trim();
    if (!first) continue;
    const ready = readyAt >= 0 ? (cs[readyAt] ?? '').replace(/`/g, '').trim().toLowerCase() : 'no';
    rows.set(first, { ready: ready === 'yes' ? 'yes' : 'no', tbd: /to be built/i.test(lines[i]) });
  }
  return rows;
}

// N8 checks the shape of one invocation, never executes plan text. The registry uses environment assignments
// (including placeholders like OUT=<new file>), redirects, package scripts, test runners and direct scripts.
function evalInvocation(span) {
  const cmd = span.trim().replace(/^(?:env\s+)?(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|<[^>]*>|\S*)\s+)*/, '');
  const head = cmd.split(/&&|[;|#]|\s+\d*>/, 1)[0];
  const [runner, ...args] = (head.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote);
  if (!runner || !args.length) return null;
  const tool = path.posix.basename(runner.replace(/\\/g, '/')).replace(/\.exe$/i, '');
  const comparator = /(?:^|[\\/])eval-compare\.mjs$/;
  if (comparator.test(runner) || (tool === 'node' && comparator.test(args[0]))) {
    const flags = ['--before', '--after', '--max-drop'];
    return flags.every((flag) => {
      const i = args.indexOf(flag);
      return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--');
    }) ? 'compare' : null;
  }
  if (/\beval-compare\.mjs\b/.test(head)) return null;
  if (/^(?:npm|pnpm|yarn|bun)$/.test(tool) && args[0] === 'run') return args[1] && !args[1].startsWith('-') ? 'run' : null;
  if (tool === 'npm') return /^(?:test|t|start)$/.test(args[0]) ? 'run' : null;
  if (/^(?:node|npx|pnpm|yarn|bun|deno|tsx|ts-node|vitest|python[23]?|py|bash|sh|pwsh|powershell)$/.test(tool)) {
    return args.some((a) => a && !a.startsWith('-')) || (tool === 'node' && args[0] === '--test') ? 'run' : null;
  }
  if (!/^(?:\.\.?[\\/]|[\\/])/.test(runner)) return null;
  if (/\.(?:[cm]?js|ts|sh|py|ps1|exe)$/.test(runner)) return 'run';
  return !tool.includes('.') && /^--?\w/.test(args[0]) ? 'run' : null;
}

/** A set label starts a block, including its continuation lines. Never share evidence between two blocks. */
function checkEvalCommands(joined, required, fail) {
  const label = new RegExp('(?:^|[\\s,;|*])(' + [...required.keys()].map(escapeRe).join('|') + ')\\**(?=$|[\\s:,|()])', 'g');
  const found = new Set();
  let current = required.size === 1 ? required.keys().next().value : null;
  // Process labels and commands in order, even when two sets share a line. Arguments inside commands are never labels.
  for (const token of joined.replace(/<!--[\s\S]*?-->/g, '').split(/(`[^`\n]*`)|\n/)) {
    if (!token) continue;
    if (token.startsWith('`')) {
      const span = token.slice(1, -1).trim();
      if (required.has(span)) current = span;
      else if (current && evalInvocation(span) === required.get(current)) found.add(current);
      continue;
    }
    let body = token;
    for (const m of token.matchAll(label)) {
      const before = token.slice(0, m.index).replace(/[*#]/g, '').trim();
      const after = token.slice(m.index + m[0].length);
      if (/^(?:[-+|]|\d+[.)])?$|(?:^|\s)[Ss]et$/.test(before) || /^\s*:/.test(after)) {
        current = m[1];
        body = after;
      }
    }
    // A compare-ready set may also give its checker as a plain command line.
    const plain = body.replace(/^\s*(?:-\s*)?(?:[Cc]ompare\s*)?:?\s*/, '');
    if (required.get(current) === 'compare' && evalInvocation(plain) === 'compare') found.add(current);
  }
  for (const [name, want] of required) {
    if (found.has(name)) continue;
    const what = want === 'compare' ? 'an eval-compare.mjs command line with --before, --after and --max-drop' : 'a scripted or dry command in backticks';
    fail('evals', `"${name}" needs ${what} in "## Evals" (label each set's commands with its name)`);
  }
}

/** The "Task 1 ... STOP" test: Task 1 must say it stops the plan when the probe fails (N3: "Do not STOP early" is not it). */
const STOP_WHEN = /STOP when the probe fails/i;

/**
 * Q1: the "## Assumptions (outside our code)" section; the problems, [] when it is sound.
 * follows (S5): the plan has follows_failure, so it needs an A-line and the none line is refused;
 * strikes (S5): a criterion has 2 or more failures, so an A-line must have a probe that is not Task 1.
 */
function checkAssumptions(doc, taskList, { follows = false, strikes = false } = {}) {
  const at = doc.lines.findIndex((l, i) => !doc.fenced[i] && l.trim() === ASSUME_HEADING);
  if (at < 0) return [`no section headed exactly "${ASSUME_HEADING}" (the bullet "${ASSUME_NONE}", or "- A<n>: <text> | probe: <evidence>")`];
  // S6: a hard-wrapped bullet's continuation lines (indented) join the bullet above them.
  const bullets = [];
  let cur = -1;
  for (let i = at + 1; i < doc.lines.length; i++) {
    if (doc.fenced[i]) continue;
    const l = doc.lines[i];
    if (/^#{1,6}\s/.test(l) || /^\s*<\/?[a-z_]+[\s>]/.test(l)) break;
    if (/^-\s/.test(l)) { bullets.push(l.trim()); cur = bullets.length - 1; }
    else if (/^\s+\S/.test(l) && cur >= 0) bullets[cur] += ` ${l.trim()}`;
    else cur = -1;
  }
  if (!bullets.length) return ['the Assumptions section has no "- " bullet (a "* " bullet does not count)'];
  const task1 = taskList[0];
  const out = [];
  let nones = 0;
  let alines = 0;
  let realProbes = 0;
  for (const b of bullets) {
    if (b === ASSUME_NONE || b === `${ASSUME_NONE}.`) { nones++; continue; }
    const m = /^-\s+A(\d+):\s*(.*)$/.exec(b);
    if (!m) { out.push(`"${b.slice(0, 60)}" is neither "${ASSUME_NONE}" nor "- A<n>: <text> | probe: <evidence>"`); continue; }
    alines++;
    if (/\[what is assumed/.test(m[2]) || /\[file path, commit, run id/.test(m[2])) {
      out.push(`A${m[1]} is still the template placeholder (write what is assumed and the evidence)`);
      continue;
    }
    const k = m[2].lastIndexOf('| probe:');
    const evidence = k >= 0 ? m[2].slice(k + '| probe:'.length).trim() : '';
    if (!evidence) { out.push(`A${m[1]} has no "| probe: <evidence>" (or an empty one)`); continue; }
    if (/^task 1\b/i.test(evidence)) {
      if (!(task1 && STOP_WHEN.test(task1.text))) {
        out.push(`A${m[1]} names Task 1 as its probe, but Task 1 does not say "STOP when the probe fails" (the probe runs first and stops the plan when it fails)`);
      }
    } else realProbes++;
  }
  if (nones && alines) out.push('"none" cannot be mixed with A-lines');
  if (nones > 1) out.push('"none" appears more than once');
  if (follows && !alines) out.push('follows_failure names a failed approach, so the section needs at least one "- A<n>: ... | probe: ..." line; the "none" line is refused');
  else if (strikes && !realProbes) out.push('a criterion has failed twice or more (FAILURES.md), so at least one A-line must have a probe that is not Task 1');
  return out;
}

/** S7: the plan's directory holds a *-RECUT.md that names this plan's id (its file name before -PLAN.md). */
function recutNames(abs) {
  const id = path.basename(abs).replace(/-PLAN\.md$/i, '');
  let names;
  try {
    names = fs.readdirSync(path.dirname(abs)).filter((n) => /-RECUT\.md$/i.test(n));
  } catch {
    return false;
  }
  const re = new RegExp(`(^|[^\\w.-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  return names.some((n) => {
    try {
      return re.test(fs.readFileSync(path.join(path.dirname(abs), n), 'utf8'));
    } catch {
      return false;
    }
  });
}

/** Lint one plan: [{ rule, detail, warn? }], empty when clean; a warn entry never fails the plan. */
export function lintPlan(abs, ctx) {
  const buf = fs.readFileSync(abs);
  const text = buf.toString('utf8');
  const doc = readDoc(text);
  const fails = [];
  const fail = (rule, detail) => fails.push({ rule, detail });

  // fm: the frontmatter keys.
  const fm = frontmatter(doc.lines);
  if (!fm) fail('fm', 'no frontmatter (a --- block at the top)');
  else {
    const missing = FM_KEYS.filter((k) => !fm.has(k));
    if (missing.length) fail('fm', `missing ${missing.join(', ')}`);
  }

  // phase_kind (acp.8): absent, or one of PHASE_KINDS.
  const kindEntry = fm?.get('phase_kind');
  const kind = kindEntry ? unquote(kindEntry.value) : null;
  if (kind !== null && !PHASE_KINDS.includes(kind)) fail('fm', `phase_kind "${kind}" (${PHASE_KINDS.join(', ')}, or no key)`);
  const feature = kind === 'feature';

  // f-files, f-code, f-tasks: one executor run.
  const files = listOf(fm?.get('files_modified'));
  const code = files.some(isCodePath);
  const taskList = tasks(doc);
  if (files.length > FILES_MAX) {
    fail('f-files', `${files.length} entries in files_modified (at most ${FILES_MAX}; size_exception never waives it)`);
  }
  if (code && !feature && files.length > CODE_FILES_MAX) {
    fail('f-code', `a code plan with ${files.length} files (at most ${CODE_FILES_MAX}; split it)`);
  }
  if (code && !feature && taskList.length > CODE_TASKS_MAX) {
    fail('f-tasks', `a code plan with ${taskList.length} tasks (at most ${CODE_TASKS_MAX}, one executor run; split it)`);
  }
  if (code && feature && taskList.length > FEATURE_TASKS_MAX) {
    fail('f-tasks', `a feature plan with ${taskList.length} tasks (at most ${FEATURE_TASKS_MAX}; split it)`);
  }

  // p-retakes (acp.9): pin_retakes are existing test files, never also in files_modified; no file cap counts them.
  const retakes = listOf(fm?.get('pin_retakes'));
  for (const r of retakes) {
    if (!isTestPath(r)) fail('p-retakes', `${r} is not a test file (under __tests__/, a *.test.* or *.spec.* name, or a phase-gate file)`);
    else if (files.includes(r)) fail('p-retakes', `${r} is in files_modified too (a pins-only re-take goes in pin_retakes alone)`);
    else if (!isFile(path.resolve(ctx.root, r))) fail('p-retakes', `${r} does not exist (a re-take edits an existing test)`);
  }

  // t-files: every file a task names is in files_modified (or, a pins-only re-take, in pin_retakes).
  const listed = new Set([...files, ...retakes]);
  for (const t of taskList) {
    for (const f of t.files) if (!listed.has(f)) fail('t-files', `the task at line ${t.n} names ${f}, not in files_modified`);
  }

  // t-card (acp.8): each auto task of a feature plan names its progress-card step, so a fresh executor resumes.
  if (feature) {
    for (const t of taskList) {
      if (t.auto && !CARD_STEP.test(t.text)) fail('t-card', `the task at line ${t.n} names no progress-card step (a feature plan)`);
    }
  }

  // delta, d-pins, d-old: read from each line's last top-level parenthetical.
  const delta = deltaLines(doc);
  if (code && !delta.present) {
    fail('delta', 'a code plan has no <behaviour_delta> block (or ADDED/MODIFIED/REMOVED lines in the objective)');
  }
  for (const d of delta.lines) {
    if (isRemovedNothing(d.kind, d.body)) continue;
    const where = `line ${d.n} (${d.kind})`;
    const g = groups(d.body);
    const f = g.length ? fields(g[g.length - 1].inner) : { file: '', test: null, pins: null, old: null };
    const bad = [];
    if (!g.length) bad.push('no (file; test: ...) parenthetical');
    else {
      if (!FILE_TOKEN.test(f.file)) bad.push('names no file');
      if (f.test === null) bad.push('no test:');
      else if (f.test === '') bad.push('an empty test:');
      else if (noneReason(f.test) === false) bad.push('test: none without a reason');
    }
    if (bad.length) fail('delta', `${where}: ${bad.join('; ')}`);
    if (d.kind === 'ADDED') continue;
    const pins = checkPins(f.pins, ctx);
    if (pins.bad.length) fail('d-pins', `${where}: ${pins.bad.join('; ')}`);
    for (const o of checkOld(f.old, new Set(pins.paths), ctx, where)) fail('d-old', o);
  }

  // gates: the pre-registered gate table.
  if (!hasGateTable(section(doc, 'verification'))) {
    fail('gates', 'the <verification> section has no table with an "expected" column holding a number');
  }

  // c-card: the context names a baseline card that exists.
  const ctxSec = section(doc, 'context');
  const named = ctxSec ? [...ctxSec.lines.map((l) => l.text).join('\n').matchAll(CARD)].map((m) => m[1]) : [];
  if (!named.length) fail('c-card', 'the context names no *-BASELINE.md card');
  else if (!named.some((p) => isFile(path.resolve(ctx.root, p)) || isFile(path.resolve(path.dirname(abs), p)))) {
    fail('c-card', `${named.join(', ')} does not exist`);
  }

  // size (C1): plans created on or after NEW_RULES_FROM warn and FAIL by SIZE_PLAN / SIZE_FEATURE, size_waiver turns the FAIL
  // into a warning; an older plan keeps the old caps (SIZE_OLD), 400 / 60000 with size_exception or size_waiver.
  const lines = countLines(text);
  const date = planDate(abs, fm, ctx, fail);
  const acp14 = date >= ACP14_FROM;
  const rawWaiver = fm?.get('size_waiver')?.value ?? '';
  const waiver = acp14 ? waiverReason(rawWaiver) : unquote(rawWaiver);
  const exception = fm?.get('size_exception') ? unquote(fm.get('size_exception').value) : '';
  const newPlan = date >= NEW_RULES_FROM;
  if (newPlan) {
    const caps = feature ? SIZE_FEATURE : SIZE_PLAN;
    if (acp14 && (lines > PLAN_EXCEPTION.lines || buf.length > PLAN_EXCEPTION.bytes)) {
      fail('size', `${lines} lines / ${buf.length} bytes, over ${PLAN_EXCEPTION.lines} lines / ${PLAN_EXCEPTION.bytes} bytes (split the plan, even with size_waiver)`);
    } else if (lines > caps.fail || buf.length > caps.bytes) {
      const why = `${lines} lines / ${buf.length} bytes, over the ${feature ? 'feature plan' : 'plan'} cap ${caps.fail} lines / ${caps.bytes} bytes`;
      if (waiver) fails.push({ rule: 'size', detail: `${why} (waived: ${waiver})`, warn: true });
      else fail('size', `${why} (shorten it, split it, or add size_waiver: "<reason it cannot be shorter or split>"; size_exception waives only plans before ${NEW_RULES_FROM})`);
    } else if (lines > caps.warn) {
      fails.push({ rule: 'size', detail: `${lines} lines, over ${caps.warn} (the FAIL line is ${caps.fail})`, warn: true });
    }
  } else {
    const wide = Boolean(waiver || exception);
    const capL = wide ? SIZE_OLD.excLines : SIZE_OLD.lines;
    const capB = wide ? SIZE_OLD.excBytes : SIZE_OLD.bytes;
    if (lines > capL || buf.length > capB) {
      fail('size', `${lines} lines / ${buf.length} bytes, over ${capL} lines / ${capB} bytes (a plan before ${NEW_RULES_FROM} keeps the old caps: ${SIZE_OLD.lines} / ${SIZE_OLD.bytes}, ${SIZE_OLD.excLines} / ${SIZE_OLD.excBytes} with size_exception or size_waiver)`);
    }
  }

  // extra-plan (acp.12): a feature plan numbered above FEATURE_PLANS_MAX carries extra_plan: (a superseded plan is excepted).
  if (feature && !fm?.has('extra_plan') && !fm?.has('superseded_by') && !recutNames(abs)) {
    const n = Number.parseInt(unquote(fm?.get('plan')?.value ?? ''), 10);
    if (Number.isFinite(n) && n > FEATURE_PLANS_MAX) {
      fail('extra-plan', `plan ${n} of a feature phase (more than ${FEATURE_PLANS_MAX} plans) has no extra_plan: <one line why> in its frontmatter`);
    }
  }

  // evidence (Q2) and strikes (Q3): follows_failure packs exist with a README.md; no third plan of a twice-failed approach.
  const packs = singleOrList(fm?.get('follows_failure'));
  for (const p of packs) {
    const dir = path.resolve(ctx.root, p);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) fail('evidence', `follows_failure ${p} is not a directory in the repository`);
    else if (!isFile(path.join(dir, 'README.md'))) fail('evidence', `follows_failure ${p} has no README.md inside`);
  }
  // Q3 (S4): the WHOLE register's rows count by criterion; every pack of a listed pack's criterion must be listed; from two
  // rows on, new_approach names an existing file that is uncommitted or first committed on or after the latest row's date.
  let strikesApply = false;
  if (packs.length) {
    const rows = failureRows(ctx.root);
    const crit = (c) => c.toLowerCase().replace(/\s+/g, ' ').trim();
    const listedCriteria = [...new Set(rows.filter((r) => packs.includes(r.pack)).map((r) => crit(r.criterion)))];
    const approaches = singleOrList(fm?.get('new_approach'));
    for (const c of listedCriteria) {
      const mine = rows.filter((r) => crit(r.criterion) === c);
      const lacking = [...new Set(mine.map((r) => r.pack).filter((p) => !packs.includes(p)))];
      if (lacking.length) {
        fail('evidence', `criterion "${c}" has FAILURES.md rows with the packs ${lacking.join(', ')}, not in follows_failure (list every pack of the criterion)`);
      }
      if (mine.length < 2) continue;
      strikesApply = true;
      const latest = mine.map((r) => r.date.slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() ?? '';
      const fresh = approaches.some((a) => {
        const f = path.resolve(ctx.root, a);
        if (!isFile(f)) return false;
        const first = (ctx.firstCommit ?? gitFirstCommitDate)(f, ctx.root);
        return first === null || first === '' || first >= latest;
      });
      if (!fresh) {
        fail('strikes', `criterion "${c}" failed ${mine.length} times (FAILURES.md); the plan needs new_approach: <path> naming an existing file ` +
          `that is uncommitted or first committed on or after ${latest || 'the latest failure'}, a different approach`);
      }
    }
  }

  // assume (Q1) and user-sees (Q6): plans created on or after NEW_RULES_FROM only.
  if (newPlan) {
    for (const d of checkAssumptions(doc, taskList, { follows: packs.length > 0, strikes: strikesApply })) fail('assume', d);
    const sc = section(doc, 'success_criteria');
    const seen = sc ? sc.lines.filter((l) => l.text.includes('User sees:')) : [];
    if (!seen.length) {
      fail('user-sees', 'the success criteria hold no line with "User sees:" (what the user sees, first checked at the cheapest level)');
    } else if (seen.some((l) => l.text.includes('[what, where, when]'))) {
      fail('user-sees', 'the "User sees:" line is still the template placeholder "[what, where, when]"');
    }
  }

  // evals (Q7, acp.13): a plan that touches an AI-facing path (.planning/ai-surfaces.json) names its eval sets and has "## Evals".
  if (date >= EVALS_FROM) {
    const surf = aiSurfaceGlobs(ctx.root);
    if (surf.error) fail('evals', `.planning/ai-surfaces.json is not valid JSON (${surf.error}); fix the file (a trailing comma after a merge is the usual cause), the rule cannot run without it`);
    const globs = surf.globs.map(globToRegExp);
    const hits = files.filter((p) => globs.some((g) => g.test(p)));
    if (hits.length) {
      const shown = `${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', ...' : ''}`;
      const names = singleOrList(fm?.get('evals'));
      const secAt = doc.lines.findIndex((l, i) => !doc.fenced[i] && /^##\s+Evals\s*$/.test(l));
      if (!fm?.has('evals') || !names.length) fail('evals', `files_modified touches an AI-facing path (${shown}) but the frontmatter has no evals: <eval-set name> (names from .planning/EVALS.md)`);
      if (secAt < 0) fail('evals', `files_modified touches an AI-facing path (${shown}) but the plan has no section headed exactly "## Evals" (set, before score, after score, who accepts a drop)`);
      const sec = [];
      if (secAt >= 0) {
        for (let i = secAt + 1; i < doc.lines.length; i++) {
          if (!doc.fenced[i] && (/^#{1,2}\s/.test(doc.lines[i]) || /^<\/?[a-z_]+>/.test(doc.lines[i]))) break;
          sec.push(doc.lines[i]);
        }
        if (!sec.some((l) => l.trim())) fail('evals', 'the "## Evals" section is empty (set, the before and after command, both scores, who accepts a drop)');
      }
      // only a FOLDER entry (ending in / or with no extension) names a set the plan builds
      const folders = new Set(files.filter((p) => /\/$/.test(p) || !path.posix.extname(p.replace(/\/+$/, ''))).map((p) => p.replace(/\/+$/, '').split('/').pop()));
      const rows = evalSetRows(ctx.root);
      const required = new Map();
      for (const n of names) {
        const row = rows.get(n);
        if (!row && !folders.has(n)) fail('evals', `evals: "${n}" is not in the first column of the table in .planning/EVALS.md and the plan does not list that set's folder (a path ending in / or with no extension) in files_modified (a plan that builds a new set lists the folder)`);
        else if (row?.tbd && !folders.has(n)) fail('evals', `evals: "${n}" is marked "to be built" in .planning/EVALS.md: the plan must list that set's folder in files_modified to build it`);
        if (!row && !folders.has(n)) continue;
        required.set(n, row?.ready === 'yes' ? 'compare' : 'run');
      }
      if (secAt >= 0 && sec.some((l) => l.trim()) && names.length) {
        const joined = sec.join('\n').replace(/\\\r?\n\s*/g, ' ');
        if (acp14) checkEvalCommands(joined, required, fail);
        else {
          // Keep the acp.13 section-wide checks for plans through 2026-12-12.
          const needs = new Set(required.values());
          const cmpLines = joined.split('\n').filter((l) => /eval-compare\.mjs/.test(l));
          if (needs.has('compare') && !cmpLines.some((l) => /--before\b/.test(l) && /--after\b/.test(l) && /--max-drop\b/.test(l))) {
            fail('evals', 'a set with compare-ready yes needs an eval-compare.mjs command line in "## Evals" with --before, --after and --max-drop');
          }
          if (needs.has('run') && !/`[^`\n]+`/.test(joined)) {
            fail('evals', 'a set that is not compare-ready needs at least one command line in backticks in "## Evals" (its scripted or dry run, before and after)');
          }
        }
      }
    }
  }
  return fails;
}

// --probe (acp.6): re-count a plan's stated before-values at HEAD, without a shell.
const N_CLAIM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;
const BEFORE = new RegExp(String.raw`\(${N_CLAIM} before\)`, 'g');
const TESTS_BEFORE = new RegExp(String.raw`\(${N_CLAIM} tests before\)`, 'g');
const AFTER_WAVE = new RegExp(String.raw`\(${N_CLAIM} after wave [\w.-]+\)`, 'g');
const TEST_PATH = /[\w./@-]+\.(?:test|spec)\.[cm]?[jt]sx?(?!\w)/g;
const TEST_LINE = /^\s*(?:test|it)(?:\.(?:only|skip|todo|concurrent|fails))?\s*\(/;
const LOOP_LINE = /\bfor\s*\(|\bwhile\s*\(|\.forEach\s*\(|\.map\s*\(/;
const POSIX_CLASS = { space: String.raw`\s`, digit: '0-9', alpha: 'A-Za-z', alnum: 'A-Za-z0-9', upper: 'A-Z', lower: 'a-z' };

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/** Shell words as sh reads them (quotes, backslashes, an unquoted <); null on anything a shell would expand or chain. */
function shellWords(cmd) {
  const out = [];
  let cur = null;
  const add = (s) => { cur = (cur ?? '') + s; };
  const end = () => { if (cur !== null) out.push(cur); cur = null; };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (ch === "'") {
      const j = cmd.indexOf("'", i + 1);
      if (j < 0) return null;
      add(cmd.slice(i + 1, j));
      i = j;
    } else if (ch === '"') {
      let s = '';
      let j = i + 1;
      for (; j < cmd.length && cmd[j] !== '"'; j++) {
        if (cmd[j] === '$' || cmd[j] === '`') return null;
        if (cmd[j] === '\\' && '"\\$`'.includes(cmd[j + 1] ?? '')) j++;
        s += cmd[j];
      }
      if (j >= cmd.length) return null;
      add(s);
      i = j;
    } else if (ch === '\\') {
      if (i + 1 >= cmd.length) return null;
      add(cmd[++i]);
    } else if (/\s/.test(ch)) end();
    else if (ch === '<') { end(); out.push({ redirect: '<' }); }
    else if ('|;&$`>()*?[]{}~!#'.includes(ch)) return null;
    else add(ch);
  }
  end();
  return out;
}

/** A POSIX bracket expression at p[i] ('[') as a JS class: [source, next index]. A backslash is literal in it. */
function bracket(p, i) {
  let j = i + 1;
  let s = '[';
  if (p[j] === '^') { s += '^'; j++; }
  if (p[j] === ']') { s += '\\]'; j++; }
  for (; j < p.length && p[j] !== ']'; j++) {
    if (p[j] === '[' && p[j + 1] === ':') {
      const e = p.indexOf(':]', j + 2);
      const name = e < 0 ? '' : p.slice(j + 2, e);
      if (!(name in POSIX_CLASS)) throw new Error(`[:${name}:] not supported`);
      s += POSIX_CLASS[name];
      j = e + 1;
    } else if (p[j] === '[' && (p[j + 1] === '.' || p[j + 1] === '=')) throw new Error('collating elements not supported');
    else s += p[j] === '\\' || p[j] === '[' ? `\\${p[j]}` : p[j];
  }
  if (j >= p.length) throw new Error('an unclosed [');
  return [`${s}]`, j + 1];
}

/** A GNU grep BRE as a JS source: \| \( \) \{ \} \+ \? are operators, their bare forms literal. */
function breSource(p) {
  let s = '';
  let start = true; // the start of the RE or of a \( or \| branch: ^ anchors there, * is literal
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    const atStart = start;
    start = false;
    if (ch === '\\') {
      const n = p[++i];
      if (n === undefined) throw new Error('a trailing backslash');
      if (n === '|' || n === '(') { s += n; start = true; }
      else if ('){}+?'.includes(n)) s += n;
      else if (/[1-9wWsSbB]/.test(n)) s += `\\${n}`;
      else if (n === '<') s += String.raw`\b(?=\w)`;
      else if (n === '>') s += String.raw`\b(?<=\w)`;
      else s += escapeRe(n);
    } else if (ch === '[') {
      const [b, j] = bracket(p, i);
      s += b;
      i = j - 1;
    } else if (ch === '^') {
      s += atStart ? '^' : '\\^';
      start = atStart;
    } else if (ch === '$') {
      s += i === p.length - 1 || p.startsWith('\\)', i + 1) || p.startsWith('\\|', i + 1) ? '$' : '\\$';
    } else if (ch === '*') s += atStart ? '\\*' : '*';
    else if ('|(){}+?/'.includes(ch)) s += `\\${ch}`;
    else s += ch;
  }
  return s;
}

function grepRegExp(pattern, flags) {
  let src;
  if (flags.has('F')) src = escapeRe(pattern);
  else if (flags.has('E')) {
    src = pattern.replace(/\[:(\w+):\]/g, (m, name) => {
      if (!(name in POSIX_CLASS)) throw new Error(`[:${name}:] not supported`);
      return POSIX_CLASS[name];
    });
  } else src = breSource(pattern);
  if (flags.has('x')) src = `^(?:${src})$`;
  else if (flags.has('w')) src = String.raw`(?<!\w)(?:${src})(?!\w)`;
  return new RegExp(src, flags.has('i') ? 'is' : 's');
}

/** A before-command's count: { count }, { missing: FILE }, or null when it is not a probed form. */
function commandCount(cmd, root) {
  const w = shellWords(cmd.trim());
  if (!w || w.length < 3) return null;
  const fileOf = (f) => {
    if (typeof f !== 'string' || !f || f === '-') return null;
    const abs = path.resolve(root, f);
    if (!fs.existsSync(abs)) return { missing: f };
    return fs.statSync(abs).isFile() ? { abs } : null;
  };
  if (w[0] === 'wc') {
    if (w[1] !== '-l' && w[1] !== '-c') return null;
    const shape = w.length === 3 ? w[2] : w.length === 4 && w[2].redirect === '<' ? w[3] : null;
    const f = fileOf(shape);
    if (!f || f.missing) return f;
    const buf = fs.readFileSync(f.abs);
    if (w[1] === '-c') return { count: buf.length };
    let count = 0;
    for (const b of buf) if (b === 10) count++;
    return { count };
  }
  if (w[0] !== 'grep' || w.some((t) => typeof t !== 'string')) return null;
  const flags = new Set();
  let k = 1;
  for (; k < w.length && w[k].length > 1 && w[k].startsWith('-'); k++) {
    for (const f of w[k].slice(1)) {
      if (!'cFEivwx'.includes(f)) return null;
      flags.add(f);
    }
  }
  if (!flags.has('c') || (flags.has('F') && flags.has('E')) || w.length - k !== 2) return null;
  const f = fileOf(w[k + 1]);
  if (!f || f.missing) return f;
  let re;
  try {
    re = grepRegExp(w[k], flags);
  } catch {
    return null;
  }
  const lines = fs.readFileSync(f.abs, 'utf8').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  let count = 0;
  for (const l of lines) if (re.test(l.replace(/\r$/, '')) !== flags.has('v')) count++;
  return { count };
}

/** A test file's test( / it( lines, or null when a line count cannot stand for the runner's (.each, t.test(, a loop). */
function testLineCount(text) {
  const lines = text.split(/\r?\n/);
  if (text.includes('.each') || lines.some((l) => /\bt\.test\s*\(/.test(l))) return null;
  const indent = (l) => /^\s*/.exec(l)[0].length;
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!TEST_LINE.test(lines[i])) continue;
    count++;
    let d = indent(lines[i]);
    for (let j = i - 1; j >= 0 && d > 0; j--) {
      if (!lines[j].trim() || indent(lines[j]) >= d) continue;
      if (LOOP_LINE.test(lines[j])) return null;
      d = indent(lines[j]);
    }
  }
  return count;
}

/** The probe of one plan: { fails, warns, checked, unprobed }. */
export function probePlan(abs, ctx) {
  const doc = readDoc(fs.readFileSync(abs, 'utf8'));
  const fmEnd = doc.lines[0] === '---' ? doc.lines.indexOf('---', 1) : -1;
  const r = { fails: [], warns: [], checked: 0, unprobed: 0 };
  doc.lines.forEach((text, i) => {
    if (i <= fmEnd || doc.fenced[i]) return;
    const at = `line ${i + 1}`;
    for (const m of text.matchAll(BEFORE)) {
      const spans = [...text.slice(0, m.index).matchAll(/`([^`]*)`/g)];
      const cmd = spans.length ? spans[spans.length - 1][1] : '';
      const c = cmd ? commandCount(cmd, ctx.root) : null;
      if (!c) { r.unprobed++; continue; }
      r.checked++;
      if (c.missing) r.fails.push({ rule: 'n-before', detail: `${at}: ${c.missing} does not exist` });
      else if (c.count !== Number(m[1].replace(/,/g, ''))) {
        r.fails.push({ rule: 'n-before', detail: `${at}: ${cmd} gives ${c.count}, the plan states ${m[1]} before` });
      }
    }
    for (const m of text.matchAll(TESTS_BEFORE)) {
      const paths = [...text.slice(0, m.index).matchAll(TEST_PATH)];
      if (!paths.length) { r.unprobed++; continue; }
      const file = paths[paths.length - 1][0];
      const p = path.resolve(ctx.root, file);
      const n = isFile(p) ? testLineCount(fs.readFileSync(p, 'utf8')) : undefined;
      if (n === null) { r.unprobed++; continue; }
      r.checked++;
      if (n === undefined) r.warns.push({ rule: 'n-tests', detail: `${at}: ${file} does not exist` });
      else if (n !== Number(m[1].replace(/,/g, ''))) {
        r.warns.push({ rule: 'n-tests', detail: `${at}: ${file} has ${n} test( / it( lines, the plan states ${m[1]} tests before` });
      }
    }
    r.unprobed += [...text.matchAll(AFTER_WAVE)].length;
  });
  return r;
}

function displayPath(root, abs) {
  const rel = path.relative(root, abs);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? toPosix(rel) : toPosix(abs);
}

function usage(err, message) {
  err(`lint-plan: ${message}`);
  err(USAGE);
  return 2;
}

/**
 * The CLI. Returns the exit code; writes through out/err so the self-test can run it.
 * root is the repository root: plan paths, pins and the d-old search resolve from it.
 */
export function main(argv, { root = process.cwd(), out = console.log, err = console.error, firstCommit, devConfig, today } = {}) {
  if (argv.length === 0) return usage(err, 'no PLAN given');
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  const probe = argv.includes('--probe');
  const rest = argv.filter((a) => a !== '--probe');
  if (rest.length === 0) return usage(err, 'no PLAN given');
  const flag = rest.find((a) => a.startsWith('-'));
  if (flag) return usage(err, argv.length > 1 && ['--self-test', '--help'].includes(flag) ? `${flag} stands alone` : `unknown argument ${flag}`);
  const plans = [];
  for (const a of rest) {
    const abs = path.resolve(root, a);
    if (!isFile(abs)) return usage(err, `no such PLAN ${a}`);
    plans.push(abs);
  }
  const ctx = { root, tests: null, texts: new Map(), firstCommit, today };
  // the owner's off switch (2026-12-11): "acp_off": ["evals", ...], read ONLY from dev's committed .planning/config.json
  // (git show dev:.planning/config.json), never from the branch's own file (second review N2): a lane cannot switch off its own
  // rules. Only the acp.13 feature rules can be switched off (OFF_ALLOWED); a difference in the branch's own file warns.
  const off = new Set();
  const offList = (txt, label) => {
    let j;
    try { j = JSON.parse(txt); } catch (e) { out(`WARN ${label} is not valid JSON (${String(e.message).split('\n')[0]}); acp_off ignored`); return []; }
    const list = j?.acp_off;
    if (list === undefined) return [];
    if (!Array.isArray(list)) { out(`WARN ${label} acp_off is not an array of rule names; ignored`); return []; }
    return list;
  };
  const devTxt = (devConfig ?? gitDevConfig)(root);
  const devList = devTxt ? offList(devTxt, "dev's .planning/config.json") : [];
  for (const n of devList) {
    if (!RULES.includes(n)) out(`WARN dev's .planning/config.json acp_off: unknown rule ${JSON.stringify(n)} (rules: ${RULES.join(', ')})`);
    else if (!OFF_ALLOWED.includes(n)) out(`WARN dev's .planning/config.json acp_off: rule ${JSON.stringify(n)} is not a switchable feature (only ${OFF_ALLOWED.join(', ')}); ignored`);
    else { off.add(n); out(`rule ${n} switched off (dev's .planning/config.json acp_off)`); }
  }
  try {
    const cf = path.join(root, '.planning', 'config.json');
    if (isFile(cf)) {
      const own = JSON.parse(fs.readFileSync(cf, 'utf8'))?.acp_off;
      if (Array.isArray(own) && JSON.stringify([...own].sort()) !== JSON.stringify([...devList].sort())) {
        out(`WARN this branch's .planning/config.json acp_off (${own.join(', ') || 'empty'}) differs from dev's committed one (${devList.join(', ') || 'none'}); only dev's counts`);
      }
    }
  } catch { /* the branch's own file is not read for the switch; a broken one is not this rule's business */ }
  let failed = false;
  for (const abs of plans) {
    const shown = displayPath(root, abs);
    let fails;
    try {
      fails = lintPlan(abs, ctx);
    } catch (e) {
      fails = [{ rule: 'internal', detail: e.message }];
    }
    let probed = null;
    if (probe) {
      try {
        probed = probePlan(abs, ctx);
        fails.push(...probed.fails);
      } catch (e) {
        fails.push({ rule: 'internal', detail: `probe: ${e.message}` });
      }
    }
    fails = fails.filter((f) => !off.has(f.rule));
    const warned = fails.filter((f) => f.warn);
    fails = fails.filter((f) => !f.warn);
    if (fails.length === 0) out(`ok ${shown}`);
    else {
      failed = true;
      for (const f of fails) out(`FAIL ${shown} ${f.rule}: ${f.detail}`);
    }
    for (const w of warned) out(`WARN ${shown} ${w.rule}: ${w.detail}`);
    if (probed) {
      for (const w of probed.warns) out(`WARN ${shown} ${w.rule}: ${w.detail}`);
      out(`probe ${shown}: ${probed.checked} claims checked, ${probed.unprobed} not probed`);
    }
  }
  return failed ? 1 : 0;
}

const DIR = '.planning/phases/999-fixture';
const GOOD_DELTA = [
  '- ADDED: a new flag (src/tool.mjs; test: tests/pinned.test.mjs leg a)',
  '- MODIFIED: the cap was 3 -> it is 4 (src/tool.mjs; test: tests/pinned.test.mjs leg b; pins: tests/pinned.test.mjs:3; old: "OLD_GOOD_3")',
  '- REMOVED: the legacy switch (src/tool.mjs; test: none, nothing is left to run; pins: none, no test pins the switch; old: none, it had no literal)',
  '- REMOVED: nothing (the rest stays as it is)',
];

/** A fixture plan: the good one by default; each option breaks one thing. */
function fixture({
  omit = [],
  files = ['src/tool.mjs', 'tests/pinned.test.mjs'],
  taskFiles = [['src/tool.mjs'], ['tests/pinned.test.mjs']],
  delta = GOOD_DELTA,
  card = `@${DIR}/999-BASELINE.md`,
  expected = 'expected',
  pad = 0,
  probe = [],
  kind = null,
  actions = [],
  retakes = null,
  assume = ['- none: the plan relies only on our own code'],
  success = ['- User sees: the fixture holds.'],
  fmExtra = [],
  padBytes = 0,
  planNo = '01',
  extraSection = [],
} = {}) {
  const fm = {
    phase: 'phase: 999-fixture',
    plan: `plan: ${planNo}`,
    type: 'type: execute',
    wave: 'wave: 1',
    depends_on: 'depends_on: []',
    files_modified: ['files_modified:', ...files.map((f) => `  - ${f}`)].join('\n'),
    autonomous: 'autonomous: true',
    must_haves: 'must_haves:\n  truths:\n    - "the fixture holds"',
  };
  const L = ['---', ...FM_KEYS.filter((k) => !omit.includes(k)).map((k) => fm[k]), ...(kind ? [`phase_kind: ${kind}`] : []),
    ...(retakes ? ['pin_retakes:', ...retakes.map((r) => `  - ${r}`)] : []), ...fmExtra, '---', '',
    '<objective>', 'A fixture plan for the lint self-test.', '</objective>', '',
    ...(assume ? ['## Assumptions (outside our code)', ...assume, ''] : []), ...extraSection,
    '<behaviour_delta>', ...delta, '</behaviour_delta>', '',
    '<context>', `${card} (the card)`, '</context>', '', '<tasks>', ''];
  taskFiles.forEach((t, i) => {
    L.push('<task type="auto">', `  <name>Task ${i + 1}</name>`, `  <files>${t.join(', ')}</files>`, `  <action>${actions[i] ?? 'Do it.'}</action>`, '</task>', '');
  });
  L.push('</tasks>', '', '<verification>', `| gate | command | ${expected} |`, '|---|---|---|',
    '| tests | `node --test tests` | 5 passed |', ...probe, '</verification>', '', '<success_criteria>', ...success, '</success_criteria>');
  for (let i = 0; i < pad; i++) L.push(`note line ${i + 1}`);
  if (padBytes) L.push('x'.repeat(padBytes));
  return `${L.join('\n')}\n`;
}

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-plan-'));
  const failures = [];
  let fixturesPassed = 0;
  let probePassed = 0;
  let usagePassed = 0;
  const expect = (label, cond, detail = '') => {
    if (cond) out(`pass ${label}`);
    else { failures.push(label); err(`FAIL ${label} ${detail}`); }
    return cond;
  };
  const write = (rel, text) => {
    const p = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  const run = (argv) => {
    const got = [];
    const code = main(argv, { root: tmp, out: (s) => got.push(s), err: (s) => got.push(s) });
    return { code, got };
  };
  try {
    // The tree: a pinned test (5 lines, both literals), a stale one under __tests__/ (OLD_CAP_7),
    // two excluded copies of OLD_GOOD_3 inside searched dirs, and the card.
    write('tests/pinned.test.mjs', ['// fixture', "import test from 'node:test';", "const OLD = 'OLD_GOOD_3';",
      "const CAP = 'OLD_CAP_7';", 'test(OLD + CAP, () => {});'].join('\n') + '\n');
    write('src/__tests__/stale.ts', "export const cap = 'OLD_CAP_7';\n");
    write('tests/node_modules/pkg/x.test.mjs', "export const v = 'OLD_GOOD_3';\n");
    write('src/.next/x.test.mjs', "export const v = 'OLD_GOOD_3';\n");
    write(`${DIR}/999-BASELINE.md`, '# 999 baseline card (fixture)\n');
    // For pin_retakes (acp.9): one test file of each accepted shape.
    const RETAKES = ['src/__tests__/gate-a.test.mjs', 'src/lib/__tests__/pin-table.ts', 'tests/gate-b.spec.mjs',
      'src/gates/phase-gate.9999.ts', 'src/__tests__/gate-c.test.mjs'];
    for (const r of RETAKES) write(r, "export const PIN = 'abc123';\n");
    // For acp.12 evidence and strikes: a pack with a README, one without, a failure table, a new-approach file.
    write('evidence/pack-a/README.md', '# pack a\n');
    write('evidence/pack-b/shot.png', 'x');
    write('evidence/pack-c/README.md', '# pack c\n');
    write('notes/new-approach.md', '# a different approach\n');
    write('.planning/FAILURES.md', ['# Failures', '', '| date | plan | criterion | approach | pack | result |', '|---|---|---|---|---|---|',
      '| 2026-12-01 | 999-01 | A3 still size | crop then upscale | evidence/pack-a | fail |',
      '| 2026-12-02 | 999-02 | A3 still size | Crop then upscale | evidence/pack-a/ | fail |',
      '| 2026-12-02 | 999-02 | A1 gaze | gaze prompt | evidence/pack-c | fail |'].join('\n') + '\n');
    const A1 = '- A1: the model returns a PNG | probe: scratch run 2026-12-09, request id r1';
    const T1STOP = ['Probe the model first; STOP when the probe fails.'];
    // The reviewer's edge-case register (acp.12 review): one criterion, three rows, three packs; the old new_approach file.
    write('.planning/FAILURES.md', fs.readFileSync(path.join(tmp, '.planning/FAILURES.md'), 'utf8') + [
      '| 2026-12-01 | 999-01 | gaze at camera | stronger wording | `ev/p1` | FAIL |',
      '| 2026-12-02 | 999-02 | gaze at camera | stronger wording in caps | ./ev/p2/ | FAIL |',
      '| 2026-12-03 | 999-03 | gaze at camera | Stronger Wording | ev/p3 | FAIL |'].join('\n') + '\n');
    for (const e of ['p1', 'p2', 'p3']) write(`ev/${e}/README.md`, `# ${e}\n`);
    write('notes/old.md', '# an old approach\n');
    // firstCommit stub: notes/old.md was first committed before the latest row (2026-12-03), new-approach.md after; plans are new.
    const FC = (abs) => (/notes[\\/]old\.md$/.test(abs) ? '2026-11-01' : /notes[\\/]new-approach\.md$/.test(abs) ? '2026-12-05' : '');
    const BASE = countLines(fixture());
    // For the probe: a .each file, and a loop-made test shaped as svg-label-and-bar.187-45.test.mjs:377-384.
    write('tests/each.test.mjs', ["import test from 'node:test';", "test.each([[1], [2]])('case %i', () => {});",
      "test('one', () => {});"].join('\n') + '\n');
    write('tests/loop.test.mjs', ["import test from 'node:test';", "const CASES = ['a', 'b'];", 'for (const c of CASES) {',
      '  test(`case ${c}`, () => {});', '}'].join('\n') + '\n');

    const docs15 = Array.from({ length: 15 }, (_, i) => `docs/d${String(i + 1).padStart(2, '0')}.md`);
    const code11 = ['src/tool.mjs', 'tests/pinned.test.mjs', ...Array.from({ length: 9 }, (_, i) => `src/m${i + 3}.mjs`)];
    const feature6 = Array.from({ length: 6 }, (_, i) => [i % 2 ? 'tests/pinned.test.mjs' : 'src/tool.mjs']);
    const cardA = ['Do it; progress card step 1.', 'Do it; progress card step 2.'];
    const card6 = feature6.map((_, i) => `Do it; then the progress card step: task ${i + 1} and its hash.`);
    // [name, plan text, the one rule named (null: clean), FAIL lines, a detail one line holds]
    const cases = [
      ['good', fixture(), null, 0],
      ['fm', fixture({ omit: ['wave'] }), 'fm', 1],
      ['f-files', fixture({ files: docs15, taskFiles: [[docs15[0]], [docs15[1]]] }), 'f-files', 1],
      ['f-code', fixture({ files: code11 }), 'f-code', 1],
      ['f-tasks', fixture({ taskFiles: [['src/tool.mjs'], ['tests/pinned.test.mjs'], ['src/tool.mjs'], ['tests/pinned.test.mjs']] }), 'f-tasks', 1],
      ['t-files', fixture({ taskFiles: [['src/tool.mjs'], ['src/other.mjs']] }), 't-files', 1],
      ['delta', fixture({ delta: [...GOOD_DELTA,
        '- ADDED: a line that names no file (the tool; test: t1)',
        'ADDED:    x (tool.mjs; test:)',
        '- MODIFIED: y -> z (tool.mjs; test: none; pins: none, prose; old: none, prose)',
        '- ADDED: a probe (tool.mjs (the main entry); test: t2 (legs a, b))'] }), 'delta', 3],
      ['d-pins', fixture({ delta: [...GOOD_DELTA,
        '- MODIFIED: a -> b (tool.mjs; test: t1; old: none, prose)',
        'REMOVED: the old flag (tool.mjs; test: t1; old: none, prose)',
        'REMOVED: nothing but the old cap (tool.mjs; test: t1; old: none, prose)',
        '- MODIFIED: c -> d (tool.mjs; test: t1; pins: tests/pinned.test.mjs:9; old: none, prose)'] }), 'd-pins', 4],
      ['d-pins-path', fixture({ delta: [...GOOD_DELTA,
        '- MODIFIED: e -> f (tool.mjs; test: t1; pins: tests/missing.test.mjs:3; old: none, prose)'] }),
      'd-pins', 1, 'tests/missing.test.mjs does not exist'],
      ['d-old', fixture({ delta: [...GOOD_DELTA,
        '- MODIFIED: the cap was 7 -> 8 (tool.mjs; test: t1; pins: tests/pinned.test.mjs:3; old: "OLD_CAP_7")'] }),
      'd-old', 1, 'd-old: src/__tests__/stale.ts still holds the old value, not in pins'],
      ['gates', fixture({ expected: 'outcome' }), 'gates', 1],
      ['c-card', fixture({ card: `@${DIR}/999-MISSING-BASELINE.md` }), 'c-card', 1],
      ['size', fixture({ pad: 260 }), 'size', 1],
      // acp.8, phase_kind: feature: 11 code files and 6 tasks, each naming its card step, is clean; 7 tasks, a task
      // without the step, 15 files and an unknown kind each fail their one rule.
      ['feature', fixture({ kind: 'feature', files: code11, taskFiles: feature6, actions: card6 }), null, 0],
      ['feature f-tasks', fixture({ kind: 'feature', taskFiles: [...feature6, ['src/tool.mjs']], actions: [...card6, card6[0]] }), 'f-tasks', 1],
      ['feature t-card', fixture({ kind: 'feature', taskFiles: feature6.slice(0, 4), actions: [card6[0], 'Do it.', card6[2], 'Update 999-01-PROGRESS.md.'] }),
        't-card', 1, 'the task at line'],
      ['feature f-files', fixture({ kind: 'feature', files: [...code11, ...Array.from({ length: 4 }, (_, i) => `src/n${i + 1}.mjs`)], actions: card6 }),
        'f-files', 1],
      ['feature fm', fixture({ kind: 'features' }), 'fm', 1, 'phase_kind "features"'],
      // acp.9, pin_retakes: 10 code files plus 5 re-takes (15 if counted) is clean, a task may name a re-take; a non-test
      // path, a path also in files_modified and a missing test each fail p-retakes once.
      ['pin_retakes', fixture({ files: code11.slice(0, 10), retakes: RETAKES, taskFiles: [['src/tool.mjs'], [RETAKES[0], RETAKES[3]]] }), null, 0],
      ['p-retakes test', fixture({ retakes: ['src/other.mjs'] }), 'p-retakes', 1, 'src/other.mjs is not a test file'],
      ['p-retakes listed', fixture({ retakes: ['tests/pinned.test.mjs'] }), 'p-retakes', 1, 'is in files_modified too'],
      ['p-retakes missing', fixture({ retakes: ['src/__tests__/missing.test.mjs'] }), 'p-retakes', 1, 'missing.test.mjs does not exist'],
      // S1 size contract C1 (new plans): warn over 150 and FAIL over 180 lines or 25000 bytes; a feature plan warns over 220, FAILS over 250 lines or
      // 40000 bytes; a waiver warns.
      ['size warn', fixture({ pad: 165 - BASE }), null, 0],
      ['size 181 lines', fixture({ pad: 181 - BASE }), 'size', 1, 'over the plan cap 180 lines'],
      ['size bytes', fixture({ padBytes: 26000 }), 'size', 1, '25000 bytes'],
      ['size feature warn', fixture({ kind: 'feature', pad: 235 - BASE, actions: cardA }), null, 0],
      ['size feature 190 ok', fixture({ kind: 'feature', pad: 190 - BASE, actions: cardA }), null, 0],
      ['size feature fail', fixture({ kind: 'feature', pad: 252 - BASE, actions: cardA }), 'size', 1, 'feature plan cap 250 lines'],
      ['size feature bytes', fixture({ kind: 'feature', padBytes: 41000, actions: cardA }), 'size', 1, '40000 bytes'],
      ['size waiver', fixture({ pad: 260, fmExtra: ['size_waiver: "a table-heavy fixture"'] }), null, 0],
      ['size empty waiver', fixture({ pad: 260, fmExtra: ['size_waiver: ""'] }), 'size', 1],
      // acp.12 assume (Q1).
      ['assume missing', fixture({ assume: null }), 'assume', 1, 'no section headed exactly'],
      ['assume empty', fixture({ assume: [''] }), 'assume', 1, 'no "- " bullet'],
      ['assume probe', fixture({ assume: [A1, '- A2: the API paginates']}), 'assume', 1, 'A2 has no'],
      ['assume empty probe', fixture({ assume: ['- A1: the API paginates | probe:  ']}), 'assume', 1, 'A1 has no'],
      ['assume ok', fixture({ assume: [A1, '- A2: a column exists | probe: Task 1'], actions: T1STOP }), null, 0],
      ['assume task1', fixture({ assume: ['- A1: a column exists | probe: task 1 (the schema read)'] }), 'assume', 1, 'does not say "STOP when the probe fails"'],
      // N1 one trailing period on the none line; N3 "Do not STOP early" is not the STOP rule; N6 a "* " bullet; S6 a wrapped A-line.
      ['assume none period', fixture({ assume: ['- none: the plan relies only on our own code.'] }), null, 0],
      ['assume stop early', fixture({ assume: ['- A1: the API paginates | probe: Task 1'], actions: ['Probe it. Do not STOP early.'] }), 'assume', 1, 'STOP when the probe fails'],
      ['assume star bullet', fixture({ assume: ['* A1: the API paginates | probe: run r1'] }), 'assume', 1, 'no "- " bullet'],
      ['assume wrapped', fixture({ assume: ['- A1: the payment provider refunds a partial capture with the original key and returns the same', '  refund id on a retry | probe: .deploy-temp/999-10/refund-probe.json (run 2026-12-10)'] }), null, 0],
      ['assume placeholder', fixture({ assume: ['- A1: [what is assumed about a system outside our code] | probe: [file path, commit, run id, or Task 1]'] }), 'assume', 1, 'template placeholder'],
      ['user-sees placeholder', fixture({ success: ['- User sees: [what, where, when]; first checked by [the cheapest check]'] }), 'user-sees', 1, 'template placeholder'],
      // S5 follows_failure needs an A-line (the none line is refused); two failures need a probe that is not Task 1.
      ['assume follows none', fixture({ fmExtra: ['follows_failure: evidence/pack-c'] }), 'assume', 1, 'needs at least one'],
      ['assume strikes task1', fixture({ assume: ['- A1: a column exists | probe: Task 1'], actions: T1STOP, fmExtra: ['follows_failure: evidence/pack-a', 'new_approach: notes/new-approach.md'] }), 'assume', 1, 'not Task 1'],
      // acp.12 evidence (Q2) and strikes (Q3).
      ['evidence ok', fixture({ assume: [A1], fmExtra: ['follows_failure:', '  - evidence/pack-c', '  - evidence/pack-a/'], }), 'strikes', 1, 'a3 still size'],
      ['evidence readme', fixture({ assume: [A1], fmExtra: ['follows_failure: evidence/pack-b'] }), 'evidence', 1, 'no README.md'],
      ['evidence missing', fixture({ assume: [A1], fmExtra: ['follows_failure: [evidence/none]'] }), 'evidence', 1, 'is not a directory'],
      ['strikes cleared', fixture({ assume: [A1], fmExtra: ['follows_failure: evidence/pack-a', 'new_approach: notes/new-approach.md'] }), null, 0],
      ['strikes bad file', fixture({ assume: [A1], fmExtra: ['follows_failure: evidence/pack-a', 'new_approach: notes/nope.md'] }), 'strikes', 1],
      ['strikes single', fixture({ assume: [A1], fmExtra: ['follows_failure: evidence/pack-c'] }), null, 0],
      // acp.12 user-sees (Q6) and extra-plan.
      ['user-sees', fixture({ success: ['- All tests pass.'] }), 'user-sees', 1],
      ['extra-plan', fixture({ kind: 'feature', fmExtra: [], planNo: '05', actions: cardA }), 'extra-plan', 1, 'no extra_plan'],
      ['extra-plan ok', fixture({ kind: 'feature', fmExtra: ['extra_plan: "a second wave"'], planNo: '05', actions: cardA }), null, 0],
      ['extra-plan 04', fixture({ kind: 'feature', planNo: '04', actions: cardA }), null, 0],
      ['extra-plan not feature', fixture({ planNo: '09' }), null, 0],
    ];
    cases.forEach(([name, text, rule, count, holds], i) => {
      const rel = `${DIR}/999-${String(i + 1).padStart(2, '0')}-PLAN.md`;
      write(rel, text);
      const r = run([rel]);
      const fails = r.got.filter((l) => l.startsWith('FAIL '));
      const rules = [...new Set(fails.map((l) => (/^FAIL \S+ ([\w-]+):/.exec(l) ?? [])[1]))];
      const ok = rule === null
        ? r.code === 0 && r.got[0] === `ok ${rel}` && r.got.slice(1).every((l) => l.startsWith('WARN '))
        : r.code === 1 && rules.length === 1 && rules[0] === rule && fails.length === count &&
          (!holds || fails.some((l) => l.includes(holds)));
      if (expect(`fixture ${name}`, ok, `exit ${r.code}: ${r.got.join(' | ')}`)) fixturesPassed++;
    });

    // acp.12: assume and user-sees skip a plan first committed before 2026-12-10, apply to a newer one or a created: date.
    const oldPlan = fixture({ assume: null, success: ['- All tests pass.'] });
    const skipRel = `${DIR}/999-48-PLAN.md`;
    write(skipRel, oldPlan);
    const sk = (when, fmExtra, expectRules) => {
      const rel = `${DIR}/999-4${fmExtra ? '9' : '8'}-PLAN.md`;
      write(rel, fmExtra ? fixture({ assume: null, success: ['- All tests pass.'], fmExtra }) : oldPlan);
      const got = [];
      const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => when });
      const rules = got.filter((l) => l.startsWith('FAIL ')).map((l) => (/^FAIL \S+ ([\w-]+):/.exec(l) ?? [])[1]).sort().join(',');
      return { code, rules, ok: rules === expectRules };
    };
    // size_exception waives the size FAIL only for a plan before 2026-12-10; a new plan needs size_waiver.
    const exc = (when) => {
      const rel = DIR + '/999-47-PLAN.md';
      write(rel, fixture({ pad: 260, fmExtra: ['size_exception: "an old table-heavy plan"'], assume: null, success: ['- All tests pass.'] }));
      const got = [];
      const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => when });
      return { code, got };
    };
    const eo = exc('2026-12-09');
    if (expect('fixture size_exception old plan: no size FAIL (the old 400 cap)', !eo.got.some((l) => /^FAIL \S+ size:/.test(l)), eo.got.join(' | '))) fixturesPassed++;
    // S1: an old plan keeps the old caps: 260 lines is over 250 without an exception, 190 lines (over the new 180) is clean.
    const oldSize = (pad, fmExtra = []) => {
      const rel = DIR + '/999-46-PLAN.md';
      write(rel, fixture({ pad, fmExtra, assume: null, success: ['- All tests pass.'] }));
      const got = [];
      const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => '2026-12-09' });
      return { code, got };
    };
    const o1 = oldSize(260 - BASE);
    if (expect('fixture old plan 260 lines: FAIL size at the old 250 cap', o1.got.some((l) => /^FAIL \S+ size:.*250/.test(l)), o1.got.join(' | '))) fixturesPassed++;
    const o2 = oldSize(190 - BASE);
    if (expect('fixture old plan 190 lines: clean, no size line (the new 180 cap does not apply)', o2.code === 0 && !o2.got.some((l) => / size:/.test(l)), o2.got.join(' | '))) fixturesPassed++;
    const o3 = oldSize(410 - BASE, ['size_exception: "an old table-heavy plan"']);
    if (expect('fixture old plan 410 lines with size_exception: FAIL over the old 400', o3.got.some((l) => /^FAIL \S+ size:.*400/.test(l)), o3.got.join(' | '))) fixturesPassed++;

    // The reviewer's edge plans (acp.12 review), through the date stub FC: [name, plan, the rules that FAIL, a detail one line holds].
    const EDGE = '.planning/phases/997-edge';
    const edge = [
      ['edge 01 none line with a period', fixture(), '', null],
      ['edge 03 strikes dodge by listing one pack', fixture({ fmExtra: ['follows_failure: ev/p3'] }), 'assume,evidence,strikes', 'ev/p1, ev/p2'],
      ['edge 04 three packs, no new_approach', fixture({ fmExtra: ['follows_failure:', '  - "ev/p1"', '  - ev/p2/', '  - ev/p3'] }), 'assume,strikes', 'failed 3 times'],
      ['edge 05 an old new_approach', fixture({ assume: [A1], fmExtra: ['follows_failure: [ev/p1, ev/p2, ev/p3]', 'new_approach: notes/old.md'] }), 'strikes', 'on or after 2026-12-03'],
      ['edge 08 new_approach in brackets, old file', fixture({ assume: [A1], fmExtra: ['follows_failure: [ev/p1, ev/p2, ev/p3]', 'new_approach: [notes/old.md]'] }), 'strikes', 'on or after 2026-12-03'],
      ['edge 08 new_approach in brackets, new file', fixture({ assume: [A1], fmExtra: ['follows_failure: [ev/p1, ev/p2, ev/p3]', 'new_approach: [notes/new-approach.md]'] }), '', null],
      ['edge 09 feature plan 21 with no recut file', fixture({ kind: 'feature', planNo: '21', actions: cardA }), 'extra-plan', 'no extra_plan'],
    ];
    edge.forEach(([name, text, want, holds], i) => {
      const rel = `${EDGE}/997-${String(i + 1).padStart(2, '0')}-PLAN.md`;
      write(rel, text);
      const got = [];
      const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: FC });
      const rules = [...new Set(got.filter((l) => l.startsWith('FAIL ')).map((l) => (/^FAIL \S+ ([\w-]+):/.exec(l) ?? [])[1]))].sort().join(',');
      const wantSorted = want.split(',').filter(Boolean).sort().join(',');
      if (expect(`fixture ${name}`, rules === wantSorted && (code === 0) === (want === '') && (!holds || got.some((l) => l.includes(holds))),
        `want "${want}" got "${rules}" exit ${code}: ${got.join(' | ')}`)) fixturesPassed++;
    });
    // S7: a *-RECUT.md in the plan's directory that names the plan id skips extra-plan for that plan only.
    write('.planning/phases/998-recut/998-RECUT.md', '# re-cut\nThe plan 998-01 was re-cut from 998-03.\n');
    for (const [id, want] of [['998-01', ''], ['998-02', 'extra-plan']]) {
      const rel = `.planning/phases/998-recut/${id}-PLAN.md`;
      write(rel, fixture({ kind: 'feature', planNo: '21', actions: cardA }));
      const rr = run([rel]);
      const rules = [...new Set(rr.got.filter((l) => l.startsWith('FAIL ')).map((l) => (/^FAIL \S+ ([\w-]+):/.exec(l) ?? [])[1]))].join(',');
      if (expect(`fixture recut ${id}: ${want || 'clean'}`, rules === want, rr.got.join(' | '))) fixturesPassed++;
    }
    const en = exc('2026-12-10');
    if (expect('fixture size_exception new plan: still FAIL size', en.got.some((l) => /^FAIL \S+ size:/.test(l)), en.got.join(' | '))) fixturesPassed++;
    for (const [name, when, fmx, want] of [['old commit skips', '2026-12-09', null, ''], ['new commit applies', '2026-12-10', null, 'assume,user-sees'],
      ['uncommitted applies', '', null, 'assume,user-sees'], ['git missing applies', null, null, 'assume,user-sees'],
      ['created date applies', '2026-12-09', ['created: 2026-12-10'], 'assume,user-sees']]) {
      const r = sk(when, fmx, want);
      if (expect(`fixture date ${name}`, r.ok, `rules "${r.rules}" want "${want}"`)) fixturesPassed++;
    }

    // acp.13 evals (Q7): AI-facing globs from .planning/ai-surfaces.json, set names from .planning/EVALS.md, plans created from 2026-12-11.
    write('.planning/ai-surfaces.json', JSON.stringify({ globs: ['src/ai/**', 'prompts/*.md', '**/planner-*.ts'] }));
    write('.planning/EVALS.md', ['# Eval sets', '', '| set | what | run | compare-ready |', '|---|---|---|---|',
      '| planner-quality | Planner plans | npm run eval:planner | no |', '| `handle-mode` | handle mode | npm run eval:handle | no |',
      '| gated-set | a converted set | node run.mjs | yes |', '| gated-set-2 | another converted set | node run2.mjs | yes |',
      '| future-set | later | to be built | to be built |'].join('\n') + '\n');
    const AI = ['src/ai/planner.ts', 'tests/pinned.test.mjs'];
    const EV = ['## Evals', '', 'Set planner-quality: before 0.82, after 0.84 (`npm run eval:planner`, before and after); a worse score blocks unless the owner accepts.', ''];
    const EV_PROSE = ['## Evals', '', 'Set planner-quality: before 0.82, after 0.84; a worse score blocks unless the owner accepts.', ''];
    const EV_GATE = ['## Evals', '', 'Set gated-set, before and after:', '', '`node scripts/framework/eval-compare.mjs --before a.json --after b.json --max-drop 0.02`', ''];
    const EV_GATE_BAD = ['## Evals', '', 'Set gated-set: `node scripts/framework/eval-compare.mjs --before a.json --after b.json` and `npm run eval:x`', ''];
    const EV_EMPTY = ['## Evals', ''];
    const G = (extra) => ({ files: AI, taskFiles: [AI], ...extra });
    const evalCases = [
      ['no AI path: silent', fixture(), '', 0, null],
      ['AI path, no key, no section', fixture({ files: AI, taskFiles: [AI] }), 'evals', 2, 'no evals:'],
      ['AI path, key, no section', fixture({ files: AI, taskFiles: [AI], fmExtra: ['evals: planner-quality'] }), 'evals', 1, 'exactly "## Evals"'],
      ['AI path, section, no key', fixture({ files: AI, taskFiles: [AI], extraSection: EV }), 'evals', 1, 'no evals:'],
      ['AI path, known set as a single value', fixture({ files: AI, taskFiles: [AI], fmExtra: ['evals: planner-quality'], extraSection: EV }), '', 0, null],
      ['AI path, two known sets as a list (one backticked in the table)', fixture({ files: AI, taskFiles: [AI], fmExtra: ['evals:', '  - planner-quality', '  - handle-mode'], extraSection: EV }), '', 0, null],
      ['AI path, unknown set', fixture({ files: AI, taskFiles: [AI], fmExtra: ['evals: story-writer'], extraSection: EV }), 'evals', 1, 'evals: "story-writer" is not'],
      ['AI path, new set built by the plan (folder listed)', fixture({ files: [...AI, 'evals/story-writer/'], taskFiles: [AI], fmExtra: ['evals: [story-writer]'], extraSection: EV }), '', 0, null],
      ['prompts/*.md glob; the table header word is no set', fixture({ files: ['prompts/scene.md', 'tests/pinned.test.mjs'], taskFiles: [['prompts/scene.md', 'tests/pinned.test.mjs']], fmExtra: ['evals: set'], extraSection: EV }), 'evals', 1, 'evals: "set" is not'],
      ['a ** glob in the middle', fixture({ files: ['src/lib/planner-plan.ts', 'tests/pinned.test.mjs'], taskFiles: [['src/lib/planner-plan.ts', 'tests/pinned.test.mjs']] }), 'evals', 2, 'src/lib/planner-plan.ts'],
      ['yes set, eval-compare line with --before --after --max-drop', fixture(G({ fmExtra: ['evals: gated-set'], extraSection: EV_GATE })), '', 0, null],
      ['yes set, backticked commands but eval-compare has no --max-drop', fixture(G({ fmExtra: ['evals: gated-set'], extraSection: EV_GATE_BAD })), 'evals', 1, 'with --before, --after and --max-drop'],
      ['yes set, prose only', fixture(G({ fmExtra: ['evals: gated-set'], extraSection: EV_PROSE })), 'evals', 1, 'eval-compare.mjs command line'],
      ['no set, prose without a backticked command', fixture(G({ fmExtra: ['evals: planner-quality'], extraSection: EV_PROSE })), 'evals', 1, 'at least one command line in backticks'],
      ['an empty ## Evals', fixture(G({ fmExtra: ['evals: planner-quality'], extraSection: EV_EMPTY })), 'evals', 1, 'section is empty'],
      ['a file path in files_modified is no set (evals: fit-texts.ts)', fixture({ files: [...AI, 'src/ai/fit-texts.ts'], taskFiles: [AI], fmExtra: ['evals: [fit-texts.ts]'], extraSection: EV }), 'evals', 1, 'evals: "fit-texts.ts" is not'],
      ['a "to be built" set without its folder', fixture(G({ fmExtra: ['evals: future-set'], extraSection: EV })), 'evals', 1, 'marked "to be built"'],
      ['a "to be built" set with its folder listed', fixture({ files: [...AI, 'evals/future-set/'], taskFiles: [AI], fmExtra: ['evals: [future-set]'], extraSection: EV }), '', 0, null],
      ['prompts/*.md does not cross folders', fixture({ files: ['prompts/deep/scene.md', 'tests/pinned.test.mjs'], taskFiles: [['prompts/deep/scene.md', 'tests/pinned.test.mjs']] }), '', 0, null],
    ];
    evalCases.forEach(([name, text, want, count, holds], i) => {
      const rel = `.planning/phases/996-evals/996-${String(i + 1).padStart(2, '0')}-PLAN.md`;
      write(rel, text);
      const got = [];
      const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => '2026-12-11' });
      const fl = got.filter((l) => l.startsWith('FAIL '));
      const rules = [...new Set(fl.map((l) => (/^FAIL \S+ ([\w-]+):/.exec(l) ?? [])[1]))].join(',');
      if (expect(`fixture evals ${name}`, rules === want && fl.length === count && (code === 0) === (want === '') && (!holds || got.some((l) => l.includes(holds))),
        `want "${want}" x${count} got "${rules}" x${fl.length} exit ${code}: ${got.join(' | ')}`)) fixturesPassed++;
    });
    // acp.14 N8: the command strings are fixture data only. Check both the exit code and the particular set or size diagnostic.
    const n8 = (label, text, expected, first = '2026-12-13', today = first) => {
      const rel = '.planning/phases/996-evals/996-33-PLAN.md';
      write(rel, text);
      const got = [];
      const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => first, today, devConfig: () => '' });
      const messages = got.filter((l) => !l.startsWith('ok ')).map((l) => l.replace(rel + ' ', ''));
      const ok = code === Number(expected.some((s) => s.startsWith('FAIL '))) && messages.length === expected.length &&
        expected.every((s, i) => messages[i].startsWith(s));
      if (expect(`fixture N8 ${label}`, ok, `exit ${code}: ${got.join(' | ')}`)) fixturesPassed++;
    };
    const evPlan = (sets, lines, fm = []) => fixture(G({ fmExtra: [`evals: [${sets}]`, ...fm], extraSection: ['## Evals', ...lines] }));
    const cmp = 'node scripts/framework/eval-compare.mjs --before a.json --after b.json --max-drop 0';
    const dry = 'PLANNER_EVALS=scripted npx vitest run --config vitest.evals.config.ts > before.log 2>&1';
    const manual = (s) => evPlan('planner-quality', [s]);
    const missing = (name) => [`FAIL evals: "${name}"`];
    const bare = 'Scores go to `SUMMARY.md`.';
    for (const bad of [bare, '`logs/before.json` and `after.json`', '`before and after`', '`PLANNER_EVALS=scripted`',
      '`npm run`', '`node`', '`node --version`', '`' + cmp + '`', '`node scripts/framework/eval-compare.mjs`', dry,
      '`./results/summary notes.md`', '`node "my path/eval-compare.mjs" --before a --after b --max-drop 0`', '<!-- `node dry.mjs` -->',
      '`./data/results.json - before and after`', '`./2026 - before.json`', '`node --version 2>&1`']) {
      n8(`no dry run in ${bad}`, manual(bad), missing('planner-quality'));
    }
    for (const cmd of [dry, 'npm run eval:planner', 'node knowledge/scripts/guide/eval.mjs --dry', 'node --test eval.test.mjs',
      'STORY_EVAL=scripted STORY_EVAL_OUT=<new file> npx vitest run --config vitest.quality-eval.config.ts', 'python3 eval.py --dry',
      'node knowledge/scripts/guide/eval.mjs --dry && ' + cmp, './scripts/run-evals --dry']) {
      n8(`runner ${cmd}`, manual('Before and after: `' + cmd + '`'), []);
    }
    const mixed = 'planner-quality, gated-set';
    const gated = 'Set gated-set: `' + cmp + '`';
    const runPlanner = '- planner-quality: `' + dry + '`';
    n8('one command for each mixed set', evPlan(mixed, [runPlanner, gated]), []);
    n8('inline backticked labels', evPlan(mixed, ['`planner-quality`: `node run.mjs`; `gated-set`: `' + cmp + '`']), []);
    n8('bold set cannot supply the prior run', evPlan(mixed, ['- planner-quality: ' + bare, '- **Set gated-set:** `node test.mjs`', gated]), missing('planner-quality'));
    n8('inline set cannot supply the prior run', evPlan(mixed, ['- planner-quality: `SUMMARY.md`, gated-set: `node test.mjs`', gated]), missing('planner-quality'));
    n8('same line with two labels', evPlan(mixed, [gated + ', planner-quality: `npm run eval:planner`']), []);
    n8('per-set comparator placeholders', evPlan('gated-set', [gated.replace('a.json', '<before>').replace('b.json', '<after>')]), []);
    n8('no flags borrowed from prose', evPlan('gated-set', [gated.replace(' --max-drop 0', '') + ' with --max-drop 0']), missing('gated-set'));
    n8('one mixed set cannot supply both commands', evPlan(mixed, [gated + ' and `npm run eval:x`', '- planner-quality: ' + bare]), missing('planner-quality'));
    n8('comparator on wrong set', evPlan(mixed, [runPlanner + ' and `' + cmp + '`', 'Set gated-set: ' + bare]), missing('gated-set'));
    n8('separate labels, wrapped line and plain checker', evPlan(mixed, ['### `gated-set`', cmp.replace(' --after', ' \\\n --after'),
      '- **planner-quality**:', '  Before and after: `npm run eval:planner`']), []);
    n8('incomplete comparator', evPlan(mixed, [runPlanner, gated.replace(' --max-drop 0', '')]), missing('gated-set'));
    n8('two gated sets need two checks', evPlan('gated-set, gated-set-2', ['- gated-set-2: `' + cmp + '`']), missing('gated-set'));
    n8('two independently gated sets', evPlan('gated-set, gated-set-2', [gated, '- gated-set-2: `' + cmp.replace('a.json', 'c.json') + '`']), []);
    n8('two dry sets need two runs', evPlan('planner-quality, handle-mode', [runPlanner]), missing('handle-mode'));
    n8('two dry sets with their own runs', evPlan('planner-quality, handle-mode', [runPlanner, '- handle-mode: `npm run eval:handle`']), []);
    n8('old command rule through Dec 12', manual(bare), [], '2026-12-12');
    n8('undated draft on Dec 12', manual(bare), [], '', '2026-12-12');
    n8('undated draft on Dec 13', manual(bare), missing('planner-quality'), '', '2026-12-13');
    n8('created Dec 12, committed Dec 13', evPlan('planner-quality', [bare], ['created: 2026-12-12']), []);
    n8('backdating does not evade N8', evPlan('planner-quality', [bare], ['created: 2026-12-11']), ['FAIL fm: created:', ...missing('planner-quality')]);
    n8('invalid created day cannot waive N8', evPlan('planner-quality', [bare], ['created: 2026-12-00']), missing('planner-quality'));

    const sized = (lines, bytes, kind = null, reason = '"a required table"') => {
      const base = fixture({ kind, actions: cardA, fmExtra: [`size_waiver: ${reason}`] });
      const prefix = base + '\n'.repeat(lines - countLines(base) - 1) + 'é';
      return prefix + 'x'.repeat(bytes - Buffer.byteLength(prefix) - 1) + '\n';
    };
    n8('both ceilings exactly, explicit warning', sized(400, 60000), ['WARN size: 400 lines / 60000 bytes']);
    n8('line ceiling alone', sized(401, 20000), ['FAIL size: 401 lines / 20000 bytes']);
    n8('feature byte ceiling alone, UTF-8', sized(100, 60001, 'feature'), ['FAIL size: 100 lines / 60001 bytes']);
    n8('blank reason', sized(190, 20000, null, '"  "'), ['FAIL size:']);
    n8('comment is not a reason', sized(190, 20000, null, '# why'), ['FAIL size:']);
    n8('null and comment are not a reason', sized(190, 20000, null, 'null # later'), ['FAIL size:']);
    n8('quoted issue reference is a reason', sized(190, 20000, null, '"#42 requires the table"'), ['WARN size:']);
    n8('old waiver still warns above both ceilings', sized(401, 60001), ['WARN size: 401 lines / 60001 bytes'], '2026-12-12');
    // A plan first committed on 2026-12-10 is before the evals rule; created: 2026-12-11 applies even with an older commit.
    const evalOld = (when, fmx) => {
      const rel = '.planning/phases/996-evals/996-30-PLAN.md';
      write(rel, fixture({ files: AI, taskFiles: [AI], fmExtra: fmx }));
      const got = [];
      main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => when });
      return got.filter((l) => /^FAIL \S+ evals:/.test(l)).length;
    };
    if (expect('fixture evals plan first committed 2026-12-10: silent', evalOld('2026-12-10', []) === 0)) fixturesPassed++;
    if (expect('fixture evals created: 2026-12-11 with an older commit: applies', evalOld('2026-12-10', ['created: 2026-12-11']) === 2)) fixturesPassed++;
    // N1: a valid created: date decides alone (it wins over the first-commit date).
    if (expect('fixture evals created: 2026-12-10 with a first commit 2026-12-11: silent (the date decides alone)', evalOld('2026-12-11', ['created: 2026-12-10']) === 0)) fixturesPassed++;
    // S6: invalid JSON in ai-surfaces.json is a FAIL naming the file, not a silent switch-off.
    write('.planning/ai-surfaces.json', '{ "globs": ["src/ai/**",] }');
    if (expect('fixture evals invalid ai-surfaces.json: a FAIL line naming the file', evalOld('2026-12-11', []) === 1)) fixturesPassed++;
    // The owner's off switch: acp_off, read ONLY from dev's committed config (second review N2); a branch's own file does not count.
    write('.planning/ai-surfaces.json', JSON.stringify({ globs: ['src/ai/**'] }));
    {
      const rel = '.planning/phases/996-evals/996-31-PLAN.md';
      write(rel, fixture({ files: AI, taskFiles: [AI] }));
      const runOff = (devCfg, ownCfg) => {
        if (ownCfg === null) { try { fs.rmSync(path.join(tmp, '.planning/config.json')); } catch { /* none */ } } else write('.planning/config.json', JSON.stringify(ownCfg));
        const got = [];
        const code = main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => '2026-12-11', devConfig: () => devCfg });
        return { code, got };
      };
      const a = runOff(JSON.stringify({ acp_off: ['evals', 'bogus-rule', 'size'] }), null);
      if (expect('fixture acp_off (dev config): evals does not run, one "switched off" line, an unknown name and a non-feature rule warn, exit 0',
        a.code === 0 && a.got.includes("rule evals switched off (dev's .planning/config.json acp_off)") && a.got.some((l) => l.startsWith('WARN') && l.includes('unknown rule "bogus-rule"')) &&
        a.got.some((l) => l.startsWith('WARN') && l.includes('rule "size" is not a switchable feature')) && !a.got.some((l) => l.startsWith('FAIL ')), a.got.join(' | '))) fixturesPassed++;
      const b = runOff('{}', { acp_off: ['evals'] });
      if (expect("fixture acp_off: the branch's own config.json does not switch evals off (dev's has none): evals FAILs, a warning names the difference",
        b.code === 1 && b.got.some((l) => /^FAIL \S+ evals:/.test(l)) && !b.got.some((l) => l.includes('switched off')) && b.got.some((l) => l.startsWith('WARN') && l.includes('differs from dev')), b.got.join(' | '))) fixturesPassed++;
      const c = runOff('', null);
      if (expect('fixture acp_off: no dev config at all (a repo with no dev branch): nothing switched off', c.code === 1 && !c.got.some((l) => l.includes('switched off')), c.got.join(' | '))) fixturesPassed++;
    }
    // N1 (second review): a created: date more than one day older than the file's first commit (today when uncommitted) FAILs and the commit date decides
    const backdate = (when, fmx, today) => {
      const rel = '.planning/phases/996-evals/996-32-PLAN.md';
      write(rel, fixture({ files: AI, taskFiles: [AI], fmExtra: fmx }));
      const got = [];
      main([rel], { root: tmp, out: (l) => got.push(l), err: (l) => got.push(l), firstCommit: () => when, devConfig: () => '', today });
      return got;
    };
    {
      const g1 = backdate('2026-12-11', ['created: 2026-11-01']);
      if (expect('fixture created: 2026-11-01 with a first commit 2026-12-11: a FAIL "days older", and the commit date decides (evals applies)',
        g1.some((l) => /^FAIL \S+ fm: created: 2026-11-01 is 40 days older than the plan's first commit \(2026-12-11\)/.test(l)) && g1.filter((l) => /^FAIL \S+ evals:/.test(l)).length === 2, g1.join(' | '))) fixturesPassed++;
      const g2 = backdate('2026-12-11', ['created: 2026-12-10']);
      if (expect('fixture created: one day before the first commit: no backdating FAIL', !g2.some((l) => l.includes('days older')), g2.join(' | '))) fixturesPassed++;
      const g3 = backdate('', ['created: 2026-12-01'], '2026-12-11');
      if (expect('fixture an uncommitted plan with created: 10 days before today: FAIL (today stands for the commit date)', g3.some((l) => /^FAIL \S+ fm: created: 2026-12-01 is 10 days older than the plan's first commit \(2026-12-11, today: not committed yet\)/.test(l)), g3.join(' | '))) fixturesPassed++;
    }
    fs.rmSync(path.join(tmp, '.planning/config.json'), { force: true });
    write('.planning/ai-surfaces.json', JSON.stringify({ globs: ['src/ai/**', 'prompts/*.md', '**/planner-*.ts'] }));
    // No .planning/ai-surfaces.json: the rule is silent.
    fs.renameSync(path.join(tmp, '.planning/ai-surfaces.json'), path.join(tmp, '.planning/ai-surfaces.off'));
    if (expect('fixture evals without ai-surfaces.json: silent', evalOld('2026-12-11', []) === 0)) fixturesPassed++;
    if (expect('globToRegExp: ** crosses folders, * does not, a trailing /** is the content',
      globToRegExp('src/ai/**').test('src/ai/a/b.ts') && !globToRegExp('src/*.ts').test('src/a/b.ts') && globToRegExp('**/x.md').test('x.md') &&
      globToRegExp('**/x.md').test('a/b/x.md') && !globToRegExp('src/ai/**').test('src/air/a.ts') && globToRegExp('a.b').test('a.b') && !globToRegExp('a.b').test('axb'))) fixturesPassed++;

    // The probe: p1's five claim lines (3 checked, 2 not probed: a pipe, a .each file), then one change each.
    const P = ['`grep -c "OLD_GOOD_3\\|OLD_CAP_7" tests/pinned.test.mjs` (2 before)', '`wc -l tests/pinned.test.mjs` (5 before)',
      'tests/pinned.test.mjs (1 tests before)', '`git log --oneline | wc -l` (7 before)', 'tests/each.test.mjs (2 tests before)'];
    const p2 = [P[0].replace('(2 before)', '(3 before)'), ...P.slice(1)];
    const probeCases = [
      ['p1', P, true, (r, rel) => r.code === 0 && r.got.includes(`ok ${rel}`) && r.got.includes(`probe ${rel}: 3 claims checked, 2 not probed`) &&
        !r.got.some((l) => /^(FAIL|WARN) /.test(l))],
      ['p2', p2, true, (r, rel) => r.code === 1 && r.got.filter((l) => l.startsWith('FAIL ')).length === 1 &&
        r.got.some((l) => l.startsWith(`FAIL ${rel} n-before: line `) && l.includes('gives 2, the plan states 3 before'))],
      ['p3', P.map((l, i) => (i === 2 ? l.replace('(1 tests', '(4 tests') : l)), true, (r) => r.code === 0 && !r.got.some((l) => l.startsWith('FAIL ')) &&
        r.got.filter((l) => l.startsWith('WARN ')).length === 1 &&
        r.got.some((l) => /^WARN \S+ n-tests: line \d+: tests\/pinned\.test\.mjs has 1 test\( \/ it\( lines, the plan states 4 tests before$/.test(l))],
      ['p4', ['`wc -l tests/missing.txt` (0 before)'], true, (r, rel) => r.code === 1 && r.got.filter((l) => l.startsWith('FAIL ')).length === 1 &&
        r.got.some((l) => l.startsWith(`FAIL ${rel} n-before:`) && l.includes('does not exist'))],
      ['p5', p2, false, (r, rel) => r.code === 0 && r.got.length === 1 && r.got[0] === `ok ${rel}`],
      ['p6', ['tests/loop.test.mjs (2 tests before)'], true, (r, rel) => r.code === 0 && r.got.includes(`ok ${rel}`) &&
        r.got.includes(`probe ${rel}: 0 claims checked, 1 not probed`) && !r.got.some((l) => l.startsWith('WARN '))],
    ];
    probeCases.forEach(([name, lines, withProbe, ok], i) => {
      const rel = `${DIR}/999-${String(i + 51)}-PLAN.md`;
      write(rel, fixture({ probe: lines }));
      const r = run(withProbe ? ['--probe', rel] : [rel]);
      if (expect(`probe ${name}`, ok(r, rel), `exit ${r.code}: ${r.got.join(' | ')}`)) probePassed++;
    });

    const usageCases = [['no arguments', []], ['--bogus', ['--bogus']], ['a missing PLAN', [`${DIR}/999-99-PLAN.md`]]];
    for (const [name, argv] of usageCases) {
      const r = run(argv);
      if (expect(`usage ${name}`, r.code === 2 && r.got.some((l) => l.startsWith('usage:')), `exit ${r.code}: ${r.got.join(' | ')}`)) usagePassed++;
    }
    const alone = run(['--probe']);
    if (expect('usage --probe alone', alone.code === 2 && alone.got.some((l) => l.endsWith('no PLAN given')) &&
      alone.got.some((l) => l.startsWith('usage:')), `exit ${alone.code}: ${alone.got.join(' | ')}`)) usagePassed++;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  expect('fixtures deleted', !fs.existsSync(tmp));
  out(`self-test: ${fixturesPassed} fixture checks, ${probePassed} probe checks and ${usagePassed} usage checks passed, ${failures.length} failed`);
  return failures.length === 0 ? 0 : 1;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = import.meta.filename ?? '';
if (invoked && (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self)) {
  process.exitCode = main(process.argv.slice(2));
}
