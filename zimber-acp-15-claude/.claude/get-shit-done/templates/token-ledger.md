# Token Ledger Template (GSD-ACP)

Template for `.planning/TOKEN-LEDGER.md`: what each delivered plan cost, so the read contract
is judged on numbers. Read contract: `.claude/get-shit-done/references/read-contract.md`.

---

## File Template

```markdown
# Token ledger

One row per plan, appended by the orchestrator. Unknown cells are "?", never guessed.

## Stream dev

| plan | date | planner tok | checker tok | executor tok | verifier tok | wall | plan bytes | summary bytes | digest bytes at spawn | notes |
|------|------|-------------|-------------|--------------|--------------|------|------------|---------------|-----------------------|-------|
| NNN-01 | YYYY-MM-DD | NNNk | NNk | NNNk | - | NNm | NNNNN | NNNN | ? | planner /4, checker /4 |
| NNN verify | YYYY-MM-DD | - | - | - | NNk | NNm | - | - | NNNN | phase verifier |



## Stream other-feature

| plan | date | planner tok | checker tok | executor tok | verifier tok | wall | plan bytes | summary bytes | digest bytes at spawn | notes |
|------|------|-------------|-------------|--------------|--------------|------|------------|---------------|-----------------------|-------|



## Measured pairs

| pair | baseline plans | measured plans | baseline tok/plan | measured tok/plan | change | notes |
|------|----------------|----------------|-------------------|-------------------|--------|-------|
| read contract (189) | 187-34, 187-35 | 187-37, 187-42 | ? | ? | ? | same models; all four roles summed per plan |
```

---

## Fill rule

- **Who writes:** the orchestrator, and only it. After each `Task()` returns it appends the row
  that return completes, from the task notification's token and duration figures. The executor
  never writes its own row: it cannot see its own total.
- **Which row:** an executor's return appends that plan's row (the planner and checker cells come
  from the spawns that served the plan; a spawn that covered N plans is entered as its total
  divided by N, noted "planner /N"). A verifier's return appends a phase row, "NNN verify".
- **Cells:** tokens as the notification gives them (k = thousand); "?" when unknown, "-" when the
  role did not run for that row. The token columns stay each agent's final context (the Task
  notification's total); the notes cell carries each role's real spend, the `ledger:` fragment of
  `node scripts/framework/usage.mjs <agent transcript .jsonl>` (turns, cache read, cache write,
  output, list-price USD), prefixed by the role (for example
  "executor: 78 turns, rd 7.12M, wr 1.21M, out 64.0k, 6.36 USD"); a subagent's transcript is
  `~/.claude/projects/<project>/<session>/subagents/agent-<agentId>.jsonl`; "?" when it is not
  found. wall = the executor spawn's duration. plan bytes = `wc -c` of the
  PLAN at spawn; summary bytes = of the SUMMARY at return; digest bytes at spawn = of the digest the
  executor was given.
- **Streams:** one "## Stream WS_ID" section per workstream, three blank lines apart, rows appended
  at the end of the stream's own table. Two streams appending at once then touch separate hunks
  and a merge does not conflict.
- **Measured pairs:** a comparison names its baseline and measured plans and sums all four roles
  per plan; a pair is filled only when every cell it sums is known.
