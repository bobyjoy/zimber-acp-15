# Coordinator rules (GSD-ACP acp.14)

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
   starts.
4. Use every machine: light suites at an exact SHA go to the second machine (sweep-plan splits the sets); builds, whole type
   checks and walks stay on the main one; an idle machine is reported with its reason.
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
   speed shows in every report. At the weekly threshold only the nearest merge continues; the other lanes save by path,
   update their cards and stop.
8. Retire a merged lane's worktree without asking: full ancestry in the home branch, a clean tree, no running job, its evidence
   archived, a node_modules junction removed first (rmdir, never a recursive delete), one tree at a time. Another session's
   tree needs the owner. Disk space is a shared floor.

## Catching up with the home branch

1. A lane merges the home branch daily, before its full gates, and when the home branch touched files the lane shares; check
   0 is that the tested HEAD contains the home branch.
2. Framework-only and record-only commits (`.claude/`, `scripts/framework/`, `.planning/`) do not expire a lane's test
   evidence; product and mixed commits do, because rule edits move the home branch far more often than code.
3. Retest by impact: keep the passes of groups that read no incoming or conflicted path (sweep-catchup), rerun the affected
   groups, the build and the types; run the whole sweep when the reach cannot be bounded or the evidence is older than a day.
   A full rerun per catch-up cost hours per lane.

## Reviews and evidence

1. One check, one narrow re-check of the fixes, then the coordinator rules. Block only wrong user-visible behaviour, a money,
   data or security risk, or a failed required test, because review rounds delayed merges more than they caught.
2. A new correction plan needs a failed real acceptance check AND a changed approach; otherwise the fix stays on the plan's
   progress card. When records outgrow code over a day (the ratio: ACP-SETUP), cut process first.
3. The phase verifier maps each requirement to evidence; an extra independent review only for core-output, money, data or
   security changes.
4. Every reported gate carries its command, exit code, counts, log path and first failure verbatim, because summaries hid causes.

## Lane cards and signals

1. The lane card changes at each review or stop (full SHA, scope, next action, evidence path). The coordinator owns stale rows
   and, after a landing or a rule change, rechecks every lane: resume it, or name an owner, a next action and a time. Lanes
   sat idle for hours on stale cards.
2. Acceptance, pickup and completion are separate events. An exit 0 or a vanished process is not a pass until the counts or
   the receipt say so.
3. No script output, hook text or signal narrows an owner's order: the order wins and the conflict is reported.
4. A blocker shared by two or more lanes gets one owner, a deadline and a fallback; it is solved once, then each lane rechecks
   its own inputs.
5. The home branch stays green: the author of a new red fixes it at once, else it is the coordinator's next task, never parked
   in a to-do that every lane rediscovers. A control run on the home branch only when a red appears.

## Owner questions

1. Ask the owner only for production, deploys, pushes, migrations, spend beyond the paid-check rule, credentials, other
   people's data and changes to the live app's admin settings. Free, reversible work on our files or the test account: record
   why and proceed.
2. A question goes in one log (the digest's `## Owner decisions open`: an id, the question, the recommendation, the deadline)
   and is asked the same turn with what continues meanwhile; a question only on a card goes unseen.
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
