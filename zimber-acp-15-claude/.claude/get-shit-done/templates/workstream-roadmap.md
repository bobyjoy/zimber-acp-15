# Workstream Roadmap Template (GSD-ACP)

Template for `.planning/workstreams/WS_ID/ROADMAP.md`, the live phases of one stream. At most
**200 lines / 24000 bytes** (`check-sizes.mjs`, cap STREAM_ROADMAP). Commands never read it whole:
they cut `PHASE_ENTRY`, the one H2 of the phase at hand (read-contract.md section 2), so each entry
must be a single H2 whose heading carries "PHASE N".

The first version of this file is written by `node scripts/framework/split-roadmap.mjs` from the
pre-workstream ROADMAP.md, then hand-finished to fit the cap.

---

## File Template

```markdown
---
workstream: dev
branch: dev
phases: [185, 186, 187, 188, 188.1, 189]
archived_from: .planning/archived/ROADMAP-YYYY-MM-DD-dev-pre-workstreams.md
---

## 📋 PHASE 189 — THE PROJECT FRAMEWORK (the owner's go, YYYY-MM-DD)

**Goal:** [one to three lines: the observable outcome].
**Depends on:** [phase or pause]. Context: `.planning/phases/189-x/189-CONTEXT.md`.

**Plans:** 4 plans, 4 waves.
- [x] 189-01..189-02 — [what the finished range delivered, one line] (done YYYY-MM-DD)
- [ ] 189-03-PLAN.md — [one line] (wave 3)
- [ ] 189-04-PLAN.md — [one line] (wave 4)

**Status:** executing; 2 of 4 plans done.

## ✅ PHASE 186 — CHAT WITH AI (complete, merged YYYY-MM-DD)

**Goal:** [one line]. Record: `.planning/phases/186-x/` and its SUMMARY files.
**Status:** complete; moves to `.planning/milestones/` at the milestone close.
```

---

## Rules

- **Heading form:** the project's own, "## 📋 PHASE N — TITLE" (✅ complete, 📋 planned or
  executing, 🔒 gated). The number must follow "PHASE " so the `PHASE_ENTRY` awk finds it; a
  decimal phase is "PHASE 188.1".
- **Each entry:** Goal, Depends on, the Plans checklist, Status. Narrative belongs in the phase's
  CONTEXT or RESEARCH, referenced by path.
- **Finished ranges collapse:** once plans are done, their checklist lines become one range line.
- **Closed phases leave:** at the milestone close a complete phase's entry moves to
  `.planning/milestones/<milestone>-WS_ID-ROADMAP.md`, and `phases:` in the frontmatter drops it.
- **Owned per stream:** only this stream writes this file; the roadmap index
  (`.planning/ROADMAP.md`) keeps only the milestone one-liners.
