# Coordinator rules (GSD-ACP acp.15)

The coordinating session (the one that lands lanes on the home branch and talks to the owner) reads this once per session.
Numbers, paths and tool commands are the project's: `.planning/ACP-SETUP.md`. Each rule gives its reason in one clause.
Source: `CHANGELOG-ACP.md` acp.14 (rows from Codex's acp.14 and why each was adopted, adapted or rejected).

## The day

1. Start fresh at each compaction or once a day: `/gsd:pause-work`, then `/clear` and `/gsd:resume-work`; the digest and the
   progress cards carry the state, because a long context re-reads its own history on every turn.
2. Read verdicts and paths, never raw evidence: inspection, research and long reads go to helpers, because the coordinator's
   context is the most expensive one.
3. Finish started plans first: fewest plans left first, land before starting, no more open phases than the cap (ACP-SETUP),
   one new phase per landing, and plan a phase only when a lane is free to build it, because open work ages while new work
   starts. A phase landed in parts stays open and counts against the cap; its leftover plans are its next lane, ahead of any
   new phase, because leftovers nobody owns keep the count above the cap.
4. Use every machine: light suites at an exact SHA go to the second machine (sweep-plan splits the sets); builds, whole type
   checks and walks stay on the main one; an idle machine is reported with its reason. Keep the antivirus off the work: its
   live scan of the project and lane folders slows every test, build and install, so those folders are excluded by pattern
   (new lanes covered without a new admin step) while download and temp folders stay scanned; measure its CPU before and
   after, and the owner approves the change (an admin setting, folders in ACP-SETUP).
5. Light work (planning, coding, reviews, reading) never waits for memory or the gate, because only heavy runs need them.

## Landing a lane

1. Cheap checks that can change code come first (coverage, review, missing behaviour); then freeze the inputs and run the
   sweep, the build, the walk and the types, because a late code change voids every expensive check.
2. Tag each check: before landing (the OFF proof, any risk to dev) or before release (live quality runs, checks that need new
   test tools). Land with unproven features OFF and put before-release checks on the release checklist, so a release check
   never holds dev.
3. A landing that touches a package with its own test command runs it, links matching evidence, or records why the package is
   unaffected, because the root sweep never runs those tests.
4. From all-green (review and lane suites passed on one SHA) the lane lands within the target time, else the coordinator names
   one blocker: the check, its owner, the time. An expired time needs a new decision. Ready work that waits is the largest
   cost measured.
5. The next queue turn goes to the lane closest to landing (fewest before-landing checks left); the gate does this for heavy
   runs. A lane that fails the same check twice yields its turn, finds the cause (research when fixes keep failing) and comes
   back with a changed approach, so a stuck lane never holds a nearer one.
6. A change to standalone test tooling (app inputs unchanged) lands after one review and its own proofs, because it cannot
   change what users get.
7. After the landing record its ready-to-landed minutes and the weekly percent used on its digest line (landing-time), so the
   speed shows in every report. Speed comparisons count like with like (test rounds per landing, retried groups and their
   minutes), never batches or jobs. At the weekly threshold only the nearest merge continues; the other lanes save by path,
   update their cards and stop.
8. Retire a merged lane's worktree without asking: full ancestry in the home branch, a clean tree, no running job, its evidence
   archived, a node_modules junction removed first (rmdir, never a recursive delete), one tree at a time. Another session's
   tree needs the owner. Disk space is a shared floor.
9. Only the lane holding the landing turn runs the heavy gates (full sweep, the slowest browser-test configs, walk build,
   whole types). Ready lanes behind it keep their cheap checks green and wait, because every landing ahead of them would
   expire heavy evidence anyway.
   A yielding lane withdraws its waiting tickets through the gate (a signal to the waiting gate, which records them as
   withdrawn), never by killing processes, and its workers submit nothing, recovery included, until the turn passes: a
   worker that recovers a vanished job undoes the hold.
10. Landing train: lanes that are ready when a turn starts ride on it (at most the train size in ACP-SETUP). The turn holder
   merges them into its branch (their owners resolve any conflict first), runs the gates once and lands them as one merge. A
   red goes to the lane whose paths the failing group reads (sweep-catchup impact); that lane leaves the train, and the
   others keep the green groups, because one gate round per train replaces one round per lane.
11. A red file that passes alone on the same SHA (load red), or fails the same way on the home branch (base red), reruns alone
   and goes on the card; it does not restart the round, because neither red comes from the lane.

## Catching up with the home branch

1. A lane merges the home branch daily, when the home branch touched files the lane shares, and once more at its landing
   turn before its full gates; check 0 is that the tested HEAD contains the home branch. A daily merge runs only the cheap
   checks (changed-file types, the lane's own tests), because heavy evidence from a waiting lane expires at the next landing.
2. Framework prose and record-only commits (rule text under `.claude/`, `scripts/framework/`, `scripts/codex-acp/`,
   `.planning/`, the exchange folders) do not expire a lane's test evidence; product and mixed commits do, because rule edits
   move the home branch far more often than code. A change to the gate tools themselves resets saved passes once, since a
   pass is keyed to the tools that ran it: land such a change between gate chains.
3. Retest by impact: keep the passes of groups that read no incoming or conflicted path (sweep-catchup), rerun the affected
   groups, the build and the types; run the whole sweep when the reach cannot be bounded or the evidence is older than a day.
   A record-only commit on top of the merge (the lane card) keeps the carry. The same holds for a lane's own fix after a
   round with a red: rerun the failed group and the groups that read the fix's paths, the build when an app path changed and
   full types when a typed file changed (code, or a script or JSON file a test imports). A full rerun per catch-up cost hours
   per lane.

## Reviews and evidence

1. One check, one narrow re-check of the fixes, then the coordinator rules. Block only wrong user-visible behaviour, a money,
   data or security risk, or a failed required test, because review rounds delayed merges more than they caught.
2. A new correction plan needs a failed real acceptance check AND a changed approach; otherwise the fix stays on the plan's
   progress card. When records outgrow code over a day (the ratio: ACP-SETUP), cut process first.
3. The phase verifier maps each requirement to evidence; an extra independent review only for core-output, money, data or
   security changes.
4. Every reported gate carries its command, exit code, counts, log path and first failure verbatim, because summaries hid causes.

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
   branch for a lane in another repository. A tool that cannot verify a card says so in its output, never falls back quietly
   (arrival order, an old tip), because an unverifiable card silently voids the nearest-lane turn.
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
