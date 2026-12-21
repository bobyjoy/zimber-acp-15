# Phase Prompt Template

> **Note:** Planning methodology is in `agents/gsd-planner.md`.
> This template defines the PLAN.md output format that the agent produces.

Template for `.planning/phases/XX-name/{phase}-{plan}-PLAN.md` - executable phase plans optimized for parallel execution.

**Naming:** Use `{phase}-{plan}-PLAN.md` format (e.g., `01-02-PLAN.md` for Phase 1, Plan 2)

---

## File Template

```markdown
---
phase: XX-name
plan: NN
type: execute
wave: N                     # Execution wave (1, 2, 3...). Pre-computed at plan time.
depends_on: []              # Plan IDs this plan requires (e.g., ["01-01"]).
files_modified: []          # Files this plan modifies.
autonomous: true            # false if plan has checkpoints requiring user interaction
user_setup: []              # Human-required setup Claude cannot automate (see below)
# phase_kind: feature       # Every plan of a feature phase (references/feature-phase-shape.md): up to 6 tasks, 14 files
# pin_retakes: []           # Test files whose ONLY change is a Rule 5 pin re-take this plan forces; no file cap counts them
# size_waiver: "[reason]"   # Over the size FAIL line (references/quality-rules.md C1): a warning instead
# follows_failure: []       # Q2: every evidence-pack directory of the failed criterion this plan reworks
# new_approach: <path>      # Q3: after two strikes, the research file naming a different approach
# evals: []                 # Q7: when files_modified matches .planning/ai-surfaces.json, the sets of .planning/EVALS.md

# Goal-backward verification (derived during planning, verified after execution)
must_haves:
  truths: []                # Observable behaviors that must be true for goal achievement
  artifacts: []             # Files that must exist with real implementation
  key_links: []             # Critical connections between artifacts
---

<objective>
[What this plan accomplishes]

Purpose: [Why this matters for the project]
Output: [What artifacts will be created]
</objective>

<behaviour_delta>
<!-- Required when files_modified names a non-.md file outside .planning/ and .claude/ (read-contract.md section 7):
     one line each against current behaviour, naming the file and "test:" (or "test: none, <why>"); "REMOVED: nothing" is a line.
     A MODIFIED or REMOVED line also names pins: (the TESTS pinning the old behaviour, path:line, or "none, <why>") and
     old: (the old literal no unpinned test may still hold, or "none, <why>"), from the baseline card (section 9). -->
- ADDED: [new behaviour] (path/to/file.ts; test: path/to/x.test.ts)
- MODIFIED: [old behaviour] -> [new behaviour] (path/to/file.ts; test: path/to/x.test.ts; pins: path/to/old.test.ts:12; old: "[old literal]")
- REMOVED: [behaviour that goes] (path/to/file.ts; test: path/to/x.test.ts; pins: path/to/y.test.ts:40-41; old: "[old literal]")
<!-- Each pin is re-pinned in a task by the keep-the-old-literal method. -->
</behaviour_delta>

## Assumptions (outside our code)
- A1: [what is assumed about a system outside our code] | probe: [file path, commit, run id, or Task 1]
<!-- references/quality-rules.md Q1. Or the single line: - none: the plan relies only on our own code
     A Task 1 probe runs the real system with the exact inputs and holds: STOP when the probe fails. -->

## Evals
- [set]: scripted `[command]` -> before [file], after [file]; live sample `[command, case cap, cost cap]` -> before [file], after [file]
- Compare (a compare-ready set): `node scripts/framework/eval-compare.mjs --before [file] --after [file] --max-drop [N]`; a drop past N (exit 1) or differing case sets (exit 2) blocks the merge unless the owner accepts it in writing; `--allow-missing` only with a written reason in the eval-SET Gates row
<!-- references/quality-rules.md Q7, only when files_modified matches .planning/ai-surfaces.json. Scripted first, then the
     live sample on the development model path, the finals on the production path (.planning/BRIEF-RULES.md). A set whose
     compare-ready cell (.planning/EVALS.md) says no: both outcomes recorded, no compare line. A type or a rename: scripted
     only, said here. -->

<execution_context>
@./.claude/get-shit-done/workflows/execute-plan.md
@./.claude/get-shit-done/templates/summary.md
[If plan contains checkpoint tasks (type="checkpoint:*"), add:]
@./.claude/get-shit-done/references/checkpoints.md
</execution_context>

<context>
@.planning/PROJECT.md
@.planning/workstreams/WS_ID/STATE.md
the phase's own entry in .planning/workstreams/WS_ID/ROADMAP.md (PHASE_ENTRY)

# Reads follow .claude/get-shit-done/references/read-contract.md (the executor row):
# the stream digest and the phase's own entry, never the whole STATE.md or ROADMAP.md.
# Only reference prior plan SUMMARYs if genuinely needed:
# - This plan uses types/exports from prior plan
# - Prior plan made decision that affects this plan
# Do NOT reflexively chain: Plan 02 refs 01, Plan 03 refs 02...

[Relevant source files:]
@src/path/to/relevant.ts
</context>

<tasks>

<task type="auto">
  <name>Task 1: [Action-oriented name]</name>
  <files>path/to/file.ext, another/file.ext</files>
  <action>[Specific implementation - what to do, how to do it, what to avoid and WHY]</action>
  <verify>[Command or check to prove it worked; a suite writes to .deploy-temp/ and the counts are grepped]</verify>
  <done>[Measurable acceptance criteria]</done>
</task>

<task type="auto">
  <name>Task 2: [Action-oriented name]</name>
  <files>path/to/file.ext</files>
  <action>[Specific implementation]</action>
  <verify>[Command or check]</verify>
  <done>[Acceptance criteria]</done>
</task>

<!-- For checkpoint task examples and patterns, see @./.claude/get-shit-done/references/checkpoints.md -->
<!-- Key rule: Claude starts dev server BEFORE human-verify checkpoints. User only visits URLs. -->

<task type="checkpoint:decision" gate="blocking">
  <decision>[What needs deciding]</decision>
  <context>[Why this decision matters]</context>
  <options>
    <option id="option-a"><name>[Name]</name><pros>[Benefits]</pros><cons>[Tradeoffs]</cons></option>
    <option id="option-b"><name>[Name]</name><pros>[Benefits]</pros><cons>[Tradeoffs]</cons></option>
  </options>
  <resume-signal>Select: option-a or option-b</resume-signal>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <what-built>[What Claude built] - server running at [URL]</what-built>
  <how-to-verify>Visit [URL] and verify: [visual checks only, NO CLI commands]</how-to-verify>
  <resume-signal>Type "approved" or describe issues</resume-signal>
</task>

</tasks>

<verification>
Pre-registered gates (read-contract.md section 8):
- [ ] The END gate on what the plan touched. Dev-direct plan: tsc; each touched vitest config whole ([config], expected [N] files / [M] tests, --config, each through the project's gate); test:kb; kb:impact open = 0. Track plan (the lane card names a home): the coordinator's track landing check (the source project's track-land.mjs --run; not in this package), changed-files types (heavy-tsc-changes.cjs --tests), test:kb, kb:impact open = 0; no whole config, whole tsc or build (they run at the daily landing). Output to .deploy-temp/
- [ ] The mutants (at most 3): [file], [mutation], [the test that must go red]
- [ ] Dev-direct plans only: the build once at the end when client imports change (tsc and eslint once at the end unless a task's verify names them)
- [ ] Other gates per task: [the targeted runs a task names]
- Test changes: [behaviour tests whose expectations change, guard lists and counts, shared fakes or fixtures; or none] (Q8)
- Live needs: [tester data, permissions, remote grants, spend, screen automation, each verified now; or none] (Q9)
</verification>

<success_criteria>

- All tasks completed
- All verification checks pass
- No errors or warnings introduced
- [Plan-specific criteria]
- User sees: [what, where, when]; first checked by [the cheapest check] (references/quality-rules.md Q6)
- [Each costly or live check ends (before landing) or (before release)] (Q9)
  </success_criteria>

<output>
After completion, create `.planning/phases/XX-name/{phase}-{plan}-SUMMARY.md`
</output>
```

---

## Frontmatter Fields

| Field | Required | Purpose |
|-------|----------|---------|
| `phase` | Yes | Phase identifier (e.g., `01-foundation`) |
| `plan` | Yes | Plan number within phase (e.g., `01`, `02`) |
| `type` | Yes | Always `execute` for standard plans, `tdd` for TDD plans |
| `wave` | Yes | Execution wave number (1, 2, 3...). Pre-computed at plan time. |
| `depends_on` | Yes | Array of plan IDs this plan requires. |
| `files_modified` | Yes | Files this plan touches. |
| `autonomous` | Yes | `true` if no checkpoints, `false` if has checkpoints |
| `user_setup` | No | Array of human-required setup items (external services) |
| `size_waiver` | No | A reason; turns the lint's size FAIL into a warning (quality-rules.md C1) |
| `follows_failure` | After a failure | Every evidence-pack directory of the failed criterion (acp.12, C3, quality-rules Q2) |
| `new_approach` | After two strikes | The research file naming a different approach (acp.12, C4, quality-rules Q3) |
| `evals` | AI-facing change | The eval sets of `.planning/EVALS.md`, or the folder of a set the plan builds (acp.13, C6, quality-rules Q7) |
| `must_haves` | Yes | Goal-backward verification criteria (see below) |

**Wave is pre-computed:** Wave numbers are assigned during `/gsd:plan-phase`. Execute-phase reads `wave` directly from frontmatter and groups plans by wave number. No runtime dependency analysis needed.

**Must-haves enable verification:** The `must_haves` field carries goal-backward requirements from planning to execution. After all plans complete, execute-phase spawns a verification subagent that checks these criteria against the actual codebase.

---

## Parallel vs Sequential

<parallel_examples>

**Wave 1 candidates (parallel):**

```yaml
# Plan 01 - User feature
wave: 1
depends_on: []
files_modified: [src/models/user.ts, src/api/users.ts]
autonomous: true

# Plan 02 - Product feature (no overlap with Plan 01)
wave: 1
depends_on: []
files_modified: [src/models/product.ts, src/api/products.ts]
autonomous: true

# Plan 03 - Order feature (no overlap)
wave: 1
depends_on: []
files_modified: [src/models/order.ts, src/api/orders.ts]
autonomous: true
```

All three run in parallel (Wave 1) - no dependencies, no file conflicts.

**Sequential (genuine dependency):**

```yaml
# Plan 01 - Auth foundation
wave: 1
depends_on: []
files_modified: [src/lib/auth.ts, src/middleware/auth.ts]
autonomous: true

# Plan 02 - Protected features (needs auth)
wave: 2
depends_on: ["01"]
files_modified: [src/features/dashboard.ts]
autonomous: true
```

Plan 02 in Wave 2 waits for Plan 01 in Wave 1 - genuine dependency on auth types/middleware.

**Checkpoint plan:**

```yaml
# Plan 03 - UI with verification
wave: 3
depends_on: ["01", "02"]
files_modified: [src/components/Dashboard.tsx]
autonomous: false  # Has checkpoint:human-verify
```

Wave 3 runs after Waves 1 and 2. Pauses at checkpoint, orchestrator presents to user, resumes on approval.

</parallel_examples>

---

## Context Section

**Parallel-aware context:**

```markdown
<context>
@.planning/PROJECT.md
@.planning/workstreams/WS_ID/STATE.md
the phase's own entry in .planning/workstreams/WS_ID/ROADMAP.md (PHASE_ENTRY)

# WS_ID and PHASE_ENTRY: read-contract.md section 2 (load_workstream).
# Only include SUMMARY refs if genuinely needed:
# - This plan imports types from prior plan
# - Prior plan made decision affecting this plan
# - Prior plan's output is input to this plan
#
# Independent plans need NO prior SUMMARY references.
# Do NOT reflexively chain: 02 refs 01, 03 refs 02...

@src/relevant/source.ts
</context>
```

**Bad pattern (creates false dependencies):**
```markdown
<context>
@.planning/phases/03-features/03-01-SUMMARY.md  # Just because it's earlier
@.planning/phases/03-features/03-02-SUMMARY.md  # Reflexive chaining
</context>
```

---

## Scope Guidance

**Plan sizing:**

- Size: references/quality-rules.md C1
- 2-3 tasks per plan
- ~50% context usage maximum
- Complex phases: Multiple focused plans, not one large plan
- A feature phase (references/feature-phase-shape.md): at most 3-4 plans (CORE, SURFACES, SHIP), up to about 6 tasks each, each task with its progress-card step

**When to split:**

- Different subsystems (auth vs API vs UI)
- >3 tasks (a feature plan: only past about 50% of one executor's context, or when two parts must run in different waves)
- Risk of context overflow
- TDD candidates - separate plans

**Vertical slices preferred:**

```
PREFER: Plan 01 = User (model + API + UI)
        Plan 02 = Product (model + API + UI)

AVOID:  Plan 01 = All models
        Plan 02 = All APIs
        Plan 03 = All UIs
```

---

## TDD Plans

TDD features get dedicated plans with `type: tdd`.

**Heuristic:** Can you write `expect(fn(input)).toBe(output)` before writing `fn`?
→ Yes: Create a TDD plan
→ No: Standard task in standard plan

See `./.claude/get-shit-done/references/tdd.md` for TDD plan structure.

---

## Task Types

| Type | Use For | Autonomy |
|------|---------|----------|
| `auto` | Everything Claude can do independently | Fully autonomous |
| `checkpoint:human-verify` | Visual/functional verification | Pauses, returns to orchestrator |
| `checkpoint:decision` | Implementation choices | Pauses, returns to orchestrator |
| `checkpoint:human-action` | Truly unavoidable manual steps (rare) | Pauses, returns to orchestrator |

**A `<verify>` that runs a suite** writes its output to `.deploy-temp/` and greps the counts; it never
prints the suite to the terminal (read-contract.md section 5). For example:
`npx vitest run --config vitest.config.ts src/lib --reporter=json --outputFile=.deploy-temp/03-01-lib.json`,
then `node -e` on `numFailedTests` / `numPassedTests`; other gates `> .deploy-temp/03-01-tsc.log 2>&1`, then grep.

**Checkpoint behavior** (execute-phase.md checkpoint_handling step 6):
- Plan runs until checkpoint
- Agent returns with checkpoint details + agent_id
- Orchestrator presents to user
- User responds
- A single-plan wave or a sequential run: the answer goes back by SendMessage to the agent_id only while the
  executor is warm (its last turn under 5 minutes ago) or as a small follow-up under about 150k inherited context
- Otherwise (a parallel wave, a cold or larger agent, a broken session): a fresh continuation that reads the
  plan's progress card, NN-PROGRESS.md

---

## Examples

**Autonomous parallel plan:**

```markdown
---
phase: 03-features
plan: 01
type: execute
wave: 1
depends_on: []
files_modified: [src/features/user/model.ts, src/features/user/api.ts, src/features/user/UserList.tsx]
autonomous: true
---

<objective>
Implement complete User feature as vertical slice.

Purpose: Self-contained user management that can run parallel to other features.
Output: User model, API endpoints, and UI components.
</objective>

<context>
@.planning/PROJECT.md
@.planning/workstreams/WS_ID/STATE.md
the phase's own entry in .planning/workstreams/WS_ID/ROADMAP.md (PHASE_ENTRY)
</context>

<tasks>
<task type="auto">
  <name>Task 1: Create User model</name>
  <files>src/features/user/model.ts</files>
  <action>Define User type with id, email, name, createdAt. Export TypeScript interface.</action>
  <verify>npx tsc --noEmit > .deploy-temp/03-01-tsc.log 2>&1 exits 0; grep -c "error TS" gives 0</verify>
  <done>User type exported and usable</done>
</task>

<task type="auto">
  <name>Task 2: Create User API endpoints</name>
  <files>src/features/user/api.ts</files>
  <action>GET /users (list), GET /users/:id (single), POST /users (create). Use User type from model.</action>
  <verify>curl tests pass for all endpoints</verify>
  <done>All CRUD operations work</done>
</task>
</tasks>

<verification>
- [ ] npm run build succeeds
- [ ] API endpoints respond correctly
</verification>

<success_criteria>
- All tasks completed
- User feature works end-to-end
</success_criteria>

<output>
After completion, create `.planning/phases/03-features/03-01-SUMMARY.md`
</output>
```

**Plan with checkpoint (non-autonomous):**

```markdown
---
phase: 03-features
plan: 03
type: execute
wave: 2
depends_on: ["03-01", "03-02"]
files_modified: [src/components/Dashboard.tsx]
autonomous: false
---

<objective>
Build dashboard with visual verification.

Purpose: Integrate user and product features into unified view.
Output: Working dashboard component.
</objective>

<execution_context>
@./.claude/get-shit-done/workflows/execute-plan.md
@./.claude/get-shit-done/templates/summary.md
@./.claude/get-shit-done/references/checkpoints.md
</execution_context>

<context>
@.planning/PROJECT.md
@.planning/workstreams/WS_ID/STATE.md
the phase's own entry in .planning/workstreams/WS_ID/ROADMAP.md (PHASE_ENTRY)
@.planning/phases/03-features/03-01-SUMMARY.md
@.planning/phases/03-features/03-02-SUMMARY.md
</context>

<tasks>
<task type="auto">
  <name>Task 1: Build Dashboard layout</name>
  <files>src/components/Dashboard.tsx</files>
  <action>Create responsive grid with UserList and ProductList components. Use Tailwind for styling.</action>
  <verify>npm run build succeeds</verify>
  <done>Dashboard renders without errors</done>
</task>

<!-- Checkpoint pattern: Claude starts server, user visits URL. See checkpoints.md for full patterns. -->
<task type="auto">
  <name>Start dev server</name>
  <action>Run `npm run dev` in background, wait for ready</action>
  <verify>curl localhost:3000 returns 200</verify>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <what-built>Dashboard - server at http://localhost:3000</what-built>
  <how-to-verify>Visit localhost:3000/dashboard. Check: desktop grid, mobile stack, no scroll issues.</how-to-verify>
  <resume-signal>Type "approved" or describe issues</resume-signal>
</task>
</tasks>

<verification>
- [ ] npm run build succeeds
- [ ] Visual verification passed
</verification>

<success_criteria>
- All tasks completed
- User approved visual layout
</success_criteria>

<output>
After completion, create `.planning/phases/03-features/03-03-SUMMARY.md`
</output>
```

---

## Anti-Patterns

**Bad: Reflexive dependency chaining**
```yaml
depends_on: ["03-01"]  # Just because 01 comes before 02
```

**Bad: Horizontal layer grouping**
```
Plan 01: All models
Plan 02: All APIs (depends on 01)
Plan 03: All UIs (depends on 02)
```

**Bad: Missing autonomy flag**
```yaml
# Has checkpoint but no autonomous: false
depends_on: []
files_modified: [...]
# autonomous: ???  <- Missing!
```

**Bad: Vague tasks**
```xml
<task type="auto">
  <name>Set up authentication</name>
  <action>Add auth to the app</action>
</task>
```

---

## Guidelines

- Always use XML structure for Claude parsing
- Include `wave`, `depends_on`, `files_modified`, `autonomous` in every plan
- Prefer vertical slices over horizontal layers
- Only reference prior SUMMARYs when genuinely needed
- Group checkpoints with related auto tasks in same plan
- 2-3 tasks per plan, ~50% context max (a feature phase: references/feature-phase-shape.md)
- Every new plan: the Assumptions section and a User sees: line (references/quality-rules.md, read by the planner); an AI-facing change also evals: and ## Evals (Q7); from acp.14 Test changes: and Live needs: (Q8, Q9)
- Context blocks name the stream digest and PHASE_ENTRY, never the whole STATE.md or ROADMAP.md
- A verify that runs a suite writes to .deploy-temp/ and greps the counts
- A behaviour-changing plan carries the delta, each line with its file and its test (read-contract.md section 7), and on a MODIFIED or REMOVED line its pins and old (section 9)
- Cite code as path:line ranges, never re-quote it

---

## User Setup (External Services)

When a plan introduces external services requiring human configuration, declare in frontmatter:

```yaml
user_setup:
  - service: stripe
    why: "Payment processing requires API keys"
    env_vars:
      - name: STRIPE_SECRET_KEY
        source: "Stripe Dashboard → Developers → API keys → Secret key"
      - name: STRIPE_WEBHOOK_SECRET
        source: "Stripe Dashboard → Developers → Webhooks → Signing secret"
    dashboard_config:
      - task: "Create webhook endpoint"
        location: "Stripe Dashboard → Developers → Webhooks → Add endpoint"
        details: "URL: https://[your-domain]/api/webhooks/stripe"
    local_dev:
      - "stripe listen --forward-to localhost:3000/api/webhooks/stripe"
```

**The automation-first rule:** `user_setup` contains ONLY what Claude literally cannot do:
- Account creation (requires human signup)
- Secret retrieval (requires dashboard access)
- Dashboard configuration (requires human in browser)

**NOT included:** Package installs, code changes, file creation, CLI commands Claude can run.

**Result:** Execute-plan generates `{phase}-USER-SETUP.md` with checklist for the user.

See `./.claude/get-shit-done/templates/user-setup.md` for full schema and examples

---

## Must-Haves (Goal-Backward Verification)

The `must_haves` field defines what must be TRUE for the phase goal to be achieved. Derived during planning, verified after execution.

**Structure:**

```yaml
must_haves:
  truths:
    - "User can see existing messages"
    - "User can send a message"
    - "Messages persist across refresh"
  artifacts:
    - path: "src/components/Chat.tsx"
      provides: "Message list rendering"
      min_lines: 30
    - path: "src/app/api/chat/route.ts"
      provides: "Message CRUD operations"
      exports: ["GET", "POST"]
    - path: "prisma/schema.prisma"
      provides: "Message model"
      contains: "model Message"
  key_links:
    - from: "src/components/Chat.tsx"
      to: "/api/chat"
      via: "fetch in useEffect"
      pattern: "fetch.*api/chat"
    - from: "src/app/api/chat/route.ts"
      to: "prisma.message"
      via: "database query"
      pattern: "prisma\\.message\\.(find|create)"
```

**Field descriptions:**

| Field | Purpose |
|-------|---------|
| `truths` | Observable behaviors from user perspective. Each must be testable. |
| `artifacts` | Files that must exist with real implementation. |
| `artifacts[].path` | File path relative to project root. |
| `artifacts[].provides` | What this artifact delivers. |
| `artifacts[].min_lines` | Optional. Minimum lines to be considered substantive. |
| `artifacts[].exports` | Optional. Expected exports to verify. |
| `artifacts[].contains` | Optional. Pattern that must exist in file. |
| `key_links` | Critical connections between artifacts. |
| `key_links[].from` | Source artifact. |
| `key_links[].to` | Target artifact or endpoint. |
| `key_links[].via` | How they connect (description). |
| `key_links[].pattern` | Optional. Regex to verify connection exists. |

**Why this matters:**

Task completion ≠ Goal achievement. A task "create chat component" can complete by creating a placeholder. The `must_haves` field captures what must actually work, enabling verification to catch gaps before they compound.

**Verification flow:**

1. Plan-phase derives must_haves from phase goal (goal-backward)
2. Must_haves written to PLAN.md frontmatter
3. Execute-phase runs all plans
4. Verification subagent checks must_haves against codebase
5. Gaps found → fix plans created → execute → re-verify
6. All must_haves pass → phase complete

See `./.claude/get-shit-done/workflows/verify-phase.md` for verification logic.
