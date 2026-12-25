<purpose>
Execute all plans in a phase using wave-based parallel execution. Orchestrator stays lean by delegating plan execution to subagents.
</purpose>

<core_principle>
The orchestrator's job is coordination, not execution. Each subagent loads the full execute-plan context itself. Orchestrator discovers plans, analyzes dependencies, groups into waves, spawns agents, handles checkpoints, collects results.
</core_principle>

<required_reading>
Read the index (`head -40 .planning/STATE.md`) and then the workstream digest (load_project_state)
before any operation. Never the archives, never the milestone files (read contract:
`.claude/get-shit-done/references/read-contract.md`).
Read config.json for planning behavior settings.
</required_reading>

<process>

<step name="resolve_model_profile" priority="first">
Read model profile for agent spawning:

```bash
MODEL_PROFILE=$(cat .planning/config.json 2>/dev/null | grep -o '"model_profile"[[:space:]]*:[[:space:]]*"[^"]*"' | grep -o '"[^"]*"$' | tr -d '"' || echo "balanced")
```

Default to "balanced" if not set.

**Model lookup table:**

| Agent | quality | balanced | budget |
|-------|---------|----------|--------|
| gsd-executor | opus | sonnet | sonnet |
| gsd-verifier | opus | sonnet | haiku |
| general-purpose | — | — | — |

Store resolved models for use in Task calls below.
</step>

<step name="load_project_state">
Before any operation, read project state: the index (at most 40 lines), then the workstream block
with `PHASE="$PHASE_ARG"` (normalised as plan-phase.md step 2 does):

```bash
head -40 .planning/STATE.md 2>/dev/null
PHASE="$PHASE_ARG"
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
PHASE_ENTRY=$(awk -v n="$PHASE" 'BEGIN{p=0} /^## /{p=($0 ~ ("PHASE " n "([^0-9.]|$)"))} p' "$WS_DIR/ROADMAP.md")
```

**If the digest exists:** Parse and internalize `DIGEST_CONTENT`:
- Now (phase, plan, status)
- Owner decisions open and Rules in force (constraints on this execution)
- Recent plans and their handed-forward items (things to watch for)

**If the digest is missing:** the block stops with a message naming `.planning/FRAMEWORK.md`.
Stop and show it; do not reconstruct state from the archive.

**If .planning/ doesn't exist:** Error - project not initialized.

**Load planning config:**

```bash
# Check if planning docs should be committed (default: true)
COMMIT_PLANNING_DOCS=$(cat .planning/config.json 2>/dev/null | grep -o '"commit_docs"[[:space:]]*:[[:space:]]*[^,}]*' | grep -o 'true\|false' || echo "true")
# Auto-detect gitignored (overrides config)
git check-ignore -q .planning 2>/dev/null && COMMIT_PLANNING_DOCS=false
```

Store `COMMIT_PLANNING_DOCS` for use in git operations.

**Load git branching config:**

```bash
# Get branching strategy (default: none)
BRANCHING_STRATEGY=$(cat .planning/config.json 2>/dev/null | grep -o '"branching_strategy"[[:space:]]*:[[:space:]]*"[^"]*"' | sed 's/.*:.*"\([^"]*\)"/\1/' || echo "none")

# Get templates
PHASE_BRANCH_TEMPLATE=$(cat .planning/config.json 2>/dev/null | grep -o '"phase_branch_template"[[:space:]]*:[[:space:]]*"[^"]*"' | sed 's/.*:.*"\([^"]*\)"/\1/' || echo "gsd/phase-{phase}-{slug}")
MILESTONE_BRANCH_TEMPLATE=$(cat .planning/config.json 2>/dev/null | grep -o '"milestone_branch_template"[[:space:]]*:[[:space:]]*"[^"]*"' | sed 's/.*:.*"\([^"]*\)"/\1/' || echo "gsd/{milestone}-{slug}")
```

Store `BRANCHING_STRATEGY` and templates for use in branch creation step.
</step>

<step name="handle_branching">
Create or switch to appropriate branch based on branching strategy.

**Skip if strategy is "none":**

```bash
if [ "$BRANCHING_STRATEGY" = "none" ]; then
  # No branching, continue on current branch
  exit 0
fi
```

**For "phase" strategy — create phase branch:**

```bash
if [ "$BRANCHING_STRATEGY" = "phase" ]; then
  # Get phase name from directory (e.g., "03-authentication" → "authentication")
  PHASE_NAME=$(basename "$PHASE_DIR" | sed 's/^[0-9]*-//')

  # Create slug from phase name
  PHASE_SLUG=$(echo "$PHASE_NAME" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g' | sed 's/--*/-/g' | sed 's/^-//;s/-$//')

  # Apply template
  BRANCH_NAME=$(echo "$PHASE_BRANCH_TEMPLATE" | sed "s/{phase}/$PADDED_PHASE/g" | sed "s/{slug}/$PHASE_SLUG/g")

  # Create or switch to branch
  git checkout -b "$BRANCH_NAME" 2>/dev/null || git checkout "$BRANCH_NAME"

  echo "Branch: $BRANCH_NAME (phase branching)"
fi
```

**For "milestone" strategy — create/switch to milestone branch:**

```bash
if [ "$BRANCHING_STRATEGY" = "milestone" ]; then
  # Get current milestone info from ROADMAP.md
  MILESTONE_VERSION=$(grep -oE 'v[0-9]+\.[0-9]+' .planning/ROADMAP.md | head -1 || echo "v1.0")
  MILESTONE_NAME=$(grep -A1 "## .*$MILESTONE_VERSION" .planning/ROADMAP.md | tail -1 | sed 's/.*- //' | cut -d'(' -f1 | tr -d ' ' || echo "milestone")

  # Create slug
  MILESTONE_SLUG=$(echo "$MILESTONE_NAME" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g' | sed 's/--*/-/g' | sed 's/^-//;s/-$//')

  # Apply template
  BRANCH_NAME=$(echo "$MILESTONE_BRANCH_TEMPLATE" | sed "s/{milestone}/$MILESTONE_VERSION/g" | sed "s/{slug}/$MILESTONE_SLUG/g")

  # Create or switch to branch (same branch for all phases in milestone)
  git checkout -b "$BRANCH_NAME" 2>/dev/null || git checkout "$BRANCH_NAME"

  echo "Branch: $BRANCH_NAME (milestone branching)"
fi
```

**Report branch status:**

```
Branching: {strategy} → {branch_name}
```

**Note:** All subsequent plan commits go to this branch. User handles merging based on their workflow.
</step>

<step name="validate_phase">
Confirm phase exists and has plans:

```bash
# Match both zero-padded (05-*) and unpadded (5-*) folders
PADDED_PHASE=$(printf "%02d" ${PHASE_ARG} 2>/dev/null || echo "${PHASE_ARG}")
PHASE_DIR=$(ls -d .planning/phases/${PADDED_PHASE}-* .planning/phases/${PHASE_ARG}-* 2>/dev/null | head -1)
if [ -z "$PHASE_DIR" ]; then
  echo "ERROR: No phase directory matching '${PHASE_ARG}'"
  exit 1
fi

PLAN_COUNT=$(ls -1 "$PHASE_DIR"/*-PLAN.md 2>/dev/null | wc -l | tr -d ' ')
if [ "$PLAN_COUNT" -eq 0 ]; then
  echo "ERROR: No plans found in $PHASE_DIR"
  exit 1
fi
```

Report: "Found {N} plans in {phase_dir}"
</step>

<step name="discover_plans">
List all plans and extract metadata:

```bash
# Get all plans
ls -1 "$PHASE_DIR"/*-PLAN.md 2>/dev/null | sort

# Get completed plans (have SUMMARY.md)
ls -1 "$PHASE_DIR"/*-SUMMARY.md 2>/dev/null | sort
```

For each plan, read frontmatter to extract:
- `wave: N` - Execution wave (pre-computed)
- `autonomous: true/false` - Whether plan has checkpoints
- `gap_closure: true/false` - Whether plan closes gaps from verification/UAT

Build plan inventory:
- Plan path
- Plan ID (e.g., "03-01")
- Wave number
- Autonomous flag
- Gap closure flag
- Completion status (SUMMARY exists = complete)

**Filtering:**
- Skip completed plans (have SUMMARY.md)
- Skip superseded plans (frontmatter `superseded_by:`, a re-cut by references/feature-phase-shape.md section 2)
- If `--gaps-only` flag: also skip plans where `gap_closure` is not `true`

If all plans filtered out, report "No matching incomplete plans" and exit.
</step>

<step name="group_by_wave">
Read `wave` from each plan's frontmatter and group by wave number:

```bash
# For each plan, extract wave from frontmatter
for plan in $PHASE_DIR/*-PLAN.md; do
  wave=$(grep "^wave:" "$plan" | cut -d: -f2 | tr -d ' ')
  autonomous=$(grep "^autonomous:" "$plan" | cut -d: -f2 | tr -d ' ')
  echo "$plan:$wave:$autonomous"
done
```

**Group plans:**
```
waves = {
  1: [plan-01, plan-02],
  2: [plan-03, plan-04],
  3: [plan-05]
}
```

**No dependency analysis needed.** Wave numbers are pre-computed during `/gsd:plan-phase`.

Report wave structure with context:
```
## Execution Plan

**Phase {X}: {Name}** — {total_plans} plans across {wave_count} waves

| Wave | Plans | What it builds |
|------|-------|----------------|
| 1 | 01-01, 01-02 | {from plan objectives} |
| 2 | 01-03 | {from plan objectives} |
| 3 | 01-04 [checkpoint] | {from plan objectives} |

```

The "What it builds" column comes from skimming plan names/objectives. Keep it brief (3-8 words).
</step>

<step name="execute_waves">
Execute each wave in sequence. Autonomous plans within a wave run in parallel.

**For each wave:**

1. **Describe what's being built (BEFORE spawning):**

   Read each plan's `<objective>` section. Extract what's being built and why it matters.

   **Output:**
   ```
   ---

   ## Wave {N}

   **{Plan ID}: {Plan Name}**
   {2-3 sentences: what this builds, key technical approach, why it matters in context}

   **{Plan ID}: {Plan Name}** (if parallel)
   {same format}

   Spawning {count} agent(s)...

   ---
   ```

   **Examples:**
   - Bad: "Executing terrain generation plan"
   - Good: "Procedural terrain generator using Perlin noise — creates height maps, biome zones, and collision meshes. Required before vehicle physics can interact with ground."

   **Long chains (acp.7):** a chain of more than 3 plans is split into fresh executors every 2-3 plans, each started from the
   progress card and the SUMMARYs of the plans before it; never one context for a long chain (one executor over 7 plans cost
   5.05 USD per plan, the growing context re-read each turn).

   **Lane runs (acp.8):** one executor may run 2-3 consecutive plans of one lane (a depends_on chain in successive waves, no
   other plan between them): one Task whose prompt names the plans in order and inlines each. It runs them one at a time, each
   with its own progress card, END gate, SUMMARY, digest block and metadata commit (gsd-executor.md load_plan), and returns
   one PLAN COMPLETE block per plan. A fresh executor every 2-3 plans. Never across a parallel wave: plans of one wave that
   share no lane still get one executor each. Ledger: one row per plan; the run's executor tok and wall go on its first plan's
   row, the later rows say "in {first plan id} lane run".

   **Fresh helper at the hand-off threshold (acp.14 trial; the number: `.planning/ACP-SETUP.md`):** at each plan boundary (a
   lane run's next plan included) a helper's size is `node scripts/framework/usage.mjs --context <its transcript,
   agent-ID.jsonl, or a background helper's task-output file, <id>.output (acp.13)>` (the turn and cache-read totals are
   cumulative, never the size). Past the threshold, with more than about 40 calls left and a first code commit made, message it
   FRESH-NEEDED: it finishes its current task, commits the card and hands back; a fresh helper starts from the card and the
   remaining tasks. A helper idle over 5 minutes with more than about 150,000 tokens is never continued by message: a fresh
   one starts from the card (lower than the hand-off threshold, because a cold continue writes the whole context again).
   A plan checker is continued by message at any size, never split.

2. **Read files and spawn all autonomous agents in wave simultaneously:**

   Before spawning, read file contents. The `@` syntax does not work across Task() boundaries - content must be inlined.

   ```bash
   # Read each plan in the wave, and the workstream digest (never .planning/STATE.md: it is the index)
   PLAN_CONTENT=$(cat "{plan_path}")
   DIGEST_CONTENT=$(cat "$WS_DIR/STATE.md")
   DIGEST_BYTES=$(wc -c < "$WS_DIR/STATE.md")
   CONFIG_CONTENT=$(cat .planning/config.json 2>/dev/null)
   EXECUTOR_ROW=$(grep -m1 '^| Executor |' .claude/get-shit-done/references/read-contract.md)
   ```

   Use Task tool with multiple parallel calls. Each agent gets prompt with inlined content:

   ```
   <objective>
   Execute plan {plan_number} of phase {phase_number}-{phase_name}.

   Commit each task atomically. Create SUMMARY.md. Append your Digest block to the workstream digest
   ({ws_dir}/STATE.md) and run check-sizes on your SUMMARY and the digest before the metadata commit.
   </objective>

   <execution_context>
   @./.claude/get-shit-done/workflows/execute-plan.md
   @./.claude/get-shit-done/templates/summary.md
   @./.claude/get-shit-done/references/checkpoints.md
   @./.claude/get-shit-done/references/tdd.md
   </execution_context>

   <context>
   Plan:
   {plan_content}

   Workstream digest ({ws_dir}/STATE.md):
   {digest_content}

   Read contract row:
   {executor_row}

   Standard rules: .claude/get-shit-done/references/standard-brief.md and .planning/BRIEF-RULES.md (read once)

   Live samples (a plan with ## Evals, quality-rules Q7): {per set its live sample command, case cap and cost cap, as the
   plan names them; or "none: scripted only"}

   Config (if exists):
   {config_content}
   </context>

   <success_criteria>
   - [ ] All tasks executed
   - [ ] Each task committed individually
   - [ ] SUMMARY.md created in plan directory
   - [ ] Digest block appended to {ws_dir}/STATE.md; check-sizes --file SUMMARY and --digest {ws_id} exit 0
   </success_criteria>
   ```

   A hand-written brief (a merger, a gate runner, a continuation) cites the same two files instead of repeating their rules
   (acp.12) and adds only what its task needs. A plan with `## Evals` (Q7): every brief that runs it names each live
   sample and its case and cost caps (the plan's own numbers), else the executor runs none and stops if the plan needs one
   (a paid run only when the brief names it).

2. **Wait for all agents in wave to complete:**

   Task tool blocks until each agent finishes. All parallel agents return together (here agents run in the background;
   FRESH-NEEDED arrives as a hand-back).

3. **Report completion and what was built:**

   For each completed agent:
   - Append its TOKEN-LEDGER.md row (the execute-phase command's `<token_ledger>`)
   - Verify SUMMARY.md exists at expected path
   - Read the SUMMARY's one-liner and Digest block to extract what was built
   - Note any issues or deviations

   **Output:**
   ```
   ---

   ## Wave {N} Complete

   **{Plan ID}: {Plan Name}**
   {What was built — from SUMMARY.md deliverables}
   {Notable deviations or discoveries, if any}

   **{Plan ID}: {Plan Name}** (if parallel)
   {same format}

   {If more waves: brief note on what this enables for next wave}

   ---
   ```

   **Examples:**
   - Bad: "Wave 2 complete. Proceeding to Wave 3."
   - Good: "Terrain system complete — 3 biome types, height-based texturing, physics collision meshes. Vehicle physics (Wave 3) can now reference ground surfaces."

4. **Handle failures:**

   If any agent in wave fails:
   - Report which plan failed and why
   - Ask user: "Continue with remaining waves?" or "Stop execution?"
   - If continue: proceed to next wave (dependent plans may also fail)
   - If stop: exit with partial completion report

5. **Execute checkpoint plans between waves:**

   See `<checkpoint_handling>` for details.

6. **Proceed to next wave**

</step>

<step name="checkpoint_handling">
Plans with `autonomous: false` require user interaction.

**Detection:** Check `autonomous` field in frontmatter.

**Execution flow for checkpoint plans:**

1. **Spawn agent for checkpoint plan:**
   ```
   Task(prompt="{subagent-task-prompt}", subagent_type="gsd-executor", model="{executor_model}")
   ```

2. **Agent runs until checkpoint:**
   - Executes auto tasks normally
   - Reaches checkpoint task (e.g., `type="checkpoint:human-verify"`) or auth gate
   - Agent returns with structured checkpoint (see checkpoint-return.md template)

3. **Agent return includes (structured format):**
   - Completed Tasks table with commit hashes and files
   - Current task name and blocker
   - Checkpoint type and details for user
   - What's awaited from user

4. **Orchestrator presents checkpoint to user:**

   Extract and display the "Checkpoint Details" and "Awaiting" sections from agent return:
   ```
   ## Checkpoint: [Type]

   **Plan:** 03-03 Dashboard Layout
   **Progress:** 2/3 tasks complete

   [Checkpoint Details section from agent return]

   [Awaiting section from agent return]
   ```

5. **User responds:** each answer goes to step 6:
   - "approved" / "done"
   - Description of issues (feedback)
   - Decision selection (choice)

6. **Continue by message, or restart with the progress card:**

   - **By message:** the answer (a choice among the options the return listed, "approved" or "done"
     included) goes back to the same executor, SendMessage to the agent_id the checkpoint return carries
     (phase-prompt.md, Checkpoint behavior), only while it is warm (its last turn under 5 minutes ago) or as a small
     follow-up under about 150k inherited context, and only in a single-plan wave or a sequential run; never past about
     the hand-off threshold (FRESH-NEEDED, execute_waves). It continues from the checkpoint with its context intact.
   - **Otherwise** (a parallel wave, a cold or larger agent, or a broken session) spawn a
     fresh continuation whose prompt is the filled continuation-prompt.md template plus the path of the plan's
     progress card, `{phase}-{plan}-PROGRESS.md` (NN-PROGRESS.md):
   ```
   Task(
     prompt=filled_continuation_template + "\nProgress card: {path of NN-PROGRESS.md}",
     subagent_type="gsd-executor",
     model="{executor_model}"
   )
   ```

   Fill template with:
   - `{completed_tasks_table}`: From agent's checkpoint return
   - `{resume_task_number}`: Current task from checkpoint
   - `{resume_task_name}`: Current task name from checkpoint
   - `{user_response}`: What user provided
   - `{resume_instructions}`: Based on checkpoint type (see continuation-prompt.md)

7. **The executor (same or continuation) goes on:**
   - A continuation reads the progress card and the remaining tasks only; verifies previous commits exist
   - Continues from resume point
   - May hit another checkpoint (repeat from step 4)
   - Or completes plan

8. **Repeat until plan completes or user stops**

**Why a parallel wave always restarts, and why warm or small:**
Resume relies on Claude Code's internal serialization which breaks with parallel tool calls: a parallel wave never
answers by message. A subagent's cache lives 5 minutes, so a message to a colder agent first re-writes its whole
context, and four whole plans continued by message cost about 45% more than fresh agents from the card would
(12-ACP6-RESEARCH.md, table G).

**Checkpoint in parallel context:**
If a plan in a parallel wave has a checkpoint:
- Spawn as normal
- Agent pauses at checkpoint and returns with structured state
- Other parallel agents may complete while waiting
- Present checkpoint to user
- Spawn a fresh continuation with the user response, reading the progress card (step 6); never by message
- Wait for all agents to finish before next wave
</step>

<step name="aggregate_results">
After all waves complete, aggregate results:

```markdown
## Phase {X}: {Name} Execution Complete

**Waves executed:** {N}
**Plans completed:** {M} of {total}

### Wave Summary

| Wave | Plans | Status |
|------|-------|--------|
| 1 | plan-01, plan-02 | ✓ Complete |
| CP | plan-03 | ✓ Verified |
| 2 | plan-04 | ✓ Complete |
| 3 | plan-05 | ✓ Complete |

### Plan Details

1. **03-01**: [one-liner from SUMMARY.md]
2. **03-02**: [one-liner from SUMMARY.md]
...

### Issues Encountered
[Aggregate from all SUMMARYs, or "None"]
```

**The phase sweep (acp.8):** plans run only their END gate (what they touched). The full config sweep, every
`vitest.*.config.ts` through the project's gate with `--config`, output to `.deploy-temp/`, runs ONCE per phase: at the phase merge (a
lane merging into dev runs it on the merge result before the merge commit; a phase run on dev runs it here, after the last
plan and before the verifier) or at the release merge. Its file and test counts go in the merge commit or VERIFICATION.md;
a red file is fixed (a gap plan or an orchestrator correction) before the phase is called complete. Landing a lane, catching
it up with dev and the owner questions on the way: `references/coordinator.md` (acp.14).
</step>

<step name="verify_phase_goal">
Verify phase achieved its GOAL, not just completed its TASKS.

**Spawn verifier:**

```
Task(
  prompt="Verify phase {phase_number} goal achievement.

Phase directory: {phase_dir}
Phase goal: {PHASE_ENTRY}

Check must_haves against actual codebase. Create VERIFICATION.md.
Verify what actually exists in the code.",
  subagent_type="gsd-verifier",
  model="{verifier_model}"
)
```

After the verifier returns, append the `{phase} verify` ledger row (the command's `<token_ledger>`).

**Read verification status:**

```bash
grep "^status:" "$PHASE_DIR"/*-VERIFICATION.md | cut -d: -f2 | tr -d ' '
```

**Route by status:**

| Status | Action |
|--------|--------|
| `passed` | Continue to update_roadmap |
| `human_needed` | Present items to user, get approval or feedback |
| `gaps_found` | Present gap summary, offer `/gsd:plan-phase {phase} --gaps` |

**If passed:**

Phase goal verified. Proceed to update_roadmap.

**If human_needed:**

```markdown
## ✓ Phase {X}: {Name} — Human Verification Required

All automated checks passed. {N} items need human testing:

### Human Verification Checklist

{Extract from VERIFICATION.md human_verification section}

---

**After testing:**
- "approved" → continue to update_roadmap
- Report issues → will route to gap closure planning
```

If user approves → continue to update_roadmap.
If user reports issues → treat as gaps_found (each issue is a failed check: the pack below).

**If gaps_found:**

Each failed `User sees:` line or acceptance check: write its pack (`templates/failure-evidence-pack.md`) and its
`.planning/FAILURES.md` row, committed by path, before offering `--gaps` (quality-rules Q2). Then present gaps and offer
next command:

```markdown
## ⚠ Phase {X}: {Name} — Gaps Found

**Score:** {N}/{M} must-haves verified
**Report:** {phase_dir}/{phase}-VERIFICATION.md

### What's Missing

{Extract gap summaries from VERIFICATION.md gaps section}

---

## ▶ Next Up

**Plan gap closure** — create additional plans to complete the phase

`/gsd:plan-phase {X} --gaps`

<sub>`/clear` first → fresh context window</sub>

---

**Also available:**
- `cat {phase_dir}/{phase}-VERIFICATION.md` — see full report
- `/gsd:verify-work {X}` — manual testing before planning
```

User runs `/gsd:plan-phase {X} --gaps` which:
1. Reads VERIFICATION.md gaps
2. Creates additional plans (04, 05, etc.) with `gap_closure: true` to close gaps
3. User then runs `/gsd:execute-phase {X} --gaps-only`
4. Execute-phase runs only gap closure plans (04-05)
5. Verifier runs again after new plans complete

User stays in control at each decision point.
</step>

<step name="update_roadmap">
Update the stream roadmap, `$WS_DIR/ROADMAP.md`, to reflect phase completion (never append to
`.planning/ROADMAP.md` or `.planning/STATE.md`: they are indexes; on phase close only the index
row for WS_ID changes):

```bash
# In "$WS_DIR/ROADMAP.md", this phase's section (the one PHASE_ENTRY was cut from):
# Mark phase complete (the heading's 📋 becomes ✅)
# Update completion date
# Update status and the plan checkboxes
```

**Check planning config:**

If `COMMIT_PLANNING_DOCS=false` (set in load_project_state):
- Skip all git operations for .planning/ files
- Planning docs exist locally but are gitignored
- Log: "Skipping planning docs commit (commit_docs: false)"
- Proceed to offer_next step

If `COMMIT_PLANNING_DOCS=true` (default):
- Continue with git operations below

Commit phase completion (stream roadmap, digest, verification, ledger) by pathspec:
```bash
git add -- "$WS_DIR/ROADMAP.md" "$WS_DIR/STATE.md" .planning/phases/{phase_dir}/{phase}-VERIFICATION.md .planning/TOKEN-LEDGER.md
git add -- .planning/STATE.md          # only if the index row for WS_ID changed
git add -- .planning/REQUIREMENTS.md   # if updated
git commit -m "docs(phase-{X}): complete phase execution" -- {the same paths}
```
</step>

<step name="offer_next">
Present next steps based on milestone status:

**If more phases remain:**
```
## Next Up

**Phase {X+1}: {Name}** — {Goal}

`/gsd:plan-phase {X+1}`

<sub>`/clear` first for fresh context</sub>
```

**If milestone complete:**
```
MILESTONE COMPLETE!

All {N} phases executed.

`/gsd:complete-milestone`
```
</step>

</process>

<context_efficiency>
Orchestrator: ~10-15% context (frontmatter, spawning, results).
Subagents: Fresh 200k each (full workflow + execution).
No polling (Task blocks). No context bleed.
- Before an idle expected over an hour (a long sweep or census in an executor, a usage-limit pause, the owner away):
  write the digest's `## Now` and `## Session continuity`, then run /gsd:pause-work, which saves the state, and tell
  the owner that /clear then /gsd:resume-work after the idle saves the tokens (a wake-up after a longer idle
  re-writes the whole context at the 1-hour cache rate).
- A coordinating session starts fresh at each compaction or once a day (acp.14, `references/coordinator.md`, The day):
  /gsd:pause-work, then /clear and /gsd:resume-work, at a plan boundary.
- At a plan boundary (ledger row and digest written) with the context above about 300k tokens: tell the owner in one
  line that /clear then /gsd:resume-work is safe now.
</context_efficiency>

<failure_handling>
**Subagent fails mid-plan:**
- SUMMARY.md won't exist
- Orchestrator detects missing SUMMARY
- Reports failure, asks user how to proceed

**Dependency chain breaks:**
- Wave 1 plan fails
- Wave 2 plans depending on it will likely fail
- Orchestrator can still attempt them (user choice)
- Or skip dependent plans entirely

**All agents in wave fail:**
- Something systemic (git issues, permissions, etc.)
- Stop execution
- Report for manual investigation

**Checkpoint fails to resolve:**
- User can't approve or provides repeated issues
- Ask: "Skip this plan?" or "Abort phase execution?"
- Record partial progress in the digest's `## Now` and `## Session continuity` ($WS_DIR/STATE.md)
</failure_handling>

<resumption>
**Resuming interrupted execution:**

If phase execution was interrupted (context limit, user exit, error):

1. Run `/gsd:execute-phase {phase}` again
2. discover_plans finds completed SUMMARYs
3. Skips completed plans
4. Resumes from first incomplete plan
5. Continues wave-based execution

**The workstream digest ($WS_DIR/STATE.md) tracks (## Now, ## Recent plans, ## Session continuity):**
- Last completed plan
- Current wave
- Any pending checkpoints
</resumption>
