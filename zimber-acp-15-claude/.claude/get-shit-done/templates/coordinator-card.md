# Coordinator card

<!-- GSD-ACP acp.33. Written by the coordinator once a day at a quiet point (and at about 300k tokens or a compaction) to
COORDINATOR-CARD.md beside the home digest, before /gsd:pause-work and /clear. The fresh session reads it with the digest and
nothing older. At most 60 lines; pointers, not output; the owner's words verbatim. -->

Written: {ISO time}, session {id or name}, context at writing {tokens}

## Running agents
- {agent id}: {task}; card {path}; context {tokens}; last write {time}

## Tracks and lanes
- {track or lane}: {state}; receipt {path or none}; next {step}

## Open owner questions (verbatim)
- {the owner's words or the question as asked, with the date}

## Today's approvals (verbatim)
- {the owner's yes or order, in their words, with the time}

## Owed
- {ledger rows, messages, todos not yet written}

## Next steps, in order
1. {step}

## Watchers
- Restart line: {the exact line tick-watch.mjs printed}
- State: .deploy-temp/tick-watch/{name}.json (log beside it, .log); check with tick-watch.mjs --status --state FILE
