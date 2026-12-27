# Test rules

<a id="waiting"></a>

## Waiting

Never poll a run: start it once in the background with an exit file, then do other work or wait. Your cache holds about 30 minutes (Claude's
helpers: 5), so a wait does not cost you the context again, but every look reads it: take few, long waits. On runs:
`node scripts/framework/wait-run.mjs --file EXIT-1 --file EXIT-2 --max 290` with `yield_time_ms` 300000, again after each `running:` line (it
returns at the first run that ends, `--all` at the last). On a worker: `wait_agent` with `timeout_ms` 600000. A shorter wait only when the rest
is known to be shorter. Never more than 25 minutes between two steps of work you go on with; the coordinator keeps its inbox check.

<a id="correct-tests"></a>

## A test must be right the first time

A standing rule since missed consumers and unchecked text edits broke shared tests across lanes and
every lane repeated the same diagnosis. Apply these rules to every change. In the source project this section lives in the
Codex guide (`ACP-FOR-CODEX.md#correct-tests`, not included); the cards link here instead.

1. Before committing a new or changed test, run it against real code. Confirm the intended failure before the fix and a pass after it. Run its whole original group too. A single case can miss interactions and shared setup failures.
2. When a contract changes, search for every consumer of the field, signature or import. Update all affected mocks, fixtures and guard lists in the same commit. Use actual columns and return shapes so stale doubles cannot mask integration failures.
3. Before every dev commit, identify and run each original test group that reads a changed path, including docs and the knowledge base. Check direct file reads, scans and guards as well as imports. A text edit can break a check without changing executable code.
4. Derive guard lists and counts from authoritative sources where possible. Keep independent expectations and negative tests for unexpected entries. Literal counts drift with valid edits, and comparing a scan with itself cannot detect a regression.
5. Measure under normal parallel load before setting timeouts. Cache broad source scans per input set. Repeating thousands of reads per case consumes shared capacity and causes intermittent failures.
6. Trace the real app code path before writing screen assertions. Dry-run early to catch wrong selectors, routes or timing before an expensive walk.
7. Keep dev green. The author fixes any new dev failure immediately; otherwise it becomes the coordinator's next task. "Matches dev" is a temporary diagnosis. Never park it in a to-do and make every lane repeat the investigation. Repair once, verify the affected groups and refresh shared controls once on the final revision. Keep genuine pricing issues visible under step 8.
   One exactly identified failure that is already parked (for example a pricing test kept red until step 8) may skip a new stop, but only when the complete guarded result (counts, failing file, assertion and line, report and gate receipt) matches the recorded dev control. Remove that exception as soon as the test passes. The source project's check for its one parked failure is project-specific and not included.
8. Plan test changes before coding. Overlooked consumers can break shared tests and force every lane to repeat the diagnosis. In every plan, name the behavior tests whose expectations should change, the list and count guards to revise and the shared fake or fixture shapes to update. The executor compares that list with the actual diff and the first focused failures. Record any unexpected break caused by the change as a planning miss on the progress card and fix it in the same task. Update affected consumers in the same commit as the contract. Preserve expectations for unchanged behavior.
9. A fix of a walk script or any checker gets a cheap test that drives the changed interaction, fails on the old version and passes on the new one, before an expensive retry (a walk, a paid run, a long queue). Added in 16.0: in the source project a walk fix passed the same tests before and after and then failed live twice, each after a long queue.
10. No new file fingerprints. A new or changed test pins behaviour (inputs, outputs, calls, rendered text), never a hash or digest of a source file's content or a source file's line count, because such pins break on every unrelated edit. An existing pin a change breaks is re-taken as before; nobody hunts old pins down. Mutants only for money, data, core-output or safety code (added in 16.0).
11. Tests that hold a stored copy (a hash, size or count of another file) go with the change that moves them: run
    `node scripts/codex-acp/stored-copies.mjs --base REF --run --round` once, on the joined code of a round, never per plan: run per
    plan the same tests run again for the round and again before dev, and their groups fill the queue. A plan runs its new tests, the
    ones that name what it changed and the direct ones, at most 12 files (`planTestFiles` in `.planning/acp-limits.json`; the script
    refuses more without `--round`), and returns the rest on one line "Owed to the round:". A plan that lands alone is its own round.
    A group in which no test ran is no pass.

<a id="catch-up"></a>

## Catch-up after a dev merge

Added in 15.4. Test keys cover the whole tree, so merging dev into a tested lane used to void every pass. A new dev commit
can leave a group's inputs intact, but tests also read files as text, so checking imports alone misses changes.

1. Run Check 0 in the main checkout. Keep the original sweep plan, environment and evidence. On local dev run
   `node scripts/codex-acp/sweep-catchup.mjs --dry <lane> <full-merge-SHA> <plan.json>` (add `--worktree` for an
   isolated sweep), then `--run` for the guarded local chain. Without a verified decision run the normal full sweep.
2. A pass carries only if it is an original first-parent pass with intact receipt, report and log, an unchanged selection,
   test tools, dependencies and environment, and none of its readers changed. Readers are checked against every incoming
   path: both names of a rename, deletions, conflicts even when the lane's side won, and the actual resolutions
   (`sweep-readers.mjs`, which needs the `typescript` package; without it every group runs). Affected groups, uncertain
   readers and groups near conflicts run again. Reach that cannot be bounded, or evidence older than a daily sync (24 h),
   means the full sweep. Sets assigned to a second machine run again at the new SHA.
3. Check the lane's `.deploy-temp/<lane>-catchup-*/` decision and result next to the original batches. Keep original SHAs
   and times; renew the candidate's review and suite times only when its own gates pass. Rerun the build and full types
   after a catch-up. Keep the signed-in walk and the independent review.

<a id="landing-and-release"></a>

## Checks before landing and before release

Added in 15.4. Each lane JSON keeps two arrays of remaining check names on its current full SHA. A proven check leaves
the list; its receipt stays.
- `beforeLanding`: OFF proof and risks to dev. Keep the existing product gates. Land with unproven features OFF.
- `beforeRelease`: live quality runs and checks that need new test tools. They stay on the release checklist after landing.

The later of the independent review pass and the suite pass on that SHA starts a two-hour target. After it, land or record
one `landingBlocker` with `check` (from `beforeLanding`), `owner` and `at` (the next action, zoned ISO). An expired time
needs a new decision. First readiness is kept separately for throughput. The round report shows each lane's window and
what is overdue (`landing-time.mjs`). The shared gate gives the next turn to the queued lane with the fewest
`beforeLanding` checks on a verified tip, oldest ticket on ties (`heavy-priority.cjs`). Only the coordinator lands.

Before any one-time live check, run its result checker on passing and failing sample output. A faulty checker can waste
the only attempt.

<a id="free-evidence-retry"></a>

## Free evidence retry

Added in 15.4. After a step aside, a second return needs an independent yes, with one narrow exception. When a signed-in
walk failed because of its own checker, and only that tracked checker and its matching test changed, the worker who
recorded the cause may retry without a reviewer. From the main checkout run
`node scripts/codex-acp/acceptance.mjs self-check <lane> <failed-job-ID> <absolute-proof.json>`, then check dispatch.
The proof, saved under the lane's `.deploy-temp`, records `lane`, full `sha`, the failed `job`, `scope: "evidence-only"`,
`testMode`, `testCopy` and `reversible` true, `production` and `defect` false, `costUSD` 0, the lane-relative `checker` (a `scripts/e2e-autotest/walk-*.mjs` file),
the previous `evidence` folder, a new `retry` folder and a TAP sample `log` with `passed`, `failed` (0) and rejected
`badSamples` counts. The script checks all of it against the failed job's records and Git, and the next walk must use
exactly that checker, SHA and retry folder. Paid, production or hard-to-undo steps keep their independent review.
Approvals, queue priority and spending limits still apply. When unsure, ask for the review.

<a id="lane-cards"></a>

## Lane cards, landing turns and times

Added in 15.6. In the source project an unverifiable card silently cost a lane its turn, hand-written times reversed the
order of events, a fresh worker was handed "not started, held" beside "executing", and a reopened lane read as green from
its earlier landing. There these rules live in the Codex guide (`ACP-FOR-CODEX.md`, not included) and in the Claude side's
`references/coordinator.md`; the cards link here instead.

1. A lane card (`.planning/workstreams/dev/lanes/<id>.json`) is the one identity every tool reads. It carries the tree id the gate tools expect, and for a lane in another repository also the repository, the branch and the home branch. A tool that cannot verify a card says so in its output and never falls back quietly to arrival order or an old tip, because an unverifiable card silently voids the nearest-lane turn.
2. When review and suites pass, the card records each time with the SHA it passed on, because the landing target starts there. Speed comparisons count like with like (test rounds per landing, retried groups and their minutes), never batches or jobs.
3. Advice follows the newest review verdict and explicit holds. A held, failed or paused plan shows its hold. Branches of one phase where neither holds the other's tip show as ambiguous, never as a merge or execute step.
4. Every time on a lane card or progress record is read from the event (its commit, receipt or log), never written from memory; a forecast says it is one.
5. When the next step changes, the same card edit rewrites every field it supersedes (state, decision, question, holds); a superseded decision stays only as dated history. A lane reopened after a landing moves the earlier candidate's pass, review and landing records into its history, so no reader or tool takes them for the new tip.
6. Only the lane holding the landing turn runs the heavy gates (full sweep, the slowest browser-test configs, walk build, whole types). Ready lanes behind it keep their cheap checks green and wait, because every landing ahead of them would expire heavy evidence anyway. Lanes ready when a turn starts ride on it as one landing train (at most the train size in the project setup file, for example three): their owners resolve any conflict first, then the turn holder merges them, runs the gates once and lands them as one merge. A red goes to the lane whose paths the failing group reads (the reader check of the [catch-up](#catch-up)); that lane leaves the train and the others keep their green groups.
7. A red file that passes alone on the same SHA (load red), or fails the same way on dev (base red), reruns alone and goes on the card; it does not restart the round, because neither red comes from the lane.
8. A lane that yields its landing turn withdraws its waiting tickets through the gate (a signal to the waiting gate, which records them as withdrawn), never by killing processes. Its workers submit nothing, recovery included, until the turn passes: a worker that recovers a vanished job undoes the hold. `gate-slot.sh` traps TERM and INT and records the attempt as withdrawn; a forced kill leaves no withdrawn record.

<a id="base-runs-mutants-and-ai-path"></a>

## Base-version runs, mutant labels and the AI path

Added in 15.6. In the source project these live in the Codex guide (not included) and in the Claude side's
`references/standard-brief.md` (rules 5 and 14) and `references/quality-rules.md` (Q9).

1. To run a test on the unchanged version, use a throwaway worktree of the base revision (`git worktree add --detach`), never a stash or a file checkout: the stash is one list shared by every worktree of the repository.
2. A mutant's run label names the mutant and the red it expects, so a reader of the gate records tells a planned red from a fault.
3. A live check of the app's own AI names its AI path. Checks before the final one run on the developing agent's own CLI model (Codex: the Codex CLI's model; until a bridge into the local app exists, scripted mode or the CLI outside the app). The final test, and any check that judges the output of the app's own AI agent at any stage, runs on the app's production AI model, because that agent's behaviour depends on its model. Every report says which path each run used.

<a id="tracks"></a>

## Tracks and the daily landing

Added in 16.0, the first version of the tracks era (up to 15.6 every lane landed straight into dev; tag v15.6 is the old
way). In the source project these rules live in the Codex guide (not included) and in the Claude side's
`references/coordinator.md` (Tracks and the daily landing). Its four track tools are not in this package, because they are
built on that project's lanes, trees and folder layout; each rule below says what the tool enforced, so a project can follow
it by hand or with its own tool.

1. **Homes.** A lane card may name a `home`: a long-lived track branch that collects the landed plans of one area (absent =
   dev, the old way). Moving a lane to another track is a card edit. The lane takes in its track, never dev; after each daily
   landing the track takes in dev (a clean merge or an abort, then its bounded check). Another repository's track rides only
   with its session's yes, at the tip it agreed to.
2. **A plan lands into its track after the bounded check** (the source's `track-land.mjs --run LANE SHA`, then `--land`):
   only the test files the plan's changed paths reach (imports and file reads, followed through the reach facts) plus the
   changed types, through the gate, with a receipt. A broad input (a package manifest, a config, an env file) asks for the
   full gate instead. A change set that touches only `.planning/` is a record: no test runs unless one reads that file by
   name. Node test files of the scripts folders run directly; a rerun at the same SHA reuses the rows that passed. The
   receipt counts only for the tip it tested: a moved HEAD, a changed tracked file or an untracked script file voids it, and
   a receipt made against another base proves nothing about the track. The landing is a `--no-ff` merge in the track's
   tree under a per-track lock, with the merge's parents and tree checked afterwards. On Windows the whole gate command line
   stays under the 8191-character limit.
   A joined round (several plans in one branch) whose bounded check would reach most groups, and that is next for the landing,
   takes no track check: with its own end lists, types and stored copies green it goes into the landing branch, whose full run
   is its check. The landing runs every group again anyway.
3. **Tracks reach dev only by the daily landing** (the source's `track-train.mjs`). A 30-minute tick prints at most eight
   lines and the coordinator acts on them: JOIN or NEXT LANDING (cut a landing branch from dev, merge the joining tracks
   oldest first, run the catch-up with the train list, run the landing gate chain once in the landing tree, merge it into dev
   `--no-ff`, record the landing on every riding card in one commit); SYNC (a track takes in dev); HOLD with its reason (a
   half-built plan in the track, a red or untested tip, an owner-only step); ALARM (a track met the join rule a day ago and
   no landing started, or no plan landed into any track for the alarm hours). A track joins when it holds enough finished
   plans or its oldest one waited long enough (the landing card's numbers). A generated board (`.planning/TRACKS.md`) shows
   every track; it is written only when something changed and is never edited by hand.
4. **A red on the landing branch drops one track, never the whole landing**: the track whose change reaches the failing file
   is named (a red that dev's tip also shows, but the file passes there, is placed by that run's receipt) and dropped, and
   the landing runs again without it.
5. **Measures, read in the verdict form** (good; wrong, with its cause; do): plans landed into tracks, tokens per landed plan
   (written tokens, never cache reads), heavy gate hours per landing, repeated gate runs, track age, worktree count and free
   disk, and gate stops at the memory floor. The trial passes when tokens and heavy hours per landed plan stay under the
   landing card's bars.
6. **Sorting.** A pending plan goes to the one track whose paths cover its files (the longest literal prefix wins); a plan
   that spans two tracks stays a leftover with the reason. Sorting is not a review: the plan still gets its plan check.
7. **Merged worktrees go by script, one per tick** (the source's `worktree-cleanup.mjs`): only a tree whose tip is in its
   home, clean, on no active card, idle past the cleanup hours and with no running job. Its receipts and logs are kept first
   (each file capped, a manifest with checksums, one log line per removal); directory links are checked, recorded and
   unlinked before anything is removed, and restored on failure; never a recursive delete through a link. The owner's
   personal checkout, agent-managed worktrees and other repositories are never touched. Git reads take no optional locks.

## Joins of two rounds (acp.53)
- After the merge: `node scripts/codex-acp/repin-join.mjs LABEL --write-conflicts` (`--dry` first: it takes our side of every conflict in
  every unmerged file but .json), then build again whatever is generated from the files, then the test register in a commit after the
  join (its base_commit is the join's own id).
- A test may hold a whole file by its id; it never replays an old text of it line by line and never stores the length of a source file.
- An early run of the joined code on a second computer comes before the landing, when there is one.
- Before a landing list starts, the tests that hold stored values run on the joined tip and are repaired:
  `node scripts/codex-acp/pretest-list.mjs --tip=BRANCH --since=REF "--pins=Stale pin" --reds=DIR --out=FILE`. Give every repaired stored value the
  same words ("Stale pin" here); DIR holds the saved output of earlier landing lists (`.log` files with their RED lines).
- A red counts as repaired only when it was first seen red with its group's own flags (config, workers, portion) and is green with them.

## A landing that keeps its greens (acp.54 to acp.64)
- `node scripts/codex-acp/landing-carry.mjs --dry|--run TIP --part sweep` and `--part beside` run only the test files whose inputs changed since each
  last passed in the landing tree, plus every file nobody can judge. After a repair the same command runs only what the repair can reach.
- Each run also records what every test file really opened, listed or asked for (`landing-reads.mjs`). While none of that and none of its imports
  has changed, the green goes on, also for a test that lists the source folder. The first run only records. A test that starts a program, a
  thread or a native module has no record and is judged by its text. `LANDING_READS=off` switches it off.
- A group that never started (exit 75) runs once more at the end of the same run, and waits while a job that excludes it runs
  (`--wait-until=ISO`, default 12 hours): leave the run going.
- A plan that ended without landing goes into `"closed"` of `.planning/workstreams/dev/OWNER-REPORT.json`, so no report counts it.
- It proves nothing about a read it cannot see (inside an installed package, or outside a package's folder and not declared): run `--full` before
  each release and once a week.
- A stored value that a change renewed: `node scripts/codex-acp/repin-join.mjs --left=REF` names every other file that still holds the old one.
- A red line count of a source file: remove that one assertion, never take the number again.
- No fact about an outside model or service in code (its name, address or a measured number): read it from its settings row, and prove it with
  one made-up row in a test.
- A wrong AI result: read the full prompt that was sent too, not only the code. A cause in a big system prompt goes on a list (the exact sentence,
  the real example, the text you propose, how to test it); it is not changed inside a feature.
