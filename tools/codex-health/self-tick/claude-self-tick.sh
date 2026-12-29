#!/bin/bash
# 30-minute self check of the coordinator side (read-only except the recorded efficiency audit and, on a low disk, the cleanup tool you set). Prints a compact status.
# Settings: ACP_MAIN_REPO (default: the current repository), ACP_HOME_BRANCH (default: dev), ACP_EXTRA_TREES (more checkouts,
# comma-separated). Run it from anywhere inside the repository; tick-watch.mjs can run it and wake the model on new lines only.
HERE=$(cd "$(dirname "$0")" && pwd)
command -v cygpath >/dev/null 2>&1 && HERE=$(cygpath -m "$HERE")
REPO=${ACP_MAIN_REPO:-$(git rev-parse --show-toplevel 2>/dev/null)}
[ -n "$REPO" ] || { echo "self tick: set ACP_MAIN_REPO or run inside the repository"; exit 2; }
export ACP_MAIN_REPO="$REPO"
BASE=${ACP_HOME_BRANCH:-dev}
quiet() { grep -v -E "UNDICI|trace-warn"; }
echo "== $(date '+%H:%M') self tick"
command -v powershell >/dev/null 2>&1 && powershell -NoProfile -Command "\$o=Get-CimInstance Win32_OperatingSystem; 'memory free {0:N1} GB' -f (\$o.FreePhysicalMemory/1MB)" 2>/dev/null
df -h "$REPO" | tail -1 | awk '{print "disk free " $4}'
echo "-- queued runs"
IFS=, read -r -a TREES <<<"$REPO,${ACP_EXTRA_TREES:-}"
for tree in "${TREES[@]}"; do for q in "$tree"/.deploy-temp/*/armed; do [ -f "$q/armed.jsonl" ] || continue
  echo "   $(basename "$(dirname "$q")")"; tail -2 "$q/armed.jsonl" | cut -c1-230; for e in "$q"/*.exit; do [ -f "$e" ] && echo "   $(basename "$e"): $(head -c 80 "$e" | tr '\n' ' ')"; done
done; done
echo "-- gate"; for g in "$HOME"/.claude/gate-slots/slot-1/owner "$HOME"/.claude/gate-slots/queue/*; do [ -f "$g" ] && echo "   $(head -c 90 "$g")"; done
echo "-- latest heavy completions"; ls -t "$REPO/.deploy-temp/heavy-completions" 2>/dev/null | head -3
echo "-- agent contexts (limit 300k: a helper hands over only above it and with more than about 40 calls left)"; node "$HERE/agent-context.cjs" 2>&1 | quiet
echo "-- worktrees (merged into $BASE and clean = cleanup candidates)"; git -C "$REPO" worktree list --porcelain | awk '/^worktree /{w=substr($0,10)} /^HEAD /{print w"|"$2}' | { n=0; m=0; while IFS="|" read -r w h; do n=$((n+1)); git -C "$REPO" merge-base --is-ancestor "$h" "$BASE" 2>/dev/null && [ -z "$(git -C "$w" status --porcelain 2>/dev/null | grep -v '^??')" ] && m=$((m+1)); done; echo "   $n worktrees, $m merged and clean"; }
echo "-- $BASE"; git -C "$REPO" log -3 --format='   %h %cr %s' "$BASE" 2>/dev/null | cut -c1-140
node "$HERE/stall-guard.mjs" 2>&1 | quiet
node "$HERE/disk-keeper.mjs" 2>&1 | quiet
node "$HERE/tick-extras.cjs" 2>&1 | quiet
node "$HERE/load-check.mjs" 2>&1 | quiet
[ -f "$REPO/scripts/framework/wake-steps.mjs" ] && node "$REPO/scripts/framework/wake-steps.mjs" --line --hours 6 2>&1 | quiet
[ -f "$REPO/scripts/framework/helper-load.mjs" ] && (cd "$REPO" && node scripts/framework/helper-load.mjs --line 2>&1 | quiet)
# Who holds the memory, how the small-run line stands, and when a progress table is due (scripts/codex-acp, when installed).
[ -f "$REPO/scripts/codex-acp/memory-holders.mjs" ] && node "$REPO/scripts/codex-acp/memory-holders.mjs" 2>&1 | quiet
[ -f "$REPO/scripts/codex-acp/light-run.mjs" ] && node "$REPO/scripts/codex-acp/light-run.mjs" --status 2>&1 | quiet | sed -E 's/^(HIGH LOAD: small runs wait over [0-9]+ min) \((.*)\); group.*/\1; group test files into one run, start no new builder\nsmall runs: \2/'
[ -f "$REPO/scripts/codex-acp/left-runs.cjs" ] && node "$REPO/scripts/codex-acp/left-runs.cjs" 2>&1 | quiet
# One line when one kind of big job made the others wait, at most once in 6 hours.
[ -f "$REPO/scripts/codex-acp/big-jobs.mjs" ] && node "$REPO/scripts/codex-acp/big-jobs.mjs" --tick 2>&1 | quiet
[ -f "$REPO/scripts/codex-acp/owner-report.mjs" ] && [ -f "$REPO/.planning/workstreams/dev/OWNER-REPORT.json" ] && (cd "$REPO" && node scripts/codex-acp/owner-report.mjs --due 2>&1 | quiet)
(cd "$REPO" && [ -f scripts/framework/efficiency.mjs ] && timeout 120 node scripts/framework/efficiency.mjs --due 6 --record 2>&1 | quiet)
exit 0
