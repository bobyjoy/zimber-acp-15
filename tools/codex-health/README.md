# Codex health check: the 30-minute monitor (new in 15.1)

While Codex coordinates, one Claude Code session watches it every 30 minutes. It reads Codex's local data and the repository, and
changes nothing. It then reports to the owner in three parts: what is good, what is wrong and why, and what to do, with a short
paste-text for Codex.

## Files

| File | What it does |
|---|---|
| `tick.sh` | Sleeps 30 minutes, prints the checklist and the report, then exits. The exit wakes the Claude session. |
| `coord-health.cjs` | The report covers the coordinator's context size and compactions, its reads, loops and polling, and its workers (idle, silent, context). It also covers landings and the time since the last one, how far each lane is behind the base branch, idle capacity on the second PC, free memory and the heavy-job slot, open owner questions, whether rule files are committed, and gaps between turns. |
| `speed-check.mjs` | New in 15.2. The speed rules, measured from records: build and walk minutes per lane, a rebuild after a passed build with no app file changed (REUSE MISS), dev merges into lanes that carry no app files, landings and the time since the last one, rule and ACP-script commits since the rules were sent and ACP files left uncommitted, workers and tokens per lane against the step-aside budget, and the heavy-job slot and queue. `tick.sh` runs it after `coord-health.cjs`. |
| `codex-eff.mjs` | Token efficiency for the last 30 minutes, per thread: cache hit %, average and peak context, cache misses, unchanged rereads, repeated identical calls, short waits, outputs over 30 KB and the weekly-usage pace. `coord-health.cjs` runs it. |

## Setup

Node 22.5 or newer is required (`node:sqlite`). Set these variables:

| Variable | Default | Meaning |
|---|---|---|
| `CODEX_COORDINATOR_THREAD` | none (required) | The Codex thread id of the coordinator chat (from `~/.codex/state_5.sqlite`, table `threads`) |
| `ACP_MAIN_REPO` | current folder | The main checkout |
| `CODEX_HOME` | `~/.codex` | The Codex data folder |
| `ACP_EXTRA_TREES` | none | More git trees to include, comma-separated |
| `GATE_SLOTS_DIR` | `~/.claude/gate-slots` | The heavy-job lock folder |
| `ACP_SECOND_PC_LINK` | `~/.claude/second-pc-link` | The shared folder of the second PC (jobs-sent, results, heartbeat-secondpc.txt) |
| `ACP_MERGE_SINCE` | `7.days` | How far back to count lane merges |
| `ACP_TZ_OFFSET_HOURS` | this PC's offset | The time zone used in the report |
| `ACP_RULES_SINCE` | the start of the window | speed-check: when the current speed rules were sent (ISO time); work after it is marked, and a miss after it counts |
| `ACP_EVIDENCE_DIR` | `.deploy-temp` | speed-check: the evidence folder in each tree where heavy-detached writes `run.json` and `result.json` |
| `ACP_RULE_PATHS` | `.planning/codex,scripts/codex-acp,scripts/framework` | speed-check: the rule and ACP-script paths whose commits and uncommitted edits it reports |
| `ACP_NON_APP` | none | speed-check: more path prefixes that are not app input, comma-separated (planning, scripts, agent folders and the exchange folders are built in) |
| `ACP_LANE_PATTERN` | `(\d{3,4})` | speed-check: the regular expression that finds the lane number in a worker's agent path |
| `ACP_LANE_TOKEN_BUDGET_M` | `70` | speed-check: the step-aside token budget per lane, in millions |

The speed check can also run alone: `node tools/codex-health/speed-check.mjs [sinceISO]` (default: today from local midnight).

Start the tick from the monitoring session as a background command:

```bash
bash tools/codex-health/tick.sh 1800
```

## Lessons from running it

- **A failed turn breaks the chain.** Each tick is started by the turn the previous tick woke. On 15 December one woken turn
  failed on a dropped connection. Nothing started the next tick, and later background notices only queued. The usage-limit wake
  hook (`zimber-acp-15-claude/hooks/`) handles usage limits only. Extend it to connection failures if the monitor must survive
  network drops.
- **Keep the list of areas in the tick's output, not in a memory file.** After its context was summarised, the monitor once
  forgot several of its own check areas. The checklist printed by `tick.sh` prevents that.
- **Restart the tick in the same turn as the report.** Otherwise the next check never comes.
- **Check before blaming.** An idle machine is a defect only when eligible work exists for it. A rule broken "before" its own
  date is not a violation.
