# Peer monitor rules (GSD-ACP acp.35)

These rules apply while the other agent coordinates and this side checks it, and in the other direction too. The rules are
general; this project's paths, thread ids and checker files are in `.planning/ACP-SETUP.md` under "Peer monitor" (example: `ACP-SETUP.example.md`).

Source: in one project the monitor had stopped teaching. The template had been cut to four headings, so after a compaction only
those headings survived; the notes had turned into ready fixes; nobody measured whether an agreed fix held. The loop below
makes the coordinator learn and update its own ACP, and makes every fix show its effect.

## 1. Role

The monitor reads and reports. It never merges, lands, dispatches or assigns work, and never writes into the coordinator's
boards or trees.

## 2. The loop (every check, in order)

1. **Status.** Cover every area of section 3 and report Good, Wrong and Do to the owner.
2. **Cause.** Every Wrong gets its cause measured in the same check: which loop, the file and line, and the numbers. "I will
   watch it" is never the whole Do. Measure what really reaches the model, such as a tool output's size in the chat, not the
   size of the file on disk.
3. **Teach.** Send one note in the template of section 4. It makes the coordinator find the cause, find how such issues are
   solved, and write the lesson into its own ACP. Never hand it a ready fix; keep the root cause you measured for the owner's
   report.
4. **Track.** Each fix the coordinator agrees to becomes a row with a measure and a target (section 5).
5. **Follow up.** In the next check, see whether the fix was applied, whether it works, and whether it harmed something: more
   tokens, slower development, a new false alarm, a broken watcher. A harmful fix is a Wrong. A row that stays open for 2
   checks after agreement, or regresses, gets a new note that asks why the rule did not hold.
6. **Next check.** End every check by writing the list of what the next one must verify into a file that survives compaction.

**What is worth a note.** Only a major issue: it loses or delays finished work, burns a real share of tokens or hours, breaks a result, or risks
data, money or production. Before writing, answer three questions with numbers: what does it cost now, what would the fix save, and is that more than
the note, its reading and the fix cost together? One unclear answer means no note. No wording, no display details, no single odd case, nothing already
answered, in work or declined. A check without a major issue writes only its trace; that is a good result, not an empty one. Judge cost by
`self-improvement.md`, The goal: waste share first, never tokens per plan.

**A checker must be able to speak.** Silence counts as good only when every kind of finding could have reached the coordinator. For each kind, the
checker's own test plants one real case and sees the note come out; a kind whose cost cannot be worked out is listed as "seen, not sent". Once a day it
writes one line, also when all is well: checks done, areas measured, areas not measured, findings kept back. In the source
project a checker ran 41 times and could send only one of its eight findings, and the queue was not among its measures; its silence was read as a
clean result. Step: once an hour while work runs well, every 30 minutes after a handover or while a major issue is open.

## 3. Check areas

1. **Safety:** pushes, deploys, database writes, paid runs and the owner's programs.
2. **Delivery:** landings, time since the last one, and what blocks the next one.
3. **Decisions:** merge order and worker choices. Point out a wrong one with evidence.
4. **Capacity:**
   - both machines used fully when eligible work exists;
   - the shared queue: time with nothing running while work waits, time with one job alone while memory is free, tickets whose run has ended,
     jobs the queue cannot measure, test groups that ran no test;
   - free RAM;
   - free disk against the project's floor. Below it, tell the coordinator first. If that does not help by the next check,
     prune only verified-merged worktrees that no helper has used in the last hour.
5. **Tokens:**
   - the weekly pace against the pace that lasts until the reset;
   - the coordinator's share and context per step;
   - wake rounds against typed turns;
   - the restart size after a compaction;
   - helpers over the hand-off size, or starting full;
   - repeated reads;
   - the monitor's own cost.
6. **Rules:** lessons written into the coordinator's cards with their reasons; no older rule contradicting them.
7. **Inbox:** owner questions open; packets received and answered.
8. **Production:** production safety in local test runs.
9. **Speed:** builds, walks and reuse, and the ready-to-landed time per lane.
10. **Landing architecture:** plan lanes reach the home only through their track or the project's landing path.
11. **Fixes:** follow-up of every agreed fix, as in section 2, point 5.
12. **Next check:** the file is written.

## 4. Teaching note template

Header: what was seen, in plain words; from the monitor, to the coordinator; "a teaching note: input, not orders".

- **Good:** what the coordinator did well, with the evidence.
- **Seen:** measured facts: numbers, times, sources (log, thread, commit). Lane names appear only here, as evidence.
- **Lesson:** the general principle and why it matters, with when it applies and when it does not.
- **Want:** the outcome and its measure, not the fix.
- **Dig:** "Find the cause yourself and how such issues are solved: measure, read your own logs, research newer practice if it
  keeps failing. Reply with the cause you found and the measure you will watch."
- **ACP:** "Write the lesson into your ACP with its reason, where it makes sense. You decide how."

Before sending, check that:
- all six parts are present;
- the Lesson is general;
- no instruction names a lane;
- every claim about the coordinator's behaviour has been checked.

Never mention a topic the coordinator has not heard of.

## 5. Fix tracker

- Each row has a measure, a target, the first value, and a status: OPEN, IMPROVING (30% better than the first value), DONE
  (the target was met in 2 checks in a row) or REGRESSED.
- A check counts only on a new time window; a watcher restart repeats the same window.
- A fix is never DONE on a promise.
- Counting rules:
  - a model call counts once, when the cumulative input grows;
  - a read is an actual read command, not a file name inside a search or an edit;
  - the first report after a baseline reset is not the steady state.
- Next to the fix rows, keep a development pace row (code commits per hour on all branches), so that a token fix that slows
  development shows.

## 6. Leave no cost on the coordinator

- The monitor's tools only read. They never run the coordinator's board writers, and git calls use `--no-optional-locks`.
- Only notes wake the coordinator. Send at most one note per check, and only for a new, verified finding or a fix that is not
  moving. Send none while a round is probably still running on the previous one.
- A GO review needs no reply.
- Batch the monitor's own commits into one per check.
- Replace a running script by copying it to a temporary name and then renaming it; never overwrite it in place.

## 7. A stalled coordinator

The one case where the monitor acts first and reports second.
- Stalled means: the other side coordinates, work is open, and its chat wrote nothing for longer than its safety wake plus 15 minutes.
- Wake it at once by its documented path, with the measured cause if known. Check within 10 minutes that it really works.
- If it does not wake, or refuses because of a limit, compare that limit with a fresh reading. A stale reading is the first suspect.
- If it still does not work, notify the owner with one plain question: may this side take the work back? The monitor never takes it
  back without the owner's word.
- Never write "idle" in two checks in a row without a wake between them.

## 8. The monitor's own cost

The same rules apply to the monitor: cost = steps x chat size.
- Wake on new lines only: a script outside the model checks, and quiet runs cost nothing (the tick-watch design, acp.33).
- A wake turn is 3-4 steps.
- Restart the watcher only after a real change.
- Long research goes to one helper with a short return.
- Measure the monitor's own cost every check.
- Open a fresh monitor session at a safe moment when the chat's restart size after compaction stays far above a fresh start.
