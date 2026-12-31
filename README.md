# Zimber ACP 15

Zimber ACP 15 is the name of this package. It holds two AI-agent orchestration frameworks that were used together on one
real software project, plus a small exchange that lets the two AIs review each other's work.

- **Zimber ACP 15 Claude** (folder `zimber-acp-15-claude/`): for Claude Code. It is a tailored version of the open-source
  GSD ("get-shit-done") framework. See `zimber-acp-15-claude/UPSTREAM-LICENSE.md`.
- **Zimber ACP 15 Codex** (folder `zimber-acp-15-codex/`): for OpenAI Codex. A coordinator plus workers, with rules and scripts.
- **Exchange** (folder `exchange/`): the Claude-to-Codex review and handover protocol, and the scripts that watch for new notes.

**Current version: 16.13**, tools and rule text on top of 16.0, the first version of the tracks era. What is new: see
[WHATS-NEW-IN-16.md](WHATS-NEW-IN-16.md); versions 15.0 to 15.6 are in [WHATS-NEW-IN-15.md](WHATS-NEW-IN-15.md). The package
name, the repository and the folders keep "15"; only the version number moved. The research behind it is in [docs/research-codex-frameworks.md](docs/research-codex-frameworks.md).

## Architecture eras

| Era | Claude half (GSD-ACP) | Codex half | Public package | How a plan reaches dev |
|-----|-----------------------|------------|----------------|------------------------|
| Old way | up to 1.11.2-acp.15 | up to 1.11.2-acp.15-codex | up to 15.6 | each lane lands straight into dev |
| Tracks | from 1.11.2-acp.16 | from 1.11.2-acp.16-codex | from 16.0 | plans land into a track branch; each track reaches dev in one daily landing |

Going back to the old way: use tag `v15.6` of this repository.

## Folder map

| Folder | What is in it |
|---|---|
| `zimber-acp-15-claude/.claude/` | GSD-ACP commands (`commands/gsd/`), agents (`agents/gsd-*.md`), workflows, templates, references (the coordinator rules `references/coordinator.md` are new in 15.5), changelog |
| `zimber-acp-15-claude/scripts/framework/` | Plan lint, token usage and ledger, heavy-job lock with disk and memory admission, job tickets and nearest-lane queue order, detached build and walk supervisor, plan tracker, installer (`acp.mjs`), handover writer, efficiency audit (new in 16.4), steps per wake (`wake-steps`, 16.11), helpers at work against open plans (`helper-load`, 16.12), joins first (`flow`, new in 16.13) |
| `zimber-acp-15-claude/FRAMEWORK.md` | The adoption guide for the Claude side |
| `zimber-acp-15-claude/ACP-SETUP.example.md` | An example of the project setup file the rules link to: one project's measured numbers, to copy to `.planning/ACP-SETUP.md` and replace with your own (new in 15.5) |
| `zimber-acp-15-claude/hooks/` | A hook that wakes a Claude Code session after a usage limit resets, and its installer |
| `zimber-acp-15-codex/` | `AGENTS.md`, coordinator card, worker card, test rules (new in 15.3; landing, catch-up and retry rules added in 15.4; lane-card rules in 15.6), parallel work (new in 16.12), topic index, lessons (one short page and a library, 16.13), changelog, version |
| `zimber-acp-15-codex/checker/` | The Codex-side checker: Codex watches the Claude side on a timer, one hour by default (new in 16.4) |
| `zimber-acp-15-codex/leads/` | One example lane charter |
| `zimber-acp-15-codex/scripts/codex-acp/` | Status, lane admission, round reports, capacity watch, wake and receipt tools, landing timeline, step aside, test-group planning, rule saving, lost-job checks, isolated lane sweeps, catch-up sweeps after a dev merge (new in 15.4); the light line for small runs, end runs, memory holders and a progress table (`light-run`, `light-types`, `end-batch`, `memory-holders`, `owner-report`, new in 16.6; both halves use them); join ids, ended runs, big jobs and the early test list (`repin-join`, `left-runs`, `big-jobs`, `pretest-list`, new in 16.7); landings that keep their greens, the check before a push, programs nobody waits for and idle hands (`landing-carry`, `landing-reads`, `push-check`, `stray-programs`, `idle-hands`, new in 16.8); the live list of open work and the next item for each free place (`parallel-work`, `plan-inventory`, new in 16.12); built, not connected (`connected`, new in 16.13) |
| `exchange/` | `PROTOCOL.md` and the inbox/monitor scripts in `exchange/scripts/` |
| `zimber-acp-15-claude/OPERATING-RULES.md` | One short page of operating rules every Claude session reads (new in 15) |
| `tools/token-split.mjs` | Measures where Codex tokens went, by purpose and per agent (read-only) |
| `tools/release-check.mjs` | Run before a release: fails on private words (your own list, outside the repository), addresses, key shapes, plan numbers and app files (new in 16.5) |
| `tools/codex-health/` | The 30-minute monitor: a Claude session checks the Codex coordinator and reports good, wrong and what to do (new in 15.1; the speed check `speed-check.mjs` is new in 15.2; the monitor kit v7 in 16.3: fix tracker, token loops, digest tick, dig scripts and the monitor's rules; the Claude self tick in `self-tick/` in 16.4; its disk keeper in 16.12) |
| `tools/acp-overhead.mjs` | Where Codex input tokens went in a time window: coordinator and worker roles, split by purpose (read-only, new in 15.2) |
| `tools/weekly-meter-fit.mjs` | Fits the weekly usage meter against fresh input, cached input and output tokens (read-only, new in 15.2) |
| `docs/` | The research comparing popular Codex frameworks with this one |
| `WHATS-NEW-IN-15.md` | What changed in version 15 and why |

## How it works, in short

Claude side
- One orchestrator session plans and checks. Each plan is built by a fresh executor (a sub-agent with a clean context), so long
  sessions do not rot.
- Work is kept in plain files: a PLAN, a SUMMARY after it, and a short digest (STATE) that the next session reads instead of history.
- A plan lint (`lint-plan.mjs`) checks every plan mechanically before the AI plan checker spends tokens on it. The checker then
  runs one full check and one narrow re-check of the fixes; after that the orchestrator decides.
- The rules hold no project numbers. Memory reserves, the agent hand-off point, the landing target and similar values live in
  one setup file per project (`ACP-SETUP.example.md` shows the shape).
- A token ledger records the tokens and the cost of every delivered plan (`usage.mjs`).
- A heavy-job lock (`gate-slot.sh`) with a memory guard decides from measured peaks how many test jobs run together; builds and app walks run alone.
- Risky changes ship behind release levers (switches). The "off" state must be proven identical to before.
- A `StopFailure` hook sleeps until the usage limit resets and then wakes the session with "please continue".

Codex side
- One coordinator session dispatches work and keeps short rounds. It never does the work itself.
- One worker owns one plan from start to a single hand-back. Lane admission checks the lane is current before it may merge.

Between them
- Claude and Codex cross-review each other. Notes are immutable and numbered by revision (a fix is a new revision, never an edit),
  and every note read is copied back with a SHA-256 receipt so a changed file is detected.
- When one side reaches its weekly limit, the other takes over through a handover file, and hands back later with a handback file.

## Important to know

- Paths, ids and names in angle brackets, for example `<REPO>`, `<HOME>`, `<LANE_WORKTREE>`, `<CAP_USD>`, are placeholders.
  Replace them with your own. Several scripts read a replacement from an environment variable (see the comment next to each
  constant, for example `ACP_MAIN_REPO`, `ACP_DEV_ROOT`).
- Some files mention other project files that are not included (for example `SESSION-COORDINATION.md`). Treat those as examples
  of how the original project was organised.
- Version strings inside files (for example `1.11.2-acp.15`) are kept from the original project, except `zimber-acp-15-codex/VERSION`,
  which holds the package version (16.13). "Zimber ACP 15" is the package name.
- This was extracted from a working project and is shared as-is. It is not a polished product. Read it, copy the parts you like,
  and expect to adapt it.
