# What is new in Zimber ACP 15

## Version 15.6 (18 December 2026)

Rule text only, on both sides. The GSD-ACP texts under `zimber-acp-15-claude/.claude/` move from `1.11.2-acp.14` to
`1.11.2-acp.15`, and the Codex cards take the matching rules of the source project's `1.11.2-acp.15-codex`, both as of
18 December 2026 (its commit 4b9ff3eaef), merged three-way so the package's own edits stay. No script changed: the tool
fixes of the same day (memory waits, retests after a lane's own fix, the gate's priority) ship in a later version, after
review.

Why: a re-analysis of the source project's process that day found that lanes waiting to land ran heavy test rounds which
the next landing ahead of them made worthless anyway; lanes ran full gates one after another where one round would have
done; tools fell back to arrival order without a word when they could not verify a lane card; hand-written times on cards
reversed the order of events; a reopened lane read as green from its earlier landing; and the antivirus scanned every file
each test touched.

- **Landing turns and trains** (`references/coordinator.md` landing rules 9 to 11). Only the lane holding the landing turn
  runs the heavy gates (the full sweep, the slowest browser-test configs, the walk build, the whole type check); ready lanes
  behind it keep their cheap checks green and wait. Lanes ready when a turn starts ride on it as one landing train (at most
  the train size in the setup file, three in the example) and land as one merge after one round of gates; a red goes to the
  lane whose files the failing test group reads, and only that lane leaves the train. A test file that passes alone on the
  same commit, or fails the same way on the home branch, reruns alone and does not restart the round. A lane that gives up
  its turn withdraws its waiting gate tickets with a signal the gate records, never by killing processes, and its workers
  resubmit nothing until the turn passes.
- **Cheaper catch-up** (catch-up rules 1 to 3). The daily merge of the home branch into a lane runs only cheap checks; the
  heavy gates run once, at the landing turn. A record-only commit on top of a merge (the lane card) keeps the carried test
  passes. A lane's own fix after a red reruns only the failed group and the groups that read the fixed files, the build only
  when an app file changed, and the full type check only when a typed file changed. A change to the gate tools themselves
  resets saved passes once, so it lands between gate runs.
- **Lane cards** (lane-card rules 1 and 6 to 8). The card is the one identity every tool reads, and a tool that cannot
  verify one says so. Advice follows the newest review verdict and explicit holds, and branches that hold neither each
  other's tip show as ambiguous. Pass times are kept with the commit they passed on, and every time is read from its event
  (a commit, a receipt, a log), never written from memory. When the next step changes, the same edit rewrites every field
  it supersedes, and a reopened lane moves its earlier pass, review and landing records into history.
- **The day and the owner** (day rules 3 and 4, owner-questions rule 2). A phase landed in parts still counts against the
  open-phase cap, and its leftover plans go before any new phase. The antivirus stays off the project and lane folders
  (excluded by pattern; temp and download folders stay scanned), measured before and after, with the owner's approval.
  Every open owner question goes into the one log the setup file names, under its open heading, because the timeout and
  every report read only that heading.
- **Briefs and plans** (`references/standard-brief.md` rules 5, 10 and 14; `references/quality-rules.md` Q9). A test on
  the unchanged version runs in a throwaway worktree of the base revision, never through the stash, which is one list
  shared by every worktree. A mutant's run label names it and the red it expects. Progress-card times come from the event,
  and a vanished heavy job is resubmitted only when no coordinator hold stands. A plan's `Live needs:` names the AI path of
  each live check of the app's own AI: a cheaper development path before the final test, and the app's production AI model
  for the final test and for any check that judges the app's AI agent, because that agent's behaviour depends on its model.
- **Codex side.** The source keeps these rules in its Codex guide, which this package does not ship, so they went into the
  cards: two new sections in `TEST-RULES.md` (lane cards, landing turns and times; base-version runs, mutant labels and the
  AI path), the landing turn, train, cheap daily merge and kept carry in `COORDINATOR-START.md`, and one-line pointers in
  `WORKER-CARD.md`.
- **Setup file and operating rules.** `ACP-SETUP.example.md` gains example lines for the landing train, the owner-question
  log, the AI test path, the antivirus exclusions and how to withdraw a waiting gate ticket; its tool-ownership line now
  says the side that coordinates changes `scripts/codex-acp/` directly and tells the other side. `OPERATING-RULES.md`
  agrees with acp.15; its daily-merge line no longer asks for the build and type check after every merge.
- **Package-only changes:** the acp.15 changelog entry names no owner dates, product names or the Codex side's check
  numbers; the source's own test-config name became "the slowest browser-test configs"; dated one-off lines of the
  source's Codex cards (a finished handback, lane numbers with an owner date) were left out.
- **Tests.** No script changed, so the groups ran as in 15.5, on the same machine. In
  `scripts/framework`, 70 of 73 pass and 1 is skipped; the 2 failures need the `typescript` and `next` packages, as before,
  and the 3 detached-job tests that 15.5 could not pass for lack of free memory pass this time. `gate-slot.test.sh` passes
  all 24 checks. Self-tests: `lint-plan.mjs` 116 fixture, 6 probe and 4 usage checks; `plan-tracker.mjs` and
  `check-sizes.mjs` pass; `acp.mjs` passes 20 of 21 cases, and case c15 fails as before because it reads
  `dev:.planning/FRAMEWORK.md` from the script's own repository. `scripts/codex-acp`: 259 of 271 pass, with the same 12
  failures as in 15.5. The exchange inbox test still needs a project planning file, as in 15.2.
- **Version strings.** `.claude/get-shit-done/VERSION` is now `1.11.2-acp.15`, and the Codex changelog entry names
  `1.11.2-acp.15-codex`. `zimber-acp-15-codex/VERSION` says 15.6.

## Version 15.5 (17 December 2026)

Claude side: the GSD-ACP texts under `zimber-acp-15-claude/.claude/` move from `1.11.1-acp.13`, unchanged since 15.0, to
`1.11.2-acp.14`, taken from the source project as of 17 December 2026 (its commit d9f24ff3a9) and merged three-way so the
15.0 package edits stay. In the source project the Codex side had coordinated development for several days while Claude
Code's weekly limit was used up. When Codex handed development back, the Claude coordinator went through Codex's rules one by
one and took over those that had stopped wasted test runs or a broken main branch; rules that were only ceremony were left
out. The goals were fewer tokens, a shorter time from "ready" to "landed", and no harm to what already worked. The middle
version number moves to 1.11.2 to match the edition shared with the Codex side; the base is still GSD 1.11.1.
- **Coordinator rules** (new `.claude/get-shit-done/references/coordinator.md`). The session that lands work and talks to the
  owner reads it once per session. It starts fresh at each compaction or once a day (`/gsd:pause-work`, `/clear`,
  `/gsd:resume-work`), because a long context re-reads its whole history on every turn. It reads verdicts and file paths,
  never raw evidence, and finishes started plans before new ones. For landing: cheap checks that can still change code come
  first, then the inputs are frozen for the expensive ones; each check is tagged "before landing" (proof that unfinished
  features are OFF, risks to the main branch) or "before release" (live quality runs, checks that need new test tools); from
  all-green a lane lands within a target time or the coordinator names one blocker with an owner and a time; the next queue
  turn goes to the lane closest to landing; a lane that fails the same check twice steps back, finds the cause and returns
  with a changed approach. After merging the main branch into a lane, only the test groups the merge reached run again, and
  commits that touch only framework or record files never expire test results. Owner questions go into one log, each with a
  recommendation; a local, reversible question unanswered past a timeout takes its recommendation, but silence never
  approves anything external or hard to undo.
- **Two new quality rules** (`references/quality-rules.md`). Q8, "tests are right the first time": a new or changed test goes
  red for the intended reason, then green on real code, then its whole group passes; a change to a contract updates every
  consumer, mock, fixture and guard list in the same commit; each plan lists the tests it expects to change (`Test changes:`).
  Q9, "real-app checks show what the user sees": a check of the running app judges what a person would see, never an HTTP
  200, a delay or an exit code alone; each plan lists its live-test needs (`Live needs:`) and tags each costly check. Why: in
  the source project a red main branch caused about a third of all lane stops, and one browser walk passed on an HTTP 200
  that carried an error page.
- **Shorter plan checks** (`commands/gsd/plan-phase.md`, `agents/gsd-plan-checker.md`). The AI checker runs one full check
  and one narrow re-check that judges only the earlier issues and the changed lines; then the orchestrator rules. An open
  issue blocks only when it means wrong user-visible behaviour, a money, data or security risk, or a failed required test;
  anything else goes to the executor as a note. Why: full re-checks cost several times a narrow one and mostly repeated what
  had already passed.
- **Big plans split** (`scripts/framework/lint-plan.mjs`). For plans created from 17 December 2026, a plan over its size cap
  must split at a task boundary, unless its `size_waiver` says in one line why it cannot split; no plan may pass 400 lines or
  60,000 bytes. An eval set that is not compare-ready must name a real command, not a bare word. Older plans keep the old
  rules. The lint's self-test grows from 106 to 116 fixture checks.
- **Smaller changes in the agents and briefs.** The executor keeps its progress card after the plan (it is the resume record)
  and commits it with the summary. A mutant that proves a test catches a bug never edits product source, only a test-only
  stand-in. The planner settles factual questions with a cheap probe before writing the plan ("experiment first"). Every gate
  report carries the command, exit code, counts, log path and first failure, and an exit code 0 is not a pass. The verifier
  maps each requirement to its evidence and asks for one more independent review only for core-output, money, data or
  security changes. Heavy runs go through the project's gate, which admits a run by its measured memory peak plus a reserve;
  the old fixed free-memory floors were heap limits misread as needs, and light work never waits for memory.
- **Agent hand-off at 200k context, as a trial.** A helper agent past the threshold, checked at a plan boundary, hands over to
  a fresh one that starts from its progress card. The number comes from the model's measured cost per call: in the source
  project half of the agents' spend was in calls over 200k context, and the cost per call more than doubled between about
  76k and 315k. It is judged after one week against tokens per plan; if they do not drop, the threshold goes back to 300k.
- **A project setup file** (new `zimber-acp-15-claude/ACP-SETUP.example.md`). The general rules now hold no project numbers or
  paths: they link to `.planning/ACP-SETUP.md`, which holds the memory reserves, the disk floor, the gate command, packages with
  their own tests, the hand-off threshold, the landing target, the weekly stop, the question timeout, the paid-check caps and
  the off switch of each tool. The example carries the source project's measured values, each marked as an example: copy it to
  `.planning/ACP-SETUP.md` and set your own.
- **Shared scripts.** `gate-slot.sh`: a waiter touches its queue ticket again just before it sleeps, and a ticket counts as
  stale only after three polls plus 30 seconds (was 2), so slow process-list calls no longer let a peer drop a live waiter
  (new self-test case g22). `plan-tracker.mjs`: an optional `mainRef` per repository in `tracker-sources.json` pins the main
  line the tracker counts as merged (a local branch, a full ref or a full commit ID; anything ambiguous is refused); without
  it the tracker behaves as before.
- **`OPERATING-RULES.md`** now agrees with acp.14: at 95% of the weekly limit only the merge nearest to landing continues
  (the 85% and 92% stops are gone); the agent hand-off point comes from the model's measured cost per call and is kept in the
  setup file; a two-hour landing target from all-green, catch-up by impact, and checks tagged before landing or before
  release; a local, reversible question unanswered for 30 minutes takes its recommendation.
- **Left out:** the source project's port decision table and the rule inventory behind it, its token-audit write-up, its own
  setup file (machine names, service paths, prices, owner quotes) and its brief-rules file `.planning/BRIEF-RULES.md` (a
  project file; its acp.14 lines, the measured gate instead of fixed memory floors, are described in `standard-brief.md`
  rule 1).
- **Package-only changes:** the acp.14 changelog entry and `FRAMEWORK.md` cite no private files, owner times or prices, and
  describe the adopted and rejected rules by theme instead of listing the source project's row ids (a few short ids such as
  N7 remain as labels in the bullets); product words in the new rules
  became general ones (core output instead of the source's renderer, the slowest browser-test configs instead of one named
  test config, the live app's admin settings); the money rule no longer links the source project's billing to-do. The lint's
  self-test keeps the package's example eval set name.
- **Tests.** In `scripts/framework`, 67 of 73 pass and 1 is skipped, exactly as in the source project's committed
  code at the same commit, run on the same machine: 2 failures need the `typescript` and `next` packages, as before, and 3
  detached-job tests need 4 GiB of free RAM above their measured peak, which the test machine did not have (2 to 3 GiB free).
  `gate-slot.test.sh` passes 19 of 24 checks in both trees, the new g22 among them; the 5 failures are memory-admission waits
  on that machine (15.4 passed all its 23 checks with more free RAM). Self-tests: `lint-plan.mjs` 116 fixture, 6 probe and
  4 usage checks; `plan-tracker.mjs` and `check-sizes.mjs` pass; `acp.mjs` passes 20 of 21 cases, and case c15 fails in
  both trees because it reads `dev:.planning/FRAMEWORK.md` from the script's own repository, which neither a package nor an
  extracted copy has. `scripts/codex-acp` did not change: 259 of 271 pass, with the same 12 failures as in 15.4 (5 fail the
  same way in the source project, 7 need `typescript`).
- **Version strings.** `.claude/get-shit-done/VERSION` is now `1.11.2-acp.14` (the installer `acp.mjs` reads only the
  `-acp.N` part). `zimber-acp-15-codex/VERSION` says 15.5; the Codex-side files did not change in this version.

## Version 15.4 (17 December 2026)

Codex side and the shared heavy-job scripts: brought up to date with the source project as of 17 December 2026 (its commit
a939ab6015), merged three-way so the 15.1 to 15.3 package edits stay. In the source project that day, merging dev into a
tested lane voided every earlier pass and forced full sweeps again; the "first ready" landing clock started before a lane
was actually all green; suites refilled the shared gate ahead of a lane that was one walk from landing; idle-machine RAM
blocked the biggest exclusive sweep; an evidence-only checker fix needed a separate reviewer before a free retry; and owner
decisions surfaced overnight, after planning. The changes below answer those problems.
- **Landing clock and two check lists.** A lane's JSON card now keeps two lists of remaining check names on its current
  full SHA: `beforeLanding` (proof that unfinished features are OFF, and risks to dev) and `beforeRelease` (live quality
  runs and checks that need new test tools; they stay on the release checklist after landing). The later of the
  independent review pass and the suite pass starts a two-hour target. After it the lane lands, or records one
  `landingBlocker` with the check, an owner and a time. The round report (`landing-time.mjs`) shows each open lane's window;
  once the two hours have passed it says "land now" when nothing is left, shows the named blocker, or asks to land or name
  one. A lane still on the old first-ready clock is shown separately.
- **Nearest lane first in the gate queue** (`zimber-acp-15-claude/scripts/framework/heavy-priority.cjs`). At each admission
  the queue compares waiting lanes by how many `beforeLanding` checks are left on a verified tip (the lane card must match
  an unmerged local branch and its registered worktree) and moves the nearest one to the head, oldest ticket on ties. A
  queued exclusive walk then keeps the head while running suites finish, so another suite cannot refill the slot. A stale
  card, an unreadable ticket or a ticket for an older tip earns nothing. Without verified counts the 15.2 bounded step aside
  still applies.
- **Catch-up after a dev merge** (new `sweep-catchup.mjs` and `sweep-readers.mjs` in `zimber-acp-15-codex/scripts/codex-acp/`).
  For a resolved merge of dev into a tested lane, `sweep-catchup.mjs --dry|--run <lane> <merge-SHA> <plan.json>` works out
  every path the merge brought in (both names of a rename, deletions, conflicts even when the lane's side won, and the
  actual resolutions). It keeps a group's earlier pass, at its original age, only when the receipt, report and log are
  intact, tools, dependencies and environment match, and `sweep-readers.mjs` proves that none of the group's test files,
  their imports or the files they read as text changed. Everything else, and everything after a broad change or with
  evidence older than 24 hours, runs through the normal sweep runner. The build and full type check always run again. It
  writes its decision and result next to the original batches and never issues a green by itself.
- **Free evidence retry** (`acceptance.mjs self-check`, `step-aside.mjs`). After a step aside a second return still needs an
  independent yes, except in one narrow case: a signed-in walk failed because of its own checker, and only that tracked
  checker and its test changed. Then the worker who recorded the cause may retry once with a proof file (test mode, test
  copy, reversible, no production, no defect, zero cost, samples that pass and samples the checker correctly rejects). The
  script checks the proof against the failed job's records and Git, and the next walk must use exactly that checker, commit
  and evidence folder. Paid, production or hard-to-undo steps keep their reviewer.
- **Memory admission for exclusive jobs** (`heavy-run.cjs`, `heavy-memory.cjs`, `heavy-ticket.cjs`). Admission is the
  measured peak (plus 10% if the last run was stopped) plus a reserve, and the job is stopped if free RAM falls below the
  reserve; the reserve is 4 GiB by default. New: for lanes you name in `ACP_SOLO_LANES`, the exact full type check runs
  alone with a 2 GiB reserve and needs a measured peak, and its lowest free RAM, sample count and longest sampling gap are
  saved in the job's ticket. The same lanes' whole sweep of the slowest suite and their detached walk build run alone and
  drop to 2 GiB only when 4 GiB will not fit. Two direct Vitest configs without an npm script get their own peak keys, and
  a small table of example baselines sets the lowest need they plan with.
- **Smaller rule changes in the cards:** a planned handback (no new plans after a cut-off, clean stops with full SHA, passes,
  next step and blockers, then the handback note); `round-wake.mjs --finish` only for a weekly stop; plans list the test
  data, grants, access, cost and UI automation they need; test a result checker on good and bad samples before a one-time
  live run; a separate service package runs its own tests when its inputs change; an approval covers one quoted action
  once; before the owner sleeps, batch the next eight hours of decisions. The new detailed rules are in
  `zimber-acp-15-codex/TEST-RULES.md` (catch-up, checks before landing and release, free evidence retry).
- **Left out:** the source project's private handback card (owner orders with times, lane names, prices) and its session
  coordination card; their general rules are in the cards and `TEST-RULES.md`. Inside shipped files: the source project's
  lane and worktree table and its side-project checkout path (now `ACP_SOLO_LANES`), one reviewed scheduler revision pinned
  by commit and file hashes (the package starts with an empty list), and real job labels in the baselines.
- **Package-only changes:**
  - `heavy-run.cjs` reads the solo-reserve lanes from `ACP_SOLO_LANES` (JSON; default none) instead of a fixed table;
    `ACP_MAIN_REPO` and `ACP_LANE_PARENT` locate the main checkout and the lane worktrees as elsewhere. Its tests pass a
    synthetic table.
  - `sweep-catchup.mjs` keeps reviewed scheduler-only changes in `reviewedQueueChanges` (empty) and reads `ACP_BASH`,
    `ACP_LANE_PARENT` and the Claude-side scripts through `layout.mjs`, like `sweep-run.mjs`.
  - `sweep-readers.mjs` loads without the `typescript` package; every reader proof then fails closed and the whole group
    runs. Its test builds a small Vitest config in a temp folder instead of reading the source project's own sources.
  - `landing-time.mjs` imports the Claude-side `heavy-priority.cjs` through `layout.mjs`.
  - A config name that named a product feature is now `user-media`; fixtures use synthetic commits, ids, lanes and paths.
- **Card sizes:** `COORDINATOR-START.md` is 9.4 KB against its own 8 KB cap and `WORKER-CARD.md` 6.0 KB against 5 KB, about
  as in 15.3 although both gained rules. `TEST-RULES.md` grew to 7.2 KB with the three new sections.
- **Tests.** In `scripts/codex-acp`, 259 of 271 tests pass. 5 failures (all in `round-efficiency.test.mjs`) fail the same
  way in the source project's committed code; the other 7 are the catch-up and reader-proof tests, which need the
  `typescript` package. With `typescript` installed those 12 pass. In `scripts/framework`, 70 of 73 pass and 1 is skipped; of
  the 2 failures one needs the `typescript` package and the other the `next` package, as before. `gate-slot.test.sh`: 23 of 23 pass (two
  of its memory tests depend on the machine's free RAM staying above the 4 GiB reserve). The exchange inbox test still needs
  a project planning file, as in 15.2.
- **Version strings.** `zimber-acp-15-codex/VERSION` now says 15.4. The Claude side's `.claude/get-shit-done/VERSION` stays
  `1.11.1-acp.13`; the GSD-ACP files under `.claude/` did not change in this version.

## Version 15.3 (16 December 2026)

Codex side: brought up to date with the source project as of 16 December 2026 (its commit 75fdcd67ee), merged three-way so
the 15.1 and 15.2 package edits stay. That day missed consumers and unchecked text edits broke shared tests in several lanes,
and each lane repeated the same diagnosis; lanes also lost turns because cards lagged decisions, stale board rows had no owner
after a shared fix, and heavy-job priority held up light reviews. The changes below answer those problems.
- **Eight test rules** (new card `zimber-acp-15-codex/TEST-RULES.md`; both role cards link to it): prove a new or changed test
  red, then green, on real code; update every consumer of a changed contract (mocks, fixtures, guard lists) in the same
  commit; before a dev commit run every test group that reads a changed path, docs and knowledge files included; derive guard
  lists and counts from their sources; measure under normal parallel load before setting timeouts; trace the real app code
  path and dry-run walks early; keep dev green (the author fixes a new dev failure at once, otherwise it is the coordinator's
  next task; "matches dev" is only a temporary diagnosis); and every plan names the tests, guards and fixtures it expects to
  change, and the executor compares that list with the diff and the first failures.
- **Five merge checks, regrouped:** (1) verify owner, refs, dependencies, conflicts, overlaps and protected scope; (2) test the
  plan behaviors that have no test yet, have an independent reviewer look only at uncovered work, fix, then freeze the inputs
  before costly checks; (3) test mode and test keys, with dev matches repaired by their author or taken by the coordinator;
  (4) for product or mixed changes the full sweep with the slowest group last, a quick build, a signed-in walk and the full
  type check, while standalone test-only tooling with unchanged app inputs lands after review, its own tests and the guards
  for affected paths; (5) reuse exact-key passes, fill the gaps, land only green on local dev.
- **Coordination:** the coordinator owns stale board rows. After a shared fix lands it checks every affected lane in the same
  round and resumes it, or names an owner, next step, reason and deadline. A lane owner updates the lane card at every review
  or stop (full SHA, scope, next action, evidence). Light work gets the next free worker regardless of heavy-job priority.
  Owner questions lead each report and are logged by ID; closed lanes fully merged into local dev are retired without asking
  per tree.
- **Heavy jobs get a ticket** (`zimber-acp-15-claude/scripts/framework/heavy-ticket.cjs`, used by `gate-slot.sh`): before a job
  queues, the gate copies itself and its helpers into a pinned folder, so editing the scripts never changes a waiting job; it
  records the attempt before queueing and writes an independent receipt even when the caller disappears. A job that never
  started ends as refused (a resource was short) or withdrawn (stopped while waiting).
- **Disk admission** (`heavy-memory.cjs`): next to the RAM check, a heavy job is admitted only when 50 GiB stays free after its
  estimated growth (logged disk peaks or a per-type baseline, plus 25%) and the remainder running jobs may still write.
  A refusal is final, never a wait. `ACP_DISK_GROWTH_MIB` overrides the estimate with a measured value. `sweep-run.mjs` checks
  the disk before each group, and its dry run checks them all.
- **Lost jobs** (`zimber-acp-15-codex/scripts/codex-acp/heavy-jobs.mjs`): every round report lists launches with no live owner
  and no result as LOST, guards or children still running without their owner as LIVE ORPHAN, and unclear cases as VERIFY.
  It checks process start times, so a reused process id cannot hide a loss, and it never replays a job.
- **The acceptance count excludes jobs that never started** (`acceptance.mjs`): withdrawn and refused jobs count as queue wait
  only, a job's work starts at admission, and passes from the second PC count only from complete, fully matched results.
- **Isolated lane sweep** (`sweep-worktree.mjs`): runs a protected lane's test groups in a separate clean, detached worktree at
  the exact tested commit, without app credentials, and writes the reports to the lane.
- **Smaller script changes:** a lane that landed and then prepares a separate test-only follow-up still counts as landed
  (`phase-progress.mjs`, `lane-admission.mjs`); `landing-time.mjs` keeps past metrics out of the dispatch state; `acp-save.mjs`
  runs the ticket tests when the gate changes; `watch-receipt.mjs` gives workers the new paid-test rules (free proof first, one
  minimal paid run at a time, never repeat a failure unchanged, every attempt in the morning summary).
- **Left out:** the source project also added `billing-step8.mjs`, which recognises one exactly identified, already parked
  failure (by its counts, assertion, report hash, gate receipt and log) so it does not open a new stop. It is hard-wired to one
  of that project's tests, so it is not included; rule 7 in `TEST-RULES.md` describes the pattern. Owner-specific handover
  cards are not included either.
- **Package-only changes:**
  - The new cross-folder imports resolve through `layout.mjs` (`acceptance.mjs`, `heavy-jobs.mjs`, `sweep-run.mjs`,
    `sweep-worktree.mjs` and two tests). `sweep-worktree.mjs` reads `ACP_BASH` and `ACP_LANE_PARENT` like `sweep-run.mjs`.
  - `heavy-ticket.test.cjs` swaps the package's live slot folder name for its test folder, as `gate-slot.test.sh` does.
  - Test fixtures use synthetic ids, commits and neutral names. Mentions of a private handback card now say `HANDBACK-NOTES.md`.
  - `lane-admission.mjs` keeps one standalone verification script and its test out of the app inputs; the package lists them
    under example names (`scripts/standalone-check.mts`), so replace them with your own.
  - `round-report.mjs` keeps the source project's one-night mode, a fixed window on 16 December 2026, marked so you can set
    your own or remove it.
- **Card sizes:** `COORDINATOR-START.md` is 9.5 KB against its own 8 KB cap and `WORKER-CARD.md` 6.0 KB against 5 KB. The
  source cards fit their caps; the package keeps fuller sentences.
- **Tests.** In `scripts/codex-acp`, 251 of 256 tests pass; the 5 failures (all in `round-efficiency.test.mjs`) fail the same
  way in the source project's committed code. In `scripts/framework`, 59 of 62 pass and 1 is skipped; the 2 failures need the
  `typescript` package, as before. `gate-slot.test.sh`: 23 of 23 pass. The exchange inbox test still needs a project
  planning file, as in 15.2.
- **Version strings.** `zimber-acp-15-codex/VERSION` now says 15.3. The Claude side's `.claude/get-shit-done/VERSION` stays
  `1.11.1-acp.13`; the GSD-ACP files under `.claude/` did not change in this version.

## Version 15.2 (15 December 2026)

Codex side: brought up to date with the source project as of 15 December 2026, 21:38 local time. That day had one landing at
05:31, then about 14 hours without one while the weekly meter rose from 2% to 24%. The changes below come from measuring that
day. The reasons and numbers are in `zimber-acp-15-codex/LESSONS.md` (2026-12-15).
- **One call per wake.** `node scripts/check-collaboration-inbox.js codex --round <KEY>` now does inbox, acknowledgement, the
  report and re-arming in one call. Before, a routine wake took four calls: 205 calls and 36M tokens in one morning, about
  700k tokens per quiet wake.
- **The coordinator decides, workers inspect.** 487 of 1,007 coordinator calls had inspected logs, evidence and code, about
  86M tokens, half of the coordinator's input. The coordinator now decides from owner messages and one report and delegates
  inspection. Each worker returns once, in at most 15 lines, with its decisions, evidence paths and the causes it ruled out.
- **Efficiency report lines.** Each report starts with ready-to-landed time per lane and weekly meter points used per landed
  lane, then one OK or MISS line per target: coordinator input under 25%, tests + edits + reads over 50%, one call per wake,
  zero short waits, polls and unchanged rereads.
- **Why re-reading matters.** A fit of the weekly meter over 38 two-hour windows matched best when cached input was weighted at
  1/20 of fresh input (R² 0.944). By that weight about 60% of the cost was cached input, 24% fresh input and 16% output. This
  is an estimate, not a billing rule. One day's ~9,100 model steps averaged 102k tokens read for 340 written, so every poll
  and every small step pays for the whole context again.
- **Reuse by input key.** A build is reused while its app inputs are unchanged. A quick walk build (3 min) followed by a full
  type check reusing it (5.6 min) cut the pre-walk build path from about 28 min to about 9. Test keys cover every tracked
  file, because many tests read planning text directly. At landing, green results on identical keys count; only missing or
  mismatched parts run, and partial evidence never replaces full coverage.
- **Step aside.** A lane steps aside after 3 hours from landing prep, 3 completed feature walks or 70M tokens without a new
  pass. It keeps one diagnosing worker and yields the shared test slot to lanes closer to landing. It never stops running
  jobs, never changes merge criteria and never blocks a merge. The reason: on that day one lane used about 207M tokens and 7
  of its 9 walks failed, while a ready lane waited behind it. `step-aside.mjs`, `acceptance.mjs dispatch` and the slot order
  in `heavy-priority.cjs` enforce it.
- **Same-day landing.** The coordinator decides in the round once review and lane suites pass, records the decision in the
  lane file, and lands within 3 hours of first ready. Clean compatible lanes are combined for one sweep, one build and one
  walk, or landed alone when that is safer.
- **Save rules at once.** `acp-save.mjs` runs the mapped tests for rule and ACP-script edits and commits the named paths as soon
  as they pass. A file left uncommitted for over 30 minutes is reported as a MISS.
- **Landing timeline.** `acceptance.mjs` starts the ACCEPT clock at the first landing prep and reports elapsed time, work and
  gaps apart. `sweep-plan.mjs` balances test groups across machines, `sweep-run.mjs` runs them as a guarded chain (`--dev`
  runs only the groups a change affects), and `compare-walk-control.mjs` compares a lane's walk errors with one dev control.
- **Long jobs survive their launcher** (Claude-side scripts used by both): `heavy-detached.cjs` runs builds and signed-in walks
  under a detached supervisor and publishes the exit atomically; `heavy-evidence.cjs` checks the landing evidence those runs write (a matching build supplies inputs, never a check result);
  `heavy-tsc-changes.cjs` type-checks the changed files first. `heavy-detached.cjs` was written for a Next.js app with a
  local job server on Windows; adapt its commands to your app.
- **Package-only changes:**
  - `scripts/codex-acp/layout.mjs` finds the Claude-side scripts from the package folders as well as from a project's
    `scripts/` folder (variables `ACP_FRAMEWORK_DIR`, `ACP_CODEX_ACP_DIR`).
  - Machine-specific values became variables: `ACP_LANE_PARENT`, `ACP_BASH`, `ACP_RESERVED_PORTS`, `ACP_MAIN_REPO`.
  - `gate-slot.test.sh` now copies `heavy-priority.cjs` into its test folder and matches the package's slot folder. In the
    source project's committed code 4 of its 23 checks fail for that reason; here all 23 pass.
  - `round-wake.mjs` keeps the 15.1 fix: even a quiet safety wake checks every machine.
- **Tests.** In `scripts/codex-acp`, 228 of 233 tests pass; the 5 failures (all in `round-efficiency.test.mjs`) fail the same
  way in the source project's committed code. In `scripts/framework`, 43 of 46 pass and 1 is skipped; the 2 failures need the
  `typescript` package, which this package does not install.
- **Version strings.** `zimber-acp-15-codex/VERSION` now says 15.2. The Claude side's `.claude/get-shit-done/VERSION` keeps
  `1.11.1-acp.13`, because its installer (`acp.mjs`) requires the `-acp.N` form; the GSD-ACP files under `.claude/` did not change in this version.

Tools (new in 15.2):
- `tools/codex-health/speed-check.mjs`: the speed rules measured from records (rebuilds without an app change, walk-build
  minutes, dev merges with no app files, time since the last landing, uncommitted ACP files, tokens per lane against the
  step-aside budget, the heavy-job slot). `tick.sh` now runs it every 30 minutes.
- `tools/acp-overhead.mjs`: where Codex's input tokens went in a time window, split into coordinator and worker roles and into
  purposes (reading code, editing, tests, git, evidence, ACP ceremony, agent management, polling, guards).
- `tools/weekly-meter-fit.mjs`: fits the weekly usage meter against fresh input, cached input and output from the local
  session logs, and prints the shape of an average model call.

## Version 15.1 (15 December 2026)

Codex side: brought up to date with the source project as of 15 December 2026, 10:28 (one day of running it with a real coordinator and workers).
- **Testing a running app** (new section in `WORKER-CARD.md`):
  - test the real app with normal networking and the approved test account in test mode, on desktop and phone;
  - faked, sealed or offline setups are banned;
  - every HTTP error, failed request and console error fails the walk, except browser-cancelled media reads and answers the app gives by design;
  - pay for a test only when a free check cannot answer, after reading the provider balances, within the per-check cap.
- **Production-build walks:** before a merge, require the full original test suites, the production build and a signed-in walk of that build; rebuild after fixes. A walk on a development server needed 13.75 GB because the server compiles pages in memory. Caveat: if production mode serves scheduled jobs that development mode leaves out, keep them off whenever the local app shares real data.
- **Heavy jobs and memory:**
  - measured peaks and a live memory guard decide how many jobs run together; builds and walks run alone;
  - the launcher records what it paused and resumes it (`heavy-memory.cjs`, `heavy-run.cjs`, new `heavy-run.ps1`);
  - the guard's numbers are machine settings, not rules.
- **Landing build:** `landing-build.sh` runs compile, a full type check (`next-16-typecheck.cjs`, because Next 16.1.6 skips types in split builds) and generate, alone.
- **Resource checks every round:** each machine and slot is shown as busy with what, or idle since when. Idle capacity gets eligible work in the same round, and overdue jobs are investigated.
- **Weekly usage:** at 95% start nothing new; the one worker closest to a merge finishes, the others save and stop, and `round-wake.mjs --finish` ends the wakes.
- **Recheck every lane after each rule change and landing.** Landings are one green candidate at a time, combining ready phases when practical. A landing window is announced at its start and end.
- **Package-only fix:** the 30-minute safety wake in `round-wake.mjs` used to say "if pickup says QUIET … skip the report and dispatch". For a night that overrode the card's rule to give idle machines work every round. In this package it now says to check every machine and dispatch even on a quiet wake (test updated).
- Scripts updated: `lane-activity`, `round-report`, `round-events`, `round-wake`, `capacity-alert`, `order-status`, `phase-progress`, `weekly-usage`, `gate-slot.sh`, with their tests. Two tests in `scripts/codex-acp` (numbers 56 and 65 of 154) fail in the source project's committed code too; they are kept as they are.

Claude side:
- `OPERATING-RULES.md`:
  - section 4 (tests) now covers measured-memory concurrency, real-app testing, production-build walks and paid tests;
  - new section 8, "Rules that hold": rules are goals and must-nots; a lesson counts only when the scripts and wake texts agree with it; idle machines get work every round; ready lanes can land together.
- The GSD-ACP files, the exchange and the wake hook are unchanged since 15.0.

Tools:
- New `tools/codex-health/`: the 30-minute monitor a Claude session runs while Codex coordinates. It covers context, token efficiency, idle machines, landings, memory and rule commits, and prints a checklist of every area to report. See its README for setup and the lessons from running it.

## Version 15.0 (14 December 2026)

Zimber ACP 15 is the version after the one running on the source project (Claude side `1.11.1-acp.13`; Codex side as of 14 December 2026). The changes below come from a measurement of where the agents spent their tokens and from a comparison with popular agent frameworks (`docs/research-codex-frameworks.md`). They exist **only in this package**. The source project adopts them later.

## What the measurement found
In one five-hour window the Codex side spent about 24% of its tokens managing its own agents, 21% building its own test machinery, 12% on status reports, and only 6% running tests and 4% editing code. After the short-rules changes (now part of `zimber-acp-15-codex/`), the first measurement showed agent management at 6%, test machinery at 10%, reading code at 21% and running tests at 18%.

## Changes in Zimber ACP 15 Claude
- **New `OPERATING-RULES.md`**: one short page every session reads. It adds:
  - the coordinator **restarts from the digest** after each merge round or once a day, instead of compacting its chat;
  - standing text stays a short map (CLAUDE.md about 100 lines; the memory index one line per topic);
  - one fresh executor per plan and one hand-back;
  - finish before starting (at most 5 open phases);
  - whole test sets with re-runs of only the failures;
  - documentation-only commits never cancel finished tests;
  - logs go to files;
  - a weekly-budget line with stops at 85% and 92%;
  - reversible questions decided with a default after one hour;
  - owner questions cleared before the night.
- These rules came from watching the Codex side run the same project; only the ones that fixed a repeated failure were kept.

## Changes in Zimber ACP 15 Codex
- The coordinator **restarts from a status file after each landing** (or once a day) instead of using automatic compaction. The source project still compacts in place.

## Tools
- `tools/token-split.mjs`: measures where Codex tokens went (managing agents, test machinery, status, reading code, tests, edits, git), per agent, over any time window. It reads the local Codex state database and changes nothing.

## Ideas not yet built
- Run the merge checks as one script that any worker can start, instead of a coordinator ceremony.
- Try the coordinator at High instead of Extra High reasoning effort for one day, and compare quality and tokens.
- Measure again after a full day. The target: reading code, running tests and editing take most of the tokens.
