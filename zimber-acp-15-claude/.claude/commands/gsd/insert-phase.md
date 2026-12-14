---
name: gsd:insert-phase
description: Insert urgent work as decimal phase (e.g., 72.1) between existing phases
argument-hint: <after> <description>
allowed-tools:
  - Read
  - Write
  - Bash
---

<objective>
Insert a decimal phase for urgent work discovered mid-milestone that must be completed between existing integer phases.

Uses decimal numbering (72.1, 72.2, etc.) to preserve the logical sequence of planned phases while accommodating urgent insertions.

Purpose: Handle urgent work discovered during execution without renumbering entire roadmap.
</objective>

<execution_context>
@.planning/ROADMAP.md
@.planning/STATE.md
</execution_context>

<process>

<step name="parse_arguments">
Parse the command arguments:
- First argument: integer phase number to insert after
- Remaining arguments: phase description

Example: `/gsd:insert-phase 72 Fix critical auth bug`
→ after = 72
→ description = "Fix critical auth bug"

Validation:

```bash
if [ $# -lt 2 ]; then
  echo "ERROR: Both phase number and description required"
  echo "Usage: /gsd:insert-phase <after> <description>"
  echo "Example: /gsd:insert-phase 72 Fix critical auth bug"
  exit 1
fi
```

Parse first argument as integer:

```bash
after_phase=$1
shift
description="$*"

# Validate after_phase is an integer
if ! [[ "$after_phase" =~ ^[0-9]+$ ]]; then
  echo "ERROR: Phase number must be an integer"
  exit 1
fi
```

</step>

<step name="load_workstream">
Load the workstream with the target phase (read contract: `.claude/get-shit-done/references/read-contract.md`).
The index includes above are at most 40 and 80 lines; the phase entries live in the stream roadmap:

```bash
PHASE="$after_phase"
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

```bash
ROADMAP="$WS_DIR/ROADMAP.md"
```
</step>

<step name="verify_target_phase">
Verify that the target phase exists in the stream roadmap:

1. PHASE_ENTRY is non-empty (its heading reads `## 📋 PHASE {after_phase} — TITLE`; there are no `Phase N:` headings)
2. If not found:

   ```
   ERROR: Phase {after_phase} not found in roadmap
   Available phases: [list phase numbers]
   ```

   Exit. (Available phases: `grep '^## ' "$WS_DIR/ROADMAP.md"`.)

3. Verify phase is live in this stream (its heading is not ✅ and it is not in a milestone file)
   </step>

<step name="find_existing_decimals">
Find existing decimal phases after the target phase:

1. Search for all `PHASE {after_phase}.N` headings in `$WS_DIR/ROADMAP.md`, and for existing
   `.planning/phases/{after_phase}.N-*` directories (another stream may own a decimal of the same phase)
2. Extract decimal suffixes (e.g., for Phase 72: find 72.1, 72.2, 72.3)
3. Find the highest decimal suffix
4. Calculate next decimal: max + 1

Examples:

- Phase 72 with no decimals → next is 72.1
- Phase 72 with 72.1 → next is 72.2
- Phase 72 with 72.1, 72.2 → next is 72.3

Store as: `decimal_phase="$(printf "%02d" $after_phase).${next_decimal}"`
</step>

<step name="generate_slug">
Convert the phase description to a kebab-case slug:

```bash
slug=$(echo "$description" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g' | sed 's/--*/-/g' | sed 's/^-//;s/-$//')
```

Phase directory name: `{decimal-phase}-{slug}`
Example: `06.1-fix-critical-auth-bug` (phase 6 insertion)
</step>

<step name="create_phase_directory">
Create the phase directory structure:

```bash
phase_dir=".planning/phases/${decimal_phase}-${slug}"
mkdir -p "$phase_dir"
```

Confirm: "Created directory: $phase_dir"
</step>

<step name="update_roadmap">
Insert the new phase entry into the stream roadmap, `$WS_DIR/ROADMAP.md` (never `.planning/ROADMAP.md`):

1. Find insertion point: immediately above Phase {after_phase}'s heading (the stream roadmap is newest
   first: 188.1 sits above 188), below any higher decimal of the same phase
2. Insert new phase heading with (INSERTED) marker:

   ```
   ## 📋 PHASE {decimal_phase} — {DESCRIPTION} (INSERTED)

   **Goal:** [Urgent work - to be planned]
   **Depends on:** Phase {after_phase}
   **Plans:** 0 plans

   Plans:
   - [ ] TBD (run /gsd:plan-phase {decimal_phase} to break down)

   **Details:**
   [To be added during planning]
   ```

3. Add {decimal_phase} to the `phases:` list in the frontmatter of `$WS_DIR/ROADMAP.md` and of `$WS_DIR/STATE.md`
4. Write updated roadmap back to file (cap: 200 lines / 24000 bytes)

The "(INSERTED)" marker helps identify decimal phases as urgent insertions.

Preserve all other content exactly (formatting, spacing, other phases).
</step>

<step name="update_project_state">
Update the digest, `$WS_DIR/STATE.md`, to reflect the inserted phase (never append to either index):

1. Under `## Now` add one line:
   ```
   - Phase {decimal_phase} inserted after Phase {after_phase}: {description} (URGENT)
   ```
2. The index's `## Next free phase number` (`.planning/STATE.md`, and `.planning/ROADMAP.md` when it
   has one) stays as it is: a decimal consumes no integer. Confirm it is above {after_phase}.

Add note about insertion reason if appropriate (one line; the digest is capped at 100 lines).
</step>

<step name="completion">
Present completion summary:

```
Phase {decimal_phase} inserted after Phase {after_phase}:
- Description: {description}
- Directory: .planning/phases/{decimal-phase}-{slug}/
- Status: Not planned yet
- Marker: (INSERTED) - indicates urgent work

Roadmap updated: $WS_DIR/ROADMAP.md
Digest updated: $WS_DIR/STATE.md

---

## ▶ Next Up

**Phase {decimal_phase}: {description}** — urgent insertion

`/gsd:plan-phase {decimal_phase}`

<sub>`/clear` first → fresh context window</sub>

---

**Also available:**
- Review insertion impact: Check if Phase {next_integer} dependencies still make sense
- Review roadmap

---
```
</step>

</process>

<anti_patterns>

- Don't use this for planned work at end of milestone (use /gsd:add-phase)
- Don't insert before Phase 1 (decimal 0.1 makes no sense)
- Don't renumber existing phases
- Don't modify the target phase content
- Don't create plans yet (that's /gsd:plan-phase)
- Don't commit changes (user decides when to commit)
  </anti_patterns>

<success_criteria>
Phase insertion is complete when:

- [ ] Phase directory created: `.planning/phases/{N.M}-{slug}/`
- [ ] The stream roadmap updated with new phase entry (includes "(INSERTED)" marker)
- [ ] Phase inserted in correct position (above the target phase's heading, newest first)
- [ ] The digest's Now notes the insertion; the index's next free phase number checked, not bumped
- [ ] Decimal number calculated correctly (based on existing decimals)
- [ ] User informed of next steps and dependency implications
      </success_criteria>
