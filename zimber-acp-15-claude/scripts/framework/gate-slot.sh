#!/usr/bin/env bash
# The main checkout's shared queue admits measured suites together when memory permits.
# Builds, real-app walks, unknown commands and unmeasured jobs take exclusive turns.
# Exclusive signed-in walks stop below 2 GiB free. Builds and suites stop below 4 GiB.
# Fully loaded signed-in app walk only: pause every other heavy job, then use
# bash scripts/framework/gate-slot.sh --signed-in-walk <lane>-walk bash --noprofile --norc -i
# The walk has its own measured peak. Never run builds or suites in its shell.
# A walk on a production build that buys nothing shares its turn with measured tests and an app build:
# bash scripts/framework/gate-slot.sh --signed-in-walk <lane>-walk --next-start --free-look bash --noprofile --norc -i
# After a stop change the setup or report the blocker in the same round. Never retry unchanged.
# Usage (Git Bash):  bash '<REPO>/scripts/framework/gate-slot.sh' <lane-label> <command> [args...]
#   waits for the slot, runs the command in the current folder, frees the slot, exits with the command's exit code.
#   A copy in another tree (a lane worktree, another repository) joining the shared queue re-executes the main
#   checkout's copy with the same arguments, so one copy orders the queue (ACP_GATE_MAIN_HOP stops a loop).
# Wait for memory (measured queue): gate-slot.sh --wait-until=2026-12-18T21:00:00Z <label> <command...>
#   (the option may also stand right after --landing-build or --signed-in-walk; at most 12 hours ahead, else exit 2).
#   A RAM shortfall keeps the ticket queued and re-checks every poll until free RAM fits (the command runs) or the time
#   passes (exit 75 with the reason). A disk shortfall still ends at once (75). Without the flag the head waits for RAM too,
#   up to 45 minutes from its first shortfall (acp.47); --wait-until=<now> refuses at once.
#   ACP_GATE_LIST_UNTIL=<ISO> (acp.64, landing-carry): while a running job excludes a job of a list (a signed-in walk, a build), its
#   --wait-until starts again, up to that end of the whole list.
#   While a waiter waits, a smaller measured job that fits may pass it (and a ticket behind it that waits for no memory and is
#   over a minute old: that one starts after the waiter anyway); the nearest lane only while nothing measured runs
#   and it cannot fit (acp.29; heavy-memory.cjs decides);
#   a head that waits only for running measured suites leaves TICKET.head.json, and one measured suite behind it whose
#   recorded run time ends before that head could start runs beside them (acp.30 backfill; ACP_GATE_BACKFILL=0 off);
#   a ticket behind a waiter tries at most every 30 s.
# What waiting costs (acp.45): one ticket per poll looks at the queue for all (take_look: the order, who lives, who may pass) and
#   writes $DIR/look; every other ticket only sleeps and reads that file, inside its own Bash, without starting a program. The
#   head, and a ticket the look names, still tries for admission, and only the admission decides, under its lock. The head looks
#   and tries inside one program that stays until its turn comes (acp.48, attend; before, 7.5 programs a second for one waiting
#   ticket). The look belongs to nobody: any other ticket takes the next one when the last is two polls old, names a head that
#   left, or was removed (a job that starts or ends removes it, so the next head tries within seconds). A ticket that dies while
#   it looks leaves only its claim, a name good for two polls. Older copies (acp.45 to acp.47) read and write the same look, those
#   before them look for themselves; all share the queue folder, touch their tickets and ask the same admission, side by side.
# Wrap ONLY heavy runs with it: one vitest config, a playwright run, next build, tsc, a render batch.
# Light commands (git, grep, a single test file) need no slot. Never hold a slot while waiting for something else.
# The changed-files type check (heavy-tsc-changes.cjs, also inside a bash -c line or a script) is refused with exit 2 before any
#   ticket: it takes about a minute and codex-acp/light-types.mjs runs it outside the queue (acp.46). The whole type check stays.
#   ACP_ALLOW_QUEUED_TYPES=1 queues it anyway, for a landing that needs it.
# See who holds what:  ls ~/.claude/gate-slots/slot-*/  (each has an "owner" file)
#
# Queue compatibility:
#  - Liveness across sessions: the owner file records winpid=N, the WINDOWS pid of this script's bash (cat /proc/$$/winpid),
#    and a holder is judged alive by asking Windows (tasklist: the pid must be a bash.exe, because Windows reuses pids),
#    never by kill -0 on a Git Bash pid. An owner file WITHOUT winpid= (the older format) counts as alive until it is
#    4 hours old; an owner file WITH winpid= is never judged by age.
#  - Fairness: FIFO except bounded step-aside for closer lanes. Each waiter takes a ticket in $DIR/queue/ named <sortable timestamp>-<winpid> and
#    touches it every poll (by writing the same bytes again, no program needed); only the first eligible LIVE ticket may take a free
#    slot (or reclaim a dead holder's slot); tickets whose winpid is gone or that were not touched for 3 polls plus 30 s (marked
#    v=3 in the file; the margin covers slow tasklist calls, acp.14 N7) are removed; a waiter whose own ticket
#    vanished re-creates it. A queue folder that cannot be written ends with exit 3 and a message naming the folder.
#    It polls every 5 s (GATE_SLOTS_POLL overrides it, for tests).
#  - The slot is removed at exit only when its owner file still holds our winpid.
#  - GATE_SLOTS_MAX controls temporary queues only. Existing wrappers setting it to 1
#    still use measured admission on the shared queue.
#  - GATE_SLOTS_OFF=1 (the owner's off switch): run the command directly with no slot; its exit code passes through.
#  - Deploy ONLY as: write gate-slot.sh.new, then mv -f it over gate-slot.sh (a new file object). Bash re-reads a script
#    file from its offset after every child process, so an in-place write breaks the copies that are running. The whole
#    body is inside main() and the last line is `main "$@"; exit $?`, so bash parses the whole file before it runs anything.
launch_job() {
  local runtime shell arg
  local -a entry=() command=()
  runtime="${frozen:-$framework}/heavy-run.cjs"
  if [ -n "$attempt" ]; then
    runtime="$frozen/heavy-ticket.cjs"
    entry=(run "$attempt")
  fi
  for arg in "$@"; do
    if [ -n "$frozen" ] && { [ "$arg" = "$framework/next-16-typecheck.cjs" ] || [ "$arg" = "$native/next-16-typecheck.cjs" ]; }; then
      arg="$frozen/next-16-typecheck.cjs"
    fi
    command+=("$arg")
  done
  shell=$BASH
  if command -v cygpath >/dev/null 2>&1; then
    shell=$(cygpath -aw "$BASH")
    runtime=$(cygpath -aw "$runtime")
  fi
  local tracked="" queue_ticket="" candidate="" owner=""
  if [ "$MAX" = measured ]; then
    tracked=$label
    if [ "${mode[0]-}" != --restartable ]; then
      queue_ticket=$ticket; candidate=$mine
      if command -v cygpath >/dev/null 2>&1; then
        queue_ticket=$(cygpath -aw "$ticket")
        candidate=$(cygpath -aw "$mine")
      fi
      owner="$label pid=$$ winpid=$mywin start=$(date -u +%FT%TZ) cwd=$PWD cmd=$*"
    fi
  fi
  local -a waitarg=()
  [ -n "$until_iso" ] && [ -n "$tracked" ] && waitarg=("--wait-until=$until_iso")
  ACP_GATE_TICKET="$queue_ticket" ACP_GATE_CANDIDATE="$candidate" ACP_GATE_OWNER="$owner" \
    ACP_GATE_LABEL="$tracked" ACP_PREV_ARG_CONV="${MSYS2_ARG_CONV_EXCL-}" MSYS2_ARG_CONV_EXCL='*' node "$runtime" "${entry[@]}" "${waitarg[@]}" "${mode[@]}" "$shell" "${command[@]}"
}
# front ID ARGS...: the one process the caller waits for. The waiting ticket itself is a child, because a Git Bash that Windows ends
# (Stop-Process, taskkill, process.kill) gives its caller exit code 0: two type checks that never started read as green
# (780-01-types, 781-01-types). 0 passes only with this attempt's own record of a command that ran and ended with 0; everything else
# ends with a code that is not 0, and with the last line "never started" when the command did not run.
front() {
  local id=$1 child code own row=""; shift
  ( trap - INT; ACP_GATE_FRONT=$id exec "$BASH" --noprofile --norc "$framework/gate-slot.sh" "$@" ) <&0 &
  child=$!
  trap 'kill -TERM "$child" 2>/dev/null' TERM
  trap 'kill -INT "$child" 2>/dev/null' INT
  trap 'kill -HUP "$child" 2>/dev/null' HUP
  while :; do wait "$child"; code=$?; kill -0 "$child" 2>/dev/null || break; done
  # A wait cut short by a signal gave the signal's code: ask again for the child's own, which Bash keeps.
  wait "$child" 2>/dev/null; own=$?; [ "$own" -eq 127 ] || code=$own
  { IFS= read -r row; } 2>/dev/null < "$framework/../heavy-completions/$id.gate.json"
  if [ -n "$row" ] && [[ "$row" == *'"childPid":'* && "$row" == *"\"code\":$code,"* || "$row" == *'"childPid":'* && "$row" == *"\"code\":$code}" ]]; then return "$code"; fi
  trap '' INT TERM HUP
  node --no-warnings "$framework/heavy-ticket.cjs" ended "$id" "$code" "$DIR"
}
# queued_types ARGS...: 0 when an argument, or a .sh script named by one, runs the changed-files type check.
queued_types() {
  local arg
  for arg in "$@"; do
    [[ "$arg" =~ heavy-tsc-changes\.cjs($|[^.A-Za-z0-9]) ]] && return 0
    [[ "$arg" == *.sh ]] && [ -f "$arg" ] && grep -Eq '^[^#]*heavy-tsc-changes\.cjs' "$arg" && return 0
  done
  return 1
}
main() {
  # A word that starts with a dash is an option, never a label: a mistyped one (--help) must not queue as a job.
  case "${1-}" in
    --wait-until=*|--restartable|--signed-in-walk|--landing-build|[!-]*|'') ;;
    *) echo "gate-slot: unknown option $1; usage: gate-slot.sh [--landing-build|--signed-in-walk] [--wait-until=ISO] <lane-label> <command...>, or --restartable <distance> <label> <command...>; never started" >&2; return 2 ;;
  esac
  framework="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || return 3
  # Short work never queues behind long (measured: twelve such checks waited 18 to 84 minutes for about a minute of work each).
  if [ "${ACP_ALLOW_QUEUED_TYPES:-}" != 1 ] && [ "${GATE_SLOTS_OFF:-}" != 1 ] && queued_types "$@"; then
    local repo
    repo=$(cd "$framework/../.." && pwd) || return 3
    command -v cygpath >/dev/null 2>&1 && repo=$(cygpath -am "$repo")
    echo "gate-slot: the changed-files type check never queues; run it directly: node \"$repo/scripts/codex-acp/light-types.mjs\" --base=REF --label=NAME (a landing that must queue it: ACP_ALLOW_QUEUED_TYPES=1); never started" >&2
    return 2
  fi
  attempt=""
  frozen=""
  DIR=${GATE_SLOTS_DIR:-${HOME}/.claude/gate-slots}
  # The shared queue is ordered by this checkout's copy only (see below). Set ACP_MAIN_REPO to your main checkout.
  MAIN_CHECKOUT="${ACP_MAIN_REPO:-<REPO>}"
  MAX=measured
  if [ "$DIR" != "${HOME}/.claude/gate-slots" ]; then
    MAX=${GATE_SLOTS_MAX:-1}
    [[ "$MAX" =~ ^[1-9][0-9]*$ ]] || { echo "gate-slot: invalid temporary slot count" >&2; return 2; }
  elif [ "${GATE_SLOTS_OFF:-}" != 1 ]; then
    # One ordering for the shared queue. A copy in another tree (another
    # repository or a lane worktree) has no landing round there and orders by
    # arrival, while the main checkout's copy orders by priority: each would
    # wait for the other's head. Hand the same arguments to the main checkout's
    # copy, once (the marker stops a loop). No main checkout gate: say so.
    local here home_root
    here=$(cd "$framework/../.." && pwd) || return 3
    home_root=$(cd "$MAIN_CHECKOUT" 2>/dev/null && pwd)
    if [ -z "$home_root" ] || [ ! -f "$home_root/scripts/framework/gate-slot.sh" ]; then
      echo "gate-slot: no main checkout gate at $MAIN_CHECKOUT/scripts/framework/gate-slot.sh; the copy in $here keeps its own order" >&2
    elif [ "${here,,}" != "${home_root,,}" ]; then
      if [ -n "${ACP_GATE_MAIN_HOP-}" ]; then
        echo "gate-slot: handed over from $ACP_GATE_MAIN_HOP, yet $here is still not the main checkout $home_root; refusing a loop" >&2
        return 3
      fi
      ACP_GATE_MAIN_HOP=$here exec "$BASH" --noprofile --norc "$home_root/scripts/framework/gate-slot.sh" "$@"
      return 3
    fi
    unset ACP_GATE_MAIN_HOP
    # Release the checkout's Bash file handle before joining the live queue.
    # Keep every tool at the original depth so ../.. is still the shared root.
    if [[ ! "$framework" =~ /\.deploy-temp/gate-[0-9a-f-]{36}$ ]]; then
      local snapshot
      snapshot=$(node "$framework/heavy-ticket.cjs" snapshot) || return 3
      [[ "$snapshot" =~ ^[0-9a-f-]{36}$ ]] || return 3
      exec "$BASH" --noprofile --norc "$framework/../../.deploy-temp/gate-$snapshot/gate-slot.sh" "$@"
      return 3
    fi
    if [ "${ACP_GATE_FRONT-}" != "${framework##*/gate-}" ] && [ "${1-}" != --restartable ]; then front "${framework##*/gate-}" "$@"; return $?; fi
    unset ACP_GATE_FRONT
    frozen=$framework
    framework="$(cd "$frozen/../../scripts/framework" && pwd)" || return 3
    native=$framework
    if command -v cygpath >/dev/null 2>&1; then native=$(cygpath -am "$framework"); fi
  fi
  POLL=${GATE_SLOTS_POLL:-5}
  # Markers of tickets that wait for memory (heavy-memory.cjs writes them under its admission lock).
  waiting_dir="$framework/../../.deploy-temp/managed-work/waiting"
  until_iso=""; until_epoch=""
  # A wait is bounded: a time more than this far ahead is refused (heavy-memory.cjs WAIT_UNTIL_MAX_MS, the same 12 hours).
  WAIT_UNTIL_MAX_S=43200
  # take_until ARG: 0 = took --wait-until=<ISO>, 1 = not that option, 2 = invalid time or more than 12 hours ahead
  take_until() {
    [[ "$1" == --wait-until=* ]] || return 1
    until_iso=${1#--wait-until=}
    if [[ "$until_iso" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,3})?)?(Z|[+-][0-9]{2}:[0-9]{2})$ ]] &&
      until_epoch=$(date -d "$until_iso" +%s 2>/dev/null); then
      local now; now=$(date +%s)
      [ $(( until_epoch - now )) -le "$WAIT_UNTIL_MAX_S" ] && return 0
      echo "gate-slot: --wait-until $until_iso is more than $(( WAIT_UNTIL_MAX_S / 3600 )) hours ahead; the latest is $(date -u -d "@$(( now + WAIT_UNTIL_MAX_S ))" +%FT%TZ)" >&2
      return 2
    fi
    echo "gate-slot: --wait-until needs an ISO time with a zone, such as 2026-12-18T21:00:00Z" >&2; return 2
  }
  take_until "${1-}"; case $? in 0) shift ;; 2) return 2 ;; esac
  if [ -n "$until_iso" ] && [ "${1-}" = --restartable ]; then
    echo "gate-slot: --wait-until is for queued heavy jobs, not --restartable helpers" >&2; return 2
  fi
  local -a mode=()
  # Only explicitly restart-safe background helpers. Never put a heavy job here.
  if [ "${1-}" = --restartable ]; then
    [ "$#" -ge 4 ] && [[ "$2" =~ ^[0-9]+$ ]] || { echo "usage: --restartable <distance> <label> <command...>" >&2; return 2; }
    mode=(--restartable "$2"); label=$3; shift 3
    launch_job "$@"; return $?
  fi
  if [ "${1-}" = --signed-in-walk ] || [ "${1-}" = --landing-build ]; then
    if [ "$DIR" != "${HOME}/.claude/gate-slots" ] || [ "${GATE_SLOTS_OFF:-}" = 1 ]; then
      echo "gate-slot: $1 requires the shared exclusive slot" >&2; return 2
    fi
    mode=("$1"); shift
  fi
  if [ -z "$until_iso" ]; then take_until "${1-}"; case $? in 0) shift ;; 2) return 2 ;; esac; fi
  label=${1:?usage: gate-slot.sh <lane-label> <command...>}; shift
  [ $# -gt 0 ] || { echo "gate-slot: no command given" >&2; return 2; }
  [[ "$label" != -* ]] || { echo "gate-slot: unknown option $label" >&2; return 2; }
  # A bash script around vitest is one job the gate cannot measure: it runs alone, one config after the other, while the queue waits.
  if [[ "${1##*/}" =~ ^bash(\.exe)?$ ]] && [ -f "${2-}" ] && grep -Eq 'vitest(\.mjs)? run' "$2"; then
    echo "gate-slot: $2 runs vitest inside a script of your own, so it would hold the queue alone. Queue the test files by config instead: node scripts/codex-acp/stored-copies.mjs --files LIST.txt --label $label" >&2
    return 2
  fi
  if [ "${GATE_SLOTS_OFF:-}" = 1 ]; then
    echo "gate-slot: GATE_SLOTS_OFF=1, running $label without a slot" >&2
    "$@"
    return $?
  fi
  mkdir -p "$DIR/queue" 2>/dev/null || { echo "gate-slot: cannot write the queue folder $DIR/queue (is it writable?); set GATE_SLOTS_DIR to a writable folder or GATE_SLOTS_OFF=1" >&2; return 3; }

  # Read without a program: with a wrong number here the job would count as one whose bash is gone (heavy-ticket.cjs over).
  mywin=""; { read -r mywin; } 2>/dev/null < "/proc/$$/winpid"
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

  # A run that queues its own groups names its Windows pid in GATE_FOR_PID (stored-copies.mjs). When that run is gone nobody
  # reads the result, so the ticket withdraws. Asked at most every 30 s; no clear answer means it lives.
  # The look's list of processes answers first: only a pid missing from it, or an old list, is asked of Windows.
  for_checked=0
  for_gone() {
    local o at="" listed=""
    [[ "${GATE_FOR_PID-}" =~ ^[0-9]+$ ]] || return 1
    [ $(( now - for_checked )) -ge 30 ] || return 1
    command -v tasklist >/dev/null 2>&1 || return 1
    for_checked=$now
    { read -r at listed; } 2>/dev/null < "$look.pids"
    [[ "$at" =~ ^[0-9]+$ ]] && [ $(( now - at )) -lt 60 ] && [[ " $listed " =~ \ b?$GATE_FOR_PID\  ]] && return 1
    o=$(tasklist //FI "PID eq $GATE_FOR_PID" //NH 2>/dev/null) || return 1
    [ -n "$o" ] && ! printf '%s\n' "$o" | grep -Eq "[[:space:]]$GATE_FOR_PID[[:space:]]"
  }

  reclaim_dead() {
    local s=$1 wp age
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
  }

  mine=""
  ticket=""
  interrupted=""
  look="$DIR/look"
  cleanup() {
    local code=$?
    trap '' INT TERM
    if [ -n "$attempt" ] && [ ! -f "$receipts/$attempt.gate.json" ]; then
      # Only a trapped signal with our original waiting ticket proves withdrawal.
      if [ ! -f "$ticket" ] || [ "$(<"$ticket")" != "$ticket_body" ]; then interrupted=""; fi
      node "$frozen/heavy-ticket.cjs" close "$attempt" "$code" "$interrupted" || echo "gate-slot: verify missing receipt $attempt" >&2
    fi
    # remove the slot only when it is still ours (its owner file holds our winpid); a try that stayed picked its number itself
    if [ -n "$mine" ]; then
      for s in "$DIR"/slot-*; do [[ "$(cat "$s/owner" 2>/dev/null)" == *" winpid=$mywin "* ]] && rm -rf "$s"; done
    fi
    [ -n "$ticket" ] && [ -n "$waiting_dir" ] && rm -f "$waiting_dir/${ticket##*/}.json" "$waiting_dir/${ticket##*/}.error" "$waiting_dir/${ticket##*/}.head.json" "$waiting_dir/${ticket##*/}.bid.json" "$waiting_dir/${ticket##*/}.cpu.json" "$waiting_dir/${ticket##*/}.list.json"
    # The look goes with the ticket (or with the slot): the next waiter takes a new one at once.
    if [ -n "$ticket" ]; then rm -f "$ticket" "$look" "$look.pids"; elif [ -n "$mine" ]; then rm -f "$look" "$look.pids"; fi
    return 0
  }
  trap cleanup EXIT
  # A stop often comes twice (timeout signals the process, then its group). The wait answers the first at once, so the second must
  # not cut the cleanup short: it left the ticket behind.
  # leave SIGNAL CODE: a try that stays (attend) is asked to end and waited for; when its job runs already, that ends first, as ever.
  child=""
  leave() {
    trap '' INT TERM; interrupted=$1
    [ -z "$child" ] || { : > "$frozen/stop"; wait "$child"; }
    exit "$2"
  }
  trap 'leave SIGINT 130' INT
  trap 'leave SIGTERM 143' TERM

  ticket_body="$label winpid=$mywin start=$(date -u +%FT%TZ) v=3"
  write_ticket() {
    printf '%s\n' "$ticket_body" > "$ticket" 2>/dev/null || { echo "gate-slot: cannot write a ticket in $DIR/queue; set GATE_SLOTS_DIR to a writable folder or GATE_SLOTS_OFF=1" >&2; exit 3; }
  }
  local ticket_name
  ticket_name="$(date +%s%N)-$mywin"
  if [ "$MAX" = measured ]; then
    attempt=$(node "$frozen/heavy-ticket.cjs" open "$label" "$ticket_name" "${mode[@]}") || return 3
    [[ "$attempt" =~ ^[0-9a-f-]{36}$ ]] || return 3
    unset ACP_HEAVY_ID
    receipts="$frozen/../heavy-completions"
    echo "gate-slot: $label attempt $attempt" >&2
  fi
  # A refused open must leave other waiters and their shared look file alone.
  ticket="$DIR/queue/$ticket_name"
  write_ticket

  # tick: the clock, without a program. nap: one second of sleep without one: a read from a socket of this PC that nobody writes to and that
  # sends nothing (a signal ends it at once). Without it, a plain sleep. Until acp.56 it was a named pipe: this Bash shares it with each program
  # it starts, and when one of them is ended by force (taskkill, kill -9) Git Bash waits for that dead reader at its own end, for ever: measured,
  # one such child was enough, twice of twice; a waiter left like that held a core for 8.5 hours.
  tick() { printf -v now '%(%s)T' -1; }
  nap=""
  { exec {nap}<>/dev/udp/127.0.0.1/9; } 2>/dev/null || nap=""
  # A second passes in every turn. When even sleep does not start, 20 times in a row, the job ends instead of using up a core.
  awake=0
  doze() {
    if [ -n "$nap" ]; then read -rt 1 -u "$nap" _; [ $? -gt 128 ] && return; fi
    if sleep 1; then awake=0; else awake=$((awake + 1)); fi
    [ "$awake" -lt 20 ] || { echo "gate-slot: $label ends, no pause is possible here (sleep does not start); it never started" >&2; exit 3; }
  }
  # Our own ticket: write its bytes again in place (its time moves on, a reader never sees it empty); recreate it when it vanished.
  beat() {
    if [ -f "$ticket" ]; then printf '%s\n' "$ticket_body" 2>/dev/null 1<>"$ticket"; else write_ticket; fi
    beaten=$now
  }

  # The shared look: "<seconds> <head ticket> <tickets that may pass, or *> .", replaced whole. Anything else counts as no look.
  read_look() {
    local at="" first="" rest=""
    { read -r at first rest; } 2>/dev/null < "$look"
    look_at=0; head=""; tries=""
    if [[ "$at" =~ ^[0-9]+$ ]] && [ "$at" -le "$now" ] && [[ "$rest" == *. ]] && [ -e "$DIR/queue/$first" ]; then
      look_at=$at; head=$first; tries=" ${rest%.} "
    fi
  }
  # One ticket takes the look: the one that creates this name first. A look that is not there after two polls (its ticket died, or the
  # PC is very slow) opens the next name, so nobody waits for a dead ticket and no lock is ever broken. Two looks at once do no harm.
  claim_look() {
    local taken
    set -o noclobber
    { printf '%s\n' "$mywin" > "$look-$look_at-$(( (now - look_at) / (POLL * 2) ))"; } 2>/dev/null; taken=$?
    set +o noclobber
    return $taken
  }
  # take_look: one look for all (heavy-ticket.cjs takeLook). Without an answer: by arrival, and each ticket tries for itself.
  take_look() {
    local first
    if ! node --no-warnings "${frozen:-$framework}/heavy-ticket.cjs" look "$DIR" "${ticket##*/}" "$POLL" "$MAX"; then
      first=$(grep -L '^gate-held ' "$DIR"/queue/* 2>/dev/null | head -n 1); tick
      printf '%s %s * .\n' "$now" "${first##*/}" 2>/dev/null > "$look"; rm -f "$look"-*
    fi
    tick; read_look
  }

  # Not the head: try anyway when the head waits for memory (a smaller job that fits may pass it; heavy-memory.cjs
  # decides under its lock), or, acp.30, when the head left a head marker (a backfill beside the jobs it waits for),
  # or when this ticket's own --wait-until has passed (its last check, then 75).
  # A pass attempt starts node and takes the admission lock: at most once every 30 s per ticket
  # (GATE_PASS_EVERY overrides it, for tests); the first comes at once.
  # After the first try only when the look names this ticket (its bid says it could start now), so a queue full of tickets
  # that cannot start costs nothing.
  pass_every=${GATE_PASS_EVERY:-30}; last_pass=""
  may_pass() {
    if [ -n "$1" ] && { [ -z "$last_pass" ] || [[ "$tries" == *" * "* || "$tries" == *" $me "* ]]; } && { [ -f "$waiting_dir/$1.json" ] || { [ "${ACP_GATE_BACKFILL-}" != 0 ] && [ -f "$waiting_dir/$1.head.json" ]; }; } && { [ -z "$last_pass" ] || [ $(( now - last_pass )) -ge "$pass_every" ]; }; then
      last_pass=$now; return 0
    fi
    [ -n "$until_epoch" ] && [ "$now" -ge "$until_epoch" ]
  }
  # attend: the head's second try and every later one is one program that stays while the job must wait (heavy-ticket.cjs ourTurn). It runs beside
  # this Bash, so that a signal is answered at once.
  attend() {
    local code
    ( trap - INT; [ -z "$nap" ] || exec {nap}<&-; ACP_GATE_STAY=$POLL launch_job "$@" ) <&0 & child=$!
    wait "$child"; code=$?; child=""; for_checked=0
    return $code
  }
  me=${ticket##*/}; tick; began=$now; beaten=$now; said=""; looked=""; tried=0; tried_look=""
  while :; do
    # A ticket that vanished is written again (beat). Without the queue folder, or without this copy's own programs, nobody will ever call this job.
    if [ ! -d "$DIR/queue" ] || { [ -n "$frozen" ] && [ ! -f "$frozen/heavy-ticket.cjs" ]; }; then
      echo "gate-slot: $label ends, its folder is gone ($([ -d "$DIR/queue" ] && echo "$frozen" || echo "$DIR/queue")); it never started" >&2
      exit 3
    fi
    tick
    [ $(( now - beaten )) -ge "$POLL" ] && beat
    # The first look is always our own: nobody else knows this ticket yet.
    if [ -z "$looked" ]; then looked=1; take_look; beat
    else
      read_look
      # The head looks every poll; the others only when no look came for two (the head left, or is slow).
      [ "$head" = "$me" ] && old=$POLL || old=$(( POLL * 2 ))
      if [ $(( now - look_at )) -ge "$old" ] && claim_look; then take_look; beat; fi
    fi
    if for_gone; then
      echo "gate-slot: $label withdrawn, the run that queued it (pid $GATE_FOR_PID) has ended" >&2
      interrupted=SIGTERM; exit 143
    fi
    # The head tries at each new look, and once a poll when none comes. (A pass: may_pass.)
    turn=""
    if [ "$head" = "$me" ] && { [ "$look_at" != "$tried_look" ] || [ $(( now - tried )) -ge "$POLL" ]; }; then turn=1; fi
    if [ "$MAX" = measured ] && { [ -n "$turn" ] || { [ "$head" != "$me" ] && may_pass "$head"; }; }; then
      tried_look=$look_at
      # The eligible head tries for admission. A blocked exclusive keeps its
      # place so that newer, smaller suites cannot starve it; only a head that
      # waits for memory may be passed; the nearest lane only on an idle gate when it cannot fit.
      for s in "$DIR"/slot-*; do
        [[ "$s" =~ /slot-[0-9]+$ ]] && reclaim_dead "$s"
      done
      i=1
      while [ -e "$DIR/slot-$i" ]; do i=$((i + 1)); done
      mine="$DIR/slot-$i"
      if [ -n "$turn" ] && [ -n "$said" ]; then attend "$@"; elif [ -n "$nap" ]; then launch_job "$@" {nap}<&-; else launch_job "$@"; fi; rc=$?
      # Node marks the ticket before starting the command. An actual
      # command exit of 76 must pass through without executing a second time.
      if [ "$rc" -ne 76 ] || [ -f "$receipts/$attempt.gate.json" ] || grep -Eq '^gate-held [a-f0-9-]{36}$' "$ticket" 2>/dev/null; then return "$rc"; fi
      mine=""; tick; tried=$now; beat
    elif [ -n "$turn" ]; then
      tried_look=$look_at; tried=$now
      for i in $(seq 1 "$MAX"); do
        s="$DIR/slot-$i"
        if mkdir "$s" 2>/dev/null; then
          mine="$s"
          printf '%s pid=%s winpid=%s start=%s cwd=%s cmd=%s\n' "$label" "$$" "$mywin" "$(date -u +%FT%TZ)" "$PWD" "$*" > "$s/owner"
          break 2
        fi
        reclaim_dead "$s"
      done
    fi
    if [ -z "$said" ] || [ $(( now - said )) -ge 600 ]; then
      busy=0; for s in "$DIR"/slot-*; do [ -e "$s" ] && busy=$((busy + 1)); done
      echo "gate-slot: $label waiting for a free slot ($busy/$MAX busy)" >&2
      # acp.62: once, when the wait begins: does this job need more memory than the PC had free in the last hour?
      if [ -z "$said" ] && [ "$MAX" = measured ]; then
        node --no-warnings "$frozen/heavy-ticket.cjs" never "$attempt" "${mode[@]}" "$BASH" "$@" || :
      fi
      said=$now
    fi
    doze
  done
  # the slot is mine: leave the queue so the next ticket can move up
  rm -f "$ticket" "$look"; ticket=""
  tick; echo "gate-slot: $label got ${mine##*/} after $(( now - began ))s" >&2
  [ -n "$nap" ] && exec {nap}<&-
  # Keep Git Bash argument translation on the actual command, not the monitor.
  launch_job "$@"
  return $?
}
main "$@"; exit $?
