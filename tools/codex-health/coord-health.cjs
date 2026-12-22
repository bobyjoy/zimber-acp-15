// Read-only health check of the Codex coordinator and its leads.
// Usage: node coord-health.cjs [coordinatorThreadId] [sinceISO]
// Measures: context (size, compactions), reading, loops, unfinished jobs, delivery (commits, merges), second PC, memory.
const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const os = require("os");
// Configuration (all optional except the coordinator thread id): see README.md.
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
const MAIN_REPO = process.env.ACP_MAIN_REPO || process.cwd();
const EXTRA_TREES = (process.env.ACP_EXTRA_TREES || "").split(",").filter(Boolean);
const SLOT_DIR = process.env.GATE_SLOTS_DIR || path.join(os.homedir(), ".claude", "gate-slots");
const SECOND_PC_LINK = process.env.ACP_SECOND_PC_LINK || path.join(os.homedir(), ".claude", "second-pc-link");
const MERGE_SINCE = process.env.ACP_MERGE_SINCE || "7.days";
const TZ_MS = (process.env.ACP_TZ_OFFSET_HOURS !== undefined ? +process.env.ACP_TZ_OFFSET_HOURS : -new Date().getTimezoneOffset() / 60) * 3600000;

const COORD = process.argv[2] || process.env.CODEX_COORDINATOR_THREAD;
if (!COORD) { console.log("usage: node coord-health.cjs <coordinator thread id> [sinceISO]  (or set CODEX_COORDINATOR_THREAD)"); process.exit(2); }
const db = new DatabaseSync(path.join(CODEX_HOME, "state_5.sqlite"), { readOnly: true });
const me = db.prepare("select * from threads where id=?").get(COORD);
if (!me) { console.log("coordinator thread not found"); process.exit(0); }
const START_MS = process.argv[3] ? Date.parse(process.argv[3]) : me.created_at_ms;
const now = Date.now();
const hrs = (now - START_MS) / 3600000;
const hm = (ms) => new Date(ms + TZ_MS).toISOString().slice(11, 16); // local
const fix = (p) => String(p).replace("\\\\?\\", "");
const KB = (b) => Math.round(b / 1024);

function parseRollout(p) {
  const out = { calls: 0, outBytes: 0, ctx: [], compactions: [], polls: 0, reads: {}, cmdSeen: {}, keyTurns: {},
    reconciled: 0, turns: 0, says: [], lastSay: "", lastTs: "", bucket: {} };
  let turn = 0;
  for (const l of fs.readFileSync(p, "utf8").split("\n")) {
    if (!l) continue; let o; try { o = JSON.parse(l); } catch { continue; }
    const q = o.payload || {}; const ts = Date.parse(o.timestamp || "") || 0; out.lastTs = o.timestamp || out.lastTs;
    const b = Math.floor((ts - START_MS) / 1800000);
    const B = (out.bucket[b] ||= { calls: 0, outBytes: 0, peak: 0 });
    if (o.type === "compacted" || q.type === "context_compacted") out.compactions.push(ts);
    if (q.type === "task_started") turn++;
    if (q.type === "token_count" && q.info && q.info.last_token_usage) { const t = q.info.last_token_usage.input_tokens || 0; out.ctx.push([ts, t]); if (t > B.peak) B.peak = t; }
    if (q.type === "function_call" || q.type === "custom_tool_call") {
      const a = String(q.arguments || q.input || ""); out.calls++; B.calls++;
      if (/write_stdin/.test(a) && /chars:\s*""/.test(a)) out.polls++;
      for (const m of a.matchAll(/([A-Za-z0-9_.\/\\-]+\.(?:md|mjs|cjs|ts|tsx|json|txt|log))/g)) { const f = m[1].split(/[\\/]/).slice(-2).join("/"); out.reads[f] = (out.reads[f] || 0) + 1; }
      const norm = a.replace(/\d{2}:\d{2}(:\d{2})?/g, "").replace(/\s+/g, " ").slice(0, 400); out.cmdSeen[norm] = (out.cmdSeen[norm] || 0) + 1;
      for (const m of a.matchAll(/\b([A-Z][A-Z0-9]{2,}-\d{4})\b/g)) (out.keyTurns[m[1]] ||= new Set()).add(turn);
    }
    if (q.type === "function_call_output" || q.type === "custom_tool_call_output") { const s = JSON.stringify(q.output || "").length; out.outBytes += s; B.outBytes += s; }
    if (q.type === "message" && q.role === "assistant") {
      const t = (q.content || []).map((c) => c.text || "").join(" ").replace(/\s+/g, " ");
      if (/already reconciled/i.test(t)) out.reconciled++;
      for (const m of t.matchAll(/\b([A-Z][A-Z0-9]{2,}-\d{4})\b/g)) (out.keyTurns[m[1]] ||= new Set()).add(turn);
      out.lastSay = t; out.says.push([ts, t]);
    }
  }
  out.turns = turn; return out;
}

// ---- coordinator
const C = parseRollout(fix(me.rollout_path));
const ctxV = C.ctx.map((x) => x[1]);
const afterCompact = C.compactions.map((t) => (C.ctx.find((x) => x[0] > t) || [0, 0])[1]);
console.log(`# Coordinator health ${hm(now)} local | running ${hrs.toFixed(1)} h since ${hm(START_MS)} | ${me.model} ${me.reasoning_effort}`);
console.log(`CONTEXT now ${Math.round((ctxV.at(-1) || 0) / 1000)}k, peak ${Math.round(Math.max(0, ...ctxV) / 1000)}k, compactions ${C.compactions.length}` +
  (C.compactions.length ? ` at ${C.compactions.map(hm).join(",")}; restart sizes ${afterCompact.map((x) => Math.round(x / 1000) + "k").join(",")}` : "") +
  ` | old chat: 1 per 22 min, restart 85k, peak 245k`);
console.log(`WORK calls ${C.calls} (${(C.calls / hrs).toFixed(0)}/h), turns ${C.turns}, tool output ${KB(C.outBytes)} KB (${KB(C.outBytes / hrs)} KB/h; old 1200 KB/h), polls of background runs ${C.polls}`);
for (const [k, v] of Object.entries(C.bucket).sort((a, b) => a[0] - b[0])) console.log(`  30m #${k}: ${v.calls} calls, ${KB(v.outBytes)} KB read, peak ${Math.round(v.peak / 1000)}k`);
const topReads = Object.entries(C.reads).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([f, n]) => `${f} x${n}`);
console.log(`READS most named: ${topReads.join("; ")}`);
const bigBoard = C.reads["dev/DISPATCH-BOARD.md"] || 0; console.log(`  old 274 KB board named ${bigBoard}x; NOW board ${C.reads["dev/DISPATCH-BOARD-NOW.md"] || 0}x`);
const rep = Object.entries(C.cmdSeen).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 4);
const loopKeys = Object.entries(C.keyTurns).filter(([, s]) => s.size >= 4).sort((a, b) => b[1].size - a[1].size).slice(0, 6);
console.log(`LOOPS "already reconciled" ${C.reconciled}; same command 3+ times: ${rep.length ? rep.map(([c, n]) => n + "x " + c.slice(0, 70)).join(" | ") : "none"}`);
console.log(`  job keys handled in 4+ separate turns: ${loopKeys.length ? loopKeys.map(([k, s]) => k + " x" + s.size).join(", ") : "none"}`);
console.log(`LAST SAID ${hm(Date.parse(C.lastTs))}: ${C.lastSay.slice(0, 260)}`);

// ---- leads (sub-agents of the coordinator, and theirs)
const kids = []; const queue = [COORD];
while (queue.length) { const id = queue.shift(); for (const k of db.prepare("select * from threads where source like ?").all(`%"parent_thread_id":"${id}"%`)) { kids.push(k); queue.push(k.id); } }
console.log(`LEADS/HELPERS ${kids.length}`);
for (const k of kids) {
  let L; try { L = parseRollout(fix(k.rollout_path)); } catch { continue; }
  const idle = Math.round((now - k.updated_at * 1000) / 60000);
  const ended = /ACP-END/.test(L.lastSay); const lk = L.ctx.map((x) => x[1]);
  const task = (L.says[0]?.[1] || "").slice(0, 0);
  console.log(`  ${k.agent_nickname || k.id.slice(0, 8)} ${k.reasoning_effort} | idle ${idle} min | ${ended ? "ENDED" : idle > 30 ? "SILENT >30m" : "active"} | calls ${L.calls}, read ${KB(L.outBytes)} KB, ctx ${Math.round((lk.at(-1) || 0) / 1000)}k peak ${Math.round(Math.max(0, ...lk) / 1000)}k, compactions ${L.compactions.length}, polls ${L.polls}${task}`);
  console.log(`     last: ${L.lastSay.slice(0, 200)}`);
}

// ---- delivery: commits in lane worktrees, merges into dev, uncommitted code
const sinceArg = new Date(START_MS).toISOString();
const git = (dir, args) => { try { return cp.execFileSync("git", ["--no-optional-locks", "-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; } };
const trees = git(MAIN_REPO, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
trees.push(...EXTRA_TREES);
let codeCommits = 0, recCommits = 0; const commitLines = []; const dirty = [];
for (const t of trees) {
  if (!fs.existsSync(t)) continue;
  const br = git(t, ["branch", "--show-current"]).trim(); if (!br) continue;
  const log = git(t, ["log", br, `--since=${sinceArg}`, "--no-merges", "--name-only", "--format=@@%h %s"]);
  for (const blk of log.split("@@").filter(Boolean)) {
    const [head, ...files] = blk.trim().split("\n"); const code = files.some((f) => /^(src|scripts|knowledge|supabase|tests?)\//.test(f) && !/\.planning\//.test(f));
    code ? codeCommits++ : recCommits++; commitLines.push(`  ${path.basename(t)} ${code ? "CODE" : "rec "} ${head.slice(0, 90)}`);
  }
  const w = git(t, ["status", "--short"]).split("\n").filter((l) => l && !l.startsWith("??") && /src\/|scripts\//.test(l)).length;
  if (w) dirty.push(`${path.basename(t)}:${w}`);
}
const devMerges = git(MAIN_REPO, ["log", "dev", `--since=${sinceArg}`, "--format=%h %s"]).trim().split("\n").filter(Boolean);
console.log(`DELIVERY lane commits: ${codeCommits} code, ${recCommits} records | dev commits ${devMerges.length}: ${devMerges.slice(0, 4).map((l) => l.slice(0, 70)).join(" | ")}`);
commitLines.slice(0, 10).forEach((l) => console.log(l));
console.log(`  uncommitted code files (tree:count): ${dirty.join(" ") || "none"}`);

// ---- unfinished jobs: START receipts without RESULT/END
let started = 0; const open = [];
for (const t of trees) {
  const d = path.join(t, ".deploy-temp"); if (!fs.existsSync(d)) continue;
  let names; try { names = fs.readdirSync(d); } catch { continue; }
  const set = new Set(names);
  for (const n of names) {
    if (!/-START\.md$/.test(n)) continue; const st = fs.statSync(path.join(d, n)); if (st.mtimeMs < START_MS) continue;
    started++; const base = n.replace(/-START\.md$/, "");
    const done = set.has(base + "-RESULT.md") || set.has(base + "-END.md") || names.some((x) => x.startsWith(base) && /RESULT|END|HANDOFF/.test(x));
    if (!done) open.push(`${path.basename(t)}/${base} (${Math.round((now - st.mtimeMs) / 60000)} min)`);
  }
}
console.log(`JOBS started since ${hm(START_MS)}: ${started}; without RESULT/END: ${open.length}${open.length ? " -> " + open.slice(0, 8).join(", ") : ""}`);

// ---- parallel now: active workers, duplicate lane leads, test slots
const activeKids = kids.filter((k) => now - k.updated_at * 1000 < 5 * 60000).length;
const spawnNames = {}; for (const l of fs.readFileSync(fix(me.rollout_path), "utf8").matchAll(/\\?"task_name\\?":\\?"([^"\\]+)/g)) { const n = l[1].replace(/^\/root\//, ""); if (!l[1].startsWith("/root/")) spawnNames[n] = (spawnNames[n] || 0) + 1; }
const dupLeads = Object.entries(spawnNames).filter(([, n]) => n > 1);
const slotDir = SLOT_DIR; let slots = [];
try { slots = fs.readdirSync(slotDir).filter((n) => /^slot-/.test(n) && fs.existsSync(path.join(slotDir, n, "owner"))).map((n) => n + ":" + fs.readFileSync(path.join(slotDir, n, "owner"), "utf8").slice(0, 50).replace(/\s+/g, " ")); } catch {}
console.log(`PARALLEL NOW workers active (last 5 min) ${activeKids} of ${kids.length}; lead names spawned: ${Object.keys(spawnNames).join(",") || "none"}${dupLeads.length ? " | DUPLICATE " + dupLeads.map(([n, c]) => n + " x" + c).join(",") : ""}; test slots held ${slots.length}${slots.length ? " -> " + slots.join(" | ") : ""}`);
const tokSum = [me, ...kids].reduce((s, t) => s + (t.tokens_used || 0), 0);
console.log(`TOKENS coordinator+workers ${(tokSum / 1e6).toFixed(1)}M (mostly cached input) = ${(tokSum / 1e6 / hrs).toFixed(1)}M/h`);

try { const qd = new DatabaseSync(path.join(CODEX_HOME, "queue_1.sqlite"), { readOnly: true }); const qn = qd.prepare("select count(*) n, min(created_at_ms) a from queued_items where thread_id=?").get(COORD); console.log(`QUEUED notices waiting for the coordinator: ${qn.n}${qn.n ? " (oldest " + hm(qn.a) + ")" : ""} | old chat had 53`); } catch {}
// ---- owner questions and board size
try {
  const oq = fs.readFileSync(path.join(MAIN_REPO, ".planning/workstreams/dev/OWNER-QUESTIONS.md"), "utf8");
  const openPart = (oq.split("## Open")[1] || "").split("## Answered")[0];
  const qs = openPart.split("\n").filter((l) => /^\d{4}-\d{2}-\d{2}/.test(l));
  const bd = path.join(MAIN_REPO, ".planning/workstreams/dev/DISPATCH-BOARD-NOW.md"); const bs = fs.statSync(bd);
  console.log(`OWNER QUESTIONS open ${qs.length}${qs.length ? " -> " + qs.map((l) => l.slice(0, 110)).join(" || ") : ""}`);
  // chat questions: each assistant "QUESTION FOR OWNER" in the last 12 h stays open until an owner message that starts with yes or no (owner 2026-12-14 18:36)
  try {
    const qsC = []; const cutoff = Date.now() - 12 * 3600e3;
    for (const line of fs.readFileSync(fix(me.rollout_path), "utf8").split("\n")) {
      let j; try { j = JSON.parse(line); } catch { continue; }
      const p = j.payload || {}; if (p.type !== "message") continue;
      const t = (p.content || []).map((c) => c.text || "").join(" ").trim(); const ts = Date.parse(j.timestamp || "") || 0;
      if (p.role === "assistant" && /QUESTION FOR OWNER/i.test(t) && ts > cutoff) qsC.push({ ts, t: t.replace(/\s+/g, " ").replace(/.*QUESTION FOR OWNER\**\s*/i, ""), ans: 0 });
      if (p.role === "user" && /^(yes|no)\b/i.test(t)) for (const q of qsC) if (!q.ans && q.ts < ts) q.ans = ts;
    }
    const openQ = qsC.filter((q) => !q.ans);
    console.log(`CHAT QUESTIONS to owner (12 h): asked ${qsC.length}, OPEN ${openQ.length}${openQ.length ? " -> " + openQ.map((q) => hm(q.ts) + " " + q.t.slice(0, 200)).join(" || ") : ""}${qsC.length - openQ.length ? " | answered: " + qsC.filter((q) => q.ans).map((q) => hm(q.ts) + "->" + hm(q.ans)).join(", ") : ""}`);
  } catch (e) { console.log("CHAT QUESTIONS ? " + e.message); }
  console.log(`BOARD NOW ${fs.readFileSync(bd, "utf8").split("\n").length} lines, updated ${hm(bs.mtimeMs)} (limit 60 lines)`);
} catch {}

// ---- second PC, memory, heavy runs
const link = SECOND_PC_LINK;
const sent = fs.existsSync(link + "/jobs-sent") ? fs.readdirSync(link + "/jobs-sent").filter((n) => fs.statSync(path.join(link, "jobs-sent", n)).mtimeMs > START_MS) : [];
const results = fs.existsSync(link + "/results") ? fs.readdirSync(link + "/results") : [];
// running = sent in the last 2 hours with no .exit yet: an older job without an .exit file is history, not a live job
const runningSecond = sent.filter((n) => fs.statSync(path.join(link, "jobs-sent", n)).mtimeMs > Date.now() - 2 * 3600e3 && !results.some((r) => r.startsWith(n.replace(/\.[^.]+$/, "")) && r.endsWith(".exit")));
const lastResult = results.length ? Math.max(...results.map((r) => fs.statSync(path.join(link, "results", r)).mtimeMs)) : 0;
let hb = ""; try { hb = fs.readFileSync(link + "/heartbeat-secondpc.txt", "utf8").split(/\s+/)[0]; } catch {}
console.log(`SECOND PC heartbeat ${hb ? hm(Date.parse(hb)) : "?"} | jobs sent since ${hm(START_MS)}: ${sent.length}, still running ${runningSecond.length}, last result ${lastResult ? hm(lastResult) : "?"}${sent.length ? " -> " + sent.slice(-5).join(", ") : ""}`);
try {
  const ps = cp.execFileSync("powershell", ["-NoProfile", "-Command", "$o=Get-CimInstance Win32_OperatingSystem; '{0:N1}' -f ($o.FreePhysicalMemory/1MB); (Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'vitest|playwright|next build|tsc|jest|kb:build' } | ForEach-Object { ($_.CommandLine -replace '.*node(\\.exe)?\"?\\s+','').Substring(0,[Math]::Min(70,($_.CommandLine -replace '.*node(\\.exe)?\"?\\s+','').Length)) }) -join ' | '"], { encoding: "utf8" }).trim().split(/\r?\n/);
  console.log(`MEMORY free ${ps[0]} GiB | heavy runs now: ${ps.slice(1).join(" ") || "none"}`);
} catch { console.log("MEMORY check failed"); }
// MERGE FLOW: is built work landing on dev, or piling up in lanes?
try {
  const MAIN = MAIN_REPO;
  const BASE_FILE = __dirname + "/merge-baseline.json";
  let base = {}; try { base = JSON.parse(fs.readFileSync(BASE_FILE, "utf8")); } catch {}
  const lanes = git(MAIN, ["worktree", "list", "--porcelain"]).split("\n").filter(l => l.startsWith("worktree ")).map(l => l.slice(9))
    .filter(d => path.resolve(d) !== path.resolve(MAIN));
  const devMerges = git(MAIN, ["log", "dev", "--merges", `--since=${MERGE_SINCE}`, "--format=%cd %h %s", "--date=format:%m-%d %H:%M"]).trim().split("\n").filter(Boolean);
  console.log(`MERGE FLOW lane merges into dev since ${MERGE_SINCE}: ${devMerges.length}${devMerges.length ? " -> " + devMerges.slice(0, 4).join(" | ") : ""}`);
  const now = {}; let rows = [];
  for (const d of lanes) {
    const b = git(d, ["branch", "--show-current"]).trim(); if (!b) continue;
    const behind = +git(d, ["rev-list", "--count", `${b}..dev`]).trim(), ahead = +git(d, ["rev-list", "--count", `dev..${b}`]).trim();
    let conf = "clean";
    try { cp.execFileSync("git", ["--no-optional-locks", "-C", d, "merge-tree", "--write-tree", "--name-only", "dev", b], { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_OBJECT_DIRECTORY: path.join(os.tmpdir(), "acp-git-objects-scratch"), GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(MAIN_REPO, ".git", "objects") } }); }
    catch (e) { const fl = String(e.stdout || "").split("\n").slice(1); const stop = fl.indexOf(""); const files = fl.slice(0, stop < 0 ? fl.length : stop);
      const code = files.filter(f => /^(src|scripts|supabase)\//.test(f) && !/generated/.test(f)).length; conf = `${files.length} files (${code} code/tests)`; }
    const catchups = git(d, ["log", "--merges", "--first-parent", "--since=4.hours", "--format=%s", b]).split("\n").filter(s => /dev/i.test(s)).length;
    const landed = behind >= 0 && ahead === 0;
    now[b] = { behind, ahead };
    const was = base[b]; const delta = was ? ` (was ${was.behind} behind)` : "";
    rows.push(`  ${b.padEnd(28)} behind ${String(behind).padStart(4)}${delta} | ahead ${ahead} | vs dev: ${conf} | dev catch-ups last 4 h: ${catchups}${landed ? " | LANDED" : ""}`);
  }
  rows.forEach(r => console.log(r));
  if (!fs.existsSync(BASE_FILE)) fs.writeFileSync(BASE_FILE, JSON.stringify(now));
  const piled = Object.values(now).reduce((s, x) => s + x.ahead, 0);
  console.log(`  built work not on dev: ${piled} lane commits across ${Object.keys(now).length} lanes`);
} catch (e) { console.log("MERGE FLOW check failed: " + e.message); }
// ACP KEPT CURRENT: are rule changes committed on dev?
try {
  const MAIN = MAIN_REPO;
  const last = git(MAIN, ["log", "-1", "dev", "--format=%ct %h %s", "--", ".planning/codex", "scripts/codex-acp", "AGENTS.md"]).trim();
  const [ct, sha, ...subj] = last.split(" ");
  const st = git(MAIN, ["status", "--porcelain", "--", ".planning/codex", "scripts/codex-acp", "AGENTS.md", ".planning/workstreams/dev"]).split("\n").filter(Boolean);
  const mins = Math.round((Date.now() / 1000 - +ct) / 60);
  console.log(`ACP last rule commit ${hm(+ct * 1000)} (${mins} min ago) ${sha} ${subj.join(" ").slice(0, 70)} | uncommitted rule files ${st.length}${mins > 60 && st.length ? "  <-- rules not committed for over an hour" : ""}`);
} catch (e) { console.log("ACP check failed: " + e.message); }
// v4 (21:35): turn gaps (can the owner get a message in?) and time since the last landing on dev.
try {
  const since = now - 30 * 60000; let lastDone = 0, b2b = 0, autoTurns = 0, ownerMsgs = [], idleGaps = [];
  for (const line of fs.readFileSync(fix(me.rollout_path), "utf8").split("\n")) {
    if (!line.includes('"task_') && !line.includes('"role":"user"')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const t = Date.parse(o.timestamp || ""); if (!(t > since)) { if (o.payload && o.payload.type === "task_complete") lastDone = t; continue; }
    const p = o.payload || {};
    if (p.type === "task_complete") lastDone = t;
    else if (p.type === "task_started") { if (lastDone) { const g = (t - lastDone) / 1000; idleGaps.push(g); if (g < 5) b2b++; } }
    else if (p.type === "message" && p.role === "user") { const c = (p.content || []).map((x) => x.text || "").join(" ").trim(); if (/^ACP (SLOT|round)/.test(c)) autoTurns++; else if (!c.startsWith("<")) ownerMsgs.push(hm(t) + " " + c.slice(0, 50).replace(/\s+/g, " ")); }
  }
  const maxGap = idleGaps.length ? Math.max(...idleGaps) : 0;
  console.log(`TURN GAPS last 30 min: ${idleGaps.length} turns started, ${b2b} back-to-back (<5 s idle), longest idle ${Math.round(maxGap)} s, automatic signals ${autoTurns} | owner messages delivered: ${ownerMsgs.length ? ownerMsgs.join(" || ") : "none"}`);
} catch (e) { console.log("TURN GAPS check failed: " + e.message); }
try {
  const land = git(MAIN_REPO, ["log", "dev", "--first-parent", "--merges", "-1", "--format=%ct %h %s", "--grep=^merge("]).trim();
  if (land) { const [ct, sha, ...s] = land.split(" "); console.log(`LAST LANDING ${hm(+ct * 1000)} (${Math.round((now - ct * 1000) / 60000)} min ago) ${sha} ${s.join(" ").slice(0, 70)}`); }
} catch (e) { console.log("LANDING check failed: " + e.message); }
// v5 (00:05): context efficiency (owner 2026-12-14) and new top-level chats (the 23:45 hidden-chat lesson).
try {
  const { execFileSync } = require("child_process");
  const SPD = __dirname;
  console.log(execFileSync(process.execPath, [SPD + "/codex-eff.mjs", "30"], { encoding: "utf8", timeout: 240000, env: { ...process.env, NODE_NO_WARNINGS: "1" } }).trim());
} catch (e) { console.log("EFFICIENCY check failed: " + e.message); }
try {
  const { DatabaseSync } = require("node:sqlite");
  const d = new DatabaseSync(path.join(CODEX_HOME, "state_5.sqlite"), { readOnly: true });
  const since = Date.now() - 30 * 60000;
  const tops = d.prepare("select id, name, title, thread_source, sandbox_policy, created_at_ms from threads where created_at_ms >= ? and source in ('vscode','exec')").all(since);
  console.log(`NEW TOP-LEVEL CHATS last 30 min: ${tops.length}` + tops.map((t) => ` || ${new Date(t.created_at_ms + TZ_MS).toISOString().slice(11, 16)} ${t.name || (t.title || "").slice(0, 40)} [${t.thread_source || "HIDDEN from owner list"}${/disabled/.test(t.sandbox_policy) ? ", full access" : ", NO full access"}]`).join(""));
} catch (e) { console.log("NEW CHATS check failed: " + e.message); }
