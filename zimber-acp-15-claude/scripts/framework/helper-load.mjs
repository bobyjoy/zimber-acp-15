#!/usr/bin/env node
// scripts/framework/helper-load.mjs - GSD-ACP acp.70: how many helpers really work, per coordinating chat, against the open plans.
//   node scripts/framework/helper-load.mjs [--minutes 20] [--min 3] [--open N] [--who claude|codex|both] [--hours H] [--line]
// Why (measured): a coordinator followed the release only; one or two helpers worked for hours beside 57 open plans, and no line said so.
// A helper works when it made more than 2 model calls in the window. One that waits for a machine run makes none: its place is free.
// The number is helpers AT THE SAME TIME (the middle one of the 5-minute counts), not everyone who worked in the window: that read 7 where
// 3 places existed. The limit on helpers counts for ONE chat, so the table is per chat: work of several tracks belongs in several lead chats.
// Open plans: --open N, else the checked plans in .planning/PLAN-TRACKER.md (plan-tracker.mjs writes it) with the age of that table; without
// that file the line says "open plans not given". With open plans, fewer than --min
// working helpers is an ALARM. A table older than a day is said, because a wrong zero from an old file once kept planning shut for 16 days.
// --hours H: the same count for every half hour back, to see when it stood still. Reads only the end of each log, writes nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HEAD = 400_000; // the first record of a helper's log names its parent chat
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };

/** The first line and the last `bytes` of a file. The size comes from the open file: Windows shows an old one in the folder while a log is written. */
export function ends(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size; const read = (at, n) => { const b = Buffer.alloc(n); return b.toString('utf8', 0, fs.readSync(fd, b, 0, n, at)); };
    return { first: read(0, Math.min(HEAD, size)).split('\n')[0], tail: read(Math.max(0, size - bytes), Math.min(bytes, size)) };
  } finally { fs.closeSync(fd); }
}

/** The times of a helper's model calls. Claude writes one answer as several records with the same id: one call. */
export function callsOf(text, who) {
  const out = new Map();
  for (const line of text.split('\n')) {
    if (who === 'codex') { const m = /^\{"timestamp":"([^"]+)"[^\n]{0,80}"token_count"/.exec(line); if (m) out.set(out.size, Date.parse(m[1])); continue; }
    if (!line.includes('"type":"assistant"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type === 'assistant' && o.message?.model !== '<synthetic>') out.set(o.message?.id ?? o.uuid, Date.parse(o.timestamp));
  }
  return [...out.values()];
}

/** Every helper log of the last days: { who, chat, name, calls }. */
export function helpers({ home = os.homedir(), who = 'both', since, bytes = 3_000_000 }) {
  const out = []; const old = since - 3 * 86400e3; // folder times lag behind on Windows, so only clearly old files are left out
  const add = (file, kind, chat, name) => { const e = ends(file, bytes); const id = chat ?? codexIds(e.first); if (id) out.push({ who: kind, chat: id.chat ?? id, name: name ?? id.name, calls: callsOf(e.tail, kind).filter((t) => t >= since) }); };
  if (who !== 'codex') {
    const root = path.join(home, '.claude', 'projects');
    for (const p of dirs(root)) for (const s of p.isDirectory() ? dirs(path.join(root, p.name)) : []) {
      const d = path.join(root, p.name, s.name, 'subagents');
      for (const f of s.isDirectory() ? dirs(d) : []) {
        const file = path.join(d, f.name); if (!f.name.endsWith('.jsonl') || fs.statSync(file).mtimeMs < old) continue;
        let name = f.name.slice(0, -6); try { name = JSON.parse(fs.readFileSync(`${file.slice(0, -6)}.meta.json`, 'utf8')).description || name; } catch { /* the file name will do */ }
        add(file, 'claude', s.name, name);
      }
    }
  }
  if (who !== 'claude') {
    for (let t = old; t <= Date.now() + 86400e3; t += 86400e3) {
      const d = path.join(home, '.codex', 'sessions', ...new Date(t).toISOString().slice(0, 10).split('-'));
      for (const f of dirs(d)) if (f.name.endsWith('.jsonl')) add(path.join(d, f.name), 'codex');
    }
  }
  return out;
}

/** Parent chat and name from the first record of a Codex log; null for a chat of its own. */
export function codexIds(first) {
  const chat = /"parent_thread_id":"([^"]+)"/.exec(first)?.[1]; if (!chat) return null;
  return { chat, name: /"agent_path":"(?:\/root\/)?([^"]+)"/.exec(first)?.[1] ?? 'helper' };
}

/** Working helpers per chat between two times. */
export function working(list, from, to, least = 3) {
  const by = {};
  for (const h of list) { const n = h.calls.filter((t) => t >= from && t < to).length; if (n >= least) (by[`${h.who} ${h.chat.slice(-6)}`] ??= []).push(`${h.name}:${n}`); }
  return by;
}

/** Helpers at the same time: how many made a call in each 5 minutes, the lower middle of those counts. */
export function atOnce(list, from, to, slot = 300e3) {
  const counts = []; for (let t = from; t < to; t += slot) counts.push(list.filter((h) => h.calls.some((c) => c >= t && c < Math.min(t + slot, to))).length);
  return counts.sort((a, b) => a - b)[Math.floor((counts.length - 1) / 2)] ?? 0;
}

/** One line. Unknown is never "fine": no log at all says so. open null = the number of open plans was not given. */
export function lineOf({ seen, n, by, open, min, minutes, joinFirst = false }) {
  const s = `${n} working at the same time in the last ${minutes} min${Object.keys(by).length ? ` (took part: ${Object.entries(by).map(([c, x]) => `${c}: ${x.length}`).join(', ')})` : ''}`;
  if (!seen && open !== 0) return `helper load: NOT MEASURED, no helper log found${open ? `, ${open} open plans wait` : ''}`;
  if (open === null) return `helper load: ${s}; open plans not given (--open N)`;
  if (joinFirst) return `helper load: ${s}. Joins come first (flow line): no new plan starts, however few helpers work.`;
  if (open > 0 && n < Math.min(min, open)) return `helper load: ALARM ${s}, ${open} open plans wait. Start the first ready plan of each track now, or name what blocks each one.`;
  return `helper load: ok, ${s}, ${open} open plans`;
}

/** The checked plans nobody has started, from the totals of the plan tracker: { open, hours } or null when the table is not there. */
export function openPlans(text, now = Date.now()) {
  const at = Date.parse(/^Generated (\S+)/m.exec(text)?.[1]); const lines = text.split('\n'); const i = lines.findIndex((l) => /^\| Repo \|.*PLANNED AND CHECKED/.test(l));
  if (i < 0 || !Number.isFinite(at)) return null;
  const col = lines[i].split('|').findIndex((c) => c.trim() === 'PLANNED AND CHECKED'); let open = 0;
  for (const l of lines.slice(i + 2)) { if (!l.startsWith('|')) break; open += Number(l.split('|')[col]) || 0; }
  return { open, hours: (now - at) / 3600e3 };
}

async function main(argv) {
  const opt = (k, d) => { const i = argv.indexOf(k); return i < 0 ? d : Number(argv[i + 1]); };
  const minutes = opt('--minutes', 20), min = opt('--min', 3), hours = opt('--hours', 0); let open = opt('--open', null), age = '';
  if (open === null) { let t = null; try { t = openPlans(fs.readFileSync('.planning/PLAN-TRACKER.md', 'utf8')); } catch { /* said as not given */ } if (t) { open = t.open; if (t.hours > 24) age = ` SUSPECT: the plan table is ${Math.round(t.hours)} h old, make it again.`; } }
  const who = argv.includes('--who') ? argv[argv.indexOf('--who') + 1] : 'both';
  if (!(minutes > 0) || !(min > 0) || !(hours >= 0) || (open !== null && !(open >= 0)) || !['claude', 'codex', 'both'].includes(who)) { console.error('usage: helper-load.mjs [--minutes N] [--min N] [--open N] [--who claude|codex|both] [--hours N] [--line]'); return 2; }
  const now = Date.now(); const since = now - Math.max(minutes * 60e3, hours * 3600e3);
  const list = helpers({ who, since, bytes: hours ? 40_000_000 : 3_000_000 }); const by = working(list, now - minutes * 60e3, now + 1); const n = atOnce(list, now - minutes * 60e3, now);
  // acp.71: a free place is no reason to start a plan while finished ones wait for their join. The tick prints both lines from here.
  let stop = false;
  if (argv.includes('--line')) {
    try { const f = await import('./flow.mjs'); const v = f.verdict(f.flow(f.mainOf(process.cwd()))); stop = v.stop; console.log(v.text); }
    catch (e) { console.log(`flow: NOT MEASURED, ${String(e.message).split('\n')[0].slice(0, 120)}`); }
  }
  const text = lineOf({ seen: list.length, n, by, open, min, minutes, joinFirst: stop }) + age; console.log(text);
  if (!argv.includes('--line')) for (const [c, x] of Object.entries(by)) console.log(`  ${c}: ${x.join(' ')}`);
  for (let t = Math.floor(since / 18e5) * 18e5; hours && t < now; t += 18e5) { const w = working(list, t, t + 18e5); const x = Object.values(w).flat(); console.log(`${new Date(t).toTimeString().slice(0, 5)} ${atOnce(list, t, Math.min(t + 18e5, now))} at once; ${x.join(' ')}`.slice(0, 260)); }
  return stop || /ALARM|NOT MEASURED/.test(text) ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
