# Zimber ACP 15 Claude: operating rules

Every session reads this file once. It is short on purpose: a rule joins it only after the same failure has happened twice, and rule edits are batched into one commit a day. (Evidence: short instruction files work better than long ones, and each compaction of a long chat loses detail. See `docs/research-codex-frameworks.md`.)

## 1. Standing text is a map
- CLAUDE.md stays at about 100 lines: where things are, not their history. Dated decisions go to an archive that agents do not read.
- The memory index holds one line per topic file, grouped by topic. The details live in the topic file.

## 2. Fresh context
- One fresh executor per plan (or per 2-3 small plans). It reads the plan, the stream digest and the files it changes. It hands back once, at the end or at a real blocker. It sends no progress messages.
- Set the hand-off point from the model's real context window, leaving room for the reply (for example, about 150k on a 200k window). Never copy the number from another tool.
- The coordinator restarts instead of compacting. After each merge round, or once a day at a quiet moment, it writes the stream digest (what is running, what lands next, open questions, the last commit), and a fresh coordinator session starts from that digest.

## 3. Finish before starting
- Finish plans already in progress before starting new ones; work closest-to-done first.
- At most 5 open phases. At the cap, land a phase before opening another.
- Merge the base branch into each lane at least once a day.

## 4. Tests
- Use the project's own test scripts, in test mode with test keys. Per run, record only the command, the exit code, the pass and fail counts and the log path.
- Run a whole test set once, then re-run only the failures. Before calling a failure new, run the same test on the base branch.
- Up to 3-4 lanes may run test suites at the same time, one suite per lane. A full build or a full type check runs alone. Use the shared heavy-job lock, and stop a heavy run safely when free memory falls below 4 GiB.
- Keep at least one real (not faked) check per change.
- A commit that touches only planning or documentation files never invalidates finished test results.

## 5. Output
- Long output goes to a file. The chat sees at most about 30 lines: counts, failures and the log path.

## 6. Budget
- Every status report carries one weekly-usage line: percent used, pace per hour and the time of the reset.
- At 85%, start no new plans. At 92%, save everything (progress cards and the digest) and tell the owner.

## 7. The owner's time
- Decide reversible local questions yourself, with a stated default that applies when nobody answers within an hour. Ask the owner only about money, production, data, pushes and direction.
- Before the owner sleeps or leaves, clear every open question, so the night never waits on one.
