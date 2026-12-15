# What is new in Zimber ACP 15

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
