---
name: gsd:resume-work
description: Resume work from previous session with full context restoration
allowed-tools:
  - Read
  - Bash
  - Write
  - AskUserQuestion
  - SlashCommand
---

<objective>
Restore complete project context and resume work seamlessly from previous session.

Routes to the resume-project workflow which handles:

- the index and the workstream digest (the load_workstream block; a missing digest stops, naming .planning/FRAMEWORK.md)
- Checkpoint detection (.continue-here files)
- Incomplete work detection (PLAN without SUMMARY)
- Status presentation
- Context-aware next action routing

It is also the second half of the coordinator's daily fresh start (acp.14): `/gsd:pause-work`, `/clear`, then this, at each
compaction or once a day. A coordinating session then reads `.claude/get-shit-done/references/coordinator.md` and
`.planning/ACP-SETUP.md` once.
  </objective>

<execution_context>
@./.claude/get-shit-done/workflows/resume-project.md
</execution_context>

<process>
**Follow the resume-project workflow** from `@./.claude/get-shit-done/workflows/resume-project.md`.

The workflow handles all resumption logic including:

1. Project existence verification
2. The index, then the workstream digest (never the archives)
3. Checkpoint and incomplete work detection
4. Visual status presentation
5. Context-aware option offering (checks CONTEXT.md before suggesting plan vs discuss)
6. Routing to appropriate next command
7. Session continuity updates
   </process>
