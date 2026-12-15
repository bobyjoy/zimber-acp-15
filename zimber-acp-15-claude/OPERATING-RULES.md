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
- Decide how many test jobs run together from each job's measured memory peak and the live free memory, keeping a memory guard on. Builds and signed-in app walks run alone. The guard's numbers (for example, stop at 2 GiB free for a walk, 4 GiB for builds and suites) are this machine's current settings, not rules: change them when measurements say so. Paused work resumes by itself.
- Test the running app the way a user does: the real app with normal networking, the approved test account in test mode, every changed screen on desktop and phone. Never fake or seal the environment. Every HTTP error, failed request and console error fails the walk, except answers the app gives by design, which are recorded separately.
- Walk the production build, not the development server (a development server compiles pages in memory; one walk needed 13.75 GB). If production mode serves scheduled jobs that development mode leaves out, keep those schedules off whenever the local app shares real data.
- Pay for a test only when a free check cannot answer the question. Read the provider balances first and keep each check under its cap.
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

## 8. Rules that hold
- Write rules as goals and must-nots, not step lists. The agent works out the steps.
- A lesson counts only when the scripts, wake-up texts and hooks that drive the agents agree with it. Put each lasting change where it takes effect, and mark the older rule it replaces. (A written lesson "give idle machines work every round" was overridden for a night by a wake-up text that said "skip dispatch when quiet".)
- Every round, including quiet ones, check every machine and give idle capacity eligible work. A hung command must not freeze the coordinator.
- When two or more lanes are ready, consider landing them as one combined candidate with one full test run, build and walk.
