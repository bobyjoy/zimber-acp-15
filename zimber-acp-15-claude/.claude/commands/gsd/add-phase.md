---
name: gsd:add-phase
description: Add phase to end of current milestone in roadmap
argument-hint: <description>
allowed-tools:
  - Read
  - Write
  - Bash
---

<objective>
Add a new integer phase to the end of the current milestone in the roadmap.

This command appends sequential phases to the current milestone's phase list, automatically calculating the next phase number based on existing phases.

Purpose: Add planned work discovered during execution that belongs at the end of current milestone.
</objective>

<execution_context>
@.planning/ROADMAP.md
@.planning/STATE.md
</execution_context>

<process>

<step name="parse_arguments">
Parse the command arguments:
- All arguments become the phase description
- Example: `/gsd:add-phase Add authentication` → description = "Add authentication"
- Example: `/gsd:add-phase Fix critical performance issues` → description = "Fix critical performance issues"

If no arguments provided:

```
ERROR: Phase description required
Usage: /gsd:add-phase <description>
Example: /gsd:add-phase Add authentication system
```

Exit.
</step>

<step name="load_workstream">
Load the workstream (read contract: `.claude/get-shit-done/references/read-contract.md`). This command
takes no phase argument, so the block's last line (the phase entry) is omitted:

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
</step>

<step name="load_roadmap">
Load the stream roadmap (`.planning/ROADMAP.md` is the milestone index; the index includes above are
at most 80 and 40 lines):

```bash
ROADMAP="$WS_DIR/ROADMAP.md"
if [ ! -f "$ROADMAP" ]; then
  echo "ERROR: No stream roadmap ($ROADMAP): see .planning/FRAMEWORK.md"
  exit 1
fi
grep -n '^## ' "$ROADMAP"
```

The stream roadmap holds one H2 per live phase, newest first:

```
## 📋 PHASE 189 — THE PROJECT FRAMEWORK
## 🔒 PHASE 188.1 — CHAT EVERYWHERE, THE FULL VERSION
## ✅ PHASE 186 — CHAT WITH AI
```

</step>

<step name="calculate_next_phase">
Take the next phase number from the index, not from the stream roadmap: phase numbers are shared by
every workstream, so the stream's own headings cannot see another stream's phases.

```bash
next_phase=$(grep -m1 '^## Next free phase number:' .planning/STATE.md | grep -oE '[0-9]+$')
```

Example: the index says 190 → the new phase is 190, and the index then says 191.

Format as two-digit: `printf "%02d" $next_phase`
</step>

<step name="generate_slug">
Convert the phase description to a kebab-case slug:

```bash
# Example transformation:
# "Add authentication" → "add-authentication"
# "Fix critical performance issues" → "fix-critical-performance-issues"

slug=$(echo "$description" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g' | sed 's/--*/-/g' | sed 's/^-//;s/-$//')
```

Phase directory name: `{two-digit-phase}-{slug}`
Example: `07-add-authentication`
</step>

<step name="create_phase_directory">
Create the phase directory structure:

```bash
phase_dir=".planning/phases/${phase_num}-${slug}"
mkdir -p "$phase_dir"
```

Confirm: "Created directory: $phase_dir"
</step>

<step name="update_roadmap">
Add the new phase entry to the stream roadmap, `$WS_DIR/ROADMAP.md` (never `.planning/ROADMAP.md`):

1. Find the insertion point: above the first `## ` heading (the stream roadmap is newest first)
2. Insert new phase heading:

   ```
   ## 📋 PHASE {N} — {DESCRIPTION}

   **Goal:** [To be planned]
   **Depends on:** Phase {previous phase of this stream}
   **Plans:** 0 plans

   Plans:
   - [ ] TBD (run /gsd:plan-phase {N} to break down)

   **Details:**
   [To be added during planning]
   ```

3. Add {N} to the `phases:` list in the frontmatter of `$WS_DIR/ROADMAP.md` and of `$WS_DIR/STATE.md`
4. Write updated roadmap back to file (cap: 200 lines / 24000 bytes)

Preserve all other content exactly (formatting, spacing, other phases).
</step>

<step name="update_project_state">
Update the index and the digest to reflect the new phase (never append to either index):

1. In `.planning/STATE.md`, bump the line `## Next free phase number: {N}` to `{N+1}`; the same
   line in `.planning/ROADMAP.md`, when it has one
2. In the digest, `$WS_DIR/STATE.md`, add one line under `## Now` only if the new phase changes
   what is next: `- Phase {N} added: {description}`
</step>

<step name="completion">
Present completion summary:

```
Phase {N} added to current milestone:
- Description: {description}
- Directory: .planning/phases/{phase-num}-{slug}/
- Status: Not planned yet

Roadmap updated: $WS_DIR/ROADMAP.md
Index updated: .planning/STATE.md (next free phase number {N+1})

---

## ▶ Next Up

**Phase {N}: {description}**

`/gsd:plan-phase {N}`

<sub>`/clear` first → fresh context window</sub>

---

**Also available:**
- `/gsd:add-phase <description>` — add another phase
- Review roadmap

---
```
</step>

</process>

<anti_patterns>

- Don't modify phases outside current milestone
- Don't renumber existing phases
- Don't use decimal numbering (that's /gsd:insert-phase)
- Don't create plans yet (that's /gsd:plan-phase)
- Don't commit changes (user decides when to commit)
  </anti_patterns>

<success_criteria>
Phase addition is complete when:

- [ ] Phase directory created: `.planning/phases/{NN}-{slug}/`
- [ ] The stream roadmap (`$WS_DIR/ROADMAP.md`) updated with the new phase entry
- [ ] The index's next free phase number bumped; the digest's frontmatter lists the phase
- [ ] New phase appears at the top of the stream roadmap
- [ ] Next phase number taken from the index (shared by every workstream)
- [ ] User informed of next steps
      </success_criteria>
