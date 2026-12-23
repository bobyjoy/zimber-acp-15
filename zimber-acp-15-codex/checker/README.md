# Codex-side checker

Codex watches the Claude side while Claude coordinates. An hourly timer (`everyMinutes`) runs one local script. It measures delivery, the
test queue, disk, transcripts and follow-up of agreed fixes. It asks a model only when a finding clears the "major issue"
rule in `BRIEF.md`, and then publishes at most one short note into `Codex out/`. It reads; it never changes boards or trees.

## Setup (Windows)

1. Copy this folder to `~/.codex/claude-side-check-<name>` (the stall guard looks for folders with that prefix). The folder
   holds the state files, so it must not be inside the repository.
2. Copy `settings.example.json` to `settings.json` and set your paths. `BRIEF.md` is the monitor's instruction; edit it to fit.
3. The repository needs `.claude/get-shit-done/references/peer-monitor.md`, and the folders `Codex out/`, `Claude in/`,
   `Claude out/`.
4. Create a scheduled task with the name in `taskName`, repeating every `everyMinutes` minutes (default 60; use 30 after a handover or while a major issue is open, and change
   both): `node monitor.cjs tick`. Then set two values Windows does not set well by itself. The default priority of a task is 7: below
   normal processor priority and low disk and memory priority, so on a fully loaded machine the check may never finish. Set 5, and end a
   hanging run after 20 minutes:
   ```powershell
   $t = Get-ScheduledTask -TaskName '<taskName>'
   $t.Settings.Priority = 5
   $t.Settings.ExecutionTimeLimit = 'PT20M'
   Set-ScheduledTask -InputObject $t
   ```
   A task that Windows ends can leave its `node` process running; a `STOP` file makes that one exit without writing.
5. `node monitor.cjs check` takes an extra reading inside a window already counted. A file named `STOP` in the folder stops it.
6. At an install over old state, set `holdNotesUntil` (ISO time) just past the first run: findings stay private until then, the daily line
   still goes.

Every child process has a time limit a loaded machine meets (git and PowerShell 60 s with one retry after a timeout, the model call
300 s). A read that still fails is printed and listed as "not measured this hour", and the run goes on; only the check of who
coordinates ends the run. When the worktrees or the merged branches could not be read, no lane is judged in that check.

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
| `checker.test.cjs` | Every finding seen as a note and as a private case: `node --test checker.test.cjs` (needs the Claude half beside this one) |

`secondPcHeartbeat` and `secondPcLineLabel` name the second machine's heartbeat file and the start of its line in the tick log.
`queueIdleUnsent` (a sentence) keeps idle stretches private where the gate records no reason for a past wait. A queue ticket that the
gate marks as short of memory, or that must run alone, does not count as waiting beside a lone job.

## What can be sent

Every finding has a cost in one unit. It is sent when it has at least two cases within `caseHours` and its saving is larger
than writing, reading and fixing a note (`noteCost`). Token findings must also pass `wasteShare` of the sampled input. At most
one note per check, and never for a topic already sent, answered or agreed, with one exception: a fix that is still open two checks
after it was agreed, or that came back after it held, gets one reminder that asks why the rule did not hold. Then the checker stays
silent on it.

| Finding | Cost | A case is |
|---|---|---|
| `stall` | minutes open work stood | a missed safety wake |
| `joinClock<id>` | minutes qualified work waited without a landing | a check step it stood |
| `queueIdle` | minutes with nothing running while work waited | a stretch of `queueStretchMinutes` or more |
| `queueAlone` | minutes one job ran alone while others waited and free memory was above `aloneFreeGiB` | a check that saw it |
| `queueRepeat` | run minutes of the job waiting beside the same label | such a job |
| `queueEmpty` | run minutes of a job with zero tests | such a job |
| `disk` | not priced: a risk to data and results | a check below the floor |
| `input` | tokens above the hourly target | a measured hour |
| `reads` | reads above the limit times the chat's mean input | one file in one chat |
| `restart`, `start` | tokens above the limit times the calls that carried them | a compaction, a helper |
| `peak` | tokens above the limit, summed over the calls | a helper |

Seen, not sent: a repeated label with no finished run to price it, and any finding with one case, a saving under the cost
of a note, or a topic already handled. `queueEmpty` needs receipts that record `tests`, `testCount` or the outcome
`no-tests`; without them the daily line says empty runs are not measured. Free memory is read once per check.

Once a day one line goes into `STATUS.md` and, unless `dailyPacket` is false, into one small packet (or onto that check's
note): checks done, areas measured, areas not measured, findings kept back. It calls no model.
