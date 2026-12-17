<purpose>
Execute a phase prompt (PLAN.md) and create the outcome summary (SUMMARY.md).
The executor (`.claude/agents/gsd-executor.md`) is this workflow's reader: execute-phase.md's spawn prompt and every
plan's execution_context name it; gsd-executor.md is the executor's system prompt, never re-read. The role file
carries the rules; this workflow names the steps and points at them.
</purpose>

<required_reading>
Read the index (`head -40 .planning/STATE.md`) and the workstream digest (load_project_state)
before any operation; never the archives or either roadmap whole
(read contract: the Read contract row in the spawn prompt; never the whole read-contract.md).
Read config.json for planning behavior settings.

@./.claude/get-shit-done/references/git-integration.md
</required_reading>

<process>

<step name="load_project_state">
Before any operation, read project state as the executor does (`.claude/agents/gsd-executor.md`,
load_project_state): the index only as its first 40 lines, then the workstream digest (inlined in
the prompt, else `DIGEST_CONTENT` from the block; at most 100 lines). The block's last line (the
phase entry) is omitted: the executor reads neither roadmap.

```bash
head -40 .planning/STATE.md 2>/dev/null
```

```bash
# load_workstream (GSD-ACP, .claude/get-shit-done/references/read-contract.md section 2)
BR=$(git branch --show-current)
OVERRIDE=$(grep -o '"workstream"[[:space:]]*:[[:space:]]*"[^"]*"' .planning/config.json 2>/dev/null | sed 's/.*"\([^"]*\)"$/\1/')
WS_ID="${OVERRIDE:-$BR}"
if [ -z "$WS_ID" ]; then
  echo "Detached HEAD and no workstream override: see .planning/FRAMEWORK.md"; exit 1
fi
WS_DIR=".planning/workstreams/$WS_ID"
if [ ! -f "$WS_DIR/STATE.md" ]; then
  echo "No workstream $WS_ID ($WS_DIR/STATE.md missing): see .planning/FRAMEWORK.md"; exit 1
fi
DIGEST_BRANCH=$(grep -m1 '^branch:' "$WS_DIR/STATE.md" | sed 's/^branch:[[:space:]]*//')
if [ -z "$OVERRIDE" ] && [ "$DIGEST_BRANCH" != "$BR" ]; then
  echo "Digest branch: $DIGEST_BRANCH but checked-out branch $BR: see .planning/FRAMEWORK.md"; exit 1
fi
DIGEST_CONTENT=$(cat "$WS_DIR/STATE.md")
```

**If the digest exists:** Parse and internalize:

- Now (phase, plan, status)
- Owner decisions open and Rules in force (constraints on this execution)
- Recent plans and their handed-forward items (things to watch for)
- Deliberately dirty files (never stage them)

**If the digest is missing:** stop; the block prints the reason and names `.planning/FRAMEWORK.md`.
Never reconstruct state from the archive.

**If .planning/ doesn't exist:** Error - project not initialized.

**Load planning config:**

```bash
# Check if planning docs should be committed (default: true)
COMMIT_PLANNING_DOCS=$(cat .planning/config.json 2>/dev/null | grep -o '"commit_docs"[[:space:]]*:[[:space:]]*[^,}]*' | grep -o 'true\|false' || echo "true")
# Auto-detect gitignored (overrides config)
git check-ignore -q .planning 2>/dev/null && COMMIT_PLANNING_DOCS=false
```

Store `COMMIT_PLANNING_DOCS` for use in git operations.
</step>

<step name="record_start_time">
Record execution start time for performance tracking:

```bash
PLAN_START_TIME=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
PLAN_START_EPOCH=$(date +%s)
```
</step>

<step name="execute">
The plan named in the prompt IS the execution instructions; follow it exactly. A CONTEXT.md it references is the user's
vision for the phase: honor it. **Deviations are normal** and handled automatically.

1. Read the @context files listed in the prompt.
2. For each task:
   - `type="auto"`: work toward completion (a `tdd="true"` task runs RED, GREEN, REFACTOR); run the verification;
     confirm the done criteria; commit the task; track its hash for the Summary.
   - `type="checkpoint:*"`: STOP immediately; return the checkpoint (checkpoint_return_for_orchestrator).
3. Run the plan's `<verification>` gates by the gate economy (read-contract.md section 8).
4. Confirm every `<success_criteria>` item.
5. Document all deviations in the Summary.

The rules, one line each:
- Deviations: as gsd-executor.md, deviation_rules (RULE 1 to 5, the priority, the edge cases).
- The progress card: as gsd-executor.md, execute_tasks (`{phase}-{plan}-PROGRESS.md`, after every task and gate).
- Authentication errors: as gsd-executor.md, authentication_gates.
- TDD tasks: as gsd-executor.md, tdd_execution (and `.claude/get-shit-done/references/tdd.md`).
- Commits: as gsd-executor.md, task_commit_protocol (by pathspec; formats in git-integration.md).
- Checkpoints: as gsd-executor.md, checkpoint_protocol (automation before verification).
- Gates and test output: as gsd-executor.md, gate_economy and execute_tasks (suites to files, counts by grep).
- Quality and brief rules (acp.12): as gsd-executor.md, deviation_rules (Quality rules) and load_plan (the standard brief).
</step>

<step name="checkpoint_return_for_orchestrator">
Spawned via the Task tool, you cannot talk to the user. At a checkpoint or an auth gate RETURN this structure; the
orchestrator presents it, collects the response and answers by message (continue from the checkpoint) or spawns a
continuation that reads NN-PROGRESS.md and your Completed Tasks table (execute-phase checkpoint_handling step 6).

```markdown
## CHECKPOINT REACHED

**Type:** [human-verify | decision | human-action]
**Plan:** {phase}-{plan}
**Progress:** {completed}/{total} tasks complete

### Completed Tasks

| Task | Name | Commit | Files |
|------|------|--------|-------|
| 1 | [task name] | [hash] | [key files created/modified] |

### Current Task

**Task {N}:** [task name]
**Status:** [blocked | awaiting verification | awaiting decision]
**Blocked by:** [specific blocker]

### Checkpoint Details

[By type: what was built and how to verify; the decision and its options; the automation attempted, the one step
the user must do, and how you will verify it]

### Awaiting

[What user needs to do/provide]
```
</step>

<step name="verification_failure_gate">
If any task verification fails: STOP. Do not continue to the next task and never skip it. As a spawned agent, return
the failure in the CHECKPOINT REACHED shape: Type decision; Current Task the failing task, Status blocked; Checkpoint
Details: Expected (the verification criteria), Actual (what happened; the output file, not its contents); Awaiting:
retry, a fix direction, or stop.
</step>

<step name="record_completion_time">
```bash
PLAN_END_TIME=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
PLAN_END_EPOCH=$(date +%s)
DURATION_MIN=$(( (PLAN_END_EPOCH - PLAN_START_EPOCH) / 60 ))
```

Pass the duration, start and end to the SUMMARY.
</step>

<step name="generate_user_setup">
If the plan's frontmatter has a non-empty `user_setup` (`grep -A 50 "^user_setup:" {plan path}`), create
`.planning/phases/XX-name/{phase}-USER-SETUP.md` from `./.claude/get-shit-done/templates/user-setup.md`: per service the
Environment Variables table (env_vars), Account Setup, Dashboard Configuration, Local Development, then Verification;
status "Incomplete". Set `USER_SETUP_CREATED=true` and surface it in the completion return. Empty or missing: skip.
</step>

<step name="create_summary">
Create `{phase}-{plan}-SUMMARY.md` as specified in the prompt's `<output>` section.
Use ./.claude/get-shit-done/templates/summary.md for structure: at most 120 lines / 16000 bytes.

**File location:** `.planning/phases/XX-name/{phase}-{plan}-SUMMARY.md`

**Title format:** `# Phase [X] Plan [Y]: [Name] Summary`

The one-liner must be SUBSTANTIVE: "JWT auth with refresh rotation using jose library", not "Authentication implemented".
Pointers, not copies; never paste test output; fold the progress card in (as gsd-executor.md, summary_creation).
</step>

<step name="update_workstream_digest">
Update the workstream digest, `$WS_DIR/STATE.md`, the executor's way (`.claude/agents/gsd-executor.md`,
state_updates). Never append to `.planning/STATE.md` or `.planning/ROADMAP.md`: they are indexes.

1. Append the SUMMARY's Digest block (at most 8 lines, verbatim) at the top of `## Recent plans`.
2. Collapse the sixth-newest plan's block to one line at the top of `## Earlier`; when `## Earlier`
   is over its budget, collapse its oldest lines into one range line pointing at the phase directory.
3. Refresh `## Now` (the phase, what is next) and `## Session continuity` (this session only:
   date, stopped at, resume file).
4. Size checks, on this plan's two files only:

```bash
node scripts/framework/check-sizes.mjs --file .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md
node scripts/framework/check-sizes.mjs --digest "$WS_ID"
```

Both must exit 0 before the metadata commit; over the cap, compress (pointers, not copies) and run
again. Never raise a cap; never run the check over other files or history.
</step>

<step name="update_roadmap">
Update the stream roadmap, `"$WS_DIR/ROADMAP.md"` (`.planning/ROADMAP.md` is the milestone index and is never appended
to): this phase's section only (the `## 📋 PHASE N — TITLE` heading and its plan checkboxes). More plans remain: tick
this plan, update the count ("2/3 plans complete"), status "In progress". The last plan: status "Complete", the date.
</step>

<step name="git_commit_metadata">
Task code is already committed, one commit per task, and PLAN.md at plan-phase; this commit captures execution
results only. If `COMMIT_PLANNING_DOCS=false`: skip, log "Skipping planning docs commit (commit_docs: false)".
Otherwise, by pathspec (conventions: git-integration.md), the progress card's last state with it (acp.14: the card is never
deleted; PROG below is `.planning/phases/XX-name/{phase}-{plan}-PROGRESS.md`; no card: drop PROG from both lines):

```bash
git add -- .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md "$WS_DIR/STATE.md" "$WS_DIR/ROADMAP.md" PROG
git commit -m "docs({phase}-{plan}): complete [plan-name] plan

Tasks completed: [N]/[N]
- [Task 1 name]
- [Task 2 name]

SUMMARY: .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md" -- .planning/phases/XX-name/{phase}-{plan}-SUMMARY.md "$WS_DIR/STATE.md" "$WS_DIR/ROADMAP.md" PROG
```
</step>

<step name="update_codebase_map">
If `.planning/codebase/` exists: list what this plan's task commits changed (`git diff --name-only FIRST_TASK^..HEAD`).
Only structural changes update the map: a new src/ directory (STRUCTURE.md), dependencies or config (STACK.md), a new
file pattern (CONVENTIONS.md), a new external client (INTEGRATIONS.md), moved files (their paths); never plain code edits.
Single targeted edits; stage the edited map files by name (`git add -- .planning/codebase/FILE.md`) and commit them by
pathspec as their own docs commit; never `--amend`. Without `.planning/codebase/`, skip.
</step>

</process>

<success_criteria>

- All tasks from PLAN.md completed
- All verifications pass (gates by gsd-executor.md gate_economy: the END gate on what the plan touched, at most 3 mutants, the build when client imports changed)
- USER-SETUP.md generated if user_setup in frontmatter
- SUMMARY.md created with substantive content
- Digest block appended to `$WS_DIR/STATE.md`; check-sizes --file SUMMARY and --digest WS_ID exit 0
- `$WS_DIR/ROADMAP.md` updated (never either index)
- If codebase map exists: map updated with execution changes (or skipped if no significant changes)
- If USER-SETUP.md created: prominently surfaced in completion output
</success_criteria>
