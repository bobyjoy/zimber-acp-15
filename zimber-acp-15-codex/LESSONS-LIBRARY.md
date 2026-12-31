# Lessons library

The longer list behind [LESSONS.md](LESSONS.md). Search it by the symptom, never read it whole.

General lessons from running this framework on one large application, written so that they hold for any project. Each has the
principle, the cause seen behind it, and what to measure to know whether it still holds. Nothing here gives access or approval.
Use the [topic index](TOPIC-INDEX.md) for a recurring failure. The live wording of the rules is in
[COORDINATOR-START.md](COORDINATOR-START.md), [WORKER-CARD.md](WORKER-CARD.md) and [TEST-RULES.md](TEST-RULES.md).

How to add one: write the general principle first, then the cause you measured, then the number you will watch. Keep plan
numbers, dates and names in your own records. A lesson without a number to watch is an opinion.

Shared lessons of both halves, each with its measure, stand in the project's `.planning/LESSONS.json` (example: `LESSONS.example.json` in the Claude half).

## Delivery

**Delivery is the measure, not activity.** Tests, reports and reviews can fill every hour while nothing lands.
Cause: a busy queue hid that no finished work had been saved or merged for hours.
Measure: saves and landings per hour, and the age of the oldest work that passed and is still not landed.

**Fix the nearest blocker before polishing.** A proven fix that turns into a new plan is polishing, not delivery.
Cause: a second review and a new document followed a fix that had already been shown to work.
Measure: time from the first green proof to the commit.

**One owner takes a plan from execution to merge-ready.** Small tasks that end at a handoff wait for a new assignment every time.
Cause: isolated assignments, and one-probe briefs that were used up in minutes.
Measure: idle time between the end of one step and the start of the next in the same plan.

**Every hold names what lifts it.** A hold without an end condition is a stall, and a condition that can never become true is a
hold for ever.
Cause: a lane waited for a check whose own forecast was already past its deadline.
Measure: holds with no named end, and their age.

**A rule change or a landing reopens every blocker.** Blockers are written down once and then believed.
Cause: rules changed and nobody went back to the lanes they had stopped; the queue was copied from an old card and missed work.
Measure: blockers older than the latest rule change. A new time stamp alone is not a recheck.

**Step aside instead of retrying.** A lane that keeps failing gives its place to work that is closer to landing, and comes back with
a named cause and a changed next step.
Cause: one lane used most of a day's tokens on failed attempts while a finished lane waited behind it.
Measure: hours, tokens and failed attempts since the last new pass.

**A shared problem gets one owner, a deadline and a fallback.** Several lanes that meet the same fault must not each diagnose it.
Cause: the same start-up fault was studied in four lanes at once.
Measure: lanes affected, and hours since the fault was first seen.

**A paused task stops only itself.** Split off what does not depend on the open question.
Cause: a whole lane waited while one of its tasks needed an answer.
Measure: lanes standing still with work that nobody blocked.

## Coordination

**The coordinator decides; helpers inspect.** Every log a coordinator reads is paid for again in all its later steps.
Cause: about half of a coordinator's calls inspected logs, evidence and code at full context size.
Measure: the share of the coordinator's input spent on inspection. Helpers return at most 15 lines.

**A signal is not a result, and a result is not a wake-up.** A finished helper does not start the next plan, and a report file does not
wake another chat.
Cause: many tests ended together and nobody had been told to continue.
Measure: time from a finished job to the next started one.

**Count only real execution.** A watcher, an empty result file, a reserved name or an old notice is not work in progress.
Cause: reports showed "running" for work that had ended or had never begun.
Measure: rows called running that have no live process or no new output.

**A fresh heartbeat does not prove a used machine.** Report the last real job and the idle time as well.
Cause: a second computer answered every check and received no work for most of a day.
Measure: idle time per machine while suitable work waits.

**Questions belong in front of the owner.** One question in the chat, a recommendation, yes or no; repeat the urgent ones first.
Cause: decisions stood only in files that nobody opened.
Measure: age of the oldest open question.

**Leave room for the owner to speak.** Timed wakes cannot interrupt a long turn, so end coordinator turns early.
Cause: one long turn held back an owner's message for half an hour.
Measure: the longest coordinator turn.

**One dispatcher at a time.** Check the inbox before a launch, not only at the start of the turn, and say which chat leads.
Cause: a message arrived between the first check and the launch.
Measure: launches made with an unread message waiting.

**Free, reversible work does not wait.** Write down why it is needed and go on; money, production and other people's data still wait.
Cause: a harmless read on a test account waited for an answer overnight.
Measure: hours waited for work that could simply have been undone.

**Consolidating cards must not lose anything.** Compare the lists of orders, machines, services and accounts before and after.
Cause: a shorter card left out a whole machine, and nobody used it.
Measure: entries in the old list that are missing in the new one.

**An empty list of work is a finding.** Count open plans and working helpers side by side, from the files of today.
Cause: the list of open work had expired, so 72 reports named nothing to do while one to three helpers worked beside 57 open plans.
Measure: helpers at work at the same time against checked plans, and reports that name no work while plans are open.

**Saved is not working.** A card shows what was reached, not that somebody goes on.
Cause: reports called every plan with a card "in work", so stopped work looked busy.
Measure: plans with a card and no model call in the last ten minutes.

## Tests and evidence

**A pass is a list of test results.** An exit code of 0, an empty receipt, a finished wrapper or a free slot is none.
Cause: a wrapper ended well while the real job was still running.
Measure: results accepted without case counts.

**A group that ran no test proves nothing.** Count it as "no result".
Cause: a set was skipped because its switch was missing, and was shown as nothing failed.
Measure: groups with 0 passed and 0 failed.

**Judge what the user sees.** A page that answers may still show an error; a player may show controls and no moving picture.
Cause: a check accepted the answer of the server as proof of a working page.
Measure: user-facing merges without a look at the real screen, with real data, signed in.

**Run the real consumer before more analysis.** Arithmetic and mock-ups missed what the browser and the generator really did.
Cause: limits were computed from a model of the tool, not from the tool.
Measure: findings that a first real run overturned.

**A test that fails needs a control.** Check your own loader, paths and timing with a tiny known-good case first.
Cause: hand-built loaders and fixed waits were read as product faults.
Measure: failures traced to the test's own setup.

**Keep the first failure.** Quote it word for word, keep the full log, then run the file alone and the whole set again.
Cause: a time-out in one case left calls running into the next case, and the second message hid the first.
Measure: failures whose first message was lost.

**Sort failures at once.** Caused by this change, already present on the home branch, or unstable. Fix the first kind on the lane, track
the second apart, retry the third once.
Cause: known failures were diagnosed again in every lane.
Measure: how often the same failure was diagnosed.

**Reuse by exact input.** A result belongs to the exact files it ran on. Repeat only what the change can reach, and never move the files
while their check runs.
Cause: full sets were repeated after changes that could not touch them, and other checks were lost because the tree moved.
Measure: share of test minutes that repeated an earlier pass.

**A stored copy goes with the change.** A test that stores a hash, a size or a count goes red whenever the result changes on purpose. The
one who makes the change runs those tests at once and looks at each difference (`scripts/codex-acp/stored-copies.mjs`).
Cause: 43 of 71 failed tests in two weeks of merge checks were such copies, found hours after the work had ended.
Measure: `storedCopyShare`, the share of failed merge-check tests that only hold an outdated copy.

**One check, one narrow recheck.** More opinions on the same point add time, not certainty; test what is disputed.
Cause: several reviewers studied the same change and nobody changed the code.
Measure: reviews per landed plan.

**A zero needs proof that something ran.** The end of a waiting line can look like the end of a test.
Cause: a job waited twenty minutes for its turn, its shell ended with zero, and the group was shown as passed without one test.
Measure: greens whose receipt names no started command.

## The shared machine

**Admit by measured memory, not by a fixed floor.** A heap limit is a ceiling, not a need. Plan a job from its own measured peak, keep
a reserve, and stop the job when the reserve is touched.
Cause: a job was refused for a few megabytes under a floor that had nothing to do with its real use.
Measure: minutes with free memory and waiting work.

**A queue must not stand still while something that waits could run.** Only the first in line may hold a place.
Cause: one ticket without a known size closed the queue for the small jobs behind it, though it could not start either.
Measure: `idleQueueShare`, the time nothing ran while work waited.

**One measured door to the queue.** A script of your own around the test tool hides what each part needs, so it must run alone.
Cause: helpers wrapped several test commands in one script; it ran for 25 minutes beside 11 GB of free memory and 20 waiting jobs.
Measure: jobs the queue cannot measure.

**Work that waits leaves with its owner.** What a stopped run has queued is read by nobody.
Cause: a stopped run left its groups in the queue, and the new run queued them again.
Measure: tickets whose run has ended.

**A size record sizes only its own command.** Another command's peak is a stranger's number.
Cause: one unusual job of 6 GB made every unnamed job book 6 GB.
Measure: booked memory against used memory, per job.

**Long jobs outlive their launcher.** Start builds and long browser checks under a detached supervisor that writes the exact exit code and
end time at once.
Cause: the recorder of a build disappeared with the helper that had started it.
Measure: jobs with no recorded end.

**A moment's refusal is not a failure.** Windows refuses to replace a file that another program holds for a moment. Try again for a few
seconds; report any other fault at once.
Cause: one refused rename of a shared file ended a job that was otherwise fine.
Measure: jobs that ended with a file error, not with a test result.

**Watchers need a watcher.** Check that the watcher is alive after the tool that started it has ended, and keep one bad file from
stopping it.
Cause: a watcher died on a half-written file while its reservation still looked valid.
Measure: missed heartbeats. Two in a row are a fault.

**Separate the outputs of parallel work.** Shared test folders, ports and result files make two good runs fail together.
Cause: two helpers wrote to the same place.
Measure: failures that disappear when the job runs alone.

**Wide tests run once, on the joined code.** A plan runs its own few tests and names the rest for the round.
Cause: every plan ran all tests its change could reach, then the round and the landing ran them again.
Measure: minutes of test rows that had already run, as a share of all test minutes.

**Waiting must cost nothing.** A waiting job may not use the machine that should run the jobs; watch every resource that can run out.
Cause: each waiter started small programs every few seconds, and only memory and disk were watched.
Measure: processor use beside the number of waiting jobs.

**A timer for a busy machine needs its own priority.** Windows starts scheduled tasks below normal unless told otherwise.
Cause: a check that takes seconds did not finish on a fully loaded machine.
Measure: the time of the first run under load.

**A fallback may not cost more than stopping.** Ask again, use the last good answer, or stop and say so.
Cause: a send that got no answer copied the whole project, ran out of time, and nobody looked whether the work had begun.
Measure: orders without a first result ten minutes after they were sent.

**A cleanup needs a starter.** A rule that says a tool runs by itself is only true when a program starts it and a test looks for that line.
Cause: the manual named the cleanup, no timer called it, and the disk fell to the floor of the gate while finished folders waited for days.
Measure: hours since the last cleanup receipt while the disk is under its start line.

## Context cost

**Re-reading is the main cost.** Every step pays for the whole context again, however little it writes.
Cause: thousands of steps read about 100k tokens each and wrote a few hundred.
Measure: input tokens per step, and the share of steps that wrote almost nothing.

**Few, full steps.** Ask for everything a step needs at once; one call per wake.
Cause: four routine calls per wake cost four times the context.
Measure: calls per wake and per plan.

**Wait once.** Hand a long job to the watcher or wait one time. Every look at a running test pays for the whole context.
Cause: two helpers spent about half of their tokens looking at running tests, in forms that the counter did not know.
Measure: polls of every kind, empty reads included.

**Read only what changed.** Keep the last revision you read and read the difference.
Cause: dozens of unchanged files were read again within half an hour.
Measure: unchanged rereads per hour.

**Hand over at a boundary, before the limit.** Save the card and start fresh when the size limit comes near; never in the middle of a step.
Cause: a helper cannot see its own size, so a written limit alone did not stop it.
Measure: helpers above the limit at their end.

**Many tiny helpers only move the cost.** One named helper keeps a topic from execution to result.
Cause: starting and following up helpers used more tokens than their work.
Measure: the share of input spent on starting helpers.

## Setup

**Check the ground before the slot.** Tools, script policy, account, write access, free ports and paths with spaces, checked before a job
takes a place in the queue.
Cause: jobs reached the front of the queue and stopped on a missing flag or a blocked script.
Measure: jobs that ended before their first test.

**A setup fault is repaired in the same round.** Repair it, or report the exact problem in one line.
Cause: a blocked script kept a second machine idle for hours.
Measure: hours between the first setup fault and its repair.

**Pass data as data.** Shells change objects, paths and line ends on the way. Write a file, compare its hash, and never rebuild a
source from a mixed log.
Cause: a file travelled through a shell as an object and arrived broken.
Measure: transfers without a compared hash.

**Never type a hash by hand.** Compare copies with the original list and let a script insert the value. A refusal on a wrong value is
right; never change the stored value to make it pass.
Cause: one mistyped digit in a shortened hash stopped a job.
Measure: hashes written by a person.

**A refused right is an answer.** Do not repeat the refused step by another way, and do not change the machine's policy; choose a route the
plan already allows.
Cause: refused steps were tried again in other forms.
Measure: repeated refusals of one step.

**Safeguards must not cost more than the loss they prevent.** Test-only safety code inside the product widens every later check.
Cause: a test guard was added to the product and reopened checks that had passed.
Measure: product lines that only a test needs.

## Tokens of the coordinator

**Count the steps after the report, not the report.** Every step reads the whole chat again, so a small wake message can start a very large turn.
Cause: integration work (joins, tests, repairs) moved back into the coordinating chat; steps per wake rose from 3 to 50 while the report got shorter.
Measure: median steps and input of the completed wakes, and the coordinator's share of all input (aim below 25%).

**A meter that cannot read says so.** Unknown is an alarm.
Cause: the chat's log had outgrown the reader's size limit, so its use was missing from the table and looked fine.
Measure: rounds with an unknown value and no action.

**A free heavy slot needs a look at work that was never queued.** An empty queue is not an idle project.
Cause: the slot stayed free for about 35 minutes because the next build waited for steps that only stood earlier in a list.
Measure: minutes between the end of one heavy run and the start of the next with work ready.

**Old records must not block a tool in silence.** Name them, set the proven ones apart, keep uncertain ones with their owner.
Cause: cards of finished lanes without one field stopped the quiet hand-over of the coordinator for days.
Measure: refusals of a tool that name no record.

**A small doubt must not hold a release.** Ask: would this stop somebody from using the product? If yes, repair it now; if not, log one row for later.
Cause: a missing price line on one page started a repair in the middle of the release checks.
Measure: release hours spent on findings that stop nobody.

## Rules and checkers

**A rule needs a reason, a meter and an end.** Save it when it is made, say when it applies and what it replaces.
Cause: rules lived only in a chat, or an old rule stayed beside the new one.
Measure: rule files that were changed and not committed within half an hour.

**A new failure kind gets a rule and an automatic check.** A sentence on a card does not stop the next one.
Cause: the same mistake came back in the next lane.
Measure: failures of a kind that already had a rule.

**A checker must be able to speak.** Silence counts as good only when every kind of finding could have reached the reader.
Cause: a checker ran 41 times and could send only one of its eight findings.
Measure: planted cases that arrive, one per kind, and one daily line that says what was looked at.

**Look for current practice early.** An unknown problem need not wait for two failed fixes; read the present documentation, then prove
the approach on the installed versions.
Cause: fixes were built on remembered behaviour of an older version.
Measure: failed fixes before the first look at a primary source.

**Local work stays local until a release is approved.** A merge on the home branch is not permission to push.
Cause: an old hand-over text pushed by habit.
Measure: pushes without a named approval.
