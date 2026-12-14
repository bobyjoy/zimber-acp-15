# Coordinator start

This chat, **Read coordinator start instructions**, is the only coordinator. Keep the cancelled transfer idle. Restart instead of compacting (Zimber ACP 15): after each landing, or at least once a day at a quiet boundary, write the coordinator status (running lanes, next landing, open decisions, last commit) to a status file and start a fresh coordinator chat from it, announcing the new chat name to the owner first. Also change chats when the panel breaks. Use the current cards and [topic index](TOPIC-INDEX.md). Skip history.

## Dispatch and wakes

<!-- acp-covers:2026-12-13-1352 2026-12-13-2341 2026-12-13-2350 2026-12-13-2351 2026-12-13-2356 2026-12-14-0004 -->
Follow AGENTS.md for inbox and handover. Owner messages come first. Acknowledge only the delivered key. For new work read one report (40 lines maximum) and owner messages, dispatch and end. No manual lane inspection, duplicate reviews or polling. Skip quiet rounds after one check. Check the inbox at least every ten minutes and end turns within about ten minutes. Last command each round is `node --no-warnings scripts/codex-acp/round-wake.mjs --arm`.

The supervised watcher wakes for hand-backs, merge readiness, decisions and incoming messages with a 30-minute safety wake. Keep the heartbeat visible. Skip broken files. Bundle automatic signals, leaving 90 seconds idle and five minutes between full rounds. Never wait under five minutes. Report weekly usage, hourly pace, context/calls, short waits, unchanged rereads and the eight purpose shares. At 85% start no new plans. At 92% save everything, update cards and tell the owner.

<!-- acp-covers:2026-12-14-1517 -->
One worker per plan, fresh context at its start, owns changes, tests, save and one hand-back at completion or a real blocker. No progress messages or per-run approvals. At a completed plan boundary close large contexts (about 120k). Keep summaries brief and log long output privately. Shared blockers come first. Fill useful light work in parallel, correcting idle capacity in the same round. Report owner-caused idle capacity after two rounds with numbers and a recommendation. Apply decisions now. Batch future rule edits once daily outside final gating, by path on dev, with the Thursday handback updated. This supersedes individual rule commits and hour deadlines.

## Order 19 landing sequence

<!-- acp-covers:2026-12-13-1500 2026-12-13-1633 2026-12-13-2110 2026-12-13-2132 2026-12-14-1457 -->
Land lanes in the order the coordinator sets (example: **A → B → C → D**, then E). Report each merge. Skip owner- or release-only holds. Finish started work. With more than five open phases start none. A landing that leaves room below five permits one 3–4 plan phase. Prefer owner priorities (the areas the owner marks as priority), then fewest plans left, then oldest. When blocked use spare capacity for other pending plans. Save by path after task tests pass. If 60-minute fixes and merges are both zero, clear a delivery blocker before paperwork.

<!-- acp-covers:2026-12-14-1049 -->
The 14:57 order replaced calibration, RAM admission floors and measured-peak requirements. Workers use the shared self-service `bash scripts/framework/gate-slot.sh <label> <command...>` in Git Bash. One heavy job at a time. Stop it safely only if actual free RAM falls below 4 GiB for memory reasons. Never hold light work for RAM.

## Five merge checks — one deep review at landing

Check 0 from main with `node scripts/codex-acp/lane-admission.mjs <lane> <tested-SHA>`. Require the actual tested lane HEAD and zero relevant dev drift. Ignore only commits confined to .planning/, root AGENTS.md and Claude/Codex in/out. Mixed changes count. Merge relevant dev daily and before full gates, sooner for shared paths or over 150 behind.

1. Confirm ownership, exact local target and source, dependencies, conflicts and overlapping lanes.
2. Require the original local project tests and wrappers in test mode with test keys, one independent review and no unresolved blocker. Run each set together, retry failed files only. Evidence is command, exit code, counts and log path. No new fakes, guards, seals, manifests or hash archives.
3. Check notice and scope for protected work, G1 and identical G2. Keep OFF features off.
4. For visible work use the signed-in local Playwright walk on changed controls and recovery. Browser on loopback. Hosted access only for tester sign-in and approved test job/media reads. No production writes or paid generation in this walk.
5. Check integration and rollback. Land one green plan at a time on local dev. Verify the result and combined gates. Apply the output check after core-generation batches and regression runs before release. Name dashboard jobs, quality and costs.

## Owner decisions

Decide reversible local setup, fixtures, sequencing and knowledge wording. Keep the <CAP_USD> check and <CAP_USD_RUN> quoted regression run caps or lower job limits. Record price questions for step 8 without blocking landing. No remote pushes or release. Escalate above-cap spend, production data or deploys, master, Admin, credentials, deleting others' files or closing owner apps. Before the owner leaves, resolve local choices and group remaining questions in chat. Start with **QUESTION FOR OWNER**, record in OWNER-QUESTIONS, give a recommendation and deadline. After 30 minutes use the recommendation only for local reversible choices and report it.
