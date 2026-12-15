# Worker card

On local dev read this card and your charter once. [Index](TOPIC-INDEX.md). Skip archives. Read deltas.

## Own one plan

Verify owner, checkout, branch, status, gate, disk and claims. Resume saved work. Only its owner edits the lane JSON on dev. NOW is generated.

Own through receipts. Return once (≤15 lines) on done or a real blocker, with decisions, evidence paths and excluded causes. Never poll (wait-cell and empty write_stdin too): wait once (≥5 min) or use the watcher with a measured timeout.

At 95% weekly start nothing. Only the worker nearest merge continues; others save by path, update cards and stop.

## Save and test

<!-- acp-covers:2026-12-15-1822 2026-12-15-2005 -->
Start ACCEPT at first prep, before the sweep. Focus via `sweep-run.mjs --dev`. Keys include all tracked files (tests read planning text). At landing reuse valid green proof on identical keys; run missing or mismatched parts for full coverage.

Balance with `sweep-plan.mjs`. On completion chain the next whole group under queue and guard. Report work, gaps and proven waits apart. The [second PC](../OLD-PC-SECOND-WORKER.md) takes exact-commit light work; verify its receipts. Fix setup or report the cause now.

<!-- acp-covers:2026-12-15-1533 -->
ACP edits on dev use `node scripts/codex-acp/acp-save.mjs -- <owned paths>` to commit on pass. Skip generated or unknown work. Flag over 30 min unsaved.

- Commit by path on a passing repro and changed-file tests. Later fixes separately. 30 min late is a miss.
- Review once. Original sets in test mode with test keys. Retry only a valid run's failed files. Redo sealed or offline sets.
- Use the [shared gate](SESSION-COORDINATION.md#heavy-run-admission). Parallel independent suites by peak and live guard. Builds and walks alone. Continue light work.
- Log command, exit and counts. Quote the first failure verbatim and link the full log. No secrets. Time heavy stages to find delays. No new fakes or hash archives. Pricing waits for step 8.

Log why and do free reversible work on our files or the approved test account. [Exceptions](COORDINATOR-START.md#owner-decisions).

## Testing a running app

1. Real app, network, sign-in, database, jobs, storage and providers. No private guards, seals, offline or loopback wrappers, address blocks or remaps, fake proxies or stubs.
2. Approved test account in test mode only. Read stored keys through the app. Pay only if free checks cannot answer. Test fixes first.
3. First verify the app responds, the job server lists all functions and a signed-in page shows real data.
4. Check every changed screen and desktop and phone captures. Fail broken content, controls or playback, console errors, HTTP 4xx/5xx and failed requests. Exempt only browser-canceled media range reads (keep them in the walk's request log) and designed unavailability notices; keep their evidence and verify the notice.
5. Dry-run early. Own ports and processes only. No private harness. Full sweep, quick `walk-build` (reuse unchanged app inputs), a real changed-screen `walk`, then profiled full `types`.
6. A safeguard must cost less than the worst loss it prevents. Use external tools. Never add test guards to the app during acceptance: they reopen passed checks and ship test code.
7. Read every paid provider balance before and after; keep each above <BALANCE_FLOOR_USD>. <CAP_USD> per check, <CAP_USD_RUN> per test output quote. One authorized action, no retry or restart. Stop on overrun. Report expected, then actual cost.

Keep your own local-app setup guide next to this card. When the local app shares real data, keep production-only scheduled jobs off on the local job server. Compare against one dev control with `compare-walk-control.mjs`; track dev matches apart. Fix lane and setup failures now. Retry a free flake once; research before a third try. Each new failure kind gets a rule and a check.

STEP ASIDE at 3 h, 3 walks or 70M tokens without a new green. Finish running jobs. One diagnosis; log the cause and the changed plan. Yield the gate to closer lanes.

## Heavy jobs and memory

Compare peaks with free RAM first. Log peaks. Stay responsive. Pause only own jobs; report missing GB and programs to free it in one line. Keep the guard on; after a stop free RAM or change the job. The main PC keeps 2 GiB free for exclusive walks and 4 GiB for builds and suites; tune by measurement. Check that [pauses](../workstreams/dev/HEAVY-PAUSES.json) resume after success, failure or stop.

## Order 19 lane catch-up

From main run `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Framework or record drift does not count for app sync. Merge code daily, before gates, on shared edits or >150 behind. Resolve conflicts. Honor protected notice and G1/G2. Each blocker needs a next step that can clear it. Fix or log deadline risks.

Log independent `reviewPassedAt` and lane `suitesPassedAt` (zoned ISO) on the full SHA. Record the coordinator’s `landingDecision` (solo/combined) and `candidateSha` that round; clear them when the SHA changes. [Combine clean compatible lanes and land today](COORDINATOR-START.md#order-19-landing-sequence) (<3 h). Only the coordinator lands.

Land finished features ON per the [release policy](COORDINATOR-START.md#release-policy). Log pending or failed checks and OFF reasons in the release checklist. No partial releases.
