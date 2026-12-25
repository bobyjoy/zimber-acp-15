#!/usr/bin/env node
// scripts/framework/efficiency.mjs - GSD-ACP self-improvement loop: measure this side's own work, find the causes, judge the lessons.
// Rules: .claude/get-shit-done/references/self-improvement.md. No limit, lane, phase or path of a project is written here: the
// project's numbers live in .planning/acp-limits.json and its lessons in .planning/LESSONS.json.
//   node scripts/framework/efficiency.mjs [--since ISO | --hours N | --due N] [--record] [--json]   the audit (default: 4 hours)
//   --due N: only when the last recorded audit is N hours old, over the time since it; else prints nothing
//   node scripts/framework/efficiency.mjs --lint                                          check the lessons file only
// --record appends the audit to the history file; only recorded audits move a lesson's status.
// Read-only on transcripts, prints no message text. Node 22 ESM, builtins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const DEFAULTS = {
  transcripts: [], // folder names under ~/.claude/projects; empty = the folder of this checkout
  testRows: null, // a folder of *.gate.json receipts, or null
  checkLabel: '^(.+-reach-[0-9a-f]{7,40})-', // the part of a receipt label that names one check of one version
  checkReports: null, // the start of the folders that hold the vitest JSON reports of the merge checks, in any worktree, or null
  history: '.deploy-temp/efficiency/history.jsonl',
  prices: { opus: [4, 0.2, 20], sonnet: [2, 0.1, 10], haiku: [0.1, 0.01, 0.5], fable: [8, 0.2, 40] }, // input, cache read, output per MTok
  roles: [ // first match wins, first on the agent type, then on the description
    ['planning', 'planner|plan-checker|roadmapper|^(plan|check|re-?check|confirm|revis|outline|judge)\\b|\\b(re-?check|revision|confirm check|round \\d)'],
    ['review', 'verifier|integration-checker|\\b(review|audit)'],
    ['building', 'executor|debugger|^(execute|continue|build|finish|fix|implement)\\b'],
  ],
  // One part of a shell command that only looks at a run; a step of nothing else is a look (looksAtRun).
  looks: '^(?:cd|echo|sleep|cat|tail|head|grep|sed|wc|ls|date|cut|tr|sort|uniq|awk|export|\\w+=\\S*|true|for|do|done|until|while|if|then|else|fi|test|break|\\[|node\\s.*(?:wait-run|light-run\\S*\\s+--status))(?=\\W|$)',
  lookWords: 'wait-run|\\bsleep\\s+\\d|\\.exit\\b|--status',
  lookWork: '(?<!wait-run|light-run)\\.(?:[cm]?[jt]sx?|md|sql|css|ps1)\\b', // a file somebody reads or writes: that step did work
  helperPeak: 300000, // tokens: the hand-off limit of a helper (acp.58)
  unusual: 1.5, // no fixed limit for a metric: this many times its own usual value is worth a look
  limits: {}, // metric -> number; a project sets only what it has measured
  lessonProof: 2, // audits in a row that prove a lesson
  lessonPatience: 3, // audits without a real gain before the fix itself must change
};
/** Every metric: lower is better. */
export const METRICS = {
  planningShare: 'planning cost as a share of planning plus building',
  coordinationShare: 'main sessions as a share of all cost',
  coldRereadShare: 'cost of whole-context re-reads after the cache ran out, share of all cost',
  oversizeShare: 'cost of helper calls above the helper size limit, share of all cost (a note: a fresh helper there costs the same)',
  wasteShare: 'cost of cold re-reads, looks at a run and one-step wakes, each call once, share of all cost',
  carriedShare: 'old skill texts as a share of a main session context after compaction',
  idleWakeShare: 'main-session turns that woke for one step only, share of main-session cost',
  repeatedTestShare: 'minutes spent on a test row that had already run, share of test minutes',
  checkMinutes: 'test minutes that 9 of 10 checks of one version stayed below',
  shortTestWait: 'minutes in the queue that 9 of 10 tests of under 2 minutes stayed below',
  idleQueueShare: 'time the queue ran nothing for 2 minutes or more while work waited, share of the time it had work',
  storedCopyShare: 'failed tests of the merge checks that only hold an outdated copy of a result, share of all their failed tests',
};

/** Metrics that are shown and never raise a finding. */
export const NOTES = new Set(['oversizeShare']);
/** A metric whose way of counting changed: its recorded values and its lessons count only with the same number, never against the old ones. */
export const MEASURE = { wasteShare: 2, oversizeShare: 2 }; // oversizeShare 2: the size limit went from 200k to 300k; wasteShare 2: without the size limit (it counted every call above it whole: 39% shown, about 9% lost)
const sameMeasure = (k, given) => (given ?? 1) === (MEASURE[k] ?? 1);
export const comparable = (row) => ({ ...row, metrics: Object.fromEntries(Object.entries(row.metrics ?? {}).filter(([k]) => sameMeasure(k, row.measure?.[k]))) });

const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return d; throw new Error(`${f}: ${e.message}`); } };
const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor((b.length - 1) / 2)]; };
const p90 = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.ceil(a.length * 0.9) - 1] : null);
const share = (a, b) => (b > 0 ? a / b : null);
/** Did a step only look whether a run had ended? uses: its tool calls. A command that also does something else is no look. */
export function looksAtRun(uses, cfg = DEFAULTS) {
  const part = new RegExp(cfg.looks), words = new RegExp(cfg.lookWords), work = new RegExp(cfg.lookWork);
  return uses.length > 0 && uses.every((b) => {
    if (b.name === 'Monitor') return true;
    const text = String(b.input?.command ?? '').replace(/"[^"]*"|'[^']*'/g, (q) => q.replace(/[;|&\n]/g, ' '));
    return /^(?:Bash|PowerShell)$/.test(b.name) && words.test(text) && !work.test(text) && text.split(/[;|&\n]+/).map((s) => s.trim()).filter((s) => s && !/^\d?>/.test(s) && !/^\d+$/.test(s)).every((s) => part.test(s));
  });
}
export const roleOf = (type, name, roles) => [type, name].map((t) => roles.find(([, re]) => new RegExp(re, 'i').test(t || ''))?.[0]).find(Boolean) ?? 'other';

function transcriptFiles(cfg, from, home) {
  const out = [];
  const walk = (dir, depth) => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 3 && !/^(memory|tool-results)$/.test(e.name)) walk(p, depth + 1); }
      else if (e.name.endsWith('.jsonl') && fs.statSync(p).mtimeMs >= from) out.push(p);
    }
  };
  for (const n of cfg.transcripts) walk(path.join(home, '.claude', 'projects', n), 0);
  return out;
}

// A written line: an edit, or a command that writes a file or commits. A hand-back counts when its report opens with the word.
const writes = (u) => /^(Edit|Write)$/.test(u.name) || /git commit|writeFileSync|sed -i|cat > /.test(JSON.stringify(u.input ?? {}));
const handsBack = (b) => /^\W*FRESH-NEEDED/.test((b.type === 'text' ? b.text : /Handback|SendMessage/.test(b.name) ? b.input?.message : '') ?? '');

/** One transcript: its calls in the window, priced, with the cause of every whole-context re-read. */
export async function readTranscript(file, from, cfg, tail = 200e6) {
  const size = fs.statSync(file).size;
  const meta = read(file.replace(/\.jsonl$/, '.meta.json'), null);
  const r = { file, helper: !!meta || /[\\/]subagents[\\/]/.test(file), name: meta?.description || path.basename(file).slice(0, 8), type: meta?.agentType || '', usd: 0, steps: 0, peak: 0, over: 0, waste: 0, cold: [], turns: [], carried: null, fresh: false, calls: 0, end: 0, all: 0, first: null };
  const calls = new Map(); const waits = new Map(); let trigger = 'start'; let skills = null; let turn = null;
  const lines = readline.createInterface({ input: fs.createReadStream(file, { start: Math.max(0, size - tail), encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const t = Date.parse(o.timestamp || ''); const m = o.message;
    if (o.isCompactSummary) { trigger = 'compaction'; skills = 0; continue; }
    if (o.type === 'attachment' && skills !== null && o.attachment?.type === 'invoked_skills') skills = JSON.stringify(o.attachment).length / 4;
    if (o.type === 'user') {
      const tool = Array.isArray(m?.content) && m.content.some((b) => b.type === 'tool_result');
      if (!tool) { turn = { usd: 0, steps: 0 }; if (t >= from) r.turns.push(turn); }
      if (trigger !== 'compaction') trigger = tool ? 'tool' : 'message';
    }
    if (o.type !== 'assistant' || !m?.usage) continue;
    if ((m.content || []).some(handsBack)) r.fresh = true;
    for (const b of m.content || []) if (b.type === 'tool_use' && /wait-run|\bsleep\s+\d{2,}/.test(b.input?.command || '')) waits.set(m.id, new Set([...(waits.get(m.id) || []), b.id]));
    if (!calls.has(m.id)) calls.set(m.id, { t, trigger, turn, skills });
    const c = calls.get(m.id); (c.uses ??= []).push(...(m.content || []).filter((b) => b.type === 'tool_use')); c.u = m.usage; c.end = t; c.model = m.model || ''; trigger = 'tool'; skills = null;
  }
  let prev = null; let prevId = null; const priced = [];
  for (const [id, c] of calls) {
    const u = c.u; const p = cfg.prices[Object.keys(cfg.prices).find((k) => c.model.includes(k)) ?? 'opus'];
    const w = u.cache_creation_input_tokens || 0; const hour = u.cache_creation?.ephemeral_1h_input_tokens || 0; const cr = u.cache_read_input_tokens || 0;
    const writeUsd = ((w - hour) * p[0] * 1.25 + hour * p[0] * 2) / 1e6;
    const usd = writeUsd + ((u.input_tokens || 0) * p[0] + cr * p[1] + (u.output_tokens || 0) * p[2]) / 1e6;
    const ctx = w + cr + (u.input_tokens || 0); let reread = 0;
    // Over the whole transcript, not only the window: what a helper read before its first written line.
    r.calls++; r.all += usd; r.end = ctx; if (!r.first && c.uses?.some(writes)) r.first = { call: r.calls, ctx, usd: r.all };
    if (c.t >= from) {
      r.usd += usd; r.steps++; r.peak = Math.max(r.peak, ctx); if (r.helper && ctx > cfg.helperPeak) r.over += usd;
      if (c.turn) { c.turn.usd += usd; c.turn.steps++; }
      if (c.skills !== null) r.carried = c.skills / ctx;
      if (prev && w > ctx / 2 && ctx > 50000 && c.trigger !== 'compaction') {
        const gap = (c.t - prev.end) / 60000; const n = waits.get(prevId)?.size || 0;
        reread = writeUsd; r.cold.push({ usd: writeUsd, k: Math.round(w / 1000), gap: +gap.toFixed(1), cause: c.model !== prev.model ? 'the model was changed' : c.trigger === 'message' ? 'continued after a pause' : n > 1 ? `${n} waits in one step` : gap > 4.5 ? 'one step longer than the cache life' : 'the start of the context changed' });
      }
      // The step before this one decides: when it only looked at a run, this call reads the whole context to learn a yes or no.
      priced.push({ usd, turn: c.turn, look: !!prev && looksAtRun(prev.uses ?? [], cfg), reread });
    }
    prev = c; prevId = id;
  }
  // Each call once, the largest that applies; a turn's step count is known only here, at the end of the transcript.
  for (const x of priced) r.waste += x.look || (!r.helper && x.turn?.steps === 1) ? x.usd : x.reread;
  r.role = r.helper ? roleOf(r.type, r.name, cfg.roles) : 'coordination';
  return r;
}

export function testRows(dir, from, checkLabel = DEFAULTS.checkLabel, queue = path.join(process.env.GATE_SLOTS_DIR || path.join(os.homedir(), '.claude', 'gate-slots'), 'queue')) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  const names = fs.readdirSync(dir); const done = new Set(names); const now = Date.now();
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const f of names) {
    // A row still open: it waits or runs until now. run stays null, so only the idle-queue meter reads it. Its ticket lies in the queue folder until it ends:
    // a living program number alone proves nothing, Windows gives it again (measured: a test dropped the day before "waited" for 30 hours, and the idle share read 39.8% or 8.7% within one minute).
    if (f.endsWith('.gate.running.json') && !done.has(f.replace('.running', ''))) {
      const j = read(path.join(dir, f), {}); const asked = Date.parse(j.queuedAt || ''); const began = Date.parse(j.childAt || '') || null;
      if (j.ticket && fs.existsSync(queue) && !fs.existsSync(path.join(queue, j.ticket))) continue;
      if (asked && alive(began ? j.monitorPid : j.supervisorPid)) out.push({ label: j.label || f, check: null, key: f, run: null, wait: ((began ?? now) - asked) / 60000, end: now, began, why: j.holds?.at(-1)?.why });
    }
    if (!f.endsWith('.gate.json')) continue;
    let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const end = Date.parse(j.endedAt || ''); if (!(end >= from)) continue;
    const start = Date.parse(j.childAt || '') || 0;
    // Two walks are one row only with the same list of pages (heavy-detached --list, in the walk's own receipt); a walk that names none repeats nothing (acp.56).
    const walk = /-walk-[0-9a-f]{7,40}-/.test(j.label || ''), list = walk && read(path.join(dir, `${j.parent}.json`), {}).list;
    out.push({ label: j.label || f, check: new RegExp(checkLabel).exec(j.label || '')?.[1] ?? null, key: walk && !list ? f : (list ? `${list} ` : '') + (j.label || f).replace(/[0-9a-f]{7,40}/g, '').replace(/-(retry|rerun|r\d+)$/, ''), run: start ? (end - start) / 60000 : null, wait: ((start || end) - Date.parse(j.queuedAt || '')) / 60000, end, why: j.holds?.at(-1)?.why });
  }
  return out.sort((a, b) => a.end - b.end);
}

/** Minutes the queue ran nothing while a row waited (idle; a handover under 2 minutes is none), and minutes it had any work (busy). */
export function queueIdle(rows, from = 0) {
  const at = rows.map((r) => ({ r, start: r.began ?? r.end - (r.run ?? 0) * 60000 })).map((x) => ({ ...x, asked: x.start - x.r.wait * 60000 })).filter((x) => x.r.end > from);
  const cuts = [...new Set(at.flatMap((x) => [x.asked, x.start, x.r.end]).map((t) => Math.max(t, from)))].sort((a, b) => a - b);
  const gaps = []; let busy = 0;
  for (let i = 1; i < cuts.length; i++) {
    const [a, b] = [cuts[i - 1], cuts[i]]; const waiters = at.filter((x) => x.asked <= a && b <= x.start).map((x) => x.r);
    const runs = at.some((x) => x.start <= a && b <= x.r.end && x.start < x.r.end); if (runs || waiters.length) busy += b - a;
    if (runs || !waiters.length) continue;
    const g = gaps.at(-1); if (g?.to === a) { g.to = b; g.waiters = [...new Set([...g.waiters, ...waiters])]; } else gaps.push({ from: a, to: b, waiters });
  }
  const long = gaps.filter((g) => g.to - g.from >= 120000).sort((a, b) => (b.to - b.from) - (a.to - a.from));
  return { idle: long.reduce((n, g) => n + g.to - g.from, 0) / 60000, busy: busy / 60000, worst: long[0] };
}

/** The vitest JSON reports of the merge checks since FROM, in every worktree of ROOT: [{ dir, report }]. PREFIX: the setting checkReports. */
export function checkReports(root, from, prefix) {
  if (!prefix) return [];
  let trees = [root];
  try { trees = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).trim()); } catch { /* no git: this folder only */ }
  const out = [];
  for (const tree of trees) {
    const parent = path.join(tree, path.dirname(prefix)); if (!fs.existsSync(parent)) continue;
    for (const d of fs.readdirSync(parent, { withFileTypes: true })) {
      if (!d.isDirectory() || !d.name.startsWith(path.basename(prefix))) continue;
      const dir = path.join(parent, d.name);
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
        try {
          const file = path.join(dir, f); if (fs.statSync(file).mtimeMs < from) continue;
          const text = fs.readFileSync(file, 'utf8'); if (text.includes('"testResults"')) out.push({ dir: d.name, report: JSON.parse(text) });
        } catch { /* a report being written, or too large to read */ }
      }
    }
  }
  return out;
}

/** A failure that shows a stored hash, size or count beside the new one: mostly a copy an intended change made out of date. */
export const storedCopyRed = (message) => /'[0-9a-f]{8,}…?'? ?to (be|deeply equal|equal) '[0-9a-f]{8}|expected '[0-9a-f]{12}|expected (\[ ?\d|\d+ to be \d+|\{ count)/.test(String(message).replace(/\s+/g, ' '));

/** Each failed test once per check: { file, title, stored }. */
export function checkReds(reports) {
  const seen = new Map();
  for (const { dir, report } of reports) for (const s of report.testResults ?? []) for (const a of s.assertionResults ?? []) {
    if (a.status !== 'failed') continue;
    const key = [dir, path.basename(s.name), a.title].join('|');
    if (!seen.has(key)) seen.set(key, { file: s.name.replaceAll('\\', '/'), title: a.title, stored: storedCopyRed(a.failureMessages?.[0] ?? '') });
  }
  return [...seen.values()];
}

export function measure(list, rows, from, reds = []) {
  const sum = (f) => list.reduce((a, r) => a + f(r), 0); const total = sum((r) => r.usd);
  const by = (role) => sum((r) => (r.role === role ? r.usd : 0)); const main = by('coordination');
  const checks = {}; for (const x of rows) if (x.check && x.run !== null) checks[x.check] = (checks[x.check] ?? 0) + x.run;
  const seen = new Set(); let again = 0; let minutes = 0;
  for (const x of rows) if (x.run !== null) { minutes += x.run; if (seen.has(x.key)) again += x.run; seen.add(x.key); }
  const carried = list.map((r) => r.carried).filter((x) => x !== null);
  return {
    planningShare: share(by('planning'), by('planning') + by('building')),
    coordinationShare: share(main, total),
    coldRereadShare: share(sum((r) => r.cold.reduce((a, c) => a + c.usd, 0)), total),
    oversizeShare: share(sum((r) => r.over), total),
    wasteShare: share(sum((r) => r.waste ?? 0), total),
    carriedShare: carried.length ? Math.max(...carried) : null,
    idleWakeShare: share(sum((r) => (r.helper ? 0 : r.turns.filter((t) => t.steps === 1).reduce((a, t) => a + t.usd, 0))), main),
    repeatedTestShare: share(again, minutes),
    checkMinutes: p90(Object.values(checks)),
    shortTestWait: p90(rows.filter((x) => x.run !== null && x.run < 2).map((x) => x.wait)),
    idleQueueShare: share(queueIdle(rows, from).idle, queueIdle(rows, from).busy),
    storedCopyShare: share(reds.filter((x) => x.stored).length, reds.length),
  };
}

/** What deserves a look: a set limit passed, or a value far from its own usual one, or one helper far above its role. */
export function findings(m, list, history, cfg, rows = [], from = 0) {
  const out = [];
  for (const k of Object.keys(METRICS)) {
    if (NOTES.has(k)) continue;
    // A meter with a limit that stays empty is broken or unused: silence is not a pass.
    if (m[k] === null) { if (typeof cfg.limits[k] === 'number' && history.length >= 2 && history.slice(-2).every((h) => typeof h.metrics?.[k] !== 'number')) out.push(`${k} has a limit but no data in three audits: ${METRICS[k]}`); continue; }
    const past = history.map((h) => h.metrics?.[k]).filter((x) => typeof x === 'number'); const usual = past.length >= 3 ? median(past) : null;
    if (typeof cfg.limits[k] === 'number' && m[k] > cfg.limits[k]) out.push(`${k} ${fmt(m[k], k)} is over its limit ${fmt(cfg.limits[k], k)}: ${METRICS[k]}`);
    else if (usual > 0 && m[k] > usual * cfg.unusual) out.push(`${k} ${fmt(m[k], k)} is unusual (normally ${fmt(usual, k)}): ${METRICS[k]}`);
  }
  // What the repeats are, largest first: a cause must account for these minutes, not only exist.
  const groups = {}; for (const x of rows) if (x.run !== null) (groups[x.key] ??= []).push(x.run);
  const repeats = Object.entries(groups).map(([key, a]) => ({ key, n: a.length, min: a.reduce((p, q) => p + q, 0) - Math.max(...a) })).filter((g) => g.min >= 10).sort((a, b) => b.min - a.min);
  const all = repeats.reduce((a, g) => a + g.min, 0);
  if (typeof cfg.limits.repeatedTestShare === 'number' && m.repeatedTestShare > cfg.limits.repeatedTestShare && all) out.push(`repeats by group, ${Math.round(all)} minutes: ${repeats.slice(0, 4).map((g) => `${g.key} ${g.n} runs, ${Math.round(g.min)} min again`).join('; ')}`);
  const { worst } = queueIdle(rows, from);
  if (typeof cfg.limits.idleQueueShare === 'number' && m.idleQueueShare > cfg.limits.idleQueueShare) out.push(`the queue stood still, longest ${Math.round((worst.to - worst.from) / 60000)} min, ${worst.waiters.length} waited: ${worst.waiters.slice(0, 3).map((r) => `${r.label}${r.why ? ` (${r.why})` : ''}`).join('; ')}`);
  const causes = {}; for (const r of list) for (const c of r.cold) { const g = (causes[c.cause] ??= { n: 0, usd: 0, who: new Set() }); g.n++; g.usd += c.usd; g.who.add(r.name); }
  for (const [c, g] of Object.entries(causes).sort((a, b) => b[1].usd - a[1].usd)) out.push(`re-read of a whole context, ${c}: ${g.n} times, ${g.usd.toFixed(1)} USD (${[...g.who].slice(0, 3).join('; ')})`);
  for (const r of list) {
    const peers = list.filter((x) => x.role === r.role && x !== r).map((x) => x.usd);
    if (r.helper && peers.length >= 4 && r.usd > 3 * median(peers)) out.push(`helper "${r.name}" cost ${r.usd.toFixed(1)}, over 3 times the middle ${r.role} helper (${median(peers).toFixed(1)}); peak ${Math.round(r.peak / 1000)}k`);
  }
  return out;
}

const BANDS = [0, 100, 150, 200, 250, 300]; // thousands of tokens at the end of a helper
/** Hand-offs of the helpers with a call in the window, each counted over its whole transcript. A helper of 10 calls or fewer, or
 *  one that wrote nothing, counts as a hand-back but not in the medians and the sizes. */
export function handoffs(list) {
  const all = list.filter((r) => r.helper); const h = all.filter((r) => r.calls > 10 && r.first);
  const bands = BANDS.map((lo, i) => {
    const g = h.filter((r) => r.end >= lo * 1000 && r.end < (BANDS[i + 1] ?? Infinity) * 1000);
    const later = g.reduce((a, r) => a + r.calls - r.first.call, 0);
    return { from: lo, to: BANDS[i + 1] ?? null, n: g.length, usdPerCall: share(g.reduce((a, r) => a + r.all - r.first.usd, 0), later), fresh: g.filter((r) => r.fresh).length };
  }).filter((b) => b.n);
  return { fresh: all.filter((r) => r.fresh).length, helpers: all.length, measured: h.length, firstUsd: median(h.map((r) => r.first.usd)), firstCtx: median(h.map((r) => r.first.ctx)), bands };
}

export function handoffLine(x) {
  const until = x.measured ? `until the first written line ${x.firstUsd.toFixed(2)} USD and ${Math.round(x.firstCtx / 1000)}k (middle of ${x.measured})` : 'no helper with a written line to measure';
  const bands = x.bands.map((b) => `${b.to ? `${b.from}-${b.to}k` : `over ${b.from}k`} ${b.usdPerCall === null ? 'no data' : b.usdPerCall.toFixed(3)} (${b.n}, ${b.fresh} handed back)`).join('; ');
  return `HANDOFFS ${x.fresh} of ${x.helpers} helpers handed back FRESH-NEEDED; ${until}${bands ? `; USD a later call by end size: ${bands}` : ''}`;
}

/** The waste share of the last five recorded audits that have it, then this one; empty when none has it. */
export function wasteTrend(history, now) {
  const past = history.map((h) => h.metrics?.wasteShare).filter((x) => typeof x === 'number').slice(-5);
  const pct = (x) => `${Math.round(x * 100)}%`;
  return past.length && typeof now === 'number' ? `wasteShare trend: ${past.map(pct).join(' ')} now ${pct(now)}` : '';
}

/** A lesson's status comes from recorded audits after its date, never from a promise. */
export function judge(lesson, history, cfg) {
  if (lesson.retired) return 'RETIRED';
  if (!sameMeasure(lesson.metric, lesson.measure)) return 'OLD MEASURE: take before and target again';
  const after = history.filter((h) => Date.parse(h.from) >= Date.parse(lesson.since)).map((h) => h.metrics?.[lesson.metric]).filter((x) => typeof x === 'number');
  if (!after.length) return 'NOT MEASURED YET';
  const ok = after.map((x) => x <= lesson.target); const run = cfg.lessonProof;
  if (ok.length >= run && ok.slice(-run).every(Boolean)) return 'WORKS';
  let proved = false; for (let i = run; i <= ok.length; i++) if (ok.slice(i - run, i).every(Boolean)) proved = true;
  if (proved && !ok.at(-1)) return 'CAME BACK';
  if (after.length >= cfg.lessonPatience && !ok.slice(-cfg.lessonPatience).some(Boolean) && !(median(after.slice(-cfg.lessonPatience)) < lesson.before * 0.9)) return 'CHANGE THE FIX';
  return 'WATCHING';
}

const SPECIFIC = [[/\b\d{3,4}(-\d{2})?\b/, 'a phase, lane or other project number'], [/\b20\d\d-\d\d/, 'a date'], [/\b[0-9a-f]{7,40}\b(?<=\d[a-f]*|[a-f]\d*)/, 'a commit'], [/\bUSD\b|\$\d/, 'a sum of money'], [/[A-Z]:[\\/]|\/c\//, 'a path of one machine']];
export function lintLessons(lessons) {
  const bad = []; const ids = new Set();
  for (const l of lessons) {
    const e = (t) => bad.push(`${l.id ?? '?'}: ${t}`);
    if (!l.id || ids.has(l.id)) e('needs its own id'); ids.add(l.id);
    for (const k of ['principle', 'cause', 'layer', 'where', 'since']) if (!l[k]) e(`needs "${k}"`);
    for (const [re, what] of SPECIFIC) if (re.test(l.principle || '')) e(`the principle names ${what}; put that into "evidence"`);
    if (!METRICS[l.metric]) e(`metric "${l.metric}" is not measured by this tool`);
    if (typeof l.target !== 'number' || typeof l.before !== 'number') e('needs "before" and "target" as numbers');
    if (!['guard', 'setting', 'rule'].includes(l.layer)) e('layer is guard, setting or rule');
  }
  return bad;
}
const fmt = (x, k) => (typeof x !== 'number' ? 'no data' : k.endsWith('Share') ? `${(x * 100).toFixed(1)}%` : `${x.toFixed(1)} min`);

export async function audit({ root = process.cwd(), home = os.homedir(), since, record = false } = {}) {
  const cfg = { ...DEFAULTS, ...read(path.join(root, '.planning/acp-limits.json'), {}) };
  if (!cfg.transcripts.length) cfg.transcripts = [path.resolve(root).replace(/[^A-Za-z0-9]/g, '-')];
  const lessons = read(path.join(root, '.planning/LESSONS.json'), { lessons: [] }).lessons;
  const hist = path.resolve(root, cfg.history); const history = fs.existsSync(hist) ? fs.readFileSync(hist, 'utf8').split('\n').filter(Boolean).map((l) => comparable(JSON.parse(l))) : [];
  const list = (await Promise.all(transcriptFiles(cfg, since, home).map((f) => readTranscript(f, since, cfg)))).filter((r) => r.steps);
  const rows = testRows(cfg.testRows && path.resolve(root, cfg.testRows), since, cfg.checkLabel);
  const reds = checkReds(checkReports(root, since, cfg.checkReports));
  const metrics = measure(list, rows, since, reds);
  const look = findings(metrics, list, history, cfg, rows, since);
  const stale = [...new Set(reds.filter((x) => x.stored).map((x) => path.basename(x.file)))];
  if (stale.length) look.push(`outdated stored copies reached a merge check, ${reds.filter((x) => x.stored).length} of ${reds.length} failed tests: ${stale.slice(0, 6).join(', ')}${stale.length > 6 ? ` and ${stale.length - 6} more files` : ''}`);
  const trend = wasteTrend(history, metrics.wasteShare); // before this audit is recorded
  const row = { from: new Date(since).toISOString(), at: new Date().toISOString(), usd: +list.reduce((a, r) => a + r.usd, 0).toFixed(2), helpers: list.filter((r) => r.helper).length, measure: MEASURE, metrics, handoffs: handoffs(list) };
  if (record && list.length) { fs.mkdirSync(path.dirname(hist), { recursive: true }); fs.appendFileSync(hist, `${JSON.stringify(row)}\n`); history.push(row); }
  return { ...row, trend, look, lessons: lessons.map((l) => ({ id: l.id, status: judge(l, history, cfg), metric: l.metric, before: l.before, target: l.target, now: metrics[l.metric] ?? null })), lint: lintLessons(lessons) };
}

function lastAudit(root) {
  const cfg = { ...DEFAULTS, ...read(path.join(root, '.planning/acp-limits.json'), {}) }; const f = path.resolve(root, cfg.history);
  return fs.existsSync(f) ? Date.parse(JSON.parse(fs.readFileSync(f, 'utf8').trim().split('\n').at(-1)).at) : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2); const val = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  const known = ['--since', '--hours', '--due', '--record', '--json', '--lint']; const odd = a.filter((x, i) => x.startsWith('--') ? !known.includes(x) : !['--since', '--hours', '--due'].includes(a[i - 1]));
  const last = a.includes('--due') ? lastAudit(process.cwd()) : null;
  if (last && Date.now() - last < Number(val('--due')) * 3600e3) process.exit(0);
  const since = last ?? (val('--since') ? Date.parse(val('--since')) : Date.now() - Number(val('--hours') ?? val('--due') ?? 4) * 3600e3);
  if (odd.length || !Number.isFinite(since)) { console.error('usage: efficiency.mjs [--since ISO | --hours N | --due N] [--record] [--json] | --lint'); process.exit(2); }
  if (a.includes('--lint')) { const bad = lintLessons(read('.planning/LESSONS.json', { lessons: [] }).lessons); console.log(bad.length ? bad.join('\n') : 'lessons ok'); process.exit(bad.length ? 1 : 0); }
  const r = await audit({ since, record: a.includes('--record') });
  if (a.includes('--json')) console.log(JSON.stringify(r, null, 1));
  else {
    console.log(`EFFICIENCY ${r.from.slice(0, 16)}Z to ${r.at.slice(11, 16)}Z: ${r.usd} USD at list prices, ${r.helpers} helpers`);
    console.log(Object.entries(r.metrics).map(([k, v]) => `  ${k} ${fmt(v, k)}`).join('\n'));
    if (r.trend) console.log(r.trend);
    console.log(handoffLine(r.handoffs));
    for (const l of r.look.slice(0, 8)) console.log(`LOOK ${l}`);
    for (const l of r.lessons) console.log(`LESSON ${l.id}: ${l.status} (${l.metric} before ${fmt(l.before, l.metric)}, target ${fmt(l.target, l.metric)}, now ${fmt(l.now, l.metric)})`);
    for (const l of r.lint) console.log(`LINT ${l}`);
  }
}
