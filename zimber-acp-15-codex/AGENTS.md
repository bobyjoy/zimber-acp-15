# <PROJECT_NAME> · Codex handover

Until valid handback to Claude, Codex develops and coordinates from <REPO>. Use only local dev and assigned handover lanes. Never use the owner's personal checkout or the reserved dev-server ports.

## Start once

- At a new handover, before anything else: the coordinator reads the project's current state and roadmap (for example `.planning/RELEASE-CONTINUE-HERE.md` and `.planning/HANDOVER-ROADMAP.md`, when it keeps them). Until a handover takes effect Codex does not coordinate.
- Root runs `node scripts/check-collaboration-inbox.js codex` first each turn in main and again before ten minutes elapse. Coordinator alone reads each pending packet in full, verifies references, copies it unchanged to the matching Codex in path and issues an immutable new Codex out review with Packet-SHA256 (relative path and hash) and Review-Verdict.
- Coordinator reads [start](.planning/codex/COORDINATOR-START.md). Workers read [card](.planning/codex/WORKER-CARD.md) and [charter](.planning/codex/leads/). Use the [index](.planning/codex/TOPIC-INDEX.md). Skip archives. Current owner orders prevail.
- One worker owns each plan through code, tests, receipts and commit. Prepare and dry-run checks during implementation to catch setup failures early. Return once at completion or a real blocker. No polling, progress messages or per-run approvals.

## Deliver locally

Verify ownership. Leave others’ work intact. Commit only named paths on your assigned branch as soon as reproduction and changed-file tests pass. No blanket staging, reset, clean, restore, stash, deleting others’ files or cross-lane writes.

Run original scripts in test mode with test keys, shared heavy lock and memory guard. Redo sealed/offline runs normally. Follow [live checks](.planning/codex/WORKER-CARD.md#testing-a-running-app) for real services, normal networking, signed-in desktop and phone checks and spending. Preserve valid results. Report only decision evidence including command, exit, counts and log path.

Use main’s `scripts/codex-acp/lane-admission.mjs`. Framework-only dev changes leave the app unchanged, so skip catch-up and retests but resolve real conflicts. After full tests and one independent review, the coordinator lands one green candidate at a time on local dev, combining ready phases where practical.

Approved test account only in test mode. No production writes. Deploys, migrations, activation, Admin changes and pushes require explicit owner approval. Use the owner's route for prompts and protected model wording. Price uncertainty goes to step 8.

## Task references

For tester bug reports, UI refresh hand-offs and authorized prompt changes, follow the project's own instruction files (not included in this package; keep your own under `.planning/`). Keep generated debugging data private.

Apply decisions immediately with reasons. On main local dev run `node scripts/codex-acp/acp-save.mjs -- <relative-file> [more files]` for your rule or ACP script edits only. It tests and commits those paths immediately on success. Trim cards daily.
