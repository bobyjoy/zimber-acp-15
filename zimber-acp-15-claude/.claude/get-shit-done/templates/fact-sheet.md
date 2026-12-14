# Fact sheet template (GSD-ACP acp.7)

The orchestrator hands a fresh fact sheet to the planner (plan-phase step 7c). It states what the code says today, with
file:line, and the standing facts a fresh planner cannot know. The planner trusts it and re-reads only what changed.
Evidence: `.planning/framework/ACP7-TRIAL-LOG.md`. Planning runs no baseline suites; the executor measures START.

Source, best first (pick one, never an old audit as is):
1. A design doc written at the current dev (file:line facts): use it, add items 3-9 it lacks.
2. An orchestrator sheet with all nine items below, built from the todos and the code.
3. An Opus scout refresh: when the delta since an older sheet touches most of its cited files, a scout re-cites the lines
   first. An old audit is a map, not a sheet (stale: no saving).

## Sheet for phase {X} (fill every item; "none" is an answer)

1. **Built at:** <dev commit>   (`git rev-parse --short HEAD` when the sheet was written)
   Delta command for the planner: `git diff --name-only <commit>..HEAD -- <cited paths>`; it re-reads only the cited
   files that changed.
2. **Task facts**, each with file:line: {what the code says today}
3. **Protected files touched** (mode182 G1 list) and the re-pin rule: {files or none}
4. **Files busy in other lanes**, and the merge order: {lane: files; order}
5. **Vitest config include map** for every folder the plans touch; never a bare vitest run: {folder: config}
6. **Known pins** for the touched files: {file: tests}
7. **Lane, branch and lane traps** (MCP packages, stale .next/types, KB generated files): {list or none}
8. **No baseline suites in planning.** The executor measures START.
9. **Per edited file, one test grep** (catches source-order and slice pins the delta cannot show):
   `grep -rl "<basename or exported name>" src --include=*.test.* --include=*.spec.*`  {result per file}

## System map (acp.12, `references/quality-rules.md` Q4)

{The heading and line range of the `.planning/SYSTEM-MAP.md` section(s) this phase touches, with their verified dates; or
"none exists yet for {flow}" (a plan that builds the flow writes it)}
