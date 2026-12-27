#!/usr/bin/env node
// scripts/framework/wait-cost.mjs - GSD-ACP acp.66: what the helpers of a session paid for waiting, as one short table.
//   node scripts/framework/wait-cost.mjs DIR [--since ISO] [--until ISO]
//   DIR = the session's helper folder, C:/Users/NAME/.claude/projects/PROJECT/SESSION-ID/subagents; --since: 24 hours ago when left out.
// A reload = a step that finds less than half of the previous step's context in the cache (contexts over 60k only). Its cause is read
// from the previous step: the context got smaller (a compaction), or the cache ran out, and then what that step did meanwhile.
// The one number to compare between nights is the last line. Reads files, writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { waits } from './wait-guard.mjs';

/** A helper's cache lives this long after a request (measured: kept below 300 s, lost from 310 s on). */
export const CACHE_S = 300;
export const CAUSES = {
  compaction: 'normal compaction',
  several: 'after several calls in one step',
  one: 'after one long call',
  helper: 'after waiting for its own helper',
  again: 'called again after its hand-back',
  other: 'other (long writing, cache lost early)',
};

/** The steps of one transcript: { since, t, read, wrote, ctx, tools }; since = when the request went out. */
export function stepsOf(text) {
  const steps = new Map(); let before = null;
  for (const line of text.split('\n')) {
    // A record of a large file holds nothing we need but its time.
    const big = line.length > 200000 && !line.includes('"type":"assistant"');
    let o; try { o = big ? { timestamp: line.match(/"timestamp":"([^"]+)"/)?.[1] } : JSON.parse(line); } catch { continue; }
    const t = Date.parse(o?.timestamp ?? ''); const u = o?.message?.usage;
    if (o?.type !== 'assistant') { if (Number.isFinite(t)) before = t; continue; }
    if (!u || !o.message.id) continue;
    if (!steps.has(o.message.id)) {
      const read = u.cache_read_input_tokens || 0; const wrote = u.cache_creation_input_tokens || 0;
      steps.set(o.message.id, { since: before ?? t, t, read, wrote, ctx: read + wrote + (u.input_tokens || 0), tools: [] });
    }
    for (const b of o.message.content || []) if (b.type === 'tool_use') steps.get(o.message.id).tools.push({ name: b.name, input: b.input });
  }
  return [...steps.values()].filter((s) => s.ctx > 0);
}

/** The cause of a reload between two steps, or null when the cache held. */
export function causeOf(prev, s) {
  if (prev.ctx <= 60000 || s.read >= prev.ctx / 2) return null;
  if (s.ctx < prev.ctx * 0.7) return 'compaction';
  const work = prev.tools.filter((x) => x.name !== 'SubagentHandback');
  if (!work.length) return 'again';
  if ((s.since - prev.since) / 1000 < CACHE_S) return 'other';
  if (work.some((x) => x.name === 'Agent' || x.name === 'Task')) return 'helper';
  return work.length > 1 ? 'several' : 'one';
}

export function measure(files, since, until) {
  const r = { helpers: 0, steps: 0, written: 0, causes: {}, warm: { n: 0, read: 0 }, twoWaits: 0 };
  for (const k of Object.keys(CAUSES)) r.causes[k] = { n: 0, lost: 0 };
  for (const f of files) {
    const steps = stepsOf(fs.readFileSync(f, 'utf8')); let seen = false;
    steps.forEach((s, i) => {
      if (s.t < since || s.t > until) return;
      seen = true; r.steps++; r.written += s.wrote;
      const held = s.tools.filter((x) => waits(x.name, x.input)).length; const next = steps[i + 1];
      if (held > 1) r.twoWaits++;
      if (held && next && !causeOf(s, next)) { r.warm.n++; r.warm.read += s.read; }
      const cause = i ? causeOf(steps[i - 1], s) : null;
      if (cause) { r.causes[cause].n++; r.causes[cause].lost += Math.min(s.ctx - s.read, steps[i - 1].ctx); }
    });
    if (seen) r.helpers++;
  }
  return r;
}

export function table(r) {
  const M = (n) => (n / 1e6).toFixed(2); const row = (name, n, lost) => `  ${name.padEnd(46)}${String(n).padStart(6)}${lost === undefined ? '' : M(lost).padStart(10)}`;
  const expired = Object.entries(r.causes).filter(([k]) => k !== 'compaction').map(([, v]) => v);
  const sum = (k) => expired.reduce((s, v) => s + v[k], 0);
  return [`${r.helpers} helpers, ${r.steps} steps`, `  ${'context loaded again'.padEnd(46)} times  M tokens`,
    ...Object.entries(CAUSES).map(([k, name]) => row(name, r.causes[k].n, r.causes[k].lost)),
    row('expired caches together (all but compaction)', sum('n'), sum('lost')),
    row('steps with two or more waits', r.twoWaits), `  ${`warm waits (they read ${M(r.warm.read)} M)`.padEnd(46)}${String(r.warm.n).padStart(6)}`,
    `COMPARE: ${M(sum('lost'))} of ${M(r.written)} M written tokens lost to expired caches (${r.written ? ((100 * sum('lost')) / r.written).toFixed(1) : '0.0'}%)`].join('\n');
}

export function main(argv, { out = console.log, err = console.error, now = Date.now() } = {}) {
  const usage = 'usage: node scripts/framework/wait-cost.mjs DIR [--since ISO] [--until ISO]';
  let dir = null; let since = now - 24 * 3600e3; let until = now;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--since' || argv[i] === '--until') {
      const t = Date.parse(argv[i + 1] ?? '');
      if (!Number.isFinite(t)) { err(`${argv[i]} needs a time such as 2026-12-26T18:00Z\n${usage}`); return 2; }
      if (argv[i++] === '--since') since = t; else until = t;
    } else if (dir === null && !argv[i].startsWith('--')) dir = argv[i];
    else { err(usage); return 2; }
  }
  if (!dir || !fs.existsSync(dir)) { err(dir ? `no such folder: ${dir}` : usage); return 2; }
  const files = fs.readdirSync(dir).filter((f) => /^agent-.*\.jsonl$/.test(f)).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).mtimeMs >= since);
  const r = measure(files, since, until);
  // An empty table would read as a perfect night.
  if (!r.steps) { err(`no helper steps in ${dir} between ${new Date(since).toISOString()} and ${new Date(until).toISOString()}`); return 1; }
  out(table(r)); return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
