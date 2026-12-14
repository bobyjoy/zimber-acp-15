# What is new in Zimber ACP 15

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
