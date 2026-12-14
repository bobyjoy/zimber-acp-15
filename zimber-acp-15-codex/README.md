# Zimber ACP 15 Codex

The Codex part of Zimber ACP 15: a framework for running OpenAI Codex as a coordinator plus workers.

- `AGENTS.md`: the top-level rules Codex reads first (inbox check, handover, local-only delivery, spending caps).
- `COORDINATOR-START.md`: the one card for the coordinator (dispatch, wakes, landing order, five merge checks).
- `WORKER-CARD.md`: the one card for a worker (own one plan, save early, test with the heavy-job lock, one hand-back).
- `TOPIC-INDEX.md`, `LESSONS.md`, `CHANGELOG.md`, `VERSION`: where to read what, lessons learned, and version history.
- `leads/EXAMPLE-lane-charter.md`: one example lane charter.
- `scripts/codex-acp/`: tools for status, lane admission (is the lane current with the main branch), round reports, capacity
  watch, wakes and receipts. Run a test with `node scripts/codex-acp/<name>.test.mjs`; some need the original project layout.

Placeholders such as `<REPO>`, `<CAP_USD>` and `<LANE_WORKTREE>` must be replaced. Several files link to documents that are
not included; they show how the original project was organised. The lane folder prefix `acp-lane-` and the example lane
names are stand-ins for your own naming.
