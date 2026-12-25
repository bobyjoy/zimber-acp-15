# Zimber ACP 15 Claude: operating rules

Every session reads this file once. It is short on purpose: a rule joins it only after the same failure has happened twice, and rule edits are batched into one commit a day. (Evidence: short instruction files work better than long ones, and each compaction of a long chat loses detail. See `docs/research-codex-frameworks.md`.)

The numbers below are one project's measured settings, not rules. Keep yours in `.planning/ACP-SETUP.md` (start from `ACP-SETUP.example.md`) and change them when your measurements do. The detailed coordinator rules are in `.claude/get-shit-done/references/coordinator.md`.

## 1. Standing text is a map
- CLAUDE.md stays at about 100 lines: where things are, not their history. Dated decisions go to an archive that agents do not read.
- The memory index holds one line per topic file, grouped by topic. The details live in the topic file.

## 2. Fresh context
- One fresh executor per plan (or per 2-3 small plans). It reads the plan, the stream digest and the files it changes. It hands back once, at the end or at a real blocker. It sends no progress messages.
- Set the agent hand-off point from the model's measured cost per call, and keep it in the setup file (for example 300k of context). Count what a fresh start costs too: its successor reads everything again. A helper finishes its task in one context and commits after every step; it hands off only past that point and with much work left. Never copy the number from another tool.
- The coordinator restarts instead of compacting (`/gsd:pause-work`, `/clear`, `/gsd:resume-work`). At each compaction, after each merge round, or once a day at a quiet moment, it writes the stream digest (what is running, what lands next, open questions, the last commit), and a fresh coordinator session starts from that digest.

## 3. Finish before starting
- Finish plans already in progress before starting new ones; work closest-to-done first.
- At most 5 open phases. At the cap, land a phase before opening another. A phase landed in parts still counts until its leftover plans land, and they go before any new phase.
- Merge the base branch into each lane at least once a day, and once more at its landing turn. A daily merge runs only the cheap checks (types of the changed files, the lane's own tests); the heavy gates (the full sweep, the build, the whole type check, the walk) run once, at the landing turn, because every landing ahead would expire them anyway. After the landing-turn merge, rerun only the test groups it reached; the build and the type check always run again.
- Landing: from all-green (review and lane tests passed on one commit) a lane lands within the target time in the setup file (for example 2 hours), or the coordinator names one blocker with its owner and a time. Tag each costly check "before landing" (proof that unfinished features are OFF, risks to the base branch) or "before release" (live quality runs, checks that need new test tools). Before-release checks go on the release checklist and never hold a landing.

## 4. Tests
- Use the project's own test scripts, in test mode with test keys. Per run, record only the command, the exit code, the pass and fail counts and the log path.
- Run a whole test set once, then re-run only the failures. Before calling a failure new, run the same test on the base branch, in a throwaway worktree of the base revision (`git worktree add --detach`), never through the stash, which is one list shared by every worktree. A file that passes alone on the same commit, or fails the same way on the base branch, reruns alone and does not restart the round.
- Decide how many test jobs run together from each job's measured memory peak and the live free memory, keeping a memory guard on. Builds and signed-in app walks run alone. The reserves (for example, 4 GiB free above a job's measured peak, 2 GiB for a walk) are this machine's current settings in the setup file, not rules: change them when measurements say so. Light work (reading, editing, one test file) never waits for memory. Paused work resumes by itself.
- Test the running app the way a user does: the real app with normal networking, the approved test account in test mode, every changed screen on desktop and phone. Never fake or seal the environment. Every HTTP error, failed request and console error fails the walk, except answers the app gives by design, which are recorded separately.
- Walk the production build, not the development server (a development server compiles pages in memory; one walk needed 13.75 GB). If production mode serves scheduled jobs that development mode leaves out, keep those schedules off whenever the local app shares real data.
- Pay for a test only when a free check cannot answer the question. Read the provider balances first and keep each check under its cap.
- Keep at least one real (not faked) check per change. An exit code 0 is not a pass: read the counts. A check of the running app judges what a person would see, never an HTTP 200 alone.
- A live check of the app's own AI names its path: a cheaper development path before the final test (set in the setup file), the app's production AI model for the final test and for any check that judges the output of the app's own AI agent.
- A commit that touches only planning or documentation files never invalidates finished test results.

## 5. Output
- Long output goes to a file. The chat sees at most about 30 lines: counts, failures and the log path.

## 6. Budget
- Every status report carries one weekly-usage line: percent used, pace per hour and the time of the reset.
- At 95% (the threshold in the setup file), only the merge nearest to landing continues. Every other lane saves its work by path, updates its progress card and stops, and the owner is told.

## 7. The owner's time
- Decide reversible local questions yourself. Log each open question with a recommendation in the one question log the setup file names, under its open heading; a local, reversible question unanswered for 30 minutes (the timeout in the setup file) takes its recommendation, and the report says so. Silence never approves an external or irreversible action. Ask the owner only about money, production, data, pushes and direction.
- Before the owner sleeps or leaves, clear every open question, so the night never waits on one.

## 8. Rules that hold
- Write rules as goals and must-nots, not step lists. The agent works out the steps.
- A lesson counts only when the scripts, wake-up texts and hooks that drive the agents agree with it. Put each lasting change where it takes effect, and mark the older rule it replaces. (A written lesson "give idle machines work every round" was overridden for a night by a wake-up text that said "skip dispatch when quiet".)
- Every round, including quiet ones, check every machine and give idle capacity eligible work. A hung command must not freeze the coordinator.
- Only the lane holding the landing turn runs the heavy gates; the lanes behind it keep their cheap checks green and wait. Lanes ready when a turn starts ride on it as one landing train (at most the train size in the setup file, for example 3): one full test run, build and walk. A red goes to the lane whose paths the failing test group reads, and that lane leaves the train.
- Every time on a lane card or progress card is read from the event (a commit, a receipt, a log), never written from memory.
- Tracks (16.0): a lane whose card names a track lands each plan into that track after only the tests its changed files reach; the tracks reach the base branch together in one daily landing that runs the heavy gates once, and a red there drops one track, never the whole landing. Merged worktrees are removed by script, one at a time, with their evidence kept.
- A broken rule is fixed where the behaviour comes from (a line the routine prints, the brief's opening line, a tool guard); a new rule text only when none of those can carry it. Repairs go to helpers too, and several findings are edited and recorded one at a time.
