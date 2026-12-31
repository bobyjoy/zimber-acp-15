# What is new in Zimber ACP 16

## Architecture eras

| Era | Claude half (GSD-ACP) | Codex half | Public package | How a plan reaches dev |
|-----|-----------------------|------------|----------------|------------------------|
| Old way | up to 1.11.2-acp.15 | up to 1.11.2-acp.15-codex | up to 15.6 | each lane lands straight into dev |
| Tracks | from 1.11.2-acp.16 | from 1.11.2-acp.16-codex | from 16.0 | plans land into a track branch; each track reaches dev in one daily landing |

Going back to the old way: use tag `v15.6` of this repository (and remove `home` from the lane cards). Versions 15.0 to
15.6 are described in [WHATS-NEW-IN-15.md](WHATS-NEW-IN-15.md).

## Version 16.13 (31 December 2026)

Joins first. A day is measured by the plans that were joined, not by busy helpers. The Claude half moves to `1.11.2-acp.71`, the Codex half to
`1.11.2-acp.74-codex`. This version comes from reading 129 framework commits of four days against the records of the same days.

**What was wrong**

- Ten hours cost half a weekly limit and joined no plan, while 138 to 181 finished branches waited. Every rule asked for more helpers; none asked for a join.
- Two or more helpers worked on the same plan one after the other, with nothing new in between.
- 68 of the 86 red test files of one day were missing files in the test folder, not faults. A run that was killed lost nine green groups.
- 72 dead reservations stood in the records of the heavy queue. One of them had its own special code, 180 lines, so that planning could go on.
- Finished code was reported as done although nothing in the program called it. Nobody could use it.
- 47 of the 129 commits were lessons, none of them with a test. They and a score every half hour filled 29 half hours without one join.

**What is new**

| Change | Script or file | For | What it does |
|---|---|---|---|
| Joins first | `flow.mjs` | Both | Counts joins and the finished branches that wait. After 3 hours without a join it says JOIN FIRST, and the tick wakes the coordinator once for it |
| Ask before each helper | `flow.mjs --start=KIND --plan=LANE` | Both | Refuses a second helper without a new fact, and the same blocker a third time |
| One owner per plan | `coordinator.md`, `standard-brief.md`, `WORKER-CARD.md` | Both | The helper that builds a plan also repairs, tests and joins it. The line names finished branches without an owner |
| Built, not connected | `connected.mjs`, `plan-tracker.mjs` | Both | Follows the imports from the entry points, name by name, and names every new file and function that nothing reaches. The plan stays in the tracker until the main line reaches it. It never blocks a join |
| Lost jobs close themselves | `heavy-jobs.mjs` | Codex | A job whose launcher died gets an end record with its last sign of life. One that never started is withdrawn, one that started failed without a result |
| A short context | `wake-steps.mjs` | Both | An alarm when the coordinator's context passes about 100k |
| Lessons with a check | `acp-save.mjs`, `LESSONS.md`, `LESSONS-LIBRARY.md` | Codex | A lesson needs a named test, is saved once a day, and the page has a limit of 8,000 bytes. The old list is the library |
| A walk names its lane | `heavy-ticket.cjs`, `gate-slot.sh` | Both | A walk without a lane in its label is refused before it waits; it used to wait as "unknown" and stop the planning |
| Helper counts step back | `helper-load.mjs` | Both | No alarm about few helpers while joins come first |

**Measured on the old records.** At three points of the ten hours without a join `flow.mjs` says JOIN FIRST, and at the hour after the first join it says ok. On a copy
of the real folder `heavy-jobs.mjs` closed 72 of 72 lost jobs, a second run found none. `connected.mjs` named 37 files that a published release really does not use.
All 47 lesson commits would have been refused. No savings are measured yet for this version itself.

**What is not there**

- The track tools, as before, because they are bound to the source project. There they now check and fetch every input before the first test group and write a
  receipt after each group. Here both are rules in words (`coordinator.md`, Landing a lane, rule 1).
- Nothing forces the coordinator to ask `flow.mjs --start`. It is a command and a rule, not a hook.
- `connected.mjs` reads text and runs nothing: it cannot see a call behind a constant that is off, or an optional argument nobody passes.

**To take it over**

1. Copy `scripts/framework/`, `.claude/get-shit-done/` and the Codex half again. Put your own rows back into `PARALLEL-WORK.md`.
2. Set `connected` in `.planning/acp-limits.json` (`acp-limits.example.json` shows the form). At each join run
   `node scripts/codex-acp/connected.mjs --base=REF --plan=ID --record`.
3. Add `flow: JOIN FIRST` to the wake words of the Tick wake rules (`ACP-SETUP.example.md`).
4. `node scripts/framework/flow.mjs` lists your finished branches. Join them, or write `"dropped": "why"` on their lane cards.

**Tests**: both halves in one project folder, all 71 test files: 966 tests pass. The six tests of `next-16-typecheck.test.cjs` need a real Next.js app around them, which that folder did not have; that file and its script did not change in this version, and they pass in the source project. One test about processor time failed once on a full processor and passed alone. New tests: `flow.test.mjs` (6), `connected.test.mjs` (7), and new cases in the tests of `heavy-jobs`, `helper-load`, `wake-steps`, `acp-save`, `order-status`, `lane-activity` and `heavy-ticket`.

## Version 16.12 (29 December 2026)

Free helpers get work, and the disk is cleaned without a person. The Claude half moves to `1.11.2-acp.70`, the Codex half to
`1.11.2-acp.73-codex`.

**What was wrong**

- One to three helpers worked for six hours beside 57 open plans. The list of open work was filled by hand and had expired, so 72 reports in a row
  said that there was nothing to do. Nobody counted working helpers.
- A saved progress card was shown as "in work", also when nobody worked on it.
- About half of a coordinator's automatic wakes, 19 of 39 in five hours, were turns of four steps or fewer. Together they read 10.3 million input
  tokens, because each one reads the whole chat again.
- A test run that had only waited could end with zero and count as passed.
- The manual said that the self tick cleans the disk. No line of the tick did it, and the disk fell to its floor during a paid test.

**What is new**

| Change | Script or file | For | What it does |
|---|---|---|---|
| Helpers at the same time | `helper-load.mjs` | Both | Counts working helpers per chat against the open plans; ALARM under 3 while plans wait. "Not measured" is said, never "fine" |
| A live list of work | `parallel-work.mjs`, `plan-inventory.mjs`, `PARALLEL-WORK.md` | Codex | Reads the plans on the branches at each report and names the next item for each free place, on all stages, one writer per file area |
| Working or paused | `owner-report.mjs`, `round-report.mjs` | Codex | A plan is worked on only when a helper made a model call in the last ten minutes |
| Holds and gates with a date | `PARALLEL-WORK.md`, `coordinator.md` | Both | After a day a hold is checked again. It never opens by age, and never stays shut unseen |
| Watching is a script's work | `coordinator.md`, `COORDINATOR-START.md` | Both | A rule: no helper and no AI loop watches. A script reads files and wakes the AI once for a new fact |
| No empty passes | `heavy-ticket.cjs`, `heavy-detached.cjs`, `heavy-jobs.mjs` | Both | A pass needs proof that the command started and ended; without it exit 70 |
| The tick cleans the disk | `disk-keeper.mjs`, `round-wake.mjs` | Both | Under 65 GiB free it starts your cleanup tool and says what it kept and why; a failure is an alarm |
| Repair of this package | `round-lanes.mjs` | Codex | The report and its tests run from this package's own folders |

**What is not there**

- Most quiet wakes are not yet held back by a script on the Codex side. A script can skip only the half-hour safety wake when nothing is new; every
  other wake without news still costs a short turn. Holding those back is planned. The rule and the counters only make them visible. On the Claude side `tick-watch.mjs` already wakes only on new lines, but a line whose number changed is new.
- The cleanup tool itself. The source project's tool is bound to its own folders. Without your own the disk keeper only says that the disk is low.
- No savings are measured yet for this version.

**To take it over**

1. Copy `scripts/framework/`, `.claude/get-shit-done/`, `tools/codex-health/` and the Codex half again.
2. Set `cleanupTool` in `.planning/acp-limits.json` (`ACP-SETUP.example.md` says what the tool must answer) and add the new wake words from the
   Tick wake rules block there.
3. Codex: put `PARALLEL-WORK.md` into `.planning/codex/` and replace its example rows; write your tracks into
   `.planning/workstreams/dev/OWNER-REPORT.json`; run `node scripts/codex-acp/capacity-watch.mjs --slots N` once per session. Until these
   files exist, the report says `ALARM INVENTORY SUSPECT`: that means "not set up yet".
4. `node scripts/framework/helper-load.mjs --hours 6` shows how many of your helpers really worked.

**Tests**: the 14 changed or new test files pass, 320 tests, none failed or skipped. In the run of all 75 test files, 74 passed. The other one, `landing-reads.test.mjs`, did not change in this version: one of its tests fails on a PC where the setting `NODE_USE_ENV_PROXY` is on, because Node then prints a warning into the text the test reads. It passes with the setting off. Its second test needs Vitest 4 and was skipped. Three test files (`landing-carry`, `round-report`, `round-wake`) need the `typescript` package in your project.

## Version 16.11 (27 December 2026)

The coordinating chat costs far less, and both halves now count what it costs. The Claude half moves to `1.11.2-acp.68`, the Codex half
to `1.11.2-acp.70-codex`.

**What was wrong**

- The coordinating chat joined, tested and repaired by itself. Every step reads the whole chat again: 50 steps and 9.4 million input tokens for one
  wake, 39% of everything the team used.
- Nobody saw it. The log of the chat had outgrown the reader, so its use was missing from the table instead of raising an alarm.
- A heavy slot stayed free for about 35 minutes, because the steps of a list were read as a waiting line.

**What is new**

| Change | Script or file | For | What it does |
|---|---|---|---|
| Steps per wake | `wake-steps.mjs` | Claude | Counts steps and input of each wake; ALARM over 15 steps, a median over 8, or unknown usage |
| Steps in the round report | `round-report.mjs`, `round-efficiency.mjs` | Codex | Median, last wake, input per step, use per hour, with an ALARM |
| One release lead | `coordinator.md`, `COORDINATOR-START.md` | Both | One named helper reviews, joins and tests; the chat decides and ends within 8 steps |
| Notes that can wait | `round-wake.mjs` | Codex | `Urgency: low` waits for the next pickup |
| Free slot | `round-report.mjs` | Codex | Compares a free slot with the next run that is ready |
| Old lane records | `coordinator-shift.mjs` | Codex | Proven old records no longer block the hand-over |
| Lane counts | `round-lanes.mjs` | Codex | Up to three workers, one time limit |
| Repair of this package | `round-efficiency.mjs` | Codex | The wake counter knows its own calls in any project folder; it needs the `typescript` package |

**Measured** in two checks in a row after the change: 6 to 7 steps and 1.0 to 1.4 million input a wake; the chat's share 18% and 11%. The first evening only:
measure your own.

**To take it over**

1. Copy `scripts/framework/`, `.claude/get-shit-done/`, `tools/codex-health/self-tick/` and the Codex half again. No new setting.
2. Claude: `node scripts/framework/wake-steps.mjs --hours 9` shows your own wakes.

## Version 16.10 (27 December 2026)

Waiting costs a helper far less, and a Codex coordinator hears the warnings it missed. The Claude half moves to `1.11.2-acp.67`, the Codex half
to `1.11.2-acp.67-codex`.

**What was wrong**

- A helper's cache lives 5 minutes, and the calls of one step run one after another. Two waits in one step outlived it, and the whole context was
  paid for again. Measured on one night: 9.25 of 35.5 million written tokens, mostly for two waits in a step. Two rules pulled against each other:
  ask everything in one turn, and wait once per step.
- A Codex coordinator never saw the warnings of the 30-minute self tick, its cards did not send workers to the builder rules, and two texts gave
  two different waiting times.

**What is new**

| Change | Script or file | For | What it does |
|---|---|---|---|
| Several runs, one wait | `wait-run.mjs` | Both | Takes several `--file`; all calls of one step share one time |
| Wait guard | `wait-guard.mjs`, `install-context-guard.mjs` | Claude only | Refuses a helper's second waiting call in one step. Off until you install it |
| What waiting cost | `wait-cost.mjs` | Claude only | Reloads by cause, and one number to compare between nights |
| One rule for waits | `standard-brief.md`, `TEST-RULES.md` | Both | Claude: alone in its step, 170 s. Codex: few long waits, its cache holds about 30 minutes |
| Warnings reach Codex | `COORDINATOR-START.md`, `tick-wake-rules.json` | Codex | The coordinator runs the self tick at each 30-minute check |
| Handover reading order | `AGENTS.md` | Codex | Current state and roadmap first |
| Watch survives a locked file | `tick-watch.mjs` | Both | Tries the rename of its state file again |

**What to do when updating**

1. Copy `scripts/framework/`, `.claude/get-shit-done/` and the Codex half again.
2. Optional, once per machine: `node scripts/framework/install-context-guard.mjs` (`--status`, `--remove`).
3. Codex setups: add `"NEVER STARTS"` to the `wake` list of `tick-wake-rules.json`.

Not shipped, as before, because they are bound to the source project: the track tools, the worktree clean-up and the link to a second computer.

## Version 16.9 (26 December 2026)

A landing list meets fewer surprises, waits are shorter, and the queue says when a job cannot start. The Claude half moves to
`1.11.2-acp.65`, the Codex half to `1.11.2-acp.65-codex`.

**What was wrong**

- A landing list went red one test at a time: each held a stored text, hash or field list of code the round had changed on purpose. The test
  files themselves had not changed, so no early run held them. The early list also read each Vitest config as text and missed files added with
  `.push()`.
- Some test groups ran whole at every repair, because the tools could not read their config.
- A job could ask for more memory than the computer had free all day, and wait without a word.
- An app build that had waited for its turn gave up because a little memory was missing for a moment. Groups of a landing list gave up behind
  a long walk, and the list went on without them.
- One summary for two plans counted both as not started, and a plan that was given up stayed open in the reports.

**What is new**

| Change | Script or file | For | What it does |
|---|---|---|---|
| Stored values first | `pretest-list.mjs --pins --reds` | Both | Lists the tests that hold stored values, changed or not, before the landing list starts |
| More greens kept | `landing-carry.mjs`, `sweep-readers.mjs` | Both | Carries single files for more shapes of configs |
| Never starts | `gate-slot.sh`, `heavy-ticket.cjs`, the self tick | Both | Names a waiting job that cannot fit, once, with the way out |
| Builds keep their turn | `heavy-memory.cjs`, `heavy-run.cjs` | Both | Waits on while little memory is missing or the gap shrinks |
| Lists finish | `landing-carry.mjs --wait-until` | Both | A group that never started runs once more; it waits behind a job that excludes it |
| True counts | `owner-report.mjs`, `plan-tracker.mjs` | Both | `"closed"` plans count nowhere; a joint summary counts for each plan |

**What to do when updating**

1. Copy `scripts/framework/`, `scripts/codex-acp/`, `.claude/get-shit-done/` and `tools/codex-health/` again.
2. Add `"NEVER STARTS"` to the `wake` list in your `.planning/ACP-SETUP.md`.
3. Before your next landing list run `pretest-list.mjs` with `--pins` and `--reds` (TEST-RULES.md, Joins). It needs the package `typescript`.
4. The first landing run after the copy may run a few groups whole once more; from the next one their files are carried.
5. A plan that ended without landing: add it to `"closed"` in `OWNER-REPORT.json`.

Not shipped, as before, because they are bound to the source project: the track tools, the worktree clean-up and the link to a second
computer. Needs Windows for the memory and process measures.

## Version 16.8 (25 December 2026)

A landing runs only the tests that can have changed, helpers finish what they start, and the rules and tick programs live in git in one
copy. The Claude half moves to `1.11.2-acp.60`, the Codex half to `1.11.2-acp.60-codex`.

**What was wrong**

- Helpers handed over at 200k (Codex: near 120k) of context to save cost. Measured on 376 helpers, a call costs the same at 100k and at
  300k, but each successor reads everything again: 30 percent of all cost was reading before the first written line.
- A repair of a few test files made a landing run over half of all test files again, one group after the other. The tools judged a test by
  what its text could read, and a test that lists the source folder could read everything.
- The programs of the self tick and the builder rules had two copies. Four programs had drifted apart, and nobody saw it.
- A stopped test could leave a waiting program behind that used a whole core for hours.
- In this package the self tick never listed failed heavy runs (16.6 and 16.7). It does now, so old failures may show once: write the
  understood ones into `heavy-classified.json`.

**What is new**

| Change | Script or file | For | What it does |
|---|---|---|---|
| Hand over later | `standard-brief.md` rule 12, `context-guard.mjs`, `WORKER-CARD.md` | Both | A helper finishes in one context; it hands over only above 300k with much work left |
| Greens are kept | `landing-carry.mjs` (with `carry-select.mjs`, `run-beside.mjs`, `listed-folders.mjs`) | Both | Runs only the test files whose inputs changed since they last passed, three groups at once |
| Real reads count | `landing-reads.mjs`, `read-recorder.cjs` | Both | Records which files each test really opened; while none of them changes, its green goes on. Measured: one repair ran 403 files again; with the record about 100 (estimated from a sample) |
| Check before a push | `push-check.mjs` | Both | Looks for keys in every file version a push would send; never prints one |
| One copy in git | `tools/codex-health/self-tick/`, `self-tick-in-git.test.mjs` | Claude | The tick runs from git; a test fails when a program is missing there |
| Builder rules | `references/builder-brief.md` | Claude | The newest rules for a helper that builds, each one once |
| Your own prompts | `references/builder-brief.md`, `TEST-RULES.md` | Both | A wrong AI result is also looked for in the full prompt that was sent; ideas for big system prompts go on a list |
| Programs nobody waits for | `stray-programs.mjs` | Both | Named in the self tick, never stopped |
| Idle hands | `idle-hands.cjs` | Both | Says when plans are ready and few helpers work |
| Values that stayed old | `repin-join.mjs --left=REF` | Both | Names files that still hold a value renewed elsewhere; ids that record history are left alone |
| A waiting job ends cleanly | `gate-slot.sh` | Both | It no longer hangs when one of its programs is stopped |
| Small runs are quieter | `light-run.mjs`, `--timed` | Both | They get less of the processor; a check with a real time limit keeps its share |
| Early refusal | `heavy-detached.cjs` | Both | A walk that would be refused says so before it waits |

**What to do when updating**

1. Copy `scripts/framework/`, `scripts/codex-acp/`, `.claude/get-shit-done/` and `tools/codex-health/` again.
2. In `.planning/acp-limits.json` set `contextGuard.first` to 300000 and add `ourFolders`.
3. Start the self tick from `tools/codex-health/self-tick/` and delete a second copy if you have one.
4. For `landing-carry.mjs` add `landingCarry` (example: `acp-limits.example.json`). Its first run tests everything and records
   what each file opened. The packages `typescript` and `vitest` must be installed in the project; the record needs Vitest 4 and Node 22.15.
   `LANDING_READS=off` switches the record off.
5. Before your next push run `push-check.mjs`.

Known and harmless: case q9 of `gate-queue.test.sh` prints a line with `ENOENT` and `.gate.running.json` at times. Its exit codes are right.

Not shipped, because they are bound to the source project: the track tools, the link to a second computer and the replay of past
landings in `landing-carry.mjs`. Needs Windows for the memory and process measures, as before.

## Version 16.7 (24 December 2026)

Joining two rounds costs less, and a look at the running app no longer holds the whole queue. The Claude half moves to
`1.11.2-acp.53`, the Codex half to `1.11.2-acp.53-codex`. New scripts are in `zimber-acp-15-codex/scripts/codex-acp/`; in a project
they go to `scripts/codex-acp/`, also if you use only the Claude half.

| Change | Script or file | For | What it does |
|---|---|---|---|
| Stored ids after a join | `repin-join.mjs` | Both | Takes every stored file id anew after two branches are joined; `--dry` shows what it would do |
| Join rules | `TEST-RULES.md` | Both | Order of the steps after a merge, and two kinds of test never to write |
| An ended run is told once | `left-runs.cjs` (moved) | Both | The coordinator is no longer woken again for the same runs |
| Free look | gate (Claude folder), `--free-look` | Both | A walk that buys nothing shares the computer with tests and an app build |
| Page jobs wait for the processor | gate, `light-run.mjs` | Both | Browser-drawing jobs start when the processor has room |
| Who held the queue | `big-jobs.mjs` | Both | Hours waited behind each kind of job |
| Early test run | `pretest-list.mjs` | Both (needs a second computer) | Lists the test files of a finished round |
| App build stays alone | gate | Both | A build no longer loses its turn at a later step |
| Waste is counted better | `efficiency.mjs` | Claude | A large context is a note; lost work is what is counted |

Not shipped, because they are bound to the source project: the track tools, the link to a second computer and the carry of
earlier test results.

## Version 16.6 (24 December 2026)

Short tests no longer wait behind long ones, waiting helpers cost less, and the queue of heavy jobs counts memory correctly. The
Claude half moves to `1.11.2-acp.50`, the Codex half to `1.11.2-acp.50-codex`.

"Heavy queue" means the shared queue for large test runs and builds. "Small run" means a test or check of about a minute.
The new scripts are in `zimber-acp-15-codex/scripts/codex-acp/`. In a project they go to `scripts/codex-acp/`, also if you use
only the Claude half.

| Change | Script or file | For | What it does |
|---|---|---|---|
| Light line for small runs | `light-run.mjs`, `light-types.mjs` | Both | Small runs start beside the heavy queue, a few at a time, and leave memory for it. The queue now refuses the short type check |
| A small run gives way | `light-run.mjs`, exit 77 | Both | A small run that grows past the memory it asked for stops itself when a big job needs room. Run it again: it then asks for more |
| A run without its helper | `light-run.mjs --leave=LOG`, `left-runs.cjs` (self tick) | Both | The run goes on by itself, the helper hands back, and the self tick says when it ended |
| End runs | `end-batch.mjs` | Both (written for Claude helpers) | A helper hands back with a list of its last tests; a program runs them, so no helper waits and pays to reread its context |
| Memory holders | `memory-holders.mjs` | Both | Says which program holds the memory when jobs cannot start, and what is known to help |
| Progress table | `owner-report.mjs` | Both (optional) | Plans per track: joined, waiting, being built, not started |
| Gate books real memory | gate (Claude folder) | Both | Shared memory of many programs is no longer counted once for each of them, so more jobs fit |
| Waiting costs nothing | `gate-slot.sh` | Both | One program looks at the queue for all waiting jobs. Measured for a minute: 12 programs started, before 451 |
| App builds keep their turn | gate (Claude folder) | Both | A build in steps starts only when its biggest step fits, and waits in place for memory instead of losing its turn |
| Never green without a run | `gate-slot.sh`, landing tools | Both | A run stopped from outside no longer reads as passed; a pass counts only for the commit it ran on |
| One full check at the landing | `coordinator.md`, `TEST-RULES.md` | Both | Plans joined into one round and about to land are tested once, by the landing |
| Gate test holds on a full processor | `gate-slot.test.sh`, `gate-queue.test.sh` | Both | The test waits for events, not fixed times |
| New lessons | `LESSONS.example.json` | Claude | For example: measure a memory need, do not guess it; a helper should not wait with a large context |

Needs Windows: the memory measures read Windows process lists. On other systems `memory-holders.mjs` sees no programs.

Not shipped, because they are bound to the source project: the track tools (running the groups of one check side by side,
check receipts that name their machine, a second landing run beside the first) and the link to a second computer.

## Version 16.5 (23 December 2026)

The shared queue of heavy jobs wastes less time and breaks less, helpers are told when their context grows large, and both
checkers must prove they can report. The Claude half moves to `1.11.2-acp.44`, the Codex half to `1.11.2-acp.44-codex`.

| Change | Side | What it does |
|---|---|---|
| Stored copies (`stored-copies.mjs`, `--files LIST`) | Both use it, the script sits in the Codex folder | Runs at once the tests that hold an outdated hash, size or count, and a helper's own test list as separate measured jobs |
| Context guard (`context-guard.mjs`) | Claude only | Tells a helper its context size from 150k tokens, so it commits and hands back in time. Off until you run `install-context-guard.mjs` |
| Memory counted once | Both (gate) | A job beside running jobs reserves only what they may still take, so more jobs start |
| Queue robustness | Both (gate) | A briefly held shared file no longer ends a job; a ticket whose run ended leaves the queue; a script that hides a test run is refused |
| Job sizes | Both (gate) | A size comes only from a record of the same command; a short-of-memory test job starts with one worker |
| Checker can speak | Both checkers | Every kind of finding is tested with a planted case, carries a cost, and a daily line says what was checked |
| Checker under full load | Codex-side checker | Reads get 60 s and one retry; what still fails is named "not measured" and the check goes on. The setup sets the timer's priority, which Windows makes low |
| Wide tests run once | Both | A plan runs at most 12 test files; `stored-copies.mjs` refuses more without `--round`, which means the joined code |
| Unlimited mode | Both | On the owner's word the cap on open phases is lifted until a set time; checks, floors and spending limits stay |
| HIGH LOAD and LOW LOAD (`load-check.mjs`) | Self tick; Codex runs it by hand | Tells when the processor is full behind a long queue, and when too few helpers work in unlimited mode |
| Two rules | Both | Waiting must cost nothing; a fallback may not cost more than stopping |
| Waste meters | Claude only | Stored-copy failures and idle queue time are measured, each with a lesson |
| Bounded reads | Codex only | A few proven files no longer make whole test groups run again |
| General lessons | Both | The example lessons and the Codex lessons are rewritten without project history |
| `tools/release-check.mjs` | This repository | Refuses a release that holds private names, addresses, keys, plan numbers or app files |

Not shipped, the rule in words: after a failed merge check only the red files and the files the fix reaches run again (the
track tools that do it are bound to the source project).

Next: acp.45, cheap waiting in the queue itself. Until then every waiting job still asks every few seconds, so keep the queue short.

## Version 16.4 (23 December 2026)

Both AIs now check their own waste and each other, and the gate keeps the computer busier. The Claude half moves to
`1.11.2-acp.36` and the Codex half to `1.11.2-acp.36-codex` (its VERSION file holds the package version, 16.4). Words used here:
a *coordinator* is the AI session that hands out work; a *helper* is a sub-agent it starts; the *gate* is the queue that lets
heavy test and build jobs run without running out of memory.

| Change | What it does | What it saves |
|---|---|---|
| Self-improvement loop (`efficiency.mjs`, `self-improvement.md`, example lessons and limits) | Reads the session logs, measures waste, records a general lesson and checks later whether it worked | Finds token and time waste that nobody would look for; a fix that did not work shows up |
| Self tick (`tools/codex-health/self-tick/`) | Every half hour: warns when the queue is stuck, when memory is free but little is running, when the other AI or its monitor is silent | Hours of an idle computer that a person would otherwise have to notice |
| Codex-side checker (`zimber-acp-15-codex/checker/`) | Codex watches the Claude side and writes a short note only for a major problem | A quiet check costs no model tokens; minor notes, which cost more than they bring, are not sent |
| Peer monitor rules | A note must name its measured cost; the receiver declines by default; a stalled partner is woken first | Time spent reading and polishing minor findings |
| Gate | A few test files share the computer instead of waiting for an empty one; names like "build" in a test file no longer block the queue; planned disk use is capped | Waits of 15 to 70 minutes for checks of a minute or two |
| Detached runs | Can wait for memory instead of failing; a dead job no longer marks a folder busy; a refusal says what to do next | Reruns and stuck folders |
| `wait-run.mjs` | Skips a second wait sent in the same step | A full re-read of a long session |
| Weekly usage | An outdated usage reading no longer counts as a reached limit | A night of an idle coordinator |
| Briefing rule 20 and newest-model rule | Helpers ask for everything in one turn; the newest model generation is always used | Extra turns, each of which pays for the whole context again |
| Installer | No longer refuses a branch because of plans that are open on the main development branch | A blocked update |

Not shipped, the rules in words (the source's track tools and its knowledge-base merge script are bound to that project): the
daily landing runs only tests whose inputs changed (in the source project 90 to 120 minutes less per landing in a replay of
four landings); a track check runs what a change reaches and keeps earlier passes; a git call that crashed is asked again,
never read as "no". The test configuration example formerly named for one project's browser suite is now `scenarios`.

## Version 16.3 (21 December 2026)

Two token loops fixed on the Codex side, plus the monitor kit v7. The Claude half moves to `1.11.2-acp.35` and the Codex half to
`1.11.2-acp.35-codex` (its VERSION file holds the package version, 16.3). The two loops this release closes:

1. **A false "WAKE NOT ARMED / missing heartbeat" line.** The round report read the watcher's state file with a 16 KiB limit.
   Once that file passed 16 KB (a healthy watcher keeps many cursors) the report saw half a file and printed a false alarm
   every round, and every round investigated it. The reader now takes the writer's 64 KiB.
2. **Timed safety rounds that did full work.** Every 30-minute safety wake started a full coordinator round even when nothing
   had changed. Now `round-wake.mjs` runs `tick-watch.mjs --once` on the round report first, with the wake rules in
   `tick-wake-rules.json`; only a quiet result skips the model turn.

Shipped in this package:

- **Event-driven safety wake** (`round-wake.mjs`, `watch-receipt.mjs`, `tick-wake-rules.json`). The rules file sits at the root of
  the Codex half; copy it to `.planning/codex/` next to the cards. Without it every timer wakes the coordinator, as before.
  `round-wake.test.mjs` finds the rules and `tick-watch.mjs` in the project layout or in this package's layout.
- **Quieter round reports** (`round-chat.mjs`, `round-publish.mjs`, with tests). The full report stays on disk; the chat gets
  the path, what changed and what needs a decision; a standing warning repeats after 45 minutes.
- **One visible coordinator** (`coordinator-shift.mjs`, with tests; `check-collaboration-inbox.js --shift-status` in
  `exchange/scripts/`). A coordinator moves to a fresh chat only at a quiet boundary, at most once a day, through a card of
  under 8,000 bytes and an accept code. The day boundary is UTC plus `ACP_DAY_OFFSET_HOURS` (default 3).
- **Cards** (`COORDINATOR-START.md`, `WORKER-CARD.md`). A quiet round ends in three steps; the chat carries changes and
  decisions only; a restart above about 60k tokens at a quiet boundary; each command documented once; small files read once
  with a hand-off near 120k; a refused start keeps its valid passes.
- **Test fix** (`heavy-memory.test.cjs`): the changed-files types preflight is asserted as the worker form.
- **Peer monitor rules** (`references/peer-monitor.md`, linked from `coordinator.md`; a "Peer monitor" block in `ACP-SETUP.example.md`). While the other agent coordinates, this side is the monitor: the check loop (status, measured cause, a teaching note that makes the coordinator find the cause and write the lesson into its own ACP, a fix tracker, follow-up of every agreed fix for its effect and side effects, a next-check file), the check areas, the six-part teaching template, and the rule that the monitor leaves no cost on the coordinator and keeps its own cost low.
- **Monitor kit v7** (`tools/codex-health/`). New: `fixwatch.mjs` (a tracker with one status per agreed fix: OPEN, IMPROVING,
  DONE after two checks in a row, REGRESSED), `tokloops.mjs` (the TOKEN LOOPS block: rounds, report size in the chat, false
  alarms, restart floor, purposes, helpers over 120k, re-reads, weekly pace), `digest.sh` and `rules.json` (a short digest tick
  under `tick-watch.mjs`; quiet runs cost no model tokens), and `dig/` (read-only investigation scripts). The README gains the
  monitor's rules: the self-improvement loop, the teaching note, the read-only rules and the report rules. Kept as they were:
  `coord-health.cjs` (now with read-only git calls), `codex-eff.mjs`, `speed-check.mjs`, `tick.sh`, `merge-baseline.json`.

Not shipped, the rules in words (the source project's track tools and long guides, left out as in 16.0): see the Codex
CHANGELOG entry for 16.3: selecting track tests by their actual readers, the 45-minute admission wait, refused starts that
keep valid passes, and the quiet-round and one-visible-coordinator rules.

## Version 16.2 (21 December 2026)

Tools and rule text from the source project's acp.30 to acp.34. The Claude half moves to `1.11.2-acp.34` and the Codex half
to `1.11.2-acp.34-codex` (its VERSION file holds the package version, 16.2). Shipped in this package:

- **The gate backfills** (`heavy-memory.cjs`, `gate-slot.sh`). When the head of the queue waits for running suites to end,
  or for memory beside them, one measured suite behind it may start now if its recorded run time says it ends before the
  head could start. Run times are kept per gate key from this version on; backfill starts once a key has 3 runs.
  `ACP_GATE_BACKFILL=0` switches it off.
- **Own gate keys for more test rows** (`heavy-memory.cjs`). A whole vitest config with no npm script, a package's own suite
  and a `node --test` row each get a key of their own and share the gate once measured, instead of emptying it as a generic
  suite.
- **Changed-files types stay light** (`heavy-run.cjs`). The changed-files type check a worker queues is no longer planned as
  a whole type check, so it no longer waits hours behind big jobs.
- **Evidence never enters git** (`check-sizes.mjs --added REF`, standard-brief rule 19). It lists added files under your
  evidence folders or over the size limit. Switch it on with the "Repo weight" block (example in `ACP-SETUP.example.md`).
- **The self tick wakes the model only when needed** (`tick-watch.mjs`, coordinator.md rule 6). It runs your tick command
  every 30 minutes and wakes the session only on a new wake line, a failed tick or after 4 quiet hours; a quiet run costs
  no tokens. Wake patterns: the "Tick wake rules" block (example in `ACP-SETUP.example.md`); without it every tick wakes.
- **A fresh coordinator every day** (`templates/coordinator-card.md`, coordinator.md rule 1). Each day, and at once past
  about 300k tokens, the coordinator writes its card and continues in a fresh session from it.
- **Fewer reviews and cheaper planning** (coordinator.md, gsd-planner.md). One independent review per feature, at its ship
  plan; a planner writes its plan by about 120k tokens of context or hands over through a planner card; the coordinator
  writes a small fix plan itself when the diagnosis is already written.
- **Track plans pre-register a light END** (gsd-planner.md, phase-prompt.md). Whole configs, whole type checks and builds
  run at the daily landing, not in each track plan.
- **Phase cap and reading rules** (coordinator.md rule 3; standard-brief rules 12, 16 and 18). The cap counts phases that
  wait for the gate; small work on idle capacity may start beyond it; big files are read by range; a FRESH-NEEDED helper
  passes its queued gate job on through its card.
- **Codex status works again** (`status.mjs`, `lane-admission.mjs`). The status check reads the version instead of pinning
  an old one (in this package it accepts the package version); lane admission takes a full branch name and refuses a lane
  id that two branches share.

Not shipped, the rules in words (the source project's track tools and its long Codex guide, left out as in 16.0):

- **Scratch cleanup.** Old scratch folders are pruned only when idle past a set number of days and named by no lane card,
  landing record, open plan card, gate slot or running process, and never when they hold a file git tracks; small text
  files are copied first; other sessions' trees are never entered.
- **Track landing.** The landing check refuses the same added files as the weight guard; a track sync whose result has the
  home branch's own tree runs no check; a run with --base warns that a plan lane cannot land its receipt, while a track's
  check before the daily landing uses --base on purpose.
- **Codex side.** A fresh Codex thread each day from the coordinator card, the same planner budget and review rule, and the
  30-minute safety wake unchanged.

## Version 16.1 (20 December 2026)

Tool fixes only; no rule text changed. The Claude half moves to `1.11.2-acp.29` and the Codex half to `1.11.2-acp.29-codex` (the
source project's acp.25 to acp.29). Shipped in this package:

- **Gate order for track-land runs** (`heavy-priority.cjs`). When no lane card and no step-aside rule names a nearer
  lane, the runs of a track tool rank among themselves by the rows left in their plan file, fewest first, then arrival. The
  winner moves only before the first such run, never past a ticket that waited ahead of every run and never past the
  landing lane's tickets. A plan that cannot be read counts as the farthest, and the status says why. The tickets follow
  the source's track tool (`<lane>-reach-<sha10>-<row>`, plan in `<tree>/.deploy-temp/track-land-<sha10>/plan.json`); a
  track tool of your own gets the ranking when it files tickets and plans the same way.
- **Types key and next-env.d.ts** (`heavy-evidence.cjs`, `heavy-detached.cjs`). Next's own type-check setup rewrites
  `next-env.d.ts` before tsc, so a detached types job ended with CHECKOUT_CHANGED (code 126) although nothing had
  changed. Any of Next's standard forms is now one input for the types key; any other content, and every tracked source
  change, still gives 126. Walk mode keeps the file's bytes.
- **Batch rows of a 4-digit lane** (`heavy-memory.cjs`). The two named batch configs were typed by a 3-digit lane
  pattern, so a 4-digit landing lane's rows became a generic suite with no measured peak and the chain stopped. Now 3 or
  4 digits match. Because a gate tool changed, saved passes reset once.
- **Queue on an idle gate** (`heavy-memory.cjs`). The nearest lane's waiter blocked every smaller job, even when nothing
  measured ran and it could not fit, so one large head held the whole queue. Now a nearest-lane waiter that cannot fit
  (its need plus the reserve it runs with alone, kept in its waiter marker as `reserveGiB`) is passed on an idle gate by
  the next smaller job that fits; it keeps its place and has the next chance. While a measured job runs, or while the
  head would fit, nothing passes it.

Not shipped, the rules in words (the source project's `track-land.mjs`, left out as in 16.0):

- **Reuse across shas.** A rerun after a fix-forward commit, or after the lane took in a track tip another lane landed,
  reuses the earlier receipt's passed rows that the files changed since cannot reach, when that receipt is for the same
  lane, home and base, its sha is an ancestor of the new one, and its home tip is the new home tip or an ancestor of it.
  Type checks are reused only when the delta has no TypeScript, tsconfig or package.json file. Reused rows name the sha
  they came from; the landing step still names the current tip. Before this, every landing into a track made every other
  lane's receipts stale and each lane reran in full.
- **Nested packages.** Package folders the project lists (in the source, `.planning/config.json`
  `trackLand.nestedPackages`) that have a lock file and no node_modules get `npm ci` once before the tests; a failed
  install refuses with a clear reason instead of turning those suites red.
- **Windows.** A test runner's output path is given relative to the run's folder, because a tree path with a space broke
  the cmd.exe command line; a `.cmd` or `.bat` command runs through cmd.exe with its path quoted, because Node refuses to
  spawn one without a shell (EINVAL, no output). Other commands are spawned as before, so the gate's command words and
  memory keys do not change.
- **Memory of a waiting driver.** A track tool that waits for each gate run inside a synchronous spawn never lets the
  garbage collector idle. Run a full collection before each gate call and drop the planning data once the rows are
  chosen (in the source, about 110 MB instead of 0.5 to 1 GB per waiting driver).

## Version 16.0 (19 December 2026)

Both halves, rules and scripts. The GSD-ACP texts and scripts under `zimber-acp-15-claude/` move from `1.11.2-acp.15` to
`1.11.2-acp.24`, and the Codex cards and scripts take the matching rules of the source project's `1.11.2-acp.24-codex`,
both as of 19 December 2026, merged three-way so the package's own edits stay. The scripts also carry the tool fixes held
back from 15.6 (memory waits, retests after a lane's own fix, the gate's priority from the lane cards).

Why: in the old way every lane landed into dev on its own, and each landing ran the full test sweep, the build and the whole
type check again, because every landing ahead of it made the earlier heavy evidence stale. The source project wanted
merging to cost fewer gate hours, less memory and fewer tokens. With tracks, a plan lands into its track after
only the tests its changed files reach, and the heavy gates run once a day for all tracks together.

- **Tracks and the daily landing** (`references/coordinator.md`, new section; Codex: [TEST-RULES.md](zimber-acp-15-codex/TEST-RULES.md#tracks)).
  A lane card may name a `home`, a long-lived track branch for one area. The lane takes in its track; its plans land into
  the track after the bounded check (the tests the changed paths reach and the changed types; a change set that only
  touches `.planning/` is a record and runs no tests). Once a day the ready tracks ride one landing: a landing branch cut
  from dev, the tracks merged oldest first, one gate chain, one merge into dev. A red there drops one track, never the
  whole landing. Then each track takes in dev. A 30-minute tick prints JOIN, NEXT LANDING, SYNC, HOLD and ALARM lines,
  and the coordinator only acts on them. A lane card without a home lands into dev as before.
- **Lane cards are the one source of lanes, trees and homes.** The gate tools (`heavy-priority.cjs`, `heavy-run.cjs`,
  `lane-admission.mjs`, `phase-progress.mjs`, `watch-receipt.mjs`, `delivery-alarm.mjs`) read them from the cards instead
  of fixed tables. Which lanes may run the full type check, the slowest suite or a walk build alone stays a setting
  (`ACP_SOLO_LANES`, new fields in 16.0); the default grants nothing.
- **Cheaper checks.** The catch-up keeps passes across record commits and follows the card's home; framework prose, review
  packets, `AGENTS.md` and the gate's shell scripts no longer count as inputs that rerun every test group. A package's own
  test command and a suite's worker count get their own memory peaks. The early changed-types step also checks changed
  typed tests.
- **The day** (coordinator rules 2, 4, 6, 7). Repairs go to helpers under a brief too, because the coordinator's own
  reruns skipped the run limits a brief carries. An idle machine with eligible work gets it the same round, and the second
  machine takes checked light-gate plans as a free lane. A failed, refused or stopped heavy run is classified when its exit
  arrives, and a second refusal of the same class ends those inputs. A rule found broken is fixed where the behaviour
  comes from (a line the tick prints, the brief's opening line, a tool's guard), because rules the routine never printed
  changed nothing.
- **Briefs and plans** (standard-brief rules 1, 5, 13, 16, 17; read-contract). A brief names the plan's track. Edit as you
  go: a revision with several findings checks, edits and records one at a time. A fix of a walk script or checker gets a
  cheap red-then-green test before an expensive retry. Mutants only for money, data, core-output or safety code; no new
  tests that pin a hash or line count of a source file. The walk pause has an off switch (`acp_off: ["walk-pause"]`).

**Not included: the source project's four track tools** (`track-land.mjs`, `track-train.mjs`, `track-sort.mjs`,
`worktree-cleanup.mjs`, about 2,100 lines, with about 2,100 lines of tests). They were checked for the neutral form the
earlier scripts got (env variables, the `layout.mjs` folder lookup, neutral fixtures) and left out, because they are built
on that project itself: a hard-coded table of its service folders and their test scripts, its landing lane's number in
branch names and in the parsing of its token ledger, its personal checkout's number as a protected tree, and test fixtures
modelled on its real lanes, tracks and trees. Making them neutral meant rewriting them, not cleaning them. Their rules are
written out in [TEST-RULES.md, Tracks](zimber-acp-15-codex/TEST-RULES.md#tracks) and in `references/coordinator.md`, so a
project can follow them by hand or build its own tools. The rule texts still name the source's commands, marked as not
included. Also left out: the second-PC share sender (`second PC sender`), bound to that project's real test files and job
ids.

Package-only: the source's nine changelog entries (acp.16 to acp.24) are condensed into one in
`zimber-acp-15-claude/.claude/get-shit-done/CHANGELOG-ACP.md`, with no dates of owner words, costs, lane, phase or check
numbers; the Codex changelog gets one 16.0 entry; `ACP-SETUP.example.md` gains the tracks, the solo-reserve and the engine
repository examples; `OPERATING-RULES.md` agrees with acp.24. New settings: `ACP_ENGINE_REPO` (a second repository with its
own lanes), new `ACP_SOLO_LANES` fields; `gate-slot.sh` reads the main checkout from `ACP_MAIN_REPO` and `heavy-priority.cjs`
the lane folder parent from `ACP_LANE_PARENT`.
