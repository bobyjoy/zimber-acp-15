# Coordinator rules (GSD-ACP acp.33)

The coordinating session (the one that lands lanes on the home branch and talks to the owner) reads this once per session.
Numbers, paths and tool commands are the project's: `.planning/ACP-SETUP.md`. Each rule gives its reason in one clause.
Source: `CHANGELOG-ACP.md` acp.14 (rows from Codex's acp.14 and why each was adopted, adapted or rejected) and acp.16 (tracks).
This side's own work is measured by the self-improvement loop (`references/self-improvement.md`; read it when an audit prints LOOK,
CAME BACK or CHANGE THE FIX). While the OTHER agent coordinates, this side is the monitor: `references/peer-monitor.md` (the check loop, the teaching note
template, the fix tracker, and the rule that the monitor leaves no cost on the coordinator).

## The day

1. Each day at a quiet point, and at once past about 300k tokens or at a compaction, write the coordinator card
   (`templates/coordinator-card.md`) to `COORDINATOR-CARD.md` beside the home digest, stop this session's watcher with TaskStop by the watcher's
   background task id (never Git Bash kill, never taskkill /F; `tick-watch.mjs --status` says if it is alive), then `/gsd:pause-work`, `/clear` and `/gsd:resume-work` from the card and the digest;
   the watcher state and the tick's files stay under `.deploy-temp/tick-watch/`, never a session scratchpad, because every
   turn re-reads the whole session and coordination was 39% of tokens per plan. Large skill or reference texts are
   loaded in a helper: a long session carries each one in every later step, through compactions too.
2. Read verdicts and paths, never raw evidence: inspection, research, long reads and repairs (a code or test edit, however
   small, and its reruns) go to helpers under a brief, because the coordinator's context is the most expensive one and a
   brief carries the run limits a direct rerun skips (seen in the source project: test repairs done by the coordinator broke the light-row limit
   twice and raised its token share from 9% to 34%). One exception: the coordinator writes a fix plan itself when the
   diagnosis is already written with file:line and the plan stays under about 100 lines; its one plan check stays, because two
   planners spent 283k and 277k tokens on one 233-line fix plan in the source project.
3. Finish started plans first: fewest plans left first, land before starting, no more open phases than the cap (ACP-SETUP),
   one new phase per landing, and plan a phase only when a lane is free to build it, because open work ages while new work
   starts. The cap counts phases that wait for the main machine's heavy checks (its gate), because since tracks the shared
   gate, not catching up with the home branch, is what one more phase slows; the lanes of one phase stacked on each other
   count as one. Small work (one or two plans) on otherwise idle capacity (the second machine, or a free lane whose checks
   are light) may start beyond the cap when it touches no file of an open phase, because such work catches up cheaply and
   falls at most one daily landing behind. A phase landed in parts stays open and counts against the cap; its leftover plans
   are its next lane, ahead of any new phase, because leftovers nobody owns keep the count above the cap. Before starting a
   phase's next plan, read every lane card of that phase and its row in the plan tracker (ACP-SETUP names both), because in the
   source project a plan was started that two lanes had already finished (111k tokens spent for nothing).
4. Use every machine: light suites at an exact SHA go to the second machine (sweep-plan splits the sets), and when none are
   waiting, the next checked plan whose gates are light (the second machine counts as a free lane for rule 3, so such a plan
   is written ahead for it); builds, whole type checks and walks stay on the main one. The self tick prints every machine as
   busy (with what) or idle (since when), and an idle machine with eligible work gets it in the same round, because the
   second machine sat idle 20 hours while this rule only said to report it. Keep the antivirus off the work: its
   live scan of the project and lane folders slows every test, build and install, so those folders are excluded by pattern
   (new lanes covered without a new admin step) while download and temp folders stay scanned; measure its CPU before and
   after, and the owner approves the change (an admin setting, folders in ACP-SETUP).
5. Light work (planning, coding, reviews, reading) never waits for memory or the gate, because only heavy runs need them.
   A small test outside the gate follows the no-slot rules in ACP-SETUP word for word (standard-brief rule 1).
   When jobs wait and none can start, measure the biggest programs of the whole machine before blaming our own jobs
   (ACP-SETUP, Programs that are not ours), and shrink the cause at its source: an editor's helper held the queue for over an
   hour while every meter showed only our jobs.
6. The self tick runs every 30 minutes under `scripts/framework/tick-watch.mjs`, as a Bash job with `run_in_background` whose exit
   re-invokes the session (never detached: start, nohup or a scheduled task wakes nothing); it wakes the coordinator only on a
   wake line (the setup file's Tick wake rules), a failed tick or after 4 quiet hours; on each watcher wake the coordinator
   reports to the owner (good, wrong with its cause, do) and restarts it with the printed restart line, and on every wake of any
   kind it runs `tick-watch.mjs --status` and restarts a dead watcher, because a wake re-reads the whole session (about 250k
   tokens). The tick runs `node scripts/codex-acp/track-train.mjs --tick` and acts on its lines (Tracks and
   the daily landing, rule 2) and runs the worktree cleanup (Landing a lane, rule 8); once a day it also reads
   `track-train.mjs --measures` and the board (`.planning/TRACKS.md`), because a script decides when a track is ready and the
   measures show whether the track flow saves the heavy hours and tokens it should.
7. A rule found broken is fixed where the behaviour comes from: a line the self tick prints, the brief's opening line
   ("Standard rules: ..." in every brief, standard-brief), or the tool's guard; new rule text only when none of those can
   carry it, because rules the routine never printed changed nothing (seen in the source project: rule 4 stood while the second machine idled; the
   tick never ran the track tick of rule 6; briefs that left out the standard-rules line skipped the light-row and wait rules).
8. Before many jobs may wait, measure what one waiter costs and multiply it, because a waiter that starts small programs every few
   seconds uses up the machine that should run the jobs. Watch every resource that can run out (processor, memory, disk), not only the
   one that ran out last time: the self tick prints HIGH LOAD when the processor is full and the queue is long. Then end wide runs and
   the tickets of ended runs first; starting more comes after.
9. A tool that gets no answer never chooses the dearest way by itself, because a fallback that copies or reruns everything costs more
   than stopping: it asks again, uses the last good answer, or stops and says so. Work sent to another machine counts as started only
   when its first result has been seen.
10. A wake is short: read one report, pass each piece of work to a helper, answer, end the turn; at most 8 steps, because every step
   reads the whole session again (measured in the source project: a coordinator that joined, tested and repaired by itself used 50 steps
   and 9.4M input a wake, 39% of all tokens; with the rules below 6 to 7 steps and 1.0 to 1.4M, 11 to 18%).
   - Joining, review of returned work and the test runs of a release or landing belong to ONE named lead helper; the coordinator gets its verdict.
   - The self tick prints `wake-steps.mjs --line`. ALARM (a median over 8, a wake over 15, usage unknown) is acted on in the same round:
     name what took the steps and move it to a helper. A value that cannot be measured is an alarm, never "fine".
   - A fresh helper with a short brief for a new task; an old helper is continued only for the task it has in its context.
   - Notes to another coordinator go out as one bundled packet per check, marked "Urgency: low" when they can wait: each packet wakes it.
   - Numbered steps are no waiting line: only a named need makes one step wait for another; everything else starts side by side.
   - A tool that finds nothing because old records block it says so and names them; it never prints an empty list as "nothing to do".
11. Free helper places are filled at every wake, on all stages: release work first, then reviews, saved work, builds, plans and checks of files
   nobody else holds (measured in the source project: one to three helpers worked for hours beside 57 open plans, because the search for work
   found nothing and nobody asked why).
   - The self tick prints `helper-load.mjs --line`: helpers at work at the same time in the last 20 minutes, per chat, against the checked plans.
     ALARM = start the first ready plan of each track in the same round, or name what blocks each one. A helper that waits for a run saves its card and ends.
   - Watching is a script's work and costs no tokens. No helper and no AI loop ever watches, counts or waits: the script reads files, and wakes
     the AI once, on a new alarm, a finished piece of work or the agreed hour. The same alarm without a new fact wakes nobody a second time
     (measured: 19 of 39 automatic wakes of a coordinator in five hours read its whole chat again for 4 steps or fewer, 10.3M input).
   - The limit on helpers counts for one chat. With several tracks, each track gets its own lead chat with its own helpers; the coordinator only joins.
   - One writer per file area. A plan whose area or needs are unknown gets a read-only check first, never "nothing to do". The same proposal
     beside a free place in two rounds, with no new helper, is an alarm (both from the Codex half).
   - A gate, hold or list kept in a file carries its date and what opens it. Older than a day it is checked again; it never stays shut by itself.
   - "In progress" in a report means somebody works on it now. A saved card without a working helper is "paused", with the reason.

## Unlimited mode (the owner lifts the phase cap for a time)

Only the owner's word turns it on; the setup file's Unlimited line holds the words, the end time and the least number of busy helpers.
After the end time rule 3's cap returns by itself, and what is open is finished before anything new. It is for an allowance that
would expire unused.

1. Fill at once: when a helper ends, the same turn starts the next ready job, without asking. The order: build a checked plan; check a
   written plan; plan an open row of the work list; research a row nobody has analysed. The self tick prints LOW LOAD under the minimum,
   so the rule does not rest on memory.
2. Running work goes first: a new phase never takes the turn, the folder or a file of one that is nearer to landing.
3. Every phase gets its track before its first commit, on its lane card: the track that owns most of its files, started from that
   track's tip. Phases of one track join in one round and share one check. A new track is made only for work that shares almost no file
   with the existing ones, because each track adds a full check to the one queue; a phase that touches files everywhere is no track, it
   goes last, alone, from the home branch after the tracks have landed.
4. The mode lifts the count of phases, nothing else: plan checks, tests, reviews, the memory and disk floors, spending limits and what
   the owner reserved (deploys, pushes, live data) stay. Heavy checks stay one queue, so more helpers bring more finished code, not
   more landings an hour: join finished phases in bigger rounds, and prefer work with light checks when the queue is long.
5. More helpers must not mean more tests: a plan runs its few own tests, the wide run is done once on the joined code
   (read-contract, Gate economy).
   A full processor caps builders and test runs, never the helpers that only read and write: a fresh reading review of each joined
   round before its landing, the release runbook, the map of owed looks and paid checks, research for the riskiest open question, plan
   checks. Under the minimum start these in the same turn and tell the other sessions to do the same.
6. Helpers stay small: one plan or one area each, a card, a fresh helper past the context limit. Allowance to spare is no reason for waste.

## Landing a lane

1. Cheap checks that can change code come first (coverage, review, missing behaviour); then freeze the inputs and run the
   sweep, the build, the walk and the types, because a late code change voids every expensive check.
2. Tag each check: before landing (the OFF proof, any risk to dev) or before release (live quality runs, checks that need new
   test tools). Land with unproven features OFF and put before-release checks on the release checklist, so a release check
   never holds dev.
3. A landing that touches a package with its own test command runs it, links matching evidence, or records why the package is
   unaffected, because the root sweep never runs those tests.
4. From all-green (lane suites passed on one SHA, plus the review Reviews rule 3 requires, if any: at its ship plan or at the feature's first landing on the home branch, whichever comes first, over the diff that lands) the lane lands within the target time, else the coordinator names
   one blocker: the check, its owner, the time. An expired time needs a new decision. Ready work that waits is the largest
   cost measured.
5. The next queue turn goes to the lane closest to landing (fewest before-landing checks left); the gate does this for heavy
   runs. A lane that fails the same check twice yields its turn, finds the cause (research when fixes keep failing) and comes
   back with a changed approach, so a stuck lane never holds a nearer one.
6. A change to standalone test tooling (app inputs unchanged) lands on its own proofs with no review, unless it changes a gate or
   the self tick (then one review), because it cannot change what users get.
7. After the landing record its ready-to-landed minutes and the weekly percent used on its digest line (landing-time), so the
   speed shows in every report. Speed comparisons count like with like (test rounds per landing, retried groups and their
   minutes), never batches or jobs. At the weekly threshold only the nearest merge continues; the other lanes save by path,
   update their cards and stop.
8. Merged worktrees go by script: the self tick runs a cleanup tool (the source project's `worktree-cleanup.mjs`, not included in this package; one tree per run:
   its tip in its home, a clean tree, on no active card, idle past the cleanup hours, no running job; evidence kept,
   junctions unlinked first, never a recursive delete) and passes on its one line only when it removed something ("CLEANUP
   removed TREE, free disk N GB"); `--dry` is for a person asking why a tree stays, never for the tick. Another session's tree
   needs the owner. Disk space is a shared floor, and a landed lane's folder only duplicates the checkout.
   The starter is `tools/codex-health/self-tick/disk-keeper.mjs` in the tick: under 65 GiB free it runs the tool named in `cleanupTool`
   (`.planning/acp-limits.json`) for up to four folders, then for the old scratch, and names what is kept and why. The coordinator acts on its
   line in the same turn (a helper, in your order for old builds and test media): the owner is told a result, never "the disk is low". A rule
   that says "the tick does X" counts only with a test that finds X in the tick (seen in the source project: this one had no starter).
9. Only the lane holding the landing turn runs the heavy gates (full sweep, the slowest browser-test configs, walk build,
   whole types). Ready lanes behind it keep their cheap checks green and wait, because every landing ahead of them would
   expire heavy evidence anyway.
   A yielding lane withdraws its waiting tickets through the gate (a signal to the waiting gate, which records them as
   withdrawn), never by killing processes, and its workers submit nothing, recovery included, until the turn passes: a
   worker that recovers a vanished job undoes the hold. Before a landing check is queued, the coordinator writes the new
   candidate sha and its remaining checks into the lane card in one commit, because the priority reader ranks only a card
   whose sha matches (a lane queued on a card naming its previous plan, and nine tickets were withdrawn by hand). At a
   landing, the "landed" notice names the next lane; that lane sends its catch-up sha before it queues anything, and the
   other lanes resume queueing only after that sha is on its card, because the gate grants the turn only when the card sha
   equals the branch head (seen in the source project: a catch-up lost its turn to a heavy job queued six seconds earlier).
10. Landing train: a lane whose card names a track as its home lands into that track and reaches the home branch with the
   daily landing (Tracks and the daily landing), the train for tracks. A lane whose home is the home branch still rides a
   train: lanes ready when a turn starts ride on it (at most the train size in ACP-SETUP); the turn holder merges them into
   its branch (their owners resolve any conflict first), runs the gates once and lands them as one merge; a red goes to the
   lane whose paths the failing group reads (sweep-catchup impact), that lane leaves the train, and the others keep the green
   groups, because one gate round per train replaces one round per lane. A pass time is written with the SHA it ran on
   (reviewPassedSha, suitesPassedSha), and counts for that SHA only. A card's LANDED write refreshes suitesPassedAt,
   mergeSha and landedCandidate, because a lane landing twice kept its first landing's values (seen in the source project: observers measured
   2235 minutes from green to merge instead of 276).
11. A red file that passes alone on the same SHA (load red), or fails the same way on the home branch (base red), reruns alone
   and goes on the card; it does not restart the round, because neither red comes from the lane.

## Tracks and the daily landing

A track is a long-lived branch that collects the landed plans of one area. The tracks, their trees, the landing card and its
numbers are in ACP-SETUP; each track's state is on the generated board, `.planning/TRACKS.md`. A lane card without a home
lands on the home branch as before. The commands below are the source project's (`track-land.mjs`, `track-train.mjs`,
`sweep-catchup.mjs --train`); the source project's track tools are not in this package: WHATS-NEW-IN-16.md says which ship and what each enforces, so a project with its own tools
keeps the same steps.

1. A phase lane's card names its home, a track branch. A plan lands into its track by
   `node scripts/codex-acp/track-land.mjs --run LANE SHA` (the test files its changed paths reach, through the gate, with a
   receipt), then `--land LANE SHA` (a --no-ff merge in the track's tree), never into the home branch, because the bounded
   reach costs minutes and the daily landing's full sweep backs it up. A group whose whole run was measured over ten minutes runs only the test files
   that use a changed file themselves; the plan line says how many of its files wait for the landing. The check is for the change, the landing is
   for the whole: never run a full group on a track to be safe, and never skip one at the landing.
   A joined round (several plans in one branch) whose bounded check would reach most groups, and that is next for the landing,
   takes no track check: with its end lists, types, impact and stored copies green it is merged into the landing branch, whose
   full run is its check, and a red is placed with `--blame`. Because the landing runs every group again: one round's check took
   2 h 39 min, and the landing then ran the same groups for two hours (measured). Rounds that are ready together share one landing.
2. Tracks reach the home branch only by the daily landing. The self tick runs `node scripts/codex-acp/track-train.mjs --tick`
   every 30 minutes and acts on its lines, because the script decides when a track is ready and the coordinator only acts:
   - JOIN and NEXT LANDING: `track-train.mjs --start` (the landing branch in the landing tree, the joining tracks merged
     oldest first); `node scripts/codex-acp/landing-carry.mjs --run TIP --part sweep` and `--part beside`, side by side in the
     background (what is proven unchanged since it last passed is carried, the rest runs; from acp.59 the proof is what each
     test file really opened at its last pass; once a week by itself, and before each release with `--full`, everything runs); then the build, the walk and the types; the home branch takes the landing
     branch in the main checkout with `git merge --no-ff`, between gate chains; `track-train.mjs --land-record SHA` with the merge, whose ON lines become the
     owner's notice. The landing's agent tokens get one TOKEN-LEDGER row named after the landing branch.
   - SYNC: `track-train.mjs --sync ID` (the track takes in the home branch: a clean merge or an abort, then its bounded
     check). A SYNC line for a track whose card says ownSession goes to that session by message: the coordinator never
     merges in another session's checkout.
   - HOLD: the named fix (a half-built plan, a red or untested tip, an owner-only step).
   - ALARM: find the stall (a track met the landing rule a day ago and no landing started, or no plan landed into any
     track for the alarm hours).
3. A red on the landing branch: `track-train.mjs --blame FILE` names the track whose change reaches the file; `--drop ID`
   and run again, or the base-red rule (Landing a lane, rule 11). When the home branch is red at the base but FILE passes on
   its tip, `--blame FILE --dev-green RECEIPT` (the gate receipt of that run of FILE, code 0 at the tip) places the red,
   because one red drops one track, never the whole landing.
4. A new request: the reply names its track in one line (the owner may correct it); its todo carries `track: ID`; its worker
   runs in that track's tree. A request for a track another session owns (ACP-SETUP) goes to that session by message. A
   sorted plan still gets its plan check when it is next in its track, because sorting is not a review.
5. Another repository's track rides only with its session's yes (the card's rideYes, the tip sha it agreed to), because that
   session freezes its tree for the landing.

## Catching up with the home

1. Never move a tip while its check runs; collect the changes and take them in once, before the next check. A lane merges its card's home daily (a plan lane takes in its track; a track takes in the home branch by
   `track-train.mjs --sync` after each daily landing), when the home touched files the lane shares, and once more at its
   landing turn before its full gates; check 0 is that the tested HEAD contains the home. A daily merge runs only the cheap
   checks (changed-file types, the lane's own tests), because heavy evidence from a waiting lane expires at the next landing.
   Rules 2 and 3 hold the same for a lane taking in its track and a track taking in the home branch.
2. Framework prose and record-only commits (rule text under `.claude/`, `scripts/framework/`, `scripts/codex-acp/`,
   `.planning/`, the exchange folders) do not expire a lane's test evidence; product and mixed commits do, because rule edits
   move the home branch far more often than code. `track-land.mjs` applies this rule itself: after such a merge it carries
   the passes over, also from a run that stopped half way. A change to the gate tools themselves resets saved passes once, since a
   pass is keyed to the tools that ran it: land such a change between gate chains.
3. Retest by impact: keep the passes of groups that read no incoming or conflicted path (sweep-catchup), rerun the affected
   groups, the build and the types; run the whole sweep when the reach cannot be bounded or the evidence is older than a day.
   A record-only commit on top of the merge (the lane card) keeps the carry. The same holds for a lane's own fix after a
   round with a red: rerun the failed group and the groups that read the fix's paths, the build when an app path changed and
   full types when a typed file changed (code, or a script or JSON file a test imports). A full rerun per catch-up cost hours
   per lane. A conflict in a record of judgments that both sides wrote is
   joined by a script, never by taking one side; a row the script cannot show both sides judged is judged by a person.

## Reviews and evidence

1. Size the process by risk: money, data, shared contracts and rendered output earn the full plan and check; anything else gets
   the shortest plan its builder needs and one check, whose checker writes its own findings into the plan. For the full form:
   one check, one narrow re-check of the fixes, then the coordinator rules. Block only wrong user-visible behaviour, a money,
   data or security risk, or a failed required test, because review rounds delayed merges more than they caught. The narrow
   re-check's brief gives the revision's diff and the findings it answers; it reads code only at the lines the diff cites,
   never the whole plans again, because a re-check told to read five plans cost 251k tokens.
   Small exact fixes a re-check names are applied and read back by the coordinator's diff read, not checked a third time.
2. A new correction plan needs a failed real acceptance check AND a changed approach; otherwise the fix stays on the plan's
   progress card. When records outgrow code over a day (the ratio: ACP-SETUP), cut process first; record commits are
   batched per event (the card, the ledger and the todo in one commit), because the ratio counts commits.
3. The phase verifier maps each requirement to evidence. A feature gets one independent code review, at its ship plan or at the feature's first landing on the home branch, whichever comes first, over
   the diff that lands; a non-feature app-code fix keeps one review; docs-only and small tooling
   changes get none (a gate or self-tick change keeps one, Landing 6); core-output, money, data or security changes keep their extra review, because reviews and helpers were 16% of
   tokens per plan in the source project.
4. Every reported gate carries its command, exit code, counts, log path and first failure verbatim, because summaries hid causes.
5. A failed, refused or guard-stopped heavy run is classified (load, base, lane, tool or memory class) in the turn its exit
   arrives, before the rest of its batch finishes, and the self tick lists it until a later pass of the same label; the same
   inputs are never resubmitted after a second refusal of the same class, because a type-check failure at 08:04 got its
   corrected retry at 08:46, and 27 identical refusals and an 8-round retry loop each cost hours.

## Lane cards and signals

1. The lane card changes at each review or stop (full SHA, scope, next action, evidence path); when review and suites pass it
   records each time with the SHA it passed on, because the landing target starts there. The coordinator owns stale rows
   and, after a landing or a rule change, rechecks every lane: resume it, or name an owner, a next action and a time. Lanes
   sat idle for hours on stale cards. Every time on a card or progress record is read from the event (its commit, receipt
   or log), never written from memory; a forecast says it is one, because hand-written times reversed the order of events.
2. Acceptance, pickup and completion are separate events. An exit 0 or a vanished process is not a pass until the counts or
   the receipt say so.
3. No script output, hook text or signal narrows an owner's order: the order wins and the conflict is reported.
4. A blocker shared by two or more lanes gets one owner, a deadline and a fallback; it is solved once, then each lane rechecks
   its own inputs.
5. The home branch stays green: the author of a new red fixes it at once, else it is the coordinator's next task, never parked
   in a to-do that every lane rediscovers. A control run on the home branch only when a red appears.
6. A lane card is the one identity every tool reads: the tree id the gate tools expect, and the repository, branch and home
   branch for a lane in another repository; its home (a track branch or the home branch), a track card's track and paths,
   and the landing card's numbers (ACP-SETUP). Moving a lane to another track is a card edit. A tool that cannot verify a
   card says so in its output, never falls back quietly (arrival order, an old tip), because an unverifiable card silently
   voids the nearest-lane turn.
7. Advice follows the newest review verdict and explicit holds: a held, failed or paused plan shows its hold, and branches of
   one phase where neither holds the other's tip show as ambiguous, never as a merge or an execute step.
8. When the next step changes, the same edit rewrites every field the change supersedes (state, decision, question, holds);
   a superseded decision stays only as dated history. A lane reopened after a landing moves the earlier candidate's pass,
   review and landing records into its history, so no reader or tool takes them for the new tip. A fresh worker was handed
   "not started, held" beside "executing", and a reopened lane read as green from its earlier landing.

## Owner questions

1. Ask the owner only for production, deploys, pushes, migrations, spend beyond the paid-check rule, credentials, other
   people's data and changes to the live app's admin settings. Free, reversible work on our files or the test account: record
   why and proceed.
2. A question goes in the one question log ACP-SETUP names, under its open heading (an id, the question, the recommendation,
   the deadline, what waits on it), moves only when answered, and is asked the same turn with what continues meanwhile,
   because the timeout and every report read only that heading; a question filed elsewhere goes unseen.
3. A local, reversible question unanswered past the timeout (ACP-SETUP) takes its recommendation, reported. Silence never
   grants an external or irreversible action.
4. Before the owner sleeps or leaves: close what the delegation allows, then send one message with only the owner-only
   decisions of the next hours, each with a recommendation, so no lane waits all night.
5. Plans list their live-test needs (tester data, permissions, remote grants, spend, screen automation) and access is verified
   at plan time, because a missing grant found at the test costs the run.
6. Paid checks: free proof first; one paid run at a time across lanes; the smallest run that proves the point; no automatic
   retry; balances and the request id logged before and after; caps in ACP-SETUP. A paid click in a visible UI runs only on
   the owner's approved run, one quoted action per run.
7. Pricing and billing findings never block a save, merge or landing: they are written down for the billing step.
