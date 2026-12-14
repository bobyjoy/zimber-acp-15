# Worker card

Read this page and your lane charter once from current local dev. Use the [topic index](TOPIC-INDEX.md) for the assigned plan, its progress, touched files and tests. Skip archives and unchanged files.

## Own one plan

Confirm the handover, account, checkout, branch, Git status, gate access, disk and existing claims. Resume the saved work. No duplicate job or other lane writes. Own code, tests, corrections and commits through completion. Update only your lane JSON in main with state, saved SHA, tests, blocker, next, merge readiness and time. NOW is generated.

Send one concise hand-back at the end or on a real blocker with the decision needed. No progress messages, polling or per-run approvals. Continue reversible local work yourself. At a plan boundary save progress and end. Use a fresh worker for the next plan.

## Save and test

- Reproduce the bug. Once that test and the changed files' tests pass, commit those paths immediately on your branch. A 30-minute delay is a delivery miss. Fix later failures in a new commit.
- Review the test list once. Run each required set together using the project's own scripts, wrappers, local app, test mode and test keys. Rerun failed files only. Never replay passing tests for records.
- From Git Bash use `bash scripts/framework/gate-slot.sh <lane-label> <command...>` from current dev. The shared lock queues, runs and releases automatically. One heavy test, build or browser at a time. Stop the owned job safely if actual free RAM drops below 4 GiB. No RAM admission floors or calibration. Light work continues.
- Record command, exit code, pass/fail counts and log path. No new fakes, guards, seals, manifests or hash archives. Limit output to counts and failures. No production writes, Admin, activation or pushes. Stay within <CAP_USD> per check, <CAP_USD_RUN> quoted per regression run and lower task limits. Defer pricing to step 8.
- For visible changes use the normal signed-in Playwright walk, local browser on loopback, tester sign-in and approved tester job/media only. No hosted writes except sign-in or paid generation in this walk. Exercise changed controls and recovery.

## Order 19 lane catch-up

Merge relevant dev changes daily, before full tests, when shared files change or over 150 behind. Run `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>` from main. The tested lane tip must match. Dev commits confined to .planning/, root AGENTS.md or Claude/Codex in/out are ignored. Mixed changes count. Resolve actual conflicts. Respect protected-file notice and G1/G2. One independent review before landing. Only the coordinator merges into dev.
