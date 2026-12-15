// Read-only Codex context-efficiency check for the last N minutes (default 30). Usage: node codex-eff.mjs [minutes]
// Flags: unchanged-file re-reads, identical repeated tool calls, sleep/poll loops, big tool outputs (context bloat),
// cache misses (and whether they followed an idle gap or a compaction), context size and growth, weekly % pace.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import os from 'node:os';
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const MAIN_REPO = process.env.ACP_MAIN_REPO || process.cwd();
const TZ_MS = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600000;
const MIN = +(process.argv[2] || 30);
const NOW = Date.now(), SINCE = NOW - MIN * 60000;
const db = new DatabaseSync(path.join(CODEX_HOME, 'state_5.sqlite'), { readOnly: true });
const rows = db.prepare("select id, rollout_path, cwd, created_at_ms, agent_nickname, name, title, source, reasoning_effort from threads where updated_at_ms >= ?").all(SINCE);
const hm = (ms) => new Date(ms + TZ_MS).toISOString().slice(11, 16);
const K = (n) => Math.round(n / 1000) + 'k';
const M = (n) => (n / 1e6).toFixed(1) + 'M';
const READ = /(Get-Content|\bcat\s|\bsed\s+-n|\bhead\s|\btail\s|readFileSync|Select-String|\brg\s|\bgrep\s|\btype\s|\bless\s|git\s+show\s|git\s+diff\s)/;
const PATHRE = /(?:[A-Za-z]:[\\/]+|\.{0,2}[\\/]?)?[\w .@()+-]*?(?:[\\/]+[\w .@()+-]+)*\.(?:md|mjs|cjs|js|json|jsonl|ts|tsx|txt|log|ps1|sh|sql|yml|yaml)\b/g;
const rlAll = [];
const out = [];
let tot = { calls: 0, inp: 0, cached: 0, miss: 0, missTok: 0, reread: 0, dup: 0, polls: 0, big: 0 };
for (const r of rows) {
  const p = String(r.rollout_path || '').replace('\\\\?\\', '');
  if (!p || !fs.existsSync(p)) continue;
  const cwd = String(r.cwd || '').replace('\\\\?\\', '');
  let parent = ''; try { parent = JSON.parse(r.source).subagent.thread_spawn.parent_thread_id.slice(0, 8); } catch {}
  const t = { name: r.agent_nickname || r.name || (r.title || '').slice(0, 24) || r.id.slice(0, 8), id: r.id.slice(0, 8), parent, eff: r.reasoning_effort,
    calls: 0, inp: 0, cached: 0, ctx: [], miss: 0, missTok: 0, missAfterIdle: 0, missAfterCompact: 0, compactions: 0, turns: 0, auto: 0,
    reads: {}, sigs: {}, polls: 0, bigOut: 0, maxOutKB: 0, outKB: 0 };
  let lastCallTs = 0, compactedSince = false;
  const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const l of rl) {
    if (!l || l.length > 3000000) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    const ts = Date.parse(o.timestamp || ''); const pl = o.payload || {};
    if (pl.type === 'token_count' && pl.info && pl.info.last_token_usage) {
      // v2: take the limit whose window is one week (10080 minutes), primary or secondary.
      if (pl.rate_limits) { const w = [pl.rate_limits.primary, pl.rate_limits.secondary].find((x) => x && x.window_minutes === 10080); if (w) rlAll.push([ts, w.used_percent]); }
      if (ts >= SINCE) {
        const u = pl.info.last_token_usage, inp = u.input_tokens || 0, ca = u.cached_input_tokens || 0;
        t.calls++; t.inp += inp; t.cached += ca; t.ctx.push(inp);
        if (inp > 20000 && ca / inp < 0.5) { t.miss++; t.missTok += inp - ca; if (lastCallTs && ts - lastCallTs > 5 * 60000) t.missAfterIdle++; if (compactedSince) t.missAfterCompact++; }
        compactedSince = false;
      }
      lastCallTs = ts; continue;
    }
    if (!(ts >= SINCE)) continue;
    if (o.type === 'compacted') { t.compactions++; compactedSince = true; continue; }
    if (pl.type === 'task_started') t.turns++;
    if (o.type === 'response_item' && pl.type === 'message' && pl.role === 'user') {
      const c = (pl.content || []).map((x) => x.text || '').join(' ').trim();
      if (/^ACP (SLOT|round)/.test(c)) t.auto++;
    }
    if (o.type === 'response_item' && (pl.type === 'custom_tool_call' || pl.type === 'function_call')) {
      const a = String(pl.input || pl.arguments || '');
      const name = pl.name || '';
      // v2 (Codex review 00:20): count only SHORT waits (< 5 minutes), not every wait.
      if (name === 'sleep' || name === 'wait_agent' || /Start-Sleep|\bsleep\s+\d|tools\.sleep|wait_agent/.test(a)) {
        const ms = +((/"?(?:timeout_ms|duration_ms)"?\s*:\s*(\d+)/.exec(a) || [])[1] || NaN);
        const sec = +((/Start-Sleep\s+(?:-Seconds\s+)?(\d+)|\bsleep\s+(\d+)/.exec(a) || []).slice(1).find(Boolean) || NaN);
        const dur = Number.isFinite(ms) ? ms : Number.isFinite(sec) ? sec * 1000 : NaN;
        if (Number.isFinite(dur) && dur < 300000) t.polls++;
      }
      const sig = name + '|' + a.replace(/\s+/g, ' ').trim();
      if (sig.length > 12) t.sigs[sig] = (t.sigs[sig] || 0) + 1;
      if (READ.test(a)) {
        const seen = new Set();
        for (const m of a.matchAll(PATHRE)) {
          let f = m[0].trim().replace(/\\\\/g, '\\'); if (f.length < 4 || seen.has(f)) continue; seen.add(f);
          const key = (/^[A-Za-z]:/.test(f) ? f : path.join(cwd, f)).replace(/\\/g, '/').toLowerCase(); // v2: full path, no cross-worktree merge
          (t.reads[key] = t.reads[key] || { n: 0, first: ts, abs: f }).n++;
        }
      }
    }
    if (o.type === 'response_item' && (pl.type === 'custom_tool_call_output' || pl.type === 'function_call_output')) {
      const s = typeof pl.output === 'string' ? pl.output : JSON.stringify(pl.output || '');
      const kb = s.length / 1024; t.outKB += kb; if (kb > 30) t.bigOut++; if (kb > t.maxOutKB) t.maxOutKB = kb;
    }
  }
  if (!t.calls && !t.turns) continue;
  // re-reads of files that did not change since the first read in the window
  let reread = 0, unknown = 0; const worst = [];
  for (const [k, v] of Object.entries(t.reads)) {
    if (v.n < 3) continue;
    let mt = null;
    for (const cand of [v.abs, path.join(cwd, v.abs), path.join(MAIN_REPO, v.abs)]) { try { mt = fs.statSync(cand).mtimeMs; break; } catch {} }
    if (mt === null) { unknown += v.n - 1; continue; }
    if (mt < v.first) { reread += v.n - 1; worst.push(`${k} x${v.n}`); }
  }
  const dups = Object.entries(t.sigs).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  const dupExtra = dups.reduce((s, [, n]) => s + n - 1, 0);
  const avg = t.calls ? t.inp / t.calls : 0, peak = Math.max(0, ...t.ctx);
  const grow = t.ctx.length ? t.ctx.at(-1) - t.ctx[0] : 0;
  tot.calls += t.calls; tot.inp += t.inp; tot.cached += t.cached; tot.miss += t.miss; tot.missTok += t.missTok; tot.reread += reread; tot.dup += dupExtra; tot.polls += t.polls; tot.big += t.bigOut;
  const flags = [];
  if (avg > 120000) flags.push('AVG>120k');
  if (reread >= 3) flags.push('UNCHANGED-REREADS');
  if (dupExtra >= 3) flags.push('REPEATED-CALLS');
  if (t.polls >= 2) flags.push('POLLING');
  if (t.bigOut >= 2) flags.push('BIG-OUTPUTS');
  if (t.miss >= 3) flags.push('CACHE-MISSES');
  if (t.compactions >= 2) flags.push('COMPACT-LOOP');
  out.push({ inp: t.inp, line: `${t.name.padEnd(16)} ${t.id}${t.parent ? ' <' + t.parent : ''} ${t.eff || ''} | ${t.calls} calls ${M(t.inp)} cached ${t.inp ? (100 * t.cached / t.inp).toFixed(1) : 0}% | ctx avg ${K(avg)} peak ${K(peak)} growth ${grow >= 0 ? '+' : ''}${K(grow)} | compactions ${t.compactions} | turns ${t.turns} auto ${t.auto} | cache misses ${t.miss} (${K(t.missTok)} uncached; after idle>5m ${t.missAfterIdle}, after compaction ${t.missAfterCompact}) | unchanged re-reads ${reread}${worst.length ? ' [' + worst.slice(0, 3).join(', ') + ']' : ''}${unknown ? ' (+' + unknown + ' unresolved)' : ''} | repeated identical calls ${dupExtra}${dups[0] ? ' [top x' + dups[0][1] + ': ' + dups[0][0].slice(0, 70) + ']' : ''} | short waits<5m ${t.polls} | tool output ${Math.round(t.outKB)} KB, >30KB ${t.bigOut}, max ${Math.round(t.maxOutKB)} KB${flags.length ? '  <-- ' + flags.join(' ') : ''}` });
}
out.sort((a, b) => b.inp - a.inp);
console.log(`EFFICIENCY last ${MIN} min (${hm(SINCE)}-${hm(NOW)} local) | threads ${out.length} | calls ${tot.calls} | input ${M(tot.inp)} cached ${tot.inp ? (100 * tot.cached / tot.inp).toFixed(1) : 0}% | avg ctx ${tot.calls ? K(tot.inp / tot.calls) : 0} | input per hour ${M(tot.inp * 60 / MIN)} | cache misses ${tot.miss} (${K(tot.missTok)} uncached) | unchanged re-reads ${tot.reread} | repeated identical calls ${tot.dup} | short waits<5m ${tot.polls} | outputs >30KB ${tot.big}`);
for (const x of out) console.log('  ' + x.line);
rlAll.sort((a, b) => a[0] - b[0]);
const inWin = rlAll.filter(([ts]) => ts >= SINCE);
if (rlAll.length) {
  const last = rlAll.at(-1), first = inWin[0] || last;
  const hrs = (last[0] - first[0]) / 3600000;
  console.log(`WEEKLY ${last[1]}% at ${hm(last[0])}` + (hrs > 0.1 ? ` | pace ${((last[1] - first[1]) / hrs).toFixed(2)} pp/h over ${Math.round(hrs * 60)} min` : ''));
}
