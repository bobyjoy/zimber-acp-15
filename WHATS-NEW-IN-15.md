# What is new in Zimber ACP 15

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
