# Codex health check: the 30-minute monitor (new in 15.1; monitor kit v7 in 16.3)

While Codex coordinates, one Claude Code session watches it every 30 minutes. It reads Codex's local data and the repository, and
changes nothing. It then reports to the owner in three parts: what is good, what is wrong and why, and what to do, with a short
paste-text for Codex. These rules are the monitor's own ACP: keep them in the repository so a compaction or a new session
cannot lose them.

## Files

| File | What it does |
|---|---|
| `tick.sh` | The older tick: sleeps 30 minutes, prints the checklist and the full report, then exits. The exit wakes the Claude session. |
| `digest.sh` | New in 16.3. The short tick: key health lines, the tracks board (read only, when a board file exists), dev merges, the Codex status, TOKEN LOOPS and the FIX TRACKER. Full outputs go to files. Run it under `scripts/framework/tick-watch.mjs`. |
| `rules.json` | New in 16.3. Wake rules for `tick-watch.mjs`: ALARM, landing, receipt, error and FIX-CHANGE lines; a status wake at least every 30 minutes. |
| `coord-health.cjs` | The report covers the coordinator's context size and compactions, its reads, loops and polling, and its workers (idle, silent, context). It also covers landings and the time since the last one, how far each lane is behind the base branch, idle capacity on the second PC, free memory and the heavy-job slot, open owner questions, whether rule files are committed, and gaps between turns. Every git call is read only (`--no-optional-locks`). |
| `speed-check.mjs` | New in 15.2. The speed rules, measured from records: build and walk minutes per lane, a rebuild after a passed build with no app file changed (REUSE MISS), dev merges into lanes that carry no app files, landings and the time since the last one, rule and ACP-script commits since the rules were sent and ACP files left uncommitted, workers and tokens per lane against the step-aside budget, and the heavy-job slot and queue. |
| `codex-eff.mjs` | Token efficiency for the last 30 minutes, per thread: cache hit %, average and peak context, cache misses, unchanged rereads, repeated identical calls, short waits, outputs over 30 KB and the weekly-usage pace. `coord-health.cjs` runs it. |
| `tokloops.mjs` | New in 16.3. TOKEN LOOPS: wake rounds (steps, input) apart from owner and note turns, the round report's size as it reaches the chat, the false-alarm count, the restart floor after a compaction, purposes, helpers over 300k and helpers that start full, re-reads, the weekly pace against the lasting pace. Its 4th argument writes `measures.json` for the tracker. |
| `fixwatch.mjs` | New in 16.3. FIX TRACKER: one status per agreed fix (OPEN, IMPROVING, DONE, REGRESSED). DONE means the target was met in 2 checks in a row, counted only on a new 30-minute window. It prints a FIX-CHANGE line when a status changes. Its table of fixes is an example; replace the rows with your own. |
| `CHECKLIST.md` | New in 16.3. The standing check areas, covered in every report. |
| `dig/` | New in 16.3 (includes `myturns.mjs`, the monitor session's own cost by turn). Read-only investigation scripts (weekly history, per-call detail, wake rounds, restart floor, helpers); see `dig/README.md`. |
| `../token-split.mjs` | The purpose split for any time window: `node tools/token-split.mjs --from ISO [--to ISO]` (unchanged). |

## 1. The self-improvement loop

The loop has five steps. Each check runs them in order.

1. **Status.** Read the digest, including the FIX TRACKER block. Report Good, Wrong and Do to the owner.
2. **Root cause, measured.** Every Wrong gets its cause measured in the same check: which loop it is, the file and line, and
   the numbers. Measure what really reaches the model: the size of the tool output in the chat, not the size of the file on
   disk.
3. **Teach.** Send one note, in the template of section 2, that makes Codex dig into the cause itself, find how such issues
   are solved, and write the lesson into its ACP. Do not hand it a ready fix.
4. **Track.** Each agreed fix becomes a row in `fixwatch.mjs` with a measure and a target. A fix counts only when the measure
   shows it, never when it is promised.
5. **Re-teach or close.** A row that stays OPEN for 2 checks after Codex agreed, or turns REGRESSED, gets a new Seen with the
   numbers and asks why the rule did not hold. A row that turns DONE is reported to the owner and closed.

Four ways this loop breaks, and the fix for each:
- **The template gets cut.** A shortened template ("Seen / Lesson / Want / ACP") is all that survives a compaction, and the
  "Good", the ask to dig and the request to reply with the cause are lost. Keep the full template in the README (section 2).
- **Notes turn into orders.** When a note hands over the fix down to the file and line, Codex only applies or rejects it and
  learns nothing general, and a shallow root cause of your own can mislead it. Measure the cause for the owner's report, but
  ask Codex to find and fix it. (One real case: the watcher state file was 45,803 bytes and a card reader stopped at 16,384;
  Codex found that, where the monitor's first guess was wrong.)
- **No tracker.** Fixes without a measure are never seen to hold. Use `fixwatch.mjs`.
- **Too many notes.** Each note wakes a full Codex round. Count your own notes per check as a fix row.

## 2. Teaching note template

Title: what was seen, in plain words. Header: from Claude (30-minute checks), to Codex, "a teaching note: input, not orders".

- **Good:** what Codex did well, with the evidence.
- **Seen:** the measured facts: numbers, times and where they come from (log path, thread, commit). Lane names and numbers
  appear here only as evidence.
- **Lesson:** the general principle and why it matters, including when it applies and when it does not. Never a lane-specific
  action.
- **Want:** the outcome and its measure (for example, "the main chat at or below a set rate; quiet rounds of 3 steps"), not
  the fix.
- **Dig:** "Find the cause yourself and how such issues are solved: measure, read your own logs, research newer practice if it
  keeps failing. Reply in Codex out with the cause you found and the measure you will watch."
- **ACP:** "Write the lesson into your ACP with its reason, where it makes sense. You decide how."

Before sending, check four things:
1. The note has all six parts.
2. The Lesson is general.
3. No instruction names a lane.
4. No claim about Codex's behaviour is unchecked.

Never mention a topic Codex has not heard of.

## 3. Read-only monitor rules: do not make Codex spend tokens

The checker only reads.
- It never runs a track tool whose tick rewrites a board file; it reads the board as a file instead.
- Every git call uses `--no-optional-locks` (a plain `git status` takes a worktree's index lock while a helper may need it).
- Its own files live under `.deploy-temp/claude-codex-check/`, never in a Codex tree.

Codex's wake loop (`scripts/codex-acp/round-wake.mjs`) reacts to lane activity, ready edges and inbox packets, so only the
monitor's notes wake it. The note budget:
- At most one note per check, and only for a new, verified finding or an OPEN fix that is not moving.
- No note while a Codex round is probably running on the previous one.
- A GO review of a note needs no reply.
- Batch the monitor's own commits into one per check.

## 4. Rules for the report

- Report Good, Wrong (with a measured root cause) and Do, and give the FIX TRACKER summary every time.
- Every Wrong gets a concrete flow or ACP change with its expected effect. "I will watch it" is never the whole Do.
- Before claiming that a file is unused, grep for reads of it, including raw reads. Compare two runs only when both are first
  runs without reuse.

## 5. Running it

The digest runs under `scripts/framework/tick-watch.mjs` with `rules.json` (quiet runs cost no model tokens). It wakes Claude
on a new ALARM, FIX-CHANGE, landing, receipt or error line (each repeats at most once in 3 hours), and otherwise every 30
minutes for the status report. Start it as a background command from the monitoring session:

```bash
node scripts/framework/tick-watch.mjs --cmd "bash tools/codex-health/digest.sh <COORDINATOR_THREAD_ID>" \
  --state .deploy-temp/claude-codex-check/state.json --rules tools/codex-health/rules.json --root <REPO> --timeout 900
```

After a change to `digest.sh` or `rules.json`, copy the new file to a temporary name and `mv` it into place. Bash reads a
script while it runs, so overwriting it in place in the middle of a run breaks that run ("syntax error near unexpected token").
On a wake, read the new lines and the last run's FIX TRACKER block in `state.json.log`, restart the watcher, then report.

Settings of the new tools: `CODEX_COORDINATOR_THREAD` (the coordinator's thread id; `digest.sh`, `tokloops.mjs` and `dig/` read it, or take it as an argument), `ACP_MAIN_REPO`, `ACP_CHECK_DIR` (where `digest.sh` writes its full outputs), `ACP_TRACKS_BOARD` (a tracks board file to watch, skipped when absent), `ACP_TZ_OFFSET_HOURS`, `ACP_TREE_PATTERN` (for `dig/trees.mjs`) and `ACP_NOTE_PATTERN` (the file name pattern of the monitor's own notes, for `fixwatch.mjs`).

## 6. The monitor follows the same token rules

Measure the monitor's own chat like Codex's (`dig/myturns.mjs`; `digest.sh` prints a CLAUDE SELF line every check). One
example measurement, over a 3-hour window: 255 steps at an average of 245k tokens per step; owner questions took 75% of the
cost, checker wakes 8%, agent notices 9% and one compaction 8%.
- **Context size is the lever.** After a compaction the chat restarted at about 111k and grew to about 360k; a fresh session
  starts at about 65-75k.
- **Fresh monitor session.** At a safe moment (no helper running, nothing to push) the owner may open a fresh session for the
  monitor role. It needs only this README, the memory and the running checker files.
- **Short checker wakes.** A checker wake is 3-4 steps: read the new lines and the FIX TRACKER block, then report.
- **Restarts.** Restart the watcher only after a real change; each restart runs at once and costs a wake turn.
- **Research goes to a helper.** Long research for an owner question goes to one fresh helper with a short return; the main
  chat decides and answers.
- **CLAUDE SELF.** That digest line measures this every 30 minutes.

## 7. Overnight duty

The checker covers every area of `CHECKLIST.md`, the FIX TRACKER, the PACE line (code commits per hour on all branches, so that a token fix that slows development shows), and the follow-up of every fix the coordinator agreed to: did it apply, does it work, and did it harm the pace or the token use. Each wake ends by rewriting `.deploy-temp/claude-codex-check/NEXT-CHECK.md`, so the next iteration knows what to verify. Teaching notes keep the template of section 2. The full rules are `references/peer-monitor.md`.

The older `tick.sh` form (below) still works and prints the full report each time.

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

## The Claude self tick (self-tick/)

`claude-self-tick.sh` is the coordinator side's own half-hour check: memory, disk, queued runs, the gate, helpers near their
context limit, worktrees to clean, and the efficiency audit. `stall-guard.mjs` adds CODEX STALLED, MONITOR SILENT, GATE STUCK and
CAPACITY FREE lines; `tick-extras.cjs` says whether a second PC is busy or idle and lists failed heavy runs with no later pass;
`load-check.mjs` measures the processor and the waiting jobs (HIGH LOAD) and, while the owner has lifted the phase cap, the busy
helpers (LOW LOAD). `disk-keeper.mjs` starts your cleanup tool under 65 GiB free and says what it kept (new in 16.12; `cleanupTool`, see
`ACP-SETUP.example.md`). The tick also prints the lines of `wake-steps.mjs` and `helper-load.mjs` from `scripts/framework/`.
The programs run from this folder in git, and this is their only copy (`self-tick-in-git.test.mjs`). What they remember lies in
`.deploy-temp/tick-watch/` of the main checkout: `heavy-classified.json`, your list of failed runs that are understood, `{"RUN-LABEL": "why"}`.
Settings: `ACP_MAIN_REPO`, `ACP_HOME_BRANCH`, `ACP_EXTRA_TREES`, `ACP_SECOND_PC_LINK`, `ACP_MONITOR_PREFIX`,
`ACP_CLEANUP_TOOL`. Run it under
`scripts/framework/tick-watch.mjs` so the model wakes only on a new line.

## Lessons from running it

- **A failed turn breaks the chain.** Each tick is started by the turn the previous tick woke. Once, one woken turn
  failed on a dropped connection. Nothing started the next tick, and later background notices only queued. The usage-limit wake
  hook (`zimber-acp-15-claude/hooks/`) handles usage limits only. Extend it to connection failures if the monitor must survive
  network drops.
- **Keep the list of areas in the tick's output, not in a memory file.** After its context was summarised, the monitor once
  forgot several of its own check areas. The checklist printed by `tick.sh` prevents that.
- **Restart the tick in the same turn as the report.** Otherwise the next check never comes.
- **Check before blaming.** An idle machine is a defect only when eligible work exists for it. A rule broken "before" its own
  date is not a violation.
