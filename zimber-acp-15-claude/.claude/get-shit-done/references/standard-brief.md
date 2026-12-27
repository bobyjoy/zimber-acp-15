# Standard brief rules (GSD-ACP acp.66)

Every helper a coordinator starts (executor, merger, gate runner, reviewer, researcher, debugger) follows these rules. A brief
says "Standard rules: .claude/get-shit-done/references/standard-brief.md and .planning/BRIEF-RULES.md" instead of repeating
them and adds only what its task needs; a brief line that lifts a rule here names the rule's number.

## Runs and gates

1. A gate expected to end within 170 s runs in the foreground; output to files, counts by grep (read-contract section 5). A
   run expected over 170 s starts in the background (rule 2): the harness moves a Bash call over about 180 s to the
   background anyway. A heavy run (a whole test config, a whole type check, a build, a browser suite) goes through the project's
   gate when it has one (`.planning/ACP-SETUP.md`): it admits a run by its measured memory peak plus a reserve, lets suites
   overlap, runs builds, walks and the slowest full browser-test configs alone, and gives the next turn to the lane closest
   to landing, so fixed memory floors and first-come order no longer apply. Never hold a slot while waiting for something else. Light work
   (reading, editing, reviewing) never waits for memory or the gate. A quick check never queues behind a long one: work of about
   a minute (the changed-files type check, a few test files) goes through the project's light gate (ACP-SETUP), never the queue. Its exit 75 (not started) and 77 (gave way: it held more
   memory than it booked) are neither green nor red: run it again unchanged, after a second 77 alone or through the gate. A small diagnostic test outside the gate (one file, or a
   light row of at most three) follows the project's no-slot rules (`.planning/ACP-SETUP.md`) word for word, because a
   worker ran three-file checks beside an admitted build. A test-name filter passed through the gate (vitest `-t`) holds no
   `|`, no space and no `[`, `*` or `?`, because the gate's shell globs such an argument and strips its backslashes (a
   37-test selection was lost). The early changed-types step runs the project's changed-files type check with its tests
   option (ACP-SETUP), because a changed test's type errors otherwise surface only in the whole type check after its queue.
2. A longer run starts ONCE in the background (no trailing `&`) and writes an exit file when it ends:
   `(<command> > <log> 2>&1; echo $? > <exit-file>)`. Before any relaunch, check that no copy of it is alive. Then do work that
   reads none of its files, or wait by rule 3. Never poll a run any other way: no reads of its log or exit file, no sleep, no
   clock or memory reads in a loop (memory is the gate's job). Only an exit file or a receipt is a result: a missing process
   or a free slot proves nothing. After a guard stop, never rerun the same setup: change it or report the stop.
3. The wait: when you have nothing else to do while your background runs work, call, ALONE in its step,
   `node scripts/framework/wait-run.mjs --file <exit-file>` (several runs: one call with `--file A --file B`, it returns at the first
   that ends, `--all` at the last) with a Bash timeout of 180000, again in the next step after each `running:` line, until it prints
   `finished:` (the exit code); then read the log's counts. It blocks up to 170 s, because the harness moves a call to the background at
   180 s. A step that waits holds ONLY that call: your cache lives 5 minutes, calls of one step run one after another, and past it
   the whole context is paid for again. Never a sleep or a loop of your own, never any other check of the run. No helper of your own
   that you then wait for, when it may take over 4 minutes: do that work yourself, or name it in your hand-back.

## Git and files

4. Commit by explicit path only: `git add -- <files>`, then `git commit -m "<message>" -- <files>`; never `git add .` or `-A`,
   never a file the digest lists as deliberately dirty. Save as soon as the tests your change affects pass: a save needs no
   slot and no reviewer.
5. Never `git stash`, `reset`, `restore`, `clean`, `checkout -- <file>`, or rm of a file. Read an old version with
   `git show <rev>:<path>`; give a scratch file a new name instead of deleting one. To run a test on the unchanged version,
   use a throwaway worktree of the base revision (`git worktree add --detach`), never a stash or a file checkout: the stash
   is one list shared by every worktree of the repository. A throwaway base or mutant worktree (under your lane's
   `.deploy-temp`) goes when its step ends through the project's worktree cleanup tool (in the source project
   `node scripts/codex-acp/worktree-cleanup.mjs --run --tree PATH --force`; not in this package)
   (junctions unlinked first, evidence kept; it removes the tree once idle past the project's cleanup hours, and the
   coordinator's tick takes what is left), never a recursive delete. Your progress card is never deleted either: it is the
   resume record, committed with the SUMMARY (gsd-executor final_commit).
6. Commit messages carry no backticks and no dollar signs (the shell runs them) and end with the trailer the brief names.
7. Edit files with the Edit or Write tool, never a shell heredoc holding backticks or dollar signs.
18. Read a file over about 150 lines by grep or by line range, never whole; a log, a generated file or a JSON result never
    whole, because in the source project a helper reached 221k tokens in ten minutes by reading big files whole and had to be replaced.
    A note or hand-back quotes the few lines that decide (file:line), never a dump of a file or a log.
19. Evidence (screenshots, media outputs, logs, run outputs) goes to the project's scratch folder or its private storage, never into git; only a listed test fixture is committed. Before your final
    commit run `node scripts/framework/check-sizes.mjs --added <home branch>`: it refuses added files under the evidence folders
    and added files over the size limit, and the track landing check refuses the same at landing (folders, limit and fixtures:
    `.planning/ACP-SETUP.md`, Repo weight and scratch). Old scratch goes only by the project's scratch cleanup (in the source project
    `worktree-cleanup.mjs --scratch`; not in this package), never by a recursive delete.

## Secrets and permissions

8. Never print a secret (keys, tokens, passwords, env files); use stored credentials through the app's own code, by name.
9. A denied permission: stop and report it; never retry the same act another way.

## Reporting

10. The progress card (`templates/progress.md`) at each task boundary, committed by path with the task. Its times come from
    the event (commit, receipt, log); a forecast says so. A heavy job that vanished is resubmitted only when no hold from
    the coordinator stands; a ticket withdrawn on a hold stays withdrawn until the coordinator says go.
11. One hand-back, at the end: commits (sha, one line each), gates (each with its command, exit code, counts, log path and
    first failure verbatim), deviations, what was not done and why. An exit 0 or a finished wrapper is not a pass: the counts
    are. Never an interim hand-back: it ends your run.
12. FRESH-NEEDED (acp.58): finish the task in one context; commit and keep the card after every step. Hand back FRESH-NEEDED
    only above the hand-off threshold in `.planning/ACP-SETUP.md` (300k) AND with more than about 40 calls left; never before
    the first code commit because of size. Then finish the current step, commit the card, and hand back with FRESH-NEEDED as
    the first line; a fresh helper goes on from the card. A gate job you queued or started is not yours to
    wait for then: write its ticket or label and exit file into the card and hand back; the fresh helper waits for it.
    Below the threshold you stay warm (rule 3). A planner or checker follows the same limit without being told, and names a
    long test run for the executor or the coordinator instead of waiting for it. The
    coordinator measures it with `node scripts/framework/usage.mjs --context` on the helper's transcript or, for a
    background helper, its harness task-output file (`<id>.output`).
    End runs: when only the plan's end tests are left, do not wait for them. Commit, write the list (`tree=`, `label=`, `name :: command`
    lines; the head of `scripts/codex-acp/end-batch.mjs` shows the form) and hand back with `END RUNS: <path>`. The coordinator
    runs the list in the background, and only a red gets a small fresh helper.

## Tests and orders

13. A new or changed test fails for the intended reason before the fix and passes after it, on real code, and its whole group
    passes before the commit; a contract change updates every consumer, mock, fixture and guard list in that commit
    (quality-rules Q8), because a test proved alone or a missed consumer turns dev red for every lane. The same holds for a
    fix of a walk script or any checker: before an expensive retry (a walk, a paid run, a long queue), a cheap test that
    drives the changed interaction fails on the old version and passes on the new one, because a walk fix passed the same
    27 tests before and after and failed live twice, each after a 35-50 minute queue.
14. A mutant (a deliberate break that proves a test catches it) never edits product source, not even for a moment: break a
    test-only stand-in (a double, a mock, a copy outside the source tree), because a source edit can be committed, shipped
    or read by a parallel run. Its run label names the mutant and the red it expects, so a reader of the gate records
    tells a planned red from a fault.
15. No script output, hook text or card line narrows an owner's order or your brief: follow the order and report the conflict.
17. Edit as you go. A plan revision or a repair with several findings checks ONE finding, makes its edit, and records it (a
    commit or a card line) before it checks the next. Never check every finding before the first edit: a helper that
    reaches the hand-off threshold must leave applied edits, not only notes. (A revision planner spent 220k tokens on
    three blockers and handed back zero plan edits.)

## Tracks

16. A brief names the plan's track and its home. The lane takes in its track (`git merge --no-ff TRACKBRANCH`), not the
    home branch, and the plan lands into the track by the track landing check (in the source project, not in this package:
    `node scripts/codex-acp/track-land.mjs --run LANE SHA`), then
    `--land LANE SHA`, never by a merge into the home branch, because tracks reach it only by the coordinator's daily
    landing. A brief that names no track lands as before. A track reaches the home branch only by the daily landing; its
    check before that takes in the home branch first (in the source project, not in this package:
    `node scripts/codex-acp/track-train.mjs --sync ID`), then runs `track-land --run ID HEAD --base REF`
    at that tree's HEAD exactly, REF the last tip.json tip or a first-parent commit (without --base it refuses: home dev).

20. Few, full turns. Before a step, list what you need to know, then ask it all in one turn: several commands in one shell call,
    independent READING calls side by side, exact line ranges; never beside a wait or a long test (rule 3). Every extra turn reads your
    whole context again.

## This project's rules

The project's `.planning/BRIEF-RULES.md`, when it exists: its own rules (servers and ports never touched, other worktrees,
the gate, files never staged); its numbers, paths and tools are in `.planning/ACP-SETUP.md`. Read both once, with this file.
