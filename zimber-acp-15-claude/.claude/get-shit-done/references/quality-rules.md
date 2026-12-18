# Quality rules Q1-Q9 (GSD-ACP acp.15)

General engineering rules for any app (CHANGELOG-ACP.md acp.12 to acp.14). The
planner and the plan checker read this file once; the executor and the verifier carry their lines in their own files. The
lint (`scripts/framework/lint-plan.mjs`) proves the contract's form (the last section), the checker the meaning (its
Dimension 10).

Words. Outside our code: any system we do not write (an AI model, an external API, a payment provider, a library, a database
feature, a browser, the operating system). Acceptance check: a check that the result works for the user (a run of the real
product, a user test, a paid run, a release test). Costly: it spends money, a long run or a person's time. Eval set: fixed
cases, each with a grader, run against an AI step to give a score (`templates/eval-set.md`).

## Q1 Prove the assumption first

- Rule: before a plan builds on how something outside our code behaves, a cheap probe with the real thing and the exact
  inputs the plan will send shows it does what we assume. No passing probe, no build.
- When: the plan relies on outside behaviour that our code or a recorded run has not yet shown with these inputs (a new
  parameter, input kind, combination, limit or version). A doc page, memory or a similar input is not evidence.
- Planner: the section `## Assumptions (outside our code)` holding `- none: the plan relies only on our own code`, or one line
  per assumption `- A<n>: <what is assumed> | probe: <evidence>`; evidence is a file path, a commit or a run id that shows it
  with the same inputs, or `Task 1`: then Task 1 is the probe (the real system, the exact inputs, the smallest cost, its output
  to a file) and holds "STOP when the probe fails: keep the output, build nothing, hand back".
- Checker blocks: a task that depends on outside behaviour with no A-line; "none" on a plan that calls an outside system in a
  new way; evidence that does not show the assumption with the plan's inputs; a probe that uses a test double, or that costs
  as much as the acceptance check.
- Executor: runs the probe first; when it fails, STOP: the output stays in its file, nothing else is built, the hand-back
  names the file. Never bend the assumption or the inputs to make a probe pass.

## After a failed costly acceptance check (Q1 to Q3 together)

The next round starts only after (1) a diagnosis that cites the evidence pack (Q2) and names the cause with its evidence, and
(2) a reproduction at the cheapest level that can show the failure (one call, one record, one screen) showing the fix works.
Both go in the next round: use the existing progress card while the approach is unchanged.
Only a failed real acceptance check AND a change of approach require a new correction plan.
Then put the diagnosis in its objective and the reproduction in an A-line with a passing run or
`Task 1`. A development red, expected value change or review limit is not that trigger.
The costly check stays the final proof.

## Q2 Failure evidence pack

- Rule: every failed acceptance check keeps what the user saw, the exact inputs sent and the outputs received;
  the next round cites it on the card or, when required, in the new plan.
- When: any acceptance check fails, a partial pass included (it failed the criteria it missed).
- Who writes it: the executor that ran the check, before its hand-back; else the coordinator (a verifier's gap, its own
  run): the directory `.planning/evidence/<YYYY-MM-DD>-<plan-id>-<criterion-slug>/` with README.md from
  `templates/failure-evidence-pack.md` and the files it names (screenshots, recordings or frames, output files, the inputs);
  then one row appended to `.planning/FAILURES.md` (`templates/failures-register.md`). Both committed by path.
- Planner: a plan that follows a failure lists every pack of that criterion in frontmatter `follows_failure:` (not only the
  latest) and builds its diagnosis from them (the section above).
- Checker blocks: a plan that reworks a failed criterion without `follows_failure:`; a diagnosis that contradicts or ignores
  the packs. (The lint proves each pack holds a README.md and every FAILURES.md row of a listed pack's criterion is listed.)

## Q3 Two strikes, then a new approach

- Rule: after two failures on the same criterion, no third plan of an approach already tried until research and a passing
  Q1 probe name a different one.
- When: FAILURES.md holds two rows with the same criterion (the whole register counts, not only the packs a plan lists; the
  lint's strikes). An approach is the mechanism tried ("stronger wording", "retry with backoff", "a style override"); the
  same mechanism with other values or other wording is the same approach.
- Planner: frontmatter `new_approach: <path of the research file>`, written on or after the latest row's date (why the tried
  approaches fail, what replaces them, sources), and an A-line whose probe is a PASSING run of the new approach (a file,
  commit or run id; not `Task 1`).
- Checker blocks: no `new_approach:`; a new approach that is a tried mechanism renamed; no passing probe of it.

## Q4 System map

- Rule: a verified map of how the parts combine into what the user gets (the data flow, which step's output wins when two
  touch the same thing) lives in `.planning/SYSTEM-MAP.md` (`templates/system-map.md`); every claim cites path:line and the
  date verified; the code wins over the map.
- When: every fact sheet cites the part of the map the phase touches, or says none exists yet; every plan that changes how
  parts combine (a new step, consumer or override, a changed order) updates that part in the same plan; a plan that changes
  or relies on a flow with no section writes that section for the steps it reads (path:line, today's date).
- Planner: reads only the cited part; a plan that changes a flow or writes its section lists `.planning/SYSTEM-MAP.md` in
  files_modified, and a task step re-verifies the claims it changes (new path:line, today's date).
- Checker blocks: a plan that adds a step, changes which output wins, or relies on a flow with no section, without the map
  update; a design that relies on a map claim the plan's own reads contradict.
- Executor and verifier: a claim found wrong is fixed in the map with the code's path:line and named in the SUMMARY.

## Q5 Real-run smoke

- Rule: before any costly check, each newly switched-on path runs once, minimally, on the real database and the real
  services; test doubles carry only fields that exist in the real schema.
- When: a plan switches a path on (a new flag value, route, job kind, migration or integration) and a costly check follows;
  doubles: any test double of a database row, an API response or an event that the plan writes or changes.
- Planner: a smoke step before the costly check (the smallest real run, what it must show, its output file); each double's
  fields come from the schema or migration file the plan cites by path:line, never from memory.
- Checker blocks: a costly check with no smoke before it on a newly switched-on path; a double with a field the cited schema
  lacks, or a double with no schema cited.
- Executor: runs the smoke; on failure stops before the costly check and keeps the output; writes doubles from the schema
  file read in the task.

## Q6 User-visible acceptance

- Rule: the success criteria say what the user sees (for a developer tool, the user is the developer), checked first at the
  cheapest level that can show it.
- When: every plan: at least one success-criteria line `User sees: <what, where, when>; first checked by <the cheapest check>`
  (the lint's user-sees).
- Planner: the cheapest level first (a test on the rendered output, one API call, a screenshot), the costly check after it,
  never instead of it.
- Checker blocks: a `User sees:` line that states an implementation fact ("the flag is set", "the function returns") instead
  of what a person perceives; a costly check first when a cheaper one could show the same thing.
- Verifier: checks each `User sees:` line at the level named; a fail at any level is a failed acceptance check (Q2).

## Q7 An AI change runs its eval

- Rule: a change to an AI-facing text, a model, or an AI step names its eval set, runs it before and after the change, and
  records both scores in the SUMMARY; a worse score blocks the merge unless the owner accepts it in writing. Where no set
  exists for that surface, the plan (or a plan before it) builds a small one first (`templates/eval-set.md`).
- When: files_modified matches a glob of the project's `.planning/ai-surfaces.json` (the texts a model reads, the code that
  picks a model, a step that builds a model's input or uses its output). The sets are the table of `.planning/EVALS.md`
  (`templates/evals-registry.md`). A change that cannot move a score (a type, a rename) runs the scripted mode before and
  after and no live sample; its `## Evals` says so. Switched off when dev's committed `.planning/config.json` lists `evals` under `acp_off`
  (the lint prints "rule evals switched off"; the checker and the verifier then skip Q7; `.planning/FRAMEWORK.md`).
- Per set: the registry's last column, compare-ready, says whether the runner writes the shape eval-compare reads. A "yes"
  set is gated by `eval-compare.mjs`. A "no" set runs its scripted (or dry) mode before and after and records both result
  files and outcomes; an outcome worse after than before is a STOP all the same. The first plan that needs a gated
  comparison builds the converter (the step that writes the shape from the runner's own result) in its own earlier task: a
  grader, never written in the task whose change it gates; the same plan sets the cell to yes.
- Planner: frontmatter `evals: <set>` (or a list) and the section `## Evals`: per set the scripted command (no live call) and
  the live sample command (a few cases on the development model path) with its case cap and cost cap, each with its before
  and after output file; for a compare-ready set the line `node scripts/framework/eval-compare.mjs --before <file> --after
  <file> --max-drop <N>` with N; which mode runs where: scripted first, then the live sample, the finals on the production
  model path (the project's `.planning/BRIEF-RULES.md` names both paths). A set the plan builds is a task before the
  change, its folder in files_modified.
- Checker blocks: a set that does not measure the changed surface; a set the registry marks "to be built" that the plan
  neither builds nor follows (depends_on); a before run that is not on the base, or on the commit that builds the set,
  before any change to the surface; a live run with no case or cost cap; a max drop wider than the set's own run-to-run
  spread without a reason; finals before the scripted and live runs pass; a converter or grader written in the task whose
  change it gates (the checker reviews a new converter as a grader).
- Executor: runs the scripted mode, then the live sample the brief names with its caps, before the first change, keeping
  each output file; runs both again after; `eval-compare.mjs` on each pair of a compare-ready set. Exit 1 (a drop past N,
  a case that passed and now fails) or exit 2 (the case sets differ: a case is missing after, a passed one is marked LOST) is a
  STOP: keep both files, change nothing more, hand back naming them. Never edit a case, a grader, the baseline or N to pass, and
  never add `--allow-missing`: it is allowed only for ids the plan's eval-SET Gates row lists with a written reason (or the
  owner's written word, quoted and dated); the verifier reads that reason, and any other use is a gap. The SUMMARY's Gates table has one row per set: gate `eval-SET`,
  the command, both result files, before, after, exit.
- Verifier: reads the `eval-SET` rows of the Gates table and re-runs `eval-compare.mjs` on a compare-ready set's recorded
  files (it only reads them); a missing row or score, or a worse result with no written owner acceptance (quoted and dated
  in the SUMMARY or the phase CONTEXT), is a gap: the merge waits.

## Q8 Tests are right the first time (acp.14)

- Rule: a new or changed test fails for the intended reason before the fix and passes after it, on real code, and its whole
  group passes before the commit; a contract change (a field, signature, import or output shape) updates every consumer,
  mock, fixture and guard list in the same commit. Why: a test proved alone or a missed consumer turned dev red for every lane.
- When: every change that adds, edits or breaks a test, and every contract change.
- Planner: `<verification>` carries `Test changes:` naming the behaviour tests whose expectations change, the list and count
  guards to revise and the shared fakes or fixtures to update (or `Test changes: none`), beside the delta's pins.
- Checker blocks: a contract change with no task that searches its consumers; a test change the plan's own delta implies but
  `Test changes:` omits. Warns: a guard count written as a literal where its source could derive it.
- Executor: red, green, then the whole group; each group that reads a changed path (imports, file reads, scans; docs and KB
  text too) before the commit; one whole run per set, then only its failed files; a timeout raised only after measuring the
  file under the normal parallel load. Compare `Test changes:` with the diff and the first failures: an unlisted break the
  change caused is a planning miss, written on the card and fixed in the same task.
- Everyone: dev stays green, so the author fixes a new red at once (`references/coordinator.md`); a package with its own test
  command (`.planning/ACP-SETUP.md`) runs it when its inputs change; guard lists and counts derive from their sources and
  keep a negative test; an exit 0 is not a pass, the counts are.

## Q9 Real-app checks show what the user sees (acp.14)

- Rule: a check of the running app judges what a person would see (the decoded picture, the moving frame, the right screen
  and route), never an HTTP 200, a delay or a runner's exit code alone. Why: a walk passed on a 200 over an error page.
- When: signed-in walks, screen tests, output checks and one-time live checks.
- Planner: walks run on the production build, rebuilt only when app inputs change; a screen assertion follows the real code
  path and is dry-run early at the cheapest level; a one-time live check's result checker runs first on a passing and a
  failing sample, one of them a real earlier result; `<verification>` carries `Live needs:` (tester data, permissions, remote
  grants, spend, screen automation, each verified now; or `Live needs: none`), and for each live check of the app's own
  AI its path: the cheaper development path (`.planning/ACP-SETUP.md`) for checks before the final one, the app's
  production AI model for the final test and for any check that judges the app's AI agent's own output, because that
  agent's behaviour depends on its model; each costly or live check in
  `<success_criteria>` ends `(before landing)` (the OFF proof, a risk to dev) or `(before release)` (live quality runs,
  checks that need new test tools).
- Checker blocks: a criterion that a 200, a delay or an exit code alone can pass; a one-time live check whose checker was not
  dry-run; a live check with no `Live needs:`.
- Executor: builds and walks run under the project's detached supervisor when it has one (`.planning/ACP-SETUP.md`), so the
  exit survives you; a missing process proves nothing. A flake gets one retry, and a second failure is researched before a
  third try. A free retry on a test copy that changes only evidence collection gets your own self-check; paid, production
  and hard-to-undo actions keep an independent review.

## The contract (the lint proves the form; the checker the meaning)

Q8 and Q9 bind plans created from 2026-12-17 (the checker judges them; no lint rule; older plans get warnings).
C1, C2 and C5 apply to plans created from 2026-12-10, C6 to plans created from 2026-12-11 (a valid `created:` date decides
alone unless it is more than a day older than the plan's first commit: that FAILs and the commit date decides; with no `.planning/ai-surfaces.json`, C6 is silent). A rule named in dev's committed `.planning/config.json` `acp_off` (evals, n-before or n-tests only; a branch's own file does not count) does not run
(the lint prints `rule NAME switched off`). check-sizes backstop: 250 / 40000, 400 / 60000 with size_waiver (or an
older plan's size_exception); an older plan's size is that backstop.

| rule | the plan carries | the lint FAILs when |
|------|------------------|---------------------|
| size (C1) | without `phase_kind: feature`: at most 180 lines and 25000 bytes (warns over 150); a feature plan: at most 250 lines and 40000 bytes (warns over 220); over the cap it splits at a task boundary (the later tasks go to a new plan that depends_on it) | over the cap without `size_waiver: "<reason>"` (with it a warning); from 2026-12-17 (acp.14) also a reason that does not say why the plan cannot split (it holds the word split), and any plan past 400 lines or 60000 bytes, waiver or not |
| assume (C2, Q1) | `## Assumptions (outside our code)`: the none line, or A-lines each with a probe | the section, a probe, or Task 1's STOP is missing; the none line or no A-line with `follows_failure:`; only `Task 1` probes after two strikes |
| evidence (C3, Q2) | `follows_failure: [pack directories]` after a failure | a listed directory or its README.md is missing, or a FAILURES.md row of a listed pack's criterion is not listed |
| strikes (C4, Q3) | `new_approach: <research file>` after two strikes | FAILURES.md holds two rows of a listed pack's criterion, and the file is missing or first committed before the latest row's date |
| user-sees (C5, Q6) | a success-criteria line with `User sees:` | no such line |
| evals (C6, Q7) | when files_modified matches a glob of `.planning/ai-surfaces.json`: `evals: <set>` (one or a list) and a section headed exactly `## Evals` holding, for a compare-ready set, an `eval-compare.mjs` line with `--before`, `--after` and `--max-drop`, and for any other set at least one command in backticks | either is missing or empty; a named set is neither in the first column of the table in `.planning/EVALS.md` nor the last segment of a folder entry (ending in / or with no extension) in files_modified; a "to be built" set without its folder there; that command line is missing; from 2026-12-17 (acp.14 N8) a not-compare-ready set's only backticked spans are bare words or file names (a command holds a space or is the set's command in EVALS.md); ai-surfaces.json is not valid JSON |
