---
name: gsd:plan-phase
description: Create detailed execution plan for a phase (PLAN.md) with verification loop
argument-hint: "[phase] [--research] [--skip-research] [--gaps] [--skip-verify]"
agent: gsd-planner
allowed-tools:
  - Read
  - Write
  - Bash
  - Glob
  - Grep
  - Task
  - WebFetch
  - mcp__context7__*
---

<execution_context>
@./.claude/get-shit-done/references/ui-brand.md
</execution_context>

<objective>
Create executable phase prompts (PLAN.md files) for a roadmap phase with integrated research and verification.

**Default flow:** Research (if needed) → Plan → Verify → Done

**Orchestrator role:** Parse arguments, validate phase, research domain (unless skipped or exists), spawn gsd-planner agent, verify plans with gsd-plan-checker, iterate until plans pass or max iterations reached, present results.

**Why subagents:** Research and planning burn context fast. Verification uses fresh context. User sees the flow between agents in main context.
</objective>

<context>
Phase number: $ARGUMENTS (optional - auto-detects next unplanned phase if not provided)

**Flags:**
- `--research` — Force re-research even if RESEARCH.md exists
- `--skip-research` — Skip research entirely, go straight to planning
- `--gaps` — Gap closure mode (reads VERIFICATION.md, skips research)
- `--skip-verify` — Skip planner → checker verification loop

Normalize phase input in step 2 before any directory lookups.
</context>

<process>

## 1. Validate Environment and Resolve Model Profile

```bash
ls .planning/ 2>/dev/null
```

**If not found:** Error - user should run `/gsd:new-project` first.

**Resolve model profile for agent spawning:**

```bash
MODEL_PROFILE=$(cat .planning/config.json 2>/dev/null | grep -o '"model_profile"[[:space:]]*:[[:space:]]*"[^"]*"' | grep -o '"[^"]*"$' | tr -d '"' || echo "balanced")
```

Default to "balanced" if not set.

**Model lookup table:**

| Agent | quality | balanced | budget |
|-------|---------|----------|--------|
| gsd-phase-researcher | opus | sonnet | haiku |
| gsd-planner | opus | opus | sonnet |
| gsd-plan-checker | opus | sonnet | haiku |

Store resolved models for use in Task calls below.

## 2. Parse and Normalize Arguments

Extract from $ARGUMENTS:

- Phase number (integer or decimal like `2.1`)
- `--research` flag to force re-research
- `--skip-research` flag to skip research
- `--gaps` flag for gap closure mode
- `--skip-verify` flag to bypass verification loop

**If no phase number:** Detect next unplanned phase from the stream roadmap: after the workstream block below, the first `## 📋 PHASE` heading of `"$WS_DIR/ROADMAP.md"` whose phase directory has no plans; set `PHASE` and re-run the block's last line.

**Normalize phase to zero-padded format:**

```bash
# Normalize phase number (8 → 08, but preserve decimals like 2.1 → 02.1)
if [[ "$PHASE" =~ ^[0-9]+$ ]]; then
  PHASE=$(printf "%02d" "$PHASE")
elif [[ "$PHASE" =~ ^([0-9]+)\.([0-9]+)$ ]]; then
  PHASE=$(printf "%02d.%s" "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}")
fi
```

**Check for existing research and plans:**

```bash
ls .planning/phases/${PHASE}-*/*-RESEARCH.md 2>/dev/null
ls .planning/phases/${PHASE}-*/*-PLAN.md 2>/dev/null
```

**Load the workstream** (read contract: `.claude/get-shit-done/references/read-contract.md`). This sets `WS_ID`, `WS_DIR`, `DIGEST_CONTENT` (the digest, at most 100 lines) and `PHASE_ENTRY` (this phase's section of the stream roadmap). Never cat `.planning/STATE.md` or `.planning/ROADMAP.md` whole; they are indexes.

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

## 3. Validate Phase

```bash
# PHASE_ENTRY was cut from the stream roadmap by the workstream block (step 2).
# Headings read "## 📋 PHASE 188 — TITLE" or "## ✅ PHASE 186 — TITLE"; there are no "Phase N:" headings.
[ -n "$PHASE_ENTRY" ] || grep '^## ' "$WS_DIR/ROADMAP.md"
```

**If PHASE_ENTRY is empty:** Error with the available phases (the headings listed above). **If found:** Extract phase number, name (the heading text after the em dash), description (the entry's `**Goal:**` line).

## 4. Ensure Phase Directory Exists and Load CONTEXT.md

```bash
# PHASE is already normalized (08, 02.1, etc.) from step 2
PHASE_DIR=$(ls -d .planning/phases/${PHASE}-* 2>/dev/null | head -1)
if [ -z "$PHASE_DIR" ]; then
  # Create phase directory from the PHASE_ENTRY heading: the text after the em dash, without the
  # trailing parenthesis, lower-kebab ("## 📋 PHASE 186 — CHAT WITH AI (...)" -> "chat-with-ai")
  PHASE_NAME=$(printf '%s\n' "$PHASE_ENTRY" | sed '1!d; s/ — /\n/; s/^.*\n//; s/ (.*$//' | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')
  mkdir -p ".planning/phases/${PHASE}-${PHASE_NAME}"
  PHASE_DIR=".planning/phases/${PHASE}-${PHASE_NAME}"
fi

# Load CONTEXT.md immediately - this informs ALL downstream agents
CONTEXT_CONTENT=$(cat "${PHASE_DIR}"/*-CONTEXT.md 2>/dev/null)
```

**CRITICAL:** Store `CONTEXT_CONTENT` now. It must be passed to:
- **Researcher** — constrains what to research (locked decisions vs Claude's discretion)
- **Planner** — locked decisions must be honored, not revisited
- **Checker** — verifies plans respect user's stated vision
- **Revision** — context for targeted fixes

If CONTEXT.md exists, display: `Using phase context from: ${PHASE_DIR}/*-CONTEXT.md`

## 5. Handle Research

**If `--gaps` flag:** Skip research (gap closure uses VERIFICATION.md instead).

**If `--skip-research` flag:** Skip to step 6.

**Check config for research setting:**

```bash
WORKFLOW_RESEARCH=$(cat .planning/config.json 2>/dev/null | grep -o '"research"[[:space:]]*:[[:space:]]*[^,}]*' | grep -o 'true\|false' || echo "true")
```

**If `workflow.research` is `false` AND `--research` flag NOT set:** Skip to step 6.

**Otherwise:**

Check for existing research:

```bash
ls "${PHASE_DIR}"/*-RESEARCH.md 2>/dev/null
```

**If RESEARCH.md exists AND `--research` flag NOT set:**
- Display: `Using existing research: ${PHASE_DIR}/${PHASE}-RESEARCH.md`
- Skip to step 6

**If RESEARCH.md missing OR `--research` flag set:**

Display stage banner:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► RESEARCHING PHASE {X}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ Spawning researcher...
```

Proceed to spawn researcher

### Spawn gsd-phase-researcher

Gather additional context for research prompt:

```bash
# Phase description: this phase's entry in the stream roadmap (the workstream block, step 2)
PHASE_DESC="$PHASE_ENTRY"

# Get requirements if they exist
REQUIREMENTS=$(cat .planning/REQUIREMENTS.md 2>/dev/null | grep -A100 "## Requirements" | head -50)

# Open owner decisions: the digest's "## Owner decisions open" section (never the index or the archive)
DECISIONS=$(awk '/^## /{p=($0=="## Owner decisions open")} p' "$WS_DIR/STATE.md")

# CONTEXT_CONTENT already loaded in step 4
```

Fill research prompt and spawn:

```markdown
<objective>
Research how to implement Phase {phase_number}: {phase_name}

Answer: "What do I need to know to PLAN this phase well?"
</objective>

<phase_context>
**IMPORTANT:** If CONTEXT.md exists below, it contains user decisions from /gsd:discuss-phase.

- **Decisions section** = Locked choices — research THESE deeply, don't explore alternatives
- **Claude's Discretion section** = Your freedom areas — research options, make recommendations
- **Deferred Ideas section** = Out of scope — ignore completely

{context_content}
</phase_context>

<additional_context>
**Phase description:**
{phase_description}

**Requirements (if any):**
{requirements}

**Open owner decisions (the workstream digest):**
{decisions}
</additional_context>

<output>
Write research findings to: {phase_dir}/{phase}-RESEARCH.md
</output>
```

```
Task(
  prompt=research_prompt,
  subagent_type="gsd-phase-researcher",
  model="{researcher_model}",
  description="Research Phase {phase}"
)
```

### Handle Researcher Return

**`## RESEARCH COMPLETE`:**
- Display: `Research complete. Proceeding to planning...`
- Continue to step 6

**`## RESEARCH BLOCKED`:**
- Display blocker information
- Offer: 1) Provide more context, 2) Skip research and plan anyway, 3) Abort
- Wait for user response

## 6. Check Existing Plans

```bash
ls "${PHASE_DIR}"/*-PLAN.md 2>/dev/null
```

**If exists:** Offer: 1) Continue planning (add more plans), 2) View existing, 3) Replan from scratch. Wait for response.

## 7. Read Context Files

Read and store context file contents for the planner agent. The `@` syntax does not work across Task() boundaries - content must be inlined.

```bash
# Required: DIGEST_CONTENT (the workstream digest, at most 100 lines) and PHASE_ENTRY (this
# phase's section of the stream roadmap), both set by the workstream block in step 2.
# Never inline .planning/STATE.md or .planning/ROADMAP.md: they are indexes.

# Read optional files (empty string if missing)
REQUIREMENTS_CONTENT=$(cat .planning/REQUIREMENTS.md 2>/dev/null)
# CONTEXT_CONTENT already loaded in step 4
RESEARCH_CONTENT=$(cat "${PHASE_DIR}"/*-RESEARCH.md 2>/dev/null)

# Gap closure files (only if --gaps mode)
VERIFICATION_CONTENT=$(cat "${PHASE_DIR}"/*-VERIFICATION.md 2>/dev/null)
UAT_CONTENT=$(cat "${PHASE_DIR}"/*-UAT.md 2>/dev/null)
```

## 7b. The Baseline Card

Before the planner (read contract section 9): the orchestrator, or a researcher on the quality profile, writes
`${PHASE_DIR}/${PHASE}-NN-BASELINE.md` (or one card per phase round) from `.claude/get-shit-done/templates/baseline-card.md`
and commits it by path: the base measured in THIS environment, every truth the plans will register measured at base, the
blast radius (old literals, pins, sites), the environment check, the split into plans, the owner's approval line.
`CARD_PATH` goes into the planner's prompts (steps 8, 12) and the checker's (step 10). A round with no card stops here
and says so: `No baseline card for phase {X}: write it first (read-contract section 9).`

## 7c. The Fact Sheet

Before the planner: the orchestrator picks or builds a fresh fact sheet from `.claude/get-shit-done/templates/fact-sheet.md`
(source order: a design doc written at the current dev, then an orchestrator sheet with all nine items, then an Opus scout
refresh when the delta since an older sheet touches most of its cited files), records its commit (`Built at:`), and inlines
it in the planner's prompt as `FACT_SHEET` (steps 8, 12). Planning runs no baseline suites: the executor measures START.
No fresh sheet: say so in the prompt; the planner then explores as before and the trial discount is not expected.

## 8. Spawn gsd-planner Agent

Display stage banner:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► PLANNING PHASE {X}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ Spawning planner...
```

Record the digest size at spawn for the ledger: `DIGEST_BYTES=$(wc -c < "$WS_DIR/STATE.md")`.
The planner's row: `PLANNER_ROW=$(grep -m1 '^| Planner |' .claude/get-shit-done/references/read-contract.md)`.

Fill prompt with inlined content and spawn:

```markdown
<planning_context>

**Phase:** {phase_number}
**Mode:** {standard | gap_closure}

**Project State (the workstream digest, {WS_DIR}/STATE.md):**
{digest_content}

**Fact sheet (step 7c, built at {commit}):**
{fact_sheet}

**Phase entry:**
{phase_entry}

**Baseline card (read it first, by path):** {card_path}

**Read contract row:** {planner_row}

**Requirements (if exists):**
{requirements_content}

**Phase Context (if exists):**

IMPORTANT: If phase context exists below, it contains USER DECISIONS from /gsd:discuss-phase.
- **Decisions** = LOCKED — honor these exactly, do not revisit or suggest alternatives
- **Claude's Discretion** = Your freedom — make implementation choices here
- **Deferred Ideas** = Out of scope — do NOT include in this phase

{context_content}

**Research (if exists):**
{research_content}

**Gap Closure (if --gaps mode):**
{verification_content}
{uat_content}

</planning_context>

<downstream_consumer>
Output consumed by /gsd:execute-phase
Plans must be executable prompts with:

- Frontmatter (wave, depends_on, files_modified, autonomous)
- Tasks in XML format
- Verification criteria
- must_haves for goal-backward verification
</downstream_consumer>

<quality_gate>
Before returning PLANNING COMPLETE:

- [ ] PLAN.md files created in phase directory
- [ ] Each plan has valid frontmatter
- [ ] Tasks are specific and actionable
- [ ] Dependencies correctly identified
- [ ] Waves assigned for parallel execution
- [ ] must_haves derived from phase goal
</quality_gate>
```

```
Task(
  prompt=filled_prompt,
  subagent_type="gsd-planner",
  model="{planner_model}",
  description="Plan Phase {phase}"
)
```

## 9. Handle Planner Return

**First, set NEW_PLANS and append the ledger row** (every planner return, including revisions and continuations):

```bash
# NEW_PLANS: the plan paths the planner's PLANNING COMPLETE table listed (space-separated).
# If the return lists none, the phase's plans that have no SUMMARY yet:
NEW_PLANS="{paths listed by the planner}"
if [ -z "$NEW_PLANS" ]; then
  NEW_PLANS=$(for p in "${PHASE_DIR}"/*-PLAN.md; do [ -f "${p%-PLAN.md}-SUMMARY.md" ] || echo "$p"; done)
fi
PLAN_BYTES=$(wc -c $NEW_PLANS | tail -1 | awk '{print $1}')
```

Append one row to `.planning/TOKEN-LEDGER.md` under `## Stream WS_ID` (fill rule: `.claude/get-shit-done/templates/token-ledger.md`). TOK and WALL are the Task() notification's total tokens and duration; "?" when the notification does not show them, never guessed.

```bash
# ledger_row (GSD-ACP): ROW goes at the end of this stream's table in the ledger
ROW="| ${PHASE} planner | $(date +%F) | ${TOK:-?} | - | - | - | ${WALL:-?} | ${PLAN_BYTES} | - | ${DIGEST_BYTES} | {N} plans: {plan ids} |"
LEDGER=.planning/TOKEN-LEDGER.md
grep -qx "## Stream $WS_ID" "$LEDGER" || printf '\n\n\n## Stream %s\n\n| plan | date | planner tok | checker tok | executor tok | verifier tok | wall | plan bytes | summary bytes | digest bytes at spawn | notes |\n|------|------|-------------|-------------|--------------|--------------|------|------------|---------------|-----------------------|-------|\n' "$WS_ID" >> "$LEDGER"
awk -v ws="## Stream $WS_ID" -v row="$ROW" '{l[NR]=$0} /^## /{s=($0==ws)} s && /^\|/{last=NR} END{for(i=1;i<=NR;i++){print l[i]; if(i==last) print row}}' "$LEDGER" > "$LEDGER.tmp" && mv "$LEDGER.tmp" "$LEDGER"
```

A revision planner's row says `${PHASE} revise {iteration}` in the plan cell. The per-plan rows that execute-phase appends take the planner and checker totals divided by N ("planner /N").

Parse planner output:

**`## PLANNING COMPLETE`:**
- Display: `Planner created {N} plan(s). Files on disk.`
- Run step 9b (lint-plan.mjs on NEW_PLANS); a FAIL goes to step 12, a clean lint continues below
- If `--skip-verify`: Skip to step 13
- Check config: `WORKFLOW_PLAN_CHECK=$(cat .planning/config.json 2>/dev/null | grep -o '"plan_check"[[:space:]]*:[[:space:]]*[^,}]*' | grep -o 'true\|false' || echo "true")`
- If `workflow.plan_check` is `false`: Skip to step 13
- Otherwise: Proceed to step 10

**`## CHECKPOINT REACHED`:**
- Present to user, get response, spawn continuation (see step 12)

**`## PLANNING INCONCLUSIVE`:**
- Show what was attempted
- Offer: Add context, Retry, Manual
- Wait for user response

## 9b. The Plan Lint

After every PLANNING COMPLETE, a revision's included (read contract section 9):

```bash
LINT_OUT=$(node scripts/framework/lint-plan.mjs --probe $NEW_PLANS 2>&1); LINT_EXIT=$?
```

Only 9b probes (an executor's lint runs without --probe; its before values move as it works); WARN lines and any "rule NAME switched off" line go to the checker, after {plans_content}.

- Exit 0: step 9's checks resume (step 13 under `--skip-verify` or `plan_check` false, else step 10).
- Exit 1: `REVISE_PLANS=$(printf '%s\n' "$LINT_OUT" | awk '/^FAIL /{print $2}' | sort -u)`, the distinct PATHs on its
  `FAIL PATH rule: detail` lines (lint lines carry no plan field); the FAIL lines go to step 12 as the issue list. It
  counts as an iteration; the checker is not spawned.
- Exit 2: a usage error (a NEW_PLANS path does not exist); fix NEW_PLANS and run it again.

## 10. Spawn gsd-plan-checker Agent

Display:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► VERIFYING PLANS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ Spawning plan checker...
```

Read only the plans under check (read contract: the checker never gets sibling plans already checked or executed):

```bash
# NEW_PLANS from step 9 (first pass: the plans this run created; after a revision: the plans the issues named)
PLANS_CONTENT=$(for p in $NEW_PLANS; do echo "=== $p ==="; cat "$p"; done)
DIGEST_BYTES=$(wc -c < "$WS_DIR/STATE.md")
CHECKER_ROW=$(grep -m1 '^| Plan checker |' .claude/get-shit-done/references/read-contract.md)

# CONTEXT_CONTENT already loaded in step 4
# REQUIREMENTS_CONTENT already loaded in step 7
```

Fill checker prompt with inlined content and spawn:

```markdown
<verification_context>

**Phase:** {phase_number}
**Phase Goal:** {the **Goal:** line of PHASE_ENTRY}
**Mode:** {full on the first check; re-check after a revision (step 12)}

**Re-check only: the previous issues:** {the last checker's structured issues}
**Re-check only: the changed lines:** {CHANGED_LINES from step 12}

**Plans to verify (only these; read a sibling's frontmatter only when a depends_on names it):**
{plans_content}

**Baseline card (by path; the lint already proved structure, counts, pins and old literals):** {card_path}

**Read contract row:** {checker_row}

**Requirements (if exists):**
{requirements_content}

**Phase Context (if exists):**

IMPORTANT: If phase context exists below, it contains USER DECISIONS from /gsd:discuss-phase.
Plans MUST honor these decisions. Flag as issue if plans contradict user's stated vision.

- **Decisions** = LOCKED — plans must implement these exactly
- **Claude's Discretion** = Freedom areas — plans can choose approach
- **Deferred Ideas** = Out of scope — plans must NOT include these

{context_content}

</verification_context>

<expected_output>
Return one of:
- ## VERIFICATION PASSED — all checks pass
- ## ISSUES FOUND — structured issue list
</expected_output>
```

```
Task(
  prompt=checker_prompt,
  subagent_type="gsd-plan-checker",
  model="{checker_model}",
  description="Verify Phase {phase} plans"
)
```

## 11. Handle Checker Return

**First, append the ledger row** with the ledger_row block of step 9 and
`ROW="| ${PHASE} check {iteration} | $(date +%F) | - | ${TOK:-?} | - | - | ${WALL:-?} | ${PLAN_BYTES} | - | ${DIGEST_BYTES} | {N} plans checked |"`
(TOK and WALL from this checker Task()'s notification; "?" if not shown).

**If `## VERIFICATION PASSED`:**
- Display: `Plans verified. Ready for execution.`
- Proceed to step 13

**If `## ISSUES FOUND`:**
- Display: `Checker found issues:`
- List issues from checker output
- Check iteration count
- Proceed to step 12

## 12. Revision Loop (one full check, one narrow re-check, then you rule)

Track: `iteration_count` (starts at 1 after initial plan + check)

acp.14: the checker runs one full check (iteration 1) and one narrow re-check (iteration 2) that judges only the previous
issues and the changed lines, because full re-checks cost several times a narrow one and repeated what had passed. After the
re-check you rule on what is still open, without spawning the checker again: an issue blocks only when it is wrong
user-visible behaviour, a money, data or security risk, or a failed required test; any other open issue goes into the
executor's brief as a note and execution starts. A blocking issue gets one last targeted revision (iteration 3), which you
verify yourself from the lint (9b) and the changed lines.

**If iteration_count < 3:**

At iteration 2 rule first (above): send only the blocking issues; with none, proceed to step 13 and carry the other issues
as notes for the executor.

Display: `Sending back to planner for revision... (iteration {N}/3)`

Read only the plans the checker's issues name (each issue's `plan` field):

```bash
# REVISE_PLANS: the distinct issue.plan values as paths, e.g. plan "03" -> ${PHASE_DIR}/${PHASE}-03-PLAN.md;
# issues from the lint (step 9b): keep 9b's REVISE_PLANS, the PATHs on its FAIL lines
REVISE_PLANS="{paths of the plans the issues name}"
PLANS_CONTENT=$(for p in $REVISE_PLANS; do echo "=== $p ==="; cat "$p"; done)
DIGEST_BYTES=$(wc -c < "$WS_DIR/STATE.md")
PRE_REVISION=$(git rev-parse HEAD)   # the re-check's changed lines: git diff "$PRE_REVISION" -- $REVISE_PLANS
# CONTEXT_CONTENT already loaded in step 4
```

A revision goes back to the same planner by SendMessage only while warm (last turn under 5 minutes ago) or a small follow-up under about 150k (read-contract section 10); else spawn it fresh:

Spawn gsd-planner with revision prompt:

```markdown
<revision_context>

**Phase:** {phase_number}
**Mode:** revision

**Plans the issues name (only these; revise nothing else):**
{plans_content}

**Baseline card (by path):** {card_path}

**Read contract row:** {planner_row}

**Checker issues (or the lint's FAIL lines, step 9b):**
{structured_issues_from_checker}

**Phase Context (if exists):**

IMPORTANT: If phase context exists, revisions MUST still honor user decisions.

{context_content}

</revision_context>

<instructions>
Make targeted updates to address checker issues.
Do NOT replan from scratch unless issues are fundamental.
Revisions must still honor all locked decisions from Phase Context.
Return what changed.
</instructions>
```

```
Task(
  prompt=revision_prompt,
  subagent_type="gsd-planner",
  model="{planner_model}",
  description="Revise Phase {phase} plans"
)
```

- After planner returns → append its ledger row (step 9, plan cell `${PHASE} revise {iteration}`), set `NEW_PLANS="$REVISE_PLANS"`, `CHANGED_LINES=$(git diff "$PRE_REVISION" -- $REVISE_PLANS)`, run 9b (a clean lint resumes step 9's checks: iteration 1's revision goes to the checker in re-check mode; iteration 2's goes to your ruling above, never to a third check)
- Increment iteration_count

**If iteration_count >= 3:** (only a blocking issue by the ruling above is still open)

Display: `Max iterations reached. {N} issues remain:`
- List remaining issues

Offer options:
1. Force proceed (execute despite issues)
2. Provide guidance (user gives direction, retry)
3. Abandon (exit planning)

Wait for user response.

## 13. Present Final Status

Commit the ledger rows by pathspec (when `commit_docs` is not false):

```bash
git add -- .planning/TOKEN-LEDGER.md
git commit -m "docs({phase}): token ledger rows for planning" -- .planning/TOKEN-LEDGER.md
```

Route to `<offer_next>`.

</process>

<offer_next>
Output this markdown directly (not as a code block):

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 GSD ► PHASE {X} PLANNED ✓
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Phase {X}: {Name}** — {N} plan(s) in {M} wave(s)

| Wave | Plans | What it builds |
|------|-------|----------------|
| 1    | 01, 02 | [objectives] |
| 2    | 03     | [objective]  |

Research: {Completed | Used existing | Skipped}
Verification: {Passed | Passed with override | Skipped}

───────────────────────────────────────────────────────────────

## ▶ Next Up

**Execute Phase {X}** — run all {N} plans

/gsd:execute-phase {X}

<sub>/clear first → fresh context window</sub>

───────────────────────────────────────────────────────────────

**Also available:**
- ls .planning/phases/{phase-dir}/*-PLAN.md — list the plan files, then open one by path
- /gsd:plan-phase {X} --research — re-research first

───────────────────────────────────────────────────────────────
</offer_next>

<success_criteria>
- [ ] .planning/ directory validated
- [ ] The workstream block run (step 2): WS_DIR, DIGEST_CONTENT and PHASE_ENTRY set
- [ ] Phase validated against the stream roadmap (PHASE_ENTRY non-empty)
- [ ] Phase directory created if needed
- [ ] CONTEXT.md loaded early (step 4) and passed to ALL agents
- [ ] Research completed (unless --skip-research or --gaps or exists)
- [ ] gsd-phase-researcher spawned with CONTEXT.md (constrains research scope)
- [ ] Existing plans checked
- [ ] gsd-planner spawned with the digest, PHASE_ENTRY, CONTEXT.md and RESEARCH.md (never the whole STATE.md or ROADMAP.md)
- [ ] Plans created (PLANNING COMPLETE or CHECKPOINT handled)
- [ ] gsd-plan-checker spawned with only the plans under check plus CONTEXT.md (verifies context compliance)
- [ ] A TOKEN-LEDGER.md row appended after every planner and checker return, committed by pathspec
- [ ] Verification passed OR user override OR max iterations with user decision
- [ ] User sees status between agent spawns
- [ ] User knows next steps (execute or review)
</success_criteria>
