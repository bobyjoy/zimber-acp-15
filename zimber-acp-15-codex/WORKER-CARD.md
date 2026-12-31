# Worker card

On local dev read this card and your charter once, then only deltas. [Index](TOPIC-INDEX.md). Skip archives.

## Own one plan

The plan is yours from start to join: build, repair, test and join it. Verify owner, checkout, branch, status, gate, disk and claims. Read the builder rules (`.claude/get-shit-done/references/builder-brief.md`) and the project's `.planning/BRIEF-RULES.md`. Resume saved work. Retire closed lanes fully merged into local dev.

One return (≤15 lines) on done or a real blocker. Read small files once and keep notes to avoid rereads; each call repeats the whole context. Finish the plan in one context and commit after every step. Hand off only above 300k tokens and with more than about 40 calls left, never before the first code commit because of size; where the window is smaller, compact. Save receipts, decisions, evidence paths and excluded causes. Never poll: every wait follows [one rule](TEST-RULES.md#waiting). Several findings: edit and record each before checking the next.

At 95% weekly only the worker nearest merge continues; others save by path, update cards and stop. Planned handback: no new plans after the cut-off; stop by the agreed time, logging full SHA, passes, next step and blockers.

## Save and test

Plans list test data, grants, access, cost and UI automation; verify access early. Match the plan's [test changes](TEST-RULES.md#correct-tests) to the diff and first failures; log and fix misses. Red then green on real code. Search every consumer. Real shapes, derived counts, cached scans. Measure under parallel load.

Start ACCEPT at first prep. Independent review of uncovered work. Prove fixes via `sweep-run.mjs --dev`, then freeze inputs. Exact keys by default.

Balance with `sweep-plan.mjs`; chain whole groups under the guard. Time work, gaps and waits. The [second PC](../OLD-PC-SECOND-WORKER.md) takes exact-commit light work; check its receipts and setup.

Run whole test groups before each commit; on dev every reader of a changed path, docs and knowledge files too. Save ACP edits via `node scripts/codex-acp/acp-save.mjs -- <owned paths>`. Skip generated or unknown work.

- Commit green paths now, later fixes separately. Flag over 30 min unsaved.
- Original sets in test mode with test keys. Retry only a valid run's failed files. Redo sealed or offline sets.
- Use the shared gate: nearest lane next, exclusive walks included. Parallel suites by guarded peak. Builds and walks alone.
- Log command, exit, counts and times. Quote the first failure verbatim and link the full log. No secrets, new fakes or hash archives. Pricing waits for step 8.
- Base-version tests in a throwaway worktree, never a stash. A mutant's run label names its expected red ([details](TEST-RULES.md#base-runs-mutants-and-ai-path)).
- A small direct run starts through `node scripts/codex-acp/light-run.mjs [--need-gb=3] -- COMMAND`, the changed-files type check through `light-types.mjs --base=REF --label=NAME`, never the heavy queue. Exit 75 (not started) and 77 (gave way to the queue) are neither green nor red: run it again unchanged. Exit 70 from the gate means the command never proved that it ran: keep the receipt, look at the test counts, run it again.
- Your own list of test files: `node scripts/codex-acp/stored-copies.mjs --files LIST.txt --label NAME` (one gate job per config, at most 12 files). More is refused: return the rest as "Owed to the round:"; only the worker that joins the plans adds `--round`. Never a bash script around the test runner: the gate refuses it.

Log reasons. Flag [owner blockers](COORDINATOR-START.md#owner-decisions) now and in the lane's `question` with ID, advice, deadline, impact and parallel work. Only the coordinator routes packets.

## Testing a running app

1. Real app, network, sign-in, database, jobs, storage and providers. No private guards, seals, offline or loopback wrappers, address remaps, fake proxies or stubs.
2. Approved test account in test mode; stored keys through the app. Prove fixes first. Pay only without free proof. Drive the browser walk yourself.
3. Verify the app responds, the job server lists all functions and a signed-in page shows real data. Test a result checker on good and bad samples before a one-time run.
4. Capture desktop and phone. Fail broken UI, controls or playback, console errors, HTTP 4xx/5xx and failed requests. Exempt only logged browser-canceled media range reads and designed unavailability notices (keep evidence, verify the notice).
5. Trace the code path before assertions. Dry-run early. Own ports and processes only. No private harness. Full coverage, slowest group last; quick `walk-build`, signed-in `walk`, profiled full `types`.
6. [Self-check](TEST-RULES.md#free-evidence-retry) free evidence-only retries on test copies; paid, production or hard-to-undo steps need independent review. Safeguards cost less than the loss they prevent; none in app code.
7. A merge blocker may run even over <CAP_USD> per check. <CAP_USD_RUN> per regression run quote. No balance floor. One minimal paid test at a time across lanes; one approval, one use. Never repeat a failure unchanged. Log quote, cost and both balances for the morning.
8. A live check of the app's own AI names its [AI path](TEST-RULES.md#base-runs-mutants-and-ai-path): the developing agent's own CLI model before the final test; the app's production AI for the final test and for any check that judges the app's AI agent.

Keep your local-app setup guide next to this card. If the local app shares real data, keep production-only scheduled jobs off locally. Compare against one dev control with `compare-walk-control.mjs`. Fix lane and setup failures now. A dev match goes to its author now, or the coordinator next. Retry a free flake once; research before a third try. Each new failure kind gets a rule and a check.

STEP ASIDE at 3 h, 3 walks or 70M tokens without a new green. Finish running jobs. Diagnose once; log the cause and the plan. Yield.

## Heavy jobs and memory

Pin the gate before queueing (`gate-slot.sh` snapshots itself). Log the job ID. Diagnose a LOST job before any retry. Withdrawn or refused = waiting only; a refused start leaves the receipt incomplete, so keep its valid passes and rerun the same selection normally once the cause is fixed (no forced fresh run unless evidence is invalid). Classify a failed, refused or stopped run when its exit arrives; two refusals of the same class end those inputs. Walks count from admission. No resubmit, recovery included, while a coordinator hold stands ([lane cards](TEST-RULES.md#lane-cards)).

Admit at measured peak (+10% if stopped) plus reserve; stop below the reserve, 4 GiB by default. Signed-in walks and full type checks of `ACP_SOLO_LANES` lanes run alone with 2 GiB; their whole slowest suite and walk build run alone, with 2 GiB only if 4 won't fit. Pause only own jobs. Verify [pauses](../workstreams/dev/HEAVY-PAUSES.json) resume.

## Order 19 lane catch-up

From main run `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Framework or record drift does not count for app sync. Merge code daily (cheap checks only), on shared edits or >150 behind, and once more at the landing turn before the gates. Resolve conflicts. Honor protected notice and G1/G2.

After a [dev merge](TEST-RULES.md#catch-up) keep passes only for unchanged reads. Rerun affected and conflict groups, build and types. Stale or unbounded means full.

Only its owner edits the lane JSON: scope, step, proof and remaining checks in `beforeLanding` or `beforeRelease` ([which goes where](TEST-RULES.md#landing-and-release)). Per full SHA renew `reviewPassedAt`, `suitesPassedAt` (zoned ISO, read from the event), `landingDecision` and `candidateSha` that round, with `reviewPassedSha` and `suitesPassedSha` (a pass counts for that SHA only); keep proof age. Land within 2 h or log `landingBlocker` (check, owner, at). Only the coordinator lands. Card rules: [lane cards](TEST-RULES.md#lane-cards).

Land finished features ON per the [release policy](COORDINATOR-START.md#release-policy). Log failures and OFF reasons. Walk after the service is proven.
