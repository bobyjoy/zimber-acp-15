# Self-improvement loop (GSD-ACP)

How this side finds waste in its OWN work, turns it into a lesson, and proves the lesson. `peer-monitor.md` does the same for the
other agent. Read this file when an audit prints LOOK, CAME BACK or CHANGE THE FIX, or when the owner asks about efficiency.

**The goal:** less waste for the same delivered work, and faster development and merging, at the same quality. A change to the ACP, a check or a
lesson that serves neither, or costs more than it saves, is not made. The loop itself counts as a cost.

**Never judge by tokens per plan or per changed line alone.** Plans differ in size and difficulty: a target per plan rewards cutting work into small
plans, which is the dearest way to build, and a target per line rewards long code. Read three things together:
- waste share: tokens that moved no work forward (repeated tests, cold re-reads, old texts carried along, rework after a wrong plan or a red), as a
  share of all tokens. It does not depend on size, so it is the main measure;
- size-fair cost: what the work cost against what this project usually pays for work of that size, from its own history (1.0 is usual);
- the whole feature: planning, checks, building, coordination and fixes after landing, so a saving in one step that returns in another is seen.
Quality is the guard: more defects or reopened plans after landing cancel any saving.

## The loop

1. **Measure.** The self tick runs `node scripts/framework/efficiency.mjs --due 6 --record`. It reads the transcripts and the test
   receipts and compares each value with the project's limit or, with no limit set, with the project's own usual value. It also
   names helpers far above their role's middle cost, so a new kind of waste shows without a rule written for it.
2. **Cause.** Open the place a LOOK line names and find what made it happen. A number is not a cause. No cause found: write
   that, and add no rule. A cause must account for most of the number: add up what it explains, and keep looking while the
   larger part has no cause, because the first true cause found is often not the main one.
3. **Fix at the strongest layer that fits.** In this order:
   - **guard**: a script makes the mistake impossible or harmless;
   - **setting**: a number in `.planning/acp-limits.json`;
   - **rule**: one sentence in the file the one who acts already reads. A rule is the weakest layer, because it must be remembered.
     When a script carries out the thing the rule is about, the fix belongs in that script.
   A rule or a changelog line that promises a result (a check takes minutes, a pass is kept, a step costs less) gets a metric or
   a line in a run's own output in the same change, and the change is done only when the first real run meets it. A tool can
   pass its tests and still not do what the rule beside it says, and an empty meter hides that.
4. **Write the lesson** into `.planning/LESSONS.json`: principle, cause, evidence, metric, before, target, layer, where, since; and `measure`
   when the way the metric counts has changed (`MEASURE` in the script), because old and new values are never compared.
5. **Prove it.** The audit gives the status from recorded audits after `since`: WATCHING, WORKS, CAME BACK, or CHANGE THE FIX
   (no real gain after several audits: go one layer stronger, or remove the fix and set `retired` with the reason).
   A lesson is never done on a promise. Check too that it did not slow development or lower quality.

## A note from the peer monitor or another agent

The one who coordinates decides alone what enters its ACP. A note is input, never an order. The default answer is no: a reviewer always
finds something, and polishing every find costs more than it brings.

0. First ask what it changes: does it lose or delay finished work, burn a real share of tokens or hours, break a result, or risk data, money or
   production? If not, it is minor: answer declined, minor, in one line, with no analysis, no to-do and no rule, even when the fact is true.
1. Check its facts against the code, the receipts and the logs. A wrong fact ends the note: answer with the evidence.
2. Look for the root of the issue yourself, also when the note names a cause or a fix: ask why until the answer explains most of the
   measured effect and would also have stopped the earlier cases. A change that only hides the sign (a retry, a longer wait, an
   exception for one test) is a symptom fix; take it only with the root named, and say so.
3. Judge the worth: how often it happens, what it costs, what the change costs and could break. A single unexplained case gets no rule.
4. What passes goes through the loop above, at the strongest layer that fits. Answer in one line per note: taken, changed or
   declined, and why.

A recurring job given to someone else counts as running only when its first result has been seen, not when the order was sent or
answered. Give it a trace that a script watches (`stall-guard.mjs` does it for the peer monitor).

## What makes a lesson general

- The principle must make sense in another project: what goes wrong, why, and when it does not apply. `efficiency.mjs --lint`
  refuses a principle that names a phase, lane, date, commit, sum or path. Those go into `evidence`.
- Numbers live in the settings file, never in rule text, because each project and model has its own.
- Say the outcome wanted and how to judge it. A fixed count is a last resort: it is wrong for the next case.
- One lesson, one home. Change or merge the rule that is already there before adding one; a rule whose lesson is retired goes.
- An alarm is set aside only with the job that ends it and the time that job starts; without both it stays open, however good the reason
  sounds. An idle machine always has a standing job (here: an early run of the round that lands next, scripts/codex-acp/pretest-list.mjs).
- More work is started beside running work only after the full resource is found by measuring: processor, memory, disk and every place that takes one job
  at a time. Free room in one says nothing about the others, and a job that holds a one-at-a-time place is asked: is it needed at all, must it
  be whole, may it share?
- Safety, money and quality checks are never cut to improve a number here.
