// Read-only (new in Zimber ACP 15.2). What moves Codex's weekly usage meter? Fits the meter's change per 2-hour bucket against
// fresh input, cached input and output tokens, read from the local session logs, and prints how well each weighting explains it.
// Usage: node tools/weekly-meter-fit.mjs [FROM_DATE] [TO_DATE]   (YYYY-MM-DD; default: the last 7 days)
// Configuration (optional): CODEX_HOME (default ~/.codex); ACP_PRICE_WEIGHTS = "fresh,cached,output" relative weights per token
// (default 1,0.05,5: the list-price ratio of fresh input, cached input and output). The fit is an estimate, not a billing rule.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const DAY = 864e5;
const to = process.argv[3] ? Date.parse(process.argv[3] + 'T00:00:00Z') : Date.now();
const from = process.argv[2] ? Date.parse(process.argv[2] + 'T00:00:00Z') : to - 7 * DAY;
if (Number.isNaN(from) || Number.isNaN(to) || from > to) { console.log('usage: node weekly-meter-fit.mjs [FROM_DATE] [TO_DATE]  (YYYY-MM-DD)'); process.exit(2); }
const [WF, WC, WO] = (process.env.ACP_PRICE_WEIGHTS || '1,0.05,5').split(',').map(Number);
if (![WF, WC, WO].every((v) => Number.isFinite(v) && v >= 0)) { console.log('ACP_PRICE_WEIGHTS must be three non-negative numbers'); process.exit(2); }

// Session logs live in sessions/YYYY/MM/DD/*.jsonl; read one extra day on each side for time-zone slack.
const files = [];
for (let t = from - DAY; t <= to + DAY; t += DAY) {
  const d = new Date(t); const p = path.join(CODEX_HOME, 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
  if (fs.existsSync(p)) for (const f of fs.readdirSync(p)) if (f.endsWith('.jsonl')) files.push(path.join(p, f));
}
const ev = []; const pcts = []; const calls = [];
for (const f of files) {
  let prev = null;
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l.includes('"token_count"')) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    const p = j.payload || {}; const t = Date.parse(j.timestamp);
    if (!(t >= from && t <= to + DAY)) { if (p.info?.total_token_usage) prev = p.info.total_token_usage; continue; }
    const rl = p.rate_limits?.primary; if (rl && rl.window_minutes === 10080) pcts.push([t, rl.used_percent, Math.round(rl.resets_at / 600)]);
    const u = p.info?.total_token_usage; const last = p.info?.last_token_usage;
    if (u && prev) {
      const fresh = (u.input_tokens - u.cached_input_tokens) - (prev.input_tokens - prev.cached_input_tokens);
      const cached = u.cached_input_tokens - prev.cached_input_tokens; const out = u.output_tokens - prev.output_tokens;
      if (fresh >= 0 && cached >= 0 && out >= 0 && fresh + cached + out > 0) { ev.push([t, fresh, cached, out]); if (last) calls.push([t, last.input_tokens, last.output_tokens]); }
    }
    if (u) prev = u;
  }
}
pcts.sort((a, b) => a[0] - b[0]);
const B = 2 * 3600e3;
// Meter readings per bucket; use only the tokens between the first and the last reading, within one weekly window.
const byB = {}; for (const p of pcts) { const k = Math.floor(p[0] / B); (byB[k] ||= []).push(p); }
const rows = [];
for (const k of Object.keys(byB).map(Number)) {
  const ps = byB[k]; if (ps.length < 2) continue;
  const a = ps[0], z = ps[ps.length - 1]; if (a[2] !== z[2]) continue; // the weekly window reset inside the bucket
  if (z[1] - a[1] < 0) continue;
  let f = 0, c = 0, o = 0, n = 0; for (const e of ev) if (e[0] > a[0] && e[0] <= z[0]) { f += e[1]; c += e[2]; o += e[3]; n++; }
  if (n) rows.push({k, d: z[1] - a[1], f, c, o, n});
}
console.log('buckets used', rows.length, 'meter points', rows.reduce((s, r) => s + r.d, 0));
if (rows.length < 3) { console.log('not enough 2-hour buckets with two meter readings to fit'); process.exit(0); }

function fit(F) { // d = k * F(row): one coefficient, no intercept
  let sxy = 0, sxx = 0; for (const r of rows) { const x = F(r) / 1e6; sxy += x * r.d; sxx += x * x; } const k = sxx ? sxy / sxx : 0;
  let ss = 0, st = 0; const my = rows.reduce((s, r) => s + r.d, 0) / rows.length;
  for (const r of rows) { ss += (r.d - k * F(r) / 1e6) ** 2; st += (r.d - my) ** 2; } return {k, r2: st ? 1 - ss / st : 0, rmse: Math.sqrt(ss / rows.length)};
}
const tests = {
  [`weights with cached (${WF} / ${WC} / ${WO})`]: (r) => WF * r.f + WC * r.c + WO * r.o,
  [`weights, cached free (${WF} / 0 / ${WO})`]: (r) => WF * r.f + WO * r.o,
  [`cached at 1/10 of fresh (${WF} / ${WF / 10} / ${WO})`]: (r) => WF * r.f + (WF / 10) * r.c + WO * r.o,
  [`all input equal (${WF} / ${WF} / ${WO})`]: (r) => WF * r.f + WF * r.c + WO * r.o,
  'cached input only': (r) => r.c,
  'number of model calls (steps)': (r) => r.n * 1e6,
};
for (const [name, F] of Object.entries(tests)) { const o = fit(F); console.log(name.padEnd(44), 'R2=' + o.r2.toFixed(3), 'error per 2 h=' + o.rmse.toFixed(2) + ' points'); }
const tot = rows.reduce((s, r) => ({f: s.f + r.f, c: s.c + r.c, o: s.o + r.o}), {f: 0, c: 0, o: 0});
const cost = {fresh: WF * tot.f, cached: WC * tot.c, output: WO * tot.o}; const S = cost.fresh + cost.cached + cost.output;
console.log('share of weighted cost:', Object.entries(cost).map(([k, v]) => `${k} ${S ? (100 * v / S).toFixed(0) : 0}%`).join(', '));
// The shape of a model call in the window: big re-read context, small writes, is the usual waste.
const inCalls = calls.filter((c) => c[0] >= from && c[0] <= to);
if (inCalls.length) {
  const ins = inCalls.map((c) => c[1]).sort((a, b) => a - b); const outs = inCalls.map((c) => c[2]);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  console.log(`model calls: ${inCalls.length}, input per call: mean ${Math.round(mean(ins) / 1000)}k, median ${Math.round(ins[Math.floor(ins.length / 2)] / 1000)}k;` +
    ` output per call: mean ${Math.round(mean(outs))}, under 300 tokens in ${Math.round(100 * outs.filter((v) => v < 300).length / outs.length)}% of calls`);
}
