# Eval set template (GSD-ACP acp.13, quality rule Q7)

An eval set measures one AI surface (a text a model reads, the choice of a model, a step that builds a model's input or uses
its output) with fixed cases, so a change to that surface shows a before and an after score. Any app: a support bot, a
summarizer, a classifier, a code assistant. Copy the block below to `<set folder>/README.md`; the folder's last segment is
the set's name (the name in `.planning/EVALS.md`, `templates/evals-registry.md`).

## The folder

- `README.md`: this template, filled.
- The cases file (JSON, or a module): one entry per case.
- The graders: code for exact and rule checks; the rubric file for an AI judge.
- The runner: one command per mode; it writes one result file per run to a path given on its command line.
- `baseline.json`: the result of the last accepted run, in the shape below.

## The README to fill

```markdown
# Eval set: <name>

Measures: <the surface: which text, model choice or step; the file paths>
Owner of the cases: <who adds and retires cases>

## Cases
<n> cases, ids stable and never reused (a retired id stays retired). Each holds the input, what a good output has, and
its grader. Sources: real inputs first (recorded runs, failure evidence packs, bug reports), then edge cases; invented
inputs only where no real one exists. Small is right: 10 to 30 cases, each one a reason someone would care.

## Graders (cheapest that can judge the case)
- Exact check: equality with an expected value or a schema (JSON shape, an enum, a number range).
- Rule check: code over the output (a pattern present or absent, a count, a length, a field, an order).
- AI judge: only for what code cannot check. The rubric is written in the set (each criterion pass or fail, with one
  passing and one failing example); the judge's model and settings are fixed in the runner; checked once against three to
  five outputs a person labelled, and re-checked when the rubric or the judge model changes.

## Modes
- Scripted: no live model call. The model's replies are recorded or scripted, so the run proves the wiring, the input
  building and the graders, and costs nothing. Command: <command> -> <result file>. Runs before and after every change.
- Live: the real model on a small sample (<k> cases, named). Case cap: <k>. Cost cap: <amount>, a stop inside the run,
  not a hope. Path: the development model path first; the finals on the production path (the project's
  `.planning/BRIEF-RULES.md` names both). Command: <command> -> <result file>. Run it twice on the base once, to learn the
  spread before a threshold is set.

## Result file (what eval-compare reads)
`{"score": <number>}` or `{"cases": [{"id": "<id>", "score": <number>, "pass": <true|false>}]}` (the case form may also
carry a top-level "score"; without one the score is the mean of the case scores). Higher is better. Compare:
`node scripts/framework/eval-compare.mjs --before <file> --after <file> --max-drop <N>`: exit 1 when the score drops by
more than N or a case goes from pass to fail; exit 2 when the case sets differ (a case of the before file is missing after);
0 otherwise. Exit 1 and exit 2 are both a STOP. `--allow-missing ID,ID` only with a written reason in the plan's eval-SET
Gates row. A runner whose own report has another shape also writes this
one.

## Baseline
`baseline.json` moves only with a run that passed eval-compare or a drop the owner accepted in writing, in the plan that
made the change; the plan names it in files_modified.

## Cost and time
Scripted: <seconds>, 0 cost. Live: <minutes>, about <amount> for <k> cases. Never in a normal test suite: the runner is
started by its own command (its own config or script), so a full test sweep runs none of it.
```

## Rules

- A grader is never weakened, nor a case edited or retired, in the plan whose change it grades; that is a separate plan.
- A converter (the step that writes the shape above from a runner's own report) is a grader: it is built in its own task
  before the change, the checker reviews it as a grader, and it is never written in the task whose change it gates. Until
  it exists the registry's compare-ready cell says no and the set's runs are recorded, not compared.
- The before run is on the base commit, or on the commit that builds the set, before any change to the surface; a stored
  baseline is not a before run.
- A live run logs each call's request id and cost to its result file; it never runs under a short command timeout.
