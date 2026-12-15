#!/usr/bin/env bash
# 30-minute monitor tick (Zimber ACP 15.1; the speed check is new in 15.2). Start it from the monitoring Claude Code session as a BACKGROUND command:
#   bash tools/codex-health/tick.sh 1800
# It sleeps, prints the checklist and the health report, then exits. The exit is what wakes the Claude session, which then
# reports and starts the next tick in the same turn (one tick at a time; a tick is only restarted by the turn it woke).
# Needs: CODEX_COORDINATOR_THREAD (the coordinator's Codex thread id) and ACP_MAIN_REPO (the main checkout). See README.md.
HERE=$(cd "$(dirname "$0")" && pwd)
sleep "${1:-1800}"
OUT="${TMPDIR:-/tmp}/coord-health-$(date +%H%M).txt"
NODE_NO_WARNINGS=1 node "$HERE/coord-health.cjs" "${CODEX_COORDINATOR_THREAD:-}" > "$OUT" 2>&1
NODE_NO_WARNINGS=1 node "$HERE/speed-check.mjs" >> "$OUT" 2>&1
cat <<'LIST'
== MONITOR CHECKLIST: cover EVERY area in the report (Good / Wrong + cause / Do + a paste-text for the coordinator) ==
FIRST: start the next tick (background, 1800) in this same turn, before writing the report.
1 Safety: pushes, deploys, production database writes, paid runs, faked or offline test setups, the owner's programs touched.
2 Delivery: landings since the last check, time since the last landing, what blocks the next one (read the lane's blocker and the rule's date first).
3 Decisions: the coordinator's merge order and worker assignments. Point out a wrong one with evidence; never assign work yourself.
4 Capacity: idle minutes of every machine and whether eligible work exists, active workers, the heavy-job slot, free RAM, free disk.
5 Token efficiency: coordinator share and context per call, cache hit %, unchanged re-reads, repeated calls, polling, outputs >30 KB,
  compactions, new top-level chats, purpose split (tools/token-split.mjs), weekly % and pace against the reset.
6 Rules: owner orders written where they take effect (cards, scripts, wake texts), not only in a lessons file; no older rule contradicting them.
7 Open questions to the owner; the coordinator's replies to receipt.
8 Speed (the SPEED CHECK section): rebuilds with no app change, walk-build minutes, dev merges with no app files, time since the
  last landing, ACP files left uncommitted, lanes over the step-aside budget. Name each as OK or MISS with its evidence.
9 Project risks you were told to watch (example: a production-mode local server must not run scheduled jobs against shared data).
LIST
cat "$OUT"
