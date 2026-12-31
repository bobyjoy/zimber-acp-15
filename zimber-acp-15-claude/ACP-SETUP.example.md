# ACP setup (example): one project's numbers, paths and tools

This is an example. Copy it to `.planning/ACP-SETUP.md` in your project and replace every value with your own. Each value below
is the measured setting of the one project this package was taken from (a Next.js app with a local job server, on a Windows PC
with Git Bash, December 2026). None of them is a rule: change each one when your own measurements say so.

The general ACP rules (`.claude/get-shit-done/references/standard-brief.md`, `quality-rules.md`, `coordinator.md`) hold no
project numbers or paths; they link to `.planning/ACP-SETUP.md`. It is a project file (`FRAMEWORK.md`, Layout): install never
re-pulls it, a merge of the home branch carries it. A value changes on the home branch only together with the measurement or
the decision that moves it, named on its line.

## Memory and disk (the gate admits heavy runs: standard-brief rule 1)

- The gate (example): `bash "<REPO>/scripts/framework/gate-slot.sh" <label> <command>` from Git Bash, always the main
  checkout's copy, from any worktree (it snapshots itself and its helpers into the main checkout's `.deploy-temp/gate-*`, then
  queues). `--signed-in-walk` and `--landing-build` take the exclusive turn. Measured peaks and pauses:
  `.planning/workstreams/dev/HEAVY-PAUSES.json` (written by the gate; never by hand). Off: `GATE_SLOTS_OFF=1`.
  The gate needs its `heavy-*.cjs` helpers and the repository layout beside it, so never copy `gate-slot.sh` alone to another
  folder. An older single-file launcher kept for other repositories can share the same queue folder (`GATE_SLOTS_DIR`).
- Withdrawing a waiting ticket (example, Git Bash on Windows; coordinator landing rule 9): `ps` lists PID, PPID, PGID and
  WINPID; match the ticket's `winpid=` in column 4, then `kill -TERM <PID>`. `gate-slot.sh` traps TERM and INT, exits 143
  and closes the attempt as withdrawn through `heavy-ticket.cjs`. Never force-kill it (`taskkill /F`): that leaves the
  attempt with no withdrawn record.
- Reserve (example): 4 GiB free above a job's measured peak (the peak plus 10% when its last run was stopped); 2 GiB for
  signed-in walks and solo full type checks; the browser stays open. These are the defaults in `heavy-memory.cjs`; change them
  there. Source: three days of measured runs on that PC, where a lane landed with a 2 GiB reserve and the browser open.
- Heap flags are ceilings, not needs (example): the type check keeps `NODE_OPTIONS=--max-old-space-size=9216` (the default heap
  ran out of memory on that PC). The project's older fixed free-memory floors per tool were heap ceilings read as needs; they
  are retired.
- Alone (example): the production build, signed-in walks, the slowest full browser-test configs.
- Disk (example): 50 GiB free on the system drive plus the projected growth of the job and its peers (`heavy-memory.cjs`).

## Light runs and the programs that are not ours (acp.45 to acp.50)

The scripts are in `zimber-acp-15-codex/scripts/codex-acp/`; in a project they live in `scripts/codex-acp/`. Both sides use them.

- Light gate (standard-brief rule 1): `node scripts/codex-acp/light-run.mjs [--need-gb=3] -- COMMAND` for a small direct test
  run and `node scripts/codex-acp/light-types.mjs --base=REF --label=NAME` for the changed-files type check; both keep memory for
  the heavy queue. Exit 75 = not started, 77 = gave way to the queue over its own booking: neither is green or red. A
  changed-files type check is never a ticket in the heavy queue (`gate-slot.sh` refuses it). Off: run such work as before and
  set `ACP_ALLOW_QUEUED_TYPES=1`.
- A run without its helper: `light-run.mjs --leave=PATH.log -- COMMAND` returns at once; the run writes PATH.log and PATH.log.exit, and
  the self tick names it when it ended. Off: leave the flag out.
- End runs (standard-brief rule 12): `node scripts/codex-acp/end-batch.mjs LISTFILE` runs a plan's end tests after its helper
  handed back. Off: the helper runs them itself.
- Programs that are not ours: `node scripts/codex-acp/memory-holders.mjs` runs in the self tick and prints HIGH LOAD with the
  known help when one program holds over 2.5 GB, many of one name over 4 GB, or a run of ours over 1.5 times what it asked for,
  and the queue has no room. Add your own known programs to `HINTS` in the script.
- Progress table (optional): `node scripts/codex-acp/owner-report.mjs` prints plans per track from the files on the branches.
  Settings in `.planning/workstreams/dev/OWNER-REPORT.json`, made-up example:
  `{"tracks":[{"name":"A","branches":["track-a"],"phases":["700-710"]}],"landed":"dev","closed":["702-03"],"due":{"everyHours":3,"day":[9,24]}}`.
  `closed`: plans that ended without landing; the report and the plan tracker count them nowhere.
  The self tick says when one is due. Off: no settings file.
- The gate books a job by the real memory of its programs (`realPeaks` in `HEAVY-PAUSES.json`, beside the older `peaks`, which
  count for a label until it has a new record). The older sum counted shared pages again and was a hidden margin: watch the first
  days for jobs that the memory guard stops.

## Joins, free looks and big jobs (acp.51 to acp.53)

- Joins: `node scripts/codex-acp/repin-join.mjs LABEL [--write-conflicts] [--generated] [--dry]` (TEST-RULES, Joins). Its settings are
  `repin` in `.planning/acp-limits.json`. Off: take the stored ids by hand.
- Free look: a walk whose steps buy nothing ends its heavy-detached line with `--free-look` (by hand:
  `gate-slot.sh --signed-in-walk LABEL --next-start --free-look COMMAND`). It shares the computer with measured tests, and an app build
  may run beside it. A step that can cost money never goes into a free look. Off: leave the option out.
- Page jobs: both gates hold a job that draws pages while the processor is over 85% busy, 10 minutes at the longest. Built in:
  playwright, e2e, accessibility and screenshot scripts, free looks. Your own: `ACP_PAGE_JOBS`, patterns with `;` between them,
  matched against folder and command, for example `\brenderer\b.*(?:^|[\s/.:-])tests?\b`.
- Who held the queue: `node scripts/codex-acp/big-jobs.mjs [FROM-ISO TO-ISO]`; the self tick runs it with `--tick`. Own kinds of job:
  `"jobKinds": [["video tests", "video"]]` in `.planning/acp-limits.json`.
- Left runs: `node scripts/codex-acp/left-runs.cjs` (self tick) names each ended `--leave` run once. Runs that another chat reads:
  `"leftRunsOthers": "pattern of their folders"` in the same file.
- Early run: `node scripts/codex-acp/pretest-list.mjs --tip=BRANCH --since=REF [--pins=TEXT] [--reds=DIR] [--whole=api,ui] [--skip=e2e]` lists
  the test files of the round that lands next: the changed ones, those that hold the marker TEXT and those an earlier landing list named red
  (vitest configs named `vitest.NAME.config.ts`; needs the package `typescript`). Run it before the landing list, on a second computer when
  there is one.

## Landings that keep their greens, and one copy of the rules (acp.54 to acp.60)

- Landing carry: `node scripts/codex-acp/landing-carry.mjs --dry|--run TIP --part sweep|beside [--lines=3] [--tree=DIR] [--lane=NAME]` from the main
  checkout. The landing tree is a clean test checkout without env files. A test file whose inputs did not change since it last passed there is
  carried, the rest runs. Settings: `landingCarry` in `.planning/acp-limits.json` (the head of the script lists them); declare by hand what a
  package's tests read outside its folder. Everything runs after 7 days, with `--full` and after a changed lock file: use `--full` before each
  release. Off: `--full` always, or your full sweep.
- What a test really opened: each landing run writes it beside the greens (`.deploy-temp/landing-reads-sweep.json`, `landing-reads-beside.json` in
  the landing tree). While nothing of it and none of its imports has changed, the file keeps its green whatever its text could reach. A test that
  starts a program or a thread, loads a native module or opens a file git does not track is judged by its text. Off: `LANDING_READS=off`.
  Judge it by files run again and minutes at your next three repeats.
- Before a push: `node scripts/codex-acp/push-check.mjs --from origin/dev --to dev --env FILE`, one `--env` for each file with keys. It reads every
  file version the push would send. Push only after "result ok". Your own providers: add the shape of their keys to `PATTERNS` in the script.
- Values that stayed old: `node scripts/codex-acp/repin-join.mjs --left=REF` names each file that still holds a value the change renewed elsewhere.
- Programs of ours on no list: `memory-holders.mjs` prints `LOOK a program of ours on no list: ID since START, WHY: COMMAND`. Your folders:
  `"ourFolders": ["My App"]` in `.planning/acp-limits.json` (trees beside it, My-App-2, count with it; without the setting the name of your main checkout counts). It never stops one: look at the start and
  the command, find its helper, and stop that one id only when nobody needs it.
- A try-out of `left-runs.cjs` gets a folder of its own with `LEFT_RUNS_HOME`: each look takes lines off the list it reads.
- Idle hands: `left-runs.cjs` prints LOW LOAD when under 4 helpers write, another chat rests and checked plans need no paid check
  (`idle-hands.cjs`), at most once in half an hour.
- A check with a real time limit starts with `light-run.mjs --timed`; every other small run gets less of the processor than the rest.
- Early check of a walk: when its entry script reads `ACP_WALK_CHECK`, `heavy-detached.cjs` runs its checks before it takes a place in the queue.
- Build settings: a build's list may hold `NEXT_PUBLIC_` names and those in `ACP_BUILD_SETTINGS` (names with commas between them).
- One copy: rules, briefs and the programs of the tick lie in git and run from there. `.deploy-temp/tick-watch/` holds only their state.

## Machines

- Scheduled tasks (Windows): Task Scheduler starts a task at priority 7 unless told otherwise, which is below normal processor
  priority with low disk and memory priority. On a fully loaded PC such a task may never finish, and a timer that should watch the
  work stays silent. Set `Settings.Priority` 5 and an `ExecutionTimeLimit` for every task that must run while the PC is busy, and
  look at its first result under load.
- Work sent to another machine (example): counts as started only when its status shows a live run; look within 10 minutes. A send
  that gets no answer asks again, then uses the last good answer, never a full copy of the repository.
- Example: one main PC runs everything. A second PC, when you have one, runs light suites at an exact SHA only; builds, whole
  type checks, the slowest browser-test configs and signed-in walks stay on the main PC.
- Antivirus (example, Windows; coordinator day rule 4): the live scan excludes the main checkout and the lane worktrees by
  folder pattern (for example `<REPO>` and `<LANE_PARENT>/acp-lane-*`), so a new lane needs no new admin step; temp and
  download folders stay scanned. A one-minute scanner recording then showed the package-manager cache, the browser-test
  binaries, the compile cache and the agents' session folders as the busiest paths, and they were excluded too. Measure the
  scanner's CPU before and after: in that project the exclusions saved CPU and disk reads, not memory, and what remained
  was its watch on process launches (tests start git, node and bash thousands of times), which folder exclusions do not
  cover; process exclusions are a wider security trade and were not adopted. The owner approves each change (an admin
  setting).

## Packages with their own test command (quality-rules Q8)

- Example: `npm --prefix <service-a> test`, `npm --prefix <service-b> test`. List every package with its own `package.json`
  and tests here. The root sweep never runs them (in that project one service's tests were red for two months unseen).

## Agent hand-off (standard-brief rule 12)

- Hand-off threshold (example): 300k tokens of context (`node scripts/framework/usage.mjs --context`). A helper finishes its task in one
  context, commits and keeps its card after every step, and hands back FRESH-NEEDED only above it and with more than about 40 calls left.
  A continue after a cold cache (a stopped helper, last turn long ago) keeps its limit of about 150k, because it writes the whole context
  again. Set the number from your model's measured cost per call: in that project 376 helpers cost 0.09 to 0.10 USD a call whether they
  ended at 100k or above 300k, reading until the first written line was 30 percent of all cost, and a fresh start cost about 1.2 USD.
  The context guard speaks at `contextGuard.first` in `.planning/acp-limits.json`: keep it at the same number.

- Wait guard (optional, once per machine): `scripts/framework/wait-guard.mjs`, a hook before every Bash call, refuses a helper's second waiting call
  in one step; `install-context-guard.mjs` adds, shows and removes it with the context guard. What waiting cost:
  `node scripts/framework/wait-cost.mjs SESSION-FOLDER/subagents --since ISO`; its last line is the number to compare.
- Wake steps (acp.68): `node scripts/framework/wake-steps.mjs --hours 9` lists this session's own wakes with steps and input; the self tick prints its one line.
- Helper load (acp.70): `node scripts/framework/helper-load.mjs --hours 6` shows for every half hour how many helpers worked at the same time; the
  self tick prints its one line. `--min 3` is the least number beside open plans, `--open N` gives their number when there is no
  `.planning/PLAN-TRACKER.md`.
- Flow (acp.71): `node scripts/framework/flow.mjs` lists the finished branches that wait for their join; the self tick prints its line through
  `helper-load.mjs`. A lane card with `"dropped": "why"` takes a branch out. State: `.deploy-temp/flow/`.
- Built, not connected (acp.71): `connected` in `.planning/acp-limits.json` names what your framework or server starts by itself (`entries`), your
  source (`sources`) and your tests (`tests`), as globs. At each join run `node scripts/codex-acp/connected.mjs --base=REF --plan=ID --record`; it needs
  the `typescript` package. It cannot see a call behind a constant that is off.
- Disk keeper (acp.69): `tools/codex-health/self-tick/disk-keeper.mjs`, started by the self tick, cleans under 65 GiB free with a tool of your own:
  `"cleanupTool": "scripts/my-cleanup.mjs"` in `.planning/acp-limits.json` (or `ACP_CLEANUP_TOOL`). It is run with Node and must answer
  `--run` (removes at most one merged, clean, idle worktree without force and prints "CLEANUP removed PATH"), `--scratch --run` (old scratch),
  `--dry` ("refused PATH: REASON" for what it keeps) and, for the Codex watcher, `--keeper --run` (one JSON line, see `round-wake.mjs`). Unlink
  directory links before a folder is removed: a linked `node_modules` is the real one. Off: leave the setting out; the tick then only says that
  the disk is low.

## Landing and pace (coordinator.md)

- Unlimited mode (example, only while the owner has lifted the phase cap; delete the line to end it). The self tick reads a line of
  exactly this form at the start of a line: `- Unlimited: until <ISO time>, least busy helpers <N> (the owner's words)`.
- Wide test runs (example): a plan runs at most `planTestFiles` (12) test files, the joined round runs the rest once
  (`stored-copies.mjs --base REF --run --round`).
- High load (example): `ACP_HIGH_LOAD_CPU` 95 percent and `ACP_HIGH_LOAD_WAITING` 25 jobs together print HIGH LOAD in the self tick.
- Landing target (example): 2 hours from all-green (review and lane suites passed on one SHA) to landed on the home branch.
- Open phases (example): at most 5. A phase landed in parts counts until its leftover plans land.
- Landing train (example; coordinator landing rule 10): at most 3 lanes per train, so a red is easy to place. A lane from
  another repository's session rides only with that session's yes (it freezes its tree meanwhile).
- Tracks (example; coordinator Tracks and the daily landing): one track per area of the app, each a branch with its own
  lane card (`track`, `paths`, `tree`) and a landing card for the daily landing with `joinPlans` (a track joins with 3
  finished plans), `joinHours` (or when its oldest finished plan waited 24 hours), `trainSize` (at most 4 tracks per
  landing), `cleanupHours` (a merged tree goes after 12 idle hours), `sweepTreeHours` and `bars` (tokens and heavy hours
  per landed plan, gate floor stops, measured on the old way for a week before the switch). Off: remove `home` from the
  lane cards and the lanes land into dev as before.
- Process alarm (example): records outgrow code at 3 record commits to 1 code commit over a day (measured once on the Codex
  side: 13 correction plans, 16 code commits and 0 merges in 23 hours).
- Owner questions (example): the one log is `.planning/workstreams/dev/OWNER-QUESTIONS.md`, open questions under the
  heading `## Open` (coordinator owner-questions rule 2); a local, reversible question unanswered for 30 minutes takes its
  recommendation.
- Weekly pace (example): at 95% of the weekly usage limit only the nearest merge continues; read the percentage from your
  plan's usage screen.
- Paid checks (example): a cap per check that needs no question (`<CAP_USD>`), a cap per full regression run
  (`<CAP_USD_RUN>`), and whether a merge blocker that only a paid test can clear may spend it. Set your own caps and whether
  a provider balance floor applies.
- AI path of a live check (example; quality-rules Q9): before the final test, the app's AI runs on the developing agent's
  own CLI model: the Claude side through a bridge from the Claude Code CLI into the local app, the Codex side through the
  Codex CLI's own model (scripted mode or the CLI outside the app until it has such a bridge). The final test runs on the
  app's production AI model through its provider, and so does any check that judges the output of the app's own AI agent,
  at any stage, because that agent's behaviour depends on its model.

## Tools adopted in acp.14 (each with its off switch; one measured trial: `FRAMEWORK.md`, Switching a feature off)

The last three tools ship in `zimber-acp-15-codex/scripts/codex-acp/`; in a project they live in `scripts/codex-acp/`.

- heavy-detached: `node scripts/framework/heavy-detached.cjs build|walk-build|types|walk <lane> <SHA> <lane-root>
  <new-evidence-dir> <app-port> <job-server-port>` from the main checkout: a build or walk survives its launcher and its exit
  lands atomically in `.deploy-temp/heavy-completions`. Adapt its commands to your app first. Off: run the command through the
  gate as a normal background run (standard-brief rule 2).
- sweep-catchup and sweep-readers: `node scripts/codex-acp/sweep-catchup.mjs --dry|--run <lane> <full merge SHA> <plan.json>
  [--worktree]` from the main checkout on the home branch: keeps the passes of groups that read no incoming or conflicted path.
  Off: rerun the full sweep after the catch-up merge.
- sweep-plan: `node scripts/codex-acp/sweep-plan.mjs <input.json>` (sets with measured `mainPcSeconds` and `secondPcSeconds`)
  prints the split with the earliest finish. Off: every set on the main PC.
- landing-time: `node -e "import('./scripts/codex-acp/landing-time.mjs').then(m=>console.log(JSON.stringify(m.devArrival(process.cwd(),
  process.argv[1]))))" <full lane tip SHA>` prints when that tip landed on the home branch (from the reflog of `refs/heads/dev`,
  the script's home branch name). Off: take the merge commit's time.
- Solo reserve (example; `ACP_SOLO_LANES`, `heavy-run.cjs`): `{"fullTypes":["701"],"suite":["701"],"walkBuild":true}`
  lets lane 701's exact full type check and whole slowest suite run alone with the smaller reserve, and every lane with a
  tree on its card run its walk build alone. The default `{}` grants nothing.
- An engine repository with its own lanes (example; `ACP_ENGINE_REPO`, `delivery-alarm.mjs`): the folder of a second
  repository whose lane cards name it in `repo`; its branches are watched with the app lanes.
- Tool ownership (example): `scripts/codex-acp/` belongs to whichever side coordinates. While the Claude side coordinates it
  changes these tools directly, with their tests and one independent check, and sends the Codex side a notice packet
  (`exchange/PROTOCOL.md`), so the state is known at the next handover; while Codex coordinates, the same holds the other
  way round. Routing a change through the side that is not working only adds an owner relay and the other side's tokens.

## Repo weight and scratch (acp.32)

The weight guard refuses added files under the evidence folders and added files over the size limit, unless an allow-list glob
matches (`node scripts/framework/check-sizes.mjs --added REF` before a lane's last commit; in the source project its track
landing check refuses the same). Off switch: delete the json block below; the guard then prints "weight guard off: no setup
block" and refuses nothing. Why 1 MiB (example): in the source project no code file passed it, only evidence media and test
fixtures. Product assets (here `public/` and a service's sounds) are allow-listed, not evidence.

```json
{"evidenceFolders":[".review-artifacts/",".tmp-codex-review-*/"],"addedFileLimitBytes":1048576,
 "allow":["**/test/fixtures/**","**/__fixtures__/**","e2e/fixtures/**","public/**","service-a/assets/sounds/**"]}
```

In the source project the same block also holds a `scratch` key (keepDays, never-delete names, copy rules) for its scratch
cleanup tool (`worktree-cleanup.mjs --scratch`, not in this package); without that key such a tool refuses.

## Tick wake rules (acp.33)

The 30-minute self tick runs under `scripts/framework/tick-watch.mjs`; it wakes the model only when a tick line matches a `wake`
pattern and was not reported in the last `seenHours`, when the tick command itself fails, or when `maxQuietMinutes` passed
with no wake. Patterns are regular expressions matched per line; `ignore` beats `wake`. Never ignore "written N min ago":
the agent lines print OVER and HANDOFF with that ending. The patterns below match the source project's tick lines (its
track tool's tick, not in this package); write your own for your tick command.
A line with a changed number counts as a new line, so an alarm whose count moves can wake the model again within `seenHours`.
Off switch: delete the json block below; then every tick wakes the model, as before acp.33 (the watcher prints "wake rules
off: no setup block"). The watcher state, its log and the tick's own files live under `.deploy-temp/tick-watch/` of the
home checkout, never a session scratchpad, so a fresh coordinator session shares them.

```json
{"wake":["OVER ","LOW LOAD","HIGH LOAD","FRESH-NEEDED","HANDOFF","classify it now","exit:? ?[1-9][0-9]*\\b","refused","guard","^ *SYNC ",
 "receipt .* ok (true|false)","LANDED","DROPPED","IDLE since .* give it work","memory free [0-7]\\.",
 "disk free ([0-9](\\.[0-9])?|[0-4][0-9])G|disk free [0-9.]+M","^ *NEXT LANDING","^ *ALARM ","flow: JOIN FIRST","helper load: ALARM","wake steps: ALARM","DISK KEEPER: .*(still under|FAILED|no cleanup tool|unreadable)","NEVER STARTS","BLOCKED","question",
 "Error:","ERR_","fatal:","command not found","No such file","Cannot find module"],
 "ignore":["^== ","^-- ","^   [0-9a-f]{7,12} .* ago "],"seenHours":6,"maxQuietMinutes":240,"everyMinutes":30}
```

## Peer monitor (references/peer-monitor.md)

- Self tick (both roles): `bash <REPO>/tools/codex-health/self-tick/claude-self-tick.sh`, every 30 minutes.
  The line below names the other coordinator's thread for the stall guard; the monitor's folders are
  `<HOME>/.codex/claude-side-check-*` (or set `ACP_MONITOR_PREFIX`).
  stall-guard thread: <THREAD_ID>
- The monitor's checker: `<REPO>/tools/codex-health/` (digest.sh, rules.json, tokloops.mjs, fixwatch.mjs, CHECKLIST.md, dig/).
  Runtime state: `<REPO>/.deploy-temp/claude-codex-check/` (measures.json, fixwatch-state.json, NEXT-CHECK.md, the tick log).
- The coordinator's thread: pass its id as an argument, or set `CODEX_COORDINATOR_THREAD` (the top-level thread whose user
  messages start with "ACP wake"). Its data is in `<HOME>/.codex/state_5.sqlite` (threads) and the rollout files.
- Targets (examples; set your own): weekly pace at most 1.4 points per hour, main chat at most 10M tokens per hour, a quiet
  round of about 3 steps, helpers under 300k and starting under 60k, at most 4 reads of one file per chat in 30 minutes, a
  restart size after compaction under 60k.
- Disk floor: <DISK_FLOOR_GB> GB free on <DRIVE>. RAM: see "Memory and disk" above.
