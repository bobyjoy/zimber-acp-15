# Codex-side checker

Codex watches the Claude side while Claude coordinates. A half-hour timer runs one local script. It measures delivery, the
test queue, disk, transcripts and follow-up of agreed fixes. It asks a model only when a finding clears the "major issue"
rule in `BRIEF.md`, and then publishes at most one short note into `Codex out/`. It reads; it never changes boards or trees.

## Setup (Windows)

1. Copy this folder to `~/.codex/claude-side-check-<name>` (the stall guard looks for folders with that prefix). The folder
   holds the state files, so it must not be inside the repository.
2. Copy `settings.example.json` to `settings.json` and set your paths. `BRIEF.md` is the monitor's instruction; edit it to fit.
3. The repository needs `.claude/get-shit-done/references/peer-monitor.md`, and the folders `Codex out/`, `Claude in/`,
   `Claude out/`.
4. Create a scheduled task with the name in `taskName`, repeating every 30 minutes: `node monitor.cjs tick`.
5. `node monitor.cjs check` takes an extra reading inside a window already counted. A file named `STOP` in the folder stops it.

## Files

| File | Does |
|---|---|
| `monitor.cjs` | One tick: collect, assess, follow up, publish |
| `collect.cjs` | Read-only collection from git, receipts, the queue and transcripts |
| `audit.cjs` | Turns the measurements into findings against the limits |
| `tracking.cjs` | Reads the other side's decisions and follows each agreed fix until two passing windows |
| `review.cjs`, `metrics.cjs` | Computations on transcripts and history |
| `fresh.cjs` | The one model call: a fresh, text-only Codex run that checks the finding and words the lesson |
| `format.cjs` | The note's and tracker's text |
| `settings.cjs` | Settings with defaults |
| `checker.test.cjs` | Smoke test: `node --test checker.test.cjs` (needs the Claude half beside this one) |
