# Workstream Digest Template (GSD-ACP)

Template for `.planning/workstreams/WS_ID/STATE.md`, one stream's live state. At most
**100 lines / 12000 bytes** (`check-sizes.mjs`, cap DIGEST). The executor inlines it whole, so every
line costs every spawn. Read contract: `.claude/get-shit-done/references/read-contract.md`.

The budgets in the comments sum to 100 lines, each counting its heading and blank lines:
frontmatter 9, Now 8, Recent plans 40, Earlier 8, Owner decisions open 8, Spend 5,
Rules in force 12, Deliberately dirty 5, Session continuity 5.

---

## File Template

```markdown
---
workstream: dev            # frontmatter budget 9 lines
branch: dev
worktree: <REPO>
roadmap: .planning/workstreams/dev/ROADMAP.md
phases: [185, 186, 187, 188, 188.1, 189]
memory_dir: <HOME>\.claude\projects\<PROJECT_SLUG>\memory
updated: YYYY-MM-DD
---

## Now <!-- 8 lines -->
- Phase 189, plan 189-02 next; status: executing wave 2.
- Last activity: YYYY-MM-DD, 189-01 done (hash).
- Next: [the one next action].
- Running agents: none. Dev server: none. Inngest app owner: this session / none.

## Recent plans <!-- 40 lines: newest first, last 5 plans, at most 8 lines each -->
- **189-01** YYYY-MM-DD (hash..hash): [substantive one-liner].
  - Gates: [gate result, one line]. Deviations: [count, or none].
  - Handed forward: [one line]. Summary: `.planning/phases/189-x/189-01-SUMMARY.md`.

## Earlier <!-- 8 lines: one line per older plan; a full list collapses to a range line -->
- 187-36 YYYY-MM-DD: [one line] (`187-36-SUMMARY.md`).
- 187-01..187-35: see `.planning/phases/187-x/` (collapsed YYYY-MM-DD).

## Owner decisions open <!-- 8 lines: pointers, not narrative -->
- [decision needed] (where it is argued: path#heading).

## Spend <!-- 5 lines -->
- Phase total $X.XX of a $Y ceiling; last paid action YYYY-MM-DD (what).

## Rules in force <!-- 12 lines: this stream's rules; shared rules live in the index -->
- [rule] (why, pointer).

## Deliberately dirty, do not commit <!-- 5 lines -->
- `path/to/file` (why it is dirty, who owns it).

## Session continuity <!-- 5 lines: the last session only -->
- Last session YYYY-MM-DD HH:MM; stopped at [point]; resume file: [path or None].
```

---

## Rules

- **`branch:`** is read by `load_workstream` (read-contract.md section 2): it must equal the
  checked-out branch unless `.planning/config.json` carries a `"workstream"` override.
- **Compression, at every close:** the executor adds its Digest block (from its SUMMARY, at most
  8 lines) at the top of "Recent plans". The sixth-newest block collapses to one line at the top of
  "Earlier". When "Earlier" is over budget, its oldest lines collapse to one range line pointing at
  the phase directory. Then `node scripts/framework/check-sizes.mjs --digest WS_ID` must exit 0
  before the commit; if it does not, compress again. Never raise the cap.
- **Pointers, not copies:** a decision, a rule or an incident gets one line and a path. The full
  text lives in the SUMMARY, the phase CONTEXT, the KB or the archive.
- **Owned per stream:** only this stream writes this file. Another session reads it only when it
  names it by path.
