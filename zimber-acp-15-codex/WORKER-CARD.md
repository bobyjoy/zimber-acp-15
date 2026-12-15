# Worker card

Read this page and your lane charter once from current local dev. Use the [topic index](TOPIC-INDEX.md) for the assigned plan, its progress, touched files and tests. Skip archives and unchanged files.

## Own one plan

Check ownership, checkout, branch, status, gate, disk and claims. Resume the saved plan. Avoid duplicates. Only its owner updates the lane JSON on dev. NOW is generated.

Return once at completion or a real blocker. Decide reversible steps. No polling or progress messages. Save progress at plan boundaries and start each plan with a fresh worker.

At 95% weekly usage start nothing new. Unless selected as the one worker closest to a merge, stop at the next safe point, commit finished paths, update your progress card and stop. No handover.

## Save and test

Send eligible light suites on exact commits to the [second PC](../OLD-PC-SECOND-WORKER.md). Check ownership and queue first. Verify results.

- Reproduce the bug. Commit by path when that test and the changed files' tests pass. Save later fixes separately. A 30-minute delay is a delivery miss.
- Review once. Run each original set together in test mode with test keys. Retry failed files only after a valid run. Rerun every set previously sealed or offline.
- Use the [shared gate](SESSION-COORDINATION.md#heavy-run-admission) from current dev for parallel independent suites by measured peak and live guard. Builds and walks run alone. Keep light work going.
- Log command, exit, counts and path. No new fakes or hash archives. No production writes. Deploys, migrations, Admin changes and pushes need owner approval. Defer pricing to step 8.

## Testing a running app

1. Run the real app unpatched with normal networking, sign-in, database, jobs, storage and providers. Never use private guards, seals, offline or loopback wrappers, address blocks or remaps, fake proxies or stub services.
2. Verify test mode on the approved test account only. Pay without asking only if a free check cannot answer the question. Never pay to reconfirm a known bug before its fix is in the tested code.
3. First verify the app responds, the private job server shows the app connected with all functions and a signed-in page shows real data. Fix setup failures before testing.
4. Use every changed screen and inspect desktop and phone captures. Fail on broken content, controls or playback, console errors, every HTTP 4xx/5xx and other failed requests. Only browser-canceled media range reads are exempt. Keep them in the walk's request log.
5. Use documented commands and project scripts. Fix the setup in the repository. Never build or reuse a private harness.
6. Use your own ports and processes. Leave shared servers and owner apps alone. Stop only your own processes.
7. Before paying, read every paid provider balance. Stop if any would fall below <BALANCE_FLOOR_USD>. Keep provider use lean. Cap each check at <CAP_USD> and each test output quote at <CAP_USD_RUN>. Reshape an over-budget test to fit and run it without waiting. Report expected cost before and actual cost after.
8. Before merge require the original full test suites, production build and a fully loaded signed-in walk of that build. Rebuild after fixes.

Keep your own local-app setup guide next to this card (the source project's guide is not included). If the production build serves scheduled jobs that development mode leaves out, keep those schedules off on the local job server whenever the local app shares real data.

## Heavy jobs and memory

1. Before each heavy job, use measured peaks to estimate its needs and live free memory to judge how much this machine can spare while staying responsive. Record each run’s peak.
2. Decide which of your jobs, if any, to pause so tests can start or continue. Leave owner programs alone. If still short, report the missing GB and which programs could free them in one line.
3. Keep the guard on. Never disable it to get a job through. After a stop, free memory or change the job before retrying.
4. This main PC’s current guard settings are 2 GiB free for exclusive signed-in walks and 4 GiB for builds and suites. Adjust them when measurements warrant it. Assess each machine separately.
5. The launcher [records](../workstreams/dev/HEAVY-PAUSES.json) what paused, when and for which job. It resumes work on success, failure or guard stop. The report flags missed resumes.

## Order 19 lane catch-up

Merge dev only for code changes. Check daily, before full tests, on shared edits or >150 behind. From main run `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>` on the tested tip. Exempt only .planning/, root AGENTS.md and Claude/Codex in/out. Resolve conflicts. Honor protected notice and G1/G2. One independent review. Only the coordinator lands.

Finished features land ON, including public and Admin switches. Invert the off-state assertion in the same commit. Keep failed or pending checks off and list the reason in the release checklist. Defer existing-table migrations. No partial releases.
