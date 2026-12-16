# Test rules

<a id="correct-tests"></a>

## A test must be right the first time

Standing rule since 16 December 2026, after missed consumers and unchecked text edits broke shared tests across lanes and
every lane repeated the same diagnosis. Apply these rules to every change. In the source project this section lives in the
Codex guide (`ACP-FOR-CODEX.md#correct-tests`, not included); the cards link here instead.

1. Before committing a new or changed test, run it against real code. Confirm the intended failure before the fix and a pass after it. Run its whole original group too. A single case can miss interactions and shared setup failures.
2. When a contract changes, search for every consumer of the field, signature or import. Update all affected mocks, fixtures and guard lists in the same commit. Use actual columns and return shapes so stale doubles cannot mask integration failures.
3. Before every dev commit, identify and run each original test group that reads a changed path, including docs and the knowledge base. Check direct file reads, scans and guards as well as imports. A text edit can break a check without changing executable code.
4. Derive guard lists and counts from authoritative sources where possible. Keep independent expectations and negative tests for unexpected entries. Literal counts drift with valid edits, and comparing a scan with itself cannot detect a regression.
5. Measure under normal parallel load before setting timeouts. Cache broad source scans per input set. Repeating thousands of reads per case consumes shared capacity and causes intermittent failures.
6. Trace the real app code path before writing screen assertions. Dry-run early to catch wrong selectors, routes or timing before an expensive walk.
7. Keep dev green. The author fixes any new dev failure immediately; otherwise it becomes the coordinator's next task. "Matches dev" is a temporary diagnosis. Never park it in a to-do and make every lane repeat the investigation. Repair once, verify the affected groups and refresh shared controls once on the final revision. Keep genuine pricing issues visible under step 8.
   One exactly identified failure that is already parked (for example a pricing test kept red until step 8) may skip a new stop, but only when the complete guarded result (counts, failing file, assertion and line, report and gate receipt) matches the recorded dev control. Remove that exception as soon as the test passes. The source project's check for its one parked failure is project-specific and not included.
8. Plan test changes before coding. Overlooked consumers can break shared tests and force every lane to repeat the diagnosis. In every plan, name the behavior tests whose expectations should change, the list and count guards to revise and the shared fake or fixture shapes to update. The executor compares that list with the actual diff and the first focused failures. Record any unexpected break caused by the change as a planning miss on the progress card and fix it in the same task. Update affected consumers in the same commit as the contract. Preserve expectations for unchanged behavior.
