// Self-tick extras (read-only): every machine busy or idle, and heavy runs that failed without a later pass.
// Why: "an idle machine is reported with its reason" never fired while the tick printed only the second PC's heartbeat age,
// and that PC sat idle for most of a day.
// Settings: ACP_SECOND_PC_LINK (the shared folder; absent = no second PC), ACP_MAIN_REPO (default: the current folder).
const fs = require('fs'), path = require('path'), os = require('os');
const when = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) };
const hours = ms => (ms / 3600e3).toFixed(1) + ' h';
const now = Date.now();

// 1. The second PC, if there is one.
const link = process.env.ACP_SECOND_PC_LINK || path.join(os.homedir(), '.claude', 'second-pc-link');
const mt = p => { try { return fs.statSync(p).mtimeMs } catch { return 0 } };
if (fs.existsSync(link)) {
const newest = d => { try { return fs.readdirSync(d).map(f => ({ f, t: mt(path.join(d, f)) })).sort((a, b) => b.t - a.t)[0] } catch { return null } };
const hb = mt(link + '/heartbeat-secondpc.txt');
const queued = (() => { try { return fs.readdirSync(link + '/jobs').length } catch { return 0 } })();
const sent = newest(link + '/jobs-sent'), res = newest(link + '/results');
const sentBase = sent ? sent.f.replace(/\.ps1$/, '') : '';
const waiting = sent && !fs.existsSync(link + '/results/' + sentBase + '.exit');
const lanes = (() => { try { return fs.readdirSync(link + '/lane-state').filter(f => /^\d[\d-]*\.json$/.test(f)).map(f => ({ f, t: mt(link + '/lane-state/' + f) })).sort((a, b) => b.t - a.t) } catch { return [] } })();
const link_ = now - hb < 10 * 60e3 ? 'link alive' : 'LINK DOWN ' + hours(now - hb) + ' (start the link script on the second PC)';
// An executor lane runs for hours between short status jobs: read the newest lane-status output for the newest lane.
const laneId = lanes[0] ? lanes[0].f.replace('.json', '') : '';
const laneStatus = (() => { try { const f = fs.readdirSync(link + '/results').filter(x => x.endsWith('lane-status-' + laneId + '.out.txt')).sort().pop(); return f ? { t: mt(link + '/results/' + f), text: fs.readFileSync(link + '/results/' + f, 'utf8') } : null } catch { return null } })();
const laneAlive = laneStatus && /ALIVE=True/.test(laneStatus.text) && now - laneStatus.t < 3 * 3600e3;
let state;
if (laneAlive) state = 'BUSY: executor lane ' + laneId + ' (ALIVE at ' + when(laneStatus.t) + '; a status job older than 20 min means ask again)';
else if (queued || waiting) state = 'BUSY: ' + (waiting ? sentBase : queued + ' job(s) queued');
else {
  const last = Math.max(res ? res.t : 0, sent ? sent.t : 0);
  state = 'IDLE since ' + when(last) + ' (' + hours(now - last) + ')' +
    (now - last > 30 * 60e3 ? ' -> give it work this round: light suites at an exact SHA, or the next checked light plan (Day rule 4), else the standing job, an early run of the round that lands next (scripts/codex-acp/pretest-list.mjs). Never set this line aside' +
      // A line that woke once and then stays quiet lets an idle PC sit for hours: a new band every 30 min
      // makes the fingerprint new again, so an idle second PC wakes the coordinator every half hour until it gets work.
      ' [idle band ' + Math.floor((now - last) / (30 * 60e3)) + ']' : '');
}
console.log('-- machines');
console.log('   second PC: ' + link_ + '; ' + state + (lanes[0] ? '; last executor lane ' + lanes[0].f.replace('.json', '') + ' sent ' + when(lanes[0].t) : ''));
}

// 2. Heavy runs that failed or were refused in the last 6 h with no later pass of the same label.
const dir = path.join(process.env.ACP_MAIN_REPO || process.cwd(), '.deploy-temp', 'heavy-completions');
let rows = [];
try {
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || now - mt(path.join(dir, f)) > 6 * 3600e3) continue;
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); rows.push(j) } catch {}
  }
} catch {}
const end = r => Date.parse(r.endedAt || r.childAt || r.queuedAt || 0);
// A rerun's label adds a digit to a word (end -> end2, rec-s -> rec-s2) or a -rN/-rerun/-retry tail.
const base = l => String(l || '').replace(/-(r\d+|rerun\d*|retry\d*|red|green)$/i, '').replace(/([a-z])\d+(?=-|$)/gi, '$1');
// The same check also counts as passed when a later run of the same plan and kind passed under another tail:
// 120-02-tsc-end is cleared by 120-02-tsc-plain or -tsc-rec2; a label ending in a commit id by the same label with -r2.
const strip = l => String(l || '').replace(/-[0-9a-f]{7,40}$/i, '');
const stem = l => base(strip(l)).replace(/-(end|plain|rec|full|whole|final|check|s|y)$/i, '');
const same = (a, b) => base(a) === base(b) || new RegExp("^" + strip(b).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[b-z]$", "i").test(strip(a)) || stem(a) === stem(b) || base(strip(a)).startsWith(base(strip(b)) + '-');
// Still running (no code yet), withdrawn (143), expected reds and triage probes are not unresolved failures.
// Reds the coordinator already classified (label -> class) are not listed again (coordinator Reviews rule 5).
let classified = {}; try { classified = JSON.parse(fs.readFileSync(path.join(process.env.ACP_MAIN_REPO || process.cwd(), '.deploy-temp', 'tick-watch', 'heavy-classified.json'), 'utf8')) } catch { /* no list yet: every failure is new */ }
// The list lies with the tick's state in .deploy-temp/tick-watch, not beside this script. A red row belongs to the helper that ran it. It wakes the coordinator only when the lane then went quiet: nothing of
// that lane was queued, started or finished for 30 minutes, and none of its rows passed after the red one.
const QUIET = 30 * 60e3;
const touched = r => Math.max(...[r.queuedAt, r.admittedAt, r.endedAt].map(t => Date.parse(t) || 0));
const inHand = r => rows.some(o => o.lane === r.lane && (now - touched(o) < QUIET || (o.code === 0 && end(o) > end(r))));
const bad = rows.filter(r => typeof r.code === 'number' && r.code !== 0 && r.code !== 143 && !inHand(r) && !/(^|-)(red|triage)\d*(-|$)/i.test(r.label || "") && !classified[r.label] && !Object.keys(classified).some(k => k.endsWith("*") && String(r.label || "").startsWith(k.slice(0, -1))))
  .filter(r => !rows.some(o => o.code === 0 && same(o.label, r.label) && end(o) > end(r)));
console.log('-- heavy runs failed or refused (6 h) with no later pass: ' + (bad.length ? '' : 'none'));
const seenRed = new Set();
for (const r of bad.sort((a, b) => end(b) - end(a)).filter(r => !seenRed.has(r.label) && seenRed.add(r.label)).slice(0, 6))
  console.log('   ' + when(end(r)) + ' lane ' + r.lane + ' ' + r.label + ' exit ' + r.code + ' ' + (r.outcome || '') + ' -> classify it now (load, base, lane, tool, memory class)');
// 3. A waiting job that needs more memory than the computer had free in the last hour: named once, with the way out.
try { const main = path.resolve(process.env.ACP_MAIN_REPO || process.cwd()); for (const line of require(path.join(main, 'scripts', 'framework', 'heavy-ticket.cjs')).tickNeverStarts(main)) console.log('   ' + line) } catch { /* no gate in this project: nothing to name */ }
