# GSD-ACP changelog

GSD-ACP is GSD 1.11.1 (get-shit-done-cc) as
tailored for this project; `VERSION` carries the marker. Every change against 1.11.1, by file.
Source: the Commits tables of 12-01 to 12-04 (`.planning/phases/framework/`); per file,
`git log -- PATH`. This file quotes removed patterns, so every grep gate excludes it.

## 1.11.2-acp.71 (2026-12-31; public Zimber ACP 16.13)

Joins first. The other half's 129 framework commits of four days were read against the records: what brought a finished plan stays, what only measured or taught goes.
- What was wrong: ten hours cost half a weekly limit without one join while 138 to 181 finished branches waited; 68 of 86 red test files of that
  day were missing files; a killed run lost nine green groups; 72 dead reservations stood in the records; 47 of the 129 commits were lessons.
- flow.mjs (new): joins in 24 h, finished branches that wait, plans nobody owns. JOIN FIRST after 3 hours without a join. `--start=KIND --plan=LANE` refuses a
  helper without a new fact and the same blocker a third time. helper-load.mjs prints its line in the tick, and raises no alarm while joins come first.
- Complete inputs (a rule here; the tool is part of the source project's track tools, which stay out): every file the tests read is checked and fetched
  before the first group; what is missing is named and nothing starts. Each group writes its receipt when it ends, so a killed run keeps its greens.
- connected.mjs (new, in the Codex half's scripts, read by the plan tracker): code that no entry point reaches is reported "built, not connected", file and name, until the home
  branch reaches it. It never blocks a join. Entry points: `connected` in `.planning/acp-limits.json`; without it the check says it is not set up.
- heavy-jobs.mjs: a launcher that died is closed as lost with the time of its last sign of life, at each report.
- Retirement (a rule here, the tool stays out): a plan closes by its records (reviewed tip, merge, no open blocker), never by the wording of its card.
- wake-steps.mjs: alarm when the coordinator's context passes about 100k. acp-save.mjs: a lesson needs a named test, a day of its own and room on the page.
- Not taken over: the source's half-hour windows and scores. 29 windows of them saw no join, so they are deleted there.
- coordinator.md, The day, rules 1, 3, 8, 9, 10; standard-brief.md. Both are shorter than before.
- Action: re-pull. Set `connected` in acp-limits.json. A coordinator runs `flow.mjs --start` before each helper.

## 1.11.2-acp.70 (2026-12-29; public Zimber ACP 16.12)

Working helpers are counted against the open plans.
- What was wrong: the checks followed the next release only and called idle capacity a low point. In the source project one to three helpers worked
  for six hours beside 57 open plans. The other coordinator's search for work had printed zero in 72 rounds, because its planning gate was a file
  more than two weeks old and its list was fixed by hand.
- helper-load.mjs (new): helpers at the same time (middle of the 5-minute counts), per chat, for Claude and Codex, against the checked plans of the
  tracker. ALARM under 3 with open plans; no log, no table or an old table is said, never "fine". `--hours` shows every half hour back. The self
  tick prints its line.
- coordinator.md, The day, last rule: fill free places at every wake on all stages, one lead chat per track, gates and holds carry a date, "in
  progress" is work now. From the Codex half: one writer per file area, an unknown plan is checked, a proposal nobody follows for two rounds is an
  alarm. Watching is a script that wakes the AI once per new fact; no helper and no AI loop watches (a rule: the tick watch does this for
  Claude, the Codex watcher does not hold back every quiet wake yet).
- The monitor's checklist, item 4, asks for the same count. Test: helper-load.test.mjs (9).

## 1.11.2-acp.69 (2026-12-28; public Zimber ACP 16.12)

The disk is cleaned by the tick itself.
- What was wrong: coordinator.md said the self tick runs the cleanup of merged folders, and no line of the tick did. Nothing had been removed for
  five days, 16 folders waited, and the disk fell to the gate's floor of 50 GiB during a paid test. The warning only asked a person.
- disk-keeper.mjs (new, in the self tick): starts under 65 GiB, up to four folders a round, then old scratch; says why the rest is kept; a failing
  tool is an alarm; never --force; silent with enough space; does nothing while Codex coordinates.
- For this package: the tool that removes is your own, named in `cleanupTool` (`.planning/acp-limits.json`) or `ACP_CLEANUP_TOOL`. Without it the
  line says so. The source project's tool is bound to its own folders and stays out, as before.
- The test reads the tick and fails when the starter is missing. The landing rule on merged worktrees asks the same of every "the tick does X".

Also in this release, shared with the Codex half (its acp.71): a heavy run counts as passed only when its ticket shows that a command really
started and ended (`heavy-ticket.cjs`, `heavy-detached.cjs`); a zero without that proof ends with exit 70, GATE_NOT_CONFIRMED. A detached run of a
lane without a card checks the branch it stands on instead of guessing among branches with the same number.

## 1.11.2-acp.68 (2026-12-27; public Zimber ACP 16.11)

The coordinator's own wakes are counted. Taken from the token repair of the Codex half, measured before and after.
- What was wrong: the coordinating chat did work that belongs to helpers, and nothing counted it. Codex: 50 steps and 9.41M input a wake, 39% of
  all tokens; its own counter was silent because the log had outgrown the reader. After the repair, two checks in a row: 6 to 7 steps, 1.0 to
  1.4M, 18% and 11%. Claude the same day: a median of 4 steps, but 7 of 39 wakes over 15 steps, the longest 53.
- wake-steps.mjs (new): steps and input of each wake from the session's log, the owner's turns apart. ALARM: a median over 8, a wake over 15, unknown
  usage. It reads only the end of the log, which can grow to gigabytes, and says when that is too little. The self tick prints its line.
- coordinator.md, The day, last rule: at most 8 steps a wake, one lead helper for joins, reviews and runs, a fresh helper for a new task, one
  bundled packet per check, steps without a named need start side by side, a tool blocked by old records says so.
- Test: wake-steps.test.mjs (6).

## 1.11.2-acp.67 (2026-12-27; public Zimber ACP 16.10)

Parity of the two halves. Text only for this package: what was wrong is that the warnings of the 30-minute self tick never reached a Codex
coordinator (its rounds print their own report), its cards did not send workers to the builder rules, and nothing said what to read first at a
handover. The Codex half now says all of that (`zimber-acp-15-codex/CHANGELOG.md`).

## 1.11.2-acp.66 (2026-12-27; public Zimber ACP 16.10)

- Waiting no longer costs a helper its whole context again. Cause: a helper's cache lives 5 minutes from its request and the calls of one step
  run one after another. Measured on one night: 9.25 of 35.5 million written tokens were written a second time after an expired cache, 50 of 55
  times after a step with several calls, mostly two waits. Over 6,400 steps the cache was kept in every step under 300 s and lost in every one
  from 310 s on.
- `wait-run.mjs`: several `--file` in one call (the first that ends, or `--all`). All calls of one helper step share 280 s; the step is read from
  the helper's own transcript. Outside Claude Code `--max` goes up to 290.
- `wait-guard.mjs` (new): a hook before Bash that refuses a helper's second waiting call of one step, in one sentence with the right command.
  `install-context-guard.mjs` adds, shows and removes both guards. Neither is active until you run it.
- `wait-cost.mjs` (new): the table of reloads by cause, warm waits, and one line to compare between nights.
- standard-brief: rule 3 (one waiting call alone in its step) and rule 20 (only reading calls side by side, never beside a wait). The two rules
  pulled in opposite directions before.
- `tick-watch.mjs`: the rename of its state file is tried again for about 2 s while another program holds the file.

## 1.11.2-acp.65 (2026-12-26; public Zimber ACP 16.9)

- The tick's "NEVER STARTS" names only a job that is on the gate now: its ticket in the queue, touched within ten minutes, or a slot of its own.
  Before, the record a dead job had left could be named when another program had its process id by then.
- `heavy-ticket.cjs` exports `tellLeftovers(main)`: one line that names, once, the records of jobs older than a day that are not running. It
  never deletes a record. The source's worktree clean-up prints it; this package ships no clean-up, so call it from yours.
- `owner-report.mjs` and `plan-tracker.mjs` take a list `"closed"` from `OWNER-REPORT.json`: a plan that ended without landing counts nowhere,
  also when a branch holds its summary.
- One summary for several plans (`NN-NN-NN-SUMMARY.md`) counts for each plan it names. Before, it counted them as not started.

## 1.11.2-acp.64 (2026-12-26; public Zimber ACP 16.9)

- `pretest-list.mjs` reads each Vitest config with the reader `landing-carry` uses, so it sees files added with `.push()`; a config that reader
  cannot read runs whole. Before, it read the include line as text and missed them.
- A build that holds its turn and lacks a little memory goes on waiting: short at the last measure, it comes back instead of giving the build
  up, and after its half hour it waits on while less than 0.1 GiB is missing or the gap shrinks, to its `--wait-until` at the latest.
- A group of a landing list that never started (exit 75) runs once more at the end of the same run. While a running job excludes a group (a
  signed-in walk, a build) the group waits as long as that job runs, and its 45 minutes start again, to the end of the list at the latest
  (`landing-carry --wait-until=ISO`, default 12 hours; handed to the gate as `ACP_GATE_LIST_UNTIL`).

## 1.11.2-acp.63 (2026-12-25; public Zimber ACP 16.9)

- `pretest-list.mjs` names the tests that hold stored values too, not only the changed test files: `--pins=TEXT` (every test file that holds
  the marker of an earlier repair), `--reds=DIR` (every test file an earlier landing list named red). Both sets grow by themselves.
- Why: a landing list of the source went red in 11 test files over 40 minutes. None was a fault of the app: each held a stored text, hash or
  field list of code the round had changed on purpose, and no early list held them.
- Rule: whoever joins a round runs this list on the joined tip and repairs the stored values before the landing list starts.

## 1.11.2-acp.62 (2026-12-25; public Zimber ACP 16.9)

- The queue says it when a waiting job can never start: "NEVER STARTS: LABEL needs N GiB, the most free memory of the last hour was M GiB; way
  out: ...". `gate-slot.sh` prints it once when the wait begins; the half-hour tick names each such job once.
- One rule in `heavy-ticket.cjs` (`neverStarts`). The most free memory of each ten minutes is kept in `.deploy-temp/free-hour.json`. Nothing is
  said while those figures reach back less than half an hour, for a job that fits, or for a record that cannot be read. It only says it:
  admission, order and waiting are as before.
- action: add `"NEVER STARTS"` to the `wake` list of your `.planning/ACP-SETUP.md`.

## 1.11.2-acp.61 (2026-12-25; public Zimber ACP 16.9)

- `landing-carry.mjs` carries single files also for a Vitest config that holds `exclude`, `hookTimeout`, `globals: true` or a const extended
  by `include.push` lines before or after `export default`. Before, such a group stood as one "whole" entry and any red or new tip ran all of it.
- Measured in the source: 64 of 82 repeated test minutes were two such groups, run five times whole.
- A config with an environment of its own still runs whole. A config the reader does not know still runs whole.
- The first run after the update runs those groups once, then carries them.

## 1.11.2-acp.60 (2026-12-25; public Zimber ACP 16.8)

What steers the work lives in git, in one copy that runs from there. This entry and those below it down to acp.54 came with one public
release. action: `FRAMEWORK.md`, What you rewrite yourself.

- The self tick runs from its folder in git (here `tools/codex-health/self-tick/`); `.deploy-temp/tick-watch/` of the main checkout holds only
  its state: the list of understood failures and the log. `self-tick-in-git.test.mjs` fails when a program the tick calls is not in git. Why: in
  the source the tick ran from a folder outside git beside a copy in git, and four programs had drifted apart although a rule said to copy each change.
- `references/builder-brief.md`: the newest rules for a helper that builds a plan, each one once. A rule is changed in its own place; no
  section at the end replaces an older one. Why: the source's text lay outside git and carried six such sections.
- `push-check.mjs` (with a test) reads every version of every file that a push would send and looks for keys: known shapes of keys and the
  values of your own env files (`--env FILE`). It prints the file and the kind, never the value; result ok, exit 0. Not every key has a known
  shape: a clean result covers these shapes and your files, nothing else.
- `tick-extras.cjs` names a failed heavy run without a later pass again. In 16.6 and 16.7 of this package that list was always empty, because a
  helper function stood inside the part for a second computer and its error was swallowed. A label with a dot is compared rightly there.
- `left-runs.cjs`: an ended run whose log lies in a scratch folder waits as long as its helper works there (before: it woke the coordinator at
  once). `LEFT_RUNS_HOME` is the folder for a try-out: it never takes lines off the real list.
- `references/builder-brief.md`, "When a result is wrong": the full prompt that was sent is read too, and an idea for a big system prompt goes on
  a list instead of into the prompt.
- Known and harmless: case q9 of `gate-queue.test.sh` prints a line `gate-slot: ENOENT ... .gate.running.json` at times, from a waiting program
  that ends after "never started". Every exit code is right; the case is then red for that line alone. Not repaired yet.

## 1.11.2-acp.59 (2026-12-25; public Zimber ACP 16.8)

- `landing-carry.mjs`: a repeat of the landing list runs only the test files whose real reads changed. `read-recorder.cjs`, loaded through
  NODE_OPTIONS and awake only in Vitest workers, writes down what each test file opened, listed and asked for (exists, stat);
  `landing-reads.mjs` keeps it beside the greens (`landing-reads-sweep.json`, `landing-reads-beside.json`). While no opened file has other
  content, no listed folder other names, no asked path came or went and no file of its imports changed, the green goes on.
- Why: the text of a test says what it COULD read. A test that walks src, or has a helper that does, ran again after every change in src.
  Measured in the source: the repair of one test file ran 403 files again, 335 of them for that reason alone.
- No record, so judged by its text as before: a test that starts a program or a thread, loads a native module other than sharp, uses
  node:wasi or node:sqlite, opens a file outside the tree or one git does not track, or has an import.meta.glob below it. A red has none; a
  changed .gitattributes counts as no record for all. The recorder is written for Vitest 4 and Node 22.15 or later; older ones leave no record.
- Measured in the source: of 65 files of that repeat 20 run and 45 are carried, and the 45 are green when they run anyway. The recorder
  costs 0.4 percent more processor time.
- The first run only records. Off: `LANDING_READS=off`; use it when a full round shows a red that a carried file should have shown.

## 1.11.2-acp.58 (2026-12-25; public Zimber ACP 16.8)

- The hand-off limit of a helper is 300k tokens of context (before: 200k, the context guard speaking from 150k). A helper finishes its task
  in one context, commits and keeps its card after every step, and hands back FRESH-NEEDED only above 300k and with more than about 40 calls
  left, never before its first code commit because of size. A continue after a cold cache keeps its limit of about 150k.
- Why: helpers handed back early and their successors read everything again, some before a line of code. Measured on 376 helpers of 36 hours:
  a call cost 0.09 to 0.10 USD whether the helper ended at 100k or above 300k, and reading until the first written line was 30 percent of all cost.
- `efficiency.mjs` prints a HANDOFFS line: hand-backs, the middle cost and context until the first written line, the cost of a later call by
  end size. `oversizeShare` is counted anew from 300k (`measure: 2`).

## 1.11.2-acp.57 (2026-12-25; public Zimber ACP 16.8)

- `landing-carry.mjs --run` starts 3 groups at once (`--lines=N`, 1 to 9), the longest first; the queue and light-run still decide by memory
  when each one starts. A group that another command has passed at this tip meanwhile is not run again. A group the memory guard stopped gets one
  more turn at the end, with one line less. A changed tree makes every group void that ran during it.
- `repin-join.mjs`: an id that records history is never renewed; the report names it. Signs: its constant is called BEFORE or AFTER, a comment
  behind or above it opens with "history", a live value stands on the same line, or its list is headed "before and after".

## 1.11.2-acp.56 (2026-12-25; public Zimber ACP 16.8)

- `gate-slot.sh`: a waiting job pauses by a read from a local socket that sends nothing (before: from a pipe of its own, and when one of its
  programs was ended by force, Git Bash waited for the dead reader for ever; one such waiter held a core for 8.5 hours). A waiter ends (exit 3)
  when its queue folder or its own programs are gone.
- `stray-programs.mjs`, printed by `memory-holders.mjs`: names a program of ours that nobody waits for: 0.8 of a core or more for 30 minutes
  outside every run and job, or its starter and its folder are gone. It never stops one.
- `light-run.mjs`: a small run and all it starts get less of the processor than others; a landing round (`--first`) and a check with a real time
  limit (new: `--timed`) keep theirs. Why: a check with a limit of 170 s was red three times beside small tests, 216 s before and 110 s after.
- `efficiency.mjs`: two walks are one test row only when both name the same list of pages.

## 1.11.2-acp.55 (2026-12-25; public Zimber ACP 16.8)

- `landing-carry.mjs`: after a change of test files only, a file that reads the disk at run time keeps its green when nothing in its text or its
  helpers can come to a changed path (`listed-folders.mjs` reads which folders it lists). Measured on one repair of seven files: 413 of 2431
  files ran again instead of 1479. Any product, config or package file in the change: every file that cannot be judged runs.
- `pretest-list.mjs`: comment lines are left out before the include list is read, and `vitest.config.ts` takes part as "base".
- A test that asks for the free processor gets a fixed reading, so it is not red on a full computer.

## 1.11.2-acp.54 (2026-12-24; public Zimber ACP 16.8)

- `landing-carry.mjs` is part of this package now: a landing runs only the test files whose inputs changed since each last passed in the landing
  tree, plus every file nobody can judge. Its settings are `landingCarry` in `.planning/acp-limits.json`. `run-beside.mjs` and
  `carry-select.mjs` hold what it takes from the source's track tools.
- `repin-join.mjs --left=REF`, `stored-copies.mjs` and the start of `landing-carry.mjs` name every file that still holds a stored value which a
  change renewed in another file. Why: a landing found one such line an hour into its tests.
- `heavy-detached.cjs`: a walk whose entry takes `ACP_WALK_CHECK` makes its checks before it takes a place in the queue; a refusal names the
  function and line. `ACP_BUILD_SETTINGS` names your own build settings that may stand in a build's list.
- `heavy-run.cjs`: when free memory falls below the floor and a small run holds more than it asked for, that one is named to give way and the
  queue's job goes on. A new list of files of one config asks for the middle of the last five lists of its size.
- `idle-hands.cjs`, printed by `left-runs.cjs`: LOW LOAD while under 4 helpers write, another chat rests and checked plans are ready.
- `efficiency.mjs`: an open row counts as waiting only while its ticket lies in the queue folder.

## 1.11.2-acp.53 (2026-12-24; public Zimber ACP 16.7)

Joining two rounds costs less, a walk that buys nothing no longer holds the queue alone, and the source's waste figure was corrected.
This entry and the two below it came with one public release. action: `FRAMEWORK.md`, What you rewrite yourself.

- `scripts/codex-acp/repin-join.mjs` (with a test): after a join, every stored file id that either side knew becomes the id the file
  has now, with a Was note; `--dry` prints and writes nothing. The project's folders, first files and generated files are settings
  (`repin` in `.planning/acp-limits.json`). Why: in the source one join took 70 to 180 ids by hand or by one-off scripts.
- `left-runs.cjs` moved from the self tick's folder to `scripts/codex-acp/`: an ended run is told once and its line goes with the
  telling; at most four are named, the rest wait for the next look. Why: a told line stayed in the list, and the watcher compares
  whole lines, so each new mix of the same ends woke the coordinator again. Other chats' folders: `leftRunsOthers`.
- Rules for joins (`TEST-RULES.md`): repin-join, then what is generated from the files, then the test register; no test replays an old
  text line by line or stores the length of a source file; an early run of the joined code on a second computer before the landing.

## 1.11.2-acp.52 (2026-12-24; public Zimber ACP 16.7)

- A walk that buys nothing takes `--free-look` (only after --signed-in-walk and --next-start) and shares the computer with measured
  tests; an app build may start beside looks only. A walk without the option still runs alone. Why: in one day 15 looks held the one
  place for 2.9 hours at about 0.9 GiB.
- Both gates: a job that draws pages in a browser starts only when the processor is under 85% busy, after ten minutes in any case.
  A project names its own such commands in `ACP_PAGE_JOBS`.
- `big-jobs.mjs`: per kind of job and per track, how long others waited behind it and how many ended without a result; the self tick
  prints one line at most once in 6 hours. Own kinds: `jobKinds` in `acp-limits.json`.
- Rule (`self-improvement.md`): the full resource is found by measuring before more work is started beside running work.

## 1.11.2-acp.51 (2026-12-24; public Zimber ACP 16.7)

- An app build (a job whose later step needs the computer alone) is alone from its first step on; `--wait-hours` ends the wait with 75.
- A refused detached start names the check that refused and what to do.
- `efficiency.mjs`: `wasteShare` counts cold re-reads, calls after a step that only looked at a run, and wakes for one step. A call
  over the size limit is a note, not waste. Rows and lessons of the new way carry `measure: 2` and are never compared with old ones.
- `plan-tracker.mjs` and `owner-report.mjs`: a plan split into letters is done when every letter has its summary; a plan joined
  through another track's round counts for the track that names its phase.
- `pretest-list.mjs`: the standing job of an idle second computer, an early run of the round that lands next. An alarm is set aside
  only with the job that ends it and the time it starts (`self-improvement.md`).
- Source only (not in this package): `landing-carry.mjs` runs far fewer test files again after a repair that changed only tests.

## 1.11.2-acp.50 (2026-12-24; public Zimber ACP 16.6)

A helper no longer waits for a test it started. This entry and the five below it came with one public release. action: `FRAMEWORK.md`,
What you rewrite yourself.

- `light-run.mjs --leave=PATH.log`: a small run goes on without the helper that started it and writes PATH.log and PATH.log.exit.
  The self tick (`left-runs.cjs`) names each run that ended. Helpers commit, write the log's path on their card and hand back.
  Why: in 17 measured hours, helpers that waited read their whole context again (6.5% of all tokens) and looked whether a run
  had ended (4.1%).
- Such a run opens no window. Lesson: a tool that starts detached is tried once on the screen before helpers get it.
- `owner-report.mjs`: a plan of a shared round counts for the track that names its phase, a part's card counts through its parent
  plan, and a plan that another plan replaced is no open work.
- For coordinators: a plan whose tasks change three or more of the project's largest files gets one helper per task, each with the
  places from the card. Why: three helpers in a row filled their context on one such plan.
- Known, not yet repaired: `wasteShare` in `efficiency.mjs` counts every call over the size limit whole. It showed 39% where the
  measured loss was about 11%.
- Source track tools only (not in this package): a second landing run beside the first; the memory of open knowledge cards at a join.

## 1.11.2-acp.49 (2026-12-24)

- `heavy-memory.cjs`: an app build for a walk is let in only when its biggest later step fits, not its small first one. Before, a
  build took the slot for its 1.7 GB first step, was refused at the 6.4 GB step, and lost its turn.
- `heavy-run.cjs`: a later step of such a build waits in place, up to 30 minutes, and keeps its turn.
- `light-run.mjs`: while an app build waits for memory, one small run goes at a time.
- `lane-admission.mjs`: a script in `.claude/hooks` on the home branch is a record, not an app change, so it no longer refuses a
  landing's build. `settings.json` still counts.

## 1.11.2-acp.48 (2026-12-24)

- The first ticket of the heavy queue waits inside one program that stays until its turn comes, instead of some 37 new programs at
  every poll of 5 s. Measured for 60 s: one waiting ticket 451 programs before, 12 after; six waiting tickets 503 before, 12 after.
  Order, admission, markers, exit codes and the files in the queue folder are as before. A stop is answered at once. Git's answers
  for the order are kept for up to 30 s while it waits.
- `light-run.mjs`: at most 3 long runs at a time, a landing round never holds the last place, and one command of one folder does not
  wait twice. A landing run keeps its processor share when it becomes long.
- `memory-holders.mjs` names a browser that a script opened outside the line.

## 1.11.2-acp.47 (2026-12-24)

The queue books the memory a job really holds, a small run that grows past its booking steps back, and a joined round is checked
once.

- `scripts/codex-acp/light-run.mjs`: a small run over its booking stops itself (exit 77) when a queue slot is held and under 5 GB
  is free; its peak plus a tenth is booked next time, and `end-batch.mjs` repeats it once. No small run starts while an app build
  holds a slot. A run over 5 minutes gives its place back to the short ones. `--first` puts a landing round at the front.
- `memory-holders.mjs` adds up all programs of a run in real memory (the smaller of private bytes and working set), in one system call.
- The heavy queue books a job by that same measure, in new records (`realPeaks`) beside the old ones. Before, about 370 test
  browsers booked 25 GB and held 9.4, because each counted the shared pages again.
- A queued job without `--wait-until` now waits for RAM when it is the head (up to 45 minutes, then 75); `--wait-until=<now>` still
  refuses at once.
- A review or suites pass counts only with its own SHA (`reviewPassedSha`, `suitesPassedSha`); a time without one reads "no SHA".
- The walk pause reads a landed lane from the home branch and its lane card, not only from the Codex publisher's file.
- `coordinator.md`, Tracks rule 1: a joined round that is next for the landing takes no track check of its own. A full processor
  caps builders and test runs, never the helpers that only read and write.
- `gate-slot.test.sh` waits for events, and its time limits grow with the measured start time of one small program, so it holds
  on a full processor. `GATE_ONLY="g17 g19"` repeats single sections.
- Lessons: a need is measured, not guessed; book by real memory; a wrong booking is paid by its maker; one check at the landing.
- Source track tools only (not in this package): groups of one check side by side; a check receipt names its machine; a receipt
  says why a group did not run.

## 1.11.2-acp.46 (2026-12-23)

- `gate-slot.sh` refuses the changed-files type check before any ticket (exit 2) and names `light-types.mjs`. The whole type check
  stays; `ACP_ALLOW_QUEUED_TYPES=1` queues it anyway.
- Small runs (`light-run.mjs`) are served first come, first served; one at a time while the queue cannot start, more with much
  free memory.

## 1.11.2-acp.45 (2026-12-23)

- A waiting ticket costs nothing: one ticket per poll looks at the queue for all, the others sleep inside their own shell
  without starting a program. A job that starts or ends wakes the next head within about a second. Dead tickets are dropped.
- A run that never started is never green: a shell that Windows ends from outside gave exit code 0. An unknown option is refused.
  New test `gate-queue.test.sh`.
- `light-run.mjs` and `light-types.mjs` (new): the small gate for work outside the queue. It keeps memory free for the queue and for
  live runs; 75 = not started.
- `end-batch.mjs` (new): runs a plan's end tests after its builder has handed back; `standard-brief.md` rule 12 sends builders there.
- `memory-holders.mjs` (new): names a program that is not ours and holds the queue's memory.
- `owner-report.mjs` (new): plans per track, with the change since the last table, made from the files on the branches.
- `acp.mjs install`: a file set whose self-tests passed on this machine is not tested again; a self-test out of time is "not proven".
- `handover.mjs`: a lane handover is looked for in every worktree of another repository, and only a committed file counts.
- Rule (standard-brief): no link to another checkout's packages inside a folder that git or a cleaning may remove.

## 1.11.2-acp.44 (2026-12-23; public Zimber ACP 16.5)

Wide tests run once, waiting is measured, and the owner can lift the phase cap for a time. This entry and the ones down to acp.37
came with one public release. action: add `planTestFiles` and the two wake words (`FRAMEWORK.md`, What you rewrite yourself).

### acp.44
- `stored-copies.mjs` (Codex half) refuses a run of more than `planTestFiles` test files (`acp-limits.json`, 12 without it) unless
  `--round` says it is the joined code; `read-contract.md` (Gate economy) says the same. Before, every plan ran them at its end, then
  the round and the daily landing ran them again, and those runs filled the queue.
- `tools/codex-health/self-tick/load-check.mjs` (new): the self tick measures the processor and the waiting jobs and prints HIGH LOAD.
  Before, it watched memory and disk only, so the wrong limit was named.
- `coordinator.md`, day rules 8 and 9: waiting must cost nothing; a fallback may not cost more than stopping. Three example lessons.
- `ACP-SETUP.example.md`: Windows starts scheduled tasks at low priority unless told otherwise.

### acp.43
- `coordinator.md`, Unlimited mode (new section): when the owner lifts the phase cap for a time, a freed helper gets the next ready job
  in the same turn, each new phase gets its track before its first commit, and only the count of phases is lifted. The setup file holds
  the end time and the least number of busy helpers; `load-check.mjs` prints LOW LOAD under it.

Next, not in this release: acp.45, cheap waiting in the queue itself (`gate-slot.sh` still asks every few seconds per ticket).

## 1.11.2-acp.42 (2026-12-23; public Zimber ACP 16.5)

The queue of heavy jobs no longer dies on a briefly held file, waits for nobody, or counts memory twice; a helper is told its
context size; a checker must be able to speak. This entry and the five below it came with one public release.

### acp.42
- `heavy-memory.cjs` `replaceFile`: a shared queue file that another program holds for a moment (EPERM, EACCES, EBUSY) is replaced
  or read again for up to 3 s, every 50 ms; any other fault is thrown at once. `heavy-ticket`, `heavy-evidence` and
  `heavy-detached` use the same function. Before, one refused rename of the pause ledger ended the job that wrote it. A test
  refuses any new direct rename in these tools.
- `gate-slot.sh`: a waiting ticket withdraws when the run that queued it has ended (`GATE_FOR_PID`, set by `stored-copies.mjs`;
  asked every 30 s). Test g29.
- `stored-copies.mjs`: eval sets run in their free scripted mode, and a group in which no test ran counts as no result (exit 1).
- `stored-copies.mjs --files LIST`: a helper's own list of test files, one measured gate job per config. `gate-slot.sh` refuses a
  bash script around vitest and names that command: such a job is unknown to the gate and runs alone, in sequence. Tests c8, g30.
- `peer-monitor.md`: a checker must be able to speak (a planted case per kind of finding, one daily line); the shared queue is a
  check area; one check an hour while work runs well.

### acp.41
- `context-guard.mjs` (new): a PostToolUse hook that tells a helper its own context size, which it cannot see. From 150k tokens,
  then at every further 40k, one short text: finish the step, commit, write the card, hand back. Silent for the main session, for a
  plan checker and on any error. Limits: `acp-limits.json`, `contextGuard` (false = off). Not active until you run
  `install-context-guard.mjs` once per machine (`--status`, `--remove`); it merges one entry into the user settings and keeps a
  backup. `usage.mjs` gained `contextOf` and `lastContext`. Tests: `context-guard.test.mjs`.

### acp.40
- `heavy-memory.cjs`: a job beside running jobs reserves for each of them only what it may still take (booking less current use).
  Before, the same memory was counted twice. The whole booking stays for a job younger than 60 s, for a use that is missing or
  old, and once a job used more than it booked. `heavy-run.ps1` writes the use beside the peak it already sampled.

### acp.39
- `sweep-readers.mjs` (Codex half) `BOUNDED_READS`: a short list of files whose run-time paths a person proved bounded, each at
  one exact blob, so they no longer make whole groups run again. A lock or package change still runs every group.

### acp.38
- A landing run that failed runs only its red files and the files the fix reaches again; other passes of the same run stand.
  This lives in the source project's track tools, which are not in the package: here it is the rule in words.

### acp.37
- `stored-copies.mjs` (Codex half, new): finds and runs the tests that hold a stored hash, size or count which a change may have
  made out of date. In the source project 43 of 71 failed merge-check tests were such copies, found hours after the plan ended.
  Every plan runs it at its end gate, and so does every join of plans.
- `efficiency.mjs`: two meters, `storedCopyShare` and `idleQueueShare` (time the queue stood still while work waited), each
  with a lesson.
- A gate receipt keeps the last 12 reasons a job had to wait. A signed-in walk stays open until its questions are answered.
- Gate: a waiting ticket that waits for no memory holds smaller jobs back only for its first minute. A job's size comes only from
  a record of the same command, or from a named rule. A test job short of memory starts with one worker when that fits.

## 1.11.2-acp.36 (2026-12-23; public Zimber ACP 16.4)

Both sides now measure their own waste, the self tick names a stuck queue and idle capacity, and both checkers ship.

### Added
- `references/self-improvement.md` and `scripts/framework/efficiency.mjs` (with tests): the self-improvement loop. Waste is
  measured (cold re-reads, oversized helpers, one-step wakes, repeated tests, check minutes), a cause is found, a general lesson is
  written and then proved by later audits. Example files: `LESSONS.example.json`, `acp-limits.example.json`. Cost is judged by
  waste share and by size, never by tokens per plan.
- The Claude-side self tick (`tools/codex-health/self-tick/`): `claude-self-tick.sh`, `stall-guard.mjs` (MONITOR SILENT, GATE
  STUCK, CAPACITY FREE, CODEX STALLED; with tests), `tick-extras.cjs` (second PC busy or idle, failed heavy runs with no later
  pass), `agent-context.cjs` (helpers near their context limit).
- `standard-brief.md` rule 20: a helper asks for everything a step needs in one turn.

### Changed
- Gate (`heavy-memory.cjs`, `heavy-run.cjs`): a few test files of one config plan from that config's measured peak and share the
  PC; a test file whose name says build or watch no longer makes its run an exclusive one; a suite's planned disk growth is
  capped at 1 GiB; a quick changed-files type check shares the PC.
- `heavy-detached.cjs`: `--wait-until` or `--wait-hours` waits for memory instead of failing; a gate receipt whose processes are
  gone no longer makes a tree busy; refusals name the run and the next step.
- `wait-run.mjs`: a second wait of the same step is skipped.
- `acp.mjs install` no longer refuses a lane for the home branch's own open plans; `status` lists them apart.
- `peer-monitor.md`: only major issues become notes, each with its measured cost; a stalled coordinator is woken first and
  reported second. `coordinator.md`, `model-profiles.md` (always the newest model generation; a chat's helpers follow the chat's
  version).
- Test config names in the gate and its tests: the example browser suite is now called `scenarios`.

### Words only (the source's track tools are not in this package)
- The daily landing runs a test file or package only when something it reads changed since it last passed there, plus everything
  it cannot judge; the first landing runs everything.
- A track check runs what the change reaches and keeps earlier passes; a change to records or framework files keeps every product
  pass; a group over ten minutes runs only the tests that use a changed file, the rest wait for the full sweep.
- A git call that crashed or never ran is asked again and then raises; it is never read as "no".
- A conflict in a record of judgments that two branches both wrote is joined by a script, and a row nobody judged goes to a person.
- Action: re-pull; copy the example files into `.planning/` if you want the audit.

## 1.11.2-acp.35 (2026-12-21; public Zimber ACP 16.3)

Codex's event-driven safety wake and quieter round reports. The Codex side is described in the Codex CHANGELOG under
1.11.2-acp.35-codex; the version rule moves both markers together. The Claude half gains the peer monitor rules (`references/peer-monitor.md`).

### Fixed
- `scripts/framework/heavy-memory.test.cjs`: a test still listed the changed-files types a worker queues as a whole tsc; the
  acp.34 preflight change had made the worker form the preflight (43/43 after the fix).

### Added
- `references/peer-monitor.md`: the peer monitor rules. While the other agent coordinates, this side runs a check loop:
  status, measured cause, a teaching note that makes the coordinator dig and update its own ACP, a fix tracker, follow-up of
  every agreed fix for its effect and its side effects, and a next-check file. It also covers the check areas, the six-part
  teaching template, and how the monitor leaves no cost on the coordinator and keeps its own cost low. The template had been
  cut to four headings in one project's notes and was lost at a compaction; it is now a rule. `coordinator.md` links it.
  Project files: the "Peer monitor" block in `ACP-SETUP.example.md`.

### Changed
- Monitor kit v7 (`tools/codex-health/` in the public package): `fixwatch.mjs` (a fix tracker), `tokloops.mjs` (token loops),
  `digest.sh` (the short digest tick) and `rules.json` (its wake rules), `dig/` (read-only investigation scripts), and the
  monitor's rules in the README (self-improvement loop, teaching note, read-only rules, report rules, running it).
- Tests: `heavy-memory.test.cjs`. Action: re-pull; nothing to do by hand.

## 1.11.2-acp.34 (2026-12-21; public Zimber ACP 16.2)

Handover readiness: a review by the Codex side, each note judged against the code (15 adopted, 6 already done, 4
wrong). The rest of that review is planned for a later version.

### Fixed
- `scripts/codex-acp/status.mjs` (Codex's first command) failed on every run since acp.15: it pinned an old version and rule
  anchors that later card trims removed. It now reads the version file, checks that the Codex CHANGELOG names it, that
  AGENTS.md links the start and worker cards, that the key cards and tools exist, and that the Codex edition is not behind
  the Claude line. `--delivery` takes lanes from the lane cards and prints the capacity checkpoint. In this package it
  accepts the package version (the CHANGELOG entry names the source version it carries) and checks the source's long Codex
  guide only when a project keeps one.
- `scripts/framework/heavy-run.cjs` preflight: the changed-files types a worker queues (`heavy-tsc-changes.cjs [--tests]`)
  were planned as a whole tsc (about 14 GiB) and waited hours for a check of seconds. They now keep the light preflight key (`scripts/framework/heavy-memory.test.cjs` now asserts that the worker form is the preflight; it still listed it as a whole tsc, 43/43 after the fix).
- `scripts/codex-acp/lane-admission.mjs`: a lane id shared by two branches resolved silently to one of them. Lanes are keyed
  by branch when the id is shared; the CLI takes a full branch name (any local ref) and refuses an ambiguous id; its line
  names the branch.
- The source project's scratch prune (`worktree-cleanup.mjs --scratch`, not in this package) never deletes a unit that holds a file
  git tracks.

### Changed
- The source project's track tools (not in this package): `track-train.mjs --sync` runs no check when the merged track has the home
  branch's own tree (right after its landing); `track-land.mjs --run --base` says at the start that the receipt is a
  comparison a plan lane cannot land, while a track's check before the daily landing uses --base on purpose.
- `agents/gsd-planner.md` and `templates/phase-prompt.md`: the verification template and checklist split the END gate: a
  track plan pre-registers the track landing check, the changed-files types and the project's always-run checks, never a
  whole config, whole tsc or build (they run at the daily landing).
- `references/standard-brief.md`: rule 12, a FRESH-NEEDED helper hands its queued gate job to the fresh one through the
  card; rule 16, a track's check before the daily landing takes in the home branch first, then runs the landing check with
  --base at that HEAD; rule 18, a note or hand-back quotes the lines that decide.

### Declined from the review
- "Every full sweep runs alone": measured overlaps caused no memory stop.
- "Enforce the coordinator hand-over at the decision point": the model cannot clear its own context.
- Tests: `lane-admission.test.mjs`, `heavy-run.test.cjs`. Action: re-pull; nothing to do by hand.

## 1.11.2-acp.33 (2026-12-20; public Zimber ACP 16.2)

Four token trims, measured on a week of the source project (share of tokens per plan: coordination 39%, building
32%, reviews and helpers 16%, planning 9%, plan checks 3%).

### Added
- `scripts/framework/tick-watch.mjs` (exports `wakeSetup`, `fingerprint`, `decide`): runs the tick command every N
  minutes and exits, so the model is woken, only on a new wake line not reported in the last 6 hours, a failed tick
  command, or 4 quiet hours; quiet runs append a heartbeat to its log. Run it as a background Bash job of the session
  (`run_in_background`), whose exit re-invokes the session; never detached. Rules: the json block under "Tick wake rules
  (acp.33)" in `.planning/ACP-SETUP.md` (example: `ACP-SETUP.example.md`). Off: delete the block; then every tick wakes,
  as before ("wake rules off: no setup block").
- `templates/coordinator-card.md`: the daily coordinator card (running agents, tracks and lanes, open owner questions and
  approvals verbatim, what is owed, next steps, the watcher's restart line).

### Changed
- `references/coordinator.md`: rule 1 (a fresh session each day, and at once past about 300k tokens, from the coordinator
  card; stop the watcher by its task id first), rule 2 (the coordinator writes a fix plan itself when the diagnosis is
  written with file:line and the plan stays under about 100 lines), rule 6 (the tick runs under tick-watch; on every wake
  check and restart a dead watcher), Landing 4 and 6 and Reviews 3 (one independent review per feature, at its ship plan or
  first landing, over the diff that lands; standalone test tooling lands on its own proofs unless it changes a gate or the
  tick).
- `agents/gsd-planner.md`: Budget (acp.33): the plan file by about 120k tokens of context; else a planner card
  (`NN-PLANNER-CARD.md`) and FRESH-NEEDED.
- The source's Codex guide (not in this package): a fresh Codex thread each day from the coordinator card, the same planner budget and
  review rule; the 30-minute safety wake is unchanged.
- Tests: `tick-watch.test.mjs` (in this package it checks the example block of `ACP-SETUP.example.md`). Action: re-pull;
  start the watcher (coordinator.md rule 6); write the coordinator card each day.

## 1.11.2-acp.32 (2026-12-20; public Zimber ACP 16.2)

Evidence never enters git. Why: the source repository had grown heavy with committed evidence.

### Added
- `scripts/framework/check-sizes.mjs --added REF` (exports `weightSetup`, `addedWeight`, `addedRows`): lists files added
  in REF...HEAD and in the index that sit under an evidence folder or pass the size limit and match no allow-list glob.
  Setup: the json block under "Repo weight" in `.planning/ACP-SETUP.md` (example: `ACP-SETUP.example.md`, Repo weight and
  scratch). Off: delete the block; it then prints "weight guard off: no setup block", exit 0.
- The source project's `track-land.mjs --run` (not in this package) refuses the same adds before its types preflight and gives no
  receipt.
- The source project's `worktree-cleanup.mjs --scratch` and `--untracked` (not in this package): old scratch units of the main checkout
  and of every tree a card names are pruned when idle past keepDays and named by no lane card, landing record, open plan
  card, gate slot or running process; small text files are copied first; other sessions' trees are never entered.

### Changed
- `references/standard-brief.md` rule 19: evidence (screenshots, logs, run outputs) goes to scratch or private storage, never
  into git; run `check-sizes.mjs --added` before the last commit.
- Why 1 MiB: in the source project no code file passed it, only evidence media and fixtures; product assets are
  allow-listed.

### Review fixes
- `addedRows` fails closed when a size cannot be read, and a git error is reported as one. The rest are in the left-out
  tools: a track sync counts only the adds the home branch lacks; the scratch prune skips trees named only by an untracked
  card, locked and linked trees, keeps tool folders, repositories, dot names and names tracked files cite, and looks again
  right before each delete.
- Tests: `check-sizes.test.mjs` (c1 setup block, c2 addedWeight, c3 the CLI, c4 fail closed). Action: re-pull; add the
  Repo weight block to your setup to switch the guard on.

## 1.11.2-acp.31 (2026-12-20; public Zimber ACP 16.2)

Rule text only, no tool change.

### Changed
- `references/coordinator.md` rule 3: the open-phase cap counts phases waiting for the main machine's heavy checks (its
  gate); the stacked lanes of one phase count as one; small work (one or two plans) on idle capacity may start beyond the cap
  when it touches no file of an open phase; before a phase's next plan starts, read its lane cards and its plan-tracker row
  (in the source project a plan two lanes had finished was started again).
- `references/standard-brief.md` rule 18: a file over about 150 lines is read by grep or line range, never whole; a log, a
  generated file or a JSON result never whole.

### Why the cap stays
- The single gate is still the bottleneck (in the source project one job ran for 98% of busy minutes); tracks removed most
  of the catch-up cost the cap was first set for.
- Action: re-pull; nothing to do by hand.

## 1.11.2-acp.30 (2026-12-20; public Zimber ACP 16.2)

Two gate changes so free memory is used while jobs queue. Why: memory sat free while small checks waited behind an
exclusive head.

### Added
- `scripts/framework/heavy-memory.cjs`, backfill: a head that cannot start only because measured suites run writes a head
  marker (`waiting/TICKET.head.json`; kind exclusive: it waits for the gate to empty; kind ram: it lacks memory beside
  them). A ticket behind it starts now only when all hold: it is a measured shared job; it fits in free RAM with its reserve
  beside the running jobs, as admission judges; every running job is a measured shared job; its expected end (now + the p90
  of its own plan key's completed runs) is no later than the head's earliest start (each running job's start + the p10 of
  its key; for an exclusive head the latest of these, for a ram head the earliest); no other backfilled job runs behind the
  same head. Fewer than 3 recorded runs for the ticket or any running job means no backfill. The admission logs one line
  (the head, both times) and records `backfilledBehind` in the ledger job and the gate receipt. `ACP_GATE_BACKFILL=0`
  switches it off (the head writes no marker; a ticket behind never tries).
- Run times: every run that ends with exit 0 keeps its run time under its plan key (`runs[peakKey]` in HEAVY-PAUSES.json
  beside `peaks`, the newest 20). Backfill begins once a key has 3 runs.
- New keys: a whole config with no npm script of its own (`npx vitest run --config vitest.NAME.config.ts` with report flags
  only) keys as `vitest:NAME` instead of the generic `suite`, and a `node --test` row keys as `node-test:FOLDER#HASH` (its
  folder in the tree and a hash of its arguments without report flags; e2e, playwright, walk, build or watch rows stay
  generic). `vitest:NAME`, `npm-test:PKG` and `node-test:` jobs share like `test:NAME` suites once measured and not named
  e2e, playwright, walk, build or watch; unmeasured they stay exclusive.
- `gate-slot.sh`: a ticket behind a head with a head marker makes a pass attempt (at most every 30 s, as behind a waiter);
  the marker is removed with the ticket and as an orphan.

### Review fixes
- A run of a no-script config with no worker flag keys `vitest:NAME@default` (its own peak, exclusive once while
  unmeasured); one-worker rows keep `vitest:NAME` and share once measured.
- A head marker that cannot be written or removed (EPERM, EBUSY) counts as no marker, with one stderr line; it never throws
  out of the lock. The marker lists the jobs running when it was written; a backfill needs the same running set, else the
  head tries first. Only exit 0 runs join a key's run-time history. `gate-slot.sh` also sweeps temp marker files a killed
  writer left.

### Why the head is never delayed
- The backfilled job is expected to end before the head could start: for an exclusive head every running job must end
  first; for a ram head at least one must. The ticket's estimate is high (its p90), the running jobs' low (their p10). If
  an estimate is wrong, the head waits at most for that one job's overrun: one backfill per head at a time, and a running
  job past its p10 makes the head's earliest start now, so nothing new backfills beside it.
- Measured in the source project (gate receipts of about a day and a half): memory was never the limit, the exclusive turns
  were; the rule could have started 71 tickets earlier, about 12% less waiting (an estimate from the receipts).

### Tests
- `heavy-memory.test.cjs`: backfill (a) to (f), the head marker, the new keys and sharing; two older tests follow the new
  key contract. `gate-slot.test.sh` g28 (backfill and the off switch through Bash). RED on the base: all new tests.
- Action: re-pull; nothing to do by hand.

## 1.11.2-acp.29 (2026-12-20; public Zimber ACP 16.1)

Two tool fixes: the gate's queue, and the source project's track tool.

### Fixed
- `scripts/framework/heavy-memory.cjs`: the nearest lane's waiter blocked every pass, so a large head job (15.5 GiB,
  short of memory with nothing measured running) held the whole queue for about 20 minutes. Now it blocks a pass only
  while a measured job runs or while it would fit (`fitsAlone`: its need plus the reserve it is admitted with alone,
  recorded in its waiter marker as `reserveGiB`, beside the helper gain it keeps; live helpers with no kept gain count as
  fitting; a marker without `reserveGiB` counts the 2 GiB minimum). Otherwise the next smaller job that fits runs; the
  waiter keeps its place and has the next chance. Every other admission rule is unchanged. `gate-slot.sh`: comments only.
- The source project's `track-land.mjs --run` (not in this package): it waited for each row inside `spawnSync`, so V8
  never idled and the garbage of the reach plan, the in-process TypeScript preflight and each row's parsed output stayed
  committed through every wait (0.5 to 1 GB working sets). A memory-reducing full collection now runs before every gate
  call, and the reach map and config rows are dropped once the delta is selected (first-row working set about 520 MiB
  before, about 110 MiB after).
- Tests: `heavy-memory.test.cjs` (idle gate: a head that cannot fit is passed, one that would fit never is),
  `heavy-run.test.cjs` (the nearest-lane test follows the new rule). RED on the base: both. action: re-pull; nothing to
  do by hand

## 1.11.2-acp.28 (2026-12-20; public Zimber ACP 16.1)

Two tool fixes to the gate.

### Fixed
- `scripts/framework/heavy-priority.cjs`: a track-land run (`<lane>-reach-<sha10>-<row>` tickets, cards with no
  beforeLanding checks) is ranked among the other track-land runs by the rows left in its `plan.json` (rows with mode
  files or whole, from the ticket's own row to the end), fewest first, then arrival. It applies only when the card tier and
  the step-aside rule found nothing; the winner moves before the first track-land ticket and never past a ticket ahead of
  every track-land run or a ticket of the landing lane. A plan that cannot be read counts as farthest and the status says
  why. The nearest-lane memory-pass protection is unchanged (a track-land winner earns none). The tickets and the plan
  file come from the source project's `track-land.mjs` (not in this package); a track tool of your own gets the ranking
  when it files the same ticket labels and writes `<tree>/.deploy-temp/track-land-<sha10>/plan.json`.
- `scripts/framework/heavy-evidence.cjs` (types key only) and `heavy-detached.cjs` (exports `checkInputs`): the types
  check's own Next setup rewrites `next-env.d.ts` to one of Next's standard forms before tsc, so the key taken at the start
  no longer matched at the end (code 126, CHECKOUT_CHANGED). Any standard form (the next reference, optional image and
  navigation references, at most one routes import, comments, either line ending) is now one input; any other content
  stays keyed by its bytes. Walk mode is unchanged.
- Tests: `heavy-priority.test.cjs` (three track-land tests), `heavy-evidence.test.cjs` (standard forms),
  `heavy-detached.test.cjs` (a types job whose next-env.d.ts is rewritten still passes; another content change or a
  tracked source change gives 126). RED on the base: all four new tests. action: re-pull; nothing to do by hand

## 1.11.2-acp.27 (2026-12-20; public Zimber ACP 16.1)

One fix in the source project's `track-land.mjs` (not in this package; see WHATS-NEW-IN-16.md, 16.1).

### Fixed (the rule for a track tool of your own)
- On Windows, Node refuses to spawn a `.cmd` or `.bat` file without a shell (EINVAL, no output), so a setup step that
  ran `npm.cmd ci` refused at once with an empty log. A `.cmd` or `.bat` command now runs through cmd.exe with its path
  quoted; every other command is spawned as before, so the gate's command words and memory keys do not change. A test
  (Windows only) runs a `.cmd` file from a folder whose path has a space. action: none in this package

## 1.11.2-acp.26 (2026-12-19; public Zimber ACP 16.1)

Two tool fixes.

### Fixed
- `scripts/framework/heavy-memory.cjs` `jobType`: the two named batch rows matched only a
  3-digit lane (`\d{3}-batch-`). For a 4-digit landing lane the gate typed them as a generic suite, the sweep found no
  peak and stopped the chain with "Incomplete or stopped suite". Now 3 or 4 digits match, in the label and in the tree
  prefix. Test: `heavy-memory.test.cjs` (a 4-digit lane case), RED on the base. Because this changes a gate tool, saved
  passes reset once. action: re-pull; nothing to do by hand
- The source project's `track-land.mjs --run` (not in this package): a lane tree with a space in its path made every
  test row fail at once, because the gate runs `npx.cmd` through cmd.exe and the `--outputFile.json=` argument held the
  full tree path. The output path is now given relative to the run's folder (the test runner resolves it there); the
  receipt layout and the other command words stay, so the gate's memory keys do not change.

## 1.11.2-acp.25 (2026-12-19; public Zimber ACP 16.1)

One fix in the source project's `track-land.mjs` (not in this package; see WHATS-NEW-IN-16.md, 16.1). Why: a
fix-forward commit reran every selected test config, every landing into a track made the other lanes' receipts stale so
each ran in full again after taking in the new tip, and lane trees without a nested package's modules turned its suites red.

### Fixed (the rules for a track tool of your own)
- Cross-sha reuse: with no same-sha receipt and no fresh-run flag, the newest earlier receipt of the lane tree is used
  when it has the same lane, home and base and no reason, its sha is an ancestor of the new sha, and its home tip is the
  new home tip or an ancestor of it (another lane landed and this lane took in the new tip). A row is reused when it
  passed, its mode and file count match, and the files changed since that sha reach it with mode none. Types are reused
  when that delta has no .ts, .tsx, .mts, .cts, tsconfig or package.json file. Reused rows name the sha they came from;
  the landing step is unchanged and its receipt names the current tip.
- Nested packages: folders the project lists (in the source, `.planning/config.json` `trackLand.nestedPackages`) that
  have a lock file and no node_modules get `npm ci` once before the configs; a failed install refuses with
  "setup: FOLDER packages missing". action: none in this package

## 1.11.2-acp.16 to 1.11.2-acp.24 (2026-12-19; public Zimber ACP 16.0)

The tracks. Plans land into long-lived track branches after only the tests their changed paths reach, and each track
reaches dev once a day in one landing that runs the heavy gates once. This package condenses the source project's nine
entries into one: they named its lanes, phases, dates and costs. The source's track tools (`track-land.mjs`,
`track-train.mjs`, `track-sort.mjs`, `worktree-cleanup.mjs` and their tests) are not shipped: they are built on that
project's lanes, trees and folder layout. WHATS-NEW-IN-16.md lists what each one enforces.

### Architecture eras

| Era | Claude half (GSD-ACP) | Codex half | Public package | How a plan reaches dev |
|-----|-----------------------|------------|----------------|------------------------|
| Old way | up to 1.11.2-acp.15 | up to 1.11.2-acp.15-codex | up to 15.6 (tag v15.6) | each plan's lane lands straight into dev |
| Tracks | from 1.11.2-acp.16 | from 1.11.2-acp.16-codex | from 16.0 | plans land into a track; each track reaches dev in one daily landing |

Going back to the old way: install the package at tag v15.6 and remove `home` from the lane cards.

### Changed (tools shipped in this package)

- Lane cards carry a `home` (absent = dev) and every gate tool reads lanes, trees and homes from the cards, never from a
  fixed table: `heavy-priority.cjs` (cards, trees, homes; nearest-lane priority and the stall breaker; a memory shortfall
  before admission waits until a set time instead of failing), `heavy-run.cjs` (lane trees from the cards; which lanes may
  run full types, the slowest suite or a walk build alone is the `ACP_SOLO_LANES` setting), `lane-admission.mjs`,
  `phase-progress.mjs`, `watch-receipt.mjs` and `delivery-alarm.mjs` (the lanes from the cards, an old list only as a
  fallback). action: a phase lane's card names its home before its next plan lands into a track
- `sweep-catchup.mjs`: the catch-up keeps passes across record commits, follows the card's home, and `--train` carries a
  riding track's pass into the daily landing; `sweep-readers.mjs`: framework prose, exchange packets, `AGENTS.md` and the
  gate's shell scripts are narrow inputs, reach facts are keyed by blob and path and keep the dot of a dot folder, a change
  set that touches only `.planning/` is a record that runs no test unless a test reads that file by name. action: none
- `heavy-memory.cjs`: a package's own suite (`npm --prefix PKG test`) and a suite's worker count get their own peak keys; a
  whole type check keeps its own key; `heavy-run.cjs` declares a type-check run's heap cap and part (`typesRun`).
  `heavy-tsc-changes.cjs --tests` also checks changed typed tests that tsconfig includes. action: the early changed-types
  step runs with `--tests`
- `acceptance.mjs`: the walk pause has an off switch, dev's committed `.planning/config.json` with `"acp_off":
  ["walk-pause"]`. `heavy-jobs.mjs`: a process that starts up to 2 s after its stamp is the same process. action: none
- `gate-slot.sh`: a copy in another tree hands the same arguments to the main checkout's copy once, so one queue has one
  order; the main checkout is `ACP_MAIN_REPO`. action: set `ACP_MAIN_REPO` where the default does not fit

### Changed (rule text)

- `references/coordinator.md`: new section Tracks and the daily landing (a plan lands into its track by the bounded check;
  the self tick acts on JOIN, NEXT LANDING, SYNC, HOLD and ALARM lines; a red on the landing branch drops one track, never
  the whole landing; a request names its track; another repository's track rides only with its session's yes). The day:
  repairs go to helpers too (rule 2); an idle machine with eligible work gets it the same round, and the second machine
  takes checked light-gate plans as a free lane (rule 4); the self tick runs the track tick, the worktree cleanup and, once
  a day, the measures (rule 6); a rule found broken is fixed where the behaviour comes from (rule 7). Landing: merged
  worktrees go by script, one per tick (rule 8); the candidate sha goes on the card before a landing check is queued, and
  the landed notice names the next lane (rule 9); dev-homed lanes still ride a landing train, and a LANDED card write
  refreshes the pass time, merge sha and landed candidate (rule 10). Reviews: a narrow re-check reads the revision diff
  only; record commits are batched per event. A failed, refused or guard-stopped heavy run is classified when its exit
  arrives; a second refusal of the same class ends those inputs. action: a coordinating session reads coordinator.md once
- `references/standard-brief.md`: rule 1 (a small test outside the gate follows the project's no-slot rules; a gate test
  filter holds no `|`, space, `[`, `*` or `?`; the early changed-types step runs with its tests option), rule 5 (throwaway
  trees go by the cleanup tool), rule 13 (a walk-script or checker fix proves the changed interaction with a cheap failing
  test before an expensive retry), new rule 16 (a brief names the plan's track and home; the lane takes in its track) and
  rule 17 (edit as you go: one finding checked, edited and recorded before the next). action: briefs name the track
- `references/read-contract.md` and `agents/gsd-planner.md`: on a track lane the END is the track landing check plus the
  checks the project runs at every END; whole configs, whole types and the build run once at the daily landing. Gate
  economy: mutants only for money, data, core-output or safety code; no new file fingerprints (a test pins behaviour, never
  a hash or line count of a source file); an existing pin is re-taken as before. action: plans written from now on
- Codex: `.planning/codex/` (`ACP-FOR-CODEX.md` is not shipped; this package's `zimber-acp-15-codex/` cards and
  TEST-RULES.md carry the same rules). action: none

### Known issues (open in the source at this version)

- landing-time and acceptance read a pass time without its sha, so a reopened lane can read green.
- The reach does not follow an unknown alias, a config's setupFiles or globalSetup, or files read by non-fs APIs.
- The gate prices a selected-files test run at the whole config's peak.

## 1.11.2-acp.15 (2026-12-18)

Rule text only; the tool fixes of the same day (memory wait, retest by impact after a lane's own fix, the reuse key, the
gate's priority and deadlock breaker) ship as acp.16 when they pass review. Sources: the owner's questions and words that
day (a re-analysis of the process, the antivirus load, "rules, not orders", the AI test path), five process checks from the
Codex side rechecked against the code (only what survived), and two independent reviews of the tool branches. Every bullet
ends with its action.

### Changed

- `references/coordinator.md`: day rule 3, a phase landed in parts stays open and counts against the cap, its leftover
  plans ahead of any new phase; day rule 4, the antivirus stays off the work (folders excluded by pattern, downloads and temp
  still scanned, CPU measured before and after, the owner approves); landing rule 7, speed counts like with like; new landing
  rules 9 (only the turn holder runs heavy gates; a yielding lane withdraws by a signal to the waiting gate; its workers
  resubmit nothing, recovery included, until the turn passes), 10 (landing train, size in ACP-SETUP; a red goes to the lane
  whose paths the failing group reads) and 11 (load or base reds rerun alone); catch-up rules 1 to 3 (a daily merge runs
  cheap checks only, heavy gates once at the landing turn; framework prose and record-only commits keep evidence, a
  gate-tool change resets saved passes once; a record-only commit above the merge keeps the carry; a lane's own fix reruns
  only the groups it touches, the build when an app path changed, full types when a typed file changed); lane-card rule 1
  (suites-passed time with its SHA; every time read from the event) and new rules 6 (the card is the one identity every
  tool reads; an unverifiable card is reported, never a quiet fallback) and 7 (advice follows verdicts and holds; ambiguous
  branches show as ambiguous) and 8 (a changed next step rewrites every field it supersedes; a reopened lane moves the
  earlier candidate's pass, review and landing records into history); owner-questions rule 2 (one log, named in
  ACP-SETUP, with an Open heading).
  action: re-pull; a coordinating session reads coordinator.md once
- `references/standard-brief.md` rule 5: a test on the unchanged version runs in a throwaway worktree of the base revision,
  never through the stash (one list shared by every worktree) or a file checkout. Rule 14: a mutant's run label names it
  and the red it expects. Rule 10: progress-card times come from the event (commit, receipt, log), a forecast says so; a
  vanished heavy job is resubmitted only when no hold from the coordinator stands.
  action: briefs written from now carry both lines
- `references/quality-rules.md` Q9: `Live needs:` names each live check's AI path, the development path (ACP-SETUP) before
  the final test, the app's production AI model for the final test and for any check that judges the app's AI agent's own
  output, because that agent's behaviour depends on its model.
  action: plans written from now; the checker blocks a live AI check with no path

## 1.11.2-acp.14 (2026-12-17)

The rules Claude's GSD-ACP takes from the Codex side's ACP (its acp.14) after Codex handed development back, plus the Claude
Code half of acp.14 that an earlier split of the work kept for Claude. Scope and reasons: the coordinator's port decisions in
the source project (not included in this package; the short ids below, such as N7 or R1, are that decision table's rows). The
middle number moves to 1.11.2 to match the edition shared with Codex; the base is still GSD 1.11.1. acp.13 stays reachable as
the local tag `gsd-acp-1.11.1-acp.13`. Learned numbers live in the new project file `.planning/ACP-SETUP.md` (this package
ships an example, `ACP-SETUP.example.md` beside `FRAMEWORK.md`); the general rules link to it. Every bullet ends with its
action for another session.

Adopted, by theme: correct tests (red then green on real code, then the whole group; a contract change updates every
consumer in the same commit; guard lists derived from their sources; timeouts measured under load; dev kept green; plans list
the tests they change; an exit 0 is not a pass), per-package tests, real-app checks (judge what the user sees; walks on the
production build; builds and walks under a detached supervisor, and a missing process proves nothing), live one-shot checks,
memory and machines (admission by measured peak plus a reserve; light work never waits), the landing flow (catch-up by impact,
a landing target from all-green, checks tagged before landing or before release, the nearest lane first, finish started plans
first), reviews (one check, one narrow re-check, then the coordinator rules), lane cards and signals, owner questions, and pace
(ready-to-landed minutes and the weekly percent per landing; at 95% only the nearest merge continues). Adapted: a lane that
fails the same check twice yields its turn, researches the cause and returns with a changed approach (no fixed numbers); a
release-step deploy only with the owner's approval; a control run on dev only when a red appears; lane cards, the plan tracker
and the digest instead of a generated round report; the coordinator reads verdicts and paths, never raw evidence; the phase
verifier maps requirements to evidence, with one more independent review only for core-output, money, data or security
changes; visible paid clicks only in an approved run, one quoted action per run; the agent hand-off (a trial, below). Not now:
pausing helper processes for memory. Rejected: whole-tree suite keys, 30-minute activity alarms and interval records, daily
card trims and a commit per rule edit, the Codex-only harness (its chat panel, compaction and wake watcher), and the
acceptance and rule-saving ceremony tools.

TRIAL, judged after one week against tokens per plan (`.planning/TOKEN-LEDGER.md`): an agent hands off at 200k context, checked
at a plan boundary (adapting the Codex side's hand-off rule; the coordinator, 2026-12-17). Why: the source project's token audit
found half of all agent spend in calls over 200k context, and the cost per call more than doubled between about 76k and 315k.
Keep-warm continues below the threshold. If tokens per plan do not drop, the number in ACP-SETUP.md goes back to 300k.
action: none; briefs read the number from ACP-SETUP.md

### Added

- `references/coordinator.md` (new, 7337 B): the coordinating session's rules: the day (a fresh start at each compaction or
  once a day; verdicts, not raw evidence; started plans first, at most the open-phase cap; plan only when a lane is free; use
  every machine; light work never waits), landing a lane, catching up by impact, reviews and evidence, lane cards and signals,
  owner questions. action: re-pull only; the coordinating session reads it once per session
- `.planning/ACP-SETUP.md` (new project file, 5507 B; not SHARED, comes by a merge of dev; the package ships
  `ACP-SETUP.example.md`): memory reserves and the gate path,
  disk floor, machines, packages with their own tests, the hand-off threshold, landing target and pace, the paid-check limits,
  the adopted tools (heavy-detached, sweep-catchup and sweep-readers, sweep-plan, landing-time), each with its off switch.
  action: merge dev before the next executor
- `references/quality-rules.md` Q8 "Tests are right the first time" and Q9 "Real-app checks show what the user sees" (14597 to
  18410 B): plans created from 2026-12-17 carry `Test changes:` and `Live needs:` in `<verification>` and end each costly or
  live check `(before landing)` or `(before release)`; the checker judges them, no lint rule. action: re-pull only

### Modified

- `scripts/framework/lint-plan.mjs` (92338 to 98140 B), item 4's measure: from 2026-12-17 a plan over the C1 cap FAILs unless
  its `size_waiver` says in one line why it cannot split (the word split), and any plan past 400 lines or 60000 bytes FAILs,
  waiver or not; the fix is a split at a task boundary. N8: a set that is not compare-ready must name a real command (a
  backticked span holding a space, or the set's command from `.planning/EVALS.md`), not a bare word. Older plans keep the old
  rules (grandfathered). Self-test 106 to 116 fixture checks. action: re-pull only
- `scripts/framework/gate-slot.sh` (12036 to 12307 B) and `gate-slot.test.sh` (new case g22), N7: a waiter touches its ticket
  again just before it sleeps, and a ticket counts as stale after 3 polls plus 30 s (was plus 2 s), so slow tasklist calls no
  longer let a peer drop a live waiter. NOT deployed: dev's v12 needs its `heavy-*.cjs` helpers and the repo layout beside it
  (a lone copy exits 1 or 3 on the missing modules), so the deployed copy under `<HOME>/.claude/gate-slots/` stays the
  acp.13 launcher and the rules call the main checkout's copy. action: re-pull only; never copy it to the deployed folder alone
- `references/standard-brief.md` (3873 to 5414 B): rule 1 admission by measured peak plus reserve (M1, M2, L9), light work
  never waits; rule 2 only an exit file or receipt is a result, a guard stop is never rerun unchanged; rule 4 save by path
  once the affected tests pass (R6); rule 5 the card is never deleted; rule 11 gate reports with command, exit, counts, log
  path, first failure, exit 0 is not a pass; rule 12 the hand-off threshold from ACP-SETUP; new rules 13-15 (Q8, stand-in
  mutants, W13). `.planning/BRIEF-RULES.md` (4113 to 4446 B): the old free-memory floors and the first-come queue lines are
  replaced by the measured gate (M1, M2, L9). action: merge dev for BRIEF-RULES; re-pull for the rest
- The Claude Code half: `agents/gsd-executor.md` (22813 to 23809 B) final_commit keeps the card (N11), Q8 and Q9 duties,
  stand-in mutants (item 1), gates through the project's gate; `workflows/execute-plan.md` and `templates/progress.md` the card
  stays; `agents/gsd-plan-checker.md` (21226 to 22316 B) the narrow re-check, Dimension 10 judges Q1-Q9, Dimension 8 blocks a
  waiver that does not say why the plan cannot split; `commands/gsd/plan-phase.md` (25564 to 26988 B) step 12: one full check,
  one narrow re-check of the previous issues and changed lines, then the orchestrator rules (block only wrong user-visible
  behaviour, a money, data or security risk, or a failed required test) (item 3, R1); `agents/gsd-planner.md` (37534 to 39245
  B) Q8, Q9, the split rule, experiment first (item 8); `commands/gsd/pause-work.md` and `resume-work.md` the daily fresh
  start (item 9); `agents/gsd-verifier.md` (17039 to 17504 B) Q9 and R7 adapted; `references/read-contract.md`,
  `workflows/execute-phase.md`, `templates/phase-prompt.md` the gate wording, the hand-off threshold, the re-check row.
  action: re-pull only
- `references/feature-phase-shape.md` (7950 to 8221 B), N10: the money row follows the owner's billing rule; a pricing or
  billing gap never blocks a merge and goes to the billing step (a to-do of its own). action: re-pull only
- `.planning/FRAMEWORK.md` (38424 to 41887 B): the version, the Layout rows (the gate's helpers, ACP-SETUP.md), the role table,
  the "For acp.14" line, the deployed-copy note, the 200k trial, the off switches. action: re-pull only
- N9 (a per-repo `mainRef` in `tracker-sources.json`): added to `scripts/framework/plan-tracker.mjs` the same day as an optional
  key that pins a repository's main line (a local branch, full ref or full commit ID; anything ambiguous is refused); without
  it the tracker behaves as before, and the value per repo stays the owner's choice. action: re-pull only

### Left open

- The gate-slot deploy (above) waits for a launcher that finds its helpers in the main checkout; the coordinator decides.
  action: none

## 1.11.1-acp.13 (2026-12-11)

The gaps found in evals, guards and harnesses on 2026-12-10 and 11 (`.planning/todos/pending/2026-12-11-acp13-evals-guards-harness.md`).
(decision details omitted). The same day: "and next
upcoming version of acp please adapt to codex - once we hit weekly limit on cladue code we will continue with codex our
development so that everything has to be prepared to be handover to codex - but not now we still has 60% of weekly limits". And:
"but we need track our development across the plans which are done which are left and etc so all are planned work has to be later
avaialble to be readable for codex to elt him know where to start and what left to dev and how". Built on dev, main checkout, in
parts: the tools (`scripts/framework/`), the texts, and the guards (`.planning/FAILURES.md` and `.planning/SYSTEM-MAP.md` filled,
project files). acp.12 stays reachable as the local tag `gsd-acp-1.11.1-acp.12`. Every bullet ends with its action for another
session.

KEEP-WARM TRIAL VERDICT: KEPT. Model-priced USD per delivered plan, 3 Sonnet executors each side: 6.06 before against 4.42 with
the helper (weighted; means 7.42 against 4.58); cold-cache USD per plan 1.19 against 0.03 (8 cold calls in 642 against 1 in 796).
A small sample with uneven plan sizes: no sign of harm, a clear sign of saving. Detail: `.planning/research/acp-audit-2026-12/KEEPWARM-TRIAL.md`.
action: none; wait-run.mjs stays the standard wait (default --max 170)

### Added

- `references/quality-rules.md` Q7 "An AI change runs its eval" (9164 to 12108 B with the C6 row and the Eval set word): a change
  to an AI-facing text, a model or an AI step names its eval set, runs it before and after (scripted first, then a small live
  sample; the finals on the production model path), records both scores in the SUMMARY; a worse score blocks the merge unless
  the owner accepts it in writing; a surface with no set gets a small one first. C6, the lint's evals rule, from 2026-12-11.
  action: re-pull only; read by planners and checkers
- `templates/eval-set.md` (new, 3908 B): how to define an eval set for any app (cases with stable ids, a grader per case: exact,
  rule or an AI judge with a written rubric; scripted and live modes; the baseline; the result shape eval-compare reads; cost
  and time). `templates/evals-registry.md` (new, 2063 B): the shapes of `.planning/EVALS.md` and `.planning/ai-surfaces.json`.
  action: re-pull only
- `scripts/framework/eval-compare.mjs` (new, the tools half): `--before FILE --after FILE [--max-drop N]` over `{"score"}` or
  `{"cases":[...]}`; exit 1 on a drop past N or a case from pass to fail. action: re-pull only
- `scripts/framework/gate-slot.sh` (new, the tools half): the versioned source of the machine's heavy-run queue, first come,
  first served (tickets), holders judged alive by their Windows pid; the same usage; deployed on this machine by dev only.
  Deploy procedure (review B1): never write the deployed copy in place (bash re-reads a running script from its offset, so
  running copies break); write `gate-slot.sh.new` beside it, then `mv -f gate-slot.sh.new gate-slot.sh` (a new file object;
  running copies finish on their old text), only when no gate-slot.sh process runs; the body is wrapped in `main() { ... }`
  and ends with `main "$@"; exit $?`, so bash parses the whole file before it runs. action: re-pull only; never copy it to
  the deployed path from a feature branch
- `scripts/framework/handover.mjs` (new, the tools half): writes `.planning/HANDOVER-TO-CODEX.md` (`--to codex`) or
  `.planning/HANDBACK-TO-CLAUDE.md` (`--to claude`): worktrees, in-flight plans and their cards' next steps, the master list's
  open rows, owner-only items. `scripts/framework/plan-tracker.mjs` (new, the tools half): `.planning/PLAN-TRACKER.md`, every
  plan's status across sessions. action: re-pull only; run neither until the coordinator says so
- `.planning/EVALS.md` and `.planning/ai-surfaces.json` (dev's project files, not SHARED; SHARED-APPEND): the five existing
  eval sets (five named sets) and one prompt set
  to be built (a later phase); 33 AI-facing globs with a note each. action: none; they come by a merge of dev

### Modified

- `scripts/framework/lint-plan.mjs` (the tools half): the rule evals (C6). `wait-run.mjs`: default `--max` 170 (60 to 175;
  the harness moves a Bash call over about 180 s to the background). `usage.mjs`: `--context` and the totals also read a
  harness task-output file (`<id>.output`). `acp.mjs`: the install checks run the new tools' self-tests. action: re-pull only
- `agents/gsd-planner.md` 36867 to 37489 B: Quality rules names Q7 and C1-C6; the skeleton's `evals:` line and `## Evals`; the
  `evals` field row; the revision row. `agents/gsd-plan-checker.md` 21092 to 21131 B: Dimension 10 judges Q1-Q7 (Q7 blocks from
  2026-12-11). `agents/gsd-executor.md` 21912 to 22370 B: run the sets before and after, eval-compare exit 1 is a STOP, never
  edit a case, grader, baseline or N, scores in the SUMMARY. `agents/gsd-verifier.md` 16395 to 16766 B: re-run eval-compare on
  the recorded files; a missing score or an unaccepted drop is a gap. action: re-pull only
- `templates/phase-prompt.md` 21660 to 22528 B (the `evals:` line and row, the `## Evals` section); `templates/summary.md` 5681
  to 5825 B (the Evals line). action: re-pull only
- `references/read-contract.md` 15950 to 16083 B: the planner reads `.planning/ai-surfaces.json` and `.planning/EVALS.md`, the
  checker `.planning/EVALS.md`, for an AI-facing change. action: re-pull only
- `references/standard-brief.md` 3382 to 4013 B: rule 1 heavy runs take a gate-slot (first come, first served, safe across
  sessions); rule 3 wait-run blocks up to 170 s (the 240 s text removed); rule 12 the size from a task-output file.
  `workflows/execute-phase.md` 26139 to 26207 B: the same for the fresh-helper size. action: re-pull only
- `.planning/BRIEF-RULES.md` 3203 to 3823 B: the gate-slot and wait-run lines. `.planning/codex/ACP-FOR-CODEX.md` 20779 to
  27575 B: Q7 and eval-compare in the review and execute procedures (Codex may run a scripted eval, never a live one without
  the owner), the gate-slot queue, section 8 Codex as the developer (each role in one session; the check a separate pass;
  the bridge is not available to Codex) and 8.1 the handover and handback. `AGENTS.md` 4851 to 5248 B: the version and the
  handover line in Start here. action: none; they come by a merge of dev
- `.planning/FRAMEWORK.md`: the version line; the Layout rows (the new tools, the acp.13 project files); EVALS.md and
  ai-surfaces.json SHARED-APPEND; the planner and checker rows; For acp.13. action: re-pull only
- `VERSION` 1.11.1-acp.12 to 1.11.1-acp.13. action: re-pull only

### Grandfathering

Plans created before 2026-12-11 run as written: the lint's evals rule skips them and the checker's Q7 only warns; a valid
`created:` date decides alone (review N1), so a plan drafted under acp.12 with an earlier `created:` stays grandfathered. A session
without `.planning/ai-surfaces.json` (not merged with dev yet) has no evals rule until it merges dev. Nothing in the OWNED files
changes. No handover happens until the Claude Code weekly limit is reached.

### Review fixes

An independent review (`.planning/research/acp-audit-2026-12/ACP13-REVIEW.md`: BLOCK, 4 blockers, 10 should-fix, 13 nits)
and its fixes, the same day; VERSION unchanged. Two halves on dev: the tools (`scripts/framework/`, the deployed gate-slot.sh)
and the texts. Every bullet ends with its action for another session.

- The owner's off switch and trial (N8; (decision details omitted)):
  lint rules by name in `.planning/config.json` key `"acp_off"` (for example `["evals"]`): the lint skips each and prints
  `rule NAME switched off`, an unknown name warns, and plan-phase passes the line to the checker, which does not judge that
  rule; `GATE_SLOTS_OFF=1` runs a heavy run with no slot. The trial: the next 6 delivered plans under acp.13 against the
  last 6 under acp.12 (USD per plan from `usage.mjs` and the ledger, blockers the plan check caught, failed criteria and
  strikes in FAILURES.md, rework commits, hours from plan to merge, Q7 catches); the coordinator writes the verdict per
  feature in `.planning/research/acp-audit-2026-12/ACP13-TRIAL.md`, in plain words for the owner; a feature that adds cost
  with no catch is switched off (`.planning/FRAMEWORK.md`, Switching a feature off). action: none; acp_off is set on dev
  and comes by a merge
- B1 `gate-slot.sh` (the tools half): the body in `main() { ... }`, last line `main "$@"; exit $?`; the deploy procedure in
  its Added bullet above and in FRAMEWORK.md What not to do. S1: the 4-hour rule only for an owner file without `winpid=`;
  the slot is removed at exit only while its owner file holds our winpid. S2: a holder or ticket is alive only when
  tasklist shows a bash.exe for its pid; each waiter touches its ticket every poll, tickets untouched for 3 polls are
  dropped, a missing own ticket is re-created, an unwritable queue exits 3 with a message. N10: the slot count quoted.
  S3: `gate-slot.test.sh` wraps each foreground call in `timeout 30`; `acp.mjs` kills a check over 5 minutes (N6: the
  nodeRun docblock moved). action: re-pull only; the deployed copy is dev's, by the procedure
- (corrected in the second review: a missing passed case exits 2, not 1; both are a STOP)
- B2 `eval-compare.mjs` (the tools half): a before case missing after is LOST when it passed (exit 1), else exit 2 "case
  sets differ" unless `--allow-missing ID,...`; with cases in both files the overall is the mean over the shared ids; pass
  true to missing is LOST; a top-level score and the cases are both compared. action: re-pull only
- S5, S6, N1 `lint-plan.mjs` (the tools half): only a folder entry (ending in / or with no extension) names a set the plan
  builds; a "to be built" set FAILs unless the plan lists its folder; `## Evals` must not be empty and holds, for a set whose
  compare-ready cell is yes, an eval-compare line with `--before`, `--after` and `--max-drop`, else at least one command in
  backticks; invalid JSON in ai-surfaces.json is a FAIL naming the file; a valid `created:` date decides alone. N2
  `usage.mjs`: a file with no assistant record exits 1, "not an agent transcript". action: re-pull only
- B3 two coordinators: a handover counts only when `.planning/HANDOVER-TO-CODEX.md` has its `Effective:` and `Owner's word:`
  lines filled with the owner's word quoted (handover.mjs writes placeholders in parentheses there, in the handback too) and
  it is committed on dev after `.planning/HANDBACK-TO-CLAUDE.md` (`git log -1 --format=%ct dev -- FILE` for both); Codex
  never writes or fills one without the owner's word (S9). The project CLAUDE.md (5835 to 6335 B) gets the line "Codex
  handover: before resuming ANY work (a wake turn after a usage limit included), check dev ... resume nothing, tell the
  owner, wait for the handback";
  `AGENTS.md` (5248 to 5905 B) and `.planning/codex/ACP-FOR-CODEX.md` section 8 and 8.1 (27575 to 30894 B) say the same.
  action: rewrite your own CLAUDE.md: add the line For acp.13 in FRAMEWORK.md quotes (once; install never writes CLAUDE.md)
- B4, S4 `.planning/ai-surfaces.json` (4435 to 7952 B; 33 to 60 globs, each matching a tracked file): `knowledge/kb/**`
  narrowed to the two KB folders a set measures (a feature-card edit follows Q7 by the checker's
  judgement); the sources of the text registry and the steps that build a model's input or read its output added
  (`src/lib/**/*-call.ts`, `src/lib/**/llm.ts`, `src/lib/<feature>/**/call.ts` and named files); the prompt-table migrations by
  the name patterns in use (the file's note), any other listed migration read by the checker. Q7 now covers 73 of the
  251 plans added since 2026-11-25 (29%; was 175, 70%, 117 of them only through knowledge/kb). action: none; it comes by a
  merge of dev
- S10 `.planning/EVALS.md` (4862 to 5654 B): a last column compare-ready (yes or no; the lint reads it; no runner writes the
  eval-compare shape yet, so every row says no); Q7 binds per set: a "no" set runs its scripted or dry mode before and after
  and records both outcomes; the first plan that needs a gated comparison builds the converter in its own earlier task, a
  grader the checker reviews, never written in the task it gates. N7: the handles runner merges into one report.json, so each
  run's file is copied to a named before or after file. `templates/evals-registry.md` (2063 to 2815 B) and
  `templates/eval-set.md` (3908 to 4307 B) carry the column, the converter rule and N9. `workflows/execute-phase.md`
  (26207 to 26575 B): the executor brief names each live sample and its case and cost caps. action: none for the project
  files (merge of dev); re-pull for the templates
- S7: `templates/summary.md` (5825 to 6139 B) one Gates row per set (gate `eval-SET`, the command, both result files, before,
  after, exit); the Evals handed-forward line keeps only an owner acceptance. `agents/gsd-verifier.md` (16766 to 16908 B)
  and `references/read-contract.md` (16083 to 16186 B) read those rows. action: re-pull only
- `references/quality-rules.md` (12108 to 13801 B): Q7 per set (compare-ready), the converter as a grader, the before run on
  the base or on the commit that builds the set (N9), a type or a rename runs the scripted mode only, no live sample (N11),
  the Gates rows, the acp_off switch; the C6 row as the lint now reads. `agents/gsd-executor.md` (22370 to 22679 B): the live
  sample the brief names, scripted only for a type or a rename, the Gates rows. `agents/gsd-plan-checker.md`
  (21131 to 21226 B) and `commands/gsd/plan-phase.md` (25526 to 25564 B): a switched-off rule is not judged.
  `agents/gsd-planner.md` (37489 to 37534 B) and `templates/phase-prompt.md` (22528 to 22708 B): the Evals skeleton names
  the caps and the compare line for a compare-ready set. N13: the plan checker also reads ai-surfaces.json. action: re-pull
  only; a plan already checked runs as written
- S8 keep-warm KEPT in every text: `references/standard-brief.md` (4013 to 3873 B) rule 3 is the standard wait, no trial
  words; N4: rule 1 runs a gate in the foreground only when it ends within 170 s, a longer run starts in the background.
  `.planning/BRIEF-RULES.md` (3823 to 4113 B) and ACP-FOR-CODEX say the same; FRAMEWORK.md Trials records the verdict.
  action: a session with its own brief texts drops the words KEEP-WARM TRIAL; nothing else
- S9 the other half: "after a handover (ACP-FOR-CODEX section 8) this becomes: ..." in
  `.planning/codex/PROJECT-BRIEF-FOR-CODEX.md` (13514 to 13824 B; Codex works in the main checkout and the
  lanes the handover lists), ACP-FOR-CODEX section 1 and 6, AGENTS.md hard rule 2 and Default role, FRAMEWORK.md's row
  of the acp.13 project files. N3: ACP-FOR-CODEX 2.1, 2.4 step 8a and section 3 carry Q7's whole Checker blocks line;
  N12: in developer mode the SUMMARY and the digest replace the exchange hand-back. action: none; they come by a merge of dev
- `.planning/FRAMEWORK.md` (34230 to 38265 B): For acp.13 (the CLAUDE.md line, compare-ready, the Gates rows, the off switch),
  the Layout rows, the checker and verifier rows, Trials (the keep-warm verdict), Switching a feature off, What not to do
  (the gate-slot deploy). N5: the sizes above re-counted (ACP-FOR-CODEX.md and AGENTS.md were stale). action: re-pull only

### Second review fixes (2026-12-11, VERSION unchanged)
- S3 `handover.mjs`, `plan-tracker.mjs`: every git child runs with GIT_OPTIONAL_LOCKS=0 (no index rewrite, no index.lock in
  other sessions' worktrees); the owner's <LANE_WORKTREE> worktree is skipped (no git, no read). S4: `--out` implies
  `--no-tracker`. S5: each lane shows its own progress card (changed by its branch since dev, or uncommitted), each in-flight
  plan goes to the lane that added it, every worktree is listed, DROPPED and ALREADY FIXED master rows are not open. S6: draft
  phases newest first (active first), the cut line counts and names what it hides; the second PC tag only on plans the lane's
  branch changed. N3: one scrub (NAME_KEY=, Bearer, AIza, github_pat_, signkey-), also in the tracker. N6: two vacuous tracker
  asserts made real.
- S1 `eval-compare.mjs` and the texts (quality-rules, gsd-executor, gsd-verifier, ACP-FOR-CODEX, eval-set, phase-prompt): exit 1
  and exit 2 are both a STOP; `--allow-missing` only with a written reason in the plan's eval-SET Gates row, which the verifier
  reads; the tool's message says so; the header now states that a missing passed case exits 2.
- S7 `gate-slot.test.sh`: g17 polls a background waiter instead of `timeout 3`; the dead pid is taken fresh before g3 and g7 and
  checked against tasklist; g7's ticket carries v=3. `gate-slot.sh` itself is unchanged (N7, the thin stale margin, left: only
  fairness is affected and a change would need a deploy).
- N2 `lint-plan.mjs`: acp_off is read only from dev's committed config (`git show dev:.planning/config.json`), only evals,
  n-before and n-tests can be switched off, a branch's different copy warns. N1: a created: date more than one day older than
  the plan's first commit (today when uncommitted) FAILs (fm) and the commit date decides.
- N4, N5, same words in CLAUDE.md, AGENTS.md and ACP-FOR-CODEX.md 8.1: a handback counts only with its own two lines filled in; a future Effective: time means not yet. `handover.mjs` lists the other repositories' worktrees (tracker-sources.json) in their own read-only section.
- Rule: at the weekly limit Codex continues every job. `handover.mjs` section "Other sessions' lanes": a repository with a committed `.planning/HANDOVER-TO-CODEX-LANES.md` reads "Codex continues these from the lane handover <path>", else "no lane handover yet: waits for Claude". ACP-FOR-CODEX.md section 8 and 8.1 step 1 and AGENTS.md: another session's worktree is Codex's only when the dev handover names its lane handover; 8.1 step 1 names the save procedure todo.
- Owner's flow, same words in ACP-FOR-CODEX.md 8.1 step 2 (30894 to 31494 B), CLAUDE.md (6335 to 6762 B) and AGENTS.md (5905 to 6254 B): when Codex's limit came first, the owner tells the Claude coordinator to take development back; it runs handover.mjs --to claude, fills both lines with the owner's words, commits the handback on dev by path. Nobody writes or fills one without the owner's word. action: rewrite your own CLAUDE.md line
- S2 done by the coordinator on agreement: global CLAUDE.md step 0, the wake hook's check; the side project A and B sessions add the line to their repositories.

## 1.11.1-acp.12 (2026-12-10)

The token-efficiency audit (`.planning/todos/pending/2026-11-28-acp7-token-efficiency-audit.md`; MEASUREMENT.md and
OWNER-PAGE.md in `.planning/research/acp-audit-2026-12/`) and (decision details omitted) So the quality rules Q1-Q6 are general engineering behaviour for any
app, and OWNER-PAGE items 1-12 ship with them; the two trials are kept only if the measured cost drops. Built in two halves on
dev, main checkout: the tools (2347d15d63, 9f7fc88f69) and the texts. acp.11 stays reachable as the local tag
`gsd-acp-1.11.1-acp.11`. Every bullet ends with its action for another session.

### Added

- `references/quality-rules.md` (new, 8716 B): Q1 prove the assumption first, Q2 failure evidence pack, Q3 two strikes then a new approach, Q4 system map, Q5 real-run smoke (doubles carry only real schema fields), Q6 user-visible acceptance; each with when it applies, what the planner writes, what the checker blocks, what the executor or verifier does; the failed-check round rule (OWNER-PAGE item 6: a diagnosis citing the pack and a cheapest-level reproduction before the next round); the C1-C5 table. action: re-pull only; read by planners and checkers
- `references/standard-brief.md` (new, 3310 B; item 12): the generic helper rules (foreground gates, never poll, the KEEP-WARM TRIAL, commits by path, no stash, reset, restore, clean, checkout of a file or rm, no secrets printed, stop on a denied permission, one hand-back, the card per task, FRESH-NEEDED); it points to the project's `.planning/BRIEF-RULES.md`. action: re-pull only; briefs cite it instead of repeating the rules
- `templates/failure-evidence-pack.md` (1669 B), `templates/failures-register.md` (1309 B), `templates/system-map.md` (1432 B): the pack README, `.planning/FAILURES.md` (`| date | plan | criterion | approach | pack | result |`, append only), `.planning/SYSTEM-MAP.md` (claims with path:line and the date verified). action: re-pull only
- `scripts/framework/wait-run.mjs` (new, 8340 B, the tools half): blocks up to 240 s on an exit file or a pid and prints one line; the KEEP-WARM trial's only wait. action: re-pull only
- `.planning/BRIEF-RULES.md` (dev's project file, not SHARED; 2825 B): this project's brief rules from the dev digest's Rules in force and LANE-NOTES.md (ports 3000 and 8288, other worktrees, files never staged, gate floors, commits). action: none; a stream appends its own rule lines

### Modified

- `scripts/framework/lint-plan.mjs` 43713 to 58826 B (the tools half): rules size (C1; its numbers under Review fixes), assume (C2), evidence (C3), strikes (C4), user-sees (C5), extra-plan (item 9); assume and user-sees apply to plans created from 2026-12-10. action: re-pull only
- `scripts/framework/usage.mjs` 14879 to 17896 B (the tools half): `--cold`, the calls whose cache write is over half their context, and their USD. action: re-pull only
- `agents/gsd-planner.md` 36123 to 38360 B: Plan File Size states the size contract; Quality rules (acp.12); the skeleton's size_waiver, follows_failure and new_approach lines, the Assumptions section and the User sees line; three frontmatter rows; the revision row quality_rules. action: re-pull only
- `agents/gsd-plan-checker.md` 20513 to 22568 B: Dimension 8 the size contract; Dimension 10 Quality rules (blockers from 2026-12-10, warnings before); Step 1 leaves format to the lint and spends effort on money, logic and data (item 9); rows 1 to 10. action: re-pull only
- `agents/gsd-executor.md` 20658 to 22186 B: load_plan reads the plan once, then by line range, a CHECK or sibling SUMMARY only when the brief names it (item 8), and the standard brief files; FRESH-NEEDED (item 1); START reuse (item 10); the END gate on every plan, bug-fix plans included (item 11); Waits: never poll, the acp.6 poll in calls under 200 s removed, the KEEP-WARM TRIAL only by brief (item 3); Quality rules (the probe and smoke stops, doubles from the schema, the pack on a failed check, map fixes). action: re-pull only
- `agents/gsd-verifier.md` 16082 to 16395 B and `workflows/verify-phase.md` 19330 to 19629 B: User sees lines checked at the level named; a failed one is a gap the orchestrator turns into a pack. action: re-pull only
- `workflows/execute-phase.md` 24831 to 25742 B: Fresh helper at about 300k (the size from the hand-back usage line or usage.mjs; FRESH-NEEDED; no cold continuation over about 150k; never split a plan checker; item 1); the spawn prompt's Standard rules line and hand-written briefs citing the two files (item 12); checkpoint step 6 never past about 300k. action: re-pull only
- `workflows/execute-plan.md` 11201 to 11325 B: the quality and brief rules line. action: re-pull only
- `references/read-contract.md` 15121 to 16135 B: section 3 the planner and checker rows read quality-rules.md once, a plan read once then by range (item 8); section 7 the lint's size rule; section 8 START reuse and the END gate on every plan; section 10 fresh at about 300k. action: re-pull only
- `references/feature-phase-shape.md` 8016 to 8093 B: a feature plan's text caps (C1). action: re-pull only
- `templates/phase-prompt.md` 20945 to 22452 B: the frontmatter lines and rows size_waiver, follows_failure, new_approach; the Assumptions section; the User sees line; the size lines. action: re-pull only
- `templates/fact-sheet.md` 1880 to 2131 B: the System map section (Q4). `templates/baseline-card.md` 2487 to 2838 B: START reuse. `templates/summary.md` 5544 to 5681 B: the Quality handed-forward line. `templates/progress.md` 1093 to 1195 B: FRESH-NEEDED. action: re-pull only
- `scripts/check-collaboration-inbox.js` (item 2, the tools half; not a SHARED path, so it reaches another worktree by a merge with dev, not by install): silent unless a packet is actionable, `--verbose` lists the receipts. action: none
- `.planning/FRAMEWORK.md`: the version line; the Layout rows; FAILURES.md, BRIEF-RULES.md and SYSTEM-MAP.md SHARED-APPEND, evidence packs OWNED; the planner and checker rows; the caps line; For acp.12; Trials (acp.12), with the autoCompactWindow trial (item 4). action: re-pull only
- `VERSION` 1.11.1-acp.11 to 1.11.1-acp.12. action: re-pull only

Outside the framework (the coordinator, not re-pulled): item 7 MEMORY.md shortened; item 1's killed-helper line in the
global CLAUDE.md and the memory note resume-after-usage-limit (`.planning/todos/pending/2026-11-28-acp7-token-efficiency-audit.md`,
acp.12 build log).

### Grandfathering

Plans created before 2026-12-10 run as written: the lint's assume and user-sees skip them, their size_exception still waives
the size FAIL, and the checker's Dimension 10 only warns. Nothing in the OWNED files changes. A session that keeps its own
brief texts rewrites them to cite the two standard files (rewrite: the session's own briefs only).

### Review fixes

An independent review, the coordinator's decisions in `.planning/research/acp-audit-2026-12/ACP12-REVIEW-FIXES.md`; VERSION
unchanged. Size (S1, the owner's decision to enforce about 150 lines): `references/quality-rules.md` C1 is the one source, every
other text points to it; a plan created from 2026-12-10 warns over 150 lines and FAILS over 180 lines or 25000 bytes, a feature
plan warns over 220 and FAILS over 250 lines or 40000 bytes, `size_waiver:` makes the FAIL a warning; older plans keep 250 /
40000 (400 / 60000 with size_exception); check-sizes is one backstop, 250 / 40000, 400 / 60000 with either waiver. Strikes count
the whole register by criterion and every row of a listed pack's criterion must be listed (S4); a plan relying on an unmapped
flow writes its map section (S10); a failed check gets its pack before `--gaps` (S3); a helper's size is `usage.mjs --context`
(B1); KEEP-WARM is kept on total USD per delivered plan (S8); warm is under 5 minutes, a plan checker is continued at any size
(N9); the executor row names the brief files (N10); planner, checker, executor and BRIEF-RULES.md point instead of restating
(T1-T6). BRIEF-RULES.md and the quiet inbox hook come by a merge of dev, not by install (S9). The tools half: lint-plan,
check-sizes, usage, wait-run, acp.mjs. action: re-pull only; a plan already checked runs as written.

## 1.11.1-acp.11 (2026-12-05)

(decision details omitted). Then to the coordinator: revise the Sonnet-drafted texts with Opus,
the most important and complicated with Fable 5.2, if it does not cost a lot of tokens; and (relayed) improvements the passes find
ship in the next release. acp.10 stays reachable as the local tag `gsd-acp-1.11.1-acp.10`. Made on dev, main checkout.

### Modified

- `references/model-profiles.md` 4269 to 5074 B: the model-facing text bullet (Opus at least, never Sonnet; Fable 5.2 for a complicated or problematic text, Opus when Fable is unavailable; the words in the plan verbatim or written by an Opus or Fable pass before any paid check; a Sonnet executor copies them); Fable's one GSD use; the history line. action: re-pull only
- `agents/gsd-planner.md` 35722 to 36123 B: the feature-phase list's model-facing text line (exact words in the plan, by the Opus planner or a Fable pass; a plan whose words must be drafted in execution runs whole on Opus). action: re-pull only
- `agents/gsd-executor.md` 20085 to 20658 B: after the pin_retakes paragraph, Model-facing text: the plan's exact words byte for byte; a Sonnet executor never writes or rewords such prose; missing words, or words that must change to pass a gate, are a Rule 4 stop. action: re-pull only
- `.planning/FRAMEWORK.md`: the version line; For acp.11. action: re-pull only
- `VERSION` 1.11.1-acp.10 to 1.11.1-acp.11. action: re-pull only

### Grandfathering

Nothing to rewrite in the OWNED files. A plan in flight whose model-facing words were drafted by a Sonnet executor gets an Opus or Fable pass on those words; what that pass finds ships in the next release as a follow-up delta, and a merge round in progress is not held .

## 1.11.1-acp.10 (2026-12-05)

(decision details omitted). acp.7's split had
Sonnet verify and check plans  and a Sonnet small-phase planner (a trial); both end. Model choice only:
no workflow, gate or file shape changes. acp.9 stays reachable as the local tag `gsd-acp-1.11.1-acp.9`. Made on dev, main
checkout. Every bullet ends with its action for another session.

### Modified

- `references/model-profiles.md` 3760 to 4269 B: This project's split rewritten: Sonnet 5.5 only executes (gsd-executor and its continuations, mergers, gate-only and sweep runners); Opus 5.5 runs every other role (planner, plan checker, verifier, researchers, debugger, integration checker, synthesizer, mapper, fact-sheet scouts, any review or analysis agent); FFmpeg and render plans on Opus whole; the owner's words; the history line. action: re-pull only; spawn checkers and verifiers on Opus from now on
- `commands/gsd/plan-phase.md` 25533 to 25532 B and `templates/fact-sheet.md` 1881 to 1880 B: step 7c's fact-sheet scout is an Opus scout. action: re-pull only
- `.planning/FRAMEWORK.md`: the version line; For acp.10. action: re-pull only
- `VERSION` 1.11.1-acp.9 to 1.11.1-acp.10. action: re-pull only

### Grandfathering

Nothing to rewrite. A checker or verifier already running on Sonnet finishes; the next spawn uses Opus.

## 1.11.1-acp.9 (2026-11-29)

The coordinator's follow-up to acp.8, asked as "acp.8.1": the side project B session showed feature plans blowing the 14-file cap on
test-only pin re-takes (the phase-gate.93xx files, pinned by many gates), which pushed a feature back to 13 plans. Named acp.9,
not acp.8.1: `scripts/framework/acp.mjs` acpN reads `-acp.N` with N an integer (`/-acp\.(\d+)$/`), so "1.11.1-acp.8.1" would make
every session's install refuse, and a "For acp.8.1" line would never print for a session on acp.8. acp.8 stays reachable as the
local tag `gsd-acp-1.11.1-acp.8`. Made on dev, main checkout. Every bullet ends with its action for another session.

### Modified

- `scripts/framework/lint-plan.mjs` 41092 to 43713 B: frontmatter `pin_retakes: [paths]` (test files whose only change is a Rule 5 pin re-take); not in files_modified, so no file cap (f-files, f-code) counts them, feature plan or not; t-files accepts a task naming one; new rule p-retakes: each path is a test file (under __tests__/, a *.test.* or *.spec.* name, or a phase-gate file), not also in files_modified, and exists. Self-test: 22 fixture checks (4 new); three mutants (re-takes counted, the test-file check dropped, t-files without re-takes) each turn a new fixture red. A plan without the key lints byte-identically (every plan in .planning/phases, before and after compared). action: re-pull only
- `agents/gsd-plan-checker.md` 19835 to 20513 B: Dimension 5's pin_retakes paragraph and a severity line: a pin_retakes file the plan's change does not move is a blocker; a logic change in one is a blocker. action: re-pull only
- `agents/gsd-executor.md` 19583 to 20085 B: after RULE 5, a pin_retakes file takes only pin lines (the new value from the gate's own failure, under its WAS note); anything else there is a Rule 4 stop; the re-takes ride the task that moves them, staged by path, never deferred to the merge. action: re-pull only
- `agents/gsd-planner.md` 35407 to 35722 B: the Plan File Size line and the frontmatter table row for pin_retakes. action: re-pull only
- `references/read-contract.md` 14737 to 15121 B: section 9's pin_retakes line. action: re-pull only
- `references/feature-phase-shape.md` 6799 to 8016 B: section 1's Pin re-takes paragraph, citing the standing rule "briefs pre-allow a pins-only extra file" (2026-11-16), now declared by the planner instead of recorded as a deviation. action: re-pull only
- `templates/phase-prompt.md` 20820 to 20945 B: the pin_retakes comment line. action: re-pull only
- `.planning/FRAMEWORK.md`: the version line; For acp.9. action: re-pull only
- `VERSION` 1.11.1-acp.8 to 1.11.1-acp.9. action: re-pull only

### Grandfathering

Nothing to rewrite. Plans in flight run as written; a plan with a pins-only extra file recorded as a deviation stays valid. A
plan written after the re-pull declares its pins-only test files in pin_retakes.

## 1.11.1-acp.8 (2026-11-29)

(decision details omitted) After the coordinator's proposal: "okay good
changing and apply that for next features please too"; then: "also about our plan dev changing process you need somehow to save
it on our proejct leve in order to let other ssesion knwo how to change plans from a lot to normal number as we do in this
ssesion". The source of the rule: `references/feature-phase-shape.md`. acp.7 stays reachable as the local tag
`gsd-acp-1.11.1-acp.7`. Made on dev, main checkout. Every bullet ends with its action for another session.

### Added

- `references/feature-phase-shape.md` (new, 6799 B): section 1 the rule (a feature phase at most 3-4 plans cut by what the user gets: CORE engine, money and AI texts behind the lever; SURFACES Create and Overview UI, re-run, KB words, with MCP, chat and the planning agent reached through settings tool, settings-update tool and the regenerate ops unless the code shows a gap; SHIP the flip, migrations, paid test round; extra plans carry extra_plan:; phase_kind: feature; up to about 6 tasks each with a progress-card step; lane runs; END gates; kits); section 2 the re-cut procedure for a phase with too many plans (in-flight plans untouched, superseded_by: and the SUPERSEDED line, NN-RECUT.md with a nothing-dropped check, the card, lint and check-sizes); section 3 the plumbing kits. action: re-pull only; plan every new feature phase by it, re-cut a phase with too many plans by section 2
- `.planning/todos/pending/2026-11-29-plumbing-kits.md` (dev's todo, not SHARED): the owner's words and the three kits (config-key footprint, money bound plus property test, Admin text registration); a direction, not built. action: none

### Modified

- `scripts/framework/lint-plan.mjs` 38296 to 41092 B: frontmatter `phase_kind` (absent, or `feature`; another value is FAIL fm); a feature plan skips f-code (FILES_MAX 14 still applies), f-tasks allows 6 (FEATURE_TASKS_MAX); new rule t-card: each auto task of a feature plan names its progress-card step ("progress card" or -PROGRESS.md). Self-test: 18 fixture checks (5 new). A plan without phase_kind lints byte-identically (3631 existing plans, the output before and after compared). action: re-pull only
- `agents/gsd-planner.md` 31681 to 35407 B: scope_estimation gains Feature phases (acp.8); the 2-3 tasks and 10 files / 3 tasks lines name the feature exception (role, philosophy, Context Budget Rules, Split Signals, Depth Calibration, Plan File Size, load_project_state, group_into_plans, estimate_scope, success criteria); the frontmatter table adds phase_kind, extra_plan, superseded_by; the gate lines name the END gate. action: re-pull only
- `agents/gsd-plan-checker.md` 18826 to 19835 B: Dimension 5's feature row (2-6 tasks, 14 files; blockers for a missing phase_kind over the standard caps, a fifth plan without extra_plan:, an entry-point plan with no file:line gap); the severity lines. action: re-pull only
- `agents/gsd-executor.md` 18651 to 19583 B: load_plan's lane run (2-3 consecutive plans, each its own card, END gate, SUMMARY and metadata commit, one PLAN COMPLETE each); gate_economy's END gate (tsc, each touched vitest config whole with --config one at a time, test:kb, kb:impact open = 0, the build when client imports change; never the full sweep); plans first committed before acp.8 run their gates as written. action: re-pull only
- `agents/gsd-verifier.md` 15972 to 16082 B and `workflows/verify-phase.md` 19222 to 19330 B: a plan with superseded_by: is skipped for must_haves. action: re-pull only
- `workflows/execute-phase.md` 23455 to 24831 B and `commands/gsd/execute-phase.md` 17820 to 18449 B: Lane runs (one executor, 2-3 consecutive plans of one lane, never across a parallel wave, the ledger's first-row rule); discover_plans skips superseded_by:; aggregate_results' phase sweep (the full config sweep once, at the phase merge or the release merge; a phase run on dev, before the verifier). action: re-pull only
- `workflows/execute-plan.md` 11155 to 11201 B: the success line names the END gate. action: re-pull only
- `references/read-contract.md` 13257 to 14737 B: section 7 the feature-phase line and the re-cut pointer; section 8 the END gate and the phase sweep replace the per-plan full suite; section 9 the feature plan's caps; section 10 the lane run. action: re-pull only
- `templates/phase-prompt.md` 20179 to 20820 B: the phase_kind comment, the END gate line, the feature scope lines. action: re-pull only
- `templates/baseline-card.md` 2233 to 2487 B: the feature-phase split line. action: re-pull only
- `.planning/FRAMEWORK.md`: the version line; For acp.8. action: re-pull only
- `CLAUDE.md` (dev's pointer line, SHARED-APPEND): one Context Management line, Feature phases. action: none; a stream may append the same line
- `VERSION` 1.11.1-acp.7 to 1.11.1-acp.8. action: re-pull only

### Grandfathering

Bug-fix and small phases are unchanged. Plans in flight run as written, gates included. A phase planned before acp.8 with too
many not-started plans may be re-cut by feature-phase-shape.md section 2 (the owner did so for 598); that is a choice, not a
rewrite this version orders. Nothing in the OWNED files (digest, stream roadmap, ledger shapes) changes.

## 1.11.1-acp.7 (2026-10-16)

(decision details omitted), after the four-phase planner-cost trial. What and why:
`.planning/framework/ACP7-PROPOSAL.md`; the evidence (measured over several earlier phases):
`.planning/framework/ACP7-TRIAL-LOG.md`. acp.6 stays reachable as the local tag `gsd-acp-1.11.1-acp.6`. Made on dev, main
checkout. Every bullet ends with its action for another session.

### Added

- `.claude/get-shit-done/templates/fact-sheet.md` (new, 1881 B): the nine-item fact sheet (Built at commit, task facts with file:line, protected files, busy lanes, vitest include map, known pins, lane traps, no baseline suites, per-edited-file test grep), the delta command and the source order. action: re-pull only; new phases get a sheet

### Modified

- `.claude/commands/gsd/plan-phase.md` 24842 to 25533 B: step 7c picks or builds the fresh fact sheet, records its commit and inlines it in the planner prompt; planning runs no baseline suites. action: re-pull only
- `.claude/agents/gsd-planner.md` 31018 to 31681 B: "With a fact sheet": trust it, re-read only the cited files changed since its commit, one test grep per edited file, no wide exploration. action: re-pull only
- `.claude/get-shit-done/workflows/execute-phase.md` 23141 to 23455 B: a chain over 3 plans is split into fresh executors every 2-3 plans from the progress card and SUMMARYs. action: re-pull only
- `.claude/get-shit-done/references/read-contract.md` 13153 to 13257 B: the planner row also reads the fact sheet and the git delta since its commit. action: re-pull only
- `.claude/get-shit-done/references/model-profiles.md` 3433 to 3760 B: "This project's split" corrected (Opus plans and researches; Sonnet 5.5 executes, verifies and checks plans; Sonnet may plan a small phase only with a full fact sheet); acp.7 history line. action: re-pull only
- `scripts/framework/usage.mjs` 12144 to 14879 B: prices per model id (MODEL_PRICES by prefix: Opus 5.5, Sonnet 5.5 to confirm; unknown falls back to Opus list); each line prints its model ids and "model-priced usd"; the ledger: fragment gains ", model-priced N.NN USD"; usd and the total stay at Opus list so old rows compare. Self-test: 8 cases. action: re-pull only; ledger notes copy the new fragment from acp.7 on
- `.planning/FRAMEWORK.md` 23670 to 24112 B: the version line; the read-contract planner row copy; For acp.7. action: re-pull only
- `VERSION` 1.11.1-acp.6 to 1.11.1-acp.7. action: re-pull only

### Grandfathering

Nothing to rewrite in the OWNED files. Plans in flight run as written. Older ledger rows keep their Opus-list figures.

## 1.11.1-acp.6 (2026-09-27)

(decision details omitted). Plans 12-10
(the habits, docs only) and 12-11 (the tools); why and what: `.planning/phases/framework/12-ACP6-BASELINE.md`, the
evidence `12-ACP6-RESEARCH.md` beside it. acp.5 stays reachable as the local tag `gsd-acp-1.11.1-acp.5`. Made on dev, main
checkout. Every bullet ends with its action for another session.

### Added

- `scripts/framework/usage.mjs` (12-11): per transcript the model turns, input, cache read, cache write (5m, 1h), output and list-price USD from named Opus 5.5 constants, each message.id counted once with its largest output, `<synthetic>` stubs skipped, streamed in chunks (a 377 MB main transcript parses in seconds); a directory is its *.jsonl by name, with a total line; each line ends in the `ledger:` fragment the token-ledger fill rule copies; `--self-test` runs 7 cases in the OS temp dir. action: re-pull only; the orchestrator prices each agent with it for the ledger notes

### Modified

- `scripts/framework/lint-plan.mjs` (12-11): `--probe`, passed by plan-phase step 9b only. n-before re-counts each `(N before)` whose backticked command is grep -c (with -F -E -i -v -w -x) PATTERN FILE or wc -l / wc -c FILE, parsed without a shell: another count or a missing FILE is a FAIL. n-tests compares `(N tests before)` with the file's test( / it( lines and only WARNs, never the exit code (a line count is not the runner's); loop-made, t.test( and .each files are not probed; `(N after wave K)` never. It claims neither research blocker: 12-08 B1 was a grep -r count and 10-50 B1's 51 tests are loop-made, neither probed. Without --probe nothing changes. Self-test: 13 fixture, 6 probe and 4 usage checks. action: re-pull only; plans written after it state counts in the planner's claim forms
- `scripts/framework/acp.mjs` (12-11): `install --ref REF` takes the six SHARED paths from a tag, branch or commit by `git checkout --no-overlay` (a file absent at REF is removed), runs the checks with REF's VERSION and commits once "GSD-ACP VER from REF" by the paths it took; it refuses an unknown ref, a REF VERSION without -acp.N and state C, runs on dev too, and says "already" at an equal VERSION. Plain install is unchanged. Self-test: 20 cases. action: re-pull only; to go back, FRAMEWORK.md How updates flow
- `.claude/commands/gsd/plan-phase.md` 24433 to 24842 B (12-10, 12-11): gsd-planner spawned typed with no role-file read line; the planner and checker rows inlined; a revision continues by message only while warm or under about 150k; step 9b runs `lint-plan.mjs --probe`, its WARN lines to the checker after the plans block. action: re-pull only
- `.claude/agents/gsd-planner.md` 30428 to 31018 B (12-10, 12-11): the Edit tool (flagged lines edited, a plan never re-Written whole); its row grepped when the prompt has none; the claim forms (N before), (N after wave K) and (N tests before). action: re-pull only
- `.claude/agents/gsd-executor.md` 18682 to 18651 B (12-10): a gate over about 4 minutes runs in the background, each poll one call under 200 s; it reads its Read contract row, not the whole contract. action: re-pull only
- `.claude/agents/gsd-plan-checker.md` 18649 to 18826 B (12-10): its row grepped when the prompt has none. action: re-pull only
- `.claude/get-shit-done/workflows/execute-phase.md` 22336 to 23141 B (12-10): continue by message only while warm (last turn under about 4 minutes ago) or under about 150k inherited, never in a parallel wave, else a fresh agent from the progress card; EXECUTOR_ROW inlined; the digest and pause-work before an idle over an hour, a /clear at a large plan boundary. action: re-pull only
- `.claude/get-shit-done/workflows/execute-plan.md` 11067 to 11155 B (12-10): gsd-executor.md is the executor's system prompt, never re-read. action: re-pull only
- `.claude/commands/gsd/execute-phase.md` 17441 to 17820 B (12-10): the same continue rule, EXECUTOR_ROW and idle habits. action: re-pull only
- `.claude/commands/gsd/research-phase.md` 7270 to 7094 B (12-10): gsd-phase-researcher spawned typed, no role-file read line. action: re-pull only
- `.claude/get-shit-done/templates/phase-prompt.md` 20115 to 20179 B (12-10): the continue rule. action: re-pull only
- `.claude/get-shit-done/references/read-contract.md` 12927 to 13153 B (12-10): section 10's continue rule; section 3, spawn prompts inline the role's row. action: re-pull only
- `.claude/get-shit-done/templates/token-ledger.md` 3011 to 3270 B (12-10): the notes cell carries each role's usage.mjs spend line. action: re-pull only; the orchestrator fills it from acp.6 on
- `VERSION` 1.11.1-acp.5 to 1.11.1-acp.6. action: re-pull only
- `.planning/FRAMEWORK.md` 22617 to 23670 B: the version line; line 33 names usage.mjs; How updates flow gains the downgrade line (install --ref gsd-acp-1.11.1-acp.5 in each worktree, dev last, dev forward again by git revert); For acp.6. action: re-pull only

### Not in this version

The research's Out list stays as it is: the independent Opus checker and its code reading (no sampled checks), the executor's
reads, the plan size caps, effort and model choices; no `experimental.cacheTtl`, and no `vitest list` (node builtins only). Plain
install keeps its overlay checkout; only `--ref` checks out without overlay.

### Grandfathering

Nothing to rewrite. Plans in flight run as written (an executor's lint runs without --probe). Older ledger rows keep final
context only; rows from acp.6 on add the usage.mjs spend line.

## 1.11.1-acp.5 (2026-09-26)

(decision details omitted). Plan 12-09; why and what: `.planning/phases/framework/12-09-BASELINE.md`.
No start hook and no automatic update: a session runs one command when asked. Made on dev, main checkout. Every bullet ends
with its action for another session.

### Added

- `scripts/framework/acp.mjs` (12-09): `status` and `install [--dry-run] [--trailer TEXT]` for the worktree of the current directory. Guards: a detached HEAD, a branch with a slash and no config.json override, no dev branch or a dev VERSION without -acp.N, a non-empty index, dirty SHARED paths (tracked or untracked), a plan in flight; on dev it changes nothing. Three states by WS_ID (A a digest, B no digest for WS_ID, C no `.planning/workstreams/`: STATE.md and ROADMAP.md archived first), the re-pull of the six SHARED paths, four checks (VERSION, check-sizes, the lint-plan and outline self-tests) and the porcelain, one pathspec commit, a restore of the six paths on any failure; it prints dev's For acp.N lines and the steps left; `--self-test` runs 15 cases. action: re-pull only; take later versions with node "<REPO>/scripts/framework/acp.mjs" install

### Modified

- `.planning/FRAMEWORK.md` 21523 to 22617 B: sections 5 and 7 open with the short way (tell the session "use the orchestration framework from dev"; it runs install and follows what it prints); section 7's second bullet runs install; For acp.5; line 33 names `scripts/framework/acp.mjs`; the version line; the three prompt blocks byte-identical. action: re-pull only
- `VERSION` 1.11.1-acp.4 to 1.11.1-acp.5. action: re-pull only
- `CLAUDE.md` (dev's pointer line, not SHARED): the Framework line names the installer. action: none; a stream may append the same clause to its own Framework line

### Grandfathering

Nothing to rewrite. Plans in flight run as written; the digest, stream roadmap and ledger shapes are unchanged. The long
prompts in FRAMEWORK.md sections 5 and 7 stay as the fallback.

## 1.11.1-acp.4 (2026-09-26)

(decision details omitted). Plans 12-06 (the planning side), 12-07 (the running side) and
12-08 (this version); why and what: `.planning/phases/framework/12-ACP4-BASELINE.md` (10-45 took four executor
runs and 1.97M tokens). Made on dev, main checkout. Every bullet ends with its action for another session.

### Added

- `scripts/framework/lint-plan.mjs` (12-06): the deterministic plan lint, 11 rules (fm, f-files, f-code, f-tasks, t-files, delta, d-pins, d-old, gates, c-card, size), exit 0/1/2, `--self-test`; plan-phase step 9b runs it before the checker. action: re-pull only
- `templates/baseline-card.md` (12-06): written before the planner (plan-phase step 7b): base counts in this environment, every registered truth measured at base, the blast radius, the split. action: re-pull only
- `scripts/framework/outline.mjs` (12-07): a file's functions, classes, exports, headings and banners with start-end lines; the top level tiles the file; `--self-test`. action: re-pull only; read a file over about 1,500 lines by its outline first
- `templates/progress.md` (12-07): the executor's progress card, `{phase}-{plan}-PROGRESS.md` beside the plan, updated after every task and gate, read by a continuation, deleted in the metadata commit. action: re-pull only

### Modified

- `references/model-profiles.md` 3035 to 3433 B (commit 41cfcd1dc, outside a plan, the owner's correction) and this plan's rows in `commands/gsd/plan-phase.md`:67 and `workflows/verify-work.md`:37: the plan checker runs on Opus, the quality column names it; no phase role (planner, checker, executor, verifier) uses Sonnet or Fable. action: re-pull only; spawn gsd-plan-checker with model opus
- The owner-added lint rules d-old (a MODIFIED or REMOVED line carries old:, and the lint searches the tests still holding the old value outside its pins) and f-tasks (a code plan above 3 tasks fails), and `references/read-contract.md` section 7's one added bullet (MODIFIED and REMOVED lines also carry pins: and old:). action: rewrite nothing already in flight; plans written after the re-pull carry pins: and old: and pass the lint
- A crash while linting one plan (the 12-06 deviation) prints FAIL PATH internal: message and exits 1, never a stack trace. action: re-pull only
- `commands/gsd/plan-phase.md` 22607 to 24433 B (12-06, 12-08): step 7b, the baseline card before the planner; step 9b, the lint after every PLANNING COMPLETE and revision, a FAIL goes back to the planner without the checker; the checker row above. action: re-pull only
- `agents/gsd-planner.md` 28945 to 30428 B and `agents/gsd-plan-checker.md` 17492 to 18649 B (12-06): both read the card; pins: and old: on every MODIFIED and REMOVED line; Dimension 5's 15+ files never waived, a code plan blocks above 10 files or 3 tasks. action: re-pull only
- `references/read-contract.md` 10983 to 12927 B: section 9, measure before planning (12-06); section 10, resuming and big files (12-07); the Planner, Plan checker and Executor rows of section 3 read a big file's outline first, the Executor the progress card. action: re-pull only
- `templates/phase-prompt.md` 19350 to 20115 B: the delta example carries pins: and old: (12-06); the checkpoint behaviour follows execute-phase step 6, a parallel wave restarts from NN-PROGRESS.md (12-08). action: re-pull only
- `agents/gsd-executor.md` 16994 to 18682 B (12-07): RULE 5, stale pin (only this plan's old: literal or a card pin; the new value read from the test's failure, the old kept as a _BEFORE_ const; the stops stay); patterns B and C; a continuation reads the card only; final_commit deletes it. action: re-pull only
- `workflows/execute-plan.md` 10699 to 11067 B (12-07): RULE 1 to 5; the checkpoint answered by message or by a continuation; the metadata commit deletes the card. action: re-pull only
- `workflows/execute-phase.md` 21363 to 22336 B and `commands/gsd/execute-phase.md` 17204 to 17441 B (12-07): checkpoint_handling step 6, a one-line decision back to the same executor by SendMessage while its context is under about 400k tokens, in a single-plan wave or a sequential run; otherwise a fresh continuation reading the card. action: re-pull only; answer a one-line decision by message where step 6 allows
- `templates/token-ledger.md` 2758 to 3011 B (12-07): the notes cell carries the model calls when the notification or log shows them; the token columns stay each agent's final context. action: re-pull only
- `VERSION` 1.11.1-acp.3 to 1.11.1-acp.4. action: re-pull only
- `.planning/FRAMEWORK.md` 20746 to 21523 B: the version line; section 3's table equals read-contract's again (12-06, 12-07); section 7's For acp.4 line; the update prompt unchanged. action: re-pull only

### Not in this version

- The render-repair behaviour spec, a pending todo (`.planning/todos/pending/2026-09-26-render-repair-behaviour-spec.md`), is the first use of this flow on app code. action: none

### Grandfathering

Plans written after the re-pull follow acp.4: the baseline card, pins: and old: in the delta, the lint before the checker, the
progress card and RULE 5 in execution. Plans in flight run as written. An adopted session rewrites nothing: the digest, stream
roadmap and ledger shapes are unchanged.

## 1.11.1-acp.3 (2026-09-26)

The Rule: Fable does not verify phases, and then: the planner runs on Opus too. Opus plans, executes and
verifies; no GSD role uses Fable. Made on the cloud continuation of
dev (branch claude/gracious-hawking-0llekt, which merges into dev). Every bullet ends with its action for another session.

### Modified

- `references/model-profiles.md`: the quality column's gsd-verifier row sonnet to opus; the quality philosophy says so; a new
  section, This project's split: Opus plans, executes and verifies phases, with no Fable override at spawn. action: re-pull only
- `workflows/execute-phase.md` and `commands/gsd/execute-phase.md`: the same verifier row in their lookup tables. action: re-pull only
- `commands/gsd/set-profile.md`: the quality example's verifier line. action: re-pull only
- `VERSION` 1.11.1-acp.2 to 1.11.1-acp.3. action: re-pull only
- `.planning/config.json` notes (dev's, not SHARED): the split restated; the planner override to Fable is gone. action: none
- `.planning/FRAMEWORK.md`: the memory note model-split-fable-plans-opus-executes is marked superseded. action: re-pull only

### Grandfathering

Nothing to rewrite. A plan in flight is unaffected; the next phase verification spawns gsd-verifier on Opus.
The owner's local memory note model-split-fable-plans-opus-executes is superseded: a coordinator no longer spawns the
planner on Fable. This file and model-profiles.md are the source.

## 1.11.1-acp.2 (2026-09-25)

Plan 12-05, option D finished. Every bullet ends with its action for another session: none, re-pull only, or rewrite WHAT.

### Added

- `references/read-contract.md` section 8, gate economy: the sweep once at the end (pre-registered counts), failing files only, at most 3 named mutants, the build once. action: re-pull only
- `agents/gsd-plan-checker.md` Dimension 9, behaviour delta (a blocker after this bump, a warning before) and a Dimensions table, rows 1 to 9, in both returns. action: re-pull only
- `agents/gsd-executor.md` gate_economy with the grandfather clause. action: re-pull only
- `.planning/FRAMEWORK.md` section 7: the re-pull and its checks, what you rewrite yourself, the update prompt. action: re-pull only

### Modified

- `references/read-contract.md` 8895 to 10983 B: section 7 REQUIRED for a behaviour-changing plan, one line per change with its file and test:; path:line citations; a medium plan at most 150 lines. action: re-pull only
- `templates/phase-prompt.md` 18662 to 19350 B: behaviour_delta required with test:; the verification pre-registers the section 8 gates; three guideline lines. action: re-pull only
- `agents/gsd-planner.md` 45010 to 28945 B: philosophy, discovery, TDD, user setup, examples, checkpoints compressed; the delta and the gates written in; a behaviour_delta revision row. action: re-pull only
- `agents/gsd-executor.md` 24422 to 16994 B: rule examples, example returns and the frontmatter walkthrough cut; commits by pathspec. action: re-pull only
- `agents/gsd-plan-checker.md` 25753 to 17492 B: dimensions 1-8 verbatim but their example issues (110 rule lines, 0 missing); Steps 3-9 one line each. action: re-pull only
- `agents/gsd-verifier.md` 23360 to 15972 B: the three levels, Step 9 and the report template verbatim; Step 5's functions to one table. action: re-pull only
- `agents/gsd-phase-researcher.md` 18910 to 11359 B: tool how-tos and query templates cut; its read contract verbatim; commit by pathspec. action: re-pull only
- `workflows/execute-plan.md` 56552 to 10699 B: points at gsd-executor.md for the rules instead of repeating them. action: re-pull only
- `references/git-integration.md` 7124 to 3689 B and `references/tdd.md` 7660 to 4126 B: the pathspec and message rule; vitest with --config and --outputFile. action: re-pull only
- `VERSION` 1.11.1-acp.1 to 1.11.1-acp.2. action: re-pull only
- `.planning/TOKEN-LEDGER.md` (dev's data, not SHARED): one note row, bytes before and after. action: none

### Removed

- The examples blocks: the checker's, the planner's specificity and dependency examples, the executor's rule examples and example returns. action: re-pull only
- `execute-plan.md`: resolve_model_profile, identify_plan, parse_segments, init_agent_tracking, segment_execution, load_prompt, previous_phase_check, issues_review_gate, offer_next, the display boxes and the duplicated deviation_rules, authentication_gates, deviation_documentation, tdd_plan_execution, task_commit. action: re-pull only
- `tdd.md` framework_setup, test_quality, commit_pattern; `git-integration.md` example_log, commit_strategy_rationale. action: re-pull only
- No file deleted; no path a plan or a command names removed. action: none

### Grandfathering

New rules apply to plans written after the re-pull. In-flight plans execute unchanged: a plan without a delta runs as written, and
a pre-bump plan whose verify asks for more sweeps gets one at the end, noted as "gate economy" (the executor's clause); the checker
warns, never blocks, on a plan first committed before this bump. OWNED files need no rewrite: the digest, stream roadmap and ledger
templates are unchanged.

## 1.11.1-acp.1 (2026-09-25)

### Added

- `.claude/get-shit-done/references/read-contract.md`: the load_workstream block (three guards), the read contract by role, the caps, test output to files, context budget rules, behaviour deltas.
- `.claude/get-shit-done/templates/state-index.md`: the workstream index, 40 lines / 4000 B.
- `.claude/get-shit-done/templates/workstream-state.md`: the digest, 100 lines / 12000 B, section budgets summing to 100.
- `.claude/get-shit-done/templates/workstream-roadmap.md`: the stream roadmap, one H2 per live phase, 200 lines / 24000 B.
- `.claude/get-shit-done/templates/token-ledger.md`: one row per plan, one section per stream.
- `.claude/get-shit-done/CHANGELOG-ACP.md`: this file.
- `scripts/framework/check-sizes.mjs`: the caps; --file, --digest, --cap, --self-test; "not adopted yet" and exit 0 without `.planning/workstreams/`.
- `scripts/framework/split-roadmap.mjs`: a ROADMAP.md into index, stream and milestone with a summing accounting line; --dry-run; refuses to overwrite without --force.
  (12-04) An OUT of `/dev/null` or `nul` is discarded before the path is resolved; before, it wrote a file named `nul`.
- `.planning/FRAMEWORK.md`: the adoption kit: layout, SHARED / OWNED / SHARED-APPEND, the first merge, the paste prompt, how updates flow.

### Modified: agents

- `gsd-planner.md`: reads the digest, PHASE_ENTRY and the summary frontmatter of at most four named prior phases; plan size caps.
- `gsd-plan-checker.md`: reads only the plans under check; Dimension 8, size (check-sizes --file); dimensions 1-7 byte-identical.
- `gsd-executor.md`: reads the index head and the inlined digest; test output to files; appends its Digest block; check-sizes --file and --digest at close.
- `gsd-verifier.md`: the goal from PHASE_ENTRY; summaries' frontmatter and Gates tables only; the three levels unchanged.
- `gsd-phase-researcher.md`: states its read contract.
- `gsd-integration-checker.md`: reads the summaries of the phases under check only.
- `gsd-roadmapper.md`: writes phase entries to the stream roadmap and the digest's Now.
- `gsd-debugger.md` (12-04): the fix commit stages and commits by explicit pathspec.

### Modified: commands (`.claude/commands/gsd/`)

- `plan-phase.md`: load_workstream; spawns carry the digest and PHASE_ENTRY; the checker gets only this run's new plans; TOKEN-LEDGER rows.
- `execute-phase.md`: inlines the digest; the phase-close commit by pathspec; TOKEN-LEDGER rows.
- `research-phase.md`: validates and describes the phase from PHASE_ENTRY.
- `verify-work.md`: load_workstream first; fix plans listed by ls.
- `discuss-phase.md`: load_workstream before validating the phase.
- `list-phase-assumptions.md`: load_workstream; validates by PHASE_ENTRY.
- `add-phase.md`: writes the stream roadmap; bumps the index's next free number.
- `insert-phase.md`: finds the target by PHASE_ENTRY; checks the next free number, never bumps it (a decimal takes no integer).
- `remove-phase.md`: validates by PHASE_ENTRY; edits the stream files; staged by path.
- `add-todo.md`: load_workstream; commits only the todo file.
- `check-todos.md`: matches todos against the stream roadmap headings.
- `new-milestone.md`: writes the stream roadmap and the digest.
- `plan-milestone-gaps.md`: gap phases go to the stream roadmap.
- `audit-milestone.md`: scoped to the milestone's own phases.
- `complete-milestone.md`: names the two indexes and the stream files.
- `pause-work.md`: writes the digest's Session continuity; runs check-sizes (the default set).
- `resume-work.md`: the index-then-digest load.
- `progress.md`: reads the index, the digest and the stream roadmap.
- `quick.md`: passes the digest to its planner and executor; pathspec staging.
- `help.md`: points at the digest and the stream roadmap.
- `update.md` (12-04): a first step refuses on an -acp version and points at `.planning/FRAMEWORK.md`.

### Modified: workflows (`.claude/get-shit-done/workflows/`)

- `execute-phase.md`: reads the index head and the digest.
- `execute-plan.md`: reads the digest; writes the stream files; routes by the stream roadmap.
- `verify-phase.md`: the goal from PHASE_ENTRY.
- `verify-work.md`: passes the digest, PHASE_ENTRY and the fix plans by path.
- `discuss-phase.md`: validates and names the phase from PHASE_ENTRY.
- `list-phase-assumptions.md`: validates by PHASE_ENTRY.
- `complete-milestone.md`: summary frontmatter only; moves closed phase sections out; counts the milestone's own summaries; pathspec staging.
- `resume-project.md`: the index, then the digest.
- `transition.md`: the index, then the digest; writes the stream files.

### Modified: references, templates, the rest

- `references/continuation-format.md`: phase context from the stream roadmap.
- `references/git-integration.md`: the plan-close commit stages the SUMMARY, the digest and the stream roadmap by pathspec; (12-04) the initialization commit names its five files.
- `references/planning-config.md`: the workstream and notes keys; the commit_docs example commits the digest by pathspec.
- `references/tdd.md`: the TDD plan example drops the ROADMAP.md include.
- `templates/phase-prompt.md`: a plan's context names the digest and PHASE_ENTRY.
- `templates/planner-subagent-prompt.md`: names the digest and the phase entry.
- `templates/summary.md`: rewritten to the 120-line skeleton ending in the Digest block (246 to 150 lines).
- `VERSION` (12-04): 1.11.1 to 1.11.1-acp.1.
- `.claude/hooks/gsd-check-update.js` (12-04): on an -acp version writes update_available false and skips npm; the upstream child is byte-unchanged.
- `.planning/config.json`: the notes key (the model split); no workstream key on dev.
- `CLAUDE.md`: Context Management points at the index, the digest, the contract and FRAMEWORK.md.

### Removed

- Whole-file inlining into spawns: `STATE_CONTENT=$(cat .planning/STATE.md)` and `ROADMAP_CONTENT=$(cat .planning/ROADMAP.md)`.
- Plan and summary globs into a prompt: `cat .planning/phases/*/*-SUMMARY.md`, `@...*-PLAN.md`, the audit's Glob of every summary.
- `@.planning/STATE.md` and `@.planning/ROADMAP.md` in the plan template and the TDD example.
- Broad staging: `git add -A` (gsd-debugger, twice), `git add .planning/` (remove-phase, git-integration), `git add -u`
  (execute-phase, the complete-milestone workflow), glob adds (pause-work, planner revision), index adds (quick, todos).
- No file was deleted.

### Unchanged on purpose

- `commands/gsd/new-project.md` and the templates `roadmap.md`, `state.md`, `milestone-archive.md` keep 1.11.1 shapes:
  a brand-new project starts from them, then adopts the workstream layout (`.planning/FRAMEWORK.md` section 5).
- `.claude/settings.json`, `.claude/settings.local.json`, `hooks/check-codex-reviews.js`, `hooks/gsd-statusline.js`.
- The roles, the checker's dimensions 1-7, the verifier's levels, the teeth and build gates.
- Project data migrated by 12-02 (the indexes, the dev digest and stream roadmap, the archives, the ledger) is dev's,
  not the framework's; it is not re-pulled by other sessions.

## How to bump

- Only dev bumps. In one pause: set `VERSION` to the next `1.11.x-acp.N` (from acp.14 1.11.2, the edition shared with Codex); add a `## 1.11.x-acp.N (date)` section above
  the previous one with Added, Modified, Removed per file; commit each file alone by pathspec.
- Other sessions re-pull at their next pause: compare `cat .claude/get-shit-done/VERSION` with
  `git show dev:.claude/get-shit-done/VERSION`; when they differ, run the re-pull of `.planning/FRAMEWORK.md` section 7
  and read the new section here.
- Never `/gsd:update` or `npx get-shit-done-cc`: the upstream package (deprecated at 1.42.3) overwrites the tailored
  files; `@opengsd/gsd-core` needs Node 24 and rewrites `.claude/settings.json`, where the Codex-exchange hooks live.
