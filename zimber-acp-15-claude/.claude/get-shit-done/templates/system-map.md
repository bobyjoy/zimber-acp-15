# System map template (GSD-ACP acp.12, quality-rules Q4)

<!-- The project file .planning/SYSTEM-MAP.md: how the parts combine into what the user gets. One section per flow (one thing
     the user gets). Every claim carries path:line and the date it was verified against the code; the code wins: a claim found
     wrong is fixed here with the code's lines, never the code to match the map. A fact sheet cites the section a phase
     touches by its heading (or says none exists yet); a plan that adds a step, a consumer or an override, or changes an
     order, updates that section in the same plan, and one that relies on a flow with no section writes it for the steps it
     reads. Read by heading (grep -n "^## "), then a line range; never whole. -->

# System map

Built at {commit} on {YYYY-MM-DD}. The code wins over this map.

## {Flow: what the user gets, e.g. "the order confirmation the customer receives"}

Starts from: {a user action, a schedule, a webhook} ({path:line}, verified {YYYY-MM-DD})

| step | what it does | output | read by | path:line | verified |
|------|--------------|--------|---------|-----------|----------|
| 1 | {one line} | {what it produces, where it is stored} | {step N, or the user} | {path:line} | {YYYY-MM-DD} |

Which output wins (two steps touching the same thing):
- {the thing}: {step X's value replaces step Y's when Z} ({path:line}, verified {YYYY-MM-DD})

What the user finally gets: {the screen, file or message} from step {N} ({path:line}, verified {YYYY-MM-DD})
