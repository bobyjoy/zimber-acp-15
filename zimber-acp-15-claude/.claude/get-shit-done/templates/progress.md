# {phase}-{plan} progress card

<!-- GSD-ACP acp.4 (read-contract section 10). The executor writes {phase}-{plan}-PROGRESS.md beside its plan at the
first task and updates it after every task commit and every gate; a hash lands at the next update. A continuation
reads this card and the plan's remaining tasks, never the finished ones. At most 40 lines; pointers, not output.
At close it folds into the SUMMARY (Commits, Gates, Deviations) and stays, committed with it (acp.14: never deleted, it is
the resume record; a SUMMARY beside it marks the plan done). A helper handing back
FRESH-NEEDED (acp.12) commits this card first; the fresh helper starts from it. -->

Plan: .planning/phases/XX-name/{phase}-{plan}-PLAN.md
Updated: {ISO time}, after {task N | gate NAME | checkpoint}

## Tasks
- [x] 1 {task name}: {hash}
- [x] 2 {task name}: {hash, or "committed, hash at the next update"}
- [ ] 3 {task name}

## Gates met
- {gate}: expected {n}, measured {n}; {output file under .deploy-temp/}

## Deviations so far
- [Rule N - kind] {title}: {commit}

## Open decision
- {the checkpoint's question}
- Options, as the checkpoint return lists them: {a}; {b}
- Awaiting: {the one-line answer, or what the user must do}

## Next step
- {the task and its first action, or the gate to run}
