# ACP for Codex

## 2026-12-31 — Zimber ACP 16.13 (source 1.11.2-acp.74-codex)

The source moves from 1.11.2-acp.73-codex to 1.11.2-acp.74-codex, after its own changes of four days were read against the records.

- **Joins first** (`flow.mjs` in the Claude half, PARALLEL-WORK.md, COORDINATOR-START.md). The report shows joins in 24 hours and the finished branches that
  wait. After 3 hours without a join only a join, its repair or its missing test starts. No target number of helpers any more.
- **One owner per plan, no helper without a new fact.** Before each start `flow.mjs --start=KIND --plan=LANE`.
- **Built, not connected** (`connected.mjs`). New code that no entry point reaches is named, and stays open in the plan tracker.
- **Lost jobs close themselves** (`heavy-jobs.mjs`). The report says once which jobs it closed. A running or unknown process keeps its record.
- **Lessons** (`LESSONS.md`, `acp-save.mjs`). One short page, one save a day, each line with its test. The old list is `LESSONS-LIBRARY.md`.
- **Smaller**: a lane whose reservation waits in the gate counts for the plan it names; `order-status.mjs` watches the size of LESSONS.md.
- **Not taken over**: the source's half-hour windows, scores and lesson signals (deleted there), its repair of missed pickups (bound to its own watcher runtime), its lists of parked
  proofs and historical tails (they name its own branches) and its retirement tool (bound to its folders).

## 2026-12-29 — Zimber ACP 16.12 (source 1.11.2-acp.73-codex)

The source moves from 1.11.2-acp.70-codex to 1.11.2-acp.73-codex.

- **Free places are filled from a live list** (PARALLEL-WORK.md, `parallel-work.mjs`, `plan-inventory.mjs`; source .73). The old planning gate was a
  file filled by hand. It had expired, and 72 reports in a row said there was no work. Now every report reads the plan files on the local
  branches, the rows of PARALLEL-WORK.md and the live helpers, and names the next item for each free place: release first, then all stages, one
  writer per file area. An empty list beside unfinished work, a proposal nobody followed and a hold older than a day are alarms.
- **Working and paused are two things.** A saved progress card proves saved work only. The report and `owner-report.mjs` count a plan as worked on
  when a named helper made a model call in the last ten minutes; everything else with a card is paused, with its reason.
- **`capacity-watch.mjs`**: `--slots N` records the helper ceiling of this session, `--bind NAME ITEM` names a helper's item, `--planning` prints the
  whole list with reasons, `--omitted` the old branches it left out. The hand-filled `.deploy-temp/planning-gate.json` is read by nothing any more.
- **An empty run is no pass** (.71). A waiting job could end with zero without its command ever starting, and was counted as green. Now a pass needs
  the ticket's own proof: admitted, a child process, times in order. Without it the run is failed with exit 70. Older receipts are checked again
  when they are read.
- **The disk is cleaned by the watcher** (.72). Every half hour, also during a long turn, `round-wake.mjs` looks at the free space and under 65 GiB
  starts the cleanup tool of the project. The report shows one DISK line; under 58 GiB after cleaning, or when the tool fails, it is an alarm.
- **Smaller**: a lane whose branch is gone makes the delivery count "partial" instead of unknown; the heartbeat of the watcher is judged at the
  moment its process was checked; `landing-carry.mjs` takes `text`, files a package's tests read as plain text.
- **Repairs of this package**: `round-lanes.mjs` finds the framework scripts in this package's folders too, so `round-report.test.mjs` and
  `round-wake.test.mjs` run from here. `acp-save.mjs` takes the names of long test suites from `ACP_LONG_SUITES`.
- **Not taken over**: the source project's own release tables in the owner report (its plan table here gained the columns "Working now", "Paused"
  and "No plan yet"), and its cleanup tool, which is bound to its folders: name your own in `cleanupTool`.
- **Not there yet**: a script that holds back every quiet wake before it reaches the coordinator. Only the half-hour safety wake can be skipped
  today; any other wake without news still costs a short turn. The source project plans the rest.

## 2026-12-27 — Zimber ACP 16.11 (source 1.11.2-acp.70-codex)

The source moves from 1.11.2-acp.67-codex to 1.11.2-acp.70-codex.

- **Short wakes** (COORDINATOR-START.md): at most 8 steps on an event, 3 when quiet; one release lead reviews, joins and tests. Measured: from 50 steps
  and 9.4M input a wake to 6 to 7 steps and 1.0 to 1.4M; the coordinator's share from 39% to 18% and 11%.
- **The round report** shows completed wake steps, their recent median, input per step and use per hour, and gives an ALARM on expensive or unknown values.
  It reads a bounded end of a long log instead of giving up on it.
- **Free heavy slot**: the report compares zero locks with the last recorded finish and the next eligible run.
- **Lane counts** run in up to three workers within one time limit (`round-lanes.mjs`); a lane that is not confirmed stays UNKNOWN.
- **Coordinator shift** sets proven, landed lane records apart from unresolved ones, so old cards no longer block it in silence.
- **Notes** marked `Urgency: low` are bundled with the next pickup; everything else still wakes at once.
- **Repair of this package**: the wake counter held a placeholder where the project folder belongs, so it did not know its own calls by full path. It takes
  any folder now. It also needs the `typescript` package in the project (README.md); without it the counters are too low.
- Not taken over: the owner report in the source project's own release tables.

## 2026-12-27 — Zimber ACP 16.10 (source 1.11.2-acp.67-codex)

The source moves from 1.11.2-acp.65-codex to 1.11.2-acp.67-codex.

- **Waiting is one rule** (TEST-RULES.md, Waiting). Before, one card asked for waits of at least five minutes and another tool for 170 s. Measured
  in Codex's own records: the cache holds after gaps of up to 30 minutes, so few long waits are right. `wait-run.mjs` takes several `--file`.
- **The self tick.** Rounds do not print its warnings (full processor, a job that can never start, a program on no list, failed runs): the
  coordinator runs it at each 30-minute check (COORDINATOR-START.md).
- **Workers** read the builder rules and the project's brief rules (WORKER-CARD.md).
- **At a handover** the coordinator reads the project's current state and roadmap first (AGENTS.md).
- `NEVER STARTS` is a wake word (tick-wake-rules.json).
- The hook that guards waits is for Claude Code helpers only; Codex needs none.

## 2026-12-26 — Zimber ACP 16.9 (source 1.11.2-acp.65-codex)

The source moves from 1.11.2-acp.60-codex to 1.11.2-acp.65-codex.

- **Before a landing list** `pretest-list.mjs` also names the tests that hold stored values (`--pins`, `--reds`) and sees files that a config
  adds with `.push()` (TEST-RULES.md).
- **Landing.** `landing-carry.mjs` carries single files for more shapes of Vitest configs; a group that never started runs once more in the
  same run and waits behind a job that excludes it (`--wait-until`).
- **A job that can never start** is named (`NEVER STARTS: ...; way out: ...`): take the way out it names.
- **Counting.** A plan in `"closed"` of OWNER-REPORT.json counts nowhere; one summary for several plans counts for each.

## 2026-12-25 — Zimber ACP 16.8 (source 1.11.2-acp.60-codex)

The source moves from 1.11.2-acp.53-codex to 1.11.2-acp.60-codex.

- **Size.** A worker finishes in one context and hands off only above 300k tokens with more than about 40 calls left (before: near 120k).
  WORKER-CARD.md, COORDINATOR-START.md; the monitor's alarm moved to the same number.
- **Landing.** `landing-carry.mjs` keeps the greens of test files whose inputs did not change and runs three groups at once (TEST-RULES.md).
  It also records what each test file really opened (`landing-reads.mjs`, `read-recorder.cjs`): a repair runs only the files whose real reads
  changed. Off: `LANDING_READS=off`.
- **One copy in git** of rules and tick programs, and `push-check.mjs` before a push (COORDINATOR-START.md, One copy).
- **A wrong result** is also looked for in the full prompt that was sent (TEST-RULES.md).
- **Ended runs** in a scratch folder wait while their worker works there; `LEFT_RUNS_HOME` is for a try-out of `left-runs.cjs`.
- **Programs nobody waits for** are named: `stray-programs.mjs`, printed by `memory-holders.mjs`.
- **Joins.** `repin-join.mjs` leaves ids that record history and names stored values that stayed old (`--left=REF`).
- **Small runs** get less of the processor than others; a check with a real time limit takes `--timed`.
- One reading and one repair for each plan; no fact about an outside model in code (TEST-RULES.md).
- Known and harmless: `gate-queue.test.sh` case q9 prints an ENOENT line of `.gate.running.json` at times; its exit codes are right.

## 2026-12-24 — Zimber ACP 16.7 (source 1.11.2-acp.53-codex)

The source moves from 1.11.2-acp.50-codex to 1.11.2-acp.53-codex.

- **Joins.** `repin-join.mjs` takes stored file ids anew after a join (TEST-RULES.md, Joins).
- **Ended runs are told once.** `left-runs.cjs` is now in `scripts/codex-acp/`.
- **New tools.** `big-jobs.mjs` (which kind of job made the others wait), `pretest-list.mjs` (an early test run on a second computer).
- **Gates.** A walk that buys nothing (`--free-look`) shares the computer; a job that draws pages waits for a free processor.
- Left out of the package: the source's track tools and its carry of earlier test results.

## 2026-12-24 — Zimber ACP 16.6 (source 1.11.2-acp.50-codex)

The source moves from 1.11.2-acp.44-codex to 1.11.2-acp.50-codex.

- **Small runs have their own line.** `light-run.mjs` and `light-types.mjs` run short tests and the changed-files type check beside
  the heavy queue. Exit 75 = not started, 77 = gave way to the queue: neither is green or red (WORKER-CARD.md).
- **A run without its worker.** `light-run.mjs --leave=PATH.log` returns at once; the run writes PATH.log and PATH.log.exit. The worker
  commits, names the path on its card and hands back; the coordinator reads the result when the run has ended.
- **End runs.** `end-batch.mjs` runs a worker's end tests from a list, so no worker waits for them.
- **Memory holders.** `memory-holders.mjs` names a program that holds the memory the queue needs.
- **Progress table.** `owner-report.mjs` counts plans per track from the files on the branches.
- **Gate** (shared with the Claude half): waiting tickets cost nothing (one program waits for all), an app build in steps keeps its turn, a run that never started is never green, a job is booked by
  the real memory of its programs.
- **Passes carry their SHA.** A review or suites time counts only with `reviewPassedSha` or `suitesPassedSha`.
- **One check at the landing** (TEST-RULES.md, Tracks): a joined round that is next for the landing takes no track check of its own.

## 2026-12-23 — Zimber ACP 16.5 (source 1.11.2-acp.44-codex)

The source moves from 1.11.2-acp.36-codex to 1.11.2-acp.44-codex.

- **Stored copies.** `stored-copies.mjs` runs the tests whose stored hash, size or count a change may have made out of date;
  `--files LIST` runs your own list of test files, one measured gate job per config. Eval sets run in their free scripted mode,
  and a group in which no test ran is no pass. A stopped run takes its waiting jobs out of the queue.
- **Gate** (shared with the Claude half): a briefly held shared file no longer ends a job; a job beside running jobs counts only
  what they may still take; a bash script around a test runner is refused.
- **Checker can speak** (`checker/`): every finding carries a cost, the queue has its own measures, the check runs hourly and
  writes one line a day.
- **Checker under full load** (`checker/`). Every read gets 60 s and one retry; what still fails is listed as "not measured this
  hour" and the check goes on, only the question who coordinates stays strict. The model call may take 300 s. The daily line says when
  the review did not verify a finding. New settings: `holdNotesUntil`, `queueIdleUnsent`, `secondPcHeartbeat`, `secondPcLineLabel`. The
  setup raises the timer's priority, which Windows makes low.
- **Wide tests run once.** `stored-copies.mjs` refuses more than 12 test files (`planTestFiles`) without `--round`; a worker returns the
  rest as "Owed to the round:" and the merge worker runs them on the joined code (TEST-RULES.md rule 11, WORKER-CARD.md).
- **Unlimited mode, load and fallbacks** (COORDINATOR-START.md): refill every freed worker in the same wake while the owner has lifted the
  phase cap; measure the processor before adding workers; a tool without an answer never takes the dearest way.
- **Bounded reads** (`sweep-readers.mjs`): a few proven files no longer make whole test groups run again.

Does not apply to Codex, and why:
- the context guard hook: Codex's hook input carries no agent id, so a helper cannot be told apart from the main session;
- running only the red files again after a failed merge: that lives in the track tools, which are not in this package;
- the LOW LOAD line: it counts Claude's helper files. Codex reads free workers from its round report and the `REFILL NOW` wake;
- the two audit meters (`storedCopyShare`, `idleQueueShare`): they belong to the Claude half's audit.

Next, not in this release: cheap waiting in the shared queue (acp.45).

## 2026-12-23 — Zimber ACP 16.4 (source 1.11.2-acp.36-codex)

The source moves from 1.11.2-acp.35-codex to 1.11.2-acp.36-codex.

- **Codex-side checker** (new folder `checker/`). Codex watches the Claude side on a half-hour timer. One script measures; a
  model is called only when a finding clears the major-issue rule. Project values are in `settings.json`. Saves: no model tokens
  on a quiet check.
- **A stale weekly-usage sample no longer stops the watcher** (`weekly-usage.mjs`, `round-events.mjs`). A reading of a window that
  has ended is not a limit, and an old cached sample logged after the rollover does not stop again. This had kept one
  coordinator idle for a whole night.
- **Stricter reach for test reuse** (`sweep-readers.mjs`): a strict mode counts a child process anywhere in a test's imports.
- **Jobs a second PC sent long ago** are no longer counted as running. The wake rule for an idle second PC now matches the line the capacity watch prints.
- As a monitor, send only major issues, each with its measured cost; the coordinator decides after checking the facts and
  declines by default.
- Rules in words, tools not included: the landing runs only tests whose inputs changed; dead gate receipts no longer block;
  refusals name the next step; heavy jobs can wait for memory; an unanswered git call is asked again instead of read as "no";
  cost is judged by waste and by size, not per plan.

## 2026-12-21 — Zimber ACP 16.3 (source 1.11.2-acp.35-codex)

Two token loops fixed, one new tool set. The source moves from 1.11.2-acp.34-codex to 1.11.2-acp.35-codex.

- **A false "WAKE NOT ARMED / missing heartbeat" line.** The round report read the watcher's state file through the card
  reader, which stops at 16 KiB. Once the file held many cursors (a healthy watcher can pass 16 KiB) the report saw a half
  file and printed a false alarm line every round, and every round investigated it. The wake reader now accepts the same
  64 KiB as the writer (`round-wake.mjs`, `watch-receipt.mjs`). A false alarm that cannot be seen costs nothing; one that
  repeats costs a round each time.
- **Timed safety rounds that did full work.** The 30-minute safety wake now asks first: before a safety-only round,
  `round-wake.mjs` runs `tick-watch.mjs --once` on the round report with the wake rules in `tick-wake-rules.json` (in this
  package at the root of the Codex half; copy it to `.planning/codex/`). Only a quiet result may skip the model turn. The
  rules wake on owner questions, lost, orphaned or unverified heavy jobs, resume alerts, "NO NEW WORK", delivery, track and
  unknown alarms, open capacity decisions, load with an idle second PC, a refill-now context line, "land now", new conflicts,
  unresolved inbox bindings and failed checks. An unchanged alarm wakes again every second check; with 60 minutes or less
  left on the lease every eligible timer wakes. Handbacks, decisions, inbox, urgent rounds, slot handoffs and a last aborted
  turn bypass the check; a pending check is saved before it starts so a crash cannot consume an alarm. Removing
  `tick-wake-rules.json` makes every timer wake the coordinator. After re-arming on this version, read the first completed
  safety block in the tick-watch log from its run header to the report and compare the decision with the rules.
- **Quieter round reports** (`round-chat.mjs`, `round-publish.mjs`, tests added). The full report is saved verbatim on disk
  (`.deploy-temp/round-reports/<time>.txt`); the chat gets the path, new or changed facts and the decisions that still need
  action. A new, changed or returning warning shows at once; an unchanged warning repeats after 45 minutes from its last
  display, and a quiet observation never postpones that. Clocks, counters and idle rosters stay in the file. If the last
  comparison is missing or corrupt the current facts show again.
- **One visible coordinator** (`coordinator-shift.mjs`, tests added; `check-collaboration-inbox.js codex --shift-status`).
  A restart above about 60k tokens of retained history warrants a short checkpoint; an unknown size gives no permission to
  move. At a quiet boundary (all workers and receipts settled, machines verified, no second-PC job active) the root writes a
  private card of under 8,000 bytes (owner orders, work and receipts, next, blockers), runs `--prepare`, announces the new
  chat's name, and the new chat uses `--accept CODE` after checking the inbox; ownership is confirmed before the new root arms
  once by the normal path. At most one move per day (the day boundary is UTC plus `ACP_DAY_OFFSET_HOURS`, default 3).
- **Rules carried in words** (the source's long guide and flow note are not in this package):
  a quiet round takes at most three steps (one call for inbox, pickup, report and renewal; one check of receipts,
  decisions, alarms, capacity and handoffs; then end); every model call pays for the whole conversation again, so batch
  decisions, keep jobs and their results with one worker, read small files once, hand off with notes before the context
  grows, document commands once in a card or `--help` and let completion events replace polling; judge savings by
  comparable first runs, with queue time and reused rows counted apart.
- **Source track tools, not in this package** (as in 16.0): a track check selects tests by their actual readers, including raw
  reads and helper readers, and a named test configuration runs whole; only a clean passing receipt proves a row, and a
  whole pass at the same revision covers a narrowed selection; each row waits for gate admission up to 45 minutes (an
  explicit earlier `--wait-until` caps it), a refused start leaves the receipt incomplete and valid passes are kept for a
  normal rerun, and after two matching refusals the setup changes and the change is written down.
- **Typed turns stay short too** (flow note, not in this package): answer a short owner question at once and keep it apart from running work;
  a longer investigation or edit goes to one fresh worker with the scope, evidence, remaining gates and expected result,
  while the coordinator keeps inbox handling, decisions and landing; a continued helper carries its old context, so near 120k
  hand over by a short card and release the old owner before another worker resumes; never duplicate a running job. Compare
  completed typed turns and wakes separately, count only increases in cumulative usage, check a worker's start and resume
  size, and review ordinary typed turns above ten steps for avoidable work.
- Cards: the coordinator and worker cards gain the three-step quiet round, one report in chat with the rest on disk, the
  restart rule above, "document each command once", reading small files once with notes and a hand-off near 120k, and the
  refused-start rule.

## 2026-12-21 — Zimber ACP 16.2 (source 1.11.2-acp.34-codex)

Tools and rule text (1.11.2-acp.30-codex to 1.11.2-acp.34-codex). For Codex first of all: `scripts/codex-acp/status.mjs` works
again; it reads `.planning/codex/VERSION` (in this package the package version, with this entry naming the source version)
and refuses when the Codex edition is behind the Claude line. Also: lane-admission takes a full branch name and refuses an
ambiguous lane id; the gate backfills one measured suite beside the jobs a head waits for (`ACP_GATE_BACKFILL=0` switches it
off) and gives no-script configs, package suites and node:test rows their own keys; the changed-files types keep their light
gate key; `check-sizes.mjs --added` (standard-brief rule 19: evidence never into git); `tick-watch.mjs` and the coordinator
card; planners stop at about 120k tokens; one review per feature at its ship plan; standard-brief rules 12, 16 and 18. The
source's Codex guide (not in this package) adds a fresh Codex thread each day from the coordinator card and keeps the 30-minute safety
wake. In the source project's track tools (not in this package; WHATS-NEW-IN-16.md, 16.2): the weight refusal at landing, the scratch
prune, and --sync skipping a track that has the home branch's tree.

## 2026-12-20 — Zimber ACP 16.1 (source 1.11.2-acp.29-codex)

Tool fixes only; no rule text changed (1.11.2-acp.25-codex to 1.11.2-acp.29-codex). In this package: the gate types the
named batch rows of a 4-digit lane correctly, and saved gate passes reset once (`heavy-memory.cjs`); the gate ranks
track-land runs among themselves by the rows left in their plan (`heavy-priority.cjs`); the types key treats Next's
standard `next-env.d.ts` forms as one input, so a types job no longer ends with CHECKOUT_CHANGED after that rewrite
(`heavy-evidence.cjs`, `heavy-detached.cjs`); on an idle gate a nearest-lane waiter that cannot fit is passed by the
next smaller job that fits, and keeps its place and the next chance (`heavy-memory.cjs`). In the source project's track
tool, which this package does not ship (the rules are in WHATS-NEW-IN-16.md, 16.1): a rerun reuses an earlier sha's
passed rows that the files changed since cannot reach, also after the lane took in a track tip another lane landed;
nested package folders are installed before a run; a test runner's output path is relative to the run's folder, so a
tree path with a space works; `.cmd` and `.bat` commands run through cmd.exe on Windows; a waiting track-land driver
frees its garbage before every gate call (about 110 MB instead of 0.5 to 1 GB).

## 2026-12-19 — Zimber ACP 16.0 (source 1.11.2-acp.24-codex)

Architecture eras: up to 1.11.2-acp.15-codex (public 15.6) each plan lands straight into dev; from 1.11.2-acp.16-codex
(public 16.0) plans land into track branches and each track reaches dev in one daily landing. Going back: tag v15.6.

The [tracks](TEST-RULES.md#tracks): a lane card names its home (a track branch, absent = dev); the lane takes in its track,
and after each daily landing the track takes in dev. A plan lands into its track after only the test files its changed
paths reach plus the changed types; a change set that touches only `.planning/` is a record and runs no tests unless a test
reads that file by name. The whole configs, whole types and the build run once per daily landing. Each 30-minute check reads
the flow measures in the verdict form (good; wrong, with its cause; do). Merged worktrees go by script, one per tick, their
evidence kept. The source project's track tools are not in this package (see WHATS-NEW-IN-16.md); the rules they enforce are
in TEST-RULES.md. Also: repairs go to helpers too, and a broken rule is fixed where the behaviour comes from; an idle machine
with eligible work gets it the same round, and the second PC takes checked light-gate plans; a failed, refused or stopped
heavy run is classified when its exit arrives, and a second refusal of the same class ends those inputs; several findings
are edited and recorded one at a time; a walk-script or checker fix gets a cheap red-then-green test before an expensive
retry; the walk pause has an off switch (`acp_off`); mutants only for money, data, core-output or safety code; no new file
fingerprints, an existing pin is re-taken.

## 2026-12-18 — Zimber ACP 15.6 (source 1.11.2-acp.15-codex)

Rule text only; the matching tool fixes come in a later version. Only the lane holding the landing turn runs the heavy
gates; lanes ready when a turn starts ride one landing train of at most three; a red file that passes alone, or fails the
same way on dev, reruns alone; a phase landed in parts still counts against the open-phase cap, its leftover plans first;
a daily dev merge runs cheap checks only, and a card commit on top of a merge keeps the carry. New
[lane-card rules](TEST-RULES.md#lane-cards): the card is the one identity every tool reads; advice follows review verdicts
and holds; review and suite times are kept with their SHA, and speed counts like with like; a yielding lane withdraws its
tickets by a signal to the waiting gate, and its workers resubmit nothing until the turn passes; every time comes from the
event; a changed next step rewrites every field it supersedes, and a reopened lane moves the earlier candidate's records
into history. Workers test the unchanged version in a throwaway worktree, never through the stash, and label each mutant
with the red it expects. A live check of the app's own AI names its path: the developing agent's own CLI model before the
final test, the app's production AI model for the final test and for any check that judges the app's AI agent. The
antivirus stays off the project folders, and owner questions go into one log with an Open heading.

## 2026-12-17 — Zimber ACP 15.4

Landing runs on a two-hour clock from the later of the review and suite passes on a full SHA; after it a lane lands or
names one blocker with owner and time. Lanes split their remaining checks into `beforeLanding` (OFF proof, risks to dev)
and `beforeRelease` (live quality runs, checks needing new tools), and the shared gate gives the next turn to the lane
with the fewest landing checks left, exclusive walks included. After a dev merge into a tested lane, `sweep-catchup.mjs`
keeps only passes whose readers did not change (`sweep-readers.mjs` proves it). The cause author may self-check one free,
evidence-only walk retry on a test copy (`acceptance.mjs self-check`). Configured lanes (`ACP_SOLO_LANES`) run their full
type check alone with a 2 GiB reserve and log their lowest free RAM; their whole slowest suite and walk build run alone,
with 2 GiB only when 4 will not fit. Planned handbacks stop lanes cleanly. Rules: [TEST-RULES.md](TEST-RULES.md).

## 2026-12-16 — Zimber ACP 15.3

Tests must be right the first time: eight [test rules](TEST-RULES.md#correct-tests) (prove red then green on real code, update
every consumer of a changed contract in the same commit, run every group that reads a changed path, derive guard counts,
measure under load, trace the real app path, keep dev green, name planned test changes in the plan). The five merge checks
were regrouped: verify; plan coverage plus independent review of uncovered work, then fix and freeze; test mode with the
author fixing dev matches at once; full sweep with the slowest group last, build, signed-in walk and types; land. The
coordinator owns stale board rows and resumes or assigns every lane a shared fix affects; lane cards change at each review
or stop; light work takes the next worker regardless of heavy priority. Heavy jobs get a ticket before queueing
(`heavy-ticket.cjs`: pinned gate copy, attempt record, receipt), a disk admission next to the RAM one, and a lost-job check
(`heavy-jobs.mjs`) in every round report. Withdrawn and refused jobs count as waiting only. New: `sweep-worktree.mjs` (an
isolated sweep for a protected lane). The source project's one-off check for its one parked failure is not included.

## 2026-12-15 — Zimber ACP 15.2

One wake is one call: `check-collaboration-inbox.js codex --round <KEY>` does inbox, acknowledgement, report and re-arm
(four calls cost about 700k tokens per quiet wake). The coordinator decides from one report and delegates inspection; each
report leads with ready-to-landed time and weekly points per landed lane, then OK or MISS lines for the efficiency targets.
Builds and tests are reused by input key, and at landing green results on identical keys count while missing or mismatched
parts run (partial evidence never replaces full coverage). A lane steps aside at 3 hours, 3 walks or 70M tokens without a new
pass and yields the shared gate to closer lanes, with one diagnosis, no stopped jobs and no blocked merges. Rule and ACP-script
edits commit by path through `acp-save.mjs` as soon as their tests pass. Same-day landing: combine clean compatible lanes,
solo when safer. New scripts: `acp-save`, `acp-files`, `acceptance` (ACCEPT clock and step aside), `compare-walk-control`,
`outcomes`, `sweep-plan`, `sweep-run`, `sweep-green`, `step-aside`, `landing-time`, `layout`; on the Claude side `heavy-detached`,
`heavy-evidence`, `heavy-priority` and `heavy-tsc-changes`. Reasons: LESSONS.md, 2026-12-15.

## 2026-12-13 — standing order 14

In-scope corrections stay on the card. Only failed acceptance with a changed
approach needs a correction plan. Save the fix and expected values together.
Track code, records and local landings separately. Refill the second PC explicitly.

## 2026-12-13 — standing order 13 (Codex only)

Use the [planning gate](SESSION-COORDINATION.md#planning-gate-order-13) before dispatch
and at each 30-minute checkpoint. Save fixes and integrate first. Separate admission
for one new phase of planning versus starting a checked phase. No change to release rights.

## 2026-12-13 — standing orders 9–12 (Codex only)

Receipt and capacity messages defer to the owner's standing orders on every turn.
Coordinator owns Claude packets and real-app tester sign-in, integrates independent green
lanes locally and raises merge blockers in chat. Leads continue through advisory notes
and save reproduced fixes on their own branches after full tests and one passing check.
Exercise the changed UI as a signed-in tester. Batch output checks only for core-generation changes,
watch and review the result, and report exact dashboard job names. Release regression: all modes.

## 1.11.2-acp.14-codex — 2026-12-12 (M-314, M-320, M-323)

23:16 local time: [eight standing orders](handover-2026-12-12/OWNER-RULES.md) govern every lead and worker.
Evidence per active 30 minutes, review ceiling and delta scope, delegated KB and metadata, local
integration after green tests and real-app UI, scoped tester sign-in and capped tests. No shared tool change.

Coordination correction: [refill before reporting](SESSION-COORDINATION.md#pick-claim-refill),
lane-sized assignments, guarded 20-minute local capacity checks and [per-run admission](SESSION-COORDINATION.md#heavy-run-admission).
No change to the shared Claude edition, release authority, project holds or test ceiling.

**Local only — Rule: 20:44 local time.** Integrate approved lanes into local `dev` in `<REPO>` only. No routine push, GitHub merge or sync. Only the coordinator may push the fully assembled and tested release to GitHub `dev` after the owner reviews it and explicitly confirms that push. That approval does not authorize `master`, a deployment or production changes. This supersedes older release and handover defaults.

Read [stall and loop rules](SESSION-COORDINATION.md#stall-and-loop-rules) and [lessons](LESSONS.md)
before dispatch. One independent check and one narrow re-check; empirical tests for disputed facts.
A blocked dependency holds only its dependent work. New: [lead preflight](SESSION-COORDINATION.md#starting-a-lead),
[one-shot completion signals](SESSION-COORDINATION.md#completion-signals), memory limits, owner chat questions
and section 8.4 decisions. Verify with `node scripts/codex-acp/status.mjs --self-test` and
`node --test scripts/codex-acp/watch-receipt.test.mjs`. No global installation or change to Claude.

## 1.11.1-acp.14-codex — 2026-12-12 (M-321)

This edition travels with the repository. No installer is needed. It does not update Claude's
framework or grant control of another checkout. Read [the guide](ACP-FOR-CODEX.md).

- Check this checkout with `node scripts/codex-acp/status.mjs`. It reads files, never runs the
  tracker, never installs anything, and reports the Claude marker separately. Older worktrees
  adopt this edition only when the reviewed changes reach them and their own status passes.
- N8: `node scripts/codex-acp/lint-plan.mjs --probe PLAN` from the lane root. Per-set eval
  commands and absolute waiver ceilings apply from effective plan date 2026-12-13.
- N9 held: the tracker passed isolated checks but mishandles unknown options and missing inputs.
  No Codex tracker ships here. Keep the existing shared coordinator procedure. No ref was selected.
- Use [session coordination](SESSION-COORDINATION.md) and [the worker brief](WORKER-BRIEF-2026-12-12.md).
  On a completed handback, check evidence and dependencies, then pick the next eligible task.
  Prepare a same-lane follow-up and a disjoint alternative. An open window is not proof of work.
  Keep one writer per lane, one merge owner, four shared heavy slots and main PC-only heavy checks.
  Prefer one bounded second-PC assignment when resources and preflight allow. Keep real-app,
  fixture, merged and enabled status distinct. Claude's scheduling examples are advice, not new permissions.
- M-302: `node scripts/codex-acp/secondpc-status.mjs 626` checks the existing main PC link and lane.
  Only the reviewed status action runs in a child with RemoteSigned. No default policy change.
  Use `--self-test` alone for offline checks. The legacy PID is not proof of Codex work.
- Not included: automatic close, new shared gate queue, sibling discovery changes, Claude workflow
  changes or installation elsewhere. Keep the existing queue and manual close. Shared
  `scripts/framework/acp.mjs` reports its own version, not this one. No activation or deployment.
