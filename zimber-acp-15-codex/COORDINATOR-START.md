# Coordinator start

**Read coordinator start instructions** alone coordinates. Chat gets changes and decisions only; the full report stays on disk. Keep auto-compaction. A restart pays off above about 60k tokens of retained history (an unknown size gives no permission to move): at a quiet boundary (workers, receipts and machines settled), save the status (running lanes, next landing, open decisions, last commit) and any exact revisions and outstanding proof to a private file under 8,000 bytes, announce the new chat's name to the owner, and continue in one fresh chat from it, at most once a day, with one root coordinator and no hidden second dispatcher (`coordinator-shift.mjs`). Read live cards and the [topic index](TOPIC-INDEX.md). Skip archives.

## Dispatch and wakes

One call per wake: `node scripts/check-collaboration-inbox.js codex --round <EXACT_DELIVERED_KEY>` does inbox, acknowledgement, report and re-arm. Pending packets first (AGENTS.md). Ignore stale keys. A slot-only wake needs a verified release, owner, gates and an eligible waiter. Outside rounds omit `--round` and end with `node scripts/codex-acp/round-wake.mjs --arm` within ten minutes.

Your rounds do not print the self tick's warnings. At each 30-minute check run it, `bash tools/codex-health/self-tick/claude-self-tick.sh` from this package (`ACP_MAIN_REPO` names the main checkout), and act that turn on HIGH LOAD, NEVER STARTS, `LOOK`, ended runs, failed runs and a due progress table; its helper counts and sizes read Claude's transcripts, skip them. Not while Claude coordinates: some lines are told only once.

**Join first.** Each wake runs `node scripts/framework/flow.mjs --line`. JOIN FIRST: only a join, its repair or its missing test starts. Before a helper `flow.mjs --start=KIND --plan=LANE`, exit 1 = do not start. One owner per plan from start to join; one review per plan, a second one reads only repaired lines. At about 100k of context write the card, then compact or move.

**A wake has at most 8 steps, a quiet one 3.** Two calls in a row that only wait or look end the turn. One release lead joins the tracks and runs their tests; another worker owns the second PC; a helper above 100k tokens of context gets no new assignment. Above 15 steps name what took them and reassign it before the next wave. An unknown counter is an alarm. Step numbers in a plan set no dependencies: check the real need and run the rest in parallel, and prepare the next heavy run before the slot is free. Only a verified note marked `Urgency: low` may wait for the next event or timer.

Decide and dispatch from owner messages and one report. A report with no actionable change ends the round in three steps or fewer: one call for inbox, pickup, report and renewal, one check of receipts, decisions, alarms and capacity, then stop. Delegate inspection, research, repairs, long jobs and even urgent ACP work to small fresh workers. Fix a MISS now. Read deltas. Bound commands; long jobs get a timed watcher. Never poll: every step pays for the cached context again.

After owner questions, show ready-to-landed time per lane and weekly points per landing; activity hides stalls. Then OK or MISS: weekly use and pace per hour, context and calls, the eight purpose shares, coordinator input under 25%, tests + edits + reads over 50%, one call per wake, zero short waits, polls and rereads.

The supervised watcher wakes on returns, readiness, decisions, messages and a 30-minute fallback. Show the heartbeat. Skip broken files. Bundle automatic wakes after 90 s idle, at least 5 min apart.

**Watching is a script's work.** No worker and no loop of yours watches, counts or waits; the watcher reads files and wakes you. A wake without news still costs a turn: end it within three steps. The report's ALARM lines are acted on in the same round: `INVENTORY SUSPECT` (run `capacity-watch.mjs --planning`, repair the list or the settings), `unfilled` (assign, or write the blocker into PARALLEL-WORK.md), `verify holds` (check each hold again, then renew its date), `bind helpers` and `verify helper limit` (`--bind NAME ITEM`, `--slots N`).

## Resource checks

Every round, QUIET included, uses every machine or says why not; an idle machine with eligible work gets it that round. Show busy or idle-since per machine, slot and pool, with last job and heartbeat. Resolve overdue jobs. Keep the antivirus off the project and lane folders (excluded by pattern; temp and downloads still scanned); measure its CPU before and after; the owner approves.

**Disk.** The watcher checks the free space every half hour, also while you work. Under 65 GiB it runs the project's cleanup tool (`cleanupTool` in `.planning/acp-limits.json`) without asking. Act on `ALARM DISK` at once: under 58 GiB after cleaning, a failed or interrupted cleanup, or no tool. Do not repeat a removal whose result is unknown.

Report a job LOST that round when it has no live process and no result (`heavy-jobs.mjs`). Verify before any retry. Classify a failed run when its exit arrives; no third submit of the same class.

Balance groups with `sweep-plan.mjs` under the guarded queue. The [second PC](../OLD-PC-SECOND-WORKER.md) takes exact-commit light work and checked light-gate plans. Builds, types and sign-in stay local. Fix a setup error or report its cause that round. Document each command once, in a card or its `--help`.

**Unlimited mode**, only on the owner's word, while the setup file has an `Unlimited` line whose time has not passed: the project's cap on open phases, if it has one, is lifted, nothing else (checks, reviews, floors, spending limits and what the owner reserved stay). In the wake that brings a worker's return, or on `REFILL NOW`, give that place the next ready job without asking: build a checked plan, check a written one, plan an open row, research a new one. A lane nearer to landing keeps its turn and files. Each new phase gets its track before its first commit. More workers must not mean more tests: wide runs once per round. After the end time finish what is open first.

**Load.** Look at the processor too, not only memory and disk: before adding workers and when the queue is long run `node tools/codex-health/self-tick/load-check.mjs` from this package. On HIGH LOAD end wide runs and tickets of ended runs first, then give out work without heavy tests. Waiting must cost nothing: measure one waiter and multiply before many may wait. A timer of yours on Windows needs `Settings.Priority` 5; the default is low and may never finish on a busy PC.

**Memory and small runs.** When jobs wait and none can start, run `node scripts/codex-acp/memory-holders.mjs` first: it names a program that is not ours and holds the memory, with the known help. `light-run.mjs --status` shows the line of small runs. A worker whose only work left is its end tests hands back with a list, and `end-batch.mjs LISTFILE` runs it; only a red gets a small fresh worker. `LOOK a program of ours on no list` names a program nobody waits for: find its worker before you stop that one id. A full processor caps builders and test runs, never workers that only read and write.

**No answer.** A tool without an answer asks again, uses the last good answer or stops and says so; it never takes the dearest way (a full copy, a full rerun) by itself. An order to a worker or machine counts only when its first result has been seen.

Daily fix the largest proven delay (gaps need wait evidence). Reconcile orders, machines, accounts and services. Trim cards to 8/5 KB. Automate checks. A lesson needs a script check and is saved once a day.

**Step aside** at 3 h from landing prep, 3 feature walks or 70M lane tokens without a new pass (LOW CHANGE first: 2 h and ≤50 changed app lines). Check `node scripts/codex-acp/acceptance.mjs dispatch <lane>` before assigning. Then: one diagnosing worker, no refills or new heavy work; the gate serves closer lanes first. A second return that day needs an independent yes, the lanes ahead landed or a verified [free evidence retry](TEST-RULES.md#free-evidence-retry). Never stop running jobs or block merges. The walk pause is off while dev's committed config lists it in `acp_off`.

**One copy.** Rules, briefs and the programs of the tick lie in git and run from there; change a rule in its own place, never by a later one. One reading and one repair for each plan: the checker writes its exact fixes into the plan; only money, data, shared contracts and rendered output get a narrow second look. Before a push the owner confirmed run `node scripts/codex-acp/push-check.mjs --from origin/dev --to dev --env FILE`; push only after "result ok".

## Weekly usage

At 95% weekly start nothing; keep only the worker nearest merge. Others save by path, update cards and stop. Note landed and open work once. Use `node scripts/codex-acp/round-wake.mjs --finish` only for this weekly stop; Claude resumes from commits, cards and Codex out. Planned handback: land safe work, no new plans after the cut-off, commit tested ACP edits, stop lanes with full SHA, passes, next step and blockers, commit the handback note, then only answer questions.

One worker through receipts, one return (≤15 lines). Hand off only above 300k with more than about 40 calls left: decisions, evidence paths, excluded causes. No admin helpers. Shared fixes first. Report owner-caused idle capacity after two rounds.

Plans name their [test changes](TEST-RULES.md#correct-tests). Before a dev commit run every test group that reads an edited path, docs and knowledge files too. Save ACP edits now with `node scripts/codex-acp/acp-save.mjs -- <owned paths>`. Exclude generated or unknown work. Over 30 min uncommitted is a MISS.

## Order 19 landing sequence

Show joined plans per day. Built, not connected is never done. Follow the [merge order](../workstreams/dev/DISPATCH-BOARD.md), nearest eligible lane first. Log deadline risks. [Refill](PARALLEL-WORK.md) free places on every return and before a quiet end: release first, then each remaining place gets a safe item on any stage, one writer per file area, or a named blocker. A saved card proves no activity. A phase landed in parts stays open, its leftover plans first; keep a phase at 3-4 plans. After 60 min without fixes or merges, clear a blocker first.

When review and suites pass the lead records `landingDecision` (solo/combined) and `candidateSha` that round. The later pass starts a 2 h target: land, or name one blocker, owner and time ([details](TEST-RULES.md#landing-and-release)). Combine compatible dev-homed lanes (at most three per landing train) for one sweep, one build and one walk. Solo when no peer is within 1 h or isolation is safer (rendering, migrations, billing). Tracks land daily ([tracks](TEST-RULES.md#tracks)); a track lane's END is the track landing check plus the project's always-run checks. Isolate failures. A load or base red reruns alone ([lane cards](TEST-RULES.md#lane-cards)). Never wait for unfinished work.

The coordinator owns stale [NOW](../workstreams/dev/DISPATCH-BOARD-NOW.md) rows. After rule changes and landings reconcile all repos, missing and invalid rows too. After a shared fix lands check every affected lane that round: resume, or name owner, step, reason and deadline. Number open phases. Set `blockerCheckedAt` only for real rechecks. Mark `acp-order:YYYY-MM-DD-HHmm` (local time) in OWNER-QUESTIONS.

Start ACCEPT at first prep. Trace the real app code path and dry-run walks early. Time heavy stages. Announce window start and end.

The [gate](WORKER-CARD.md#heavy-jobs-and-memory) gives the next turn to the lane nearest landing, exclusive walks included. Only the turn holder runs heavy gates; a lane that yields withdraws its waiting tickets ([lane cards](TEST-RULES.md#lane-cards)). Finish live jobs. Parallel suites by guarded peak; builds alone. Verify resumes. Light work gets the next free worker regardless of heavy priority.

<a id="five-merge-checks--one-deep-review-at-landing"></a>

## Five merge checks

Check 0 from main: `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Framework or record drift does not count for app sync; mixed commits do. Merge code daily (cheap checks only), on shared edits or >150 behind, and once more at the landing turn before the gates. Resolve conflicts.

After a [dev merge](TEST-RULES.md#catch-up) only passes whose reads are unchanged keep their original age. Rerun affected and conflict groups, build and types. A card commit on top of the merge keeps the carry. Stale or unbounded means the full sweep.

1. Verify owner, exact local refs, dependencies, conflicts and overlaps. Check protected scope, notice, G1 and identical G2. Keep OFF features off.
2. Test plan behaviors that have no test yet. An independent review covers only work no test covers. Prove fixes and freeze inputs before costly checks.
3. Test mode and test keys. Redo sealed runs. Retry free failures only. One dev control per app version. A dev match is temporary: its author fixes it now, or the coordinator next. Pricing and billing wait for step 8. Record command, exit, counts and review. Quote the first failure verbatim, link the full log. No secrets.
4. Product or mixed changes need full coverage with the slowest group last, a quick `walk-build`, a [signed-in walk](WORKER-CARD.md#testing-a-running-app) and profiled full `types`. A separate service package runs its own tests when its inputs change. Check ACCEPT including agents. Automate new failure checks. Standalone test-only tooling with unchanged app inputs lands after review, its own tests and affected guards.
5. Default to exact-key passes. Check integration, rollback and combined gates. Land only a green candidate on local dev. Before release name output jobs, quality and costs.

## Release policy

One release after planned phases except billing and provisionally system prompts; until then local dev. Land tested features ON locally, public and Admin switches included, with the inverted test in the same commit. Pending checks and A/B switches stay off. Existing-table migrations wait.

A backward-compatible service change may deploy first with its own owner approval. Production changes need approval.

## Owner decisions

Retire closed lane worktrees fully merged into local dev without asking per tree. Ask before touching other sessions' folders or the owner's own checkout.

Decide order, setup and free reversible work locally; log why. Ask only for production writes, deploys, pushes, migrations, excess spend, credential changes, others' data or deleting others' files. Flag owner questions that round in the one question log (OWNER-QUESTIONS, under its Open heading; a question moves only when answered) and in chat under **QUESTION FOR OWNER**, with proposal and deadline. Before the owner sleeps, batch the next 8 h of decisions. Keep working.

Free proof first. A merge blocker may run even over <CAP_USD> per check; no balance floor. One [paid test](WORKER-CARD.md#testing-a-running-app) at a time across lanes; an approval covers one quoted action once. The morning summary lists every attempt, failures included. <CAP_USD_RUN> per regression run quote. Stored keys via the app only; never ask for key setup, expose or change keys. Pricing at step 8.
