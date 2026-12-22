#!/usr/bin/env node
// scripts/framework/wait-run.mjs — GSD-ACP keep-warm wait helper (acp.12, trial).
//
// An agent that waits for a background run calls this in a loop instead of sleeping or polling fast: it blocks at
// most --max seconds (60-175, default 170: the harness moves Bash calls over about 180 s to the background; the 5-minute cache stays warm) and prints exactly ONE line:
//   finished: <first line of the file, at most 200 chars>   (--file: the file exists)
//   finished: pid <n> gone                                  (--pid: the process is gone)
//   running: <elapsed>s                                     (the time ran out; --file counts only a non-empty file)
// It checks every 2 s without printing and never spawns a shell. Exit 0; 2 on bad usage (one line on stderr).
// Node 22 ESM, builtins only. Windows and POSIX (process.kill(pid, 0) for the pid check).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';

export const DEFAULT_MAX = 170;
export const MAX_FLOOR = 60;
export const MAX_CEIL = 175;
export const STEP_MS = 2000;
/** A wait that starts this soon after another one ended was sent in the same step: no model answers that fast. */
export const SAME_STEP_MS = 3000;

const USAGE = 'usage: node scripts/framework/wait-run.mjs (--file PATH | --pid N) [--max 170] | --self-test | --help';

const HELP = `${USAGE}

Blocks until the file exists and is not empty (--file) or the process is gone (--pid), or --max seconds pass
(${MAX_FLOOR}-${MAX_CEIL}, default ${DEFAULT_MAX}; anything else is refused with exit 2). Prints ONE line, exit 0:
  finished: <first line of the file, trimmed to 200 chars>  |  finished: pid N gone  |  running: Es
Checks every ${STEP_MS / 1000} s, prints nothing meanwhile, spawns no shell.`;

/** The first line of a file, trimmed and cut to 200 characters. */
function firstLine(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    text = '';
  }
  return (text.split(/\r?\n/)[0] ?? '').trim().slice(0, 200);
}

/** True when the process still exists (a permission error means it exists). */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One wait per step: waits sent together run one after another, outlive the prompt cache and make the whole context be paid
 *  for again. The stamp says when the last wait of this folder ran out; a second one of the same step returns at once. */
function stampFile(env) {
  return env.WAIT_RUN_STAMP || path.join(os.tmpdir(), `wait-run-${Buffer.from(process.cwd()).toString('base64url').slice(-60)}.stamp`);
}
function sameStep(file, now = Date.now()) {
  try { return now - fs.statSync(file).mtimeMs < SAME_STEP_MS; } catch { return false; }
}
function stamp(file) {
  try { fs.writeFileSync(file, ''); } catch { /* the guard is an extra: a wait never fails on it */ }
}

/** Parse argv: { file | pid, max } or { error }. env is read only for the self-test's floor override. */
export function parseArgs(argv, env = process.env) {
  const o = { file: null, pid: null, max: DEFAULT_MAX };
  const floor = env.WAIT_RUN_TEST_MAX_FLOOR ? Number(env.WAIT_RUN_TEST_MAX_FLOOR) : MAX_FLOOR;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--file' || a === '--pid' || a === '--max') {
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` };
      i++;
      if (a === '--file') o.file = v;
      else if (a === '--pid') {
        if (!/^\d+$/.test(v) || Number(v) < 1) return { error: `--pid ${v} is not a process id` };
        o.pid = Number(v);
      } else {
        if (!/^\d+$/.test(v)) return { error: `--max ${v} is not a whole number of seconds` };
        o.max = Number(v);
      }
    } else return { error: `unknown argument ${a}` };
  }
  if ((o.file === null) === (o.pid === null)) return { error: 'give exactly one of --file or --pid' };
  if (o.max < floor || o.max > MAX_CEIL) return { error: `--max ${o.max} refused: use ${MAX_FLOOR} to ${MAX_CEIL} seconds (default ${DEFAULT_MAX})` };
  return o;
}

/** Wait as parsed; resolves to the one output line. stepMs is shortened only by the self-test. */
export async function wait(o, stepMs = STEP_MS) {
  const start = Date.now();
  // N7: a file counts only when it is non-empty (a writer may have created it but not yet written the exit line)
  const nonEmpty = (f) => { try { return fs.statSync(f).size > 0; } catch { return false; } };
  const done = () => (o.file !== null ? nonEmpty(o.file) : !alive(o.pid));
  for (;;) {
    if (done()) return o.file !== null ? `finished: ${firstLine(o.file)}` : `finished: pid ${o.pid} gone`;
    const elapsed = (Date.now() - start) / 1000;
    if (elapsed >= o.max) return `running: ${Math.round(elapsed)}s`;
    await sleep(Math.min(stepMs, Math.max(1, (o.max - elapsed) * 1000)));
  }
}

export async function main(argv, { out = console.log, err = console.error, env = process.env } = {}) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  const o = parseArgs(argv, env);
  if (o.error) { err(`wait-run: ${o.error}`); return 2; }
  const mark = stampFile(env);
  if (sameStep(mark)) { stamp(mark); out('running: 0s (skipped: one wait per step; call it again alone in your next step)'); return 0; }
  const line = await wait(o);
  if (line.startsWith('running:')) stamp(mark);
  out(line);
  return 0;
}

/** Run this script as a child (no shell) and collect stdout, stderr and the exit code. */
function child(args, env = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [import.meta.filename, ...args], { env: { ...process.env, WAIT_RUN_STAMP: path.join(os.tmpdir(), `wait-run-test-${process.pid}-${Math.random()}`), ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let so = '';
    let se = '';
    c.stdout.on('data', (d) => { so += d; });
    c.stderr.on('data', (d) => { se += d; });
    c.on('close', (code) => resolve({ code, so, se: se.split(/\r?\n/).filter((l) => !/UNDICI|trace-warnings/.test(l)).join('\n').trim() }));
  });
}

async function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-run-'));
  const failures = [];
  let passed = 0;
  const expect = (label, cond, detail = '') => {
    if (cond) { passed++; out(`pass ${label}`); } else { failures.push(label); err(`FAIL ${label} ${detail}`); }
  };
  try {
    // w1: a file that appears after 1 s, with a long first line: one finished line, cut to 200 chars.
    const f = path.join(tmp, 'exit.txt');
    setTimeout(() => fs.writeFileSync(f, `  ${'x'.repeat(300)}\nsecond line\n`), 1000);
    const t0 = Date.now();
    const r1 = await child(['--file', f, '--max', '60']);
    const secs = (Date.now() - t0) / 1000;
    expect('w1 file appears after 1 s: one line "finished: " + 200 chars, exit 0, within 8 s',
      r1.code === 0 && r1.so === `finished: ${'x'.repeat(200)}\n` && secs < 8, `exit ${r1.code} out ${JSON.stringify(r1.so.slice(0, 60))} ${secs}s`);
    // w2: a short max through the test-only floor override: the file never appears.
    const r2 = await child(['--file', path.join(tmp, 'never.txt'), '--max', '3'], { WAIT_RUN_TEST_MAX_FLOOR: '1' });
    expect('w2 time runs out (test floor 1, max 3): "running: 3s"', r2.code === 0 && /^running: 3s\n$/.test(r2.so), `exit ${r2.code} out ${JSON.stringify(r2.so)}`);
    // w2b: a second wait of the same step returns at once; a later step waits normally.
    const mark = path.join(tmp, 'mark');
    const e2 = { WAIT_RUN_TEST_MAX_FLOOR: '1', WAIT_RUN_STAMP: mark };
    await child(['--file', path.join(tmp, 'never.txt'), '--max', '1'], e2);
    const again = await child(['--file', path.join(tmp, 'never.txt'), '--max', '1'], e2);
    expect('w2b a second wait in the same step is skipped', again.code === 0 && again.so.startsWith('running: 0s (skipped'), again.so);
    const old = new Date(Date.now() - 10000);
    fs.utimesSync(mark, old, old);
    const later = await child(['--file', path.join(tmp, 'never.txt'), '--max', '1'], e2);
    expect('w2c a wait in a later step runs', later.so === 'running: 1s\n', later.so);
    // w3: a pid that exits after about 1 s.
    const p = spawn(process.execPath, ['-e', 'setTimeout(()=>{},1000)'], { stdio: 'ignore', shell: false });
    const r3 = await child(['--pid', String(p.pid), '--max', '60']);
    expect('w3 a pid that exits: "finished: pid N gone"', r3.code === 0 && r3.so === `finished: pid ${p.pid} gone\n`, `exit ${r3.code} out ${JSON.stringify(r3.so)}`);
    // w4 and w5: the max bounds (60-175) are refused without the override.
    const r4 = await child(['--file', f, '--max', '30']);
    expect('w4 --max 30 refused: exit 2, one line on stderr, no stdout', r4.code === 2 && r4.so === '' && r4.se.split('\n').length === 1 && r4.se.includes('refused'), `exit ${r4.code} err ${r4.se}`);
    const r5 = await child(['--file', f, '--max', '300']);
    expect('w5 --max 300 refused: exit 2', r5.code === 2 && r5.so === '', `exit ${r5.code} out ${r5.so}`);
    // w6: bad usage; w7: a file that already exists answers at once.
    const r6 = await child(['--bogus']);
    expect('w6 an unknown argument: exit 2', r6.code === 2 && r6.so === '', `exit ${r6.code}`);
    const r7 = await child(['--file', f]);
    expect('w7 an existing file answers at once', r7.code === 0 && r7.so.startsWith('finished: xxx'), `exit ${r7.code}`);
    // w9 (N7): an empty exit file is not finished; the wait runs out with one running line.
    const empty = path.join(tmp, 'empty.txt');
    fs.writeFileSync(empty, '');
    const r9 = await child(['--file', empty, '--max', '2'], { WAIT_RUN_TEST_MAX_FLOOR: '1' });
    expect('w9 an empty file is not finished: "running: 2s"', r9.code === 0 && /^running: 2s\n$/.test(r9.so), `exit ${r9.code} out ${JSON.stringify(r9.so)}`);
    // w8: parseArgs unit checks.
    expect('w8 parseArgs: default max 170, both modes refused together', parseArgs(['--pid', '5']).max === 170 && Boolean(parseArgs(['--pid', '5', '--file', 'a']).error));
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
  process.exitCode = await main(process.argv.slice(2));
}
