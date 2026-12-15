#!/usr/bin/env bash
# main PC test-slot queue shared by EVERY Claude session (dev lanes, side projects A and B, UI). Rule: lanes work in
# in parallel on light work. One heavy job. Add its stop line to its measured peak.
# Exclusive signed-in walks stop below 2 GiB free. Builds and suites stop below 4 GiB.
# Fully loaded signed-in app walk only: pause every other heavy job, then use
# bash scripts/framework/gate-slot.sh --signed-in-walk <label> bash --noprofile --norc -i
# The walk has its own measured peak. Never run builds or suites in its shell.
# After a stop change the setup or report the blocker in the same round. Never retry unchanged.
# Usage (Git Bash):  bash ~/.claude/gate-slots/gate-slot.sh <lane-label> <command> [args...]
#   waits for the slot, runs the command in the current folder, frees the slot, exits with the command's exit code.
# Wrap ONLY heavy runs with it: one vitest config, a playwright run, next build, tsc, a render batch.
# Light commands (git, grep, a single test file) need no slot. Never hold a slot while waiting for something else.
# See who holds what:  ls ~/.claude/gate-slots/slot-*/  (each has an "owner" file)
#
# acp.13 (versioned source: scripts/framework/gate-slot.sh in the repository; the live copy is the one above):
#  - Liveness across sessions: the owner file records winpid=N, the WINDOWS pid of this script's bash (cat /proc/$$/winpid),
#    and a holder is judged alive by asking Windows (tasklist: the pid must be a bash.exe, because Windows reuses pids),
#    never by kill -0 on a Git Bash pid. An owner file WITHOUT winpid= (the older format) counts as alive until it is
#    4 hours old; an owner file WITH winpid= is never judged by age.
#  - Fairness: first come, first served. Each waiter takes a ticket in $DIR/queue/ named <sortable timestamp>-<winpid> and
#    touches it every poll; only the oldest LIVE ticket may take a free slot (or reclaim a dead holder's slot); tickets whose
#    winpid is gone or that were not touched for 3 polls (marked v=3 in the file) are removed; a waiter whose own ticket
#    vanished re-creates it. A queue folder that cannot be written ends with exit 3 and a message naming the folder.
#    It polls every 5 s (GATE_SLOTS_POLL overrides it, for tests).
#  - The slot is removed at exit only when its owner file still holds our winpid.
#  - GATE_SLOTS_DIR and GATE_SLOTS_MAX support temporary test queues.
#  - GATE_SLOTS_OFF=1 (the owner's off switch): run the command directly with no slot; its exit code passes through.
#  - Deploy ONLY as: write gate-slot.sh.new, then mv -f it over gate-slot.sh (a new file object). Bash re-reads a script
#    file from its offset after every child process, so an in-place write breaks the copies that are running. The whole
#    body is inside main() and the last line is `main "$@"; exit $?`, so bash parses the whole file before it runs anything.
launch_job() {
  local runtime shell
  runtime="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/heavy-run.cjs"
  shell=$BASH
  if command -v cygpath >/dev/null 2>&1; then
    shell=$(cygpath -aw "$BASH")
    runtime=$(cygpath -aw "$runtime")
  fi
  local tracked=""
  if [ "$DIR" = "${HOME}/.claude/gate-slots" ]; then tracked=$label; fi
  ACP_GATE_LABEL="$tracked" ACP_PREV_ARG_CONV="${MSYS2_ARG_CONV_EXCL-}" MSYS2_ARG_CONV_EXCL='*' node "$runtime" "${mode[@]}" "$shell" "$@"
}
main() {
  DIR=${GATE_SLOTS_DIR:-${HOME}/.claude/gate-slots}
  MAX=1
  if [ "$DIR" != "${HOME}/.claude/gate-slots" ]; then MAX=${GATE_SLOTS_MAX:-1}; fi
  POLL=${GATE_SLOTS_POLL:-5}
  local -a mode=()
  # Only explicitly restart-safe background helpers. Never put a heavy job here.
  if [ "${1-}" = --restartable ]; then
    [ "$#" -ge 4 ] && [[ "$2" =~ ^[0-9]+$ ]] || { echo "usage: --restartable <distance> <label> <command...>" >&2; return 2; }
    mode=(--restartable "$2"); label=$3; shift 3
    launch_job "$@"; return $?
  fi
  if [ "${1-}" = --signed-in-walk ]; then
    if [ "$DIR" != "${HOME}/.claude/gate-slots" ] || [ "${GATE_SLOTS_OFF:-}" = 1 ]; then
      echo "gate-slot: signed-in walk requires the shared exclusive slot" >&2; return 2
    fi
    mode=(--signed-in-walk); shift
  fi
  label=${1:?usage: gate-slot.sh <lane-label> <command...>}; shift
  [ $# -gt 0 ] || { echo "gate-slot: no command given" >&2; return 2; }
  if [ "${GATE_SLOTS_OFF:-}" = 1 ]; then
    echo "gate-slot: GATE_SLOTS_OFF=1, running $label without a slot" >&2
    "$@"
    return $?
  fi
  mkdir -p "$DIR/queue" 2>/dev/null || { echo "gate-slot: cannot write the queue folder $DIR/queue (is it writable?); set GATE_SLOTS_DIR to a writable folder or GATE_SLOTS_OFF=1" >&2; return 3; }

  mywin=$(cat "/proc/$$/winpid" 2>/dev/null)
  [ -n "$mywin" ] || mywin=$$

  # alive_win N: 0 when Windows lists a bash process N (or when it cannot be asked: never reclaim on doubt), 1 when it is gone
  # or now belongs to another program (pid reuse).
  alive_win() {
    local n=$1 o
    [ -n "$n" ] || return 0
    if ! command -v tasklist >/dev/null 2>&1; then kill -0 "$n" 2>/dev/null; return; fi
    o=$(tasklist //FI "PID eq $n" //NH 2>/dev/null) || return 0
    [ -n "$o" ] || return 0
    printf '%s\n' "$o" | grep -Eiq "^[[:space:]]*(bash|sh)\.exe[[:space:]]+$n([[:space:]]|\$)"
  }

  mine=""
  ticket=""
  cleanup() {
    # remove the slot only when it is still ours (its owner file holds our winpid)
    if [ -n "$mine" ] && grep -q " winpid=$mywin " "$mine/owner" 2>/dev/null; then rm -rf "$mine"; fi
    [ -n "$ticket" ] && rm -f "$ticket"
    return 0
  }
  trap cleanup EXIT
  trap 'cleanup; exit 130' INT
  trap 'cleanup; exit 143' TERM

  ticket_body="$label winpid=$mywin start=$(date -u +%FT%TZ) v=3"
  write_ticket() {
    printf '%s\n' "$ticket_body" > "$ticket" 2>/dev/null || { echo "gate-slot: cannot write a ticket in $DIR/queue; set GATE_SLOTS_DIR to a writable folder or GATE_SLOTS_OFF=1" >&2; exit 3; }
  }
  ticket="$DIR/queue/$(date +%s%N)-$mywin"
  write_ticket
  stale=$(( POLL * 3 + 2 ))

  waited=0
  while :; do
    # our own ticket: touch it every poll; recreate it when it vanished
    if [ -f "$ticket" ]; then touch "$ticket" 2>/dev/null; else write_ticket; fi
    # dead tickets (winpid gone, not a bash, or untouched for 3 polls) are removed by every waiter; the oldest live one is the head
    head=""
    now=$(date +%s)
    for t in $(ls "$DIR/queue" 2>/dev/null | sort); do
      w=${t##*-}
      if [ "$DIR/queue/$t" != "$ticket" ]; then
        if ! alive_win "$w"; then rm -f "$DIR/queue/$t"; continue; fi
        if grep -q ' v=3' "$DIR/queue/$t" 2>/dev/null; then
          tm=$(stat -c %Y "$DIR/queue/$t" 2>/dev/null || echo "$now")
          if [ $(( now - tm )) -gt "$stale" ]; then rm -f "$DIR/queue/$t"; continue; fi
        fi
      fi
      head=$t; break
    done
    if [ "$head" = "$(basename "$ticket")" ]; then
      for i in $(seq 1 "$MAX"); do
        s="$DIR/slot-$i"
        if mkdir "$s" 2>/dev/null; then
          mine="$s"
          printf '%s pid=%s winpid=%s start=%s cwd=%s cmd=%s\n' "$label" "$$" "$mywin" "$(date -u +%FT%TZ)" "$PWD" "$*" > "$s/owner"
          break 2
        fi
        # reclaim a slot whose holder died (winpid gone); an owner file without winpid= only when older than 4 hours
        if [ -f "$s/owner" ]; then
          wp=$(sed -n 's/.* winpid=\([0-9]*\) .*/\1/p' "$s/owner")
          if [ -n "$wp" ]; then
            if ! alive_win "$wp"; then rm -rf "$s"; fi
          else
            age=$(( $(date +%s) - $(stat -c %Y "$s/owner" 2>/dev/null || echo 0) ))
            if [ "$age" -gt 14400 ]; then rm -rf "$s"; fi
          fi
        elif [ -d "$s" ]; then
          age=$(( $(date +%s) - $(stat -c %Y "$s" 2>/dev/null || echo 0) ))
          [ "$age" -gt 60 ] && rm -rf "$s"
        fi
      done
    fi
    [ $((waited % 600)) -eq 0 ] && echo "gate-slot: $label waiting for a free slot ($(ls -d "$DIR"/slot-* 2>/dev/null | wc -l)/$MAX busy)" >&2
    sleep "$POLL"; waited=$((waited + POLL))
  done
  # the slot is mine: leave the queue so the next ticket can move up
  rm -f "$ticket"; ticket=""
  echo "gate-slot: $label got $(basename "$mine") after ${waited}s" >&2
  # Keep Git Bash argument translation on the actual command, not the monitor.
  launch_job "$@"
  return $?
}
main "$@"; exit $?
