#!/usr/bin/env node
// scripts/framework/wake-steps.mjs - GSD-ACP acp.68: what each wake of the coordinating session cost, in steps and input tokens.
//   node scripts/framework/wake-steps.mjs [TRANSCRIPT.jsonl] [--hours 6] [--mb 256] [--line]
//   No TRANSCRIPT: this session's own (CLAUDE_CODE_SESSION_ID). --line: one line, for the self tick.
// A wake = a turn that a background task, a helper or another session started; a turn the owner started is counted apart, because
// the owner may ask for work. A step = one request to the model; its input is the whole context again, read from the cache or not.
// Alarm: an automated wake over ALARM steps, a median over TARGET, or steps whose usage is unknown (unknown is never "fine").
// Reads the last --mb of the file only (a long session's log grows to gigabytes) and says so when the window starts too late.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const TARGET = 8;
export const ALARM = 15;
// acp.71: every step reads the whole context again. Two coordinators stood at 179k and 141k tokens on average: over a third of their cost.
export const CONTEXT = 120_000;

/** The text of the last `bytes` of a file, from a whole line on; cut = the file is longer than that. */
export function tail(file, bytes) {
  const size = fs.statSync(file).size; const from = Math.max(0, size - bytes);
  const fd = fs.openSync(file, 'r'); const parts = []; const buf = Buffer.alloc(1 << 24); let at = from;
  try { for (let n; at < size && (n = fs.readSync(fd, buf, 0, buf.length, at)) > 0; at += n) parts.push(Buffer.from(buf.subarray(0, n))); } finally { fs.closeSync(fd); }
  const all = Buffer.concat(parts); const lines = [];
  for (let i = from ? all.indexOf(10) + 1 : 0; i < all.length;) { let e = all.indexOf(10, i); if (e < 0) e = all.length; lines.push([i, e]); i = e + 1; }
  return { cut: from > 0, lines: lines.map(([a, b]) => all.toString('utf8', a, b)) };
}

/** The turns of a session log: { t, kind: 'auto' | 'owner', steps, input, unknown }. */
export function wakesOf(lines) {
  const out = []; let cur = null; const seen = new Map();
  for (const line of lines) {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain) continue;
    if (o.type === 'user') {
      const from = o.origin?.kind;
      if (from) { cur = { t: Date.parse(o.timestamp), kind: from === 'human' ? 'owner' : 'auto', steps: 0, input: 0, unknown: 0 }; out.push(cur); }
      continue;
    }
    if (o.type !== 'assistant' || !cur || !o.message || o.message.model === '<synthetic>') continue;
    const id = o.message.id ?? o.uuid; const u = o.message.usage;
    const n = u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0;
    // One answer is written as several records with the same id: one step, counted once.
    if (!seen.has(id)) { seen.set(id, { w: cur, n }); cur.steps += 1; cur.input += n; cur.context = n || cur.context; if (!n) cur.unknown += 1; continue; }
    const s = seen.get(id); if (n > s.n) { if (!s.n) s.w.unknown -= 1; s.w.input += n - s.n; s.n = n; s.w.context = n; }
  }
  return out;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };

/** The verdict over the finished wakes since a time. The last turn may still run: it counts for the alarm, not for the median. */
export function judge(wakes, since) {
  const all = wakes.filter((w) => w.t >= since && w.steps > 0); const auto = all.filter((w) => w.kind === 'auto');
  const done = auto.filter((w) => w !== all[all.length - 1]); const base = done.length ? done : auto;
  const r = { auto, owner: all.filter((w) => w.kind === 'owner'), steps: median(base.map((w) => w.steps)), input: median(base.map((w) => w.input)) };
  r.over = auto.filter((w) => w.steps > ALARM); r.unknown = all.reduce((n, w) => n + w.unknown, 0); r.why = [];
  if (r.steps > TARGET) r.why.push(`median ${r.steps} steps a wake, at most ${TARGET}`);
  if (r.over.length) r.why.push(`${r.over.length} wake(s) over ${ALARM} steps, the longest ${Math.max(...r.over.map((w) => w.steps))}`);
  r.context = all.at(-1)?.context ?? 0;
  if (r.context > CONTEXT) r.why.push(`context ${Math.round(r.context / 1000)}k tokens, at most about 100k: write the card, then compact or start a fresh chat`);
  if (r.unknown) r.why.push(`${r.unknown} step(s) with unknown usage`);
  return r;
}

const M = (n) => `${(n / 1e6).toFixed(2)}M`;
export function lineOf(r, hours) {
  if (!r.auto.length && !r.owner.length) return `wake steps: NOT MEASURED, no turn found in the last ${hours} h`;
  const s = `${r.auto.length} wakes in ${hours} h, median ${r.steps} steps and ${M(r.input)} input`;
  return r.why.length ? `wake steps: ALARM ${r.why.join('; ')} (${s}). One report, hand the work to a helper, end the turn.` : `wake steps: ok, ${s}`;
}

/** This session's log: by the id in the environment, in any project folder. */
export function ownTranscript(env = process.env, home = os.homedir()) {
  const root = path.join(home, '.claude', 'projects'); const id = env.CLAUDE_CODE_SESSION_ID;
  if (!id || !fs.existsSync(root)) return null;
  return fs.readdirSync(root).map((d) => path.join(root, d, `${id}.jsonl`)).find((f) => fs.existsSync(f)) ?? null;
}

function main(argv) {
  const opt = (k, d) => { const i = argv.indexOf(k); return i < 0 ? d : Number(argv[i + 1]); };
  const hours = opt('--hours', 6); const mb = opt('--mb', 256);
  const file = argv.find((a, i) => !a.startsWith('--') && !['--hours', '--mb'].includes(argv[i - 1])) ?? ownTranscript();
  if (!(hours > 0) || !(mb > 0)) { console.error('usage: wake-steps.mjs [TRANSCRIPT.jsonl] [--hours N] [--mb N] [--line]'); return 2; }
  if (!file || !fs.existsSync(file)) { console.log('wake steps: NOT MEASURED, no session log found'); return 2; }
  const { lines, cut } = tail(file, mb * 1024 * 1024); const wakes = wakesOf(lines); const since = Date.now() - hours * 3600e3;
  const r = judge(wakes, since); const late = cut && !(wakes[0]?.t < since);
  console.log(lineOf(r, hours) + (late ? ` [only the last ${mb} MB read: the window starts later, use --mb]` : ''));
  if (!argv.includes('--line')) for (const w of [...r.auto, ...r.owner].sort((a, b) => a.t - b.t).slice(-20)) console.log(`${new Date(w.t).toTimeString().slice(0, 5)} ${w.kind.padEnd(5)} ${String(w.steps).padStart(3)} steps ${M(w.input)}`);
  return r.why.length ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
