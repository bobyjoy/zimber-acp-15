# Parallel work

Free helpers serve joins, not a head count: there is no target number of busy helpers. Run `node scripts/framework/flow.mjs --line` first. On JOIN FIRST only a join, its repair or its missing test starts. Before each start ask `flow.mjs --start=KIND --plan=LANE`; exit 1 means no.

Otherwise free places are filled on all stages, from a live list. An old count of open plans can expire while fresh work waits. A saved card proves saved work only. A free helper, a free test slot and a free writer for a file area are three different things.

In a project this file is `.planning/codex/PARALLEL-WORK.md`. `parallel-work.mjs` reads its table at every round, together with the plan files on the local branches and the live helpers.

**Places.** At session start record the real helper ceiling of the host, without the coordinator: `node scripts/codex-acp/capacity-watch.mjs --slots N`. The next session may have another one. Name a helper after its one item: `p701_02__form` for plan 701-02, `pu19__preview` for row U19. Bind any other name with `--bind NAME ITEM`; two items are places, not plans: `RELEASE` (the one lead that reviews, joins and tests) and `LIVE-TEST` (a paid or live test under way). A helper counts as working only with an active turn and a model call within the last ten minutes. Check silent ones, release waiting ones at a safe receipt, and leave their running machine jobs alone.

**Order.** On every return, hand-off and wake: joins first, then release work, then finished branches without an owner. Then the remaining places take independent review, saved work, builds, missing plans and tests, also several writers in one track when their file areas differ. One writer per area. The owner of a plan keeps it from start to join; one release lead joins the tracks. No helper for a job under 10 minutes. The second PC takes exact-commit light checks only; heavy work goes through the queue. An exclusive run reserves its machine, not unrelated planning. Before assigning check holds, dependencies, the exact head, who owns the branch, and admission. A suggestion of the script is never a permission, a spend, an activation or a merge.

**Nothing found is a finding.** Run `node scripts/codex-acp/capacity-watch.mjs --planning` on a conflict, on unknown data or when no candidate is named: it prints every item with its step and reason. An empty list beside unfinished work is an alarm (`INVENTORY SUSPECT`). The same proposal beside a free place in the next report, with no new helper, is an alarm too (`unfilled`). Before ending the turn every free place has an assignment or a named blocker. A plan without a row here gets a read-only check of its scope first, never "nothing to do".

**Holds carry a date.** The line below says when all holds were last checked. After 24 hours the report asks for a new check. Only evidence or a new owner decision lifts a hold; age never does.

Row format: item (a plan number, or U, B or S with a number for work without a plan; several with spaces between), step (`release`, `review`, `resume`, `build`, `plan`, `test`, `check` or `hold`), area (lower case, one simultaneous assignment for each), next safe action or reason (at most 96 characters). A wrong row stops the script. The rows are invented examples: replace them with your own.

Holds reviewed 2026-01-01T09:00:00+00:00. Write the time of your own last check here.

| Item | Step | Area | Next safe action or reason |
|---|---|---|---|
| 701-02 | build | forms | Build the checked plan, its tests are named in it |
| 702-01 702-03 | hold | exports | Waits for the owner's answer on the file format |
| U1 | plan | search | Write the plan for the saved search |
