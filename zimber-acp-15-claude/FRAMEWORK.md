# GSD-ACP: the project framework and its adoption kit

> For any Claude session on any branch of this repository. Home: the main checkout `<REPO>`, branch
> `dev`. Version: `.claude/get-shit-done/VERSION`. Every guard message in the commands names this file.

## What this is

GSD-ACP is GSD 1.11.1 (the get-shit-done-cc package) kept in the repository and tailored in phase 12
(`.planning/phases/framework/`). The version marker is `.claude/get-shit-done/VERSION` (1.11.2-acp.14; from acp.14 the
middle number follows the edition shared with Codex's ACP, and the base is still GSD 1.11.1); every change against 1.11.1, by
file, is in `.claude/get-shit-done/CHANGELOG-ACP.md`.
Architecture eras: up to acp.15 (public 15.6) each plan lands straight into dev; from acp.16 (public 16.0) plans land into
track branches and each track reaches dev in one daily landing (going back: this package's tag `v15.6`;
the table is in CHANGELOG-ACP).
Why: STATE.md had grown to 429 KB (about 107k tokens) and ROADMAP.md to 576 KB (about 144k), and spawns inlined them,
so a delivered plan cost 1.1 to 1.7M tokens with those files at 45 to 90 percent of a spawn. Now each role reads a
100-line digest, one phase entry and the files its plan names, by path.
Unchanged: the roles (planner, checker, executor, verifier, researcher, debugger), the checker's dimensions 1-7, the
verifier's three levels, the teeth and build gates, one commit per task, `.claude/settings.json` and its hooks.
A brand-new project starts from 1.11.1's `/gsd:new-project` (it and the templates `roadmap.md`, `state.md` and
`milestone-archive.md` keep 1.11.1 shapes), then adopts the workstream layout by section 5.

## Layout

| Path | What it is |
|------|------------|
| `.planning/STATE.md` | the index: one row per workstream, the shared rules, the next free phase number (40 lines) |
| `.planning/workstreams/WS_ID/STATE.md` | the digest: one stream's Now, recent plans, open decisions, rules (100 lines) |
| `.planning/workstreams/WS_ID/ROADMAP.md` | the stream roadmap: one H2 per live phase; `PHASE_ENTRY` is cut from it (200 lines) |
| `.planning/ROADMAP.md` | the roadmap index: milestones, the current milestone, notes, the Workstreams list (80 lines) |
| `.planning/milestones/` | closed phases in full, one file per milestone and stream |
| `.planning/archived/` | the pre-workstream STATE.md and ROADMAP.md, verbatim; date and stream id in the name |
| `.planning/phases/` | each phase's plans, summaries, research |
| `.planning/todos/` | one file per todo |
| `.planning/TOKEN-LEDGER.md` | one row per plan, one section per stream, written by the orchestrator |
| `.planning/RESOLVED-ISSUES-KB.md`, `.planning/knowledge-base/` | the KB: read by grep of a heading, then a line range; never whole |
| `scripts/framework/` | `scripts/framework/acp.mjs` (status and install: the framework from dev in one command), `usage.mjs` (one agent's spend from its transcript; `--cold` the cold rebuilds; `--context` its size), `check-sizes.mjs` (the caps), `lint-plan.mjs` (a plan's form), `wait-run.mjs` (the standard wait on a helper's own background run; an acp.12 trial, kept in acp.13), `wait-guard.mjs` (the hook that refuses a second wait in one step), `wait-cost.mjs` (what waiting cost), `wake-steps.mjs` (steps and input of each wake of the coordinating session, with an alarm), `helper-load.mjs` (helpers at work at the same time against the open plans, with an alarm), `split-roadmap.mjs` (a roadmap into index, stream, milestone), and from acp.13 `eval-compare.mjs` (two eval results compared, Q7), `gate-slot.sh` (the machine's queue for heavy runs; from acp.14 it admits by measured peak plus a reserve and runs from the main checkout), `handover.mjs` (the handover file to Codex and back) and `plan-tracker.mjs` (every plan's status across sessions), and from acp.14 the gate's helpers `heavy-*.cjs` (run, memory, priority, ticket, evidence, detached, tsc-changes), `landing-build.sh` and `next-16-typecheck.cjs`, each with its own test |
| `.planning/FAILURES.md`, `.planning/evidence/`, `.planning/SYSTEM-MAP.md`, `.planning/BRIEF-RULES.md` | acp.12 project files: the failures register and the evidence packs (quality-rules Q2, Q3), the system map (Q4), this project's brief rules; not framework files: install never re-pulls them, merges carry them |
| `.planning/EVALS.md`, `.planning/ai-surfaces.json`, `.planning/HANDOVER-TO-CODEX.md`, `.planning/HANDBACK-TO-CLAUDE.md` | acp.13 project files: the eval sets and the AI-facing paths (quality-rules Q7; `templates/evals-registry.md`), the development handover to Codex and back (`.planning/codex/ACP-FOR-CODEX.md` section 8; written by the Claude coordinator with `handover.mjs`, or by Codex only on the owner's word when the limit came first; it counts only with its `Effective:` and `Owner's word:` lines filled and committed on dev; after a handover (ACP-FOR-CODEX section 8) this becomes: Codex, the coordinator then, writes the handback); not framework files |
| `.planning/TRACKS.md` | acp.16: the generated board of the tracks (finished plans not in dev, test state, joins the next daily landing yes or no and why, last landing); written by the source project's daily-landing tool (`track-train.mjs`, not included), committed only with a landing record; never edited by hand |
| `.deploy-temp/landed-evidence/` | acp.16: the receipts and logs the worktree cleanup tool (not included) keeps from each removed tree (`<tree>-<YYYYMMDD>/` with manifest.json) and its `cleanup.jsonl` (one line per removal); gitignored, never deleted by a tool |
| `.planning/workstreams/dev/lanes/<id>.json` (fields) | acp.16 card fields, each optional (absent = acp.15 behaviour): `home` (default dev), `track`, `paths`, `default`, `phases`, `needs`, `switchedOff`, `ownerOnlyOpen`, `rideYes`, `ownSession`, `lastLanding`; the landing card holds `joinPlans`, `joinHours`, `trainSize`, `cleanupHours`, `sweepTreeHours`, `neutral` and `bars` (`.planning/ACP-SETUP.md` Landing and pace) |
| `.planning/ACP-SETUP.md` | the acp.14 project file: this project's numbers and paths that the general rules link to (memory reserves, disk floor, the gate path, packages with their own tests, the agent hand-off threshold, the landing target, the question timeout, the adopted tools and their off switches); edited on dev, taken by a merge of dev, never by install; this package ships [ACP-SETUP.example.md](ACP-SETUP.example.md): copy it to `.planning/ACP-SETUP.md` and replace each value with your own measurement |

`WS_ID` is the `"workstream"` value in `.planning/config.json` when set, else the checked-out branch. Every command
runs the load_workstream block (`.claude/get-shit-done/references/read-contract.md` section 2) and stops, naming this
file, on three guards: (1) detached HEAD and no override; (2) no `.planning/workstreams/WS_ID/STATE.md`; (3) the
digest's `branch:` differs from the checked-out branch and no override names the stream.
The `"workstream"` key is an override for odd checkouts (a detached tree, a branch name with a slash). It is never
set on dev: every branch forked from dev would inherit it.
Phase numbers: plan-phase pads a single-digit phase (8 to 08) and `PHASE_ENTRY` matches the heading text, so a
heading `PHASE 8` is not found. Harmless here (three-digit phases); a project with single-digit phases writes
zero-padded headings (`PHASE 08`). The override does not change this: the padding is in plan-phase, not in WS_ID.

## SHARED, OWNED, SHARED-APPEND

| Class | Paths | Who edits | Rule |
|-------|-------|-----------|------|
| SHARED | `.claude/commands/gsd/`, `.claude/agents/gsd-*.md`, `.claude/get-shit-done/` (VERSION, CHANGELOG-ACP.md, references, templates, workflows), `.claude/hooks/gsd-check-update.js`, `scripts/framework/`, `.planning/FRAMEWORK.md`, the ledger's format (header, columns) | dev only | verbatim from dev; never edited on a feature branch; a change goes to dev and flows back by a version bump (section 7) |
| OWNED | `.planning/workstreams/WS_ID/`; `.planning/phases/` of its own phases; its rows under its own `## Stream WS_ID` in the ledger; `.planning/todos/` files it creates; config.json's `workstream` and `notes` keys; the `.planning/evidence/` pack directories it writes (date and plan id in the name) | the stream's session, nobody else | never edit another stream's; never copy dev's workstream files as your own |
| SHARED-APPEND | `.planning/FAILURES.md` (one row per failed acceptance check; a merge keeps both sides' rows); `.planning/EVALS.md` (one row per eval set; the plan that builds a set appends its row; a baseline cell changes only with a run that passed or the owner accepted, in that plan); `.planning/ai-surfaces.json` (one glob and one note per AI-facing path; a merge takes the union of both sides, and the merged file must parse: the lint FAILs on invalid JSON); `.planning/BRIEF-RULES.md` (one line per rule); `.planning/SYSTEM-MAP.md` (one section per flow; a plan edits the claims of the flow it changes, a new flow is a new section at the end; a claim both sides changed is re-verified against the merged code); `.planning/RESOLVED-ISSUES-KB.md` (the heading carries the date and phase id); `.planning/knowledge-base/*`; CLAUDE.md pointer lines under Context Management; the workstream rows of `.planning/STATE.md`; the workstream lines of `.planning/ROADMAP.md`; `.planning/MILESTONES.md`; the per-stream sections of `.planning/TOKEN-LEDGER.md` (three blank lines between sections) | every stream | append only, one section per entry, at the end; never edit another's entry; at merge take both sides |

Why this avoids conflicts: OWNED paths are distinct files per stream, so two branches never edit the same file; SHARED
files change only on dev, so a feature branch's copy equals an older dev copy and merges clean; SHARED-APPEND entries
are distinct hunks (the blank lines keep them apart), so a conflict there is two appends side by side: keep both.

### The first merge with dev

1. The indexes and the ledger: take dev's whole, then re-add yours. Merging dev into your branch:
   `git checkout dev -- .planning/STATE.md .planning/ROADMAP.md .planning/TOKEN-LEDGER.md`; on dev merging your
   branch: `git checkout --ours --` the same three. Then re-add your index row, your Workstreams line in the roadmap
   index and your ledger section's rows (your side's copy: `git show HEAD:PATH` when merging dev into your branch,
   `git show MERGE_HEAD:PATH` on dev).
2. Keep both archives (the stream id is in their names) and both milestone files; both `.planning/workstreams/` dirs.
3. SHARED paths: dev's copy (`git checkout dev -- ` the step-2 list of section 5). SHARED-APPEND: both sides.
4. `.planning/config.json`: dev's; your `notes` and `workstream` keys are branch-local and never go to dev.
5. `node scripts/framework/check-sizes.mjs` exits 0; commit by pathspec.

## What each role reads

Every session also reads [OPERATING-RULES.md](OPERATING-RULES.md) once (new in Zimber ACP 15).


Copied from `.claude/get-shit-done/references/read-contract.md` section 3 (that file is the source). `KB` is
`.planning/RESOLVED-ISSUES-KB.md` and `.planning/knowledge-base/*`, read by `grep -n` of a named heading, never whole.

| Role | Reads | Never reads |
|------|-------|-------------|
| Orchestrator commands | the index; its own digest; `PHASE_ENTRY`; `.planning/config.json`; `references/quality-rules.md` Q2 when a check it ran or a verifier reported fails; the coordinating session `references/coordinator.md` and `.planning/ACP-SETUP.md` (once per session) | the archives; other streams' digests; the milestone files; a whole KB |
| Planner | `references/quality-rules.md` (once); for an AI-facing change (Q7) `.planning/ai-surfaces.json` and `.planning/EVALS.md`; the baseline card; the digest; `PHASE_ENTRY`; the fact sheet and the git delta since its commit (`git diff --name-only COMMIT..HEAD -- cited paths`); the phase's CONTEXT, RESEARCH, DISCOVERY; the SUMMARY frontmatter (first 30 lines) of the phase's own prior plans and of at most four named prior phases; KB by grep of a named heading; the source files it names; in revision, only the plans the issues name; a file over ~1,500 lines: its outline first (section 10) | the archive; every summary; other phases' plans |
| Plan checker | `references/quality-rules.md` (once); for an AI-facing plan (Q7) `.planning/EVALS.md` and `.planning/ai-surfaces.json` (its notes say which set covers which glob); only the plan(s) under check, by path (first pass: the plans this run created; revision: the plans the issues name; a re-check: also the previous issues and the changed lines); `PHASE_ENTRY`; CONTEXT; the baseline card; a file over ~1,500 lines: its outline first (section 10) | sibling plans already checked or executed; the digest; the roadmap index |
| Executor | the plan; the progress card (a continuation); the digest, inlined; `.planning/config.json`; `references/standard-brief.md` and `.planning/BRIEF-RULES.md` (once); the files the plan names; a prior SUMMARY only when the plan's context names it; the KB sections the plan names; a file over ~1,500 lines: its outline first (section 10) | other plans; either roadmap |
| Verifier | the phase's plans' `must_haves`; the summaries' frontmatter and Gates table (its `eval-SET` rows, Q7); `PHASE_ENTRY`; the code | the digest; other phases |
| Researcher | CONTEXT; `PHASE_ENTRY`; the digest's decisions section; KB by grep; the codebase | the archive; other phases' plans and summaries |

Caps (`scripts/framework/check-sizes.mjs` holds the constants): the index 40 lines / 4000 B; the roadmap index 80 /
16000; a digest 100 / 12000; a stream roadmap 200 / 24000; a summary 120 / 16000; a plan: the size contract is
`references/quality-rules.md` C1 (check-sizes backstop: 250 / 40000, 400 / 60000 with size_waiver (or an older plan's
size_exception)). Digest blocks: at most 8 lines for each of the last 5 plans,
older plans one line. Files written before adoption are never rewritten to fit; nobody runs the check over history.

## How to adopt from another worktree

The short way: tell the session "use the orchestration framework from dev". In its own worktree it runs
`node "<REPO>/scripts/framework/acp.mjs" install` (`status` first if unsure) and follows what it prints.
The script does the guards, the archive (when there is no `.planning/workstreams/` yet), the re-pull, the checks and one
commit, then prints the steps left to you (your index row, digest and stream roadmap). The steps and the prompt below
are the fallback.

Run everything in your own worktree, on your branch. No npm install, no server, no app file, no network, 0 USD.

1. Start clean: `git branch --show-current` prints your branch; `git diff --cached --quiet` exits 0 (an empty
   index); note `git status --porcelain | wc -l` to compare at the end. A branch name with a slash: section 2.
2. Take the SHARED paths from dev (app code is never in this list):
   `git -c core.longpaths=true checkout dev -- .claude/commands/gsd .claude/agents .claude/get-shit-done .claude/hooks/gsd-check-update.js scripts/framework .planning/FRAMEWORK.md`
   (or `git restore --source dev --staged --worktree --` the same paths). `git status --porcelain` must list nothing
   new outside those six paths; anything else, stop.
3. Archive your old state verbatim (`DATE=$(date +%F); WS_ID=$(git branch --show-current)`):
   `mkdir -p .planning/archived`, then `cp .planning/STATE.md .planning/archived/STATE-$DATE-$WS_ID-pre-workstreams.md`
   and `cp .planning/ROADMAP.md .planning/archived/ROADMAP-$DATE-$WS_ID-pre-workstreams.md`; `cmp` each; commit each.
4. Take dev's indexes and ledger: `git checkout dev -- .planning/STATE.md .planning/ROADMAP.md .planning/TOKEN-LEDGER.md`.
   Then ADD your row to the index's Workstreams table (replace dev's "not adopted yet" row for you, if any), your line
   under the roadmap index's Workstreams, and your `## Stream WS_ID` ledger section (keep it if dev already has it).
   Copy dev's two CLAUDE.md pointer lines (Planning layout, Framework) under your Context Management, if missing.
   Never create a second index.
5. Your digest and stream roadmap: `mkdir -p .planning/workstreams/$WS_ID`; write its `STATE.md` from
   `.claude/get-shit-done/templates/workstream-state.md` with `branch:` your branch (and your worktree and memory dir),
   filled from your archived STATE.md by grep and line ranges. Then, `--dry-run` first (the accounting line must sum):
   `node scripts/framework/split-roadmap.mjs --in .planning/archived/ROADMAP-$DATE-$WS_ID-pre-workstreams.md --live <your live phases> --index /dev/null --stream .planning/workstreams/$WS_ID/ROADMAP.md --milestone .planning/milestones/<milestone>-$WS_ID-ROADMAP.md`
   and hand-collapse the stream roadmap to its cap (finished phases to a range line and a Status line).
6. `.planning/config.json`: add `"notes"` only if your model choices differ; add `"workstream"` only for an odd checkout.
7. `node scripts/framework/check-sizes.mjs` must exit 0.
8. Commit by explicit path only (`git add -- FILE; git commit -m MSG -- FILE`), one file per commit; the step-2 pull
   is one commit naming its six paths (the framework is never half-new at any commit). Messages carry no backticks
   and no dollar signs and end with the Co-Authored-By trailer.

### The prompt to paste

```text
Adopt GSD-ACP, this project's tailored GSD framework, in YOUR worktree and on YOUR branch.

Its home is the main checkout <REPO>, branch dev. Read .planning/FRAMEWORK.md there
(or: git show dev:.planning/FRAMEWORK.md), sections 2, 3 and 5, before you change anything. You may
read files in <REPO>; never run a command, write, stash or commit there.

Take from dev (and nothing else from dev):
  git -c core.longpaths=true checkout dev -- .claude/commands/gsd .claude/agents .claude/get-shit-done .claude/hooks/gsd-check-update.js scripts/framework .planning/FRAMEWORK.md
  git checkout dev -- .planning/STATE.md .planning/ROADMAP.md .planning/TOKEN-LEDGER.md   (step 4, after step 3)

Create or update yourself (WS_ID = your branch name, DATE = today):
  1. Confirm your branch and an empty index (git diff --cached --quiet); record git status --porcelain | wc -l.
  2. The first checkout line above; git status --porcelain must show nothing new outside those six paths.
  3. .planning/archived/STATE-DATE-WS_ID-pre-workstreams.md and ROADMAP-DATE-WS_ID-pre-workstreams.md:
     verbatim copies of your current .planning/STATE.md and ROADMAP.md (cmp both), committed first.
  4. The second checkout line; then add YOUR row to .planning/STATE.md's Workstreams table, YOUR line
     under .planning/ROADMAP.md's Workstreams, YOUR "Stream WS_ID" section in .planning/TOKEN-LEDGER.md,
     and dev's two CLAUDE.md pointer lines (Planning layout, Framework) if yours lacks them.
  5. .planning/workstreams/WS_ID/STATE.md from .claude/get-shit-done/templates/workstream-state.md
     (branch: your branch), and .planning/workstreams/WS_ID/ROADMAP.md plus a milestone file from
     node scripts/framework/split-roadmap.mjs (the exact line is in FRAMEWORK.md step 5; --dry-run first).
  6. A "notes" key in .planning/config.json only if your model choices differ.
  7. Run: node scripts/framework/check-sizes.mjs   It must exit 0.
  8. Commit by explicit path only (git add -- FILE; git commit -m MSG -- FILE), one file per commit
     (the step-2 pull is one commit), no backticks or dollar signs in messages, Co-Authored-By trailer.

Never: touch app code (src/, supabase/, service-a/, package.json, lock files); npm install;
run anything in another session's worktree; git stash; git add . or git add -A; edit the SHARED
paths on your branch; run /gsd:update or npx get-shit-done-cc; touch .claude/settings.json or
.claude/settings.local.json; git worktree prune; delete a worktree that links node_modules.

The first merge with dev, later: FRAMEWORK.md section 3, "The first merge with dev".

Report: the check-sizes output, the dirty counts before and after, and every commit hash.
```

This prompt is unchanged for 1.11.1-acp.2 (the six SHARED paths are the same); an adopted session moves to a later version by section 7.

### What you will see (dry run 2026-09-25 on pipeline-mode-audio-length)

At 6a4dcc537 in a throwaway detached worktree `<THROWAWAY_WORKTREE>` (no node_modules), nothing committed there:

```text
other tree, git --no-optional-locks status --porcelain | wc -l  -> BEFORE 2
step 2  -> exit 0; 56 paths staged (9 A, 47 M), 0 outside the six
step 7  -> not adopted yet (no .planning/workstreams/): see .planning/FRAMEWORK.md   (exit 0)
split --live 182,182.7,182.8,182.9 --dry-run -> input 2576 = index-from-input 40 + stream 165 + milestone 2371 (+ 10 generated index lines)
guards 1-3 (detached HEAD; a branch with no digest; a copied digest naming another branch) -> each prints its reason and "see .planning/FRAMEWORK.md"   (exit 1)
pass (the digest names the branch) and override ("workstream" in config.json) -> WS_ID set; PHASE_ENTRY 182.9, 71 lines   (exit 0)
steps 4, 5, 7 -> ok index 26/40, roadmap index 61/80, digest 39/100, stream roadmap 172/200   (exit 0)
found: --index /dev/null left a file named nul in the tree; split-roadmap fixed (760b97b61); re-run: no nul
worktree remove --force <THROWAWAY_WORKTREE>; branch -D acp189-dryrun -> worktree list unchanged, 7 entries
other tree -> AFTER 2 (the same porcelain sha256)
```

## What not to do

- Copy dev's workstream files (`.planning/workstreams/dev/`) as your own, or edit another stream's digest or roadmap.
- Edit a SHARED file on a feature branch: propose the change to dev; it comes back by a version bump.
- Run a second executor in someone else's tree, or any command that writes there.
- `git stash` in a shared checkout; `git add .` or `git add -A`; a commit without a pathspec.
- Run `/gsd:update`, `npx get-shit-done-cc` or `@opengsd/gsd-core`: they overwrite the tailored files and rewrite
  `.claude/settings.json`, where the Codex-exchange hooks live (both are guarded; do not work around the guards).
- Delete a worktree that links `node_modules` by junction: on Windows the removal destroys the real `node_modules`.
- Write the deployed `gate-slot.sh` (`<HOME>/.claude/gate-slots/`) in place: bash re-reads a running script from its
  offset, so running copies break (acp.13 review, B1). Dev deploys only: write `gate-slot.sh.new` beside it, then
  `mv -f gate-slot.sh.new gate-slot.sh` (a new file; running copies finish on the old text), only when no gate-slot.sh
  process runs. The script's body is wrapped in `main() { ... }` and ends with `main "$@"; exit $?`, so bash reads it whole.
  From acp.14 the deployed copy stays the acp.13 launcher: dev's gate-slot.sh needs its `heavy-*.cjs` helpers and the repo
  layout beside it, so it is never copied there alone; rules call the main checkout's copy (`.planning/ACP-SETUP.md`).

## How updates flow

The short way: tell the session "use the orchestration framework from dev". In its own worktree it runs
`node "<REPO>/scripts/framework/acp.mjs" install` (`status` first if unsure) and follows what it prints:
the re-pull, the checks and one commit are done, and dev's "For acp.N" lines newer than its old version are printed.
The steps and the update prompt below are the fallback.

- dev bumps `.claude/get-shit-done/VERSION` (1.11.x-acp.N) and adds a section to `CHANGELOG-ACP.md` in one pause.
- At your next pause compare `cat .claude/get-shit-done/VERSION` with `git show dev:.claude/get-shit-done/VERSION`
  (`status` prints both); when they differ, read the newest changelog section and run install (the re-pull is what it does).
- The upstream package cannot overwrite this: the update hook reports no update for an -acp version and never asks
  npm, and `/gsd:update` refuses and points here.
- Back to acp.5: `node "<REPO>/scripts/framework/acp.mjs" install --ref gsd-acp-1.11.1-acp.5` in each worktree,
  dev last (dev's copy loses --ref once on acp.5; a worktree may run its own copy). A worktree's later plain install returns it to
  dev's version; dev goes forward again by `git revert` of its one downgrade commit (acp.5's acp.mjs has no --ref, and on dev its
  install only prints the home message). A separate clone first runs `git fetch "<REPO>" tag gsd-acp-1.11.1-acp.5`.

### The re-pull

`git -c core.longpaths=true checkout dev -- .claude/commands/gsd .claude/agents .claude/get-shit-done .claude/hooks/gsd-check-update.js scripts/framework .planning/FRAMEWORK.md`
Checks: `cat .claude/get-shit-done/VERSION` prints the new version; `node scripts/framework/check-sizes.mjs` exits 0; `git status --porcelain` lists nothing new outside the six paths (else stop).
Then one commit naming the six paths (`git commit -m MSG -- PATHS`), so the framework is never half-new at any commit.

### What you rewrite yourself

New rules apply to plans written after the re-pull; in-flight plans are grandfathered unless the changelog's action says rewrite. The action phrase per change in `CHANGELOG-ACP.md` (none, re-pull only, rewrite WHAT) is the authority.
For acp.54 to acp.60 (public 16.8): copy `scripts/framework/`, `scripts/codex-acp/`, `.claude/get-shit-done/` and `tools/codex-health/` again. Set
`contextGuard.first` in `.planning/acp-limits.json` to 300000. Run the self tick from its folder in git and delete any second copy; keep only its
state (`heavy-classified.json`, the log) in `.deploy-temp/tick-watch/`. Copy `references/builder-brief.md` with the rest and name it in the brief of
every helper that builds a plan; <MAIN> in it is your main checkout. Optional settings (`ACP-SETUP.example.md` says what each does): `landingCarry`,
`ourFolders`, `ACP_BUILD_SETTINGS`. `landing-carry.mjs` and `stored-copies.mjs` need the package `typescript` in the project. The first landing run
after the copy also records what each test file opened (Vitest 4, Node 22.15); the next one carries by that record. `LANDING_READS=off` before the
command switches it off; do so when a full round shows a red that a carried file should have shown.

For acp.51 to acp.53 (public 16.7): copy `scripts/framework/` and `scripts/codex-acp/` again. Before the first join, add `repin` to
`.planning/acp-limits.json` (example: `acp-limits.example.json`). If your self tick calls `left-runs.cjs` beside itself, call
`scripts/codex-acp/left-runs.cjs` instead. Optional: `ACP_PAGE_JOBS`, `jobKinds`, `leftRunsOthers`; `ACP-SETUP.example.md` says what each does.

For acp.71 (public 16.13): copy `scripts/framework/`, `.claude/get-shit-done/` and the Codex half again. One setting: `connected` in `.planning/acp-limits.json` (entries, sources, tests). One wake word: `flow: JOIN FIRST`. `flow.mjs` counts a branch as finished when its content is not in dev or a track; take old ones out with `"dropped": "why"` on their lane cards.

For acp.69 and acp.70 (public 16.12): copy `scripts/framework/`, `.claude/get-shit-done/`, `tools/codex-health/` and the Codex half again. Two settings: `cleanupTool` in `.planning/acp-limits.json`, the path of your own cleanup tool for the disk keeper (ACP-SETUP.example.md says what it must answer; without it the tick only tells you that the disk is low), and the new wake words of the Tick wake rules block. `helper-load.mjs` takes the open plans from `.planning/PLAN-TRACKER.md` when that file exists. A heavy run that never started its command now ends with exit 70 instead of a pass: run it again. Codex setups: put your own rows into `.planning/codex/PARALLEL-WORK.md` before the next round, see the Codex README.

For acp.68 (public 16.11): copy `scripts/framework/`, `.claude/get-shit-done/`, `tools/codex-health/self-tick/` and the Codex half again. No new setting. `wake-steps.mjs` reads the log of the session it runs in (CLAUDE_CODE_SESSION_ID) or the file you name.

For acp.66 and acp.67 (public 16.10): copy `scripts/framework/`, `.claude/get-shit-done/` and the Codex half again. Optional, once per machine, from the main checkout: `node scripts/framework/install-context-guard.mjs` adds the wait guard beside the context guard (`--status`, `--remove`). A Codex setup adds `"NEVER STARTS"` to its `tick-wake-rules.json`.

For acp.45 to acp.50 (public 16.6): copy `scripts/codex-acp/` again (it holds the new `light-run.mjs`, `light-types.mjs`, `end-batch.mjs`, `memory-holders.mjs` and `owner-report.mjs`, also for a Claude-only setup). Run small tests through `light-run.mjs` and the changed-files type check through `light-types.mjs`: `gate-slot.sh` now refuses that check (`ACP_ALLOW_QUEUED_TYPES=1` queues it anyway). Exit 77 is neither green nor red. A helper starts a longer check with `--leave=PATH.log`, writes that path on its card and hands back; copy `tools/codex-health/self-tick/` again, its `left-runs.cjs` says when the run ended. A review or suites pass on a lane card counts only with `reviewPassedSha` or `suitesPassedSha`. See ACP-SETUP.example.md, "Light runs and the programs that are not ours".

For acp.43 and acp.44 (public 16.5): add `planTestFiles` to `.planning/acp-limits.json` (12 without it) and the wake words `LOW LOAD` and `HIGH LOAD` to the Tick wake rules block of your setup file; at the end of a joined round run `stored-copies.mjs --base REF --run --round`, never per plan.

For acp.37 to acp.42 (public 16.5): optional, once per machine, from the main checkout: `node scripts/framework/install-context-guard.mjs` (`--status`, `--remove`) turns on the hook that tells a helper its context size. A helper runs its own list of test files with `node scripts/codex-acp/stored-copies.mjs --files LIST.txt --label NAME`, never with a bash script around the test runner (the gate refuses it). Details: `CHANGELOG-ACP.md`.

For acp.36 (public 16.4): the self-improvement loop (`references/self-improvement.md`, `scripts/framework/efficiency.mjs`) is
new. To use it, copy `LESSONS.example.json` and `acp-limits.example.json` to `.planning/LESSONS.json` and `.planning/acp-limits.json`
and replace the example values. The self tick in `tools/codex-health/self-tick/` is optional. The gate and detached-run fixes need
no step.

For acp.35 (public 16.3): the Claude half gains the peer monitor rules (`references/peer-monitor.md`); its test of the changed-files types preflight was corrected (heavy-memory.test.cjs), and the monitor kit v7 (fix tracker, token loops, digest tick, dig scripts, the monitor's rules) joins `tools/codex-health/`. The Codex half (CHANGELOG): the safety wake asks tick-watch before a full round, the wake state reader takes the writer's 64 KiB (no false "WAKE NOT ARMED" line), round reports keep their full text on disk and show changes in chat, and a coordinator can move to a fresh chat at a quiet boundary. (Release notes: WHATS-NEW-IN-16.md.)

For acp.30 to acp.34 (public 16.2): tools and rule text (CHANGELOG-ACP): the gate backfills one measured suite beside the jobs a head waits for (`ACP_GATE_BACKFILL=0` switches it off) and gives no-script configs, package suites and node:test rows their own keys; the changed-files types keep their light key; `check-sizes.mjs --added REF` and standard-brief rule 19 keep evidence out of git (setup: ACP-SETUP, Repo weight and scratch); the open-phase cap counts gate load and big files are read by range (coordinator.md rule 3, standard-brief rule 18); `tick-watch.mjs` runs the self tick (setup: ACP-SETUP, Tick wake rules), the coordinator writes `templates/coordinator-card.md` each day, planners stop at about 120k tokens, one review per feature at its ship plan; track plans pre-register a light END; Codex `status.mjs` works again and lane-admission takes a full branch name. Re-pull; then add the two setup blocks (examples in ACP-SETUP.example.md) and start the watcher.
For acp.25 to acp.29 (public 16.1): tool fixes only, no rule text (CHANGELOG-ACP): the gate types the named batch rows of a 4-digit lane correctly, and saved gate passes reset once (`heavy-memory.cjs`); the gate ranks track-land runs among themselves by the rows left in their plan (`heavy-priority.cjs`); the types key treats Next's standard `next-env.d.ts` forms as one input, so a types job no longer ends with CHECKOUT_CHANGED after that rewrite (`heavy-evidence.cjs`, `heavy-detached.cjs`); on an idle gate a nearest-lane waiter that cannot fit is passed by the next smaller job that fits, and keeps its place and the next chance (`heavy-memory.cjs`); the source's track tool (not in this package): a rerun reuses an earlier sha's passed rows that the files changed since cannot reach, also after the lane took in a track tip another lane landed; nested package folders are installed before a run; a test runner's output path is relative to the run's folder, so a tree path with a space works; `.cmd` and `.bat` commands run through cmd.exe on Windows; a waiting track-land driver frees its garbage before every gate call (about 110 MB instead of 0.5 to 1 GB). Re-pull; nothing to do by hand.
For acp.17 to acp.24 (public 16.0): rule text and tool fixes of the tracks (CHANGELOG-ACP). Re-pull; plans written from then on follow them. A track lane's END is the track landing check plus the project's always-run checks; the whole configs, whole types and the build run at the daily landing; repairs go to helpers; several findings are edited one at a time; a checker or walk-script fix gets a cheap red-then-green test first; the walk pause has an off switch (`acp_off: ["walk-pause"]`); mutants only for money, data, core-output or safety code; no new file fingerprints.
For acp.16: tracks and the daily landing (CHANGELOG-ACP acp.16). A worktree does nothing beyond the install: lanes keep landing into dev as before until their lane card names a home (a track branch, set by the coordinator at a plan boundary); from then on the lane takes in its track, its plans land into the track after the bounded check (standard-brief rule 16), and tracks reach dev in one daily landing. the source project's track tools are not in this package: WHATS-NEW-IN-16.md.
For acp.15: rule text only, no tool change (CHANGELOG-ACP acp.15). coordinator.md: a phase landed in parts still counts against the open-phase cap; the antivirus stays off the work; only the lane holding the landing turn runs heavy gates, lanes ready then ride one landing train, a load or base red reruns alone; a daily dev merge runs cheap checks only and heavy gates run once at the landing turn; a lane's own fix reruns only what it touches; a gate-tool change resets saved passes once; a yielding lane withdraws its tickets by a signal to the waiting gate and its workers resubmit nothing until the turn passes; a lane card is the one identity every tool reads; advice follows verdicts and holds; every time on a card comes from the event; a changed next step rewrites every field it supersedes and a reopened lane moves the earlier candidate's records into history; one owner-question log. standard-brief rule 5: a base-version test runs in a throwaway worktree, never the stash; rule 14: a mutant's run label names its expected red; rule 10: progress-card times come from the event, and no recovery of a vanished heavy job while a hold stands (add both lines to briefs written from now). quality-rules Q9: each live check of the app's own AI names its path (the development path before the final test; the production AI for the final test and for any check that judges the app's AI agent). Re-pull; a coordinating session reads coordinator.md once; plans in flight run as written.
For acp.14: the rules ported from Codex's ACP (the CHANGELOG-ACP acp.14 entry lists what was adopted, adapted and rejected). Heavy runs go through the main checkout's `scripts/framework/gate-slot.sh`, which admits a run by its measured peak plus a reserve; fixed memory floors and first-come order are gone; the deployed copy under `<HOME>/.claude/gate-slots/` stays the acp.13 launcher. Project numbers (reserves, disk floor, the 200k hand-off trial, the landing target, the question timeout) live in `.planning/ACP-SETUP.md`, which the rules link to (start from this package's `ACP-SETUP.example.md` and set your own values). The coordinating session reads `.claude/get-shit-done/references/coordinator.md` and ACP-SETUP once per session and starts fresh at each compaction or once a day (pause-work, `/clear`, resume-work). Plans created from 2026-12-17 carry `Test changes:` and `Live needs:` and end each costly or live check with (before landing) or (before release) (quality-rules Q8, Q9); a plan over the C1 size cap splits at a task boundary unless its size_waiver says in one line why it cannot split, and no plan passes 400 lines or 60000 bytes (lint FAIL); a set that is not compare-ready names a real command (C6). Plan checks are one full check and one narrow re-check, then the orchestrator rules (plan-phase step 12). The executor's final commit keeps the progress card. ACP-SETUP.md and the new BRIEF-RULES.md lines come by a merge of dev, not by install: merge dev before the next executor. Plans in flight run as written.
For acp.13: quality rule Q7, an AI change runs its eval (`.claude/get-shit-done/references/quality-rules.md`; the lint's evals rule, C6): a plan created from 2026-12-11 whose files_modified matches a glob of `.planning/ai-surfaces.json` names its sets from `.planning/EVALS.md` in `evals:` and carries `## Evals`, runs each set before and after the change (scripted first, then a small live sample that the executor's brief names with its case and cost caps), and records both results as one `eval-SET` row per set in its SUMMARY's Gates table; a set whose compare-ready cell (EVALS.md, last column) says yes is gated by `scripts/framework/eval-compare.mjs`, the others record both outcomes (none is compare-ready yet; the first plan that needs a gated comparison builds the converter in its own earlier task); a worse result blocks the merge unless the owner accepts it in writing, and a surface with no set gets a small one first (`templates/eval-set.md`). EVALS.md and ai-surfaces.json are project files: they come by a merge of dev, not by install (no ai-surfaces.json, the rule is silent). Harness: `gate-slot.sh` is first come, first served and safe across sessions (source `scripts/framework/gate-slot.sh`, deployed on this machine by dev only and never written in place: What not to do); `wait-run.mjs` is the standard wait on a helper's own background run (kept: Trials), 170 s per call by default; `usage.mjs --context` also reads a background agent's task-output file. Every acp.13 feature can be switched off, and the next 6 delivered plans are its trial (Switching a feature off, below). Codex can take over development when the Claude Code weekly limit is reached (`.planning/codex/ACP-FOR-CODEX.md` section 8): `handover.mjs` writes `.planning/HANDOVER-TO-CODEX.md` and, on the way back, `.planning/HANDBACK-TO-CLAUDE.md`; a handover counts only when its `Effective:` and `Owner's word:` lines hold the owner's word and it is committed on dev; AGENTS.md says who is in charge; nothing is handed over until the limit. Plans in flight run as written. Your one step, when your CLAUDE.md lacks it (install never writes CLAUDE.md): add under its Context Management this exact line: - Codex handover: before resuming ANY work (a wake turn after a usage limit included), check dev: when `.planning/HANDOVER-TO-CODEX.md` has its `Effective:` and `Owner's word:` lines filled in (not the script's placeholders in parentheses) and was committed on dev after `.planning/HANDBACK-TO-CLAUDE.md` (compare `git -C "<REPO>" log -1 --format=%ct dev -- FILE` for the two; no handback counts as older), Codex is coordinating: resume nothing, tell the owner, wait for the handback
For acp.12: the quality rules Q1-Q6 (`.claude/get-shit-done/references/quality-rules.md`, general engineering rules for any app; the planner and the checker read it; its contract C1-C5 is what the lint FAILs): a plan created from 2026-12-10 carries `## Assumptions (outside our code)` (the none line or probed A-lines) and a `User sees:` line, and its size follows C1 (`size_waiver: <reason>`; size_exception only for older plans); a failed acceptance check leaves a pack under `.planning/evidence/` and a row in `.planning/FAILURES.md`, the next plan lists every pack of that criterion in `follows_failure:`, and after two failures of one criterion it needs `new_approach:` and a passing probe. Helpers: briefs cite `.claude/get-shit-done/references/standard-brief.md` and `.planning/BRIEF-RULES.md` instead of repeating the rules (a session that keeps its own brief texts rewrites them to cite the two files and appends its own rules to BRIEF-RULES.md); BRIEF-RULES.md and the quiet inbox hook (`scripts/check-collaboration-inbox.js`) come by a merge of dev, not by install: merge dev before the next executor; never write a new BRIEF-RULES.md. A background run is never polled (the acp.6 poll under 200 s is gone); START reuses the last gate round when the base has not moved; every plan's END gate covers what it touched, bug-fix plans included; past about 300k of context (`usage.mjs --context`) a helper gets FRESH-NEEDED and a fresh one starts from its card; a cold helper over about 150k is never continued by message (warm: its last turn under 5 minutes ago; a plan checker at any size). Two trials (Trials below): KEEP-WARM, one day, in the dev coordinator's briefs only (kept in acp.13: the standard wait); autoCompactWindow 400000, the side project A session first. Nothing to rewrite in the OWNED files; plans in flight run as written.
For acp.11: model-facing text (an Admin prompt row, the planning agent, chat, MCP, agent or pipeline words, KB prose a model reads) is written by Opus 5.5 at least, never Sonnet; a complicated or problematic one (failed tests or two or more revision rounds) by Fable 5.2 (Opus when Fable is unavailable). The planner puts the exact words in the plan, or an Opus or Fable pass writes them before any paid check measures them; a Sonnet executor copies them byte for byte and stops (Rule 4) when words are missing or must change. Texts already drafted by Sonnet get an Opus or Fable pass; what it finds ships in the next release as a follow-up delta, and a merge round in progress is not held . Nothing to rewrite in the OWNED files.
For acp.10: model choice only ((decision details omitted)). Sonnet 5.5 runs only execution: gsd-executor and its continuations, mergers, gate-only and sweep runners. Opus 5.5 runs every other role: gsd-planner (no Sonnet planner, small phase or not), gsd-plan-checker, gsd-verifier, the researchers, gsd-debugger, the fact-sheet scout, and any review, diagnosis or analysis agent. FFmpeg and render plans stay on Opus whole. Pass the model on every spawn (`.claude/get-shit-done/references/model-profiles.md`, This project's split). Nothing to rewrite; a checker or verifier already running on Sonnet finishes, and the next spawn uses Opus.
For acp.9: a test file whose ONLY change is a Rule 5 pin re-take of a value the plan moves (the new value read from the gate's own failure, under a WAS note, no logic) goes in the plan's `pin_retakes: [paths]`, not in files_modified, and counts toward no file cap, feature plan or not; the lint's p-retakes proves each is an existing test file (under __tests__/, *.test.*, *.spec.*, or a phase-gate file); the checker blocks a file the change does not move and any logic change in one; the executor edits only pin lines and WAS notes there, stops on anything else, and commits the re-takes with the task that moves them (`.claude/get-shit-done/references/feature-phase-shape.md`, Pin re-takes). Nothing to rewrite; plans in flight run as written.
For acp.8: a feature phase (a new user capability) is at most 3-4 plans cut by what the user gets: CORE (engine, money with its property test, AI texts, behind the lever), SURFACES (Create and Overview UI, re-run, KB words; MCP, chat and the planning agent need no plan when the generic config paths reach the feature), SHIP (flip, migrations, paid test round); each extra plan carries an extra_plan: line; every plan carries phase_kind: feature, up to about 6 tasks each with a progress-card step (the lint allows 6 tasks and 14 files); one executor may run 2-3 consecutive plans of one lane; a plan's END gate covers what it touched (tsc, its vitest configs whole, test:kb, kb:impact open = 0, next build when client imports change) and the full config sweep runs once at the phase or release merge. A phase that already has too many plans is re-cut by `.claude/get-shit-done/references/feature-phase-shape.md` section 2. Bug-fix and small phases and plans in flight are unchanged; nothing to rewrite in the OWNED files.
For acp.7: nothing to rewrite in the OWNED files; in-flight plans are grandfathered; new phases get a fact sheet (`templates/fact-sheet.md`, plan-phase step 7c) and the planner re-reads only what changed since its commit; a chain over 3 plans is split into fresh executors every 2-3 plans; the ledger adds model-priced USD (`usage.mjs`).
For acp.6: a gate over about 4 minutes runs in the background, polled by calls under 200 s; continue by message only while warm (last turn under about 4 minutes ago) or under about 150k inherited, never in a parallel wave; spawns are typed and carry their read-contract row; the planner revises by Edit; the orchestrator pauses before an idle over an hour; ledger notes take `usage.mjs`'s ledger: fragment; 9b runs `lint-plan.mjs --probe`; nothing to rewrite in the OWNED files.
For acp.5: nothing to rewrite; install is the way to take later versions.
For acp.4: spawn gsd-plan-checker on Opus (the tables now say so); the lint runs before the checker (plan-phase step 9b does it); plans written after the re-pull carry a baseline card, pins: and old:; in-flight plans are grandfathered; nothing in the OWNED files (digest, stream roadmap, ledger) needs rewriting.
For acp.3: nothing (the verifier's model only; `CHANGELOG-ACP.md`). For acp.2: nothing. The digest, stream roadmap and ledger shapes are unchanged; an in-flight plan without a delta block executes; plans planned after the re-pull carry the delta with tests and the pre-registered gates.

### Trials (acp.12, acp.13, acp.14, acp.16)

Each trial is kept only if the measured cost drops; otherwise the rule before it stands unchanged.

- Tracks (acp.16): judged by the coordinator 7 days after the first daily landing against the landing card's bars
  (numbers in `.planning/ACP-SETUP.md` Landing and pace; a baseline measured before the switch), from the daily-landing
  tool's measures: tokens per landed plan not above the tokens bar and heavy hours per
  landed plan below the hours bar; floor stops at or under their bar, the goal 0. Failing both: switch off (below).

- KEEP-WARM: KEPT (acp.13, 2026-12-11). Model-priced USD per delivered plan, 3 Sonnet executors each side: 6.06 before
  against 4.42 with the wait (weighted; means 7.42 against 4.58); cold-cache USD per plan 1.19 against 0.03 (8 cold calls in
  642 against 1 in 796). A small sample with uneven plan sizes: no sign of harm, a clear sign of saving
  (`.planning/research/acp-audit-2026-12/KEEPWARM-TRIAL.md`). So `node scripts/framework/wait-run.mjs --file <exit-file>` is
  every session's standard wait on a helper's own background run (`references/standard-brief.md` rule 3), with no trial
  words in any brief.
- The acp.13 features: the trial of the next 6 delivered plans (Switching a feature off, below).
- Agent hand-off at 300k context (acp.58; 200k from acp.14 until then): a helper finishes its task in one context and hands back
  FRESH-NEEDED only past the threshold in `.planning/ACP-SETUP.md` and with more than about 40 calls left, never before its first
  code commit because of size; a continue after a cold cache keeps its limit of about 150k. Why: measured over 36 hours in the
  source project, the cost per call hardly moved with the size, while each successor paid its reading again. Judged by the cost
  until the first written line and the number of hand-offs (`node scripts/framework/efficiency.mjs`, the HANDOFFS line).
- Earlier compaction (the side project A session first): a coordinating session may set `"autoCompactWindow": 400000` in its own
  worktree's `.claude/settings.local.json` (a Claude Code setting, also `CLAUDE_CODE_AUTO_COMPACT_WINDOW`; 1M-context models
  already compact near 400K by default). First measure whether the session really runs past 400K
  (`node scripts/framework/usage.mjs --context` on its transcript: the turn and cache-read totals are cumulative, never the
  size; quality rule Q1 applies to us too); set it only if it does. Kept
  only if the measured cost drops; the session reports the numbers to dev.

### Switching a feature off (acp.13, acp.14)

(decision details omitted).

- Lint rules: `.planning/config.json` key `"acp_off"`, read only from dev's committed file (`git show dev:.planning/config.json`;
  a branch's own copy does not count and a difference warns): the feature rules `evals`, `n-before`, `n-tests` (for example
  `["evals"]`), and `walk-pause` (acp.21: `assertCanWalk` passes every walk and stepped-aside lanes keep their priority); any other name warns and is ignored. The lint skips each listed rule and prints `rule NAME switched off`; the checker does not judge that
  rule (plan-phase passes the line on), and `evals` off also ends Q7's runs for new plans. The dev coordinator sets it on
  the owner's word or on the trial's verdict; other branches take it by a merge of dev; deleting the name switches it on.
- The gate queue: `GATE_SLOTS_OFF=1` in a run's environment makes `gate-slot.sh` run the command at once, with no slot.
- The acp.14 tools (heavy-detached, sweep-catchup and sweep-readers, sweep-plan, landing-time): each has its off line in
  `.planning/ACP-SETUP.md`; the 300k hand-off goes back to 200k by changing that number there and `contextGuard`
  in `.planning/acp-limits.json` on dev.
- Tracks (acp.16): each tool's off line is in `.planning/ACP-SETUP.md` (remove home from the cards and land lanes into dev as
  in acp.15). The whole version: this package's tag v15.6, the last version of the old landing architecture.
- The wait (`wait-run.mjs`, standard-brief rule 3) was measured and kept (Trials); dropping it is a change to that rule on dev.
- The trial: the next 6 delivered plans under acp.13 against the last 6 under acp.12, from records that already exist: USD
  per plan (`usage.mjs`, `.planning/TOKEN-LEDGER.md`), blockers the plan check caught before code, failed criteria and
  strikes after code (`.planning/FAILURES.md`), rework commits, hours from plan to merge, and for Q7 whether an eval caught
  a worse result. The coordinator writes the verdict per feature (keep or switch off) in
  `.planning/research/acp-audit-2026-12/ACP13-TRIAL.md`, in plain words for the owner. A feature that adds cost with no
  catch is switched off.

### The update prompt (for a session that already adopted 1.11.1-acp.1 or later)

```text
Update GSD-ACP in YOUR worktree, on YOUR branch, to the version on dev. First read dev's
.planning/FRAMEWORK.md section 7 and the newest section of CHANGELOG-ACP.md (git show dev:PATH):
  git show dev:.planning/FRAMEWORK.md     git show dev:.claude/get-shit-done/CHANGELOG-ACP.md
1. Record git status --porcelain | wc -l; git diff --cached --quiet must exit 0.
2. The re-pull, one line:
   git -c core.longpaths=true checkout dev -- .claude/commands/gsd .claude/agents .claude/get-shit-done .claude/hooks/gsd-check-update.js scripts/framework .planning/FRAMEWORK.md
3. Checks: cat .claude/get-shit-done/VERSION prints dev's version; node scripts/framework/check-sizes.mjs
   exits 0; git status --porcelain shows nothing new outside those six paths (else stop and report).
4. Commit once, by pathspec, naming the six paths; no backticks or dollar signs; the Co-Authored-By trailer.
5. Grandfather rule: plans written after the pull follow the new rules; in-flight plans execute unchanged
   unless the changelog's action for a change says rewrite, and then you rewrite only what it names.
Never edit SHARED files on your branch; never run /gsd:update or npx get-shit-done-cc; never touch
.claude/settings.json or .claude/settings.local.json; no git stash, no git add . or git add -A.
Report: the VERSION line, the check-sizes output, the dirty counts before and after, the commit hash.
```

## Memory notes and workstreams (project-specific part removed)

The original project kept per-project auto-memory notes (rules learned the hard way: never `git stash` in a shared
checkout, stage by path, always pass `--config` to the test runner, and similar) and an index of workstreams, one per
branch and worktree, each with its own digest under `.planning/workstreams/<id>/`. Those notes and the project's
workstream table are not part of this package. Keep your own: one digest per workstream, one memory folder per project path.
