# Read contract (GSD-ACP)

Every command, agent and plan in this project cites this file for what it reads. It names paths,
caps and the workstream rule. Adopted in phase 12 (`.planning/phases/framework/`).
Sections are cited by number: 1 Why, 2 Where state lives now, 3 Read contract by role, 4 Caps,
5 Test output goes to files, 6 Context budget rules, 7 Describing behaviour changes, 8 Gate economy,
9 Measure before planning, 10 Resuming and big files.

## Why

- STATE.md had grown to 429 KB (about 107k tokens) and ROADMAP.md to 576 KB (about 144k); phase 10's
  42 plans total 966 KB, and the plan checker was handed every one of them.
- The framework's own prompts are 2 to 6 percent of a spawn; inlining those files is 45 to 90 percent.
- A delivered plan cost 1.1 to 1.7M tokens. The cure is to read less and check the same: each role
  reads the small files below, by path, and nothing else by default.

## Where state lives now

A workstream is one session or feature line: one digest, one stream roadmap, one branch.
Every command resolves it with this block, quoted verbatim. `$PHASE` is the normalised phase id
that plan-phase.md resolves in its step 2, set before the block (commands without a phase skip the
last line).

```bash
# load_workstream (GSD-ACP, .claude/get-shit-done/references/read-contract.md section 2)
BR=$(git branch --show-current)
OVERRIDE=$(grep -o '"workstream"[[:space:]]*:[[:space:]]*"[^"]*"' .planning/config.json 2>/dev/null | sed 's/.*"\([^"]*\)"$/\1/')
WS_ID="${OVERRIDE:-$BR}"
if [ -z "$WS_ID" ]; then
  echo "Detached HEAD and no workstream override: see .planning/FRAMEWORK.md"; exit 1
fi
WS_DIR=".planning/workstreams/$WS_ID"
if [ ! -f "$WS_DIR/STATE.md" ]; then
  echo "No workstream $WS_ID ($WS_DIR/STATE.md missing): see .planning/FRAMEWORK.md"; exit 1
fi
DIGEST_BRANCH=$(grep -m1 '^branch:' "$WS_DIR/STATE.md" | sed 's/^branch:[[:space:]]*//')
if [ -z "$OVERRIDE" ] && [ "$DIGEST_BRANCH" != "$BR" ]; then
  echo "Digest branch: $DIGEST_BRANCH but checked-out branch $BR: see .planning/FRAMEWORK.md"; exit 1
fi
DIGEST_CONTENT=$(cat "$WS_DIR/STATE.md")
PHASE_ENTRY=$(awk -v n="$PHASE" 'BEGIN{p=0} /^## /{p=($0 ~ ("PHASE " n "([^0-9.]|$)"))} p' "$WS_DIR/ROADMAP.md")
```

- `OVERRIDE` is the `"workstream"` value in `.planning/config.json`. It is never set on dev: a
  branch forked from dev would inherit it. Set it only on a detached or oddly named checkout.
- `WS_ID` is the override, else the branch name. An empty `WS_ID` (detached HEAD, no override),
  a missing workstream directory, or a digest whose `branch:` is not the checked-out branch (with
  no override) each stop the command; the message names `.planning/FRAMEWORK.md`.

| File | Path | What it is |
|------|------|------------|
| the index | `.planning/STATE.md` | one row per workstream, the shared rules, the next free phase number |
| the digest | `.planning/workstreams/WS_ID/STATE.md` | this stream's now, recent plans, open decisions, rules |
| the stream roadmap | `.planning/workstreams/WS_ID/ROADMAP.md` | one H2 per live phase; `PHASE_ENTRY` is cut from it |
| the roadmap index | `.planning/ROADMAP.md` | preamble, milestone one-liners, current milestone, notes |
| milestones | `.planning/milestones/*-ROADMAP.md` | closed phases and the long one-liners in full |
| archived | `.planning/archived/` | the pre-workstream STATE.md and ROADMAP.md, date and stream id in the name |
| the ledger | `.planning/TOKEN-LEDGER.md` | one row per plan, written by the orchestrator |

## Read contract by role

`KB` is `.planning/RESOLVED-ISSUES-KB.md` and `.planning/knowledge-base/*`. Read a KB by
`grep -n` of a named heading, then a line range; never whole.

| Role | Reads | Never reads |
|------|-------|-------------|
| Orchestrator commands | the index; its own digest; `PHASE_ENTRY`; `.planning/config.json`; `references/quality-rules.md` Q2 when a check it ran or a verifier reported fails; the coordinating session `references/coordinator.md` and `.planning/ACP-SETUP.md` (once per session) | the archives; other streams' digests; the milestone files; a whole KB |
| Planner | `references/quality-rules.md` (once); for an AI-facing change (Q7) `.planning/ai-surfaces.json` and `.planning/EVALS.md`; the baseline card; the digest; `PHASE_ENTRY`; the fact sheet and the git delta since its commit (`git diff --name-only COMMIT..HEAD -- cited paths`); the phase's CONTEXT, RESEARCH, DISCOVERY; the SUMMARY frontmatter (first 30 lines) of the phase's own prior plans and of at most four named prior phases; KB by grep of a named heading; the source files it names; in revision, only the plans the issues name; a file over ~1,500 lines: its outline first (section 10) | the archive; every summary; other phases' plans |
| Plan checker | `references/quality-rules.md` (once); for an AI-facing plan (Q7) `.planning/EVALS.md` and `.planning/ai-surfaces.json` (its notes say which set covers which glob); only the plan(s) under check, by path (first pass: the plans this run created; revision: the plans the issues name; a re-check: also the previous issues and the changed lines); `PHASE_ENTRY`; CONTEXT; the baseline card; a file over ~1,500 lines: its outline first (section 10) | sibling plans already checked or executed; the digest; the roadmap index |
| Executor | the plan; the progress card (a continuation); the digest, inlined; `.planning/config.json`; `references/standard-brief.md` and `.planning/BRIEF-RULES.md` (once); the files the plan names; a prior SUMMARY only when the plan's context names it; the KB sections the plan names; a file over ~1,500 lines: its outline first (section 10) | other plans; either roadmap |
| Verifier | the phase's plans' `must_haves`; the summaries' frontmatter and Gates table (its `eval-SET` rows, Q7); `PHASE_ENTRY`; the code | the digest; other phases |
| Researcher | CONTEXT; `PHASE_ENTRY`; the digest's decisions section; KB by grep; the codebase | the archive; other phases' plans and summaries |

A file not in a role's Reads column is read only when the plan or the user names it, by path.
Every role reads a plan once, then by line range; a CHECK file or a sibling SUMMARY only when its brief names it (acp.12).
Spawn prompts inline the role's row as the Read contract row; an agent reads another section here by its line range when a rule names it, never the whole file.

## Caps

Enforced by `node scripts/framework/check-sizes.mjs` (the constants there are the source).

| File | Lines | Bytes |
|------|-------|-------|
| the index, `.planning/STATE.md` | 40 | 4000 |
| the roadmap index, `.planning/ROADMAP.md` | 80 | 16000 |
| a digest, `.planning/workstreams/*/STATE.md` | 100 | 12000 |
| a stream roadmap, `.planning/workstreams/*/ROADMAP.md` | 200 | 24000 |
| a plan, `*-PLAN.md` (the backstop; its size contract is `references/quality-rules.md` C1) | 250 | 40000 |
| a plan with `size_waiver: <reason>` (or an older plan's `size_exception`) | 400 | 60000 |
| a summary, `*-SUMMARY.md` | 120 | 16000 |

- Digest blocks: at most 8 lines per plan, for the last 5 plans; older plans one line each.
- The executor runs `check-sizes.mjs --file <its SUMMARY>` and `check-sizes.mjs --digest WS_ID`
  at close, before its metadata commit. `/gsd:pause-work` runs the default (no arguments).
- Nobody runs it over history. Files written before adoption are never rewritten to fit.
- Without `.planning/workstreams/` the script prints "not adopted yet" and exits 0.

## Test output goes to files

- vitest: always with `--config` and `--reporter=json --outputFile=.deploy-temp/PLAN-SUITE.json`
  (`.deploy-temp/` is gitignored). Read the counts with grep or
  `node -e` on `numFailedTests` / `numPassedTests`.
- Every other gate (tsc, eslint, build, a script): `> .deploy-temp/PLAN-NAME.log 2>&1`, then grep
  the count or the exit line.
- On failure read only the failing test names and the first 40 lines of the first failure.
- The teeth harness the same: one output file per mutant, counts by grep.
- Never run a suite to the terminal inside an agent; never `cat` a log.

## Context budget rules

Quoted from gsd-core's `references/context-budget.md`, credited to open-gsd/gsd-core
(https://github.com/open-gsd/gsd-core, `gsd-core/references/context-budget.md`, read 2026-09-25):

> 1. **Never** read agent definition files (`agents/*.md`) -- `subagent_type` auto-loads them
> 2. **Never** inline large files into subagent prompts -- tell agents to read files from disk instead
> 3. **Read depth scales with context window** -- [...]
>    - At < 500000 tokens (default 200k): read only frontmatter, status fields, or summaries. Never read full SUMMARY.md, VERIFICATION.md, or RESEARCH.md bodies.
> 4. **Delegate** heavy work to subagents -- the orchestrator routes, it doesn't execute
> 5. **Proactive warning**: If you've already consumed significant context (large file reads, multiple subagent results), warn the user: "Context budget is getting heavy. Consider checkpointing progress."

> | Tier | Usage | Behavior |
> |------|-------|----------|
> | PEAK | 0-30% | Full operations. Read bodies, spawn multiple agents, inline results. |
> | GOOD | 30-50% | Normal operations. Prefer frontmatter reads, delegate aggressively. |
> | DEGRADING | 50-70% | Economize. Frontmatter-only reads, minimal inlining, warn user about budget. |
> | POOR | 70%+ | Emergency mode. Checkpoint progress immediately. No new reads unless critical. |

Here: rule 3's frontmatter-only reading is the default at every window size (config.json carries
no `context_window` key); the table's fourth column, gsd-core's `context_guard_mode` trigger, is
not adopted. "Plans should complete within ~50% context" (the same file) stands.

## Describing behaviour changes

Borrowed from OpenSpec's delta specs as a discipline, not a tool.

Required for a plan whose `files_modified` names a file outside `.planning/` and `.claude/` that is
not `.md` (it changes user-visible or pipeline behaviour): the `<behaviour_delta>` block, or
ADDED / MODIFIED / REMOVED lines in the objective, one line each against current behaviour,
naming the file and the verifying test:

```
ADDED:    <new behaviour> (path/to/file.ts; test: path/to/x.test.ts)
MODIFIED: <old behaviour> -> <new behaviour> (path/to/file.ts; test: path/to/x.test.ts)
REMOVED:  <behaviour that goes> (path/to/file.ts; test: path/to/x.test.ts)
```

- "REMOVED: nothing" is a line. "test: none, <why>" when nothing can test it.
- MODIFIED and REMOVED lines also carry pins: and old: (section 9).
- Plans cite code as `path:line` ranges and never re-quote it.
- Plan size: `references/quality-rules.md` C1.
- A feature phase (acp.8, `references/feature-phase-shape.md`) is at most 3-4 plans cut by what the user gets (CORE,
  SURFACES, SHIP), each plan marked `phase_kind: feature`. A phase with too many plans is re-cut by that file's section 2.
- The plan checker's Dimension 9 enforces this section. A plan first committed before the
  1.11.1-acp.2 bump is grandfathered: a warning, not a blocker.
- The plan's verification pre-registers its gates by section 8.

Narrative, history and reasoning live in the phase's CONTEXT.md or RESEARCH.md, referenced by
path, not restated in the plan.

## Gate economy

Rules for every executor (`gsd-executor.md`, gate_economy); the planner pre-registers them in the
plan's verification.

- START (acp.12): the last recorded gate round when the base has not moved since it, plus only the configs covering files
  changed since its commit; a full START whenever the base moved (a merge of dev or another lane).
- The END gate (acp.8; every plan, bug-fix or feature, acp.12) covers what the plan touched, once, at the end, pre-registered in the plan's
  verification with the expected file and test counts: `npx tsc --noEmit`; each vitest config whose
  include map covers a file the plan edited, whole (the fact sheet's item 5), with `--config`, each
  through the project's gate (it decides what overlaps; acp.14); `npm run test:kb`; `node knowledge/scripts/kb.mjs impact` with open = 0;
  `npm run build` when the plan changes a client import.
- On a track lane (its card names a home; acp.23): the END is the track landing check, run by the coordinator (the tests
  the changed paths reach and the changed types; in the source project `track-land.mjs --run LANE SHA`, not included), plus
  the checks the project runs at every END (ACP-SETUP); the whole configs, whole tsc and the build run once at the daily
  landing, never per plan.
- Wide tests run once, on the joined code: when plans are joined before they go home, a plan runs its new tests, the ones that name
  what it changed and the direct ones, at most `planTestFiles` files (`.planning/acp-limits.json`, 12), and lists the rest on one
  SUMMARY line `Owed to the round:`. Whoever joins the plans runs them with `stored-copies.mjs --base REF --run --round`; without
  `--round` the script refuses a wider run. A plan that lands alone is its own round.
- The full config sweep (every `vitest.*.config.ts` through the gate, the slowest browser-test configs last and alone)
  runs ONCE, at the phase merge (a lane into dev; a phase run on dev, after its last plan and before
  the verifier) or the release merge; never per plan (execute-phase aggregate_results). A catch-up merge of dev
  into a lane retests by impact (`references/coordinator.md`, Catching up).
- Re-run only the failing files, never the whole config. A timeout in a file the plan does not touch
  is re-run alone with a longer `--testTimeout` (240000) and recorded in the Gates table; it is not
  a plan failure.
- Targeted runs a task names (a RED check, one test file) run when the task says.
- Mutation teeth: at most 3 mutants per plan, the ones the plan names (its riskiest new behaviour).
  Each is applied, run against the named test file(s) to its own output file, restored, and
  recorded red or green; never the sweep per mutant. acp.21 (lift what does not serve delivery): mutants only for money, data, core-output or
  safety code; any other plan names none, because its
  RED-before-GREEN test already proves the test catches the change.
- No new file fingerprints (acp.21): a new or changed test pins behaviour (inputs, outputs, calls, rendered
  text), never a hash or digest of a source file's content or a line count of a source file, because such pins break on
  every unrelated edit and caused most of the re-take churn in the source project. An existing
  fingerprint pin a plan's change breaks is re-taken as before (pin_retakes); no plan hunts old pins down. The plan
  checker treats a NEW fingerprint pin as a blocker.
- Suite output always to files (section 5), counts by grep; never `cat` a full log.
- The build gate runs once, at the end, when client imports changed; tsc and eslint once at the end
  unless a task's verify names them.
- The summary is the 120-line skeleton (section 4) and never restates plan text.
- A plan first committed before the 1.11.1-acp.2 bump whose verify asks for more full sweeps gets
  one at the end, noted in Deviations as "gate economy"; every targeted run it names is kept.
- A plan first committed before the acp.8 bump runs the gates its verification pre-registered, as written.

## Measure before planning

- The baseline card (`templates/baseline-card.md`, plan-phase step 7b) is written before the planner by
  the orchestrator or a researcher; the planner and the checker read it. Base counts come from it only.
- `pins:` names the TESTS pinning the old behaviour (`path:line`, or `none, <why>`); a task re-pins each
  by the keep-the-old-literal method. `old: "<literal>"` (or `none, <why>`): no test outside the pins
  may still hold it. `REMOVED: nothing` carries neither.
- `scripts/framework/lint-plan.mjs` (step 9b, before the checker) proves the frontmatter, the file and
  task counts, task files, each delta line's file, `test:`, `pins:` (they exist) and `old:`, the gate
  table, the card, the caps; the checker does not re-derive them.
- 15+ files never; a code plan at most 10 files and 3 tasks; a size waiver lifts lines and bytes only.
- A feature plan (`phase_kind: feature`, acp.8; `references/feature-phase-shape.md`): up to 6 tasks and 14 files, each auto
  task naming its progress-card step (the lint's t-card); the 10-files and 3-tasks caps do not apply; split only past about
  50% of one executor's context or across waves.
- `pin_retakes: [paths]` (acp.9, any plan): test files whose only change is a Rule 5 pin re-take of a value the plan moves (the
  new value from the gate's own failure, under a WAS note, no logic); not in files_modified, counted in no file cap; the lint's
  p-retakes proves each is an existing test file; the checker and the executor (gsd-executor.md RULE 5) hold them to pins only.

## Resuming and big files

- The progress card: `templates/progress.md`. The executor keeps `{phase}-{plan}-PROGRESS.md` beside its plan
  (`gsd-executor.md`, execute_tasks); a continuation reads it and the remaining tasks only; the close keeps it, committed
  with the SUMMARY (acp.14: never deleted).
- Continue or restart: an agent is continued by message only while it is warm (its last turn under 5 minutes ago) or for a
  small follow-up under about 150k context, never in a parallel wave; otherwise a fresh agent reads the card (execute-phase
  checkpoint_handling step 6). A plan checker is continued by message at any size, never split. This 150k is not the hand-off
  threshold below: a continue after a cold cache writes the whole context again, while a running helper only reads it.
- Fresh at the hand-off threshold (acp.58; the number is the project's `.planning/ACP-SETUP.md`, 300k): a helper finishes its
  task in one context and commits and keeps its card after every step. It hands back FRESH-NEEDED only past the threshold
  (`usage.mjs --context`) AND with more than about 40 calls left, never before its first code commit because of size; a fresh
  one starts from the card.
- A lane run (acp.8): one executor may run 2-3 consecutive plans of one lane, each with its own card, END gate, SUMMARY and
  metadata commit; the next 2-3 go to a fresh executor that reads the card and the SUMMARYs before it (execute-phase, Lane runs).
- A file over about 1,500 lines: `node scripts/framework/outline.mjs FILE` first (one line per function, class,
  export, heading or banner, with its start-end lines), then narrow ranges, never the same range twice.
