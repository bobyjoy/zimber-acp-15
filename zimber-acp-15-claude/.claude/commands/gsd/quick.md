---
name: gsd:quick
description: Execute a quick task with GSD guarantees (atomic commits, state tracking) but skip optional agents
argument-hint: ""
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - Task
  - AskUserQuestion
---

<objective>
Execute small, ad-hoc tasks with GSD guarantees (atomic commits, workstream digest tracking) while skipping optional agents (research, plan-checker, verifier).

Quick mode is the same system with a shorter path:
- Spawns gsd-planner (quick mode) + gsd-executor(s)
- Skips gsd-phase-researcher, gsd-plan-checker, gsd-verifier
- Quick tasks live in `.planning/quick/` separate from planned phases
- The executor appends the task's Digest block to the workstream digest (NOT either roadmap, NOT the index)

Use when: You know exactly what to do and the task is small enough to not need research or verification.
</objective>

<execution_context>
Orchestration is inline - no separate workflow file. Quick mode is deliberately simpler than full GSD.
</execution_context>

<context>
@.planning/STATE.md
</context>

<process>
**Step 0: Resolve Model Profile**

Read model profile for agent spawning:

```bash
MODEL_PROFILE=$(cat .planning/config.json 2>/dev/null | grep -o '"model_profile"[[:space:]]*:[[:space:]]*"[^"]*"' | grep -o '"[^"]*"$' | tr -d '"' || echo "balanced")
```

Default to "balanced" if not set.

**Model lookup table:**

| Agent | quality | balanced | budget |
|-------|---------|----------|--------|
| gsd-planner | opus | opus | sonnet |
| gsd-executor | opus | sonnet | sonnet |

Store resolved models for use in Task calls below.

---

**Step 1: Pre-flight validation**

Check that an active GSD project exists:

```bash
if [ ! -f .planning/ROADMAP.md ]; then
  echo "Quick mode requires an active project with ROADMAP.md."
  echo "Run /gsd:new-project first."
  exit 1
fi
```

Then load the workstream (read contract: `.claude/get-shit-done/references/read-contract.md`). No
phase argument, so the block's last line (the phase entry) is omitted. The index include above is
at most 40 lines; the subagents get `DIGEST_CONTENT`, never the index:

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

If validation fails, stop immediately with the error message.

Quick tasks can run mid-phase - validation only checks ROADMAP.md exists, not phase status.

---

**Step 2: Get task description**

Prompt user interactively for the task description:

```
AskUserQuestion(
  header: "Quick Task",
  question: "What do you want to do?",
  followUp: null
)
```

Store response as `$DESCRIPTION`.

If empty, re-prompt: "Please provide a task description."

Generate slug from description:
```bash
slug=$(echo "$DESCRIPTION" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g' | sed 's/--*/-/g' | sed 's/^-//;s/-$//' | cut -c1-40)
```

---

**Step 3: Calculate next quick task number**

Ensure `.planning/quick/` directory exists and find the next sequential number:

```bash
# Ensure .planning/quick/ exists
mkdir -p .planning/quick

# Find highest existing number and increment
last=$(ls -1d .planning/quick/[0-9][0-9][0-9]-* 2>/dev/null | sort -r | head -1 | xargs -I{} basename {} | grep -oE '^[0-9]+')

if [ -z "$last" ]; then
  next_num="001"
else
  next_num=$(printf "%03d" $((10#$last + 1)))
fi
```

---

**Step 4: Create quick task directory**

Create the directory for this quick task:

```bash
QUICK_DIR=".planning/quick/${next_num}-${slug}"
mkdir -p "$QUICK_DIR"
```

Report to user:
```
Creating quick task ${next_num}: ${DESCRIPTION}
Directory: ${QUICK_DIR}
```

Store `$QUICK_DIR` for use in orchestration.

---

**Step 5: Spawn planner (quick mode)**

Spawn gsd-planner with quick mode context:

```
Task(
  prompt="
<planning_context>

**Mode:** quick
**Directory:** ${QUICK_DIR}
**Description:** ${DESCRIPTION}

**Project State (the workstream digest, ${WS_DIR}/STATE.md):**
{digest_content}

</planning_context>

<constraints>
- Create a SINGLE plan with 1-3 focused tasks
- Quick tasks should be atomic and self-contained
- No research phase, no checker phase
- Target ~30% context usage (simple, focused)
</constraints>

<output>
Write plan to: ${QUICK_DIR}/${next_num}-PLAN.md
Return: ## PLANNING COMPLETE with plan path
</output>
",
  subagent_type="gsd-planner",
  model="{planner_model}",
  description="Quick plan: ${DESCRIPTION}"
)
```

After planner returns:
1. Verify plan exists at `${QUICK_DIR}/${next_num}-PLAN.md`
2. Extract plan count (typically 1 for quick tasks)
3. Report: "Plan created: ${QUICK_DIR}/${next_num}-PLAN.md"

If plan not found, error: "Planner failed to create ${next_num}-PLAN.md"

---

**Step 6: Spawn executor**

Spawn gsd-executor with plan reference:

```
Task(
  prompt="
Execute quick task ${next_num}.

Plan: @${QUICK_DIR}/${next_num}-PLAN.md
Workstream digest (${WS_DIR}/STATE.md):
{digest_content}

<constraints>
- Execute all tasks in the plan
- Commit each task atomically
- Create summary at: ${QUICK_DIR}/${next_num}-SUMMARY.md
- Do NOT update either roadmap (quick tasks are separate from planned phases)
- At close, append the Digest block to ${WS_DIR}/STATE.md and run check-sizes on the summary and the digest
</constraints>
",
  subagent_type="gsd-executor",
  model="{executor_model}",
  description="Execute: ${DESCRIPTION}"
)
```

After executor returns:
1. Verify summary exists at `${QUICK_DIR}/${next_num}-SUMMARY.md`
2. Extract commit hash from executor output
3. Report completion status

If summary not found, error: "Executor failed to create ${next_num}-SUMMARY.md"

Note: For quick tasks producing multiple plans (rare), spawn executors in parallel waves per execute-phase patterns.

---

**Step 7: Check the digest and the index row**

The executor appended the quick task's Digest block to `$WS_DIR/STATE.md` at its close (its
state_updates step) and ran check-sizes; confirm the block is there:

```bash
grep -c "quick-${next_num}\|${next_num}-${slug}" "$WS_DIR/STATE.md"
```

In the index, `.planning/STATE.md`, update only the WS_ID row's "last activity" cell:
`$(date +%Y-%m-%d) quick-${next_num}: ${DESCRIPTION}`. Never append rows or sections to the index.

Use Edit tool to make these changes atomically

---

**Step 8: Final commit and completion**

Stage and commit quick task artifacts:

```bash
# Stage quick task artifacts by pathspec (skip the commit if the executor already committed them all)
git add -- "${QUICK_DIR}/${next_num}-PLAN.md" "${QUICK_DIR}/${next_num}-SUMMARY.md" "$WS_DIR/STATE.md" .planning/STATE.md

# Commit with quick task format
git commit -m "$(cat <<'EOF'
docs(quick-${next_num}): ${DESCRIPTION}

Quick task completed.

Co-Authored-By: Claude Opus 4.5 <noreply@anthropic.com>
EOF
)" -- "${QUICK_DIR}/${next_num}-PLAN.md" "${QUICK_DIR}/${next_num}-SUMMARY.md" "$WS_DIR/STATE.md" .planning/STATE.md
```

Get final commit hash:
```bash
commit_hash=$(git rev-parse --short HEAD)
```

Display completion output:
```
---

GSD > QUICK TASK COMPLETE

Quick Task ${next_num}: ${DESCRIPTION}

Summary: ${QUICK_DIR}/${next_num}-SUMMARY.md
Commit: ${commit_hash}

---

Ready for next task: /gsd:quick
```

</process>

<success_criteria>
- [ ] ROADMAP.md validation passes
- [ ] User provides task description
- [ ] Slug generated (lowercase, hyphens, max 40 chars)
- [ ] Next number calculated (001, 002, 003...)
- [ ] Directory created at `.planning/quick/NNN-slug/`
- [ ] `${next_num}-PLAN.md` created by planner
- [ ] `${next_num}-SUMMARY.md` created by executor
- [ ] The digest carries the quick task's Digest block; the index row's last activity updated
- [ ] Artifacts committed
</success_criteria>
