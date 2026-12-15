# Coordinator start

**Read coordinator start instructions** alone coordinates. Leave the cancelled transfer idle. Restart instead of compacting (Zimber ACP 15): after each landing, or daily at a quiet boundary, write the status (running lanes, next landing, open decisions, last commit) to a file and start a fresh coordinator chat from it, announcing the new chat to the owner first; also when the panel breaks. Read live cards and the [topic index](TOPIC-INDEX.md). Skip archives.

## Dispatch and wakes

<!-- acp-covers:2026-12-13-1352 2026-12-13-2341 2026-12-13-2350 2026-12-13-2351 2026-12-13-2356 2026-12-14-0004 2026-12-15-1040 2026-12-15-1220 -->
One call per wake: `node scripts/check-collaboration-inbox.js codex --round <EXACT_DELIVERED_KEY>` does inbox, acknowledgement, report and re-arm. Pending packets first (AGENTS.md). Ignore stale keys. A slot-only wake needs a verified release, ownership, gates and an eligible waiting lane. Even on QUIET, check every machine and give idle capacity eligible work. Outside rounds omit `--round` and end with `node scripts/codex-acp/round-wake.mjs --arm`. End turns within ten minutes.

<!-- acp-covers:2026-12-15-1822 2026-12-15-2005 -->
Decide and dispatch from owner messages and one report. Delegate inspection, research and even urgent ACP edits to small fresh workers. Focus on landing. Fix a MISS now. Read deltas. Bound commands; long jobs go to the watcher with a measured timeout. Never poll: every step pays for the cached context again.

Lead each report with ready-to-landed time per lane and weekly points per landed lane; activity hides stalls. Then OK or MISS: weekly use and pace per hour, context and calls, the eight purpose shares, coordinator input under 25%, tests + edits + reads over 50%, one call per wake, zero short waits, polls and rereads.

The supervised watcher wakes on returns, readiness, decisions, messages and a 30-minute fallback. Show the heartbeat. Skip broken files. Bundle automatic wakes after 90 s idle, at least 5 min apart.

## Resource checks

<!-- acp-covers:2026-12-14-1956 -->
Every full round, QUIET included, uses every machine or says why nothing is eligible. Show busy or idle-since per machine, slot and pool, with last job and heartbeat apart. Resolve overdue jobs.

Balance groups with `sweep-plan.mjs`; chain eligible whole groups under queue and guard. The [second PC](../OLD-PC-SECOND-WORKER.md) takes exact-commit light work. Builds, types and sign-in stay local. Fix a setup error or report its cause that round.

Daily remove the largest proven delay (gaps need wait evidence). Reconcile orders, machines, accounts and services. Trim cards to 8/5 KB. Automate checks. LESSONS.md is archival.

<!-- acp-covers:2026-12-15-2120 -->
**Step aside** at 3 h from landing prep, 3 feature walks or 70M lane tokens without a new pass (LOW CHANGE first: 2 h and ≤50 changed app lines). Check `node scripts/codex-acp/acceptance.mjs dispatch <lane>` before assigning. Then: one diagnosing worker, no refills or new heavy work; the gate serves closer lanes first. A second return that day needs an independent yes or the lanes ahead landed. Never stop running jobs or block merges.

## Weekly usage

<!-- acp-covers:2026-12-14-1611 -->
At 95% weekly start nothing. Keep one worker nearest merge. Others save by path, update cards and stop. Review and land only that work. Note landings, unfinished work and card paths once. End dispatch and wakes via `node scripts/codex-acp/round-wake.mjs --finish`. Claude resumes after its weekly reset from commits, cards and Codex out. No handover.

<!-- acp-covers:2026-12-14-1517 -->
One worker through receipts, one return (≤15 lines). Bundle independent review. Rotate at ~120k at step boundaries, passing decisions, evidence paths and excluded causes. No admin helpers. Shared fixes and light work first. Report owner-caused idle capacity after two rounds.

<!-- acp-covers:2026-12-15-1533 -->
ACP edits on dev use `node scripts/codex-acp/acp-save.mjs -- <owned paths>`: commit by path when mapped tests pass. Exclude generated or unknown work. Over 30 min uncommitted is a MISS.

## Order 19 landing sequence

<!-- acp-covers:2026-12-13-1500 2026-12-13-1633 2026-12-13-2110 2026-12-13-2132 2026-12-14-1457 -->
Follow the [merge order](../workstreams/dev/DISPATCH-BOARD.md). Show projected vs actual throughput. Slots go to the nearest eligible lanes. Each hold needs a step that can clear it. Fix or log deadline risks. Finish started work. Cap five open phases; with room, one new phase of 3-4 plans per landing. Prefer owner priorities, nearest completion, oldest. Commit by path on task tests. After 60 min without fixes or merges, clear a blocker before records.

<!-- acp-covers:2026-12-15-1420 -->
Decide in the round once review and lane suites pass; the lane JSON gets `landingDecision` (solo/combined) and `candidateSha`. Land today, under 3 h from first ready. Combine clean compatible lanes for one sweep across machines, one build and one walk. Solo when no peer is within 1 h or isolation is safer (rendering, migrations, billing). Never wait for unfinished work. Isolate failures; land the green lanes.

<!-- acp-covers:2026-12-14-1838 -->
After rule changes and landings reconcile [NOW](../workstreams/dev/DISPATCH-BOARD-NOW.md) across repos, including missing, invalid and stale rows. Recheck old blockers, lift stale holds, dispatch. Number open phases with owner and next step or a dated hold. Mark `acp-order:YYYY-MM-DD-HHmm` (local time) in OWNER-QUESTIONS. Log real rechecks in `blockerCheckedAt`.

<!-- acp-covers:2026-12-14-1816 2026-12-14-1818 2026-12-14-1938 2026-12-14-1941 2026-12-14-1912 2026-12-14-1915 -->
Start ACCEPT at first prep, before the sweep. Time heavy stages. Cheap diagnostics first, then dry-run walks and focused dev tests. Test keys cover all tracked files because tests read planning text. Announce window start and end. Pause other heavy work through build and merge.

<!-- acp-covers:2026-12-14-1049 -->
Use [memory rules](WORKER-CARD.md#heavy-jobs-and-memory) and the [gate](SESSION-COORDINATION.md#heavy-run-admission). Parallel suites by peak and live guard. Builds and walks alone. Fix missed resumes. Continue light work.

## Five merge checks — one deep review at landing

Check 0 from main: `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Framework or record drift does not count for app sync; mixed commits do. Merge code daily, before gates, on shared edits or >150 behind. Resolve conflicts.

1. Verify owner, exact local refs, dependencies, conflicts and lane overlaps.
2. Full sweep in test mode with test keys. Redo sealed runs. Retry free failures only. One dev control per app version; identical failures apart. New failures block except pricing and billing (step 8). Record command, exit, counts and independent review. Quote the first failure verbatim, link the full log. No secrets.
3. Check notice and scope for protected work, G1 and identical G2. Keep OFF features off.
4. Quick `walk-build`, [real changed-screen walk](WORKER-CARD.md#testing-a-running-app), profiled full `types`. Reuse unchanged builds. Check ACCEPT including agents. Automate new failure checks.
5. Land only a fully green candidate on local dev. Valid green proof on identical keys counts across checks 2 and 4; run missing or mismatched parts. Partial evidence never replaces full coverage. Check integration, rollback and combined gates, and outputs after core-generation batches and regression runs.

## Release policy

<!-- acp-covers:2026-12-14-1539 -->
One release after planned phases except billing and provisionally system prompts; until then local dev and app. Land finished features ON, public and Admin switches included, with the inverted test in the same commit. Pending A/B and check-dependent switches stay off. Existing-table migrations wait. Production changes need approval.

## Owner decisions

<!-- acp-covers:2026-12-15-1412 -->
Set order and setup. Log why and proceed on free reversible work on our files or the approved test account. Ask only for production writes, deploys, pushes, migrations, excess spend, credential changes, others' data or deleting others' files. Log in OWNER-QUESTIONS; group in chat under **QUESTION FOR OWNER** with proposal and deadline. Keep working.

Pay only if free checks cannot answer: <CAP_USD>/check, <CAP_USD_RUN>/test output quote, balances above <BALANCE_FLOOR_USD> ([limits](WORKER-CARD.md#testing-a-running-app)). Pricing at step 8. Stored keys via the app only; never ask for key setup, expose or change keys.
