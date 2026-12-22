# Model Profiles

Model profiles control which Claude model each GSD agent uses. This allows balancing quality vs token spend.

## Profile Definitions

| Agent | `quality` | `balanced` | `budget` |
|-------|-----------|------------|----------|
| gsd-planner | opus | opus | sonnet |
| gsd-roadmapper | opus | sonnet | sonnet |
| gsd-executor | opus | sonnet | sonnet |
| gsd-phase-researcher | opus | sonnet | haiku |
| gsd-project-researcher | opus | sonnet | haiku |
| gsd-research-synthesizer | sonnet | sonnet | haiku |
| gsd-debugger | opus | sonnet | sonnet |
| gsd-codebase-mapper | sonnet | haiku | haiku |
| gsd-verifier | opus | sonnet | haiku |
| gsd-plan-checker | opus | sonnet | haiku |
| gsd-integration-checker | sonnet | sonnet | haiku |

## Profile Philosophy

**quality** - Maximum reasoning power
- Opus for all decision-making agents, for phase verification (gsd-verifier) and plan checking (gsd-plan-checker)
- Sonnet for the other read-only checkers
- Use when: quota available, critical architecture work

**balanced** (default) - Smart allocation
- Opus only for planning (where architecture decisions happen)
- Sonnet for execution and research (follows explicit instructions)
- Sonnet for verification (needs reasoning, not just pattern matching)
- Use when: normal development, good balance of quality and cost

**budget** - Minimal Opus usage
- Sonnet for anything that writes code
- Haiku for research and verification
- Use when: conserving quota, high-volume work, less critical phases

## This project's split 

(decision details omitted).

- **Always the newest generation**: the rule names no fixed version. The words opus and sonnet mean the newest one the installed Claude Code knows, so an old
  program or a session opened before an update still runs the old model: read the model line of its transcript, never assume. A helper
  of the same family as its chat gets the chat's exact version (docs sub-agents.md): a chat on an older Opus starts only helpers on that older version
  until the owner switches the chat with /model opus. A
  worker on another PC gets the full model name.
- **Sonnet executes, and only executes:** gsd-executor and its continuations, mergers, and gate-only or sweep runners.
- **Opus does everything else:** gsd-planner, gsd-plan-checker, gsd-verifier, the researchers, gsd-debugger,
  gsd-integration-checker, gsd-research-synthesizer, gsd-codebase-mapper, fact-sheet scouts, and any review, diagnosis or
  analysis agent. There is no Sonnet planner, small phase or not. Fable is used only to write model-facing text (below).
- **FFmpeg and render work runs on Opus as a whole** : any plan touching FFmpeg or the render
  tooling runs on Opus, executor included.
- The model is passed on every spawn; an omitted model inherits the session's.
- **Model-facing text is written by the newest Opus at least, never Sonnet** ((decision details omitted)).
  This covers Admin prompt rows, the planning agent, chat, MCP, agent and pipeline texts, and KB prose a model reads. A complicated or
  problematic text (failed tests, or two or more revision rounds) is written by Fable 5.2 (`fable`), or Opus if Fable is
  unavailable: the one GSD use of Fable. The words go into the plan verbatim, or an Opus or Fable pass writes them before any
  paid check measures them; a Sonnet executor copies them and builds only the plumbing.
- History: acp.11 (2026-12-05) added the model-facing text rule above. acp.10 (2026-12-05) applied the first rule above: gsd-verifier and gsd-plan-checker back to Opus, the Sonnet
  small-phase planner (acp.7 rule 4, a trial) ended, the quality column's sonnet rows on Opus.
  acp.7 (2026-10-16) had set "Sonnet 5.5 executes, verifies and checks plans"  and added the Sonnet
  small-phase planner with a fact sheet; before that this section said Opus executes, verifies
  and checks; until 2026-09-26 the coordinator overrode the planner to Fable ("Fable plans, Opus executes");
  acp.3 as first committed left the checker on the column's sonnet; the owner corrected it the same day;
  12-08 moved the column rows (here, plan-phase.md and verify-work.md) to opus.

## Resolution Logic

Orchestrators resolve model before spawning:

```
1. Read .planning/config.json
2. Get model_profile (default: "balanced")
3. Look up agent in table above
4. Pass model parameter to Task call
```

## Switching Profiles

Runtime: `/gsd:set-profile <profile>`

Per-project default: Set in `.planning/config.json`:
```json
{
  "model_profile": "balanced"
}
```

## Design Rationale

**Why Opus for gsd-planner?**
Planning involves architecture decisions, goal decomposition, and task design. This is where model quality has the highest impact.

**Why Sonnet for gsd-executor?**
Executors follow explicit PLAN.md instructions. The plan already contains the reasoning; execution is implementation.

**Why Sonnet (not Haiku) for verifiers in balanced?**
Verification requires goal-backward reasoning - checking if code *delivers* what the phase promised, not just pattern matching. Sonnet handles this well; Haiku may miss subtle gaps.

**Why Haiku for gsd-codebase-mapper?**
Read-only exploration and pattern extraction. No reasoning required, just structured output from file contents.
