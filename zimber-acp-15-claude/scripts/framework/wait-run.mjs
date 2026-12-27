#!/usr/bin/env node
// scripts/framework/wait-run.mjs - GSD-ACP keep-warm wait helper (acp.12; several files and one time per step since acp.66).
//
// An agent that waits for background runs calls this, ALONE in its step, instead of sleeping or polling fast. It blocks at most --max
// seconds and prints:
//   finished: <first line of the file, at most 200 chars>   (one line per finished file; with several files its path stands behind it)
//   finished: pid <n> gone                                  (--pid: the process is gone)
//   still open: <paths>                                     (several files: those that have not ended; wait for these next)
//   running: <elapsed>s                                     (the time ran out; a file counts only when it is not empty)
// Several --file: it returns at the first that ends; --all waits for every one.
//
// Why 170 s and not longer: the harness moves a Bash call to the background after 180 s, whatever its timeout says (measured again
// with Claude Code 2.1.354: a 240 s call with a timeout of 290000 was moved at 180 s). A shell outside Claude Code has no such
// limit: there --max goes up to 290, because Codex holds one call for 300 s (measured in its records, same day).
//
// One time per step: a helper's cache lives 300 s from the moment its step's request went out (measured on 6,400 steps:
// every one below 300 s kept it, every one from 310 s on lost it), and the calls of a step run one after another. So the script finds its own step in the
// helper's transcript and gives a wait only what is left of 280 s, whatever ran before it. The main session is left alone.
// It checks every 2 s without printing and never spawns a shell. Exit 0; 2 on bad usage (one line on stderr).
// Node 22 ESM, builtins only. Windows and POSIX (process.kill(pid, 0) for the pid check).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { readStep } from './wait-guard.mjs';

export const DEFAULT_MAX = 170;
export const MAX_FLOOR = 60;
export const MAX_CEIL = 175;
/** The ceiling in a shell that is not Claude Code's. */
export const MAX_CEIL_OTHER = 290;
export const STEP_MS = 2000;
/** All calls of one helper step together end within this many seconds after its request went out. */
export const STEP_S = 280;

const USAGE = 'usage: node scripts/framework/wait-run.mjs (--file PATH [--file PATH2 ...] [--all] | --pid N) [--max 170] | --self-test | --help';

const HELP = `${USAGE}

Blocks until a file exists and is not empty (--file; several: the first that ends, or --all of them) or the process is gone (--pid), or
--max seconds pass (${MAX_FLOOR}-${MAX_CEIL}, default ${DEFAULT_MAX}; up to ${MAX_CEIL_OTHER} outside Claude Code; anything else is refused with exit 2). Exit 0. Prints:
  finished: <first line of the file, trimmed to 200 chars>  |  finished: pid N gone  |  still open: PATHS  |  running: Es
Send it alone: all calls of a helper's step share ${STEP_S} s, and a wait gets only what is left of them.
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

/**
 * When the step this wait belongs to began (its request went out), in ms; null when no helper's step is found: the main session, another
 * harness, a transcript not written yet. No variable names the helper, so the step is the one in a helper's transcript of this session
 * that has a wait-run call without a result; among several the one that names our file, else the youngest.
 */
export function stepStart(files, env = process.env, now = Date.now()) {
  try {
    const id = env.CLAUDE_CODE_SESSION_ID;
    if (!id) return null;
    const root = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
    const names = files.map((f) => path.basename(f)); const found = [];
    for (const project of fs.readdirSync(root)) {
      const dir = path.join(root, project, id, 'subagents');
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.jsonl') || now - fs.statSync(path.join(dir, f)).mtimeMs > 600000) continue;
        const step = readStep(path.join(dir, f), (c) => !c.done && c.name === 'Bash' && /wait-run/.test(c.input?.command ?? ''));
        if (step && Number.isFinite(step.since)) found.push({ since: step.since, ours: names.some((n) => step.calls[step.at].input.command.includes(n)) });
      }
    }
    const fit = found.some((s) => s.ours) ? found.filter((s) => s.ours) : found;
    return fit.length ? Math.max(...fit.map((s) => s.since)) : null;
  } catch { return null; } // the shared time is an extra: a wait never fails on it
}

/** Parse argv: { files, all | pid, max } or { error }. env is read only for the self-test's floor override. */
export function parseArgs(argv, env = process.env) {
  const o = { files: [], all: false, pid: null, max: DEFAULT_MAX };
  const floor = env.WAIT_RUN_TEST_MAX_FLOOR ? Number(env.WAIT_RUN_TEST_MAX_FLOOR) : MAX_FLOOR;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--all') { o.all = true; continue; }
    if (a === '--file' || a === '--pid' || a === '--max') {
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` };
      i++;
      if (a === '--file') o.files.push(v);
      else if (a === '--pid') {
        if (!/^\d+$/.test(v) || Number(v) < 1) return { error: `--pid ${v} is not a process id` };
        o.pid = Number(v);
      } else {
        if (!/^\d+$/.test(v)) return { error: `--max ${v} is not a whole number of seconds` };
        o.max = Number(v);
      }
    } else return { error: `unknown argument ${a}` };
  }
  if ((o.files.length === 0) === (o.pid === null)) return { error: 'give --file (once or more) or --pid, not both' };
  const ceil = env.CLAUDECODE ? MAX_CEIL : MAX_CEIL_OTHER;
  if (o.max < floor || o.max > ceil) return { error: `--max ${o.max} refused: use ${MAX_FLOOR} to ${ceil} seconds (default ${DEFAULT_MAX})` };
  return o;
}

/** Wait as parsed; resolves to the output lines. start() gives the step's beginning or null; stepMs is shortened only by the self-test. */
export async function wait(o, { stepMs = STEP_MS, start = () => stepStart(o.files) } = {}) {
  const begun = Date.now();
  // N7: a file counts only when it is non-empty (a writer may have created it but not yet written the exit line)
  const nonEmpty = (f) => { try { return fs.statSync(f).size > 0; } catch { return false; } };
  const many = o.files.length > 1; let left = o.max; let step = null;
  for (let look = 0; ; look++) {
    const done = o.files.filter(nonEmpty); const open = o.files.filter((f) => !done.includes(f));
    const lines = done.map((f) => `finished: ${firstLine(f)}${many ? ` (${f})` : ''}`);
    if (done.length && open.length) lines.push(`still open: ${open.join(', ')}`);
    if (o.pid !== null ? !alive(o.pid) : o.all ? !open.length : done.length) return o.pid !== null ? [`finished: pid ${o.pid} gone`] : lines;
    // The step's own lines can reach the transcript a moment after its call starts: look again twice.
    if (step === null && look < 3 && (step = start()) !== null) left = Math.min(o.max, STEP_S - (begun - step) / 1000);
    const elapsed = (Date.now() - begun) / 1000;
    if (elapsed >= left) {
      const why = left < o.max ? ' (earlier calls of this step used up its time; send the next wait alone in its step)' : '';
      return [...(o.all ? lines : []), `running: ${Math.round(elapsed)}s${why}`];
    }
    await sleep(Math.min(stepMs, Math.max(1, (left - elapsed) * 1000)));
  }
}

export async function main(argv, { out = console.log, err = console.error, env = process.env } = {}) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  const o = parseArgs(argv, env);
  if (o.error) { err(`wait-run: ${o.error}`); return 2; }
  for (const line of await wait(o)) out(line);
  return 0;
}

/** Run this script as a child (no shell) and collect stdout, stderr and the exit code. */
function child(args, env = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [import.meta.filename, ...args], { env: { ...process.env, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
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
    // w2b-w2e: the calls of one helper step share one time, whatever ran before the wait; found in the helper's own transcript.
    const dir = path.join(tmp, 'projects', 'p', 'S', 'subagents'); fs.mkdirSync(dir, { recursive: true });
    const inStep = { WAIT_RUN_TEST_MAX_FLOOR: '1', CLAUDE_CODE_SESSION_ID: 'S', CLAUDE_CONFIG_DIR: tmp };
    const helper = (name, ago, calls) => {
      const at = (sec) => new Date(Date.now() - ago * 1000 + sec * 1000).toISOString();
      fs.writeFileSync(path.join(dir, `agent-${name}.jsonl`), [{ type: 'user', timestamp: at(0), message: { content: 'go' } },
        ...calls.map(([command], i) => ({ type: 'assistant', timestamp: at(1), message: { id: `m${name}`, content: [{ type: 'tool_use', id: `${name}${i}`, name: 'Bash', input: { command } }] } })),
        ...calls.flatMap(([, done], i) => (done ? [{ type: 'user', timestamp: at(2), message: { content: [{ type: 'tool_result', tool_use_id: `${name}${i}` }] } }] : []))].map((l) => JSON.stringify(l)).join('\n'));
    };
    helper('a', 277, [['node x/wait-run.mjs --file first.txt', true], ['node x/wait-run.mjs --file never.txt', false]]);
    const second = await child(['--file', path.join(tmp, 'never.txt'), '--max', '30'], inStep);
    expect('w2b a second wait gets only what is left of the step, also after one that finished', /^running: [0-4]s \(earlier calls of this step/.test(second.so), second.so);
    helper('a', 400, [['npx vitest run x', true], ['node x/wait-run.mjs --file never.txt', false]]);
    const late = await child(['--file', path.join(tmp, 'never.txt'), '--max', '30'], inStep);
    expect('w2c a wait after a long test in the same step ends at once', late.so.startsWith('running: 0s (earlier'), late.so);
    helper('b', 1, [['node x/wait-run.mjs --file other.txt', false]]);
    const other = await child(['--file', path.join(tmp, 'other.txt'), '--max', '2'], inStep);
    expect('w2d another helper of the session, also in the same folder, has its own time', other.so === 'running: 2s\n', other.so);
    const main = await child(['--file', path.join(tmp, 'never.txt'), '--max', '2'], { ...inStep, CLAUDE_CODE_SESSION_ID: 'T' });
    expect('w2e no helper step found: the full wait', main.so === 'running: 2s\n', main.so);
    // w3: a pid that exits after about 1 s.
    const p = spawn(process.execPath, ['-e', 'setTimeout(()=>{},1000)'], { stdio: 'ignore', shell: false });
    const r3 = await child(['--pid', String(p.pid), '--max', '60']);
    expect('w3 a pid that exits: "finished: pid N gone"', r3.code === 0 && r3.so === `finished: pid ${p.pid} gone\n`, `exit ${r3.code} out ${JSON.stringify(r3.so)}`);
    // w4 and w5: the max bounds (60-175) are refused without the override.
    const r4 = await child(['--file', f, '--max', '30']);
    expect('w4 --max 30 refused: exit 2, one line on stderr, no stdout', r4.code === 2 && r4.so === '' && r4.se.split('\n').length === 1 && r4.se.includes('refused'), `exit ${r4.code} err ${r4.se}`);
    const r5 = await child(['--file', f, '--max', '300']);
    expect('w5 --max 300 refused: exit 2', r5.code === 2 && r5.so === '', `exit ${r5.code} out ${r5.so}`);
    const r5b = parseArgs(['--file', f, '--max', '290'], {}); const r5c = parseArgs(['--file', f, '--max', '290'], { CLAUDECODE: '1' });
    expect('w5b outside Claude Code 290 is allowed, inside it is refused, 300 never', r5b.max === 290 && Boolean(r5c.error) && Boolean(parseArgs(['--file', f, '--max', '300'], {}).error));
    // w10: several files in one call.
    const g = path.join(tmp, 'g.exit'); const never = path.join(tmp, 'never.txt'); fs.writeFileSync(g, '1');
    const few = await child(['--file', never, '--file', f, '--file', g]);
    expect('w10 several files: one line per finished file with its path, then what is open', few.code === 0 && few.so.split('\n').length === 4 &&
      few.so.includes(`finished: 1 (${g})\nstill open: ${never}\n`), few.so.slice(-200));
    const all = await child(['--all', '--file', never, '--file', g, '--max', '2'], { WAIT_RUN_TEST_MAX_FLOOR: '1' });
    expect('w11 --all waits for every one', all.so === `finished: 1 (${g})\nstill open: ${never}\nrunning: 2s\n`, all.so);
    setTimeout(() => fs.writeFileSync(path.join(tmp, 'late.exit'), '0'), 800);
    const both = await child(['--all', '--file', path.join(tmp, 'late.exit'), '--file', g]);
    expect('w12 --all ends when the last one ends', both.so === `finished: 0 (${path.join(tmp, 'late.exit')})\nfinished: 1 (${g})\n`, both.so);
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
