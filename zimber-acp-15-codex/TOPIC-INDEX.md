# Topic index · Orders 18–20

Use current role cards for workflow. Never load the archive. Detailed references below apply only where consistent with those cards.

Read only the named section or assigned paths needed for the action. Startup is one
[coordinator card](COORDINATOR-START.md) or one [worker card](WORKER-CARD.md) plus the lane’s
[charter](leads/). Helpers use the worker card. During rounds the coordinator reads only the
report and owner messages. Route detail to the assigned role.

| Topic | Reader and source |
|---|---|
| Takeover | Coordinator reads the project's current state and roadmap first ([AGENTS](AGENTS.md)). Warnings the rounds omit: the self tick ([start](COORDINATOR-START.md#dispatch-and-wakes)). Waits: [one rule](TEST-RULES.md#waiting). |
| Current task | Lane or helper opens only the assigned plan, its progress, touched files and corresponding tests in its authorized tree. Use the current status and exact claim before resuming. |
| Lane status and returns | Lead uses its own main-dev `.planning/workstreams/dev/lanes/<id>.json` and `.deploy-temp/lane-inbox/<id>/`. Follow [lead pickup](WORKER-CARD.md) and the [lane-card rules](TEST-RULES.md#lane-cards); tracks and the daily landing: [tracks](TEST-RULES.md#tracks). The publisher generates NOW. |
| Groups | Group sessions follow [short round rules](COORDINATOR-START.md#order-18-overrides-older-startup-and-polling-routines) with their own report. Preserve live claims at restart. |
| Free places | Coordinator uses [parallel work](PARALLEL-WORK.md): how a helper is named, the order of stages, holds with a date. |
| Claims and slots | Leads use [ownership](SESSION-COORDINATION.md#plan-ownership-and-loop-check), [heavy job rules](SESSION-COORDINATION.md#heavy-run-admission) and [second PC](SESSION-COORDINATION.md#old-pc). Measured test concurrency at a time. Parallel second-PC suites on exact commits. |
| Rule changes | Follow [the coordinator card](COORDINATOR-START.md#weekly-usage) for weekly usage, immediate verification and automatic commits by path. Trim the cards daily. Use the [worker card](WORKER-CARD.md#save-and-test) for local tests. |
| Lane catch-up | Sole writer uses [§9 step 2](ACP-FOR-CODEX.md#9-the-merge-procedure-a-lane-into-dev) under [order 19](WORKER-CARD.md#order-19-lane-catch-up). Apply [landing order](COORDINATOR-START.md#order-19-landing-sequence) and check 0. After a dev merge use [catch-up](TEST-RULES.md#catch-up). For recurrence see [lessons](LESSONS.md#2026-12-13). |
| Planning and landing | Separate fresh planner and checker use [planning gate](SESSION-COORDINATION.md#planning-gate-order-13). Fresh merge session uses [five checks](COORDINATOR-START.md#five-merge-checks--one-deep-review-at-landing) and [merge procedure](ACP-FOR-CODEX.md#9-the-merge-procedure-a-lane-into-dev). One line per session. Coordinator alone decides and lands. |
| Test requirements | Lead uses the [test rules](TEST-RULES.md#correct-tests), [landing and release checks](TEST-RULES.md#landing-and-release), [START and END](ACP-FOR-CODEX.md#84-start-and-end-gates), [tester acceptance](SESSION-COORDINATION.md#acceptance-and-reporting) and the assigned plan’s stricter checks. |
| Protected changes | Executor checks owner rules, assigned approvals and the plan context before edits. For refreshed UI use the project's UI hand-off note. For approved model text use the project's prompt-change history. |
| Questions and transport | Leads raise requests in their own JSON. Coordinator asks immediately in chat and records exact [answers](../workstreams/dev/OWNER-QUESTIONS.md). Only authorized report tooling reads own session logs and `state_5.sqlite` read-only for numeric context and compaction data. |

Newer owner orders govern when an older section differs.
