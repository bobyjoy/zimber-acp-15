#!/usr/bin/env node
// scripts/framework/eval-compare.mjs — GSD-ACP generic before/after eval comparison (acp.13, quality rule Q7).
//
// node scripts/framework/eval-compare.mjs --before FILE --after FILE [--max-drop N] [--allow-missing ID,ID]
// Each FILE is JSON: {"score": number} or {"cases": [{"id": string, "score": number, "pass"?: boolean}], "score"?: number}.
// With cases in BOTH files the overall is the mean over the SHARED case ids; a top-level "score" present in both files is
// compared too and either drop fails. A file without cases is compared by its "score".
// Prints one line per case whose score or pass changed, then one summary line:
//   eval-compare: before B after A drop D (max M) -> ok|REGRESSION
// Exit 0 ok; 1 when an overall score drops by more than N (default 0) or any case goes from pass true to anything but
// pass true in a case both files hold; 2 on bad input or usage, or "case sets differ" (a before case missing after, a passed
// one marked LOST, unless listed in --allow-missing; the missing case is checked BEFORE the drop, so it exits 2, not 1). Exit 1 and exit 2 are BOTH a STOP; --allow-missing only with a written
// reason in the plan's eval-SET Gates row (second review S1). Node 22 ESM, builtins only. --self-test runs inline fixtures.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const USAGE = 'usage: node scripts/framework/eval-compare.mjs --before FILE --after FILE [--max-drop N] [--allow-missing ID,ID] | --self-test | --help';

const HELP = `${USAGE}

FILE is {"score": number} or {"cases": [{"id": string, "score": number, "pass"?: boolean}], "score"?: number}.
Overall = the mean over the cases both files share (a top-level "score" in both is compared too), else the "score". One line per case whose score or pass changed, then
  eval-compare: before B after A drop D (max M) -> ok|REGRESSION
Exit 1 (REGRESSION) when drop > N (default 0) or a case present in both files goes from pass true to anything but true;
2 on bad input or when a before case is missing after (case sets differ; a passed one is marked LOST) unless --allow-missing ID,ID.
Exit 1 and exit 2 are both a STOP. --allow-missing only with a written reason in the plan's eval-SET Gates row; the verifier reads it.`;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Parse and validate one result file's JSON; returns { score, cases: Map(id -> { score, pass }) } or throws an Error with a one-line reason. */
export function parseResult(text, where = 'input') {
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new Error(`${where}: not JSON (${e.message.split('\n')[0]})`);
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(`${where}: expected a JSON object`);
  const cases = new Map();
  if (j.cases !== undefined) {
    if (!Array.isArray(j.cases)) throw new Error(`${where}: "cases" is not an array`);
    for (const c of j.cases) {
      if (!c || typeof c.id !== 'string' || !c.id) throw new Error(`${where}: a case has no string "id"`);
      if (!isNum(c.score)) throw new Error(`${where}: case "${c.id}" has no numeric "score"`);
      if (c.pass !== undefined && typeof c.pass !== 'boolean') throw new Error(`${where}: case "${c.id}" has a non-boolean "pass"`);
      if (cases.has(c.id)) throw new Error(`${where}: case id "${c.id}" appears twice`);
      cases.set(c.id, { score: c.score, pass: c.pass });
    }
  }
  let score;
  const top = j.score;
  if (j.score !== undefined) {
    if (!isNum(j.score)) throw new Error(`${where}: "score" is not a number`);
    score = j.score;
  } else if (cases.size > 0) {
    score = [...cases.values()].reduce((a, c) => a + c.score, 0) / cases.size;
  } else {
    throw new Error(`${where}: no "score" and no cases`);
  }
  return { score, top, cases };
}

const fmt = (n) => String(Math.round(n * 1e6) / 1e6);

/** Compare two parsed results; { lines, regression, drop, differ }. allowMissing: a Set of before ids allowed to be absent after. */
export function compare(before, after, maxDrop = 0, allowMissing = new Set()) {
  const lines = [];
  let passRegress = false;
  const missing = [];
  const ids = [...new Set([...before.cases.keys(), ...after.cases.keys()])];
  for (const id of ids) {
    const b = before.cases.get(id);
    const a = after.cases.get(id);
    if (!b) { lines.push(`case ${id}: new, score ${fmt(a.score)}${a.pass === undefined ? '' : ` pass ${a.pass}`}`); continue; }
    if (!a) {
      const allowed = allowMissing.has(id);
      const lost = b.pass === true && !allowed;
      if (lost) passRegress = true;
      if (!allowed) missing.push(id);
      lines.push(`case ${id}: missing after, was score ${fmt(b.score)}${b.pass === undefined ? '' : ` pass ${b.pass}`}${allowed ? ' (allowed)' : lost ? ' (LOST)' : ''}`);
      continue;
    }
    const scoreChanged = b.score !== a.score;
    const passChanged = b.pass !== a.pass;
    if (!scoreChanged && !passChanged) continue;
    const lost = b.pass === true && a.pass !== true;
    if (lost) passRegress = true;
    lines.push(`case ${id}: score ${fmt(b.score)} -> ${fmt(a.score)}${passChanged ? `, pass ${b.pass} -> ${a.pass}${lost ? ' (LOST)' : ''}` : ''}`);
  }
  let bScore = before.score;
  let aScore = after.score;
  let differ = missing.length > 0;
  const both = before.cases.size > 0 && after.cases.size > 0;
  if (both) {
    const shared = [...before.cases.keys()].filter((id) => after.cases.has(id));
    if (shared.length === 0) differ = true;
    else {
      bScore = shared.reduce((x, id) => x + before.cases.get(id).score, 0) / shared.length;
      aScore = shared.reduce((x, id) => x + after.cases.get(id).score, 0) / shared.length;
    }
  }
  let regression = passRegress;
  // a 1e-9 slack so a drop equal to the limit is not tipped over by floating-point noise
  if (both && before.top !== undefined && after.top !== undefined) {
    const td = before.top - after.top;
    const bad = td > maxDrop + 1e-9;
    if (bad) regression = true;
    lines.push(`eval-compare: top-level score before ${fmt(before.top)} after ${fmt(after.top)} drop ${fmt(td)} (max ${fmt(maxDrop)}) -> ${bad ? 'REGRESSION' : 'ok'}`);
  }
  const drop = bScore - aScore;
  if (drop > maxDrop + 1e-9) regression = true;
  lines.push(`eval-compare: before ${fmt(bScore)} after ${fmt(aScore)} drop ${fmt(drop)} (max ${fmt(maxDrop)}) -> ${regression ? 'REGRESSION' : 'ok'}`);
  if (differ) lines.push(`eval-compare: case sets differ (missing after: ${missing.length ? missing.join(', ') : 'no shared case'}); this is a STOP (exit 2, like exit 1): fix the run. --allow-missing ID,ID only with a written reason in the plan's eval-SET Gates row (the verifier reads it)`);
  return { lines, regression, drop, differ };
}

/** The CLI. Returns the exit code. */
export function main(argv, { out = console.log, err = console.error } = {}) {
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  const o = { before: null, after: null, maxDrop: 0 };
  let allow = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--allow-missing') {
      if (v === undefined || v.startsWith('--')) { err('eval-compare: --allow-missing needs ID,ID'); return 2; }
      i++;
      allow = new Set([...allow, ...v.split(',').map((x) => x.trim()).filter(Boolean)]);
    } else if (a === '--before' || a === '--after' || a === '--max-drop') {
      if (v === undefined || (v.startsWith('--') && a !== '--max-drop')) { err(`eval-compare: ${a} needs a value`); err(USAGE); return 2; }
      i++;
      if (a === '--max-drop') {
        const n = Number(v);
        if (v.trim() === '' || !Number.isFinite(n) || n < 0) { err(`eval-compare: --max-drop ${v} is not a number of 0 or more`); return 2; }
        o.maxDrop = n;
      } else o[a.slice(2)] = v;
    } else { err(`eval-compare: unknown argument ${a}`); err(USAGE); return 2; }
  }
  if (!o.before || !o.after) { err('eval-compare: give both --before FILE and --after FILE'); err(USAGE); return 2; }
  let b;
  let a;
  try {
    b = parseResult(fs.readFileSync(o.before, 'utf8'), `--before ${o.before}`);
    a = parseResult(fs.readFileSync(o.after, 'utf8'), `--after ${o.after}`);
  } catch (e) {
    err(`eval-compare: ${e.message}`);
    return 2;
  }
  const r = compare(b, a, o.maxDrop, allow);
  for (const l of r.lines) out(l);
  if (r.differ) return 2; // a case missing after (even a LOST one) is exit 2; the texts treat exit 1 and exit 2 alike: a STOP
  return r.regression ? 1 : 0;
}

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-compare-'));
  const failures = [];
  let passed = 0;
  const expect = (label, cond, detail = '') => {
    if (cond) { passed++; out(`pass ${label}`); } else { failures.push(label); err(`FAIL ${label} ${detail}`); }
  };
  const w = (name, obj) => { const p = path.join(tmp, name); fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj)); return p; };
  const run = (argv) => {
    const got = [];
    const code = main(argv, { out: (s) => got.push(s), err: (s) => got.push(s) });
    return { code, got, text: `exit ${code}: ${got.join(' | ')}` };
  };
  try {
    const c = (id, score, pass) => (pass === undefined ? { id, score } : { id, score, pass });
    const b1 = w('b1.json', { cases: [c('a', 1, true), c('b', 0.5, true), c('c', 0, false)] });
    const same = run(['--before', b1, '--after', b1]);
    expect('e1 identical results: one summary line, ok, exit 0', same.code === 0 && same.got.length === 1 &&
      same.got[0] === 'eval-compare: before 0.5 after 0.5 drop 0 (max 0) -> ok', same.text);
    const a2 = w('a2.json', { cases: [c('a', 1, true), c('b', 0.75, true), c('c', 0.25, false)] });
    const up = run(['--before', b1, '--after', a2]);
    expect('e2 improvement: two case lines, drop negative (mean 0.5 -> 0.666667), ok', up.code === 0 && up.got.length === 3 &&
      up.got[0] === 'case b: score 0.5 -> 0.75' && up.got[1] === 'case c: score 0 -> 0.25' && up.got[2] === 'eval-compare: before 0.5 after 0.666667 drop -0.166667 (max 0) -> ok', up.text);
    const a3 = w('a3.json', { cases: [c('a', 0.5, true), c('b', 0.5, true), c('c', 0.5, false)] });
    const down0 = run(['--before', b1, '--after', a3]);
    expect('e3 mean 0.5 -> 0.5 though one case fell: ok (the overall is what counts)', down0.code === 0 && down0.got.some((l) => l === 'case a: score 1 -> 0.5'), down0.text);
    const a4 = w('a4.json', { cases: [c('a', 0.5, true), c('b', 0.25, true), c('c', 0, false)] });
    const drop = run(['--before', b1, '--after', a4]);
    expect('e4 overall 0.5 -> 0.25: REGRESSION, exit 1', drop.code === 1 && drop.got[drop.got.length - 1] === 'eval-compare: before 0.5 after 0.25 drop 0.25 (max 0) -> REGRESSION', drop.text);
    const tol = run(['--before', b1, '--after', a4, '--max-drop', '0.25']);
    expect('e5 --max-drop 0.25 allows a drop of exactly 0.25: ok', tol.code === 0 && tol.got[tol.got.length - 1].endsWith('(max 0.25) -> ok'), tol.text);
    const tol2 = run(['--before', b1, '--after', a4, '--max-drop', '0.2']);
    expect('e6 --max-drop 0.2 against a drop of 0.25: REGRESSION', tol2.code === 1, tol2.text);
    const a7 = w('a7.json', { score: 0.9, cases: [c('a', 1, true), c('b', 0.5, false), c('c', 0, false)] });
    const b7 = w('b7.json', { score: 0.8, cases: [c('a', 1, true), c('b', 0.5, true), c('c', 0, false)] });
    const lost = run(['--before', b7, '--after', a7]);
    expect('e7 the overall rose but a case went pass true -> false: REGRESSION', lost.code === 1 && lost.got[0] === 'case b: score 0.5 -> 0.5, pass true -> false (LOST)' &&
      lost.got[lost.got.length - 1].endsWith('-> REGRESSION'), lost.text);
    const s1 = w('s1.json', { score: 0.7 });
    const s2 = w('s2.json', { score: 0.6 });
    const sc = run(['--before', s1, '--after', s2]);
    expect('e8 {score} files: drop 0.1, REGRESSION', sc.code === 1 && sc.got.length === 1 && sc.got[0] === 'eval-compare: before 0.7 after 0.6 drop 0.1 (max 0) -> REGRESSION', sc.text);
    const mixed = run(['--before', s1, '--after', a2]);
    expect('e9 a score file against a cases file: compares the overall scores', mixed.code === 1 && mixed.got[mixed.got.length - 1] === 'eval-compare: before 0.7 after 0.666667 drop 0.033333 (max 0) -> REGRESSION', mixed.text);
    const newc = w('newc.json', { cases: [c('a', 1, true), c('z', 1, true)] });
    const nc = run(['--before', w('onec.json', { cases: [c('a', 1, true), c('y', 1, true)] }), '--after', newc]);
    expect('e10 a case only in one file is reported as new or missing (a missing passed case is LOST, exit 2)', nc.got.includes('case z: new, score 1 pass true') &&
      nc.got.includes('case y: missing after, was score 1 pass true (LOST)') && nc.code === 2, nc.text);
    const bad1 = run(['--before', w('bad.json', '{ nope'), '--after', s1]);
    expect('e11 bad JSON: exit 2', bad1.code === 2 && bad1.got.some((l) => l.includes('not JSON')), bad1.text);
    const bad2 = run(['--before', w('empty.json', {}), '--after', s1]);
    expect('e12 no score and no cases: exit 2', bad2.code === 2, bad2.text);
    const bad3 = run(['--before', w('badcase.json', { cases: [{ id: 'a', score: 'x' }] }), '--after', s1]);
    expect('e13 a non-numeric case score: exit 2', bad3.code === 2, bad3.text);
    expect('e14 a missing file: exit 2', run(['--before', path.join(tmp, 'nope.json'), '--after', s1]).code === 2);
    expect('e15 no arguments, --after only, an unknown flag, a negative --max-drop: exit 2',
      run([]).code === 2 && run(['--after', s1]).code === 2 && run(['--bogus']).code === 2 && run(['--before', s1, '--after', s2, '--max-drop', '-1']).code === 2);
    expect('e16 pass false -> true is no regression', run(['--before', w('pf.json', { cases: [c('a', 0.5, false)] }), '--after', w('pt.json', { cases: [c('a', 0.5, true)] })]).code === 0);
    // B2 proofs from the acp.13 review
    const rb = w('rb.json', { cases: [c('a', 1, true), c('b', 0.4, true), c('c', 0, false)] });
    const ra = w('ra.json', { cases: [c('a', 1, true)] });
    const m1 = run(['--before', rb, '--after', ra]);
    expect('e17 B2 cases b,c vanished after: exit 2 case sets differ (was ok), b is LOST', m1.code === 2 && m1.got.some((l) => l.includes('case b: missing after') && l.includes('(LOST)')) &&
      m1.got.some((l) => l.includes('case sets differ')), m1.text);
    const m2 = run(['--before', rb, '--after', w('rx.json', { cases: [c('x', 1, true), c('y', 1, true)] })]);
    expect('e18 B2 other cases only (a,b,c -> x,y): exit 2', m2.code === 2, m2.text);
    const m3 = run(['--before', rb, '--after', w('rp.json', { cases: [c('a', 1, true), c('b', 0.4), c('c', 0, false)] })]);
    expect('e19 B2 pass true -> pass missing: LOST, exit 1', m3.code === 1 && m3.got.some((l) => l.includes('case b:') && l.includes('(LOST)')), m3.text);
    const m4 = run(['--before', w('rt1.json', { score: 0.5, cases: [c('a', 0.5, false)] }), '--after', w('rt2.json', { score: 0.9, cases: [c('a', 0.2, false)] })]);
    expect('e20 B2 top-level score rose but the cases fell: REGRESSION, exit 1 (both compared)', m4.code === 1 && m4.got.some((l) => l.includes('top-level score')), m4.text);
    const m5 = run(['--before', w('rt3.json', { score: 0.9, cases: [c('a', 0.5, false)] }), '--after', w('rt4.json', { score: 0.5, cases: [c('a', 0.5, false)] })]);
    expect('e21 B2 cases equal but the top-level score fell: exit 1', m5.code === 1, m5.text);
    const m6 = run(['--before', rb, '--after', ra, '--allow-missing', 'b,c']);
    expect('e22 --allow-missing b,c: exit 0, overall over the shared id a', m6.code === 0 && m6.got[m6.got.length - 1] === 'eval-compare: before 1 after 1 drop 0 (max 0) -> ok', m6.text);
    const m7 = run(['--before', rb, '--after', w('rs.json', { cases: [c('a', 1, true), c('b', 0.4, true)] }), '--allow-missing', 'zzz']);
    expect('e23 missing c (not allowed, failed case): exit 2; overall is the mean over shared a,b', m7.code === 2 && m7.got.some((l) => l.includes('before 0.7 after 0.7')), m7.text);
    expect('e24 S1 the case-sets-differ message calls exit 2 a STOP and allows --allow-missing only with a written reason in the plan',
      m7.got.some((l) => /case sets differ/.test(l) && /STOP/.test(l) && /written reason in the plan's eval-SET Gates row/.test(l)) && /STOP/.test(HELP) && /written reason/.test(HELP), m7.text);
  } finally {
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
