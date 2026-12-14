# Failures register template (GSD-ACP acp.12, quality-rules Q2 and Q3)

<!-- The project file .planning/FAILURES.md: created from the block below at the first failed acceptance check. One row per
     failed acceptance check, appended at the end, never edited or removed (SHARED-APPEND: every lane appends; a merge keeps
     both sides' rows). The lint reads it: follows_failure: lists every row's pack of a listed pack's criterion, and two rows
     with the same criterion (the whole register counts) need new_approach:.
     Columns: date YYYY-MM-DD of the check; plan the plan id whose result was checked; criterion a short stable name, the same
     words each time the same criterion fails (copy them from the earlier row: the lint ignores only case and spacing); approach the
     mechanism tried, short (other values of the same mechanism are the same approach); pack the pack
     directory, .planning/evidence/<YYYY-MM-DD>-<plan-id>-<criterion-slug>, no trailing slash; result FAIL, or FAIL with the
     score. No pipe characters inside a cell. -->

```markdown
# Failures register

One row per failed acceptance check; append only (quality-rules Q2, Q3; template `.claude/get-shit-done/templates/failures-register.md`).

| date | plan | criterion | approach | pack | result |
|---|---|---|---|---|---|
```
