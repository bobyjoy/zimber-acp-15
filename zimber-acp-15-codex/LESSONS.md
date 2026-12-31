# Codex session lessons

Read this page once at a session start. The longer list is [the library](LESSONS-LIBRARY.md): search it by the symptom.

**How a lesson gets here.** At most one save a day. A lesson is one line with a script check that would have caught the fault on the old records, named as `Check:` and its test file. No check, no lesson: write the fact on the plan's card. The page has a limit of 8,000 bytes: a line in, a line out. `acp-save.mjs` refuses the rest. In the source project 47 of 129 framework commits in four days were lessons, and no joined plan followed from them.

- Joins are the measure of a day, never busy helpers. With no join for 3 hours and finished branches waiting, only a join, its repair or its missing test starts. Check: `scripts/framework/flow.test.mjs`.
- One owner per plan from its start to its join. A second helper on the same plan needs a new fact: a new tip, a new receipt or a changed blocker. Check: `scripts/framework/flow.test.mjs`.
- Built is not connected. Code that nothing on the main line calls is reported as not connected, with the plan that will connect it. Check: `scripts/codex-acp/connected.test.mjs`.
- An empty receipt, a wait or a finished wrapper is not a pass. A launcher that died is closed as lost by the script, and the job may start again. Check: `scripts/codex-acp/heavy-jobs.test.mjs`.
- Every model call reads the whole context again. Ask everything in one turn and let a script wait. Two calls in a row that only look or wait end the turn. Check: `scripts/framework/wake-steps.test.mjs`.
- All inputs of a long run are there before its first group starts. In the source project 68 of 86 red files of one day were missing files, not faults.
- Two reds without a product fault: test the checker on a known good and a known bad page before the third run.
