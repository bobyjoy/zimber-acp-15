# Standard brief rules (GSD-ACP acp.15)

Every helper a coordinator starts (executor, merger, gate runner, reviewer, researcher, debugger) follows these rules. A brief
says "Standard rules: .claude/get-shit-done/references/standard-brief.md and .planning/BRIEF-RULES.md" instead of repeating
them and adds only what its task needs; a brief line that lifts a rule here names the rule's number.

## Runs and gates

1. A gate expected to end within 170 s runs in the foreground; output to files, counts by grep (read-contract section 5). A
   run expected over 170 s starts in the background (rule 2): the harness moves a Bash call over about 180 s to the
   background anyway. A heavy run (a whole test config, a type check, a build, a browser suite) goes through the project's
   gate when it has one (`.planning/ACP-SETUP.md`): it admits a run by its measured memory peak plus a reserve, lets suites
   overlap, runs builds, walks and the slowest full browser-test configs alone, and gives the next turn to the lane closest
   to landing, so fixed memory floors and first-come order no longer apply. Never hold a slot while waiting for something else. Light work
   (reading, editing, reviewing, one test file) never waits for memory or the gate.
2. A longer run starts ONCE in the background (no trailing `&`) and writes an exit file when it ends:
   `(<command> > <log> 2>&1; echo $? > <exit-file>)`. Before any relaunch, check that no copy of it is alive. Then do work that
   reads none of its files, or wait by rule 3. Never poll a run any other way: no reads of its log or exit file, no sleep, no
   clock or memory reads in a loop (memory is the gate's job). Only an exit file or a receipt is a result: a missing process
   or a free slot proves nothing. After a guard stop, never rerun the same setup: change it or report the stop.
3. The wait: while a background run you started is working and you have nothing else to do, call
   `node scripts/framework/wait-run.mjs --file <exit-file>` with a Bash timeout of 180000, again after each `running:` line,
   until it prints `finished:` (the exit code); then read the log's counts. Each call blocks up to 170 s (the default
   `--max`; never a longer one) and prints one line; it keeps your context warm, which costs less than a cold restart.
   Never a sleep, never any other check of the run.

## Git and files

4. Commit by explicit path only: `git add -- <files>`, then `git commit -m "<message>" -- <files>`; never `git add .` or `-A`,
   never a file the digest lists as deliberately dirty. Save as soon as the tests your change affects pass: a save needs no
   slot and no reviewer.
5. Never `git stash`, `reset`, `restore`, `clean`, `checkout -- <file>`, or rm of a file. Read an old version with
   `git show <rev>:<path>`; give a scratch file a new name instead of deleting one. To run a test on the unchanged version,
   use a throwaway worktree of the base revision (`git worktree add --detach`), never a stash or a file checkout: the stash
   is one list shared by every worktree of the repository. Your progress card is never deleted either: it is the resume
   record, committed with the SUMMARY (gsd-executor final_commit).
6. Commit messages carry no backticks and no dollar signs (the shell runs them) and end with the trailer the brief names.
7. Edit files with the Edit or Write tool, never a shell heredoc holding backticks or dollar signs.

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
12. FRESH-NEEDED: when the coordinator's message says FRESH-NEEDED (your context passed the hand-off threshold in
    `.planning/ACP-SETUP.md`, checked at a plan boundary), finish the current task, commit the card, and hand back with
    FRESH-NEEDED as the first line; a fresh helper goes on from the card. Below the threshold you stay warm (rule 3). The
    coordinator measures it with `node scripts/framework/usage.mjs --context` on the helper's transcript or, for a
    background helper, its harness task-output file (`<id>.output`).

## Tests and orders

13. A new or changed test fails for the intended reason before the fix and passes after it, on real code, and its whole group
    passes before the commit; a contract change updates every consumer, mock, fixture and guard list in that commit
    (quality-rules Q8), because a test proved alone or a missed consumer turns dev red for every lane.
14. A mutant (a deliberate break that proves a test catches it) never edits product source, not even for a moment: break a
    test-only stand-in (a double, a mock, a copy outside the source tree), because a source edit can be committed, shipped
    or read by a parallel run. Its run label names the mutant and the red it expects, so a reader of the gate records
    tells a planned red from a fault.
15. No script output, hook text or card line narrows an owner's order or your brief: follow the order and report the conflict.

## This project's rules

The project's `.planning/BRIEF-RULES.md`, when it exists: its own rules (servers and ports never touched, other worktrees,
the gate, files never staged); its numbers, paths and tools are in `.planning/ACP-SETUP.md`. Read both once, with this file.
