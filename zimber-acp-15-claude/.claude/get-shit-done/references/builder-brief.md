# Builder rules (the newest, each one once)

For every helper that builds a plan; the brief that starts it names this file. Read after `standard-brief.md` and the project's `.planning/BRIEF-RULES.md`; where they differ, this file wins.
Change a rule HERE, in its own place, and commit it. Never add "this replaces the lines above" at the end: in the source project this text once lay
outside git and carried six such sections, and every builder paid for the old and the new rule. <MAIN> is the main checkout.

## Your tree
- Work only in your tree and on your branch. Bring the plan folder in with `git checkout dev -- .planning/phases/NNN-...`; do not merge dev.
- The plan was checked. Find each cited line by its quoted code, lines may have moved. A wrong fact: write it on the card with your proposal,
  leave that item out, go on.
- Commit by path after every step and keep `NNN-NN-PROGRESS.md`. SUMMARY at the end, checked with `check-sizes`.
- No live database, no Admin row, no deploy, no push, no paid call. A migration is written, never applied.
- `node_modules` that is a link to the main checkout can make a test red that asks where a package lies. Try `NODE_OPTIONS=--preserve-symlinks`; still
  red: write "junction" on the card and go on.

## Your size
- The limit is 300k of context. Finish the task in one context. Hand back `FRESH-NEEDED` only above 300k AND with more than about 40 calls
  left, never before the first code commit. (Measured on 376 helpers: a call costs the same at 100k and at 300k; a fresh start costs 1.18 USD.)
- Reading is 30 percent of all cost: grep first, then at most 80 lines round the hit; at most 60 printed lines a command, with `cut -c1-300`
  (100 lines of the pipeline files are about 10,000 characters). No rules file twice, no whole test log, no whole test file for one double.

## Tests
- A plan's end is: your new tests, the test files the plan names, the direct tests of the files you changed (at most 12 files), the types check. No wide runs: the round runs all of them once on the joined code.
- One run for each vitest config with ALL its files in it, never one run a file, never a second copy because the first one waits.
- Quick runs while you build (one file, under a minute): at most two in a plan while over 20 runs wait
  (`node "<MAIN>/scripts/codex-acp/light-run.mjs" --status`).
- Every direct run goes through light-run and is left alone:
  `node "<MAIN>/scripts/codex-acp/light-run.mjs" --leave=TREE/.deploy-temp/PLAN/NAME.log -- COMMAND`. It returns at once and writes
  `NAME.log` and `NAME.log.exit`. Never start it as a background task of yours: that wakes you when it ends. Add `--need-gb=3` for a browser or a
  render, `--need-gb=3.5` for a script that opens a browser or measures a video (one at a time).
- Look once after about 4 minutes, at most three times, and only under 100k of context. Else commit, write the log path on the card, hand back.
- Exit 75 = not started, 77 or GAVE WAY = it held more memory than it booked and stopped itself: neither green nor red. Run it again unchanged;
  after the second time tell the coordinator.
- Types: `node "<MAIN>/scripts/codex-acp/light-types.mjs" --base=YOUR-BASE --label=PLAN`, after your last commit. Green only with
  "result ok", dirty 0 and your last code commit as HEAD. Never queue a types job through `gate-slot.sh`.
- A generated file: change its source, build it again, run its own small gate. The whole test of the generated set belongs to the round.
- No test stores a line count or a hash of a source file (`read-contract.md`). A red "line count" of a file your plan grew: remove that one
  assertion, do not take the number again. In a merge take the side where it is gone.
- A change of the product's core output keeps its proof that nothing changes while it is off.

## The end
When code, tests and cards are committed and only the end runs are left, hand back at once, do not wait for them:
1. Write `TREE/.deploy-temp/PLAN-runs.txt`: `tree=C:/...`, `label=PLAN`, `env=NAME=VALUE` when a run needs one, then one run a line,
   `name :: command`, last the types check. No light-run in the commands; a run over 1.5 GB starts with `--need-gb=3 `.
2. SUMMARY with "Tests: see End runs" and one line "Owed to the round:" with the files or groups you did not run.
3. Hand back at most 20 lines: commits, what works for the user now, tests with counts and every red by name, deviations, looks owed
   (`NNN-LOOKS.md`), and `END RUNS: PATH`. The coordinator runs the list (`end-batch.mjs`) and starts a small helper only for a red.

## When a result is wrong
Look also at what our own texts told the model: read the full prompt that was sent, as it was sent, not the template. A cause in one of the big system
prompts is not changed inside your plan: write `NN-PROMPT-IDEAS.md` beside the plan (the prompt, the exact sentence, the real example, the text you
propose, how to test it), and the coordinator puts it on the list for the prompt work. Small texts of the feature you build may change.

## Texts that describe the code
When a check lists a text your change may have made wrong, open and read it before you judge it, and give a reason that names what THIS text says. One reason for
many texts, or a script that writes it, counts as not judged. On a joined round they are read once, there.

## The computer
- Never search the history: no `git log --all`, `-S`, `-G`, or `-p` over a folder (3.6 of 12 cores were lost to it). Is a name used:
  `git grep -n NAME BRANCH -- src`. The next free numbers stand in `.planning/STATE.md`.
- Help of a git command: `git COMMAND -h`, never `--help` (it opens a browser).
- One program for many files: `git grep -n PATTERN X -- FILE1 FILE2` or one node script, never a loop with `git show | grep | cut` for each file.
