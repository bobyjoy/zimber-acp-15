<overview>
Git integration for GSD framework. The shared rule: every commit names its pathspec (git add -- FILES; git commit -m MSG -- FILES;
agents share one git index), and messages carry no backticks and no dollar signs (the shell executes them).
</overview>

<core_principle>

**Commit outcomes, not process.**

The git log should read like a changelog of what shipped, not a diary of planning activity.
</core_principle>

<commit_points>

| Event                   | Commit? | Why                                              |
| ----------------------- | ------- | ------------------------------------------------ |
| BRIEF + ROADMAP created | YES     | Project initialization                           |
| PLAN.md created         | NO      | Intermediate - commit with plan completion       |
| RESEARCH.md created     | NO      | Intermediate                                     |
| DISCOVERY.md created    | NO      | Intermediate                                     |
| **Task completed**      | YES     | Atomic unit of work (1 commit per task)         |
| **Plan completed**      | YES     | Metadata commit (SUMMARY + STATE + ROADMAP)     |
| Handoff created         | YES     | WIP state preserved                              |

</commit_points>

<git_check>

```bash
[ -d .git ] && echo "GIT_EXISTS" || echo "NO_GIT"
```

If NO_GIT: Run `git init` silently. GSD projects always get their own repo.
</git_check>

<commit_formats>

<format name="initialization">
`docs: initialize [project-name] ([N] phases)`, a blank line, the PROJECT.md one-liner, then `Phases:` one line each.
By explicit pathspec (never `git add .planning/`):

```bash
INIT_FILES=".planning/PROJECT.md .planning/REQUIREMENTS.md .planning/ROADMAP.md .planning/STATE.md .planning/config.json"
git add -- $INIT_FILES
git commit -m "{the message above}" -- $INIT_FILES
```
</format>

<format name="task-completion">
Each task gets its own commit immediately after completion: `{type}({phase}-{plan}): {task-name}`, a blank line,
2-3 bullets of key changes. Types: `feat`, `fix`, `test` (TDD RED), `refactor` (TDD REFACTOR), `perf`, `docs`,
`style`, `chore`.

```bash
git add -- {the task's files}
git commit -m "{message}" -- {the task's files}
```
</format>

<format name="plan-completion">
`docs({phase}-{plan}): complete [plan-name] plan`, then `Tasks completed: [N]/[N]`, the task names, and
`SUMMARY: .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md`. Code files are not included (already committed per task).

```bash
# By pathspec: the SUMMARY, the workstream digest and the stream roadmap (never the two indexes)
git add -- .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md "$WS_DIR/STATE.md" "$WS_DIR/ROADMAP.md"
git commit -m "..." -- .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md "$WS_DIR/STATE.md" "$WS_DIR/ROADMAP.md"
```
</format>

<format name="handoff">
`wip: [phase-name] paused at task [X]/[Y]`, then `Current: [task name]` and, if blocked, `Blocked: [reason]`.
By pathspec (another session may have dirty files in .planning/):

```bash
git add -- .planning/phases/XX-name/.continue-here.md "$WS_DIR/STATE.md"
git commit -m "..." -- .planning/phases/XX-name/.continue-here.md "$WS_DIR/STATE.md"
```
</format>
</commit_formats>

<anti_patterns>

**Still don't commit (intermediate artifacts):** PLAN.md creation (commit with plan completion), RESEARCH.md,
DISCOVERY.md, minor planning tweaks, "Fixed typo in roadmap".

**Do commit (outcomes):** each task completion (feat/fix/test/refactor), plan completion metadata (docs), project
initialization (docs).

**Never:** `git add .`, `git add -A`, a commit without a pathspec, backticks or dollar signs in a message.

</anti_patterns>
