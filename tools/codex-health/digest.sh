#!/usr/bin/env bash
# The monitor's digest tick (monitor kit v7, run under scripts/framework/tick-watch.mjs). Prints a short digest; the full
# coord-health and speed-check outputs go to files next to the evidence folder. Wake lines: ALARM*, landings, receipts, errors
# (rules.json). A quiet run costs no model tokens. Read only: it never writes into a Codex tree.
# Usage: bash digest.sh [coordinator-thread-id]     (or set CODEX_COORDINATOR_THREAD)
# Settings: ACP_MAIN_REPO (the main checkout; default the current folder), ACP_CHECK_DIR (where the full outputs go; default
# <repo>/.deploy-temp/claude-codex-check), ACP_CLAUDE_LOGS (the monitor session's own log folder; the CLAUDE SELF line is skipped while the folder is absent), ACP_TRACKS_BOARD (a tracks board file to watch; default .planning/TRACKS.md, skipped
# when absent).
SP="$(cd "$(dirname "$0")" && pwd)"                      # this folder (coord-health.cjs, speed-check.mjs, tokloops.mjs, fixwatch.mjs)
REPO="${ACP_MAIN_REPO:-$PWD}"
D="${ACP_CHECK_DIR:-$REPO/.deploy-temp/claude-codex-check}"
# Claude's own session logs, for the CLAUDE SELF line: <HOME>/.claude/projects/<PROJECT> (the folder Claude Code keeps for this project).
CLAUDE_LOGS="${ACP_CLAUDE_LOGS:-$HOME/.claude/projects/<PROJECT>}"
COORD="${1:-${CODEX_COORDINATOR_THREAD:-}}"
[ -n "$COORD" ] || { echo "usage: bash digest.sh <coordinator thread id> (or set CODEX_COORDINATOR_THREAD)"; exit 2; }
mkdir -p "$D"
cd "$REPO" || exit 1
G="git --no-optional-locks"                              # a plain git status takes the index lock a worker may need
NODE_NO_WARNINGS=1 timeout 300 node "$SP/coord-health.cjs" "$COORD" > "$D/health-full.txt" 2>&1
echo "== CODEX CHECK DIGEST $(date +%H:%M) (full: $D/health-full.txt) =="
grep -a -E "^(LAST SAID|OWNER QUESTIONS|CHAT QUESTIONS|BOARD NOW|SECOND PC|OLD PC|MEMORY free|LAST LANDING|QUEUED|EFFICIENCY)" "$D/health-full.txt" | cut -c1-260
grep -a -E "^OWNER QUESTIONS open [1-9]|OPEN [1-9]" "$D/health-full.txt" >/dev/null && echo "ALARM-OWNER a question to the owner is open"
B=$(grep -a -oE "BOARD NOW [0-9]+ lines" "$D/health-full.txt" | grep -oE "[0-9]+"); [ -n "$B" ] && [ "$B" -gt 60 ] && echo "ALARM-BOARD the NOW board is over its 60-line limit"
BOARD="${ACP_TRACKS_BOARD:-.planning/TRACKS.md}"
if [ -f "$BOARD" ]; then
  echo "== TRACKS =="
  # Read only: Codex's own tick writes the board; the checker never runs the track tools (they rewrite it).
  grep -a -E "^Updated:|^\| [0-9]{4} " "$BOARD" | cut -c1-200
  U=$(grep -a -oE "^Updated: [0-9T:.-]+Z" "$BOARD" | cut -c10-); [ -n "$U" ] && [ $(( $(date +%s) - $(date -d "$U" +%s) )) -gt 5400 ] && echo "ALARM-TRACKS the tracks board is over 90 minutes old (Codex's tick may have stopped)"
fi
echo "== dev first-parent merges, last 35 min (plan lanes straight into dev are violations) =="
$G log --first-parent --since="35 minutes ago" --format="%h %s" dev | cut -c1-160
# A plan merge straight into dev is a violation only when it changes app files; ACP and record changes may land directly.
for M in $($G log --first-parent --merges --since="35 minutes ago" --format="%h" dev); do S=$($G log -1 --format="%s" $M); echo "$S" | grep -q -i -E "^merge\([0-9]" || continue; APP=$($G diff --name-only $M^1 $M | grep -v -E "^(\.planning/|\.claude/|scripts/codex-acp/|scripts/framework/|Claude (in|out)/|Codex (in|out)/)" | head -3 | tr '\n' ' '); [ -n "$APP" ] && echo "ALARM-TRACKS plan lane with app files merged straight into dev: $M $S ($APP)" || echo "dev merge $M is ACP or records only (allowed): $S"; done
echo "== Codex ACP status =="; NODE_NO_WARNINGS=1 timeout 60 node scripts/codex-acp/status.mjs 2>&1 | tail -2
NODE_NO_WARNINGS=1 timeout 180 node "$SP/speed-check.mjs" > "$D/speed-full.txt" 2>&1; echo "(speed check: $D/speed-full.txt)"
NODE_NO_WARNINGS=1 timeout 170 node "$SP/tokloops.mjs" 30 "$COORD" "$D/measures.json" 2>&1 | grep -v -E "UNDICI|trace-warn|ExperimentalWarning" | cut -c1-300
NODE_NO_WARNINGS=1 timeout 60 node "$SP/fixwatch.mjs" "$D/measures.json" "$D/fixwatch-state.json" 2>&1 | grep -v -E "UNDICI|trace-warn|ExperimentalWarning"
# The monitor's own cost, measured like Codex's: the newest main session file of this project, last 30 minutes.
S=$(ls -t "$CLAUDE_LOGS"/*.jsonl 2>/dev/null | head -1); F=$(date -u -d "30 minutes ago" +%Y-%m-%dT%H:%M:%SZ)
[ -n "$S" ] && NODE_NO_WARNINGS=1 timeout 60 node "$SP/dig/myturns.mjs" "$S" "$F" 2>&1 | grep -E "^(TOTAL|SUM)" | sed 's/^/CLAUDE SELF /'
# Development pace: a token fix must not slow development. Code = anything outside records and exchange folders.
C=$($G log --all --since="60 minutes ago" --format=%h -- . ':!.planning' ':!Claude out' ':!Codex out' ':!Claude in' ':!Codex in' | sort -u | wc -l)
echo "PACE code commits on all branches, last 60 min: $C | track landings: see TRACKS and LAST LANDING"
[ "$C" -eq 0 ] && echo "ALARM-PACE no code commit on any branch in 60 minutes"
echo "(checklist: $SP/CHECKLIST.md | next check: $D/NEXT-CHECK.md)"
