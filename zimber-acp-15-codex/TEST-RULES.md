# Test rules

<a id="correct-tests"></a>

## A test must be right the first time

Standing rule since 16 December 2026, after missed consumers and unchecked text edits broke shared tests across lanes and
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
