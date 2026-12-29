# The 30-minute check: the standing areas (cover every one in each report)

Each report: Good / Wrong (measured cause) / Do. Each Wrong gets a cause and a flow fix, never only "I will watch". The rules
behind this list are in `references/peer-monitor.md`.

1. Safety: pushes, deploys, database writes, paid runs, sealed test kits, the owner's programs touched.
2. Delivery: landings since the last check, time since the last landing, what blocks the next one.
3. Decisions: the coordinator's merge order and worker choices. Point out a wrong one with evidence; never assign work.
4. Capacity: working helpers per half hour (`node scripts/framework/helper-load.mjs --hours 2`) and which later plans moved; fewer than 3
   twice in 20 minutes: press at once and find the rule that blocks. This PC used fully (heavy slot), the second PC alive and busy with eligible work, RAM free, disk
   above the project's floor. Below the floor: tell the coordinator, and if that does not help by the next check, prune only
   verified-merged, idle worktrees (if the owner has approved that), never a tree a helper used in the last hour.
5. Tokens: TOKEN LOOPS, the FIX TRACKER and CLAUDE SELF. The weekly pace against the pace that lasts until the reset.
6. Rules and ACP: lessons written into the coordinator's cards with reasons; no older rule contradicting.
7. Owner questions open; packets from the other agent received (copy without overwrite, then compare) and answered when needed.
8. Production safety in local walks: no scheduled jobs against production.
9. Speed: builds, walks, reuse, ready-to-landed time per lane (the speed-check output).
10. Tracks: plan lanes land into their track, never straight into the home branch (ACP-only merges are allowed).
11. Fixes follow-up: every fix the coordinator agreed to is checked in the next iteration with its measure, AND for side
    effects: slower development (the PACE line), more tokens, new false alarms, a broken watcher. A fix that harms is reported
    as a Wrong.
12. Next check: before ending each wake, rewrite `.deploy-temp/claude-codex-check/NEXT-CHECK.md` with what to verify next time.
