# Eval registry template (GSD-ACP acp.13, quality rule Q7)

The project file `.planning/EVALS.md` lists every eval set (`templates/eval-set.md`) and `.planning/ai-surfaces.json`
lists the AI-facing paths. Both are project files, not framework files: install never re-pulls them; a merge keeps both
sides' rows and globs. The lint (`scripts/framework/lint-plan.mjs`, rule evals) reads the first and the last (compare-ready)
column of the ONE table in EVALS.md and the globs of ai-surfaces.json; invalid JSON there is a FAIL naming the file.

## .planning/EVALS.md

```markdown
# Eval sets

The AI-facing paths: `.planning/ai-surfaces.json`. A plan that touches one names a set below (quality-rules Q7).
Paths for the live runs: <the development model path; the production model path for finals>.

| set | measures | path | scripted command | live command | baseline | compare-ready |
|-----|----------|------|------------------|--------------|----------|---------------|
| <name> | <the surface: which text, model choice or step> | <set folder> | <command, no live call; its result file> | <command, case cap, cost cap; or none> | <baseline file, or none yet> | <yes or no> |
```

- set: the folder's last segment; never renamed (plans cite it in `evals:`).
- compare-ready, the last column: yes only when the runner writes the shape eval-compare reads (`templates/eval-set.md`);
  the lint reads it. A "no" set runs its scripted mode before and after and records both results, with no eval-compare
  gate; the first plan that needs a gated comparison builds the converter in its own earlier task (a grader: Q7) and
  sets the cell to yes.
- A set not built yet keeps its row with `to be built (<where it is planned>)` in the commands; Q7's checker blocks a plan
  that names it without building it or depending on the plan that does.
- One row per set; notes go under the table, never in a second table (the lint reads every table row as a set).

## .planning/ai-surfaces.json

```json
{
  "globs": ["<path glob>"],
  "notes": ["<glob>: <what a model reads or does there>; set: <name, or none yet>"]
}
```

- Globs: `**` crosses folders, `*` stays in one segment, `?` is one character; paths from the repository root.
- Tight: a glob covers files where a change can move what a model reads, which model runs, or what a step does with
  a model's output. A broad glob makes every plan carry an Evals section; a missing glob lets an AI change skip it.
- Each glob has one note naming the set that covers it; `none yet` means the first plan that changes it builds one.
- A folder of knowledge or documentation files that every feature edits: list only the subfolders a set measures, and leave
  the rest to the checker's judgement (a glob that puts most plans under Q7 with nothing able to measure them is too broad).
