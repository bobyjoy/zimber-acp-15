# State Index Template (GSD-ACP)

Template for `.planning/STATE.md` once a tree has adopted workstreams. It is an index, not a
state file: at most **40 lines / 4000 bytes** (`check-sizes.mjs`, cap INDEX). Each stream's live
state is its digest (`templates/workstream-state.md`). Read contract:
`.claude/get-shit-done/references/read-contract.md`.

---

## File Template

```markdown
# Project State (index)

> Index of workstreams; 40 lines / 4000 bytes. Newest archive: `.planning/archived/STATE-YYYY-MM-DD-WS_ID.md`.
> Live state is in each stream's digest. Read contract: `.claude/get-shit-done/references/read-contract.md`.

## Workstreams

| id | branch | worktree | digest | roadmap | current phase | last activity |
|----|--------|----------|--------|---------|---------------|---------------|
| dev | dev | <REPO> | `.planning/workstreams/dev/STATE.md` | `.planning/workstreams/dev/ROADMAP.md` | 189 | YYYY-MM-DD 189-01 done |
| other-feature | other-feature | C:\other-worktree | not adopted yet: see FRAMEWORK.md | not adopted yet: see FRAMEWORK.md | 182 | YYYY-MM-DD subject |

## Shared rules

- Commit by explicit path only: git add -- FILE; git commit -m MSG -- FILE. Never git add . or -A.
- Never git stash in a shared checkout.
- Never start a second executor in another session's tree.
- Push policy: `.planning/CONSTRAINTS.md`.
- Framework: GSD-ACP vN; adoption and upgrades: `.planning/FRAMEWORK.md`.

## Next free phase number: N
```

---

## Rules

- **Shared rules:** at most 8 bullets, only rules every stream obeys. A stream's own rules live in
  its digest's "Rules in force".
- **Rows:** one per workstream. A stream adds its own row when it adopts. At a merge, take dev's
  file and re-add your row; never hand-merge two index files line by line.
- **Next free phase number:** the one number every stream reads before it creates a phase; the
  stream that takes it bumps it in the same commit as its ROADMAP entry.
- **Not here:** positions, decisions, plan blocks, spend. Those are in the digest.
