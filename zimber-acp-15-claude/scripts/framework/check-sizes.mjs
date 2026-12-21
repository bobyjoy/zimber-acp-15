#!/usr/bin/env node
// scripts/framework/check-sizes.mjs — GSD-ACP size caps (phase 189).
//
// Checks the framework's small files against their line and byte caps:
// the state index, the roadmap index, every workstream digest and stream roadmap,
// and, one file at a time, a plan or a summary written after adoption.
// Existing oversized plans and summaries are never rewritten; there is no bulk mode.
// acp.32: --added REF also lists files added since REF (committed and staged) that the weight guard refuses
// (.planning/ACP-SETUP.md, Repo weight and scratch); it reads git through node:child_process.
// Node 22 ESM, only node:fs, node:path, node:os, node:process and node:child_process. Not a git hook.
// Contract: .claude/get-shit-done/references/read-contract.md section 4.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { execFileSync, spawnSync } from 'node:child_process';

/** Caps: lines and bytes. A file is OVER when either is exceeded. */
export const INDEX = { name: 'INDEX', glob: '.planning/STATE.md', lines: 40, bytes: 4000 };
export const ROADMAP_INDEX = { name: 'ROADMAP_INDEX', glob: '.planning/ROADMAP.md', lines: 80, bytes: 16000 };
export const DIGEST = { name: 'DIGEST', glob: '.planning/workstreams/*/STATE.md', lines: 100, bytes: 12000 };
export const STREAM_ROADMAP = { name: 'STREAM_ROADMAP', glob: '.planning/workstreams/*/ROADMAP.md', lines: 200, bytes: 24000 };
export const PLAN = { name: 'PLAN', glob: '*-PLAN.md', lines: 250, bytes: 40000 };
export const PLAN_EXCEPTION = { name: 'PLAN_EXCEPTION', glob: '*-PLAN.md with size_exception: or size_waiver:', lines: 400, bytes: 60000 };
// acp.12 S1: ONE backstop for every plan; the real size contract (C1) lives in lint-plan and quality-rules.md.
export const SUMMARY = { name: 'SUMMARY', glob: '*-SUMMARY.md', lines: 120, bytes: 16000 };
export const CAPS = { INDEX, ROADMAP_INDEX, DIGEST, STREAM_ROADMAP, PLAN, PLAN_EXCEPTION, SUMMARY };

export const NOT_ADOPTED =
  'not adopted yet (no .planning/workstreams/): see .planning/FRAMEWORK.md';

const USAGE =
  'usage: node scripts/framework/check-sizes.mjs [--file PATH [--cap N] | --digest WS_ID | --added REF | --self-test | --help]';

const HELP = `${USAGE}

Run from the repository root.

  (no arguments)      check .planning/STATE.md (${INDEX.lines} lines / ${INDEX.bytes} bytes),
                      .planning/ROADMAP.md (${ROADMAP_INDEX.lines} / ${ROADMAP_INDEX.bytes}),
                      every .planning/workstreams/*/STATE.md (${DIGEST.lines} / ${DIGEST.bytes})
                      and every .planning/workstreams/*/ROADMAP.md (${STREAM_ROADMAP.lines} / ${STREAM_ROADMAP.bytes})
  --file PATH         check one file; the cap is inferred from the name:
                        *-PLAN.md ${PLAN.lines} / ${PLAN.bytes}, or ${PLAN_EXCEPTION.lines} / ${PLAN_EXCEPTION.bytes} when the
                        frontmatter has a "size_waiver: <reason>" (or an older plan's "size_exception: <reason>") line;
                        ONE backstop for every plan, lint-plan holds the size contract (C1);
                        *-SUMMARY.md ${SUMMARY.lines} / ${SUMMARY.bytes}; the four framework files as above
  --cap N             with --file: the line cap (required when the name gives none);
                      the byte cap stays the inferred one, or is unchecked
  --digest WS_ID      check .planning/workstreams/WS_ID/STATE.md
  --added REF         list files added in REF...HEAD and in the index that the weight guard refuses
                      (evidence folders, over the size limit; .planning/ACP-SETUP.md, Repo weight and scratch);
                      exit 1 when any, 0 when none or when the guard is off (no setup block)
  --self-test         write fixtures to the OS temp dir, assert the verdicts, delete them

Without .planning/workstreams/ the default and --digest modes print
"${NOT_ADOPTED}" and exit 0.
Output: one line per file, "ok|OVER path lines/cap bytes/cap" (or "MISSING path").
Exit 0 when every file is ok, 1 when any is OVER or MISSING, 2 on bad arguments.`;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

/** Lines as an editor shows them: a final newline does not start a line. */
export function countLines(text) {
  if (text.length === 0) return 0;
  const parts = text.split(/\r?\n/);
  if (parts[parts.length - 1] === '') parts.pop();
  return parts.length;
}

/** True when a line of the YAML frontmatter matches re. */
function frontmatterHas(text, re) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return false;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---') return false;
    if (re.test(lines[i])) return true;
  }
  return false;
}

/** True when the YAML frontmatter carries a non-empty size_exception: or (acp.12) size_waiver: reason. */
export function hasSizeException(text) {
  return frontmatterHas(text, /^(size_exception|size_waiver):\s*\S/);
}

/** The cap a path implies, or null when the name gives none. */
export function inferCap(filePath, text) {
  const p = toPosix(path.normalize(filePath));
  const parts = p.split('/');
  const base = parts[parts.length - 1];
  const parent = parts[parts.length - 2];
  const grand = parts[parts.length - 3];
  if (grand === 'workstreams' && base === 'STATE.md') return DIGEST;
  if (grand === 'workstreams' && base === 'ROADMAP.md') return STREAM_ROADMAP;
  if (parent === '.planning' && base === 'STATE.md') return INDEX;
  if (parent === '.planning' && base === 'ROADMAP.md') return ROADMAP_INDEX;
  if (base.endsWith('-PLAN.md')) {
    if (hasSizeException(text ?? '')) return PLAN_EXCEPTION;
    return PLAN;
  }
  if (base.endsWith('-SUMMARY.md')) return SUMMARY;
  return null;
}

/** One verdict: { ok, missing, path, lines, bytes, cap }. */
export function checkOne(absPath, displayPath, cap) {
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return { ok: false, missing: true, path: displayPath, cap };
  }
  const buf = fs.readFileSync(absPath);
  const text = buf.toString('utf8');
  const resolved = cap ?? inferCap(absPath, text);
  const lines = countLines(text);
  const bytes = buf.length;
  const overLines = resolved.lines != null && lines > resolved.lines;
  const overBytes = resolved.bytes != null && bytes > resolved.bytes;
  return { ok: !overLines && !overBytes, missing: false, path: displayPath, lines, bytes, cap: resolved };
}

export function formatVerdict(v) {
  if (v.missing) return `MISSING ${v.path}`;
  const lc = v.cap.lines ?? '-';
  const bc = v.cap.bytes ?? '-';
  return `${v.ok ? 'ok' : 'OVER'} ${v.path} ${v.lines}/${lc} ${v.bytes}/${bc}`;
}

// ---- acp.32 weight guard ----

export const WEIGHT_SETUP_FILE = '.planning/ACP-SETUP.md';
export const WEIGHT_WHERE = `${WEIGHT_SETUP_FILE}, Repo weight and scratch`;

/** The setup object from the first json fence under the "## Repo weight" heading; null with no block; bad json throws. */
export function weightSetup(text) {
  const lines = text.split(/\r?\n/);
  const h = lines.findIndex((l) => /^##\s+Repo weight/.test(l));
  if (h < 0) return null;
  let i = h + 1;
  while (i < lines.length && !/^##\s/.test(lines[i]) && !/^```json\s*$/.test(lines[i])) i++;
  if (i >= lines.length || !/^```json\s*$/.test(lines[i])) return null;
  const body = [];
  for (i++; i < lines.length && !/^```/.test(lines[i]); i++) body.push(lines[i]);
  return JSON.parse(body.join('\n'));
}

/** A small glob: ** any depth (a leading ** then slash may match nothing), * no slash. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Rows {path, bytes, status} -> the refused ones {path, why}; only status A counts. */
export function addedWeight(rows, setup) {
  const folders = (setup.evidenceFolders ?? []).map((f) => globToRegExp(`**/${f.endsWith('/') ? f + '**' : f}`));
  const allow = (setup.allow ?? []).map(globToRegExp);
  const limit = setup.addedFileLimitBytes;
  const refused = [];
  for (const r of rows) {
    if (r.status !== 'A') continue;
    const p = r.path;
    if (folders.some((re) => re.test(p))) { refused.push({ path: p, why: 'under an evidence folder' }); continue; }
    if (limit != null && r.bytes > limit && !allow.some((re) => re.test(p))) {
      refused.push({ path: p, why: `${r.bytes} bytes, over the ${limit} limit and not allow-listed` });
    }
  }
  return refused;
}

/** Added files (status A) from one raw diff: rows {path, sha, status}. */
function rawAdded(cwd, args) {
  const buf = execFileSync('git', ['diff', '--raw', '--no-abbrev', '--no-renames', '--diff-filter=A', '-z', ...args],
    { cwd, maxBuffer: 1 << 28 });
  const parts = buf.toString('utf8').split('\0');
  const rows = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const m = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) (\w)/.exec(parts[i]);
    if (m) rows.push({ path: parts[i + 1], sha: m[1], status: m[2] });
  }
  return rows;
}

/** Rows {path, bytes, status} added in a git range (REF...HEAD) and, unless cached is false, in the index; sizes by one cat-file --batch-check over stdin. */
export function addedRows(cwd, range, { cached = true } = {}) {
  const raw = [...rawAdded(cwd, [range]), ...(cached ? rawAdded(cwd, ['--cached']) : [])];
  const seen = new Set();
  const uniq = raw.filter((r) => (seen.has(r.path) ? false : (seen.add(r.path), true)));
  if (uniq.length === 0) return [];
  const sizes = new Map();
  const res = spawnSync('git', ['cat-file', '--batch-check'], {
    cwd, input: [...new Set(uniq.map((r) => r.sha))].join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28,
  });
  if (res.error || res.status !== 0) throw new Error(`git cat-file --batch-check failed: ${String(res.error?.message || res.stderr || `exit ${res.status}`).split('\n')[0]}`);
  for (const l of (res.stdout || '').split('\n')) {
    const m = /^([0-9a-f]+) \w+ (\d+)$/.exec(l);
    if (m) sizes.set(m[1], Number(m[2]));
  }
  // Fail closed: a size that could not be read never counts as 0 (a missing object prints "<sha> missing").
  const unknown = uniq.find((r) => !sizes.has(r.sha));
  if (unknown) throw new Error(`git cat-file --batch-check gave no size for ${unknown.path}`);
  return uniq.map((r) => ({ path: r.path, bytes: sizes.get(r.sha), status: r.status }));
}

function addedMode(root, ref, out, err) {
  const file = path.join(root, WEIGHT_SETUP_FILE);
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  let setup;
  try { setup = weightSetup(text); } catch { err(`weight guard: bad json in ${WEIGHT_SETUP_FILE}`); return 1; }
  if (!setup) { out('weight guard off: no setup block'); return 0; }
  let rows;
  try { rows = addedRows(root, `${ref}...HEAD`); } catch (e) { err(`check-sizes: git failed for --added ${ref}: ${String(e.message).split('\n')[0]}`); return 2; }
  const refused = addedWeight(rows, setup);
  if (refused.length === 0) { out(`weight: 0 refused (${rows.length} added)`); return 0; }
  for (const r of refused) out(`refused ${r.path}: ${r.why}`);
  out(`${refused.length} refused; folders, limit and allow list: ${WEIGHT_WHERE}`);
  return 1;
}

function parseArgs(argv) {
  const opts = { mode: 'default' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') opts.mode = 'help';
    else if (a === '--self-test') opts.mode = 'self-test';
    else if (a === '--file') { opts.mode = 'file'; opts.file = next(); }
    else if (a === '--digest') { opts.mode = 'digest'; opts.digest = next(); }
    else if (a === '--added') { opts.mode = 'added'; opts.added = next(); }
    else if (a === '--cap') {
      const v = next();
      if (!/^\d+$/.test(v) || Number(v) < 1) throw new Error('--cap must be a positive integer');
      opts.cap = Number(v);
    } else throw new Error(`unknown argument ${a}`);
  }
  if (opts.cap != null && opts.mode !== 'file') throw new Error('--cap is only valid with --file');
  if (opts.mode === 'digest' && !/^[A-Za-z0-9._-]+$/.test(opts.digest)) {
    throw new Error('WS_ID may hold only letters, digits, dot, dash and underscore');
  }
  if (opts.mode === 'digest' && /^\.+$/.test(opts.digest)) throw new Error('WS_ID may not be dots only');
  return opts;
}

/**
 * The CLI. Returns the exit code; writes through out/err so the self-test can run it.
 * root is the repository root (the directory holding .planning/).
 */
export function main(argv, { root = process.cwd(), out = console.log, err = console.error } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`check-sizes: ${e.message}`);
    err(USAGE);
    return 2;
  }
  if (opts.mode === 'help') { out(HELP); return 0; }
  if (opts.mode === 'self-test') return selfTest(out, err);
  if (opts.mode === 'added') return addedMode(root, opts.added, out, err);

  const planning = path.join(root, '.planning');
  const wsRoot = path.join(planning, 'workstreams');
  const verdicts = [];

  if (opts.mode === 'file') {
    const abs = path.resolve(root, opts.file);
    const display = toPosix(path.relative(root, abs)) || opts.file;
    let cap = null;
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const inferred = inferCap(abs, fs.readFileSync(abs, 'utf8'));
      if (opts.cap != null) cap = { name: 'CLI', lines: opts.cap, bytes: inferred ? inferred.bytes : null };
      else cap = inferred;
      if (!cap) {
        err(`check-sizes: no cap is inferred from the name ${display}; pass --cap N`);
        err(USAGE);
        return 2;
      }
    }
    verdicts.push(checkOne(abs, display, cap));
  } else {
    if (!fs.existsSync(planning)) {
      err('check-sizes: no .planning/ here; run from the repository root');
      return 2;
    }
    if (!fs.existsSync(wsRoot)) { out(NOT_ADOPTED); return 0; }
    if (opts.mode === 'digest') {
      const abs = path.join(wsRoot, opts.digest, 'STATE.md');
      verdicts.push(checkOne(abs, toPosix(path.relative(root, abs)), DIGEST));
    } else {
      verdicts.push(checkOne(path.join(planning, 'STATE.md'), '.planning/STATE.md', INDEX));
      verdicts.push(checkOne(path.join(planning, 'ROADMAP.md'), '.planning/ROADMAP.md', ROADMAP_INDEX));
      const ids = fs.readdirSync(wsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory()).map((d) => d.name).sort();
      for (const id of ids) {
        for (const [file, cap] of [['STATE.md', DIGEST], ['ROADMAP.md', STREAM_ROADMAP]]) {
          const abs = path.join(wsRoot, id, file);
          verdicts.push(checkOne(abs, toPosix(path.relative(root, abs)), cap));
        }
      }
    }
  }
  for (const v of verdicts) out(formatVerdict(v));
  return verdicts.every((v) => v.ok) ? 0 : 1;
}

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-sizes-'));
  const failures = [];
  const expect = (label, cond, detail = '') => {
    if (cond) out(`pass ${label}`);
    else { failures.push(label); err(`FAIL ${label} ${detail}`); }
  };
  const lines = (n, width = 20) => Array.from({ length: n }, (_, i) => `line ${i + 1} `.padEnd(width, 'x')).join('\n') + '\n';
  const run = (argv) => {
    const got = [];
    const code = main(argv, { root: tmp, out: (s) => got.push(s), err: (s) => got.push(s) });
    return { code, text: got.join('\n') };
  };
  try {
    fs.mkdirSync(path.join(tmp, '.planning'), { recursive: true });

    // Not adopted: no .planning/workstreams/.
    let r = run([]);
    expect('not-adopted default exits 0 with the notice', r.code === 0 && r.text === NOT_ADOPTED, r.text);
    r = run(['--digest', 'ws']);
    expect('not-adopted --digest exits 0 with the notice', r.code === 0 && r.text === NOT_ADOPTED, r.text);

    // Digest: 100 lines ok, 101 lines OVER.
    const ws = path.join(tmp, '.planning', 'workstreams', 'ws');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'STATE.md'), lines(100));
    r = run(['--digest', 'ws']);
    expect('100-line digest exits 0', r.code === 0 && r.text.startsWith('ok .planning/workstreams/ws/STATE.md 100/100 '), r.text);
    fs.writeFileSync(path.join(ws, 'STATE.md'), lines(101));
    r = run(['--digest', 'ws']);
    expect('101-line digest exits 1', r.code === 1 && r.text.startsWith('OVER .planning/workstreams/ws/STATE.md 101/100 '), r.text);
    fs.writeFileSync(path.join(ws, 'STATE.md'), lines(100).replace(/\n/g, '\r\n'));
    r = run(['--digest', 'ws']);
    expect('CRLF 100-line digest counts 100 lines', r.code === 0 && r.text.includes(' 100/100 '), r.text);
    r = run(['--digest', 'nope']);
    expect('absent digest exits 1 as MISSING', r.code === 1 && r.text === 'MISSING .planning/workstreams/nope/STATE.md', r.text);

    // Plan: 260 lines is OVER without size_exception, ok with it.
    const planDir = path.join(tmp, '.planning', 'phases', '999-fixture');
    fs.mkdirSync(planDir, { recursive: true });
    // 260 lines in total: 4 frontmatter lines (5 with the exception) plus the body.
    const planBody = (fm) => `---\nphase: 999-fixture\nplan: 01\n${fm}---\n` + lines(256 - (fm ? 1 : 0));
    fs.writeFileSync(path.join(planDir, '999-01-PLAN.md'), planBody(''));
    fs.writeFileSync(path.join(planDir, '999-02-PLAN.md'), planBody('size_exception: a table-heavy fixture\n'));
    r = run(['--file', '.planning/phases/999-fixture/999-01-PLAN.md']);
    expect('260-line plan without size_exception exits 1', r.code === 1 && r.text.startsWith('OVER ') && r.text.includes(' 260/250 '), r.text);
    r = run(['--file', '.planning/phases/999-fixture/999-02-PLAN.md']);
    expect('260-line plan with size_exception exits 0', r.code === 0 && r.text.startsWith('ok ') && r.text.includes(' 260/400 '), r.text);
    // acp.12: size_waiver waives like size_exception; S1: a feature plan gets no larger cap here.
    fs.writeFileSync(path.join(planDir, '999-03-PLAN.md'), planBody('size_waiver: a long data table\n'));
    r = run(['--file', '.planning/phases/999-fixture/999-03-PLAN.md']);
    expect('260-line plan with size_waiver exits 0', r.code === 0 && r.text.startsWith('ok ') && r.text.includes(' 260/400 '), r.text);
    fs.writeFileSync(path.join(planDir, '999-04-PLAN.md'), planBody('phase_kind: feature\n'));
    r = run(['--file', '.planning/phases/999-fixture/999-04-PLAN.md']);
    expect('260-line feature plan exits 1 at the one 250 backstop', r.code === 1 && r.text.startsWith('OVER ') && r.text.includes(' 260/250 '), r.text);

    // Index: 50 lines, 5000 bytes: OVER on both lines (40) and bytes (4000).
    fs.writeFileSync(path.join(tmp, '.planning', 'STATE.md'), lines(50, 99));
    r = run(['--file', '.planning/STATE.md']);
    expect('50-line 5000-byte index exits 1', r.code === 1 && r.text === 'OVER .planning/STATE.md 50/40 5000/4000', r.text);
    // Bytes alone: 30 lines, 5000 bytes.
    fs.writeFileSync(path.join(tmp, '.planning', 'STATE.md'), lines(25, 199));
    r = run(['--file', '.planning/STATE.md']);
    expect('byte cap alone trips the index', r.code === 1 && r.text === 'OVER .planning/STATE.md 25/40 5000/4000', r.text);

    // Default mode with workstreams: the two indexes, the digest, the stream roadmap.
    fs.writeFileSync(path.join(tmp, '.planning', 'STATE.md'), lines(40));
    fs.writeFileSync(path.join(tmp, '.planning', 'ROADMAP.md'), lines(80));
    fs.writeFileSync(path.join(ws, 'STATE.md'), lines(100));
    fs.writeFileSync(path.join(ws, 'ROADMAP.md'), lines(200));
    r = run([]);
    expect('default mode exits 0 with four ok lines', r.code === 0 && r.text.split('\n').filter((l) => l.startsWith('ok ')).length === 4, r.text);
    fs.writeFileSync(path.join(ws, 'ROADMAP.md'), lines(201));
    r = run([]);
    expect('default mode exits 1 on a 201-line stream roadmap', r.code === 1 && r.text.includes('OVER .planning/workstreams/ws/ROADMAP.md 201/200 '), r.text);

    // --cap on a name with no inferred cap; a name with none and no --cap is a usage error.
    fs.writeFileSync(path.join(tmp, 'summary.md'), lines(150));
    r = run(['--file', 'summary.md', '--cap', '200']);
    expect('--cap 200 on a 150-line template exits 0', r.code === 0 && r.text.startsWith('ok summary.md 150/200 '), r.text);
    r = run(['--file', 'summary.md']);
    expect('no inferable cap without --cap exits 2', r.code === 2, r.text);
    r = run(['--bogus']);
    expect('a bad argument exits 2 with the usage line', r.code === 2 && r.text.includes('usage:'), r.text);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  expect('fixtures deleted', !fs.existsSync(tmp));
  out(failures.length === 0 ? 'self-test: all passed' : `self-test: ${failures.length} failed`);
  return failures.length === 0 ? 0 : 1;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
const self = import.meta.filename ?? '';
if (invoked && (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self)) {
  process.exitCode = main(process.argv.slice(2));
}
