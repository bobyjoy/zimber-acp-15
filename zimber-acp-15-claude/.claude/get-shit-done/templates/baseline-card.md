# {PHASE} · {round} baseline card (the owner's go, {date}: "{words}")

<!-- Template (read-contract.md section 9). Written BEFORE the planner by the orchestrator, or a researcher on the
     quality profile; committed by path; its path goes into the planner's and the checker's prompts (plan-phase
     step 7b). File: ${PHASE_DIR}/${PHASE}-NN-BASELINE.md, or one card per phase round. Every number is MEASURED
     in the environment the plans run in, never copied from another container or an older SUMMARY. -->

## Why

{One paragraph: the problem, its evidence (path:line, a SUMMARY, a measured count), what changes.}

## Scope and the split into plans

- In: {item} -> plan {NN}; {item} -> plan {NN}
- Out: {item}, {why}
- Each code plan (a non-.md file outside .planning/ and .claude/) at most 10 files and 3 tasks, one executor
  run; 15+ files never, size waiver or not.
- A feature phase (acp.8, `.claude/get-shit-done/references/feature-phase-shape.md`): at most 3-4 plans, CORE, SURFACES,
  SHIP, each `phase_kind: feature` with up to 6 tasks and 14 files; the full config sweep is one row, run once at the
  phase merge.

## The measured base (this environment, commit {hash}, {date})

<!-- START reuse (acp.12): the executor's START is the last recorded gate round when the base has not moved since it (no
     merge of dev or another lane), plus a re-run of only the configs covering files changed since that round's commit;
     a full START whenever the base moved. Name the reused round here (its SUMMARY or card, its commit). -->

<!-- In a cloud container app runs go with the credential variables unset. Locally, the local setup the digest's
     Now names: .env.local, NODE_USE_ENV_PROXY=1 for the build, the .sb-pat file. -->

| suite | command (output to .deploy-temp/) | files | tests | red (names) |
|---|---|---|---|---|
| {suite} | `{command}` | {N} | {N} | {names, or none} |

## Every truth the plans will register, measured at base

| truth | command | value at base |
|---|---|---|
| {a must_haves truth, short} | `{command}` | {measured} |

## Blast radius

Grep of every literal, constant and key the change touches, across tests and docs:

- Old literals (the lint searches every test file for them; each becomes its delta line's `old: "..."`):
  - `"{literal}"`: {what holds it}
- Pins (TESTS holding an old value; each becomes its delta line's `pins: path:line` and a re-pin step in a
  task, by the keep-the-old-literal method):
  - `{path:line}`: pins {value}
- Sites (docs restating a value; not pins; each edited by a plan or knowingly left):
  - `{path:line}`: {edited in plan NN | left, why}

## Environment check

- {node version; the dev server and Inngest left untouched; credentials as above; network and spend: none unless approved}

## Owner's approval

- {date}: "{the owner's words}"
