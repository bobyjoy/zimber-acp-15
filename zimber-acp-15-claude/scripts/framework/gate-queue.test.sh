#!/usr/bin/env bash
# What a waiting ticket costs (acp.45), and that sharing one look at the queue loses no wake. Runs in a TEMP folder on a relocated
# copy of the gate (as gate-slot.test.sh g19), never on the live queue.
# Usage (Git Bash): bash scripts/framework/gate-queue.test.sh [framework-folder] [older-framework-folder]
#   The first folder is tested (default: this one). The older one gives q5 its old tickets (default: a rebuilt old waiter).
#   QUEUE_TICKETS (30) and QUEUE_SECONDS (60): the size of the count in q1. QUEUE_ONLY="q1 q2" runs some cases.
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=$(cd "${1:-$HERE}" && pwd) || exit 2
OLD=${2-}; [ -z "$OLD" ] || OLD=$(cd "$OLD" && pwd) || exit 2
T=$(mktemp -d "${TMPDIR:-/tmp}/gate-queue-test.XXXXXX") || exit 2
export GATE_SLOTS_DIR=./test-slots GATE_SLOTS_MAX=1
# The relocated copies must hand over to the fixture repo, never to a main checkout named in the environment.
unset ACP_MAIN_REPO
unset GATE_FOR_PID GATE_SLOTS_POLL GATE_PASS_EVERY ACP_GATE_BACKFILL
pass=0; fail=0; pids=""
check() { if [ "$2" = yes ]; then echo "pass $1"; pass=$((pass+1)); else echo "FAIL $1 ${3-}"; fail=$((fail+1)); fi; }
want() { [ -z "${QUEUE_ONLY-}" ] || [[ " $QUEUE_ONLY " == *" $1 "* ]]; }
# The holder's bash answers a signal only when its command ends, so the stop file ends that first.
stop() { local p; [ -z "${R-}" ] || touch "$R/hold.stop"; for p in $pids; do kill "$p" 2>/dev/null; done; for p in $pids; do wait "$p" 2>/dev/null; done; pids=""; }
trap 'stop; sleep 1; rm -rf "$T"' EXIT
native() { cygpath -am "$1" 2>/dev/null || printf '%s\n' "$1"; }
# until_ SECONDS COMMAND...: waits for the event itself; the seconds only end a hang.
# Five times that on a loaded PC (measured: load 240 made a passing case red at 60 s).
until_() { local end=$(( $(date +%s) + $1 * 5 )); shift; until "$@"; do [ "$(date +%s)" -lt "$end" ] || return 1; sleep 0.5; done; }
exists() { compgen -G "$1" >/dev/null; }
gone() { ! compgen -G "$1" >/dev/null; }

FILES="heavy-memory.cjs heavy-run.cjs heavy-run.ps1 heavy-priority.cjs heavy-ticket.cjs heavy-tsc-changes.cjs next-16-typecheck.cjs"
# repo NAME: a fixture main checkout with a landing round (so the order asks git, as the live one does) and measured suites
repo() {
  R="$T/$1"; mkdir -p "$R/scripts/framework" "$R/.planning/workstreams/dev/lanes" "$R/.deploy-temp"
  local f; for f in $FILES; do cp "$SRC/$f" "$R/scripts/framework/"; done
  sed -e 's|\${HOME}/.claude/gate-slots|./test-slots|g' -e 's|~/.claude/gate-slots|./test-slots|g' -e "s|<REPO>|$R|g" "$SRC/gate-slot.sh" > "$R/scripts/framework/gate-slot.sh"
  git init -q "$R" 2>/dev/null
  echo '{"landing":{}}' > "$R/.deploy-temp/round-state.json"
  cat > "$R/package.json" <<'JSON'
{"private":true,"scripts":{"test:hold":"node hold.cjs hold","test:small":"node hold.cjs small","test:big":"node hold.cjs big"}}
JSON
  # A job marks its start, then lives until its stop file is there.
  cat > "$R/hold.cjs" <<'JS'
const fs = require('node:fs'), name = process.argv[2]
fs.writeFileSync(name + '.started', String(Date.now()))
if (name === 'hold') setInterval(() => { if (fs.existsSync('hold.stop')) process.exit(0) }, 200)
JS
  node -e '
    const run = ms => [1,2,3].map(() => ({ ms, label:"seed", time:"2026-12-23T00:00:00.000Z" }))
    require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ pauses:[], active:null,
      // An unrecognised command books 2.5 GiB until three such sizes are known: these are small, so a busy PC never refuses them.
      peaks:{ "suite#a":{bytes:1000}, "suite#b":{bytes:1000}, "suite#c":{bytes:1000}, "test:hold":{bytes:1000}, "test:small":{bytes:1000}, "test:big":{bytes:2**41} },
      runs:{ "test:hold":run(3600000), "test:big":run(1000) } }))' "$(native "$R/.planning/workstreams/dev/HEAVY-PAUSES.json")"
  cd "$R" || exit 2
}
gate() { exec bash scripts/framework/gate-slot.sh "$@"; }
start() { ("$@") >> "$R/out.log" 2>&1 & LAST=$!; pids="$pids $LAST"; }
hold() { start gate q-hold npm run test:hold; HOLD=$LAST; until_ 120 exists hold.started; }
tickets() { grep -L '^gate-held ' test-slots/queue/* 2>/dev/null | wc -l; }
enough() { [ "$(tickets)" -ge "$1" ]; }
ticket_of() { grep -l "^$1 " test-slots/queue/* 2>/dev/null | head -1; }
has_ticket() { [ -n "$(ticket_of "$1")" ]; }

# Counts programs, not guesses: every bash of the gate reads count.bash first (BASH_ENV), where each program it may start is a
# function that logs one line and then starts it; count.cjs does the same for what node starts. A subshell that starts no
# program is not counted, so the real number of processes of the old loop is higher.
cat > "$T/count.bash" <<'SH'
for __p in node git tasklist powershell date touch stat grep sed basename dirname ls sort wc cat rm mv mkdir mkfifo sleep cygpath seq ps awk; do
  eval "$__p() { printf '%s\n' '$__p' >> \"\$QUEUE_COUNT\"; command $__p \"\$@\"; }"
done
SH
cat > "$T/count.cjs" <<'JS'
const cp = require('node:child_process'), fs = require('node:fs'), path = require('node:path')
for (const name of ['spawn','spawnSync','execFile','execFileSync']) {
  const real = cp[name]
  cp[name] = function (file, ...rest) {
    fs.appendFileSync(process.env.QUEUE_COUNT_NODE, path.basename(String(file)).replace(/\.exe$/i, '') + '<node\n')
    return real.call(this, file, ...rest)
  }
}
JS

if want q1; then
  # q1: one measured suite runs, an exclusive job heads the queue (it waits for the gate to empty), the rest are small suites behind it
  # whose run time nobody knows, so none may start: a queue that was measured.
  n=${QUEUE_TICKETS:-30}; secs=${QUEUE_SECONDS:-60}
  repo q1; hold || echo "q1: no holder"
  export QUEUE_COUNT="$R/count.log" QUEUE_COUNT_NODE; QUEUE_COUNT_NODE=$(native "$R/count.log"); : > count.log
  counted() { export BASH_ENV="$T/count.bash" NODE_OPTIONS="--require=\"$(native "$T/count.cjs")\"" GATE_FOR_PID; GATE_FOR_PID=$(cat "/proc/$2/winpid" 2>/dev/null); shift 2; gate "$@"; }
  start counted x $$ q-head bash -c 'touch head.ran'
  until_ 120 enough 1
  for ((i = 2; i <= n; i++)); do start counted x $$ "q-small-$i" npm run test:small; done
  until_ 600 enough "$n" || echo "q1: only $(tickets) tickets"
  # Let each make its first try, then count.
  tried() { [ "$(grep -l '"holds"' .deploy-temp/heavy-completions/*.gate.running.json 2>/dev/null | wc -l)" -ge "$n" ]; }
  until_ 600 tried || echo "q1: only $(grep -l '"holds"' .deploy-temp/heavy-completions/*.gate.running.json 2>/dev/null | wc -l) have tried"
  sleep 5; before=$(wc -l < count.log); t0=$(date +%s); sleep "$secs"; after=$(wc -l < count.log); took=$(( $(date +%s) - t0 ))
  total=$(( (after - before) * 60 / took ))
  echo "q1: $(tickets) waiting tickets started $total programs a minute ($(( total / n )) each):" \
    "$(tail -n "+$((before + 1))" count.log | sort | uniq -c | sort -rn | head -14 | awk '{printf "%s %s, ", $2, $1}')"
  # The head looks and tries in one program that stays (acp.48): the same for 3 tickets or 300, and nearly nothing. acp.45 to acp.47: 183 for 6.
  # A ticket not touched for three polls is dropped and comes back with its waiter's next look: on a full processor 27 of the 30 stood
  # there at one moment. All must be there at some moment, so none started and none was lost.
  until_ 60 enough "$n"; all=$?
  check "q1 $n waiting tickets start at most ${QUEUE_BOUND:-60} programs a minute together" "$([ $all -eq 0 ] && [ $total -le "${QUEUE_BOUND:-60}" ] && echo yes)" "$total a minute, $(tickets) tickets"
  stop; unset QUEUE_COUNT QUEUE_COUNT_NODE
fi

# killed LABEL: ends the waiting ticket of that label as Windows does (no trap runs): its ticket file stays behind
killed() {
  local t w; t=$(ticket_of "$1"); w=${t##*-}
  end_pid "$w"
  # A try for admission that was under way is a process of its own and would still start the job: end it too.
  w=$(node -p 'const fs=require("node:fs"),d=".deploy-temp/heavy-completions/";fs.readdirSync(d).filter(n=>n.endsWith(".gate.running.json"))
    .map(n=>JSON.parse(fs.readFileSync(d+n,"utf8"))).find(r=>r.label===process.argv[1])?.monitorPid||""' "$1" 2>/dev/null)
  [ -n "$w" ] && end_pid "$w"
}
end_pid() { if command -v taskkill >/dev/null 2>&1; then taskkill //F //PID "$1" >/dev/null 2>&1; else kill -9 "$1" 2>/dev/null; fi; }

if want q2; then
  # q2: the head is killed outright. The next ticket must notice by itself and run; the dead ticket's file goes.
  repo q2; hold
  start gate q-dead bash -c 'touch dead.ran'; until_ 60 has_ticket q-dead
  start gate q-next bash -c 'touch next.ran'; until_ 60 has_ticket q-next
  start gate q-last bash -c 'touch last.ran'; until_ 60 has_ticket q-last
  # A killed ticket behind the head goes at the next look too, though the head still waits.
  start gate q-middle bash -c 'touch middle.ran'; until_ 60 has_ticket q-middle; sleep 6
  middle=$(ticket_of q-middle); killed q-middle; until_ 60 gone "$middle"; cleaned=$?
  dead=$(ticket_of q-dead); killed q-dead; touch hold.stop
  until_ 90 exists next.ran && until_ 90 exists last.ran
  check "q2 killed tickets are removed, behind the head and at it, and the next two run in order" "$([ -f next.ran ] && [ -f last.ran ] && [ ! next.ran -nt last.ran ] && [ $cleaned -eq 0 ] && [ ! -e middle.ran ] && [ ! -e dead.ran ] && [ ! -e "$dead" ] && echo yes)" "$(tail -5 out.log)"
  stop
fi

if want q3; then
  # q3: a ticket dies while it looks at the queue for all. Its claim stays behind; the others go on without it.
  repo q3; hold
  start gate q-one bash -c 'touch one.ran'; until_ 60 has_ticket q-one
  start gate q-two bash -c 'touch two.ran'; until_ 60 has_ticket q-two
  sleep 6
  # Every claim name of the next 40 s is taken by nobody alive for one generation: the shared look is gone, its first claims are there.
  now=$(date +%s); rm -f test-slots/look; for ((k = now / 10; k <= now / 10 + 1; k++)); do echo dead > "test-slots/look-0-$k"; done
  touch hold.stop
  until_ 90 exists one.ran && until_ 90 exists two.ran
  check "q3 a claim left by a dead ticket holds nobody back" "$([ -f one.ran ] && [ -f two.ran ] && echo yes)" "$(tail -5 out.log)"
  stop
fi

if want q4; then
  # q4: behind a head that waits for memory a smaller suite still passes, also when it could not at its first try.
  repo q4
  start gate --wait-until="$(date -u -d '+10 minutes' +%Y-%m-%dT%H:%M:%SZ)" q-big npm run test:big
  until_ 60 exists '.deploy-temp/managed-work/waiting/*.json'
  peak() { node -e 'const fs=require("node:fs"),[,f,n,b]=process.argv,d=JSON.parse(fs.readFileSync(f,"utf8"));d.peaks["test:"+n]={bytes:Number(b)};fs.writeFileSync(f,JSON.stringify(d))' \
    "$(native .planning/workstreams/dev/HEAVY-PAUSES.json)" "$1" "$2"; }
  peak small 4398046511104
  export GATE_PASS_EVERY=2; start gate q-small npm run test:small; SMALL=$LAST; unset GATE_PASS_EVERY
  until_ 60 has_ticket q-small; sleep 12; early=$(ls small.started 2>/dev/null)
  peak small 1000
  until_ 60 exists small.started; wait "$SMALL"; rc=$?
  check "q4 a suite behind a memory wait starts once it fits" "$([ -z "$early" ] && [ -f small.started ] && [ $rc -eq 0 ] && echo yes)" "early=$early rc=$rc $(tail -5 out.log)"
  stop
fi

if want q5; then
  # q5: old and new tickets in one queue: they run in the order they came, whichever kind leads.
  repo q5; hold
  if [ -n "$OLD" ]; then
    mkdir -p "$R/older/scripts/framework"; for f in $FILES; do cp "$OLD/$f" "$R/older/scripts/framework/"; done
    # The older copy works on the same queue, ledger and work folder: its snapshot is taken from its own files.
    sed -e 's|\${HOME}/.claude/gate-slots|./test-slots|g' -e 's|~/.claude/gate-slots|./test-slots|g' -e "s|<REPO>|$R|g" "$OLD/gate-slot.sh" > "$R/older/gate-slot.sh"
    old_gate() {
      local id; id=$(node -p 'require("node:crypto").randomUUID()'); mkdir -p "$R/.deploy-temp/gate-$id"
      cp "$R/older/scripts/framework/"* "$R/.deploy-temp/gate-$id/"; cp "$R/older/gate-slot.sh" "$R/.deploy-temp/gate-$id/gate-slot.sh"
      exec bash --noprofile --norc "$R/.deploy-temp/gate-$id/gate-slot.sh" "$@"
    }
    for who in new1 old1 new2 old2 new3; do
      case $who in old*) start old_gate "q-$who" bash -c "echo $who >> order";; *) start gate "q-$who" bash -c "echo $who >> order";; esac
      until_ 60 has_ticket "q-$who"
    done
    sleep 8; touch hold.stop; full() { [ "$(cat order 2>/dev/null | wc -l)" -ge 5 ]; }
    until_ 240 full; until_ 60 gone 'test-slots/queue/*'
    check "q5 old and new tickets run in the order they came" "$([ "$(tr '\n' ' ' < order)" = "new1 old1 new2 old2 new3 " ] && gone 'test-slots/queue/*' && echo yes)" "$(tr '\n' ' ' < order 2>/dev/null) $(tail -5 out.log)"
  else echo "q5 left out: name an older framework folder"; fi
  stop
fi

if want q6; then
  # q6: waiting tickets whose own run has ended withdraw, though nobody but one ticket asks Windows for the list of processes.
  repo q6; hold
  bash -c 'cat /proc/$$/winpid > run.pid; until [ -e run.stop ]; do sleep 0.5; done; true' & run=$!; until_ 20 exists run.pid; sleep 1
  export GATE_FOR_PID; GATE_FOR_PID=$(cat run.pid)
  start gate q-a bash -c 'touch a.ran'; a=$LAST; start gate q-b bash -c 'touch b.ran'; b=$LAST; unset GATE_FOR_PID
  until_ 60 has_ticket q-a; until_ 60 has_ticket q-b; sleep 8; both=$(has_ticket q-a && has_ticket q-b && echo yes)
  touch run.stop; wait $run
  wait "$a"; ra=$?; wait "$b"; rb=$?
  check "q6 the tickets of an ended run withdraw, not before it ends" "$([ "$both" = yes ] && [ $ra -eq 143 ] && [ $rb -eq 143 ] && [ ! -e a.ran ] && [ ! -e b.ran ] && echo yes)" "both=$both ra=$ra rb=$rb"
  stop
fi

if want q7; then
  # q7: a full queue loses no time: the head starts within 10 s of the end of the job it waits for (until_: five times that on a loaded PC).
  repo q7; hold
  start gate q-first bash -c 'date +%s%3N > first.ran'; until_ 60 has_ticket q-first
  for i in 1 2 3 4; do start gate "q-more-$i" npm run test:small; done; until_ 60 enough 5; sleep 8
  touch hold.stop; wait "$HOLD"; freed=$(date +%s%3N); written() { [ -s first.ran ]; }
  until_ 10 written; ok=$?; late=$(( $(cat first.ran 2>/dev/null || date +%s%3N) - freed )); echo "q7: the head started $late ms after the slot was free"
  check "q7 the head starts soon after the slot frees" "$([ $ok -eq 0 ] && echo yes)" "not after $late ms"
  stop
fi

if want q8; then
  # q8: a stop comes twice (timeout signals the process, then its group): the cleanup still takes the ticket away.
  repo q8; hold
  for i in 1 2 3 4 5 6; do start timeout 15 bash scripts/framework/gate-slot.sh "q-stop-$i" npm run test:small; done
  for p in $pids; do [ "$p" = "$HOLD" ] || wait "$p"; done
  check "q8 tickets stopped twice leave nothing in the queue" "$([ "$(tickets)" -eq 0 ] && echo yes)" "$(ls test-slots/queue)"
  stop
fi

if want q9; then
  # q9: what the caller reads. A waiting ticket ended by Windows (its bash alone gives 0), a stopped one, a run that passes and one that fails.
  repo q9; hold
  coded() { local n=$1; shift; bash scripts/framework/gate-slot.sh "$@" > "$n.log" 2>&1; echo $? > "$n.exit"; }
  start coded ended q-ended bash -c 'touch ended.ran'; until_ 60 has_ticket q-ended; sleep 5; killed q-ended
  start coded stopped q-stopped bash -c 'touch stopped.ran'; until_ 60 has_ticket q-stopped
  w=$(ticket_of q-stopped); w=${w##*-}; for p in /proc/[0-9]*; do [ "$(cat "$p/winpid" 2>/dev/null)" = "$w" ] && kill -TERM "${p#/proc/}"; done
  until_ 60 exists ended.exit; until_ 60 exists stopped.exit; left=$(tickets); touch hold.stop; wait "$HOLD"
  coded passes q-passes bash -c 'exit 0'; coded fails q-fails bash -c 'exit 7'; coded help --help npm run test:small; coded typo --landing-build --nope npm run test:small
  codes="$(cat ended.exit stopped.exit passes.exit fails.exit help.exit typo.exit | tr '\n' ' ')"
  last() { [[ "$(tail -n 1 "$1.log")" == *" never started" ]]; }
  check "q9 a run that never started is never 0 and says so last; an unknown option is refused" "$([ "$codes" = "70 143 0 7 2 2 " ] && last ended && last stopped &&
    last help && ! last passes && ! last fails && [ "$left" -eq 0 ] && gone '*.ran' && gone 'test-slots/queue/*' && echo yes)" "codes=$codes left=$left $(tail -n 1 ended.log) | $(tail -n 1 stopped.log)"
  stop
fi

if want q10; then
  # q10 (acp.48): the head that waits in one program answers a stop at once, and ends by itself, without its job, when Windows ends only its bash.
  repo q10; hold
  row_of() { grep -l "\"label\":\"$1\"" .deploy-temp/heavy-completions/*.json 2>/dev/null | head -n 1; }
  stays() { grep -Eq '"times":([3-9]|[1-9][0-9])' "$(row_of "$1")" /dev/null; }
  monitor() { node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).monitorPid' "$(row_of "$1")" 2>/dev/null; }
  start gate q-stop bash -c 'touch stop.ran'; s=$LAST; until_ 60 stays q-stop; m1=$(monitor q-stop)
  t0=$(date +%s); kill -TERM "$s"; wait "$s"; rs=$?; took=$(( $(date +%s) - t0 ))
  start gate q-alone bash -c 'touch alone.ran'; a=$LAST; until_ 60 stays q-alone; m2=$(monitor q-alone)
  t=$(ticket_of q-alone); end_pid "${t##*-}"; wait "$a"; ra=$?; touch hold.stop; wait "$HOLD"
  start gate q-after bash -c 'touch after.ran'; wait "$LAST"; rl=$?
  left() { node -e 'process.exit(process.argv.slice(1).some(p=>{try{process.kill(Number(p),0);return true}catch{return false}})?0:1)' "$m1" "$m2"; }
  left; alive=$?
  check "q10 a head that stays is stopped at once, and never outlives its bash" "$([ $rs -eq 143 ] && [ $took -le 20 ] && [ $ra -ne 0 ] && [ $rl -eq 0 ] && [ -n "$m1" ] && [ -n "$m2" ] && [ $alive -eq 1 ] &&
    grep -q '"outcome":"withdrawn"' "$(row_of q-stop)" && [ ! -e stop.ran ] && [ ! -e alone.ran ] && gone 'test-slots/queue/*' && gone 'test-slots/slot-*' && echo yes)" "rs=$rs took=$took ra=$ra rl=$rl m=$m1,$m2 alive=$alive $(tail -5 out.log)"
  stop
fi

cd / || exit 2
echo "gate-queue test: $pass passed, $fail failed"
[ $fail -eq 0 ]
