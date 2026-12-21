# Deep-dig scripts (monitor kit v7)

Read-only, one-off scripts for a token investigation. They read `~/.codex/state_5.sqlite` and the Codex rollout logs, or
Claude's `~/.claude/projects` logs. Run them with `node FILE` (Node 22.5 or newer for `node:sqlite`). Scripts that look at the
coordinator's chat read its thread id (or its first characters) from `CODEX_COORDINATOR_THREAD`. Times print in the local
time zone, or in `ACP_TZ_OFFSET_HOURS`.

| Script | Answers |
|---|---|
| `history.mjs` | Weekly % and input tokens per 4-hour block since a date: what the Codex role (checker against developer) costs |
| `claudeday.mjs` | Claude usage per local day across all projects (list cost, deduplicated by message id) |
| `dig.mjs` | Per-call detail for one Codex thread: `node dig.mjs <thread-prefix> <fromISO>` |
| `wakes3.mjs` | The coordinator's wake rounds, with steps and tokens per round |
| `roundout.mjs` | The first tool output of each round (what the round report put into the chat) |
| `rrprobe.mjs` | Round-report output sizes and false "missing heartbeat" lines in the coordinator's chat |
| `comp2.mjs` | The restart floor after each compaction, and how fast the context grows back |
| `helpers.mjs` | Each helper's start context and its repeated reads |
| `myturns.mjs` | One Claude session: each turn by what started it (owner message, checker wake, agent notice), steps, context per step and list cost |
| `trees.mjs` | Which worktree each helper worked in (`ACP_TREE_PATTERN` sets how a tree is named) |
| `outtok.mjs` | Output and reasoning tokens against input (rules out "thinking" as the cost) |
| `wakecost.mjs` | Each wake round and each owner turn in the main chat since a time: steps, input, chat size |
