# Worker card

On local dev read this card and your charter once, then only deltas. [Index](TOPIC-INDEX.md). Skip archives.

## Own one plan

Verify owner, checkout, branch, status, gate, disk and claims. Resume saved work. NOW is generated. Retire closed lane worktrees fully merged into local dev.

One return (≤15 lines) on done or a real blocker. Save receipts, decisions, evidence paths and excluded causes. Never poll (wait-cell and empty write_stdin too): wait once (≥5 min) or use a watcher with a measured timeout.

At 95% weekly only the worker nearest merge continues; others save by path, update cards and stop. No handover.

## Save and test

<!-- acp-covers:2026-12-15-1822 2026-12-15-2005 -->
Check the plan's [test changes](TEST-RULES.md#correct-tests) against the diff and the first failures; log and fix misses. Prove red then green on real code. Search every consumer. Update guards and doubles with real shapes. Derive counts. Cache scans. Measure under parallel load.

Start ACCEPT at first prep. Fill gaps; review uncovered work independently. Prove fixes via `sweep-run.mjs --dev`, then freeze inputs. Reuse exact keys; they cover all tracked files, planning text included.

Balance with `sweep-plan.mjs`; chain whole groups under the guard. Time work, gaps and proven waits apart. The [second PC](../OLD-PC-SECOND-WORKER.md) takes exact-commit light work; check its receipts. Fix setup or report the cause now.

<!-- acp-covers:2026-12-15-1533 -->
Run whole test groups before each commit; on dev include every reader of a changed path, docs and knowledge files too. Save ACP edits via `node scripts/codex-acp/acp-save.mjs -- <owned paths>`. Skip generated or unknown work.

- Commit green paths now, later fixes separately. Flag over 30 min unsaved.
- Original sets in test mode with test keys. Retry only a valid run's failed files. Redo sealed or offline sets.
- Use the [shared gate](SESSION-COORDINATION.md#heavy-run-admission). Parallel suites by guarded peak. Builds and walks alone. Continue light work.
- Log command, exit, counts and stage times. Quote the first failure verbatim and link the full log. No secrets, new fakes or hash archives. Pricing waits for step 8.

Log reasons. Flag [owner blockers](COORDINATOR-START.md#owner-decisions) to the coordinator now and in the lane's `question` with ID, recommendation, deadline, impact and parallel work. Only the coordinator routes packets.

## Testing a running app

<!-- acp-covers:2026-12-16-1838 2026-12-16-1859 2026-12-16-2031 -->
1. Real app, network, sign-in, database, jobs, storage and providers. No private guards, seals, offline or loopback wrappers, address blocks or remaps, fake proxies or stubs.
2. Approved test account in test mode only. Stored keys through the app. Test fixes first. Pay only without free proof.
3. First verify the app responds, the job server lists all functions and a signed-in page shows real data.
4. Capture desktop and phone. Fail broken UI, controls or playback, console errors, HTTP 4xx/5xx and failed requests. Exempt only browser-canceled media range reads (keep them in the walk's request log) and designed unavailability notices; keep their evidence and verify the notice.
5. Trace the code path before writing assertions. Dry-run early. Own ports and processes only. No private harness. Full sweep, slowest group last; quick `walk-build` (reuse matching inputs), signed-in `walk`, profiled full `types`, land locally.
6. A safeguard must cost less than the worst loss it prevents. No test guards in app code.
7. A merge blocker may run even over <CAP_USD> per check. <CAP_USD_RUN> per regression run quote. No balance floor. One minimal paid test at a time across lanes. Never repeat a failure unchanged. Log estimate, actual cost and both balances for the morning summary.

Keep your own local-app setup guide next to this card. When the local app shares real data, keep production-only scheduled jobs off on the local job server. Compare against one dev control with `compare-walk-control.mjs`. Fix lane and setup failures now. A dev match needs its author's repair now, or it is the coordinator's next task. Retry a free flake once; research before a third try. Each new failure kind gets a rule and a check.

STEP ASIDE at 3 h, 3 walks or 70M tokens without a new green. Finish running jobs. Diagnose once; log the cause and the new plan. Yield the gate to closer lanes.

## Heavy jobs and memory

Pin the gate before queueing (`gate-slot.sh` snapshots itself and its helpers). Publish records atomically. Save the job ID. Diagnose a LOST job (no live owner, no result) before any retry. A withdrawn or refused job counts as waiting only. Walks start at admission.

Guard free RAM against logged peaks. Stay responsive. Pause only own jobs; report the GB short and programs to free them. After a stop free RAM or change the job. The main PC keeps 2 GiB free for exclusive walks and 4 GiB for builds and suites; tune by measurement. Check that [pauses](../workstreams/dev/HEAVY-PAUSES.json) resume on every exit.

## Order 19 lane catch-up

From main run `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Framework or record drift does not count for app sync. Merge code daily, before gates, on shared edits or >150 behind. Resolve conflicts. Honor protected notice and G1/G2.

Only its owner edits the lane JSON. At every review or stop, log the full SHA, scope, next action and evidence. Fix or log deadline risks.

Per SHA log independent `reviewPassedAt`, lane `suitesPassedAt` (zoned ISO), the coordinator's `landingDecision` (solo/combined) and `candidateSha` that round; clear them when the SHA changes. [Combine and land today](COORDINATOR-START.md#order-19-landing-sequence) (<3 h). Only the coordinator lands.

Land finished features ON per the [release policy](COORDINATOR-START.md#release-policy). Log pending or failed checks and OFF reasons. Walk when eligible after the service is proven.
