# Zimber ACP 15 Codex

The Codex part of Zimber ACP 15: a framework for running OpenAI Codex as a coordinator plus workers.

- `AGENTS.md`: the top-level rules Codex reads first (inbox check, handover, local-only delivery, spending caps).
- `COORDINATOR-START.md`: the one card for the coordinator (dispatch, wakes, landing order, five merge checks).
- `WORKER-CARD.md`: the one card for a worker (own one plan, save early, test with the heavy-job lock, one hand-back).
- `TEST-RULES.md`: the eight rules that make a test right the first time; both cards link to it (new in 15.3). Since 15.4
  also the catch-up after a dev merge, the checks before landing and before release, and the free evidence retry. Since
  15.6 also the lane-card rules (one identity every tool reads, times from the event, landing turns and trains) and the
  base-version runs, mutant labels and AI path of live checks.
- `PARALLEL-WORK.md`: how free helper places are filled, and the table of areas, next actions and holds that `parallel-work.mjs`
  reads (new in 16.12). Its rows are invented: replace them.
- `TOPIC-INDEX.md`, `LESSONS.md` (one short page), `LESSONS-LIBRARY.md` (the longer list, searched by symptom), `CHANGELOG.md`, `VERSION`: where to read what, lessons learned, and version history.
- `leads/EXAMPLE-lane-charter.md`: one example lane charter.
- `scripts/codex-acp/`: tools for status, lane admission (is the lane current with the main branch), round reports, capacity
  watch, wakes and receipts, the landing timeline (`acceptance.mjs`), step aside, test-group planning (`sweep-plan.mjs`,
  `sweep-run.mjs`), rule saving (`acp-save.mjs`), lost-job checks (`heavy-jobs.mjs`), an isolated sweep for a protected
  lane (`sweep-worktree.mjs`) and a catch-up sweep after a dev merge (`sweep-catchup.mjs` with `sweep-readers.mjs`, new in
  15.4; the reader proof needs the `typescript` package, and without it every group runs; the round counters need it too, and without it they count too little). Run a test with `node --test scripts/codex-acp/<name>.test.mjs`.

Layout and settings (15.2):
- In a project, `scripts/codex-acp/` and `scripts/framework/` sit side by side, and the inbox script from `exchange/scripts/`
  sits in `scripts/`. `scripts/codex-acp/layout.mjs` also finds the Claude-side scripts in this package's folders, so the tests
  run from here. Override with `ACP_FRAMEWORK_DIR` (Claude-side scripts) or `ACP_CODEX_ACP_DIR` (these scripts).
- `ACP_MAIN_REPO` (the main checkout), `ACP_LANE_PARENT` (the folder holding the `acp-lane-NNN` worktrees; default: the main
  checkout's parent), `ACP_BASH` (Git Bash on Windows), `ACP_RESERVED_PORTS` (ports a lane may not use; default `3000,8288`).
- `ACP_DISK_GROWTH_MIB` (15.3): a measured disk growth in MiB for the next heavy command. Without it the gate estimates from
  logged peaks; admission always keeps 50 GiB free plus what running jobs may still write.
- `ACP_SOLO_LANES` (15.4; new fields in 16.0): a JSON object naming the lanes whose exact full type check runs alone with a
  2 GiB reserve, and whose whole slowest suite or walk build runs alone (2 GiB only when 4 GiB will not fit). Since 16.0
  the lane trees come from the lane cards. Format and fields are in the comment above `soloConfig()` in
  `zimber-acp-15-claude/scripts/framework/heavy-run.cjs`. Default: none.
- `ACP_ENGINE_REPO` (16.0): the folder of a second repository whose lane cards name it in `repo` (`delivery-alarm.mjs`).
  Default: the placeholder `<ENGINE_REPO>`, so no card matches.
- The live work list (16.12) needs three things: `.planning/codex/PARALLEL-WORK.md` with your own rows, `.planning/workstreams/dev/OWNER-REPORT.json`
  with your tracks (`{"tracks":[{"name":"A","branches":["track-a"],"phases":["700-710"]}]}`; optional `landed`, the home branch, `drafts`, a
  folder of `NN-PLAN.md` drafts for the rows `UNN`, and `otherRepos`), and once per session `capacity-watch.mjs --slots N`. Without them every
  round says `ALARM INVENTORY SUSPECT` or `verify helper limit`, never "nothing to do".
- `cleanupTool` in `.planning/acp-limits.json` or `ACP_CLEANUP_TOOL` (16.12): your own tool that frees disk space; what it must answer stands in
  `ACP-SETUP.example.md` of the Claude half and above `cleanupTool()` in `round-wake.mjs`.
- `ACP_LONG_SUITES` (16.12): test files, with commas between them, that `acp-save.mjs` gives ten minutes instead of three.
- Track tools (16.0): the source project's `track-land.mjs`, `track-train.mjs`, `track-sort.mjs` and `worktree-cleanup.mjs`
  are not included; [TEST-RULES.md](TEST-RULES.md#tracks) says what each enforces.
- Several scripts count days and print times in UTC+3, the source project's time zone. Search for `3*hour` and `+03:00`
  and change them for yours.

Placeholders such as `<REPO>`, `<CAP_USD>` and `<LANE_WORKTREE>` must be replaced. Several files link to documents that are
not included; they show how the original project was organised. The lane folder prefix `acp-lane-` and the example lane
names are stand-ins for your own naming.
