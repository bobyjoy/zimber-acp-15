---
name: gsd:execute-phase
description: Execute all plans in a phase with wave-based parallelization
argument-hint: "<phase-number> [--gaps-only]"
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - Task
  - TodoWrite
  - AskUserQuestion
---

<objective>
Execute all plans in a phase using wave-based parallel execution.

Orchestrator stays lean: discover plans, analyze dependencies, group into waves, spawn subagents, collect results. Each subagent loads the full execute-plan context and handles its own plan.

Context budget: ~15% orchestrator, 100% fresh per subagent.
</objective>

<execution_context>
@./.claude/get-shit-done/references/ui-brand.md
@./.claude/get-shit-done/workflows/execute-phase.md
</execution_context>

<context>
Phase: $ARGUMENTS

**Flags:**
- `--gaps-only` — Execute only gap closure plans (plans with `gap_closure: true` in frontmatter). Use after verify-work creates fix plans.

@.planning/ROADMAP.md
@.planning/STATE.md

(The two indexes, at most 80 and 40 lines. The workstream digest and this phase's roadmap entry come
from step 0a; never read the archives or the milestone files.)
</context>

<process>
0. **Resolve Model Profile**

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

   Store resolved models for use in Task calls below.

0a. **Load the workstream** (read contract: `.claude/get-shit-done/references/read-contract.md`)

   `PHASE` is the phase argument, normalised as plan-phase.md step 2 does. The block sets `WS_ID`,
   `WS_DIR`, `DIGEST_CONTENT` (the digest, at most 100 lines) and `PHASE_ENTRY` (this phase's
   section of the stream roadmap):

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

1. **Validate phase exists**
   - Find phase directory matching argument
   - Count PLAN.md files
   - Error if no plans found

2. **Discover plans**
   - List all *-PLAN.md files in phase directory
   - Check which have *-SUMMARY.md (already complete)
   - Skip plans whose frontmatter has `superseded_by:` (a re-cut, references/feature-phase-shape.md section 2)
   - If `--gaps-only`: filter to only plans with `gap_closure: true`
   - Build list of incomplete plans

3. **Group by wave**
   - Read `wave` from each plan's frontmatter
   - Group plans by wave number
   - Report wave structure to user

4. **Execute waves**
   For each wave in order:
   - Record `DIGEST_BYTES=$(wc -c < "$WS_DIR/STATE.md")` and each plan's `wc -c` (the ledger's "at spawn" cells)
   - Spawn `gsd-executor` for each plan in wave (parallel Task calls); or one executor for a lane run of 2-3 consecutive
     plans of one lane, a fresh one every 2-3 plans (the workflow's Lane runs, acp.8)
   - Wait for completion (Task blocks)
   - Verify SUMMARYs created
   - After each executor Task() returns, append its ledger row (`<token_ledger>`)
   - Then the idle and plan-boundary habits of the workflow's context_efficiency
   - Proceed to next wave

5. **Aggregate results**
   - Collect summaries from all plans
   - Report phase completion status
   - The phase sweep (acp.8): the full config sweep runs once per phase, at the phase merge or the release merge (a phase
     run on dev: here, before the verifier), never per plan (the workflow's aggregate_results)

6. **Commit any orchestrator corrections**
   Check for uncommitted changes before verification:
   ```bash
   git status --porcelain
   ```

   **If changes exist:** Orchestrator made corrections between executor completions. Commit them
   by pathspec, each corrected file named (never `git add -u`, `.` or `-A`: another session's
   files may be dirty in the same checkout):
   ```bash
   git add -- {each corrected file}
   git commit -m "fix({phase}): orchestrator corrections" -- {each corrected file}
   ```

   **If clean:** Continue to verification.

7. **Verify phase goal**
   Check config: `WORKFLOW_VERIFIER=$(cat .planning/config.json 2>/dev/null | grep -o '"verifier"[[:space:]]*:[[:space:]]*[^,}]*' | grep -o 'true\|false' || echo "true")`

   **If `workflow.verifier` is `false`:** Skip to step 8 (treat as passed).

   **Otherwise:**
   - Spawn `gsd-verifier` subagent with phase directory and goal (PHASE_ENTRY's `**Goal:**` line)
   - Verifier checks must_haves against actual codebase (not SUMMARY claims)
   - Creates VERIFICATION.md with detailed report
   - After the verifier Task() returns, append the `{phase} verify` ledger row (`<token_ledger>`)
   - Route by status:
     - `passed` → continue to step 8
     - `human_needed` → present items, get approval or feedback
     - `gaps_found` → present gaps, offer `/gsd:plan-phase {X} --gaps`

8. **Update roadmap and state**
   - Update `$WS_DIR/ROADMAP.md` (the phase entry's plan checkboxes and status) and, if the phase
     closed, the index row for WS_ID in `.planning/STATE.md` (current phase, last activity)
   - Never append to either index (`.planning/STATE.md`, `.planning/ROADMAP.md`); the executors
     already appended their Digest blocks to `$WS_DIR/STATE.md`

9. **Update requirements**
   Mark phase requirements as Complete:
   - Read PHASE_ENTRY, find this phase's `Requirements:` line (e.g., "AUTH-01, AUTH-02")
   - Read REQUIREMENTS.md traceability table
   - For each REQ-ID in this phase: change Status from "Pending" to "Complete"
   - Write updated REQUIREMENTS.md
   - Skip if: REQUIREMENTS.md doesn't exist, or phase has no Requirements line

10. **Commit phase completion**
    Check `COMMIT_PLANNING_DOCS` from config.json (default: true).
    If false: Skip git operations for .planning/ files.
    If true: Bundle all phase metadata updates in one commit:
    - Stage by pathspec: `git add -- "$WS_DIR/ROADMAP.md" "$WS_DIR/STATE.md" ".planning/STATE.md" .planning/TOKEN-LEDGER.md`
      (the index only if its row changed)
    - Stage REQUIREMENTS.md if updated: `git add -- .planning/REQUIREMENTS.md`
    - Commit with the same paths after `--` (never `git add .` or `-A`)
    - Commit: `docs({phase}): complete {phase-name} phase`

11. **Offer next steps**
    - Route to next action (see `<offer_next>`)
</process>

<offer_next>
Output this markdown directly (not as a code block). Route based on status:

| Status | Route |
|--------|-------|
| `gaps_found` | Route C (gap closure) |
| `human_needed` | Present checklist, then re-route based on approval |
| `passed` + more phases | Route A (next phase) |
| `passed` + last phase | Route B (milestone complete) |

---

**Route A: Phase verified, more phases remain**

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► PHASE {Z} COMPLETE ✓
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Phase {Z}: {Name}**

{Y} plans executed
Goal verified ✓

───────────────────────────────────────────────────────────────

## ▶ Next Up

**Phase {Z+1}: {Name}** — {Goal from the next phase's entry in $WS_DIR/ROADMAP.md}

/gsd:discuss-phase {Z+1} — gather context and clarify approach

<sub>/clear first → fresh context window</sub>

───────────────────────────────────────────────────────────────

**Also available:**
- /gsd:plan-phase {Z+1} — skip discussion, plan directly
- /gsd:verify-work {Z} — manual acceptance testing before continuing

───────────────────────────────────────────────────────────────

---

**Route B: Phase verified, milestone complete**

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► MILESTONE COMPLETE 🎉
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**v1.0**

{N} phases completed
All phase goals verified ✓

───────────────────────────────────────────────────────────────

## ▶ Next Up

**Audit milestone** — verify requirements, cross-phase integration, E2E flows

/gsd:audit-milestone

<sub>/clear first → fresh context window</sub>

───────────────────────────────────────────────────────────────

**Also available:**
- /gsd:verify-work — manual acceptance testing
- /gsd:complete-milestone — skip audit, archive directly

───────────────────────────────────────────────────────────────

---

**Route C: Gaps found — need additional planning**

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► PHASE {Z} GAPS FOUND ⚠
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Phase {Z}: {Name}**

Score: {N}/{M} must-haves verified
Report: .planning/phases/{phase_dir}/{phase}-VERIFICATION.md

### What's Missing

{Extract gap summaries from VERIFICATION.md}

───────────────────────────────────────────────────────────────

## ▶ Next Up

**Plan gap closure** — create additional plans to complete the phase

/gsd:plan-phase {Z} --gaps

<sub>/clear first → fresh context window</sub>

───────────────────────────────────────────────────────────────

**Also available:**
- cat .planning/phases/{phase_dir}/{phase}-VERIFICATION.md — see full report
- /gsd:verify-work {Z} — manual testing before planning

───────────────────────────────────────────────────────────────

---

After user runs /gsd:plan-phase {Z} --gaps:
1. Planner reads VERIFICATION.md gaps
2. Creates plans 04, 05, etc. to close gaps
3. User runs /gsd:execute-phase {Z} again
4. Execute-phase runs incomplete plans (04, 05...)
5. Verifier runs again → loop until passed
</offer_next>

<wave_execution>
**Parallel spawning:**

Before spawning, read file contents. The `@` syntax does not work across Task() boundaries.

```bash
# Read each plan and the workstream digest (never .planning/STATE.md: it is the index)
PLAN_01_CONTENT=$(cat "{plan_01_path}")
PLAN_02_CONTENT=$(cat "{plan_02_path}")
PLAN_03_CONTENT=$(cat "{plan_03_path}")
DIGEST_CONTENT=$(cat "$WS_DIR/STATE.md")
EXECUTOR_ROW=$(grep -m1 '^| Executor |' .claude/get-shit-done/references/read-contract.md)
```

Spawn all plans in a wave with a single message containing multiple Task calls, with inlined content:

```
Task(prompt="Execute plan at {plan_01_path}\n\nPlan:\n{plan_01_content}\n\nWorkstream digest:\n{digest_content}\n\nRead contract row:\n{executor_row}", subagent_type="gsd-executor", model="{executor_model}")
Task(prompt="Execute plan at {plan_02_path}\n\nPlan:\n{plan_02_content}\n\nWorkstream digest:\n{digest_content}\n\nRead contract row:\n{executor_row}", subagent_type="gsd-executor", model="{executor_model}")
Task(prompt="Execute plan at {plan_03_path}\n\nPlan:\n{plan_03_content}\n\nWorkstream digest:\n{digest_content}\n\nRead contract row:\n{executor_row}", subagent_type="gsd-executor", model="{executor_model}")
```

All three run in parallel. Task tool blocks until all complete.

**No polling.** No background agents. No TaskOutput loops.
</wave_execution>

<token_ledger>
After every executor Task() and the verifier Task() return, append one row to
`.planning/TOKEN-LEDGER.md` under `## Stream WS_ID` (fill rule:
`.claude/get-shit-done/templates/token-ledger.md`). The executor never writes its own row.

- Executor row: plan id; date; planner and checker tok from the phase's planning rows divided by N
  ("?" if unknown); executor tok and wall from the Task() notification ("?" if not shown); plan bytes
  (`wc -c` of the PLAN at spawn); summary bytes (`wc -c` of the SUMMARY at return); digest bytes at spawn.
- Verifier row: `{phase} verify`; verifier tok and wall from its notification; digest bytes at spawn.
- A lane run (acp.8): one row per plan; the run's executor tok and wall on its first plan's row, the later rows'
  executor tok cell "in {first plan id} lane run".

```bash
# ledger_row (GSD-ACP): ROW goes at the end of this stream's table in the ledger
ROW="| {plan id} | $(date +%F) | {planner tok} | {checker tok} | ${TOK:-?} | - | ${WALL:-?} | ${PLAN_BYTES} | ${SUMMARY_BYTES} | ${DIGEST_BYTES} | {notes} |"
LEDGER=.planning/TOKEN-LEDGER.md
grep -qx "## Stream $WS_ID" "$LEDGER" || printf '\n\n\n## Stream %s\n\n| plan | date | planner tok | checker tok | executor tok | verifier tok | wall | plan bytes | summary bytes | digest bytes at spawn | notes |\n|------|------|-------------|-------------|--------------|--------------|------|------------|---------------|-----------------------|-------|\n' "$WS_ID" >> "$LEDGER"
awk -v ws="## Stream $WS_ID" -v row="$ROW" '{l[NR]=$0} /^## /{s=($0==ws)} s && /^\|/{last=NR} END{for(i=1;i<=NR;i++){print l[i]; if(i==last) print row}}' "$LEDGER" > "$LEDGER.tmp" && mv "$LEDGER.tmp" "$LEDGER"
```

The verifier row runs the same block with
`ROW="| {phase} verify | $(date +%F) | - | - | - | ${TOK:-?} | ${WALL:-?} | - | - | ${DIGEST_BYTES} | phase verifier |"`.
The rows are committed with the phase completion commit (step 10).
</token_ledger>

<checkpoint_handling>
Plans with `autonomous: false` have checkpoints. The execute-phase.md workflow handles the full checkpoint flow:
- Subagent pauses at checkpoint, returns structured state
- Orchestrator presents to user, collects response
- Sends the answer back by message only while the executor is warm (last turn under 5 minutes ago) or as a small follow-up under about 150k inherited context, never in a parallel wave; else spawns a fresh continuation reading the progress card

See `@./.claude/get-shit-done/workflows/execute-phase.md` step `checkpoint_handling` for complete details.
</checkpoint_handling>

<deviation_rules>
During execution, handle discoveries automatically:

1. **Auto-fix bugs** - Fix immediately, document in Summary
2. **Auto-add critical** - Security/correctness gaps, add and document
3. **Auto-fix blockers** - Can't proceed without fix, do it and document
4. **Ask about architectural** - Major structural changes, stop and ask user
5. **Re-pin a stale pin** - Only this plan's old: literal or a card pin, new value read from the failure (gsd-executor RULE 5)

Only rule 4 requires user intervention.
</deviation_rules>

<commit_rules>
**Per-Task Commits:**

After each task completes:
1. Stage only files modified by that task
2. Commit with format: `{type}({phase}-{plan}): {task-name}`
3. Types: feat, fix, test, refactor, perf, chore
4. Record commit hash for SUMMARY.md

**Plan Metadata Commit:**

After all tasks in a plan complete:
1. Stage plan artifacts only, by pathspec: SUMMARY.md and `$WS_DIR/STATE.md` (the plan's Digest block)
2. Commit with format: `docs({phase}-{plan}): complete [plan-name] plan`
3. NO code files (already committed per-task)

**Phase Completion Commit:**

After all plans in phase complete (step 7):
1. Stage by pathspec: `"$WS_DIR/ROADMAP.md" "$WS_DIR/STATE.md" ".planning/STATE.md"` (the index only if its row changed), .planning/TOKEN-LEDGER.md, REQUIREMENTS.md (if updated), VERIFICATION.md
2. Commit with format: `docs({phase}): complete {phase-name} phase`
3. Bundles all phase-level state updates in one commit

**NEVER use:**
- `git add .`
- `git add -A`
- `git add src/` or any broad directory

**Always stage files individually.**
</commit_rules>

<success_criteria>
- [ ] All incomplete plans in phase executed
- [ ] Each plan has SUMMARY.md
- [ ] Phase goal verified (must_haves checked against codebase)
- [ ] VERIFICATION.md created in phase directory
- [ ] The workstream digest (`$WS_DIR/STATE.md`) carries each plan's Digest block; the index row updated only if the phase closed
- [ ] `$WS_DIR/ROADMAP.md` updated (checkboxes, status); neither index appended to
- [ ] A TOKEN-LEDGER.md row per executor and verifier return
- [ ] REQUIREMENTS.md updated (phase requirements marked Complete)
- [ ] User informed of next steps
</success_criteria>
