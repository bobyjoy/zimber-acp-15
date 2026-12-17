#!/usr/bin/env bash
# Self-test for scripts/framework/gate-slot.sh (acp.13 E5). Runs in a TEMP folder through GATE_SLOTS_DIR, never touches the live
# gate-slots folder. Usage (Git Bash): bash scripts/framework/gate-slot.test.sh [path-to-gate-slot.sh] [copy-of-legacy-launcher]
# Takes about 1 minute. Exit 0 when every case passes.
HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT=${1:-$HERE/gate-slot.sh}
T=$(mktemp -d "${TMPDIR:-/tmp}/gate-slot-test.XXXXXX") || exit 2
export GATE_SLOTS_POLL=1
pass=0; fail=0
ok() { echo "pass $1"; pass=$((pass+1)); }
bad() { echo "FAIL $1"; fail=$((fail+1)); }
check() { if [ "$2" = "yes" ]; then ok "$1"; else bad "$1 ${3:-}"; fi; }
winpid_of() { cat "/proc/$1/winpid" 2>/dev/null; }
fresh() { rm -rf "$T/d"; mkdir -p "$T/d/queue"; export GATE_SLOTS_DIR="$T/d"; unset GATE_SLOTS_MAX; }
bgpids=""
cleanup() { for p in $bgpids; do kill "$p" 2>/dev/null; done; sleep 1; rm -rf "$T"; }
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
timeout 30 bash "$SCRIPT" g1 bash -c 'exit 7' 2>/dev/null; rc=$?
check "g1 exit code 7 passes through, no slot and no ticket left" "$([ $rc -eq 7 ] && [ -z "$(ls -d "$T"/d/slot-* 2>/dev/null)" ] && [ -z "$(ls "$T/d/queue")" ] && echo yes)" "rc=$rc"

# g2: two waiters keep their order (MAX=1): the holder sleeps; B arrives before C; B must run before C
fresh; export GATE_SLOTS_MAX=1
timeout 60 bash "$SCRIPT" holder bash -c 'sleep 6' 2>/dev/null & h=$!; bgpids="$bgpids $h"
sleep 1.5
timeout 60 bash "$SCRIPT" B bash -c "echo B >> '$T/order'" 2>/dev/null & b=$!; bgpids="$bgpids $b"
sleep 1.5
timeout 60 bash "$SCRIPT" C bash -c "echo C >> '$T/order'" 2>/dev/null & c=$!; bgpids="$bgpids $c"
timeout 90 bash -c 'while kill -0 "$0" 2>/dev/null || kill -0 "$1" 2>/dev/null || kill -0 "$2" 2>/dev/null; do sleep 1; done' $h $b $c
check "g2 two waiters keep their order (B then C)" "$([ "$(tr '\n' ' ' < "$T/order" 2>/dev/null)" = "B C " ] && echo yes)" "got: $(cat "$T/order" 2>/dev/null | tr '\n' ' ')"

# g3: a dead holder's slot (winpid gone, file fresh) is reclaimed
fresh; export GATE_SLOTS_MAX=1
new_dead
mkdir "$T/d/slot-1"; echo "ghost pid=1 winpid=$DEAD start=now cwd=/ cmd=x" > "$T/d/slot-1/owner"
start=$(date +%s)
out=$(timeout 30 bash "$SCRIPT" g3 true 2>&1); rc=$?
check "g3 a dead holder's slot is reclaimed within 15 s" "$([ $rc -eq 0 ] && echo "$out" | grep -q 'got slot-1' && [ $(( $(date +%s) - start )) -lt 15 ] && echo yes)" "rc=$rc $out"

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
out=$(timeout 30 bash "$SCRIPT" g6 true 2>&1); rc=$?
check "g6 an old-format owner file over 4 hours old is reclaimed" "$([ $rc -eq 0 ] && echo "$out" | grep -q 'got slot-1' && echo yes)" "rc=$rc $out"

# g7: a dead ticket at the head of the queue is removed and does not block
fresh
new_dead
mkdir -p "$T/d/queue"; echo "ghost winpid=$DEAD v=3" > "$T/d/queue/1000000000000000000-$DEAD"
out=$(timeout 30 bash "$SCRIPT" g7 true 2>&1); rc=$?
check "g7 a dead ticket is removed and the run goes ahead" "$([ $rc -eq 0 ] && [ -z "$(ls "$T/d/queue")" ] && echo yes)" "rc=$rc $out"

# g8: the owner file holds winpid= beside the old fields
fresh
timeout 30 bash "$SCRIPT" g8 bash -c "cp \"$T/d/slot-1/owner\" '$T/g8.owner'" 2>/dev/null
check "g8 the owner file has label, pid=, winpid=, start=, cwd=, cmd=" "$(grep -Eq '^g8 pid=[0-9]+ winpid=[0-9]+ start=.* cwd=.* cmd=' "$T/g8.owner" 2>/dev/null && echo yes)" "$(cat "$T/g8.owner" 2>/dev/null)"

# live_bash FILE: starts a bash that sleeps, writes its WINDOWS pid to FILE (for tickets and owner files of "live" processes)
live_bash() { bash -c 'cat /proc/$$/winpid > "$1"; sleep 60; true' _ "$1" & bgpids="$bgpids $!"; sleep 1; }

# g9 (B1): the script is immune to an in-place rewrite while it runs: whole body in main(), last line "main "$@"; exit $?"
fresh
lastline=$(tail -n 1 "$SCRIPT"); want='main "$@"; exit $?'
check "g9a the whole body is inside main() and the last line is main with exit" "$([ "$lastline" = "$want" ] && grep -q '^main() {$' "$SCRIPT" && echo yes)"
cp "$SCRIPT" "$T/gs-copy.sh"
cp "$(dirname "$SCRIPT")/heavy-run.cjs" "$T/heavy-run.cjs"
cp "$(dirname "$SCRIPT")"/heavy-{memory.cjs,run.ps1,priority.cjs} "$T/"
timeout 30 bash "$T/gs-copy.sh" g9 bash -c 'sleep 4; exit 7' 2>/dev/null & g9=$!; bgpids="$bgpids $g9"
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
timeout 30 bash "$SCRIPT" g11 bash -c "echo 'thief pid=1 winpid=424242 start=now cwd=/ cmd=x' > '$T/d/slot-1/owner'" 2>/dev/null
check "g11 a slot whose owner file is no longer ours is left alone at exit" "$(grep -q '^thief ' "$T/d/slot-1/owner" 2>/dev/null && echo yes)"

# g12 (S2 x4): a ticket whose winpid is now a LIVE NON-bash process (pid reuse) does not block the queue
fresh
sleep 60 & sl=$!; bgpids="$bgpids $sl"; sleep 1
slw=$(winpid_of $sl)
echo "ghost winpid=$slw v=3" > "$T/d/queue/1000000000000000000-$slw"; mkdir -p "$T/d/queue"
start=$(date +%s)
out=$(timeout 30 bash "$SCRIPT" g12 true 2>&1); rc=$?
check "g12 a ticket held by a live non-bash pid is dropped; the run goes ahead within 15 s" "$([ $rc -eq 0 ] && [ $(( $(date +%s) - start )) -lt 15 ] && echo yes)" "rc=$rc $out"

# g13 (S2 x2): a waiter whose own ticket file was removed re-creates it and still runs
fresh; export GATE_SLOTS_MAX=1
timeout 60 bash "$SCRIPT" H13 bash -c 'sleep 4' 2>/dev/null & h=$!; bgpids="$bgpids $h"
sleep 1.5
timeout 40 bash "$SCRIPT" W13 bash -c "echo ran > '$T/g13.ran'" 2>/dev/null & w=$!; bgpids="$bgpids $w"
sleep 1.5
rm -f "$T"/d/queue/*-*
wait $h; wait $w; rc=$?
check "g13 a waiter whose ticket vanished re-creates it and runs once the slot is free" "$([ $rc -eq 0 ] && [ -e "$T/g13.ran" ] && echo yes)" "rc=$rc"

# g14 (S2 x3): an unwritable queue folder ends with exit 3 and a message naming the folder (no endless wait)
fresh; rm -rf "$T/d"; mkdir -p "$T/d"; : > "$T/d/queue"
out=$(timeout 30 bash "$SCRIPT" g14 true 2>&1); rc=$?
check "g14 an unwritable queue folder: exit 3, one message naming the folder" "$([ $rc -eq 3 ] && echo "$out" | grep -q "$T/d/queue" && echo yes)" "rc=$rc $out"

# g15 (S2): a v=3 ticket of a live bash that stopped touching it is dropped after 3 polls; g16: an old-format ticket (no v=3) of a live bash still holds the head
fresh
live_bash "$T/g15.win"
echo "ghost winpid=$(cat "$T/g15.win") v=3" > "$T/d/queue/1000000000000000000-$(cat "$T/g15.win")"; touch -d "1 minute ago" "$T/d/queue/1000000000000000000-$(cat "$T/g15.win")"
out=$(timeout 30 bash "$SCRIPT" g15 true 2>&1); rc=$?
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
# to a file, and we poll for its line for up to 60 s; the holders sleep long enough and are stopped afterwards.
timeout 120 bash "$SCRIPT" s1 bash -c 'sleep 60' 2>/dev/null & h1=$!; bgpids="$bgpids $h1"
timeout 120 bash "$SCRIPT" s2 bash -c 'sleep 60' 2>/dev/null & h2=$!; bgpids="$bgpids $h2"
for i in $(seq 1 60); do [ -f "$GATE_SLOTS_DIR/slot-2/owner" ] && break; sleep 1; done
timeout 100 bash "$SCRIPT" s3 true > "$T/g17.out" 2>&1 & w=$!; bgpids="$bgpids $w"
for i in $(seq 1 60); do grep -q 'busy)' "$T/g17.out" 2>/dev/null && break; sleep 1; done
out=$(cat "$T/g17.out" 2>/dev/null)
check "g17 a slot folder with spaces: the waiting line says 2/2 busy" "$(echo "$out" | grep -q '(2/2 busy)' && echo yes)" "$out"
kill $w $h1 $h2 2>/dev/null; wait $w $h1 $h2 2>/dev/null

# g18 (owner off switch): GATE_SLOTS_OFF=1 runs the command directly, exit code passes through, no slot and no ticket
fresh
out=$(GATE_SLOTS_OFF=1 timeout 30 bash "$SCRIPT" g18 bash -c 'echo direct; exit 5' 2>/dev/null); rc=$?
check "g18 GATE_SLOTS_OFF=1: command runs directly, exit 5 passes through, no slot, no ticket" "$([ $rc -eq 5 ] && [ "$out" = direct ] && [ -z "$(ls -d "$T"/d/slot-* 2>/dev/null)" ] && [ -z "$(ls "$T/d/queue" 2>/dev/null)" ] && echo yes)" "rc=$rc out=$out"

# g19: exercise the main admission path without opening the real queue or ledger.
# Relocate only the shared directory constant in an isolated copy of the launcher.
fresh
repo="$T/repo"; fw="$repo/scripts/framework"
mkdir -p "$fw" "$repo/.planning/workstreams/dev"
cp "$(dirname "$SCRIPT")"/heavy-{memory.cjs,run.cjs,run.ps1,priority.cjs,ticket.cjs,tsc-changes.cjs} "$(dirname "$SCRIPT")/next-16-typecheck.cjs" "$fw/"
sed 's|\${HOME}/.claude/gate-slots|./test-slots|g' "$SCRIPT" > "$fw/gate-slot.sh"
(
  cd "$repo" || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  timeout 30 bash scripts/framework/gate-slot.sh g19 bash -c 'printf x >> attempts; exit 76'
  [ $? -eq 76 ] && [ "$(cat attempts)" = x ] && [ -z "$(ls test-slots/queue)" ] &&
    [ ! -e test-slots/slot-1 ] && node -e '
      const state = require("./.planning/workstreams/dev/HEAVY-PAUSES.json")
      if (state.active || state.last.code !== 76 || state.last.label !== "g19") process.exit(1)'
) > "$T/g19.log" 2>&1
if [ $? -eq 0 ]; then ok "g19 measured queue preserves command exit 76 without retry"; else bad "g19 $(cat "$T/g19.log")"; fi

# Exercise real Bash tickets, process monitors and the memory ledger together.
# No dependencies or network. First run each tiny npm script alone to record its peak.
legacy=""
if [ -n "${2-}" ]; then legacy=$(realpath "$2") || exit 2; fi
cat > "$repo/package.json" <<'JSON'
{"private":true,"scripts":{"test:a":"node probe.cjs a","test:b":"node probe.cjs b"}}
JSON
cat > "$repo/probe.cjs" <<'JS'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const [, , name, mode] = process.argv
const data = require('./.planning/workstreams/dev/HEAVY-PAUSES.json')
const mark = file => fs.writeFileSync(file, '')
if (mode === 'measure') {
  assert.equal(data.active.shared, false)
  assert.equal(data.peers.length, 0)
} else if (name === 'a') {
  mark('a.started')
  setTimeout(() => mark('a.done'), 10000)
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
gate_fixture() { timeout 50 bash scripts/framework/gate-slot.sh "$@"; }
wait_start() {
  for i in $(seq 1 25); do [ -f "$1.started" ] && return 0; sleep 1; done
  return 1
}
(
  cd "$repo" || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  gate_fixture measure-a npm run test:a -- measure || exit 1
  gate_fixture measure-b npm run test:b -- measure || exit 1
  gate_fixture a npm run test:a & first=$!
  wait_start a && gate_fixture b npm run test:b -- overlap
  wait "$first" && [ -f overlap ]
) > "$T/g20.log" 2>&1
if [ $? -eq 0 ]; then ok "g20 measured suites overlap through Bash with MAX=1"; else bad "g20 $(tail -n 16 "$T/g20.log")"; fi
(
  cd "$repo" || exit 1
  export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
  gate_fixture --landing-build g21-split-test node probe.cjs compile --experimental-build-mode compile \
    --next-stage node probe.cjs types next-16-typecheck.cjs \
    --next-stage node probe.cjs generate --experimental-build-mode generate & build=$!
  wait_start compile || { wait "$build"; exit 1; }
  if [ -n "$legacy" ]; then
    GATE_SLOTS_MAX=4 timeout 40 bash "$legacy" old bash -c 'test -f generate.done && touch old.done' & old=$!
    sleep 1
  fi
  gate_fixture after npm run test:b -- after & later=$!
  wait "$build"; result=$?
  wait "$later" || result=1
  if [ -n "$legacy" ]; then wait "$old" && [ -f old.done ] || result=1; fi
  [ "$result" = 0 ] && [ -f after ] && [ -z "$(ls test-slots/queue)" ] &&
    node -e 'const {peaks}=require("./.planning/workstreams/dev/HEAVY-PAUSES.json")
      for (const stage of ["compile","types","generate"]) if (!peaks["build-"+stage]?.bytes) process.exit(1)'
) > "$T/g21.log" 2>&1
if [ $? -eq 0 ]; then ok "g21 one exclusive reservation, three separate build measurements"; else bad "g21 $(tail -n 25 "$T/g21.log")"; fi

echo "gate-slot test: $pass passed, $fail failed"
[ $fail -eq 0 ]
