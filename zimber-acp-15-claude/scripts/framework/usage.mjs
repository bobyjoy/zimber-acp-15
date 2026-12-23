#!/usr/bin/env node
// scripts/framework/usage.mjs — GSD-ACP spend meter (phase 12, acp.6).
//
// Prices one agent's run from its Claude Code transcript (.jsonl): model turns, input, cache read,
// cache write (5m, 1h), output and list-price USD. Usage repeats on every content block of a message,
// so each message.id counts once, with its largest output_tokens. The file is streamed in chunks (a
// main transcript runs to hundreds of MB). The ledger: fragment is what the token-ledger fill rule
// copies into a row's notes. Read only; message contents are never printed. Node 22 ESM, builtins only.
// Evidence: .planning/phases/framework/12-ACP6-RESEARCH.md (Method, Pitfalls).

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';

/** Opus 5.5 list prices, USD per million tokens (the research's Method; cache hits are 0.05x input). */
export const PRICE_INPUT = 4;
export const PRICE_CACHE_READ = 0.2;
export const PRICE_CACHE_WRITE_5M = 5;
export const PRICE_CACHE_WRITE_1H = 8;
export const PRICE_OUTPUT = 20;

/**
 * Per-model list prices (acp.7, rule 6), USD per million tokens, keyed by model-id prefix: [input, cache-read,
 * write-5m, write-1h, output]. The total line and usd stay at the Opus list above so old ledger rows compare;
 * model-priced USD uses this table. An unknown model falls back to the Opus list.
 */
export const MODEL_PRICES = {
  'claude-opus-5-5': [4, 0.2, 5, 8, 20],
  // The 5.6 models have the 5.5 list prices.
  'claude-opus-5-6': [4, 0.2, 5, 8, 20],
  'claude-sonnet-5-6': [2, 0.1, 2.5, 4, 10],
  // to confirm on Anthropic's pricing page; sources conflicted 2026-10-16 ($2/$10 vs $3/$15)
  'claude-sonnet-5-5': [2, 0.1, 2.5, 4, 10],
  // N13 (acp.12 review): every claude-sonnet-* id is priced at the Sonnet rates, not the Opus fallback
  'claude-sonnet-': [2, 0.1, 2.5, 4, 10],
};

/** The price row for a model id: the longest matching prefix, else the Opus list. */
export function priceFor(model) {
  const id = typeof model === 'string' ? model : '';
  const k = Object.keys(MODEL_PRICES).filter((p) => id.startsWith(p)).sort((a, b) => b.length - a.length)[0];
  return k ? MODEL_PRICES[k] : [PRICE_INPUT, PRICE_CACHE_READ, PRICE_CACHE_WRITE_5M, PRICE_CACHE_WRITE_1H, PRICE_OUTPUT];
}

const USAGE = 'usage: node scripts/framework/usage.mjs [--cold | --context] PATH [PATH ...] | --self-test | --help';

const HELP = `${USAGE}

PATH is a transcript .jsonl, a harness task-output file (<id>.output: the same records; an empty one is read
from the agent's subagents transcript), or a directory: every *.jsonl directly in it, by name.
Prints a header naming the prices, one line per transcript, and a total line for two or more:
  LABEL  turns T  input I  cache-read R  cache-write W (5m A, 1h B)  output O  usd X.XX  ledger: ...
LABEL is agentType:ID for agent-ID.jsonl beside its agent-ID.meta.json (agent:ID without one),
else main: and the file name's first 8 characters. The ledger: fragment goes into the token
ledger's notes cell. Each message.id counts once, with its largest output_tokens; model
"<synthetic>" lines (error stubs) are no turn; "  unreadable N" is appended when N lines do not
parse. Exit 0; 2 on no PATH, a missing PATH or an unknown flag; 1 when a file cannot be read.
  --cold        instead of the lines above, one line per transcript (acp.12): calls, cold calls (cache write more than half
                of the call's context: input + cache read + cache write), cold USD and total USD, model-priced, then a total line;
                each transcript's FIRST call is left out (it is always a cold cache write, whatever the change under test)
  --context     one line per transcript: LABEL context N (last call) peak P. N is the context (input + cache read + cache write)
                of the transcript's last call, P the largest of any call. This is the helper's size; the turn and cache-read
                totals of the normal line are cumulative and are never the size
  --self-test   build fixture transcripts in the OS temp dir, assert the lines, delete them`;

/** A zero total, the shape summarize() returns and usd() prices. */
function zero() {
  return { turns: 0, input: 0, cacheRead: 0, cacheWrite: 0, write5m: 0, write1h: 0, output: 0, unreadable: 0, assistants: 0, modelUsd: 0, coldCalls: 0, coldUsd: 0, coldAll: 0, coldAllUsd: 0 };
}

/** List-price USD of a total (summarize()'s shape). */
export function usd(u) {
  return (u.input * PRICE_INPUT + u.cacheRead * PRICE_CACHE_READ + u.write5m * PRICE_CACHE_WRITE_5M +
    u.write1h * PRICE_CACHE_WRITE_1H + u.output * PRICE_OUTPUT) / 1e6;
}

const CHUNK = 1 << 20;

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** The size of one call's context: input + cache read + cache write. The one formula for it (acp.41). */
export function contextOf(u) {
  return num(u?.input_tokens) + num(u?.cache_read_input_tokens) + num(u?.cache_creation_input_tokens);
}

/**
 * The context size at the last call of a transcript, or null. Reads only the end of the file, more of it while no call is in the
 * part read (a picture result can be megabytes long), at most `cap` bytes (acp.41, context-guard.mjs).
 */
export function lastContext(file, { first = 131072, cap = 8388608 } = {}) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    for (let want = first; ; want *= 4) {
      const len = Math.min(want, cap, size);
      const buf = Buffer.alloc(len);
      const got = fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString('utf8', 0, got).split('\n');
      if (len < size) lines.shift(); // cut in the middle
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('"cache_read_input_tokens"')) continue;
        let o;
        try { o = JSON.parse(lines[i]); } catch { continue; }
        if (o?.type === 'assistant' && o.message?.usage && o.message.model !== '<synthetic>') return contextOf(o.message.usage);
      }
      if (len === size || len === cap) return null;
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * One transcript's totals { turns, input, cacheRead, cacheWrite, write5m, write1h, output, unreadable }.
 * Streams the file by fs.readSync chunks, split on the newline byte (a UTF-8 character never holds it).
 * Among type "assistant" lines it keeps per message.id the usage with the largest output_tokens and
 * skips model "<synthetic>"; cache write splits by cache_creation's 5m and 1h fields, all 5m without them.
 */
export function summarize(file) {
  const byId = new Map();
  const total = zero();
  let anon = 0;
  const take = (bytes) => {
    const s = bytes.toString('utf8').trim();
    if (!s) return;
    let o;
    try {
      o = JSON.parse(s);
    } catch {
      total.unreadable++;
      return;
    }
    if (o && o.type === 'assistant') total.assistants++;
    const m = o && o.type === 'assistant' ? o.message : null;
    if (!m || typeof m !== 'object' || !m.usage || typeof m.usage !== 'object' || m.model === '<synthetic>') return;
    const key = typeof m.id === 'string' && m.id ? m.id : `\0line-${anon++}`;
    const prev = byId.get(key);
    if (!prev || num(m.usage.output_tokens) > num(prev.usage.output_tokens)) byId.set(key, { usage: m.usage, model: m.model });
  };
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK);
    let pending = [];
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, null);
      if (n === 0) break;
      const chunk = buf.subarray(0, n);
      let start = 0;
      for (let i = chunk.indexOf(10); i !== -1; i = chunk.indexOf(10, start)) {
        const piece = chunk.subarray(start, i);
        take(pending.length ? Buffer.concat([...pending, piece]) : piece);
        pending = [];
        start = i + 1;
      }
      if (start < n) pending.push(Buffer.from(chunk.subarray(start)));
    }
    if (pending.length) take(Buffer.concat(pending));
  } finally {
    fs.closeSync(fd);
  }
  const seen = new Set();
  let first = true;
  let lastContext = 0;
  let peakContext = 0;
  for (const { usage: u, model } of byId.values()) {
    const cw = num(u.cache_creation_input_tokens);
    const c = u.cache_creation && typeof u.cache_creation === 'object' ? u.cache_creation : {};
    const split = typeof c.ephemeral_5m_input_tokens === 'number' || typeof c.ephemeral_1h_input_tokens === 'number';
    const w1h = split ? num(c.ephemeral_1h_input_tokens) : 0;
    total.turns++;
    total.input += num(u.input_tokens);
    total.cacheRead += num(u.cache_read_input_tokens);
    total.cacheWrite += cw;
    total.write1h += w1h;
    total.write5m += split && typeof c.ephemeral_5m_input_tokens === 'number' ? num(c.ephemeral_5m_input_tokens) : cw - w1h;
    total.output += num(u.output_tokens);
    const p = priceFor(model);
    const w5 = split && typeof c.ephemeral_5m_input_tokens === 'number' ? num(c.ephemeral_5m_input_tokens) : cw - w1h;
    const callUsd = (num(u.input_tokens) * p[0] + num(u.cache_read_input_tokens) * p[1] + w5 * p[2] +
      w1h * p[3] + num(u.output_tokens) * p[4]) / 1e6;
    total.modelUsd += callUsd;
    // acp.12 --cold: a call whose cache write is more than half of its whole context (input + cache read + cache write).
    const ctx = contextOf(u);
    lastContext = ctx;
    if (ctx > peakContext) peakContext = ctx;
    // the first call of a transcript is always a cache write, so --cold leaves it out (acp.12 S8)
    if (first) first = false;
    else {
      total.coldAll++;
      total.coldAllUsd += callUsd;
      if (cw > ctx / 2) { total.coldCalls++; total.coldUsd += callUsd; }
    }
    if (typeof model === 'string' && model) seen.add(model);
  }
  Object.defineProperty(total, 'lastContext', { value: lastContext, enumerable: false, writable: true });
  Object.defineProperty(total, 'peakContext', { value: peakContext, enumerable: false, writable: true });
  Object.defineProperty(total, 'models', { value: [...seen].sort(), enumerable: false, writable: true });
  return total;
}

/** 1.00M, 64.0k, or the plain number under 1000. */
function short(n) {
  if (n >= 999950) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

function line(label, t) {
  const x = usd(t).toFixed(2);
  const mx = t.modelUsd.toFixed(2);
  const ledger = `ledger: ${t.turns} turns, rd ${short(t.cacheRead)}, wr ${short(t.cacheWrite)}, out ${short(t.output)}, ${x} USD, model-priced ${mx} USD`;
  const bad = t.unreadable > 0 ? `  unreadable ${t.unreadable}` : '';
  return `${label}  turns ${t.turns}  input ${t.input}  cache-read ${t.cacheRead}  cache-write ${t.cacheWrite} ` +
    `(5m ${t.write5m}, 1h ${t.write1h})  output ${t.output}  usd ${x}  model ${(t.models ?? []).join(',') || 'none'}  ` +
    `model-priced usd ${mx}  ${ledger}${bad}`;
}

/** The --cold line: calls, cold calls, their model-priced USD, the transcript's model-priced USD. */
function coldLine(label, t) {
  return `${label}  calls ${t.coldAll}  cold calls ${t.coldCalls}  cold usd ${t.coldUsd.toFixed(2)}  total usd ${t.coldAllUsd.toFixed(2)}`;
}

/** agentType:ID for agent-ID.jsonl (agent:ID without its meta.json), else main: and 8 characters of the name. */
function label(file) {
  const base = path.basename(file);
  // acp.13 E4: a harness task-output file <id>.output is the agent's transcript (a hard link to its subagents jsonl)
  const task = /^(.+)\.output$/i.exec(base);
  if (task) return `task:${task[1]}`;
  const m = /^agent-(.+)\.jsonl$/i.exec(base);
  if (!m) return `main:${base.replace(/\.jsonl$/i, '').slice(0, 8)}`;
  let type = 'agent';
  try {
    const t = JSON.parse(fs.readFileSync(path.join(path.dirname(file), `agent-${m[1]}.meta.json`), 'utf8')).agentType;
    if (typeof t === 'string' && t) type = t;
  } catch {
    // no meta.json, or not JSON: agent:ID
  }
  return `${type}:${m[1]}`;
}

/**
 * acp.13 E4: a task-output file (the harness's tasks/<id>.output) holds the same JSONL records as the agent's subagents
 * transcript (it is a hard link to it). While the agent still runs, or after some cleanups, the file can be empty; then
 * the transcript is looked for at <projectsDir>/PROJECT/SESSION/subagents/agent-<id>.jsonl and used instead.
 * Returns the path to read.
 */
export function resolveTaskOutput(file, projectsDir = process.env.USAGE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects')) {
  const m = /^(.+)\.output$/i.exec(path.basename(file));
  if (!m) return file;
  try {
    if (fs.statSync(file).size > 0) return file;
    for (const proj of fs.readdirSync(projectsDir)) {
      const pd = path.join(projectsDir, proj);
      if (!fs.statSync(pd).isDirectory()) continue;
      for (const sess of fs.readdirSync(pd)) {
        const cand = path.join(pd, sess, 'subagents', `agent-${m[1]}.jsonl`);
        if (fs.existsSync(cand)) return cand;
      }
    }
  } catch {
    // fall through: read the file as given
  }
  return file;
}

function usage(err, message) {
  err(`usage.mjs: ${message}`);
  err(USAGE);
  return 2;
}

/** The CLI. Returns the exit code; writes through out/err so the self-test can run it. */
export function main(argv, { out = console.log, err = console.error } = {}) {
  if (argv.length === 0) return usage(err, 'no PATH given');
  if (argv.length === 1 && argv[0] === '--self-test') return selfTest(out, err);
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) { out(HELP); return 0; }
  const cold = argv.includes('--cold');
  const context = argv.includes('--context');
  if (cold && context) return usage(err, '--cold and --context do not combine');
  if (cold || context) argv = argv.filter((a) => a !== '--cold' && a !== '--context');
  if ((cold || context) && argv.length === 0) return usage(err, 'no PATH given');
  const flag = argv.find((a) => a.startsWith('-'));
  if (flag) return usage(err, ['--self-test', '--help', '-h'].includes(flag) ? `${flag} stands alone` : `unknown argument ${flag}`);
  const files = [];
  for (const a of argv) {
    if (!fs.existsSync(a)) return usage(err, `no such PATH ${a}`);
    if (!fs.statSync(a).isDirectory()) { files.push(a); continue; }
    for (const name of fs.readdirSync(a).filter((n) => /\.jsonl$/i.test(n)).sort()) {
      if (fs.statSync(path.join(a, name)).isFile()) files.push(path.join(a, name));
    }
  }
  if (cold) out('cold report: each transcript\'s first call is left out; a cold call has a cache write above half of its context (input + cache read + cache write); USD at each model list price');
  else if (context) out('context report: context = input + cache read + cache write of one call; the turn and cache-read totals are cumulative, never the size');
  else {
    out(`prices USD per million tokens, Opus 5.5 list: input ${PRICE_INPUT}, cache-read ${PRICE_CACHE_READ}, ` +
      `cache-write 5m ${PRICE_CACHE_WRITE_5M}, 1h ${PRICE_CACHE_WRITE_1H}, output ${PRICE_OUTPUT}`);
  }
  const sum = zero();
  const sumModels = new Set();
  for (const f of files) {
    let t;
    try {
      t = summarize(resolveTaskOutput(f));
    } catch (e) {
      err(`usage.mjs: cannot read ${f}: ${e.message}`);
      return 1;
    }
    if (t.assistants === 0) { err(`usage.mjs: ${f}: not an agent transcript (no assistant record)`); return 1; }
    out(cold ? coldLine(label(f), t) : context ? `${label(f)}  context ${t.lastContext} (last call)  peak ${t.peakContext}` : line(label(f), t));
    for (const k of Object.keys(sum)) sum[k] += t[k];
    for (const mdl of t.models) sumModels.add(mdl);
  }
  sum.models = [...sumModels].sort();
  if (files.length >= 2 && !context) out(cold ? coldLine('total', sum) : line('total', sum));
  return 0;
}

function selfTest(out, err) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-mjs-'));
  const failures = [];
  let passed = 0;
  const expect = (label, cond, detail = '') => {
    if (cond) { passed++; out(`pass ${label}`); } else { failures.push(label); err(`FAIL ${label} ${detail}`); }
  };
  const run = (argv) => {
    const got = [];
    let code;
    try {
      code = main(argv, { out: (s) => got.push(s), err: (s) => got.push(s) });
    } catch (e) {
      code = `threw ${e.message}`;
    }
    return { code, got, text: `exit ${code}: ${got.join(' | ')}` };
  };
  const asst = (id, model, u) => JSON.stringify({ type: 'assistant', message: { id, model, role: 'assistant', usage: u } });
  try {
    const mainFile = path.join(tmp, 'main.jsonl');
    const subDir = path.join(tmp, 'subagents');
    fs.mkdirSync(subDir);
    const m1 = { input_tokens: 1000, cache_creation_input_tokens: 100000, cache_read_input_tokens: 0,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100000 } };
    fs.writeFileSync(mainFile, [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } }),
      asst('m1', 'claude-opus-5-5', { ...m1, output_tokens: 50000 }),
      asst('m1', 'claude-opus-5-5', { ...m1, output_tokens: 80000 }),
      JSON.stringify({ type: 'user', isMeta: true, message: { role: 'user', content: 'a continuation' } }),
      asst('m2', 'claude-opus-5-5', { input_tokens: 1000, cache_creation_input_tokens: 200000,
        cache_read_input_tokens: 1000000, output_tokens: 20000 }),
      '{ not json',
      asst('syn', '<synthetic>', { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 }),
    ].join('\n') + '\n');
    fs.writeFileSync(path.join(subDir, 'agent-abc.jsonl'), asst('s1', 'claude-opus-5-5', { input_tokens: 0,
      cache_creation_input_tokens: 0, cache_read_input_tokens: 500000, output_tokens: 10000 }) + '\n');
    fs.writeFileSync(path.join(subDir, 'agent-abc.meta.json'), JSON.stringify({ agentType: 'gsd-executor' }));

    const r1 = run([mainFile]);
    const want1 = 'main:main  turns 2  input 2000  cache-read 1000000  cache-write 300000 (5m 200000, 1h 100000)  ' +
      'output 100000  usd 4.01  model claude-opus-5-5  model-priced usd 4.01  ' +
      'ledger: 2 turns, rd 1.00M, wr 300.0k, out 100.0k, 4.01 USD, model-priced 4.01 USD';
    expect('u1 main: turns, tokens, usd and the ledger fragment', r1.code === 0 && r1.got.length === 2 &&
      r1.got[0].startsWith('prices ') && r1.got[1].startsWith(want1), r1.text);
    const r2 = run([subDir]);
    expect('u2 the directory: gsd-executor:abc, 1 turn, 0.30 USD', r2.code === 0 && r2.got.length === 2 &&
      r2.got[1].startsWith('gsd-executor:abc  turns 1  ') && r2.got[1].includes('  usd 0.30  '), r2.text);
    const r3 = run([mainFile, subDir]);
    expect('u3 both: a total line, 3 turns, 4.31 USD', r3.code === 0 && r3.got.length === 4 &&
      r3.got[3].startsWith('total  turns 3  ') && r3.got[3].includes('  usd 4.31  '), r3.text);
    expect('u4 unreadable 1, the synthetic line no turn', r1.code === 0 && r1.got.length === 2 &&
      r1.got[1].endsWith('  unreadable 1') && r1.got[1].includes('  turns 2  '), r1.text);
    const sonFile = path.join(tmp, 'sonnet.jsonl');
    fs.writeFileSync(sonFile, [
      asst('n1', 'claude-sonnet-5-5', { input_tokens: 1000000, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000000,
        output_tokens: 1000000 }),
      asst('n2', 'claude-unknown-9', { input_tokens: 1000000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
        output_tokens: 0 }),
    ].join('\n') + '\n');
    const r8 = run([sonFile]);
    // Sonnet turn: 2 + 0.1 + 10 = 12.10; the unknown model falls back to Opus list: 4.00; Opus-list usd: 24.2 + 4 = 28.20.
    expect('u8 a Sonnet fixture: model-priced 16.10 against usd 28.20, both model ids', r8.code === 0 && r8.got.length === 2 &&
      r8.got[1].includes('  usd 28.20  model claude-sonnet-5-5,claude-unknown-9  model-priced usd 16.10  ') &&
      r8.got[1].endsWith('28.20 USD, model-priced 16.10 USD'), r8.text);
    // --cold: a call is cold when its cache write is above half of input + cache read + cache write.
    const coldFile = path.join(tmp, 'cold.jsonl');
    fs.writeFileSync(coldFile, [
      // cold: 100k write of 101k context, Opus: 1000*4 + 100000*5 = 0.504
      asst('c1', 'claude-opus-5-5', { input_tokens: 1000, cache_creation_input_tokens: 100000, cache_read_input_tokens: 0, output_tokens: 0 }),
      // warm: 10k write of 1.01M context
      asst('c2', 'claude-opus-5-5', { input_tokens: 0, cache_creation_input_tokens: 10000, cache_read_input_tokens: 1000000, output_tokens: 0 }),
      // exactly half is not cold: 50k write, 50k read
      asst('c3', 'claude-opus-5-5', { input_tokens: 0, cache_creation_input_tokens: 50000, cache_read_input_tokens: 50000, output_tokens: 0 }),
      // cold Sonnet: 1M write at 2.5 = 2.50
      asst('c4', 'claude-sonnet-5-5', { input_tokens: 0, cache_creation_input_tokens: 1000000, cache_read_input_tokens: 0, output_tokens: 0 }),
    ].join('\n') + '\n');
    const r9 = run(['--cold', coldFile]);
    // the first call (c1) is left out: c2 0.25 + c3 0.26 + c4 2.50 = 3.01 total; cold (c4 only) 2.50
    expect('u9 --cold skips the first call: 3 calls, 1 cold, cold usd 2.50, total usd 3.01', r9.code === 0 && r9.got.length === 2 && r9.got[0].startsWith('cold report') &&
      r9.got[1] === 'main:cold  calls 3  cold calls 1  cold usd 2.50  total usd 3.01', r9.text);
    const r10 = run(['--cold', coldFile, subDir]);
    expect('u10 --cold with two paths: a total line', r10.code === 0 && r10.got.length === 4 && r10.got[3].startsWith('total  calls 3  cold calls 1  '), r10.text);
    // B1 --context: the size of one call, never the cumulative totals. Contexts 101k, 1.01M, 100k, 1.0M: last 1000000, peak 1010000.
    const r12 = run(['--context', coldFile]);
    expect('u12 --context: last call 1000000, peak 1010000', r12.code === 0 && r12.got.length === 2 &&
      r12.got[1] === 'main:cold  context 1000000 (last call)  peak 1010000', r12.text);
    const r13 = run(['--context', mainFile, subDir]);
    expect('u13 --context with two paths: one line each, no total', r13.code === 0 && r13.got.length === 3 &&
      r13.got[1] === 'main:main  context 1201000 (last call)  peak 1201000' && r13.got[2] === 'gsd-executor:abc  context 500000 (last call)  peak 500000', r13.text);
    const r14 = run(['--context']);
    expect('u14 --context alone: exit 2', r14.code === 2, r14.text);
    const sonB = path.join(tmp, 'sonb.jsonl');
    fs.writeFileSync(sonB, asst('z1', 'claude-sonnet-5-6', { input_tokens: 1000000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 }) + '\n');
    const r15 = run([sonB]);
    expect('u15 N13 any claude-sonnet-* id at Sonnet rates: model-priced 2.00 against usd 4.00', r15.code === 0 && r15.got[1].includes('  usd 4.00  ') && r15.got[1].includes('model-priced usd 2.00  '), r15.text);
    // acp.13 E4: a task-output file (<id>.output) reports like a transcript; an empty one falls back to the subagents transcript.
    const taskFile = path.join(tmp, 'a1b2c3.output');
    fs.writeFileSync(taskFile, fs.readFileSync(coldFile));
    const r16 = run(['--context', taskFile]);
    expect('u16 E4 --context on a task-output file: last call 1000000, peak 1010000, label task:a1b2c3', r16.code === 0 && r16.got.length === 2 &&
      r16.got[1] === 'task:a1b2c3  context 1000000 (last call)  peak 1010000', r16.text);
    const projDir = path.join(tmp, 'projects', 'proj1', 'sess1', 'subagents');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'agent-zz9.jsonl'), fs.readFileSync(coldFile));
    const emptyTask = path.join(tmp, 'zz9.output');
    fs.writeFileSync(emptyTask, '');
    process.env.USAGE_PROJECTS_DIR = path.join(tmp, 'projects');
    const r17 = run(['--context', emptyTask]);
    delete process.env.USAGE_PROJECTS_DIR;
    expect('u17 E4 an empty task-output file reads the subagents transcript', r17.code === 0 && r17.got[1] === 'task:zz9  context 1000000 (last call)  peak 1010000', r17.text);
    // N2: a background Bash task's .output (no assistant record) is no transcript: exit 1, not "context 0"
    const bashOut = path.join(tmp, 'bash-task.output');
    fs.writeFileSync(bashOut, 'npm test\nall 5 passed\n');
    const r18 = run(['--context', bashOut]);
    expect('u18 N2 a file with no assistant record: exit 1, "not an agent transcript"', r18.code === 1 && r18.got.some((l) => l.includes('not an agent transcript')) && !r18.got.some((l) => l.includes('context 0')), r18.text);
    const r11 = run(['--cold']);
    expect('u11 --cold alone: exit 2', r11.code === 2 && r11.got.some((l) => l.startsWith('usage:')), r11.text);
    const r5 = run([]);
    expect('u5 no PATH: exit 2', r5.code === 2 && r5.got.some((l) => l.startsWith('usage:')), r5.text);
    const r6 = run([path.join(tmp, 'missing.jsonl')]);
    expect('u6 a missing PATH: exit 2', r6.code === 2 && r6.got.some((l) => l.startsWith('usage:')), r6.text);
    const r7 = run(['--bogus']);
    expect('u7 --bogus: exit 2', r7.code === 2 && r7.got.some((l) => l.startsWith('usage:')), r7.text);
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
