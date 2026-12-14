# Standard brief rules (GSD-ACP acp.13)

Every helper a coordinator starts (executor, merger, gate runner, reviewer, researcher, debugger) follows these rules. A brief
says "Standard rules: .claude/get-shit-done/references/standard-brief.md and .planning/BRIEF-RULES.md" instead of repeating
them and adds only what its task needs; a brief line that lifts a rule here names the rule's number.

## Runs and gates

1. A gate expected to end within 170 s runs in the foreground, one at a time; output to files, counts by grep
   (read-contract section 5). A run expected over 170 s starts in the background (rule 2): the harness moves a Bash call
   over about 180 s to the background anyway. A heavy run (a whole test config, a type check, a build, a browser suite) waits for a slot
   of the machine's queue when the project has one: `scripts/framework/gate-slot.sh <label> <command>` (where it is
   deployed: `.planning/BRIEF-RULES.md`), first come, first served, safe across sessions; never hold a slot while waiting
   for something else.
2. A longer run starts ONCE in the background (no trailing `&`) and writes an exit file when it ends:
   `(<command> > <log> 2>&1; echo $? > <exit-file>)`. Before any relaunch, check that no copy of it is alive. Then do work that
   reads none of its files, or wait by rule 3. Never poll a run any other way: no reads of its log or exit file, no sleep, no
   clock or memory reads in a loop (free memory is checked once, before the run).
3. The wait: while a background run you started is working and you have nothing else to do, call
   `node scripts/framework/wait-run.mjs --file <exit-file>` with a Bash timeout of 180000, again after each `running:` line,
   until it prints `finished:` (the exit code); then read the log's counts. Each call blocks up to 170 s (the default
   `--max`; never a longer one) and prints one line; it keeps your context warm, which costs less than a cold restart.
   Never a sleep, never any other check of the run.

## Git and files

4. Commit by explicit path only: `git add -- <files>`, then `git commit -m "<message>" -- <files>`; never `git add .` or `-A`,
   never a file the digest lists as deliberately dirty.
5. Never `git stash`, `reset`, `restore`, `clean`, `checkout -- <file>`, or rm of a file. Read an old version with
   `git show <rev>:<path>`; give a scratch file a new name instead of deleting one. The one delete: your own progress card at
   close (gsd-executor final_commit).
6. Commit messages carry no backticks and no dollar signs (the shell runs them) and end with the trailer the brief names.
7. Edit files with the Edit or Write tool, never a shell heredoc holding backticks or dollar signs.

## Secrets and permissions

8. Never print a secret (keys, tokens, passwords, env files); use stored credentials through the app's own code, by name.
9. A denied permission: stop and report it; never retry the same act another way.

## Reporting

10. The progress card (`templates/progress.md`) at each task boundary, committed by path with the task.
11. One hand-back, at the end: commits (sha, one line each), gates (counts, output files), deviations, what was not done and
    why. Never an interim hand-back: it ends your run.
12. FRESH-NEEDED: when the coordinator's message says FRESH-NEEDED (your context passed about 300,000 tokens), finish the
    current task, commit the card, and hand back with FRESH-NEEDED as the first line; a fresh helper goes on from the card.
    The coordinator measures it with `node scripts/framework/usage.mjs --context` on the helper's transcript or, for a
    background helper, its harness task-output file (`<id>.output`).

## This project's rules

The project's `.planning/BRIEF-RULES.md`, when it exists: its own rules (servers and ports never touched, other worktrees,
gate floors, files never staged). Read it once, with this file.
