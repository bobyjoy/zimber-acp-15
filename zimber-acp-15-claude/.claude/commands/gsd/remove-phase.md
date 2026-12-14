---
name: gsd:remove-phase
description: Remove a future phase from roadmap and renumber subsequent phases
argument-hint: <phase-number>
allowed-tools:
  - Read
  - Write
  - Bash
  - Glob
---

<objective>
Remove an unstarted future phase from the roadmap and renumber all subsequent phases to maintain a clean, linear sequence.

Purpose: Clean removal of work you've decided not to do, without polluting context with cancelled/deferred markers.
Output: Phase deleted, all subsequent phases renumbered, git commit as historical record.
</objective>

<execution_context>
@.planning/ROADMAP.md
@.planning/STATE.md
</execution_context>

<process>

<step name="parse_arguments">
Parse the command arguments:
- Argument is the phase number to remove (integer or decimal)
- Example: `/gsd:remove-phase 17` → phase = 17
- Example: `/gsd:remove-phase 16.1` → phase = 16.1

If no argument provided:

```
ERROR: Phase number required
Usage: /gsd:remove-phase <phase-number>
Example: /gsd:remove-phase 17
```

Exit.
</step>

<step name="load_state">
Load project state: the two indexes are already included (at most 40 and 80 lines); load the
workstream with the target phase (read contract: `.claude/get-shit-done/references/read-contract.md`):

```bash
PHASE="{target}"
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

Parse the current phase number from the index row for WS_ID (its "current phase" column) and the
digest's `## Now`.
</step>

<step name="validate_phase_exists">
Verify the target phase exists in the stream roadmap, `$WS_DIR/ROADMAP.md`:

1. PHASE_ENTRY is non-empty (heading `## 📋 PHASE {target} — TITLE`; there are no `Phase N:` headings)
2. If not found:

   ```
   ERROR: Phase {target} not found in roadmap
   Available phases: [list phase numbers]
   ```

   Exit. (Available phases: `grep '^## ' "$WS_DIR/ROADMAP.md"`.)
</step>

<step name="validate_future_phase">
Verify the phase is a future phase (not started):

1. Compare target phase to the current phase from the index row and the digest
2. Target must be > current phase number

If target <= current phase:

```
ERROR: Cannot remove Phase {target}

Only future phases can be removed:
- Current phase: {current}
- Phase {target} is current or completed

To abandon current work, use /gsd:pause-work instead.
```

Exit.

3. Check for SUMMARY.md files in phase directory:

```bash
ls .planning/phases/{target}-*/*-SUMMARY.md 2>/dev/null
```

If any SUMMARY.md files exist:

```
ERROR: Phase {target} has completed work

Found executed plans:
- {list of SUMMARY.md files}

Cannot remove phases with completed work.
```

Exit.
</step>

<step name="gather_phase_info">
Collect information about the phase being removed:

1. Extract phase name from the PHASE_ENTRY heading: `## 📋 PHASE {target} — {NAME}`
2. Find phase directory: `.planning/phases/{target}-{slug}/`
3. Find all subsequent phases (integer and decimal) that need renumbering, in this stream's roadmap
4. Phase numbers are shared by every workstream: if a subsequent number belongs to another
   workstream (its heading is not in `$WS_DIR/ROADMAP.md`, or its directory is another stream's),
   stop and ask before renumbering anything

**Subsequent phase detection:**

For integer phase removal (e.g., 17):
- Find all phases > 17 (integers: 18, 19, 20...)
- Find all decimal phases >= 17.0 and < 18.0 (17.1, 17.2...) → these become 16.x
- Find all decimal phases for subsequent integers (18.1, 19.1...) → renumber with their parent

For decimal phase removal (e.g., 17.1):
- Find all decimal phases > 17.1 and < 18 (17.2, 17.3...) → renumber down
- Integer phases unchanged

List all phases that will be renumbered.
</step>

<step name="confirm_removal">
Present removal summary and confirm:

```
Removing Phase {target}: {Name}

This will:
- Delete: .planning/phases/{target}-{slug}/
- Renumber {N} subsequent phases:
  - Phase 18 → Phase 17
  - Phase 18.1 → Phase 17.1
  - Phase 19 → Phase 18
  [etc.]

Proceed? (y/n)
```

Wait for confirmation.
</step>

<step name="delete_phase_directory">
Delete the target phase directory if it exists:

```bash
if [ -d ".planning/phases/{target}-{slug}" ]; then
  rm -rf ".planning/phases/{target}-{slug}"
  echo "Deleted: .planning/phases/{target}-{slug}/"
fi
```

If directory doesn't exist, note: "No directory to delete (phase not yet created)"
</step>

<step name="renumber_directories">
Rename all subsequent phase directories:

For each phase directory that needs renumbering (in reverse order to avoid conflicts):

```bash
# Example: renaming 18-dashboard to 17-dashboard
mv ".planning/phases/18-dashboard" ".planning/phases/17-dashboard"
```

Process in descending order (20→19, then 19→18, then 18→17) to avoid overwriting.

Also rename decimal phase directories:
- `17.1-fix-bug` → `16.1-fix-bug` (if removing integer 17)
- `17.2-hotfix` → `17.1-hotfix` (if removing decimal 17.1)
</step>

<step name="rename_files_in_directories">
Rename plan files inside renumbered directories:

For each renumbered directory, rename files that contain the phase number:

```bash
# Inside 17-dashboard (was 18-dashboard):
mv "18-01-PLAN.md" "17-01-PLAN.md"
mv "18-02-PLAN.md" "17-02-PLAN.md"
mv "18-01-SUMMARY.md" "17-01-SUMMARY.md"  # if exists
# etc.
```

Also handle CONTEXT.md and DISCOVERY.md (these don't have phase prefixes, so no rename needed).
</step>

<step name="update_roadmap">
Update the stream roadmap, `$WS_DIR/ROADMAP.md` (never `.planning/ROADMAP.md`, the milestone index):

1. **Remove the phase section entirely:**
   - Delete from `## 📋 PHASE {target} — ` to the next `## ` heading (or file end)
   - Remove {target} from the `phases:` list in the frontmatter

2. **Remove from phase list:**
   - Delete line `- [ ] **Phase {target}: {Name}**` or similar

3. **Remove from Progress table:**
   - Delete the row for Phase {target}

4. **Renumber all subsequent phases:**
   - `## 📋 PHASE 18 — ` → `## 📋 PHASE 17 — `
   - `- [ ] **Phase 18:` → `- [ ] **Phase 17:`
   - Table rows: `| 18. Dashboard |` → `| 17. Dashboard |`
   - Plan references: `18-01:` → `17-01:`

5. **Update dependency references:**
   - `**Depends on:** Phase 18` → `**Depends on:** Phase 17`
   - For the phase that depended on the removed phase:
     - `**Depends on:** Phase 17` (removed) → `**Depends on:** Phase 16`

6. **Renumber decimal phases:**
   - `## 📋 PHASE 17.1 — ` → `## 📋 PHASE 16.1 — ` (if integer 17 removed)
   - Update all references consistently

Write updated `$WS_DIR/ROADMAP.md`.
</step>

<step name="update_state">
Update the digest, `$WS_DIR/STATE.md`, and the index (never append to either index):

1. **Update the digest's phase list:**
   - its frontmatter `phases:` list, renumbered like the roadmap
   - `## Now` only if it names a renumbered phase

2. **The index:** if the removed phase was the highest integer, lower `## Next free phase number`
   in `.planning/STATE.md` (and `.planning/ROADMAP.md`) by one; update the WS_ID row's current
   phase only if it changed

Do NOT add a "Roadmap Evolution" note - the git commit is the record.

Write the updated files.
</step>

<step name="update_file_contents">
Search for and update phase references inside plan files:

```bash
# Find files that reference the old phase numbers
grep -r "Phase 18" .planning/phases/17-*/ 2>/dev/null
grep -r "Phase 19" .planning/phases/18-*/ 2>/dev/null
# etc.
```

Update any internal references to reflect new numbering.
</step>

<step name="commit">
Stage and commit the removal:

**Check planning config:**

```bash
COMMIT_PLANNING_DOCS=$(cat .planning/config.json 2>/dev/null | grep -o '"commit_docs"[[:space:]]*:[[:space:]]*[^,}]*' | grep -o 'true\|false' || echo "true")
git check-ignore -q .planning 2>/dev/null && COMMIT_PLANNING_DOCS=false
```

**If `COMMIT_PLANNING_DOCS=false`:** Skip git operations

**If `COMMIT_PLANNING_DOCS=true` (default):**

Stage by explicit path, never `git add .planning/`, `.` or `-A` (another session's files may be dirty
in the same checkout). Directory deletes and renames go through git so they stage themselves:

```bash
git rm -r -q -- ".planning/phases/{target}-{slug}"          # if it was tracked
git mv ".planning/phases/18-dashboard" ".planning/phases/17-dashboard"   # each renumbered directory and file
git add -- "$WS_DIR/ROADMAP.md" "$WS_DIR/STATE.md"
git add -- .planning/STATE.md .planning/ROADMAP.md          # only if the next free number changed
git commit -m "chore: remove phase {target} ({original-phase-name})" -- {every path above}
```

The commit message preserves the historical record of what was removed.
</step>

<step name="completion">
Present completion summary:

```
Phase {target} ({original-name}) removed.

Changes:
- Deleted: .planning/phases/{target}-{slug}/
- Renumbered: Phases {first-renumbered}-{last-old} → {first-renumbered-1}-{last-new}
- Updated: $WS_DIR/ROADMAP.md, $WS_DIR/STATE.md (and the index's next free number, if lowered)
- Committed: chore: remove phase {target} ({original-name})

Current roadmap: {total-remaining} phases
Current position: Phase {current} of {new-total}

---

## What's Next

Would you like to:
- `/gsd:progress` — see updated roadmap status
- Continue with current phase
- Review roadmap

---
```
</step>

</process>

<anti_patterns>

- Don't remove completed phases (have SUMMARY.md files)
- Don't remove current or past phases
- Don't leave gaps in numbering - always renumber
- Don't add "removed phase" notes to the digest or the index - git commit is the record
- Don't ask about each decimal phase - just renumber them
- Don't modify completed phase directories
</anti_patterns>

<edge_cases>

**Removing a decimal phase (e.g., 17.1):**
- Only affects other decimals in same series (17.2 → 17.1, 17.3 → 17.2)
- Integer phases unchanged
- Simpler operation

**No subsequent phases to renumber:**
- Removing the last phase (e.g., Phase 20 when that's the end)
- Just delete and update `$WS_DIR/ROADMAP.md`, no renumbering needed

**Phase directory doesn't exist:**
- Phase may be in the stream roadmap but directory not created yet
- Skip directory deletion, proceed with `$WS_DIR/ROADMAP.md` updates

**Decimal phases under removed integer:**
- Removing Phase 17 when 17.1, 17.2 exist
- 17.1 → 16.1, 17.2 → 16.2
- They maintain their position in execution order (after current last integer)

</edge_cases>

<success_criteria>
Phase removal is complete when:

- [ ] Target phase validated as future/unstarted
- [ ] Phase directory deleted (if existed)
- [ ] All subsequent phase directories renumbered
- [ ] Files inside directories renamed ({old}-01-PLAN.md → {new}-01-PLAN.md)
- [ ] `$WS_DIR/ROADMAP.md` updated (section removed, all references renumbered)
- [ ] The digest's phase list updated; the index's next free number lowered only if the highest phase went
- [ ] Dependency references updated in subsequent phases
- [ ] Changes committed with descriptive message
- [ ] No gaps in phase numbering
- [ ] User informed of changes
</success_criteria>
