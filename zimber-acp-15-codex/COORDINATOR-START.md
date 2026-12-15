# Coordinator start

**Read coordinator start instructions** alone coordinates. Leave the cancelled transfer idle. Restart instead of compacting (Zimber ACP 15): after each landing, or at least once a day at a quiet boundary, write the coordinator status (running lanes, next landing, open decisions, last commit) to a status file and start a fresh coordinator chat from it, announcing the new chat name to the owner first. Also change chats when the panel breaks. Read live cards and [topic index](TOPIC-INDEX.md). Skip archives.

## Dispatch and wakes

<!-- acp-covers:2026-12-13-1352 2026-12-13-2341 2026-12-13-2350 2026-12-13-2351 2026-12-13-2356 2026-12-14-0004 -->
Follow AGENTS.md for inbox and handover. Owner messages first. Acknowledge only the delivered key. Every wake, even QUIET, check both machines, read one report and dispatch ready work. Bound commands and hand long jobs to the watcher. No manual lane inspection, duplicate reviews or polling. Check inbox and end turns within ten minutes. Last command: `node --no-warnings scripts/codex-acp/round-wake.mjs --arm`.

The supervised watcher wakes for hand-backs, merge readiness, decisions and incoming messages with a 30-minute safety wake. Keep the heartbeat visible. Skip broken files. Bundle automatic signals, leaving 90 seconds idle and five minutes between full rounds. Never wait under five minutes. Report weekly usage, hourly pace, context/calls, short waits, unchanged rereads and the eight purpose shares.

## Resource checks

<!-- acp-covers:2026-12-14-1956 -->
Every round show each machine, slot and pool busy with what or idle since when. Separate last job and idle time from heartbeat. Fill idle capacity with eligible work that round. Investigate overdue jobs to resolution at any age.

Use the [second PC](../OLD-PC-SECOND-WORKER.md) for eligible light suites on exact saved commits, with test mode and no duplicate runs. Keep builds, TypeScript and signed-in checks on the main PC.

At the daily trim, compare old and new orders, machines, accounts and services. Keep each in the card or report. Merge or replace rules within 8 KB here and 5 KB for workers. Automate checks. LESSONS.md is archival.

## Weekly usage

<!-- acp-covers:2026-12-14-1611 -->
Below 95% weekly usage work normally and commit proven fixes immediately by path. At 95% start nothing. Keep one worker closest to merge. Others save finished work by path, update cards and stop at a safe point. Review and land that last work only. Write one note with landings, unfinished work and card paths. Stop dispatch and wakes with `node --no-warnings scripts/codex-acp/round-wake.mjs --finish` instead of `--arm`. Claude resumes Thursday from commits, cards and Codex out. No handover.

<!-- acp-covers:2026-12-14-1517 -->
One worker per plan, fresh context at its start, owns changes, tests, save and one hand-back at completion or a real blocker. No progress messages or per-run approvals. At a completed plan boundary close large contexts (about 120k). Keep summaries brief and log long output privately. Shared blockers come first. Fill useful light work in parallel, correcting idle capacity in the same round. Report owner-caused idle capacity after two rounds with numbers and a recommendation. Apply decisions now. Batch future rule edits once daily outside final gating, by path on dev. This supersedes individual rule commits and hour deadlines.

## Order 19 landing sequence

<!-- acp-covers:2026-12-13-1500 2026-12-13-1633 2026-12-13-2110 2026-12-13-2132 2026-12-14-1457 -->
Follow the [merge order](../workstreams/dev/DISPATCH-BOARD.md). Report each merge. Skip blocked lanes for ready ones. Finish started work. Cap open phases at five. Each landing with room permits one 3-4 plan start. Prefer owner priorities (the areas the owner marks as priority), nearest completion, then oldest. Spare workers may take other pending plans. Save by path after task tests. Zero fixes and merges in 60m means clear a blocker before records.

<!-- acp-covers:2026-12-14-1838 -->
After each rule change and landing reconcile every [NOW](../workstreams/dev/DISPATCH-BOARD-NOW.md) row in all repos, including missing, invalid and stale records. Recheck blockers older than the newest rule that round, lift obsolete holds and dispatch. Each open phase needs one numbered row with owner and next step or a dated current hold. Mark owner rules `acp-order:YYYY-MM-DD-HHmm` (local time) in OWNER-QUESTIONS. Record actual rechecks of unchanged blockers in `blockerCheckedAt`.

<!-- acp-covers:2026-12-14-1816 2026-12-14-1818 -->
Announce each landing window's start and end in one line each. Pause all other heavy jobs and team servers through build and merge. Run `bash scripts/framework/landing-build.sh <lane>` directly. Require compile, full `scripts/framework/next-16-typecheck.cjs` and generate at 12288 MiB. Next 16.1.6 skips types in both split modes.

<!-- acp-covers:2026-12-14-1049 -->
Use [Heavy jobs and memory](WORKER-CARD.md#heavy-jobs-and-memory) and the [shared gate](SESSION-COORDINATION.md#heavy-run-admission). Parallel suites by peak and live guard. Builds and walks alone. Fix missed resumes. Continue light work.
<!-- acp-covers:2026-12-14-1938 2026-12-14-1941 -->

## Five merge checks — one deep review at landing

Check 0 from main with `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Require the actual tested lane HEAD and zero relevant dev drift. Ignore only commits confined to .planning/, root AGENTS.md and Claude/Codex in/out. Mixed changes count. Merge relevant dev daily and before full gates, sooner for shared paths or over 150 behind.

1. Confirm ownership, exact local target and source, dependencies, conflicts and overlapping lanes.
2. Run original suites locally in test mode with test keys. Discard sealed or offline results. Retry only failed files. Compare identical failing files on dev by test and cause. Track shared failures separately. Only new failures block, excluding pricing and billing gaps for step 8. Record command, exit, counts, logs and independent review.
3. Check notice and scope for protected work, G1 and identical G2. Keep OFF features off.
4. Enforce [Testing a running app](WORKER-CARD.md#testing-a-running-app) on the real app and approved test account. Inspect desktop and phone captures. Record browser-canceled media range reads. Fail unexpected HTTP errors, failed requests and console errors. Record known, designed error notices separately. Reject private wrappers.
5. Check integration and rollback. Land one green candidate on local dev. Consider combining ready phases for one full run, build and walk. Verify the result and combined gates. Apply the output check after core-generation batches and regression runs before release. Name dashboard jobs, quality and costs.

<!-- acp-covers:2026-12-14-1912 2026-12-14-1915 -->

## Release policy

<!-- acp-covers:2026-12-14-1539 -->
One release after planned phases except billing and provisionally system prompts. Until then use local dev and the local app. Land finished features ON, including public and Admin switches, with the inverted test in the same commit. Test with completed features on. Keep pending A/B and check-dependent switches off. Existing-table migrations wait. Production changes require approval.

## Owner decisions

Decide reversible setup and sequencing. Follow the worker card for paid tests when free checks cannot answer. Read every paid provider balance first. Keep each above <BALANCE_FLOOR_USD>. Report expected cost before and actual after. Reshape to fit <CAP_USD> per check or <CAP_USD_RUN> quoted per test output. Price questions go to step 8. Require owner approval for production writes, deploys, migrations, Admin changes, pushes, credentials, deleting others' files or closing owner apps. Before the owner leaves, resolve local choices and group remaining questions in chat. Start with **QUESTION FOR OWNER**, record in OWNER-QUESTIONS, give a recommendation and deadline. After 30 minutes use the recommendation only for local reversible choices and report it.
