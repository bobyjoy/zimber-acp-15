# <PROJECT_NAME> · Codex handover

Use <REPO> as the authoritative checkout. The owner assigned Codex development and coordination until a valid handback to Claude. Work only on local dev and lanes named by the effective handover. Never use the owner's personal checkout or the reserved dev-server ports.

## Start once

- Root's first command each turn is `node scripts/check-collaboration-inbox.js codex` in main. Only the coordinator handles pending packets. Read each completely, verify its references, copy it unchanged to the matching Codex in path and issue a new immutable Codex out revision with Packet-SHA256 (relative path and hash) and Review-Verdict. Check the inbox again before ten minutes elapse.
- Coordinator reads [COORDINATOR-START](.planning/codex/COORDINATOR-START.md). Workers read [WORKER-CARD](.planning/codex/WORKER-CARD.md) and their [charter](.planning/codex/leads/). Use [TOPIC-INDEX](.planning/codex/TOPIC-INDEX.md) for specific tasks. Skip archives. Current owner orders take precedence.
- One worker owns a whole plan through code, tests and commit. One hand-back at completion or a real blocker. No progress messages, polling or per-run approvals. Reuse unchanged information. Keep long logs in files.

## Deliver locally

Verify ownership first. Do not disturb others' work. Commit only named paths on the assigned branch. No blanket staging, reset, clean, restore, stash, deletion of others' files or cross-lane writes. Save a fix as soon as its reproduction and changed-file tests pass. Preserve passing results. The coordinator lands one green candidate at a time on local dev, combining ready phases when practical.

Use the project's original test scripts with test mode and test keys. Rerun sealed or offline checks normally. Use the shared heavy lock and memory guard. Record command, exit, counts and log path. Follow [Testing a running app](.planning/codex/WORKER-CARD.md#testing-a-running-app) for real services, normal networking, signed-in desktop and phone checks and paid tests. Require full tests and independent review before landing.

Use only the approved test account in test mode. No production writes. Deployments, migrations, activation, Admin changes and pushes require explicit owner approval. Keep prompts and protected model-facing wording on the owner's route. Move price uncertainty to step 8.

## Task references

For tester bug reports, UI refresh hand-offs and authorized prompt changes, follow the project's own instruction files (not included in this package; keep your own under `.planning/`). Keep generated debugging data private.

Apply decisions immediately. Batch future rule edits into one daily commit outside final gating.
