# Codex session lessons

<!-- acp-covers:2026-12-14-1517 -->
## Current lesson · 2026-12-14

Preserve green tests across record-only dev commits. Use the normal local project environment and ordinary test output. The shared lock handles heavy work. Return once when the plan finishes or a real blocker appears. Earlier recipes for sealed runs, manual slot releases and proof archives are retired.

Use the [topic index](TOPIC-INDEX.md) for a recurring failure.
Each entry records the symptom, observed cause and reusable response. No access grants.

<!-- acp-covers:2026-12-14-0004 -->
## Fewer calls (2026-12-14 00:04 local time)
The 23:30–00:00 audit found 51 unchanged file reads despite a 99% cache hit rate.
Keep one short read note per task. Read only new or changed lines and return counts
and failures. Wait for handbacks or the watcher. Any timed wait lasts at least five
minutes. End each group and worker with its plan. Report average input context per
call alongside weekly usage and pace.

## Leave time for owner messages (2026-12-13 23:50 local time)
<!-- acp-covers:2026-12-13-2350 -->
A turn that started at 23:10 ran past 23:40 and delayed an owner message. Spacing out
automatic wakes cannot interrupt a long turn. End every coordinator turn within about 10 minutes of starting, even while workers or tests
are running. Leave them running and yield to the owner. Check the collaboration inbox at
turn start and at least every 10 minutes, including between turns. An inbox check alone
does not require a full round.

## Keep context available for decisions (2026-12-13 23:41 local time)
<!-- acp-covers:2026-12-13-2341 -->
<!-- acp-covers:2026-12-13-2351 -->
**23:51 local time · Replaces the 23:41 chat and worker rotation rules.**
Changing workers mid-plan loses useful context. Keep the same worker until the plan
ends. Start a fresh worker only for a new plan. Give noisy work to short helpers,
keep summaries to 15 lines and read only changes after the first read.
<!-- acp-covers:2026-12-13-2356 -->
**23:56 local time · Owner cancelled the transfer.** The sole coordinator is **Read coordinator start instructions**.
Leave the hidden chat idle. Dispatch and arm the watcher only here. Use automatic compaction.
Switch chats only if the VS Code panel goes grey or stops receiving owner messages,
or at a quiet moment at most once per day. Tell the owner the new chat’s name
**before** switching. Checkpoint active work and keep only one dispatcher.

## Recover work without duplicating tests (2026-12-13 23:10 local time)
<!-- acp-covers:2026-12-13-2310 -->
The 23:06 reload left a stale 627 test slot while the second-PC group survived. An empty test receipt is not a pass. Verify the process identity and check for actual case results before reassigning a slot. The 626 K10 checks and save had finished before the reload. Resume the next eligible suite.

Before asking the owner, add the question to the owner questions list. Start the chat message with “QUESTION FOR OWNER” on its own line. Record the dated reply. Only the coordinator asks.

## 627 signed-in check (2026-12-13 23:03 local time, scope replaced at 23:10)
<!-- acp-covers:2026-12-13-2303 -->
For 627’s signed-in check only, the owner’s 23:03 approval replaces the server-side loopback restriction below. The local server may sign in the approved test account and read only the existing 628 test job and its media from the hosted test backend. Verify test mode first. Keep the browser on loopback. No other data access, job changes, paid generation or activation. The 23:10 amendment now covers every lane.

## Keep automatic signals out of the owner’s way (2026-12-13 22:23 local time)
<!-- acp-covers:2026-12-13-2223 -->
Repeated wrapper releases produced 22 slot notices. Group pending signals and measure 90 seconds of idle time from the end of the last turn. Owner messages take priority. Preserve each real lead handoff. Reuse 628’s test job and harness over loopback for all signed-in screen checks. Never start paid generation for these checks.

## Keep the second PC useful during main PC finals (2026-12-13 21:32 local time)
<!-- acp-covers:2026-12-13-2132 -->
A successful transfer can leave both remote slots idle. Test the next lane on the expected landing now. Reconcile the tested tree with actual dev after the merge, and re-test if it changed. Count live jobs separately from prepared work and assign workers by started plan so an active lane cannot conceal an unattended plan.

## 2026-12-13

<!-- acp-covers:2026-12-13-2036 -->
**628 pricing hold replaced at 20:36.** Missing usable Turbo pricing stalled a local landing.
Pricing and billing never block saves, merge checks or local dev landings. Record missing or
unconfirmed prices, inactive Admin price rows and quote mismatches with the best-known rate
for step 8. Mark untested price-dependent screens deferred, never passed. Continue all other
checks with the same spending caps, Admin and release limits. Verify later against lane records,
the provider’s website and usage/billing API, measured regression spend and the billing phase.

<!-- acp-covers:2026-12-13-1927 -->
**628 media evidence.** With media blocked, the page proved only the controls inspected.
Require actual image decoding for thumbnails and advancing video frames for playback.

<!-- acp-covers:2026-12-13-1902 2026-12-13-2110 -->
**Order 20 · 21:10 amendment.** Decisions left in chat went stale, but docs-only commits moved
dev during 628 final testing twice (19:12 and 19:31 local time). Update live cards and mark replacements
immediately. Replace same-round commit timing with path-only dev commits just before final full
testing or right after landing. Keep dev fixed in between. Consolidate every three hours.

<!-- acp-covers:2026-12-13-1725 2026-12-13-1803 -->
**Idle capacity.** A low-memory serial order outlasted the shortage, leaving lanes waiting with
free RAM and an idle second PC. After two rounds constrained by an owner order, ask in chat with
waiting lanes, RAM, slots, second-PC use and the proposed change. Keep the order until changed.
The 18:03 limit replaces the 17:25 main PC rule. One big main PC test at a time. The 12 GB build
runs alone. Use independent second-PC suites on exact saved commits in parallel.

<!-- acp-covers:2026-12-13-1500 -->
**Order 19.** Lanes drifted 400–860 commits behind local dev. The short startup cards
omitted [§9 step 2](ACP-FOR-CODEX.md#9-the-merge-procedure-a-lane-into-dev) and the report
lacked a commits-behind metric. Track `git rev-list --count HEAD..dev` per lane. The sole
writer merges dev into every open lane at least daily, before any full gate even one behind, and earlier
if more than 150 behind or dev changes a shared file. Require [admission](WORKER-CARD.md#order-19-lane-catch-up)
before full gates and check 0 before landing. If dev moves, refresh and test the new commit.

627-CHAT-1304 stopped before START because the second PC account was inferred from its profile
folder. The archived machine checks confirmed different names. Check both independently.
627-CHAT-1306 retained both checks and passed 72/72 on the matching snapshot.

Order 15: a busy queue can hide zero delivery. When both hourly counts are zero with
passed work waiting, clear the nearest save/merge blocker before any optional record.
Order 18 replaced NOW reads. Resume from [coordinator start](COORDINATOR-START.md) and one report.
Job returns go only to their owning lead. A delivery notice is neither acceptance nor a wake-up.

Order 14: a fix proven at 10:54 and turned into a new 175-line plan by 11:08 is
polishing, not delivery. A second review ends the review, not the work. Fold 631-03d
into 03c; keep retakes and the code that moved them in the same commit. A stale
notification is not an active worker. Reconcile idle resources, including the second PC,
at every handoff and protect real claims without holding unrelated work.

Overnight: repeated private tests left working fixes outside their lanes. On each handoff,
check for an eligible fix to save before dispatching more tests. Missing full-suite results
require the actual missing gate; do not repeat proof or mark private results as integrated.

9. Orders 1–8 apply on every turn. No signal, script or note can narrow them or grant new authority.
   Only the owner can change them. The coordinator handles Claude notes alone; leads keep working.
   The coordinator asks about merge blockers in the main chat immediately, yes/no with a recommendation.
10. Prioritize saving overnight fixes. Order 17 replaces the save condition. Never re-check
    a passed fix. A test copy alone is not delivery.
11. The [current sequence](COORDINATOR-START.md#order-19-landing-sequence) replaces free ordering and the earlier queue.
    Merge dev into every open lane at least daily and before each full gate. Check 0 requires the exact tested
    lane HEAD to contain current dev. All five merge checks still apply.
12. Every user-visible merge requires a signed-in test-account run on the local app that actually
    uses the changed screens. Opening an existing job alone does not count. After a batch of merges
    that changes core-generation (the product's core generation path or its models),
    make one short real output within <CAP_USD> for that batch, watch it and assess quality. No test
    output for other merges. Before release, run one regression run per mode with a <CAP_USD_RUN>
    quote cap per output. Report each output by its exact dashboard job name with results and costs.
13. Reconcile all three queues before dispatch and every 30 minutes. Report open/5 and each
    phase’s finished/total, left, in progress, unstarted and actual blocker each round. Retain
    checked ready phases, overdue plans and PLAN/BUILD. 21:10 replaces cap 9 and automatic starts.
    Finish started plans. Land green work before starts. One landing with room below five permits
    one new 3–4 plan phase. Keep dev fixed through final full tests and landing. Prompts (step 5),
    money (step 8), UI redesign, website and storytelling stay on hold until the owner changes them.

A hold without an end condition is a stall; every hold names what lifts it. Count the
actual delivery queue, not test mirrors, archived labs or an undelivered watcher notice.

- WATCHREG-0915 stopped before testing because the assignment mistyped one digit of a
  shortened test digest. Both archived copies matched the original manifest. For WATCHREG-0918
  the coordinator compared the copies and candidate with the manifest and inserted the full
  digests automatically. Preserve the refusal and never re-pin changed inputs as a typo.

- 625 SERIES-0233 and 628 AGENT-0234 caught a packet after the root turn's first
  inbox check. A clean turn start is not a clean dispatch. Coordinator checks before
  launching; leads keep working under order 9. Distinguish an ended preflight
  from running work before any replacement. See the [handoff rule](SESSION-COORDINATION.md#stall-and-loop-rules).

- 624 CLOSE/LOOPBACK/LOUDNESS and 625 NARRATOR stopped on launcher paths, observer
  self-counting and a missing Chromium flag. Verify these prerequisites before the slot.
  A proven local harness error gets one safe correction in the same lead under the
  [dispatch rule](SESSION-COORDINATION.md#stall-and-loop-rules), not a new lead per fix.
  Keep both results. Never recast an access denial or a failing product case as setup.

- Replaced on 2026-12-14. The 631 KB builds used much less memory than the former default admission check assumed. Keep verified manifests and receipts. An admission refusal proves no test result.

- 628-03 gate.ps1 and 625 voices.ps1 were refused before tests. A writable Bash queue
  does not imply local .ps1 execution. Check policy read-only at preflight. For new eligible
  gates prefer the plan's documented native Node/npm.cmd runner inside gate-slot.sh from
  the outset. Do not retry denied steps, change machine policy or count a launcher as a test.

- Single-probe briefs exhausted two lanes in minutes. Assign the failure, fix and gates
  together, with a fallback and disjoint executable helper tasks. Confirm overlap via TEAM.
  The three-hour watch stopped progressing when a queued message outlived its 20-minute
  pickup window. Overnight, keep the same exclusive foreground timer checking for the exact
  ACK until the chosen deadline. Never duplicate a send or infer pickup from a claim.
  Check Claude's advice against actual work; fix the mechanism, not just the written rule.

- 23:48 sawtooth: 15 coordinator tests ended together and delayed receipts kept returning
  after reconciliation. Completed helpers do not pull the next plan. Give each disjoint,
  runnable lane a bounded independent lead and a completion signal. On a red result name the
  fix owner, next unmet gate and deciding test. Never count a watcher, empty RESULT, reserved
  lead or old notification as execution. Do not copy one bug into multiple plans.

## 2026-12-12

- 628-04-REGEN-2337: a 5 s timeout during cold import let earlier calls finish in the next case's
  fixture. A correct error message did not prove zero writes for that case. Preserve the primary
  totals and check per-case counters in the unchanged isolated file (ISOLATE-2340: 4/4).
- 631-OFF-SELECT-2331: a hand-built CommonJS loader ran a bottom import too late; no component
  rendered. Verify module import semantics with a synthetic control before treating a loader error
  as a product failure. OFF-ESM-2334 verified seven renders; browser hydration tested separately.

- 631-UI-2316: the first screenshots after clicks still showed Overview. Verify route and content,
  not an elapsed delay. The later Assets reload matched 18/18 assets and identical pixels; guarded
  pricing and engine reads remained outside the result. A successful runner exit is not a full pass.
- 633-01 and 626-02: arithmetic alone missed real generator end frames and Chromium edge behavior.
  Run the actual consumer with positive and negative controls before further analysis. For side project B,
  verify the child identity can read each required checkout before reserving a slot; stop on refusal.

- Drafts accumulated without fixing the user path → approvals and analysis displaced tests. From 23:16, every active lane needs a code commit, actual test run or merge each 30 minutes. Fix a missed interval first and log its cause. Run the decisive test; never count a report. A held lane is not an active one.

- Long chains of short reviews displaced execution → each stage waited for reassignment → one lead owns the authorized plan through tests. After two non-execution steps apply the 30-minute loop check in SESSION-COORDINATION.md; record unrelated findings separately. Never silently skip a mandatory gate.
- 626-03a scratch transfer failed before lint → PowerShell serialized a file object and the subsequent binary payload was not intact → verify a plain byte source and digest before drafting; never reconstruct mixed output or count a transfer as a test. Preserve the refusal and stop the chain.
- 624-02 launchers 0134/0139: an inline shell split PATH at a space; a file-based launcher reached Node but the TMP suffix check assumed forward slashes. Git Bash can convert a drive path to backslashes for native Node. Pass quoted paths via a script file, log the child PID and scoped scratch paths, and compare the real path and directory identity against the independently expected private directory. Test wrong directories and paths with spaces before taking a slot. An admission failure is not a browser run.
- ITEMX-ARC-KEY-2308 stopped on the same PowerShell object → 2312 used an explicit UTF-8 string from Node fs.readFileSync, emitted as JSON with diagnostics separated. Verify typeof string, input SHA, exact replacement and reverse including trailing newlines. Never use a combined log as the source.

- 627-CAPTURE-2240 wrote a partial synthetic file → Node 22.23.2 denied fsyncSync at capture.mjs:75 despite scoped write permission → for future capture assignments check all required durability operations under the exact runtime/profile first. Stop on refusal; never credit unsealed bytes, bypass the flush or reuse the attempt.

- Small tasks kept ending at handoffs → isolated assignments → give a lead the checked sequence through gates, real-app evidence and merge readiness, with explicit stops.
- Helpers drained after receipts → single reserved successor → verify the ended claim, then refill all safe lanes before recording; aim for 6–8 useful helpers.
- No completion left to wake the coordinator → event-only dispatch → arm one bounded 20-minute capacity check, verify pickup and stop on uncertain delivery or handback.
- Tests and reports displaced dispatch → coordinator waited on shells → leads own tests and signal results; dispatch before reporting, reconcile exceptions rather than polling.
- Replaced on 2026-12-14. Per-config RAM floors delayed work. Use separate output files and one heavy run.

- An unfamiliar problem need not wait for two failed fixes → check current primary sources early, then prove the approach against the installed versions and a local regression case (ACP §2.3).
- A green suite hid a missed UI timing target (626-04); the archived runner read PW_CHANNEL but the current one does not → verify the browser, the real path and timing before a user-facing merge. Record missing proof on the board.

- A side project A probe stopped before launch → new evidence folders changed its frozen inventory despite disjoint paths → treat a frozen-tree assertion as a whole-worktree read lock. Complete the evidence commit first and pin that exact revision. No wildcard exemptions.

- An external packet stalled an unrelated helper → inbox ownership was unclear → coordinator alone handles the packet and explicitly releases waiting leads after verifying zero pending. Log the cause with the rule change in one local commit.

- Owner missed decisions → questions left only in files → ask in coordinator chat at the end, recommendation and yes/no, repeat urgent decisions first.
- Restricted Git refused ownership → profile differed → after the owner's standing answer launch a fresh standard lead, check capabilities before assigning work. Never change trust or reroute.
- Replaced on 2026-12-14. Keep light tasks moving independently of memory measurements.
- External leads looked idle → a report file cannot wake another chat → reserve next work, arm a one-shot terminal receipt notification and confirm handback before dispatch. No duplicate or infinite retries.

- A test timed out before a shared-state assertion failed → possible interference → preserve the first failure, run the file alone and the full unchanged suite with controlled timing before editing. Never waive a hash failure.
- Serialize full type checks with other heavy work. A heap exhaustion error and a shortage of machine RAM need separate diagnoses.

- Missing optional Git ignore warning alone → verify exit and requested data → distinguish from an ownership refusal. Fresh 629 START at 396536958b succeeded with the normal account; no Git configuration edit.
- Wrapper exit 0 while remote work continued → shell success is not a terminal job → verify numeric exit, worker verdict and final HEAD before releasing or reassigning. The same applies to empty result files created on launch.
- Several opinions, no fix → duplicate reviewers → one independent check, one narrow re-check; test disputed behavior.
- Permission question marked NO-GO → mixed authority and technical review → keep an explicit decision list, not a review loop.
- Entire lane paused → one task awaited consent → split off an independent checked task with a distinct writer.
- Parallel workers colliding → shared tests, outputs or prerequisites → reserve paths and test slots; reduce concurrency if nothing else is ready.
- Local merge followed by an automatic push → stale handover default → stop on local dev until the full release is tested and its push explicitly approved.

## 2026-12-14 | Heap ceilings and actual memory pressure

The former startup and in-run thresholds are replaced. Lane 627 stopped just 2,408,448 bytes below a preflight target before any screen opened. A heap limit sets a ceiling on old space. It cannot predict free RAM requirements. Run one heavy job at a time. Monitor actual free RAM while it runs. If free RAM falls below 4 GiB, stop that job safely and verify that its children exited. Do not require calibration or a peak to start.

Use Claude’s original test list and local commands with test mode and test keys. No production writes. Stay within <CAP_USD> per check and <CAP_USD_RUN> quoted per regression run, or any lower job limit. Network isolation is a follow-up improvement. It does not gate local merges. Land on local `dev` one lane at a time, **629 → 627 → 633 → 617**. Report each merge in chat. Keep the agreed tests, real-app acceptance, independent check and merge checks.

## Shared blockers and dispatch ownership (2026-12-14 02:18 local time)

The shared-blocker rule moved to [COORDINATOR-START.md](COORDINATOR-START.md) on 2026-12-14. The example was the common browser isolation problem in 627, 633 and 617. Signed-in acceptance remains separate.

When a group parks, record who owns its ongoing duties. MAIN owns second-PC dispatch while G2 is parked and delegates one named operator per job. If the machine stays idle for 30 minutes, check eligible work, signed inputs, permissions and resources before dispatching. A live heartbeat alone cannot establish readiness.

## Confirm a live watcher after the launch tool exits (2026-12-14)

PID 35780 stopped reporting at 08:13 despite a lease until 11:12. The slot stayed idle after handback. The process exited with a JSON parse error. Tool cleanup was not established as the cause. Run the watcher in a separate hidden host, verify the command and an advancing heartbeat after the starter exits, and provide bounded recovery. Isolate malformed lane updates without granting a release. Treat two missed heartbeat intervals as a fault even when the lease is current.

## Night workload, 2026-12-14

Three workers averaged 141k to 155k input tokens per call overnight. Save a progress card at a completed test set or plan and hand off above about 120k. Keep full output in scratch files. A busy test slot leaves room for planning, code and reviews. Before the owner leaves, close delegated decisions and consolidate the rest. The live rules are in COORDINATOR-START.md.

## 2026-12-14 12:21 local time | Browser startup across 627, 629, 633 and 617

Give a shared test setup one owner, a deadline and a fallback. Count the affected lanes and elapsed time. After two hours across two or more lanes, review which restrictions the tests actually need and time-box the next decision. Choose the simplest approach that still enforces those restrictions.

In 627 a synthetic child stalled on pipes before Chromium started. The process record was incomplete. That evidence did not justify disabling the browser sandbox. Verify what local guards cover in child processes before reusing them. Keep sealed tests separate from approved signed-in reads.

## 2026-12-14 18:33 local time | Recheck every lane after a rule change or landing

Workers recorded blockers once. When the rules changed, nobody revisited the idle lanes. The coordinator copied the short queue from the card and missed engine phase 9326 with 15 built plans. Obsolete memory and browser evidence requirements also kept 631, 625 and 632 on hold.

After every owner order that changes a rule and after every landing, the coordinator reviews every row of [DISPATCH-BOARD-NOW](../workstreams/dev/DISPATCH-BOARD-NOW.md), across all repositories. Compare the full set of open phases with the queue, including rows with missing, invalid or stale status. Resolve those rows with the lane owner or landing record. Never drop a phase because its row is unreadable.

In that same round, recheck every blocker older than the latest rule order against the current requirements. Remove superseded conditions, keep real failures and dependencies, and assign the next available worker where work can resume. A new timestamp alone does not count as a recheck.

Record each open phase exactly once in the coordinator's [dispatch board](../workstreams/dev/DISPATCH-BOARD.md), either in the merge order with a concrete next step and owner or on hold with a reason dated after the latest rule order. Reconcile the count with all open rows before ending the round. Lane owners update their own status files. The generated board stays read-only.

## 2026-12-14 19:15 local time | A filtered walk hid a broken page

We interpreted “browser on loopback” as a reason to block the app’s network. The filtered 633 walk treated HTTP 200 for the document as proof of a working page even though the user saw “Something went wrong”. The restrictions prevented normal data and asset requests, and the app lacked a connected background-job server. The response proved only that the document arrived.

Use the approved test account and its limits for safety. Follow [Testing a running app](WORKER-CARD.md#testing-a-running-app), verify the services and real signed-in data, then judge the visible content and controls. Treat the filtered 627 and 633 walks as inconclusive.

## 2026-12-14 19:56 local time | A fresh heartbeat hid an unused machine

At 19:55 the second PC had received no new job since 01:04. The report showed a current heartbeat, zero recent unresolved jobs and twelve older records without their names or ages. One review had been reporting “running” for over two days. The card consolidation had removed the second PC from both active cards.

Report the last dispatch, idle time and every overdue result. Check the remote evidence before retrying or closing a job. Assign eligible work to idle resources each round. When consolidating cards, compare the before and after inventories of orders, machines, services and accounts.

## 2026-12-15 | Speed and cost rules, with their reasons (Zimber ACP 15.2)

These rules came from one day of measured delivery: a landing at 05:31 local time, then about 14 hours with no landing while
the weekly meter rose from 2% to 24%. The live wording is in COORDINATOR-START.md and WORKER-CARD.md.

**Long jobs survive their launcher.** A build's recorder vanished with the worker that started it; only the shared gate's own
record kept the exit code. Start long builds and signed-in walks under a detached supervisor. Save the command, candidate,
start identity and evidence path at launch, and publish the exact exit and end time atomically on success, failure or guard
stop. The watcher picks up finished or interrupted jobs after a restart. A missing process or a free slot proves no result.

**The coordinator decides; workers inspect.** 487 of 1,007 coordinator calls inspected logs, evidence and code at about 176k
tokens each: about 86M tokens, half of the coordinator's input. Decide from owner messages and one report, and send inspection
to small fresh workers that return at most 15 lines. Many tiny helpers only move the cost (helper starts and follow-ups later
used 63% of coordinator input), so give one named worker each topic through execution, verification, save and result.

**One call per wake.** Four routine calls per wake cost 205 calls and 36M tokens, about 700k per quiet wake. One
`check-collaboration-inbox.js codex --round <KEY>` call now does inbox, acknowledgement, report and re-arm.

**Count every kind of poll.** Two workers spent 55% and 33% of their tokens re-checking running tests while the short-wait
counter showed zero, because it missed wait-cell and empty write_stdin polls. Wait once or hand the job to the watcher.
Unchanged rereads (43 in 30 minutes) are fixed the same way: keep the last revision you read and read only the changes.

**Re-reading is the main cost.** Fitting the weekly meter over 38 two-hour windows, weighting cached input at 1/20 of fresh
input explained it best (R² 0.944, about 1.2 points of error per 2 hours, against 1.7 with cached input free). By that weight
about 60% of the cost was cached input, 24% fresh input and 16% output. This is an estimate, not a billing rule. On one day
about 9,100 model steps averaged 102k tokens read for 340 written, and 62% wrote under 300. Every poll and every small step
pays for the whole context again, so fewer, larger steps and short contexts save the most.

**Remove waits, not only check time.** One lane showed 862 minutes elapsed: 358 with an active receipt, 505 without one (423 of
them between steps). Builds took 157 minutes over seven runs, walks 91 over six, sweeps about 126. Faster checks leave the
waits between steps intact. Report elapsed time, work and gaps apart, remove the largest evidenced delay daily, and start the
next eligible step as soon as one finishes. A gap is an upper bound: it does not prove that nobody was working.

**Reuse by input key.** A quick walk build (3 minutes) followed by full type checks reusing it (5.6 minutes) cut the pre-walk
build path from about 28 minutes to about 9. Rebuild only when app inputs change. Test keys include every tracked file,
because many tests read planning text directly and an import graph misses those changes. At landing, green results on
identical input keys count; run only the missing or mismatched parts. Partial evidence never replaces full coverage.

**Step aside instead of retrying.** The earlier pause gated only walks, and a lane could lift its own pause. That day one lane
used about 207M tokens and about 60 workers, and 7 of its 9 walks failed, while a ready lane waited behind it. A lane now steps
aside at 3 hours from landing prep, 3 completed feature walks or 70M tokens without a new pass (70M rounds up the costlier
measured landing, about 69M). LOW CHANGE (2 hours and at most 50 changed app lines) is checked first. A stepped-aside lane
keeps one diagnosing worker, records the observed cause and the changed next step, and yields the shared gate to lanes closer
to landing; overtaking is bounded to tickets within 30 minutes so the fix cannot starve. The first return follows the written
plan; a second return the same day needs an independent reviewer's yes or the lanes ahead to have landed. The rule never
stops running jobs, never changes merge criteria and never blocks a green merge.

**Every hold needs a step that can clear it.** A lane was held for a check whose own forecast already exceeded its deadline, so
waiting could never clear it. Fix such a risk or log it as a product risk, and give the slot to the next lane.

**Setup errors are fixed that round.** Windows settings, missing tools and blocked scripts (a script policy blocked the second
PC's job submission, so one machine sat idle) are setup errors: repair the setup or report the exact issue in one line.

**Safeguards cost less than the loss they prevent.** Test-only safety code added to the app during acceptance widens the scope,
reopens passed checks and ships test machinery. Use external tools instead.

**Failures are classified at once.** Fix lane regressions on the lane. Compare against one exercised dev control per build and
track identical dev failures apart. Retry a flake once and investigate a recurrence before a third attempt. Each new failure
kind gets a card rule and an automatic check. Quote the first failure verbatim and link the full log, so a summary cannot hide
the cause.

**Save rules at once.** Rule and ACP-script edits were batched for a daily commit and sat uncommitted. `acp-save.mjs` now runs
the mapped tests and commits the named paths as soon as they pass. A file uncommitted for over 30 minutes is reported as a
MISS; the threshold is for reporting only, so never wait for a timer, a landing or a daily batch.

**Free reversible work does not wait for the owner.** On the approved test account, record why a free, reversible read is
needed and proceed. Use the stored provider keys through the app's own reader; never ask the owner to create or copy a key for
a check, because the manual work costs more than the risk it removes.
