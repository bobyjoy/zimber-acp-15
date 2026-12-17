# Feature-phase shape (GSD-ACP acp.8; pin re-takes acp.9)

(decision details omitted) Then: "okay good changing and apply that for next
features please too", and: "also about our plan dev changing process you need somehow to save it on our proejct leve in order to
let other ssesion knwo how to change plans from a lot to normal number as we do in this ssesion".

This file is the source. Applied by `agents/gsd-planner.md` (scope_estimation, Feature phases), `agents/gsd-plan-checker.md`
(Dimension 5), `references/read-contract.md` (sections 7, 8, 9), `scripts/framework/lint-plan.mjs` (phase_kind, t-card) and
`workflows/execute-phase.md` (Lane runs, the phase sweep).

## 1. The rule

A feature phase gives the user a new capability (a job setting, a mode, a model, a service), usually behind a lever. Bug-fix and
small phases keep the standard shape (2-3 tasks; a code plan at most 10 files and 3 tasks) and carry no `phase_kind`.

- **Shape.** At most 3 to 4 plans, cut by what the user gets, not by technical layer:

  | Plan | Holds |
  |------|-------|
  | CORE | the engine; a price from the existing quote functions as they are; the AI texts (Admin-editable); all behind the lever |
  | SURFACES | the Create and Overview UI and the re-run; the KB words (cards, manual, MCP and catalog texts) |
  | SHIP | the flip, the migrations, the paid test round |

  MCP, chat and the planning agent reach a new setting through the generic config paths (a settings tool, a settings-update tool,
  the regenerate ops such as a regenerate tool; `src/lib/<feature>/agent-package.ts`, `src/lib/<feature>/config-catalog.ts`), so
  they get no plan of their own unless the code shows a gap, named by file:line in a SURFACES task.
  Money (acp.14 N10): pricing and billing gaps never block a merge; a plan writes each one down for the billing step (a
  to-do of its own) and neither analyses nor fixes it.
  A fifth plan or more: each extra plan carries `extra_plan: <one line why>` in its frontmatter (the checker blocks without it).
- **Marking.** Every plan of the phase carries `phase_kind: feature` in its frontmatter; the lint reads it.
- **Plan size.** Up to about 6 tasks (the lint's cap is 6) and at most 14 files (15+ never; pin re-takes below are not counted); the 10-files and 3-tasks caps do not
  apply. Each auto task names its progress-card step (the words "progress card" in the task; the lint's t-card), so a fresh
  executor resumes from `NN-PROGRESS.md`. Split only when one executor would pass about 50% of its context, or when two parts
  must run in different waves. The plan text: `references/quality-rules.md` C1, a feature plan's row.
- **Lane runs.** One executor may run 2-3 consecutive plans of one lane (a depends_on chain, run in order), each plan with its
  own progress card, END gate, SUMMARY, digest block and metadata commit; a fresh executor every 2-3 plans, started from the card
  and the SUMMARYs before it (`workflows/execute-phase.md`, Lane runs). Never across a parallel wave.
- **Gates.** A plan's END gate covers what it touched: `npx tsc --noEmit`; every vitest config whose include map covers a file
  it edited, whole, with `--config`, each through the project's gate; `npm run test:kb`; `node knowledge/scripts/kb.mjs impact` with
  open = 0; `npm run build` when client imports change. The full config sweep (every `vitest.*.config.ts` through the gate) runs
  ONCE, at the phase merge or the release merge, never per plan (read-contract section 8).
- **Kits.** Repeated plumbing becomes reusable scripts, not plans (section 3). Until a kit exists its work is a task inside
  CORE or SURFACES, never a plan.
- **Pin re-takes (acp.9).** A test file whose ONLY change is a Rule 5 pin re-take (the new value read from the gate's own
  failure, under a WAS note, no logic) goes in the plan's `pin_retakes: [paths]`, not in files_modified, and counts toward no
  file cap, feature plan or not. The side project B phases showed why: test-only re-takes of the phase-gate.93xx files, pinned by
  many gates, pushed feature plans over 14 files and a feature back to 13 plans. This turns the standing rule "briefs
  pre-allow a pins-only extra file" (2026-11-16: test counts, hashes or expected-count constants, with Was lines, no
  behaviour) from a deviation the executor records into a list the planner declares. The lint's p-retakes proves each path
  is an existing test file (under `__tests__/`, a `*.test.*` or `*.spec.*` name, or a phase-gate file); the checker blocks a
  file the plan's change does not move and any logic change in one; the executor edits only pin lines and their WAS notes
  there and stops on anything else. The re-takes ride the plan that moves them, never deferred to the merge. A 182-protected
  file keeps its own re-pin rule (the fact sheet's item 3).

## 2. Re-cut a phase that already has too many plans

1. List the phase's plans and their state: a SUMMARY is done; a progress card without a SUMMARY is in flight
   (`node scripts/framework/acp.mjs status` names those); anything else is not started.
2. Leave done and in-flight plans untouched: their text, numbers and waves.
3. Fold every not-started plan into CORE, SURFACES and SHIP, cut by what the user gets. New numbers follow the highest existing
   one, leaving a gap (598: 598-20, 598-21, 598-22). Each new plan carries `phase_kind: feature`, up to about 6 tasks each with
   its progress-card step, and a depends_on naming the in-flight plans it needs.
4. Before keeping any entry-point plan (MCP, chat, planning agent), check in the code that they reach the feature through the generic
   config paths: the key in the config catalog and the settings tool schema, the area in a settings-update tool, the re-run in a
   regenerate op. Reached: its work becomes words in a SURFACES task. A gap: name it by file:line and make it a SURFACES task
   (or a plan with its `extra_plan:` line).
5. Mark each replaced plan, never delete or rename it: frontmatter `superseded_by: "NN-xx"` and, as the first line after the
   frontmatter, `> **SUPERSEDED by NN-xx** (YYYY-MM-DD, owner: fewer plans)` (the 193-23 to 193-27 form). execute-phase and the
   verifier skip a plan with `superseded_by`.
6. Write `NN-RECUT.md` in the phase directory: a table, old plan to new plan and task, for every task and every must_haves
   truth and delta line of each replaced plan; then a "nothing dropped" check (old items counted = items mapped), with anything
   deliberately dropped named with the owner's words.
7. Update the BASELINE card's plan table and waves (the in-flight plans, then the new ones); the full config sweep is one row,
   run once at the phase merge.
8. `node scripts/framework/lint-plan.mjs` on the new plans (exit 0) and `node scripts/framework/check-sizes.mjs --file` on each
   (exit 0); then the plan checker on the new plans only. Commit by path: the new plans, the marked old plans, NN-RECUT.md and
   the card.

Worked example: phase 598 (Live background), planned as 12 plans in seven waves (`.planning/phases/598-live-background/
598-BASELINE.md`): the three plans already in flight stay as they are; the nine not started are re-cut into 598-20, 598-21 and
598-22. The mapping and the nothing-dropped check: `.planning/phases/598-live-background/598-RECUT.md` (written 2026-11-29).

## 3. Plumbing kits (a direction; not built yet)

`.planning/todos/pending/2026-11-29-plumbing-kits.md` holds the owner's words and the three kits:

1. The new-config-key footprint: the schema sibling key, the config catalog, the descriptions, the cause copy, the render
   inputs, the schema version plus its migration, the KB stub.
2. The money bound plus its property test.
3. The Admin-editable text registration.

When a kit ships, it is named here and the CORE or SURFACES task calls it instead of listing the files by hand.
