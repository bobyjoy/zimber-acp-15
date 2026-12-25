#!/usr/bin/env bash
# Self-test for scripts/framework/gate-slot.sh (acp.13 E5). Runs in a TEMP folder through GATE_SLOTS_DIR, never touches the live
# gate-slots folder. Usage (Git Bash): bash scripts/framework/gate-slot.test.sh [path-to-gate-slot.sh] [copy-of-legacy-launcher]
# Exit 0 when every case passes, 1 when one fails, 75 when the only cases that did not pass had their job ended by the memory guard (under
# 4 GiB free on the PC, whose real memory the cases use): not proven, run it again later.
HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT=${1:-$HERE/gate-slot.sh}
# GATE_ONLY="g17 g19" repeats only these sections: one starts at its comment line "# gN" and ends at the next; what stands under "# shared"
# (functions, the fixture repository) always runs. g6 goes on with the folder of g5: name both. Before acp.47 g20 to g28 found no repository alone.
if [ -n "${GATE_ONLY-}" ]; then
  part=$(mktemp) || exit 2
  awk -v only=" $GATE_ONLY " '/^# g[0-9]/ { split($2, id, /[^g0-9]/); skip = !index(only, " " id[1] " ") } /^# shared/ { skip = 0 } /^echo "gate-slot test:/ { skip = 0 } !skip' "$0" > "$part"
  GATE_ONLY= bash "$part" "$SCRIPT" "${2-}"; code=$?; rm -f "$part"; exit $code
fi
T=$(mktemp -d "${TMPDIR:-/tmp}/gate-slot-test.XXXXXX") || exit 2
export GATE_SLOTS_POLL=1
# The relocated copies must hand over to the fixture repo, never to a main checkout named in the environment.
unset ACP_MAIN_REPO
pass=0; fail=0; unproven=0
ok() { echo "pass $1"; pass=$((pass+1)); }
bad() {
  if grep -qs 'free RAM below' "$T/${1%% *}".*; then echo "NOT PROVEN $1"; unproven=$((unproven+1)); else echo "FAIL $1"; fail=$((fail+1)); fi
}
check() { if [ "$2" = "yes" ]; then ok "$1"; else bad "$1 ${3:-}"; fi; }
winpid_of() { cat "/proc/$1/winpid" 2>/dev/null; }
fresh() { rm -rf "$T/d"; mkdir -p "$T/d/queue"; export GATE_SLOTS_DIR="$T/d"; unset GATE_SLOTS_MAX; pace; }
# SLOW: how many times longer one small program (node, the slowest of three) takes to start now than on this PC at rest (0.1 s), 1 to 20.
# Every time limit below is long N: N seconds at rest, as many times more as the PC is slower. Measured: at 100% processor a start took 0.3 to
# 1 s and one tasklist 0.7 to 1.3, so three sections were red by their fixed seconds alone.
pace() {
  local a b i
  SLOW=1
  for i in 1 2 3; do
    a=${EPOCHREALTIME//[!0-9]/}; node --no-warnings -e 0; b=${EPOCHREALTIME//[!0-9]/}
    [ $(( (b - a) / 100000 )) -le "$SLOW" ] || SLOW=$(( (b - a) / 100000 ))
  done
  [ "$SLOW" -le 20 ] || SLOW=20
}
SLOW=1
long() { echo $(( $1 * SLOW )); }
# sooner SECONDS START: less than long SECONDS since START. The pace is taken again, because the PC may have become slower meanwhile.
sooner() { local took=$(( $(date +%s) - $2 )) before=$SLOW; pace; [ "$SLOW" -ge "$before" ] || SLOW=$before; [ "$took" -lt "$(long "$1")" ]; }
# till SECONDS COMMAND...: waits for the event (COMMAND succeeds); 1 when long SECONDS passed without it.
till() {
  local end now
  printf -v end '%(%s)T' -1; end=$(( end + $(long "$1") )); shift
  until "$@"; do printf -v now '%(%s)T' -1; [ "$now" -lt "$end" ] || return 1; sleep 0.5; done
}
is_gone() { ! kill -0 "$1" 2>/dev/null; }
# turns LABEL N (in the fixture repository): waits until the waiting ticket LABEL took N more turns. A turn writes the ticket's bytes again,
# so its time moves; no turn begins while a try runs. 1 when the ticket is gone, or stands still for long 60.
turns() {
  local file at last="" n=0 now end
  file=$(grep -ls "^$1 " test-slots/queue/*) || return 1
  printf -v end '%(%s)T' -1; end=$(( end + $(long 60) ))
  while [ "$n" -lt "$2" ]; do
    at=$(stat -c %Y "$file" 2>/dev/null) || return 1
    if [ "$at" != "$last" ]; then [ -z "$last" ] || n=$((n + 1)); last=$at; fi
    printf -v now '%(%s)T' -1; [ "$now" -lt "$end" ] || return 1
    sleep 0.3
  done
}
bgpids=""
# Every program of this run carries this mark in its environment, and hands it to all it starts, whoever its parent is by now. Not the whole path:
# Git Bash rewrites a path for a Windows program such as node.
export GATE_TEST_MARK=${T##*/}
# ours: the ids of the living ones, without this shell and the ones that ask.
ours() {
  local p
  for p in $(grep -lsz "^GATE_TEST_MARK=$GATE_TEST_MARK\$" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3); do
    [ "$p" = $$ ] || [ "$p" = "$BASHPID" ] || is_gone "$p" || echo "$p"
  done
}
# end_ours: asks each of them to end, by its id, and forces what is left after that. A kill of timeout does not end its child on Windows (measured: a
# waiting gate of this file lived on for 8.5 hours). Only a program with this run's mark is touched, never a tree or a name. What node itself
# started has no mark that can be read: such a program of a case ends by itself when the folder of the case is gone.
end_ours() {
  local n p some
  for n in TERM TERM KILL KILL; do
    some=$(ours); [ -n "$some" ] || return 0
    for p in $some; do kill -s "$n" "$p" 2>/dev/null; done
    sleep 0.5
  done
}
cleanup() { end_ours; rm -rf "$T" 2>/dev/null || { sleep 1; rm -rf "$T"; }; }
trap cleanup EXIT
# new_dead: sets DEAD to a Windows pid that is gone AT THIS MOMENT (second review S7: a pid taken once at the top can be reused by a
# live bash.exe minutes later, and g3/g7 then wait forever). Taken fresh before each use; tasklist must not list it at all.
DEAD=""
new_dead() {
  local i p o
  for i in 1 2 3 4 5; do
    p=$(bash -c 'cat /proc/$$/winpid'); sleep 1
    if command -v tasklist >/dev/null 2>&1; then
      o=$(tasklist //FI "PID eq $p" //NH 2>/dev/null)
      if printf '%s\n' "$o" | grep -Eq "[[:space:]]$p[[:space:]]"; then continue; fi
    fi
    DEAD=$p; return 0
  done
  DEAD=999999; return 1
}

# g1: exit code passthrough, the slot and the ticket are gone afterwards
fresh
timeout "$(long 30)" bash "$SCRIPT" g1 bash -c 'exit 7' 2>/dev/null; rc=$?
check "g1 exit code 7 passes through, no slot and no ticket left" "$([ $rc -eq 7 ] && [ -z "$(ls -d "$T"/d/slot-* 2>/dev/null)" ] && [ -z "$(ls "$T/d/queue")" ] && echo yes)" "rc=$rc"

# g2: two waiters keep their order (MAX=1): the holder sleeps; B arrives before C; B must run before C
fresh; export GATE_SLOTS_MAX=1
timeout "$(long 60)" bash "$SCRIPT" holder bash -c 'sleep 6' 2>/dev/null & h=$!; bgpids="$bgpids $h"
sleep 1.5
timeout "$(long 60)" bash "$SCRIPT" B bash -c "echo B >> '$T/order'" 2>/dev/null & b=$!; bgpids="$bgpids $b"
sleep 1.5
timeout "$(long 60)" bash "$SCRIPT" C bash -c "echo C >> '$T/order'" 2>/dev/null & c=$!; bgpids="$bgpids $c"
timeout "$(long 90)" bash -c 'while kill -0 "$0" 2>/dev/null || kill -0 "$1" 2>/dev/null || kill -0 "$2" 2>/dev/null; do sleep 1; done' $h $b $c
check "g2 two waiters keep their order (B then C)" "$([ "$(tr '\n' ' ' < "$T/order" 2>/dev/null)" = "B C " ] && echo yes)" "got: $(cat "$T/order" 2>/dev/null | tr '\n' ' ')"

# g3: a dead holder's slot (winpid gone, file fresh) is reclaimed in the waiter's first turn: its waiting line, written at the end of that turn,
# never counts the slot as busy. That holds at any speed of the PC; a gate that waits for an age says (1/1 busy).
fresh; export GATE_SLOTS_MAX=1
new_dead
mkdir "$T/d/slot-1"; echo "ghost pid=1 winpid=$DEAD start=now cwd=/ cmd=x" > "$T/d/slot-1/owner"
start=$(date +%s)
out=$(timeout "$(long 30)" bash "$SCRIPT" g3 true 2>&1); rc=$?
check "g3 a dead holder's slot is reclaimed in the first turn, within 15 s (at the pace of the PC)" "$([ $rc -eq 0 ] && echo "$out" | grep -q 'got slot-1' && ! echo "$out" | grep -q '(1/1 busy)' && sooner 15 "$start" && echo yes)" "rc=$rc $out"

# g4: a live holder in another process is never reclaimed (the waiter keeps waiting; the owner file is untouched)
fresh; export GATE_SLOTS_MAX=1
bash -c 'cat /proc/$$/winpid > "$1"; sleep 40; true' _ "$T/live.win" & lp=$!; bgpids="$bgpids $lp"
sleep 1
mkdir "$T/d/slot-1"; echo "livehold pid=1 winpid=$(cat "$T/live.win") start=now cwd=/ cmd=sleep" > "$T/d/slot-1/owner"
bash "$SCRIPT" g4 bash -c "touch '$T/g4.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 5
check "g4 a live holder's slot is not reclaimed and the waiter is still waiting" "$([ ! -e "$T/g4.ran" ] && grep -q '^livehold ' "$T/d/slot-1/owner" && kill -0 $w 2>/dev/null && echo yes)"
kill $w 2>/dev/null; wait $w 2>/dev/null
check "g4b the killed waiter's ticket is removed by its trap" "$([ -z "$(ls "$T/d/queue")" ] && echo yes)" "queue: $(ls "$T/d/queue")"
kill $lp 2>/dev/null

# g5: an old-format owner file (no winpid=, a pid that does not exist) is kept while it is young
fresh; export GATE_SLOTS_MAX=1
mkdir "$T/d/slot-1"; echo "oldfmt pid=999999 start=now cwd=/ cmd=x" > "$T/d/slot-1/owner"
bash "$SCRIPT" g5 bash -c "touch '$T/g5.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 6
check "g5 an old-format owner file is kept (young): the waiter has not run" "$([ ! -e "$T/g5.ran" ] && grep -q '^oldfmt ' "$T/d/slot-1/owner" && echo yes)"
kill $w 2>/dev/null; wait $w 2>/dev/null

# g6: an old-format owner file older than 4 hours is reclaimed
touch -d "5 hours ago" "$T/d/slot-1/owner"
out=$(timeout "$(long 30)" bash "$SCRIPT" g6 true 2>&1); rc=$?
check "g6 an old-format owner file over 4 hours old is reclaimed" "$([ $rc -eq 0 ] && echo "$out" | grep -q 'got slot-1' && echo yes)" "rc=$rc $out"

# g7: a dead ticket at the head of the queue is removed and does not block
fresh
new_dead
mkdir -p "$T/d/queue"; echo "ghost winpid=$DEAD v=3" > "$T/d/queue/1000000000000000000-$DEAD"
out=$(timeout "$(long 30)" bash "$SCRIPT" g7 true 2>&1); rc=$?
check "g7 a dead ticket is removed and the run goes ahead" "$([ $rc -eq 0 ] && [ -z "$(ls "$T/d/queue")" ] && echo yes)" "rc=$rc $out"

# g8: the owner file holds winpid= beside the old fields
fresh
timeout "$(long 30)" bash "$SCRIPT" g8 bash -c "cp \"$T/d/slot-1/owner\" '$T/g8.owner'" 2>/dev/null
check "g8 the owner file has label, pid=, winpid=, start=, cwd=, cmd=" "$(grep -Eq '^g8 pid=[0-9]+ winpid=[0-9]+ start=.* cwd=.* cmd=' "$T/g8.owner" 2>/dev/null && echo yes)" "$(cat "$T/g8.owner" 2>/dev/null)"

# shared: live_bash FILE: starts a bash that sleeps, writes its WINDOWS pid to FILE (for tickets and owner files of "live" processes)
live_bash() { bash -c 'cat /proc/$$/winpid > "$1"; sleep 60; true' _ "$1" & bgpids="$bgpids $!"; sleep 1; }

# g9 (B1): the script is immune to an in-place rewrite while it runs: whole body in main(), last line "main "$@"; exit $?"
fresh
lastline=$(tail -n 1 "$SCRIPT"); want='main "$@"; exit $?'
check "g9a the whole body is inside main() and the last line is main with exit" "$([ "$lastline" = "$want" ] && grep -q '^main() {$' "$SCRIPT" && echo yes)"
cp "$SCRIPT" "$T/gs-copy.sh"
cp "$(dirname "$SCRIPT")/heavy-run.cjs" "$T/heavy-run.cjs"
cp "$(dirname "$SCRIPT")"/heavy-{memory.cjs,run.ps1,priority.cjs} "$T/"
timeout "$(long 30)" bash "$T/gs-copy.sh" g9 bash -c 'sleep 4; exit 7' 2>/dev/null & g9=$!; bgpids="$bgpids $g9"
sleep 1.5
# rewrite the running script IN PLACE (same length): a different tail from the offset where the old version resumed
size=$(stat -c %s "$T/gs-copy.sh")
printf '%s\nexit 99\n' '###############################' | dd of="$T/gs-copy.sh" bs=1 seek=$((size - 40)) conv=notrunc 2>/dev/null
wait $g9; rc=$?
check "g9 an in-place rewrite of the running script does not change the command's exit code (7)" "$([ $rc -eq 7 ] && echo yes)" "rc=$rc"

# g10 (S1): a LIVE new-format holder older than 4 hours keeps its slot
fresh; export GATE_SLOTS_MAX=1
live_bash "$T/g10.win"
mkdir "$T/d/slot-1"; echo "livehold pid=1 winpid=$(cat "$T/g10.win") start=now cwd=/ cmd=sleep" > "$T/d/slot-1/owner"
touch -d "5 hours ago" "$T/d/slot-1/owner"
timeout 20 bash "$SCRIPT" g10 bash -c "touch '$T/g10.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 5
check "g10 a live holder with winpid= older than 4 hours is not stolen" "$([ ! -e "$T/g10.ran" ] && grep -q '^livehold ' "$T/d/slot-1/owner" && echo yes)"
kill $w 2>/dev/null; wait $w 2>/dev/null

# g11 (S1): at exit our slot is removed only when its owner file still holds our winpid (a thief's slot stays)
fresh; export GATE_SLOTS_MAX=1
timeout "$(long 30)" bash "$SCRIPT" g11 bash -c "echo 'thief pid=1 winpid=424242 start=now cwd=/ cmd=x' > '$T/d/slot-1/owner'" 2>/dev/null
check "g11 a slot whose owner file is no longer ours is left alone at exit" "$(grep -q '^thief ' "$T/d/slot-1/owner" 2>/dev/null && echo yes)"

# g12 (S2 x4): a ticket whose winpid is now a LIVE NON-bash process (pid reuse) does not block the queue
fresh
sleep 60 & sl=$!; bgpids="$bgpids $sl"; sleep 1
slw=$(winpid_of $sl)
echo "ghost winpid=$slw v=3" > "$T/d/queue/1000000000000000000-$slw"; mkdir -p "$T/d/queue"
start=$(date +%s)
out=$(timeout "$(long 30)" bash "$SCRIPT" g12 true 2>&1); rc=$?
check "g12 a ticket held by a live non-bash pid is dropped; the run goes ahead within 15 s (at the pace of the PC)" "$([ $rc -eq 0 ] && sooner 15 "$start" && echo yes)" "rc=$rc $out"

# g13 (S2 x2): a waiter whose own ticket file was removed re-creates it and still runs
fresh; export GATE_SLOTS_MAX=1
timeout "$(long 60)" bash "$SCRIPT" H13 bash -c 'sleep 4' 2>/dev/null & h=$!; bgpids="$bgpids $h"
sleep 1.5
timeout "$(long 40)" bash "$SCRIPT" W13 bash -c "echo ran > '$T/g13.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 1.5
rm -f "$T"/d/queue/*-*
wait $h; wait $w; rc=$?
check "g13 a waiter whose ticket vanished re-creates it and runs once the slot is free" "$([ $rc -eq 0 ] && [ -e "$T/g13.ran" ] && echo yes)" "rc=$rc"

# g14 (S2 x3): an unwritable queue folder ends with exit 3 and a message naming the folder (no endless wait)
fresh; rm -rf "$T/d"; mkdir -p "$T/d"; : > "$T/d/queue"
out=$(timeout "$(long 30)" bash "$SCRIPT" g14 true 2>&1); rc=$?
check "g14 an unwritable queue folder: exit 3, one message naming the folder" "$([ $rc -eq 3 ] && echo "$out" | grep -q "$T/d/queue" && echo yes)" "rc=$rc $out"

# g15 (S2): a v=3 ticket of a live bash that stopped touching it is dropped after 3 polls; g16: an old-format ticket (no v=3) of a live bash still holds the head
fresh
live_bash "$T/g15.win"
echo "ghost winpid=$(cat "$T/g15.win") v=3" > "$T/d/queue/1000000000000000000-$(cat "$T/g15.win")"; touch -d "1 minute ago" "$T/d/queue/1000000000000000000-$(cat "$T/g15.win")"
out=$(timeout "$(long 30)" bash "$SCRIPT" g15 true 2>&1); rc=$?
check "g15 an untouched v=3 ticket of a live bash is dropped; the run goes ahead" "$([ $rc -eq 0 ] && echo yes)" "rc=$rc $out"
fresh
echo "oldwaiter winpid=$(cat "$T/g15.win") start=now" > "$T/d/queue/1000000000000000000-$(cat "$T/g15.win")"; touch -d "1 minute ago" "$T/d/queue/1000000000000000000-$(cat "$T/g15.win")"
timeout 20 bash "$SCRIPT" g16 bash -c "touch '$T/g16.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 5
check "g16 an old-format ticket (no v=3) of a live bash is kept: the newer waiter has not run" "$([ ! -e "$T/g16.ran" ] && echo yes)"
kill $w 2>/dev/null; wait $w 2>/dev/null

# g22 (acp.14 N7): a v=3 ticket of a live bash touched 20 s ago is NOT stale (3 polls plus a 30 s margin): it keeps the head
fresh
live_bash "$T/g22.win"
echo "slowpoll winpid=$(cat "$T/g22.win") v=3" > "$T/d/queue/1000000000000000000-$(cat "$T/g22.win")"; touch -d "20 seconds ago" "$T/d/queue/1000000000000000000-$(cat "$T/g22.win")"
timeout 20 bash "$SCRIPT" g22 bash -c "touch '$T/g22.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 5
check "g22 a ticket touched 20 s ago (a slow poll) keeps the head: the newer waiter has not run" "$([ ! -e "$T/g22.ran" ] && [ -e "$T/d/queue/1000000000000000000-$(cat "$T/g22.win")" ] && echo yes)"
kill $w 2>/dev/null; wait $w 2>/dev/null

# g17 (N10): a folder with spaces counts the busy slots right
fresh; export GATE_SLOTS_DIR="$T/d with space"; rm -rf "$GATE_SLOTS_DIR"; mkdir -p "$GATE_SLOTS_DIR"; export GATE_SLOTS_MAX=2
# second review S7: no fixed short timeout (a busy machine takes seconds per tasklist call). The waiter runs in the background, writes
# to a file, and we poll for its line for up to 60 s. The holders end at a stop file, never by the clock: a holder that slept 60 s was
# through before the waiter started on a full PC, which looks the same as a live slot taken away.
g17_hold='for i in $(seq 1 280); do [ -e "$0" ] && exit; sleep 1; done'
timeout 300 bash "$SCRIPT" s1 bash -c "$g17_hold" "$T/g17.stop" 2>> "$T/g17.hold" & h1=$!; bgpids="$bgpids $h1"
timeout 300 bash "$SCRIPT" s2 bash -c "$g17_hold" "$T/g17.stop" 2>> "$T/g17.hold" & h2=$!; bgpids="$bgpids $h2"
for i in $(seq 1 60); do [ -f "$GATE_SLOTS_DIR/slot-2/owner" ] && break; sleep 1; done
timeout 100 bash "$SCRIPT" s3 true > "$T/g17.out" 2>&1 & w=$!; bgpids="$bgpids $w"
for i in $(seq 1 60); do grep -q 'busy)' "$T/g17.out" 2>/dev/null && break; sleep 1; done
out=$(cat "$T/g17.out" 2>/dev/null)
check "g17 a slot folder with spaces: the waiting line says 2/2 busy" "$(echo "$out" | grep -q '(2/2 busy)' && echo yes)" "$out"
touch "$T/g17.stop"
kill $w $h1 $h2 2>/dev/null; wait $w $h1 $h2 2>/dev/null

# g18 (owner off switch): GATE_SLOTS_OFF=1 runs the command directly, exit code passes through, no slot and no ticket
fresh
out=$(GATE_SLOTS_OFF=1 timeout "$(long 30)" bash "$SCRIPT" g18 bash -c 'echo direct; exit 5' 2>/dev/null); rc=$?
check "g18 GATE_SLOTS_OFF=1: command runs directly, exit 5 passes through, no slot, no ticket" "$([ $rc -eq 5 ] && [ "$out" = direct ] && [ -z "$(ls -d "$T"/d/slot-* 2>/dev/null)" ] && [ -z "$(ls "$T/d/queue" 2>/dev/null)" ] && echo yes)" "rc=$rc out=$out"

# shared: a fixture repository for g19 to g28: the main admission path without opening the real queue or ledger.
# Relocate only the shared directory constant in an isolated copy of the launcher.
fresh
repo="$T/repo"; fw="$repo/scripts/framework"
mkdir -p "$fw" "$repo/.planning/workstreams/dev"
# An unrecognised command books 2.5 GiB until three such sizes are known: these probes are small, so a busy PC never refuses them.
echo '{"pauses":[],"peaks":{"suite#a":{"bytes":1000},"suite#b":{"bytes":1000},"suite#c":{"bytes":1000}}}' > "$repo/.planning/workstreams/dev/HEAVY-PAUSES.json"
cp "$(dirname "$SCRIPT")"/heavy-{memory.cjs,run.cjs,run.ps1,priority.cjs,ticket.cjs,tsc-changes.cjs} "$(dirname "$SCRIPT")/next-16-typecheck.cjs" "$fw/"
# The fixture repo stands in for the main checkout, so the gate never hands over to the real one (ACP_MAIN_REPO is
# unset above, so the relocated default is the main checkout).
relocate() { sed -e 's|\${HOME}/.claude/gate-slots|./test-slots|g' -e 's|~/.claude/gate-slots|./test-slots|g' -e "s|<REPO>|$2|g" "$SCRIPT" > "$1"; }
relocate "$fw/gate-slot.sh" "$repo"
# g19: the exit code of a measured job
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  timeout "$(long 30)" bash scripts/framework/gate-slot.sh g19 bash -c 'printf x >> attempts; exit 76'
  [ $? -eq 76 ] && [ "$(cat attempts)" = x ] && [ -z "$(ls test-slots/queue)" ] &&
    [ ! -e test-slots/slot-1 ] && node -e '
      const state = require("./.planning/workstreams/dev/HEAVY-PAUSES.json")
      if (state.active || state.last.code !== 76 || state.last.label !== "g19") process.exit(1)'
) > "$T/g19.log" 2>&1
if [ $? -eq 0 ]; then ok "g19 measured queue preserves command exit 76 without retry"; else bad "g19 $(cat "$T/g19.log")"; fi

# shared: real Bash tickets, process monitors and the memory ledger together.
# No dependencies or network. First run each tiny npm script alone to record its peak.
legacy=""
if [ -n "${2-}" ]; then legacy=$(realpath "$2") || exit 2; fi
cat > "$repo/package.json" <<'JSON'
{"private":true,"scripts":{"test:a":"node probe.cjs a","test:b":"node probe.cjs b"}}
JSON
cat > "$repo/probe.cjs" <<'JS'
const fs = require('node:fs')
const assert = require('node:assert/strict')
// The mode comes from the environment: after -- only report flags keep a suite's measured key.
const [, , name] = process.argv, mode = process.env.PROBE_MODE
const data = require('./.planning/workstreams/dev/HEAVY-PAUSES.json')
const mark = file => fs.writeFileSync(file, '')
if (mode === 'measure') {
  assert.equal(data.active.shared, false)
  assert.equal(data.peers.length, 0)
} else if (name === 'a') {
  mark('a.started')
  // a lives until b has seen it, not for a fixed time: on a full processor b needed over 10 s to start. The 60 s only end a hang.
  const end = Date.now() + 60000
  const look = setInterval(() => { if (fs.existsSync('overlap') || Date.now() > end) { clearInterval(look); mark('a.done') } }, 200)
} else if (mode === 'overlap') {
  assert.equal(data.active.type, 'test:a')
  assert.equal(data.peers[0].type, 'test:b')
  assert.equal(fs.existsSync('a.done'), false)
  mark('overlap')
} else if (mode === 'after') {
  assert.ok(fs.existsSync('generate.done'))
  mark('after')
} else {
  assert.equal(data.active.type, 'build-' + name)
  assert.equal(data.active.stopGiB, 4)
  assert.equal(data.peers.length, 0)
  const owner = fs.readFileSync('test-slots/slot-1/owner','utf8')
  if (name === 'compile') fs.writeFileSync('build.owner',owner)
  assert.equal(fs.readFileSync('build.owner','utf8'),owner)
  mark(name + '.started')
  setTimeout(() => mark(name + '.done'), name === 'compile' ? 3500 : 1200)
}
JS
gate_fixture() { timeout "$(long 120)" bash scripts/framework/gate-slot.sh "$@"; }
wait_start() { till 60 test -f "$1.started"; }
# waits: a waiting job left its marker (TICKET.json); head_waits: a head that waits for running jobs left its own.
waits() { ls .deploy-temp/managed-work/waiting 2>/dev/null | grep -Eq '^[0-9]+-[0-9]+\.json$'; }
head_waits() { ls .deploy-temp/managed-work/waiting 2>/dev/null | grep -Eq '^[0-9]+-[0-9]+\.head\.json$'; }
# g20: two measured suites at once
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  (export PROBE_MODE=measure; gate_fixture measure-a npm run test:a) || exit 1
  (export PROBE_MODE=measure; gate_fixture measure-b npm run test:b) || exit 1
  gate_fixture a npm run test:a & first=$!
  wait_start a && (export PROBE_MODE=overlap; gate_fixture b npm run test:b)
  wait "$first" && [ -f overlap ]
) > "$T/g20.log" 2>&1
if [ $? -eq 0 ]; then ok "g20 measured suites overlap through Bash with MAX=1"; else bad "g20 $(tail -n 16 "$T/g20.log")"; fi
# g21 (in the folder of g19): one exclusive reservation for the stages of a build
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  gate_fixture --landing-build g21-split-test node probe.cjs compile --experimental-build-mode compile \
    --next-stage node probe.cjs types next-16-typecheck.cjs \
    --next-stage node probe.cjs generate --experimental-build-mode generate & build=$!
  wait_start compile || { wait "$build"; exit 1; }
  if [ -n "$legacy" ]; then
    GATE_SLOTS_MAX=4 timeout 40 bash "$legacy" old bash -c 'test -f generate.done && touch old.done' & old=$!
    sleep 1
  fi
  (export PROBE_MODE=after; gate_fixture after npm run test:b) & later=$!
  wait "$build"; result=$?
  wait "$later" || result=1
  if [ -n "$legacy" ]; then wait "$old" && [ -f old.done ] || result=1; fi
  [ "$result" = 0 ] && [ -f after ] && [ -z "$(ls test-slots/queue)" ] &&
    node -e 'const {peaks}=require("./.planning/workstreams/dev/HEAVY-PAUSES.json")
      for (const stage of ["compile","types","generate"]) if (!peaks["build-"+stage]?.bytes) process.exit(1)'
) > "$T/g21.log" 2>&1
if [ $? -eq 0 ]; then ok "g21 one exclusive reservation, three separate build measurements"; else bad "g21 $(tail -n 25 "$T/g21.log")"; fi

# shared: small jobs for g23 to g28. peak.cjs NAME BYTES sets a job's size in both measures of the ledger: a job that ran once plans from its
# record of real memory (realPeaks), so a size set in peaks alone changed nothing and g25's waiter, which must never fit, simply ran.
cat > "$repo/package.json" <<'JSON'
{"private":true,"scripts":{"test:a":"node probe.cjs a","test:b":"node probe.cjs b","test:c":"node mark.cjs c","test:d":"node mark.cjs d"}}
JSON
printf '%s\n' "require('node:fs').writeFileSync(process.argv[2] + '.ran', '')" > "$repo/mark.cjs"
cat > "$repo/peak.cjs" <<'JS'
const fs = require('node:fs'), file = '.planning/workstreams/dev/HEAVY-PAUSES.json'
const data = JSON.parse(fs.readFileSync(file, 'utf8'))
const size = { bytes: Number(process.argv[3]), label: 'fixture' }
data.peaks['test:' + process.argv[2]] = size
data.realPeaks = { ...data.realPeaks, ['test:' + process.argv[2]]: { ...size, measure: 'real' } }
fs.writeFileSync(file, JSON.stringify(data, null, 2))
JS
# g23 (--wait-until): test:c is planned at 1 TiB (it never fits)
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  node peak.cjs c 1099511627776 || exit 1
  # acp.47: without the flag the head waits for memory (it is still waiting when the 8 s end it); a time of now refuses at once.
  timeout 8 bash scripts/framework/gate-slot.sh g23-soft npm run test:c; [ $? -eq 124 ] || exit 1
  [ ! -f c.ran ] || exit 1
  gate_fixture --wait-until="$(date -u +%Y-%m-%dT%H:%M:%SZ)" g23-now npm run test:c; [ $? -eq 75 ] || exit 1
  gate_fixture --wait-until=soon g23-bad npm run test:c; [ $? -eq 2 ] || exit 1
  gate_fixture --landing-build --wait-until=soon g23-bad npm run test:c; [ $? -eq 2 ] || exit 1
  # At most 12 hours ahead (one bound, the same in both parsers), and never on a --restartable helper.
  [ "$(sed -n 's/^ *WAIT_UNTIL_MAX_S=\([0-9]*\)$/\1/p' scripts/framework/gate-slot.sh)" = \
    "$(node -p 'require("./scripts/framework/heavy-memory.cjs").WAIT_UNTIL_MAX_MS/1000')" ] || exit 1
  far=$(date -u -d '+13 hours' +%Y-%m-%dT%H:%M:%SZ)
  out=$(gate_fixture --wait-until="$far" g23-far npm run test:c 2>&1); rc=$?
  [ $rc -eq 2 ] && echo "$out" | grep -q 'is more than 12 hours ahead; the latest is ' || exit 1
  gate_fixture --landing-build --wait-until="$far" g23-far npm run test:c; [ $? -eq 2 ] || exit 1
  out=$(gate_fixture --wait-until="$(date -u -d '+1 hour' +%Y-%m-%dT%H:%M:%SZ)" --restartable 1 g23-helper npm run test:c 2>&1); rc=$?
  [ $rc -eq 2 ] && echo "$out" | grep -q 'not --restartable helpers' && [ -z "$(ls test-slots/queue)" ] || exit 1
  start=$(date +%s)
  gate_fixture --wait-until="$(date -u -d '+3 seconds' +%Y-%m-%dT%H:%M:%SZ)" g23-wait npm run test:c; rc=$?
  [ $rc -eq 75 ] && [ $(( $(date +%s) - start )) -ge 2 ] && [ ! -f c.ran ] && [ -z "$(ls test-slots/queue)" ] &&
    [ -z "$(ls .deploy-temp/managed-work/waiting 2>/dev/null)" ] && node -e '
      const fs = require("node:fs"), dir = ".deploy-temp/heavy-completions"
      const rows = fs.readdirSync(dir).filter(n => n.endsWith(".gate.json")).map(n => JSON.parse(fs.readFileSync(dir + "/" + n, "utf8")))
      const wait = rows.find(r => r.label === "g23-wait"), now = rows.find(r => r.label === "g23-now")
      if (wait?.outcome !== "refused" || wait.resource !== "ram" || !/; --wait-until \S+ passed$/.test(wait.reason)) process.exit(1)
      if (now?.outcome !== "refused" || !/; --wait-until \S+ passed$/.test(now.reason)) process.exit(1)'
) > "$T/g23.log" 2>&1
if [ $? -eq 0 ]; then ok "g23 --wait-until ends a RAM wait at its time with 75 and the reason; no flag waits too"; else bad "g23 $(tail -n 20 "$T/g23.log")"; fi
# g24: test:c waits until the case lowers its peak in the ledger
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  node peak.cjs c 1099511627776 && node peak.cjs d 1000 || exit 1
  timeout "$(long 120)" bash scripts/framework/gate-slot.sh --wait-until="$(date -u -d "+$(long 100) seconds" +%Y-%m-%dT%H:%M:%SZ)" g24-wait npm run test:c & w=$!
  till 60 waits || { kill $w; exit 1; }
  # A smaller measured job passes the waiting head through Bash (no landing round: no lane is nearest).
  gate_fixture g24-small npm run test:d || { kill $w; exit 1; }
  [ -f d.ran ] && [ ! -f c.ran ] && kill -0 $w || { kill $w; exit 1; }
  node peak.cjs c 1000 || exit 1
  wait $w && [ -f c.ran ] && [ -z "$(ls test-slots/queue)" ] && [ -z "$(ls .deploy-temp/managed-work/waiting)" ]
) > "$T/g24.log" 2>&1
if [ $? -eq 0 ]; then ok "g24 a waiting head is passed by a smaller job, then runs when its memory frees"; else bad "g24 $(tail -n 20 "$T/g24.log")"; fi

# g25: a ticket behind a waiter tries to pass at most once per GATE_PASS_EVERY (30 s by default), the first at once.
# test:e (2 TiB) is never smaller than the waiter, so every attempt waits; count its node attempts (heavy-ticket run). The shared look, which
# since acp.45 names the tickets that may pass, is made to fail here (canStart throws): then each ticket tries for itself and only GATE_PASS_EVERY holds it back.
cat > "$repo/count.cjs" <<'JS'
const mod = require('node:module'), load = mod._load
mod._load = function (name, ...rest) {
  const it = load.call(this, name, ...rest)
  if (/heavy-memory\.cjs$/.test(name)) it.canStart = () => { throw Error('made to fail') }
  return it
}
if (process.env.ACP_GATE_LABEL === 'g25-pass' && /heavy-ticket\.cjs$/.test(process.argv[1] || '') && process.argv[2] === 'run')
  require('node:fs').appendFileSync(process.env.ACP_COUNT_FILE, 'x')
JS
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  node peak.cjs c 1099511627776 && node peak.cjs e 2199023255552 || exit 1
  printf '%s\n' '{"private":true,"scripts":{"test:c":"node mark.cjs c","test:e":"node mark.cjs e"}}' > package.json
  here=$(cygpath -m "$PWD" 2>/dev/null || pwd); : > g25.count; rm -f c.ran e.ran
  export NODE_OPTIONS="${NODE_OPTIONS-} --require=$here/count.cjs"
  # The waiter is ended below, so its long time costs nothing.
  timeout "$(long 300)" bash scripts/framework/gate-slot.sh --wait-until="$(date -u -d '+2 hours' +%Y-%m-%dT%H:%M:%SZ)" g25-wait npm run test:c & w=$!
  till 60 waits || { echo 'the waiter does not wait'; kill $w; wait $w; exit 1; }
  (export ACP_COUNT_FILE="$here/g25.count" GATE_PASS_EVERY=3600
    exec timeout "$(long 300)" bash scripts/framework/gate-slot.sh g25-pass npm run test:e) & p=$!
  # The first try is an event, however long it takes to come. A second one would come within the next five turns of the same ticket.
  till 60 test -s g25.count || echo 'no first try'
  turns g25-pass 5 || echo 'no five turns after it'
  kill -0 $w && kill -0 $p; both=$?
  kill $w $p; wait $w $p
  [ "$both" -eq 0 ] && [ "$(wc -c < g25.count)" -eq 1 ] && [ ! -f c.ran ] && [ ! -f e.ran ] || { echo "both still waiting: $both (0 = yes), attempts: $(wc -c < g25.count)"; exit 1; }
) > "$T/g25.log" 2>&1
if [ $? -eq 0 ]; then ok "g25 a ticket behind a waiter makes one pass attempt per GATE_PASS_EVERY"; else bad "g25 $(tail -n 20 "$T/g25.log")"; fi

# g26: markers and logged pass errors whose ticket is gone (a killed waiter) are removed; a live ticket's marker stays.
live_bash "$T/g26.win"
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  printf '%s\n' '{"private":true,"scripts":{"test:d":"node mark.cjs d"}}' > package.json
  node peak.cjs d 1000 || exit 1
  held="1000000000000000000-$(cat "$T/g26.win")"; gone="1000000000000000001-999999"; w=.deploy-temp/managed-work/waiting
  printf 'gate-held 01234567-89ab-4cde-8f01-23456789abcd\n' > "test-slots/queue/$held"
  mkdir -p "$w" && for f in "$gone.json" "$gone.error" "$held.json" notes.txt; do echo '{}' > "$w/$f"; done
  rm -f d.ran
  gate_fixture g26 npm run test:d || exit 1
  [ -f d.ran ] && [ ! -e "$w/$gone.json" ] && [ ! -e "$w/$gone.error" ] && [ -e "$w/$held.json" ] && [ -e "$w/notes.txt" ] || exit 1
  rm -f "test-slots/queue/$held" "$w/$held.json" "$w/notes.txt"
) > "$T/g26.log" 2>&1
if [ $? -eq 0 ]; then ok "g26 orphan waiting markers are removed, a live ticket's marker stays"; else bad "g26 $(tail -n 20 "$T/g26.log")"; fi

# g27 (one ordering): a copy in another tree joining the shared queue hands over to the main checkout's copy.
# The other tree holds only gate-slot.sh, so it can run nothing itself; a loop marker or no main gate is said aloud.
# (Numbered g25 on gate-priority-cards before gate-memory-wait's g25 and g26 were merged in.)
other="$T/other tree"; mkdir -p "$other/scripts/framework"
relocate "$other/scripts/framework/gate-slot.sh" "$repo"
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  rm -f hop.ran
  timeout "$(long 50)" bash "$other/scripts/framework/gate-slot.sh" g27-hop bash -c 'printf "%s" "${ACP_GATE_MAIN_HOP-unset}" > hop.ran' || exit 1
  [ "$(cat hop.ran)" = unset ] && [ -z "$(ls -d "$other"/.deploy-temp 2>/dev/null)" ] && [ -z "$(ls test-slots/queue)" ] &&
    grep -l '"label":"g27-hop"' .deploy-temp/heavy-completions/*.gate.json >/dev/null || exit 1
  out=$(ACP_GATE_MAIN_HOP=/elsewhere timeout "$(long 20)" bash "$other/scripts/framework/gate-slot.sh" g27-loop bash -c 'touch loop.ran' 2>&1)
  [ $? -eq 3 ] && [ ! -e loop.ran ] && echo "$out" | grep -q 'refusing a loop' || exit 1
  sed -i "s|$repo|$T/no-such-checkout|g" "$other/scripts/framework/gate-slot.sh"
  out=$(timeout "$(long 20)" bash "$other/scripts/framework/gate-slot.sh" g27-none bash -c 'touch none.ran' 2>&1)
  echo "$out" | grep -q "no main checkout gate at $T/no-such-checkout/scripts/framework/gate-slot.sh" || exit 1
) > "$T/g27.log" 2>&1
if [ $? -eq 0 ]; then ok "g27 another tree's copy hands over to the main checkout's copy once; a loop or no main gate is said"; else bad "g27 $(tail -n 20 "$T/g27.log")"; fi

# g28 (acp.30): an exclusive head waiting for a running measured suite leaves a head marker; a measured suite behind it
# whose recorded run time ends before that suite's runs beside it through Bash while the head waits; with
# ACP_GATE_BACKFILL=0 a ticket behind never tries. The head runs once the suite ends; no marker or ticket is left.
(
  cd "$repo" && pace || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  printf '%s\n' '{"private":true,"scripts":{"test:f":"node slow.cjs","test:g":"node mark.cjs g"}}' > package.json
  # f lives until the case says so (f.end), not for a fixed time: once its 45 s were over before the small job had come through. The 20 minutes
  # only end a hang. Its recorded time is an hour, so the small job's always ends before it.
  printf '%s\n' "const fs=require('node:fs'),t=Date.now();fs.writeFileSync('f.started','');setInterval(()=>{if(fs.existsSync('f.end')||!fs.existsSync('package.json')||Date.now()-t>1200000){fs.writeFileSync('f.done','');process.exit()}},200)" > slow.cjs
  node peak.cjs f 1000 && node peak.cjs g 1000 && node -e 'const fs=require("node:fs"),f=".planning/workstreams/dev/HEAVY-PAUSES.json",d=JSON.parse(fs.readFileSync(f,"utf8"))
    const r=ms=>[1,2,3].map(()=>({ms,label:"seed",time:"2026-12-19T00:00:00.000Z"}))
    d.runs={...d.runs,"test:f":r(3600000),"test:g":r(1000)};fs.writeFileSync(f,JSON.stringify(d))' || exit 1
  trap 'touch f.end' EXIT
  rm -f f.started f.end f.done g.ran build.ran
  # A head-marker temp file left by a killed writer (its ticket is gone) is swept by the next pass (acp.30 review).
  mkdir -p .deploy-temp/managed-work/waiting && : > .deploy-temp/managed-work/waiting/1797000000000000000-1.head.json.0a1b2c3d-0000-4000-8000-000000000000
  timeout "$(long 600)" bash scripts/framework/gate-slot.sh g28-run npm run test:f & f=$!
  wait_start f || { echo 'the suite did not start'; kill $f; exit 1; }
  timeout "$(long 600)" bash scripts/framework/gate-slot.sh g28-head bash -c 'touch build.ran' & h=$!
  till 60 head_waits || { echo 'no head marker'; kill $f $h; exit 1; }
  # Switched off, a ticket behind the head never tries: not at once and not in the five turns after its first look. It is ended while it waits.
  (export ACP_GATE_BACKFILL=0; exec timeout "$(long 300)" bash scripts/framework/gate-slot.sh g28-off npm run test:g) 2> g28-off.err & o=$!
  behind() { grep -q 'waiting for a free slot' g28-off.err || ! kill -0 $o; } # or it is through already, which is the fault this looks for
  till 60 behind && turns g28-off 5 && kill -0 $o; off=$?
  kill $o; wait $o
  [ ! -f g.ran ] || { echo 'backfilled while off'; kill $f $h; exit 1; }
  [ "$off" -eq 0 ] || { echo 'the job that is switched off did not stay behind the head'; cat g28-off.err; kill $f $h; exit 1; }
  GATE_PASS_EVERY=2 gate_fixture g28-fill npm run test:g || { echo 'fill failed'; kill $f $h; exit 1; }
  [ -f g.ran ] && [ ! -f f.done ] && [ ! -f build.ran ] || { echo 'not beside the suite'; grep -ho '"holds":.*' .deploy-temp/heavy-completions/*.gate.json; kill $f $h; exit 1; }
  touch f.end
  wait $f && wait $h && [ -f build.ran ] && [ -z "$(ls test-slots/queue)" ] &&
    [ -z "$(ls .deploy-temp/managed-work/waiting 2>/dev/null)" ] && node -e '
      const fs = require("node:fs"), dir = ".deploy-temp/heavy-completions"
      const rows = fs.readdirSync(dir).filter(n => n.endsWith(".gate.json")).map(n => JSON.parse(fs.readFileSync(dir + "/" + n, "utf8")))
      const fill = rows.find(r => r.label === "g28-fill"), off = rows.find(r => r.label === "g28-off")
      if (fill?.outcome !== "passed" || fill.backfilledBehind?.label !== "g28-head" || fill.backfilledBehind.kind !== "exclusive") process.exit(1)
      if (off && off.admittedAt) process.exit(1)'
) > "$T/g28.log" 2>&1
if [ $? -eq 0 ]; then ok "g28 a measured suite backfills beside the suite an exclusive head waits for; off with ACP_GATE_BACKFILL=0"; else bad "g28 $(tail -n 20 "$T/g28.log")"; fi

# g29: a ticket whose run has ended (GATE_FOR_PID) withdraws; one whose run lives keeps its place
fresh; export GATE_SLOTS_MAX=1
mkdir "$T/d/slot-1"
bash -c 'cat /proc/$$/winpid > "$1"; sleep 40; true' _ "$T/hold.win" & lp=$!; bgpids="$bgpids $lp"
sleep 1; echo "x pid=1 winpid=$(cat "$T/hold.win") start=now cwd=/ cmd=x" > "$T/d/slot-1/owner"
new_dead
GATE_FOR_PID=$DEAD timeout "$(long 20)" bash "$SCRIPT" g29-gone touch "$T/g29.ran" > "$T/g29.log" 2>&1; rc=$?
left=$(ls "$T/d/queue")
GATE_FOR_PID=$(cat "$T/hold.win") timeout 8 bash "$SCRIPT" g29-lives true >/dev/null 2>&1; rc2=$?
check "g29 a ticket withdraws when the run that queued it has ended, not before" "$([ $rc -eq 143 ] && grep -q withdrawn "$T/g29.log" && [ -z "$left" ] && [ ! -e "$T/g29.ran" ] && [ $rc2 -eq 124 ] && echo yes)" "rc=$rc rc2=$rc2 left=$left $(cat "$T/g29.log")"
kill $lp 2>/dev/null

# g30: a bash script around vitest is refused with the right command; another script runs
fresh
printf 'npx vitest run --config vitest.agent.config.ts src/a.test.ts\n' > "$T/wrap.sh"; printf 'exit 5\n' > "$T/plain.sh"
out=$(timeout "$(long 20)" bash "$SCRIPT" g30 bash "$T/wrap.sh" 2>&1); rc=$?
timeout "$(long 20)" bash "$SCRIPT" g30-plain bash "$T/plain.sh" >/dev/null 2>&1; rc2=$?
check "g30 a script around vitest is refused, another script runs" "$([ $rc -eq 2 ] && echo "$out" | grep -q -- '--files' && [ $rc2 -eq 5 ] && [ -z "$(ls "$T/d/queue" 2>/dev/null)" ] && echo yes)" "rc=$rc rc2=$rc2 $out"

# g31: the changed-files type check is refused before any ticket, with the command that replaces it; the switch lets it through
fresh
printf 'process.exit(5)\n' > "$T/heavy-tsc-changes.cjs"; cp "$T/heavy-tsc-changes.cjs" "$T/next-16-typecheck.cjs"
printf 'node scripts/framework/heavy-tsc-changes.cjs --tests\n' > "$T/types.sh"
g31() { timeout "$(long 20)" bash "$SCRIPT" g31 "$@" > "$T/g31.log" 2>&1; rc=$?; [ $rc -eq 2 ] && grep -q 'codex-acp/light-types.mjs" --base=REF --label=NAME' "$T/g31.log" && [ -z "$(ls "$T/d/queue")" ] || wrong="$wrong [$* rc=$rc]"; }
wrong=""
g31 node "$T/heavy-tsc-changes.cjs"
g31 node --max-old-space-size=8192 "$T/heavy-tsc-changes.cjs" --tests
g31 bash -c "node '$T/heavy-tsc-changes.cjs' --tests"
g31 bash "$T/types.sh"
check "g31 the changed-files type check is refused before a ticket and names light-types" "$([ -z "$wrong" ] && echo yes)" "$wrong"
ACP_ALLOW_QUEUED_TYPES=1 timeout "$(long 30)" bash "$SCRIPT" g31b node "$T/heavy-tsc-changes.cjs" >/dev/null 2>&1; rc=$?
timeout "$(long 30)" bash "$SCRIPT" g31b node "$T/next-16-typecheck.cjs" >/dev/null 2>&1; rc2=$?
timeout "$(long 30)" bash "$SCRIPT" g31b bash -c 'exit 5' npx tsc --noEmit >/dev/null 2>&1; rc3=$?
check "g31b the whole type check still runs, and ACP_ALLOW_QUEUED_TYPES=1 lets the changed-files one through" "$([ $rc -eq 5 ] && [ $rc2 -eq 5 ] && [ $rc3 -eq 5 ] && echo yes)" "rc=$rc rc2=$rc2 rc3=$rc3"

# g32: a waiter whose queue folder is gone, or whose own programs are, ends with one clear line within seconds
fresh; export GATE_SLOTS_MAX=1
live_bash "$T/g32.win"; mkdir "$T/d/slot-1"; echo "livehold pid=1 winpid=$(cat "$T/g32.win") start=now cwd=/ cmd=x" > "$T/d/slot-1/owner"
bash "$SCRIPT" g32 touch "$T/g32.ran" 2> "$T/g32.log" & w=$!
till 30 grep -q 'waiting for a free slot' "$T/g32.log"; rm -rf "$T/d"
if till 15 is_gone $w; then wait $w; rc=$?; else rc=lives; kill -9 $w; fi
check "g32 a waiter whose queue folder is gone ends with a line that says so" "$([ "$rc" = 3 ] && grep -q "g32 ends, its folder is gone ($T/d/queue)" "$T/g32.log" && [ ! -e "$T/g32.ran" ] && echo yes)" "rc=$rc $(tail -n 3 "$T/g32.log")"
(
  cp -r "$repo" "$T/leaves" && cd "$T/leaves" && pace || exit 1
  relocate scripts/framework/gate-slot.sh "$T/leaves"
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  printf '%s\n' '{"private":true,"scripts":{"test:c":"node mark.cjs c"}}' > package.json
  rm -rf .deploy-temp test-slots; node peak.cjs c 1099511627776 || exit 1
  bash scripts/framework/gate-slot.sh g32-programs npm run test:c & w=$!
  till 60 waits && sleep 2 || { kill $w; exit 1; }
  rm -rf .deploy-temp/gate-*
  till 15 is_gone $w || { echo 'the waiter lives on'; exit 1; }
  wait $w; [ $? -ne 0 ] && [ ! -f c.ran ]
) > "$T/g32b.log" 2>&1
if [ $? -eq 0 ] && grep -q 'g32-programs ends, its folder is gone' "$T/g32b.log"; then ok "g32b a waiter whose own programs are gone ends too"; else bad "g32b $(tail -n 12 "$T/g32b.log")"; fi

# g33: a waiter one of whose programs was ended by force can still end. The stand-in for node is a Git Bash program and so shares all the waiter has open.
fresh; export GATE_SLOTS_MAX=1
live_bash "$T/g33.win"; mkdir "$T/d/slot-1"; echo "livehold pid=1 winpid=$(cat "$T/g33.win") start=now cwd=/ cmd=x" > "$T/d/slot-1/owner"
mkdir "$T/bin"; printf '%s\n' '#!/usr/bin/env bash' "[ -e '$T/g33.child' ] && exit 1" "echo \$\$ > '$T/g33.child'; exec sleep 40" > "$T/bin/node"; chmod +x "$T/bin/node"
PATH="$T/bin:$PATH" bash "$SCRIPT" g33 true 2> "$T/g33.log" & w=$!
till 30 test -s "$T/g33.child"; sleep 1; taskkill //F //PID "$(cat "/proc/$(cat "$T/g33.child")/winpid")" > "$T/g33.kill" 2>&1
till 30 grep -q 'waiting for a free slot' "$T/g33.log"; waited=$?
kill $w; if till 15 is_gone $w; then gone=yes; else gone=no; kill -9 $w; fi
check "g33 a waiter ends when it is asked to, also after one of its programs was ended by force" "$([ $waited -eq 0 ] && [ $gone = yes ] && echo yes)" "waited=$waited gone=$gone $(cat "$T/g33.kill")"

# g34: the cleanup of this file ends what a failed case left: the child of a killed timeout, and the node that child started
cat > "$T/g34.sh" <<'SH'
eval "$(sed -n '/^bgpids=""/,/^trap cleanup EXIT/p' "$1")"
timeout 300 bash -c 'cat /proc/$$/winpid > "$1.a"; node -e "require(\"node:fs\").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 300000)" "$1.b"; true' _ "$2" & k=$!
until [ -s "$2.b" ]; do sleep 0.3; done
kill -9 $k; exit 1
SH
inner=$(mktemp -d "${TMPDIR:-/tmp}/gate-slot-test.XXXXXX")
SCRIPT="$SCRIPT" T="$inner" timeout "$(long 60)" bash "$T/g34.sh" "$0" "$T/g34" > "$T/g34.log" 2>&1
left=$(node -e 'console.log(process.argv.slice(1).filter(id => { try { process.kill(Number(id), 0); return true } catch { return false } }).join(" "))' $(cat "$T/g34.a" "$T/g34.b"))
check "g34 the cleanup leaves no program and no folder behind" "$([ -s "$T/g34.b" ] && [ -z "$left" ] && [ ! -e "$inner" ] && echo yes)" "left: $left $(ls -d "$inner" 2>/dev/null) $(tail -n 3 "$T/g34.log")"

echo "gate-slot test: $pass passed, $fail failed$([ $unproven -eq 0 ] || echo ", $unproven not proven (too little free memory), run it again later")"
[ $fail -eq 0 ] && [ $((pass + unproven)) -gt 0 ] || exit 1
[ $unproven -eq 0 ] || exit 75
