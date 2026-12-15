// Read-only speed check for the 30-minute monitor tick (new in Zimber ACP 15.2). It measures the speed rules from records,
// not from the coordinator's own claims:
//   builds and walks per lane, and a rebuild after a passed build with no app file changed (build reuse by input key);
//   dev merges into lane branches that carry no app files;
//   landings on dev and the time since the last one;
//   rule and ACP-script commits since the rules were sent, and ACP files left uncommitted (acp-save);
//   workers and tokens per lane against the step-aside budget;
//   the main PC's heavy-job slot and queue.
// Usage: node speed-check.mjs [sinceISO]   (default: today 00:00 local time)
// Configuration (all optional), see README.md: ACP_MAIN_REPO, CODEX_HOME, GATE_SLOTS_DIR, ACP_TZ_OFFSET_HOURS, ACP_RULES_SINCE,
// ACP_EVIDENCE_DIR, ACP_NON_APP, ACP_RULE_PATHS, ACP_LANE_PATTERN, ACP_LANE_TOKEN_BUDGET_M.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const MAIN = process.env.ACP_MAIN_REPO || process.cwd();
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const SLOT_DIR = process.env.GATE_SLOTS_DIR || path.join(os.homedir(), '.claude', 'gate-slots');
const TZ_MS = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600e3;
const EVIDENCE = process.env.ACP_EVIDENCE_DIR || '.deploy-temp';
const RULE_PATHS = (process.env.ACP_RULE_PATHS || '.planning/codex,scripts/codex-acp,scripts/framework').split(',').filter(Boolean);
const LANE_RE = new RegExp(process.env.ACP_LANE_PATTERN || '(\\d{3,4})');
const BUDGET_M = +(process.env.ACP_LANE_TOKEN_BUDGET_M || 70);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Paths that are not app input: a merge or rebuild touching only these changes nothing the app build reads.
const NON_APP = [/^\.planning\//, /^scripts\//, /^\.claude\//, /^\.codex\//, /^Claude (in|out)\//, /^Codex (in|out)\//, /^AGENTS\.md$/,
  /^CLAUDE\.md$/, new RegExp('^' + esc(EVIDENCE)), ...(process.env.ACP_NON_APP || '').split(',').filter(Boolean).map((p) => new RegExp('^' + esc(p)))];

const now = Date.now();
const localMidnight = (() => { const d = new Date(now + TZ_MS); d.setUTCHours(0, 0, 0, 0); return d.getTime() - TZ_MS; })();
const since = process.argv[2] ? Date.parse(process.argv[2]) : localMidnight;
const RULES = process.env.ACP_RULES_SINCE ? Date.parse(process.env.ACP_RULES_SINCE) : since;
if (Number.isNaN(since) || Number.isNaN(RULES)) { console.log('usage: node speed-check.mjs [sinceISO]  (ACP_RULES_SINCE must be an ISO time)'); process.exit(2); }
const hm = (t) => new Date(t + TZ_MS).toISOString().slice(11, 16);
const git = (cwd, ...a) => { try { return execFileSync('git', ['--no-optional-locks', ...a], {cwd, encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore']}).trim(); } catch { return ''; } };
const appFiles = (cwd, a, b) => git(cwd, 'diff', '--name-only', a, b).split(/\r?\n/).filter((f) => f && !NON_APP.some((r) => r.test(f)));

const trees = [];
for (const block of git(MAIN, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/)) {
  const p = /^worktree (.+)$/m.exec(block)?.[1]; const br = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
  if (p) trees.push({dir: p, branch: br || '(detached)'});
}
if (!trees.length) trees.push({dir: MAIN, branch: git(MAIN, 'branch', '--show-current') || '(detached)'});

// Builds and walks: run.json + result.json pairs written by heavy-detached under each tree's evidence folder.
console.log(`== SPEED CHECK ${hm(now)} local (since ${hm(since)}; rules since ${hm(RULES)}) ==`);
const builds = [];
for (const t of trees) {
  const dt = path.join(t.dir, EVIDENCE);
  if (!fs.existsSync(dt)) continue;
  const walk = (d, depth) => {
    let ents = []; try { ents = fs.readdirSync(d, {withFileTypes: true}); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory()) continue; const sub = path.join(d, e.name);
      const rj = path.join(sub, 'result.json'), run = path.join(sub, 'run.json');
      if (fs.existsSync(rj) && fs.existsSync(run)) {
        try {
          const st = fs.statSync(rj); if (st.mtimeMs < since) continue;
          const r = JSON.parse(fs.readFileSync(rj, 'utf8')); const rn = JSON.parse(fs.readFileSync(run, 'utf8'));
          if (!['build', 'walk-build', 'types', 'walk'].includes(rn.mode)) continue;
          const starts = ['run.json', 'admission.log', 'owner.json'].map((f) => { try { return fs.statSync(path.join(sub, f)).mtimeMs; } catch { return Infinity; } });
          const start = Math.min(...starts); const end = Date.parse(r.endedAt || '') || st.mtimeMs;
          builds.push({mode: rn.mode, lane: rn.lane || '?', sha: (rn.sha || '').slice(0, 10), cwd: rn.cwd || t.dir, start, end, min: (end - start) / 60000, outcome: r.outcome || `code ${r.code}`});
        } catch { /* unreadable record: skip */ }
      } else if (depth < 3) walk(sub, depth + 1);
    }
  };
  walk(dt, 0);
}
builds.sort((a, b) => a.start - b.start);
console.log('-- Builds and walks (target: a short walk build; no rebuild without an app change) --');
const lastByLane = {};
for (const b of builds) {
  const after = b.start >= RULES ? ' [after rules]' : '';
  if (b.mode !== 'build' && b.mode !== 'walk-build') { console.log(`${hm(b.start)}-${hm(b.end)} lane ${b.lane} ${b.sha} ${b.mode} ${b.min.toFixed(0)} min ${b.outcome}${after}`); continue; }
  let reuse = '';
  const prev = lastByLane[b.lane];
  if (prev && prev.sha && b.sha && prev.sha !== b.sha && prev.outcome === 'passed') {
    const n = appFiles(b.cwd, prev.sha, b.sha).length;
    reuse = n === 0 ? ` | REUSE MISS: no app change since passed build ${prev.sha}` : ` | ${n} app files changed since ${prev.sha}`;
  }
  console.log(`${hm(b.start)}-${hm(b.end)} lane ${b.lane} ${b.sha} ${b.mode} ${b.min.toFixed(0)} min ${b.outcome}${after}${reuse}`);
  if (b.outcome === 'passed') lastByLane[b.lane] = b;
}
if (!builds.length) console.log('(none)');

console.log('-- Dev merges into lanes (target: none that carry no app files) --');
for (const t of trees) {
  if (!t.branch || t.branch === 'dev' || t.branch === '(detached)') continue;
  const merges = git(t.dir, 'log', '--first-parent', '--merges', `--since=@${Math.floor(since / 1000)}`, '--format=%H %ct %s', t.branch).split(/\r?\n/).filter(Boolean);
  const devMerges = merges.filter((l) => /merge.*dev/i.test(l));
  if (!devMerges.length) continue;
  let empty = 0, emptyAfter = 0;
  for (const l of devMerges) { const [h, ct] = l.split(' '); if (appFiles(t.dir, `${h}^1`, h).length === 0) { empty++; if (+ct * 1000 >= RULES) emptyAfter++; } }
  console.log(`${t.branch}: ${devMerges.length} dev merges, ${empty} with no app files${emptyAfter ? ` (${emptyAfter} after the rules: MISS)` : ''}`);
}

console.log('-- Landings on dev (first-parent merges) --');
const land = git(MAIN, 'log', 'dev', '--first-parent', '--merges', `--since=@${Math.floor(since / 1000)}`, '--format=%ct %h %s').split(/\r?\n/).filter(Boolean);
for (const l of land) { const [ct, h, ...s] = l.split(' '); console.log(`${hm(+ct * 1000)} ${h} ${s.join(' ').slice(0, 90)}`); }
const lastLand = git(MAIN, 'log', 'dev', '--first-parent', '--merges', '-1', '--format=%ct %h %s');
if (lastLand) { const [ct, h, ...s] = lastLand.split(' '); console.log(`last landing: ${hm(+ct * 1000)} (${((now - ct * 1000) / 3600e3).toFixed(1)} h ago) ${h} ${s.join(' ').slice(0, 70)}`); }

console.log(`-- Rule and ACP commits on dev since ${hm(RULES)} (acp-save: commit by path right after the mapped tests pass) --`);
const acp = git(MAIN, 'log', 'dev', `--since=@${Math.floor(RULES / 1000)}`, '--format=%ct %h %s', '--', ...RULE_PATHS).split(/\r?\n/).filter(Boolean);
for (const l of acp) { const [ct, h, ...s] = l.split(' '); console.log(`${hm(+ct * 1000)} ${h} ${s.join(' ').slice(0, 100)}`); }
if (!acp.length) console.log('(none yet)');
const dirty = git(MAIN, 'status', '--short', '--', ...RULE_PATHS).split(/\r?\n/).filter(Boolean);
console.log(`uncommitted ACP files: ${dirty.length}${dirty.length ? ' -> ' + dirty.map((l) => l.slice(3)).join(', ').slice(0, 300) : ''}`);

console.log(`-- Workers and tokens per lane (step-aside budget: ${BUDGET_M}M tokens without a new pass) --`);
try {
  const db = new DatabaseSync(path.join(CODEX_HOME, 'state_5.sqlite'), {readOnly: true});
  const rows = db.prepare('select agent_path, tokens_used, created_at_ms, updated_at_ms from threads where agent_path is not null and updated_at_ms > ?').all(since);
  const agg = {};
  for (const r of rows) {
    const lane = LANE_RE.exec(r.agent_path)?.[1] || 'acp/other'; const a = agg[lane] ||= {n: 0, t: 0, n30: 0};
    a.n++; a.t += r.tokens_used || 0; if (r.updated_at_ms > now - 30 * 60e3) a.n30++;
  }
  for (const [lane, a] of Object.entries(agg).sort((x, y) => y[1].t - x[1].t)) {
    const over = lane !== 'acp/other' && a.t / 1e6 >= BUDGET_M ? ' | over the step-aside budget: check for a new pass' : '';
    console.log(`lane ${lane}: ${a.n} workers, ${(a.t / 1e6).toFixed(1)}M tokens, ${a.n30} active in the last 30 min${over}`);
  }
} catch (e) { console.log('worker table unreadable: ' + e.message); }

console.log('-- Main PC heavy-job slot --');
try { for (const s of fs.readdirSync(SLOT_DIR).filter((n) => n.startsWith('slot-'))) { const o = path.join(SLOT_DIR, s, 'owner'); if (fs.existsSync(o)) console.log(`${s}: ${fs.readFileSync(o, 'utf8').split(' cwd=')[0]}`); } } catch { /* none */ }
try { const q = fs.readdirSync(path.join(SLOT_DIR, 'queue')); console.log(`queue: ${q.length} waiting`); } catch { console.log('queue: none'); }
