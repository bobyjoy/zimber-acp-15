# ACP setup (example): one project's numbers, paths and tools

This is an example. Copy it to `.planning/ACP-SETUP.md` in your project and replace every value with your own. Each value below
is the measured setting of the one project this package was taken from (a Next.js app with a local job server, on a Windows PC
with Git Bash, December 2026). None of them is a rule: change each one when your own measurements say so.

The general ACP rules (`.claude/get-shit-done/references/standard-brief.md`, `quality-rules.md`, `coordinator.md`) hold no
project numbers or paths; they link to `.planning/ACP-SETUP.md`. It is a project file (`FRAMEWORK.md`, Layout): install never
re-pulls it, a merge of the home branch carries it. A value changes on the home branch only together with the measurement or
the decision that moves it, named on its line.

## Memory and disk (the gate admits heavy runs: standard-brief rule 1)

- The gate (example): `bash "<REPO>/scripts/framework/gate-slot.sh" <label> <command>` from Git Bash, always the main
  checkout's copy, from any worktree (it snapshots itself and its helpers into the main checkout's `.deploy-temp/gate-*`, then
  queues). `--signed-in-walk` and `--landing-build` take the exclusive turn. Measured peaks and pauses:
  `.planning/workstreams/dev/HEAVY-PAUSES.json` (written by the gate; never by hand). Off: `GATE_SLOTS_OFF=1`.
  The gate needs its `heavy-*.cjs` helpers and the repository layout beside it, so never copy `gate-slot.sh` alone to another
  folder. An older single-file launcher kept for other repositories can share the same queue folder (`GATE_SLOTS_DIR`).
- Reserve (example): 4 GiB free above a job's measured peak (the peak plus 10% when its last run was stopped); 2 GiB for
  signed-in walks and solo full type checks; the browser stays open. These are the defaults in `heavy-memory.cjs`; change them
  there. Source: three days of measured runs on that PC, where a lane landed with a 2 GiB reserve and the browser open.
- Heap flags are ceilings, not needs (example): the type check keeps `NODE_OPTIONS=--max-old-space-size=9216` (the default heap
  ran out of memory on that PC). The project's older fixed free-memory floors per tool were heap ceilings read as needs; they
  are retired.
- Alone (example): the production build, signed-in walks, the slowest full browser-test configs.
- Disk (example): 50 GiB free on the system drive plus the projected growth of the job and its peers (`heavy-memory.cjs`).

## Machines

- Example: one main PC runs everything. A second PC, when you have one, runs light suites at an exact SHA only; builds, whole
  type checks, the slowest browser-test configs and signed-in walks stay on the main PC.

## Packages with their own test command (quality-rules Q8)

- Example: `npm --prefix <service-a> test`, `npm --prefix <service-b> test`. List every package with its own `package.json`
  and tests here. The root sweep never runs them (in that project one service's tests were red for two months unseen).

## Agent hand-off (standard-brief rule 12)

- Hand-off threshold (example): 200k tokens of context (`node scripts/framework/usage.mjs --context`), checked at a plan
  boundary; past it the next plan goes to a fresh helper started from the progress card; below it keep-warm (`wait-run.mjs`)
  continues. Set it from your model's measured cost per call: in that project half of the agents' spend was in calls over
  200k context, and the cost per call more than doubled between about 76k and 315k. A trial, judged after one week against
  tokens per plan (`.planning/TOKEN-LEDGER.md`); the value before it was 300k.

## Landing and pace (coordinator.md)

- Landing target (example): 2 hours from all-green (review and lane suites passed on one SHA) to landed on the home branch.
- Open phases (example): at most 5.
- Process alarm (example): records outgrow code at 3 record commits to 1 code commit over a day (measured once on the Codex
  side: 13 correction plans, 16 code commits and 0 merges in 23 hours).
- Owner questions (example): a local, reversible question unanswered for 30 minutes takes its recommendation.
- Weekly pace (example): at 95% of the weekly usage limit only the nearest merge continues; read the percentage from your
  plan's usage screen.
- Paid checks (example): a cap per check that needs no question (`<CAP_USD>`), a cap per full regression run
  (`<CAP_USD_RUN>`), and whether a merge blocker that only a paid test can clear may spend it. Set your own caps and whether
  a provider balance floor applies.

## Tools adopted in acp.14 (each with its off switch; one measured trial: `FRAMEWORK.md`, Switching a feature off)

The last three tools ship in `zimber-acp-15-codex/scripts/codex-acp/`; in a project they live in `scripts/codex-acp/`.

- heavy-detached: `node scripts/framework/heavy-detached.cjs build|walk-build|types|walk <lane> <SHA> <lane-root>
  <new-evidence-dir> <app-port> <job-server-port>` from the main checkout: a build or walk survives its launcher and its exit
  lands atomically in `.deploy-temp/heavy-completions`. Adapt its commands to your app first. Off: run the command through the
  gate as a normal background run (standard-brief rule 2).
- sweep-catchup and sweep-readers: `node scripts/codex-acp/sweep-catchup.mjs --dry|--run <lane> <full merge SHA> <plan.json>
  [--worktree]` from the main checkout on the home branch: keeps the passes of groups that read no incoming or conflicted path.
  Off: rerun the full sweep after the catch-up merge.
- sweep-plan: `node scripts/codex-acp/sweep-plan.mjs <input.json>` (sets with measured `mainPcSeconds` and `secondPcSeconds`)
  prints the split with the earliest finish. Off: every set on the main PC.
- landing-time: `node -e "import('./scripts/codex-acp/landing-time.mjs').then(m=>console.log(JSON.stringify(m.devArrival(process.cwd(),
  process.argv[1]))))" <full lane tip SHA>` prints when that tip landed on the home branch (from the reflog of `refs/heads/dev`,
  the script's home branch name). Off: take the merge commit's time.
- When Codex owns `scripts/codex-acp/`, the Claude side runs these tools and never edits them; a needed change goes to Codex as
  a review-exchange packet (`exchange/PROTOCOL.md`).
