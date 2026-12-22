# Claude <-> Codex Collaboration Protocol

**Protocol version:** 1.1
**Effective:** 2026-08-01
**Applies from:** the first phase after adoption and every subsequent GSD phase unless superseded by a later protocol file
**Status:** READY_FOR_CLAUDE_ACKNOWLEDGEMENT
**Owner decision:** Claude implements; Codex independently reviews planning and implementation; handoffs travel through the four root collaboration folders.

## 1. Required Folder Topology

All paths are relative to the main project repository root (`<REPO>`):

```text
Claude out/   # Claude publishes completed review packets here; Codex reads only
Codex in/     # mandatory byte-identical receipt of each fully read Claude packet
Codex out/    # Codex publishes reviews and test evidence here; Claude reads only
Claude in/    # mandatory byte-identical receipt of each fully read Codex packet
```

The transfer model is:

```text
Claude develops or revises
        |
        v
Claude out (authoritative Claude handoff)
        |
        v
Codex reads/verifies against live repository
        |
        v
Codex out (authoritative Codex review)
        |
        v
Claude reads, copies unchanged into Claude in, reviews, fixes
        |
        v
Claude out (new revision)
        +------------------------------> repeat until GO
```

Both `in/` folders are mandatory receipt archives. A receiver creates the byte-identical relative-path copy only after reading the authoritative packet completely. Codex always verifies the matching authoritative packet in `Claude out`. Neither agent moves, deletes, or overwrites the other agent's authoritative output.

### Automatic inbox discovery

The repository wires `scripts/check-collaboration-inbox.js` into both agents' lifecycle hooks:

- Claude scans `Codex out/` at `SessionStart` and `UserPromptSubmit`.
- Codex scans `Claude out/` at `SessionStart` and `UserPromptSubmit`.
- A packet remains pending until the receiving agent has read it and copied the unchanged file to the same relative path under its own `in/` folder.
- A hash mismatch between an authoritative packet and its receipt is surfaced as `RECEIPT_MISMATCH`. The receiver must preserve both files, determine which copy changed, and require a new revision if the authoritative output was altered.

These are lifecycle checks, not a claim that either model runs continuously. The user does not need to request folder checks: pending work is injected automatically on the next active session or prompt. When both applications are closed, files can accumulate safely but no AI reasoning occurs until a session resumes.

## 2. Ownership And Write Boundaries

### Claude

- Writes new handoff packets only under `Claude out/`.
- Reads Codex findings from `Codex out/`.
- Copies the fully read Codex packet unchanged to the same relative path under `Claude in/` before preparing a response.
- Implements and fixes product code and GSD plans.
- Does not edit a Codex review in place.

### Codex

- Reads Claude handoffs from `Claude out/` and the referenced live repository state.
- Writes reviews and test evidence only under `Codex out/`.
- Copies the fully read Claude packet unchanged to the same relative path under `Codex in/` before preparing a review.
- Reviews product code but does not fix it unless the user explicitly changes Codex's role for that task.
- Does not edit a Claude handoff in place.

### Shared history rule

- Published packets are immutable records.
- A correction is a new revision file, never an overwrite.
- Copy rather than move when transferring an output into the receiving agent's `in` folder.
- Do not delete resolved findings; close them in a response matrix so the audit trail remains complete.

## 3. Handoff Naming

Use zero-padded phase and review revisions where practical.

### Claude out

```text
Claude out/<phase>/
  <phase>-PLAN-HANDOFF-r01.md
  <phase>-PLAN-RESPONSE-r02.md
  <phase>-IMPLEMENTATION-HANDOFF-r01.md
  <phase>-IMPLEMENTATION-FIX-RESPONSE-r02.md
  evidence/
```

### Codex out

```text
Codex out/<phase>/
  <phase>-CODEX-PLANNING-REVIEW-r01.md
  <phase>-CODEX-PLANNING-REVIEW-r02.md
  <phase>-CODEX-EXECUTION-REVIEW-r01.md
  <phase>-CODEX-EXECUTION-REVIEW-r02.md
  <phase>-CODEX-PLAYWRIGHT-EVIDENCE-r01.md   # only when separate evidence is useful
```

If an existing GSD phase has an established naming convention, keep it, but every packet must still identify phase, kind, revision, commit, previous review, and readiness status.

## 4. Mandatory Handoff Header

Every Claude packet must begin with these fields:

```text
Phase:
Handoff kind: PLAN | PLAN_RESPONSE | IMPLEMENTATION | FIX_RESPONSE
Revision:
Status: READY_FOR_CODEX_PLAN_REVIEW | READY_FOR_CODEX_EXECUTION_REVIEW | READY_FOR_CODEX_RE_REVIEW
Base commit:
Head commit:
Branch:
Previous Codex review:
Plans/files in scope:
Known unrelated dirty files:
Migrations created:
Migrations applied: yes/no
Paid provider calls executed: yes/no
```

The packet must then contain:

1. scope and requirements addressed;
2. exact files/commits to review;
3. response matrix for every prior P0/P1 finding;
4. commands/tests run and unedited results or durable evidence paths;
5. known limitations, deferrals, failures, and manual steps;
6. explicit statement that the packet is complete and ready.

A summary without the referenced plan/code/evidence is not a ready packet.

## 5. Gate A - Codex Planning Review

Claude publishes the complete GSD phase plan before implementation. Codex independently reads the whole packet and inspects the relevant live code rather than accepting the handoff summary as proof.

Codex checks at minimum:

- traceability to user decisions, requirements, non-goals, and prior approved architecture;
- current-pipeline compatibility and exact feature-off behavior;
- data model, migrations, identity, cardinality, reorder, clone, deletion, and staleness;
- state machines, approval semantics, concurrency, retries, idempotency, and billing;
- provider capability/payload contracts and fail-closed behavior;
- security, ownership, external-data boundaries, and destructive-operation risk;
- UI reachability, the project.s UI invariants, accessibility, responsive behavior, and error states;
- plan size, dependencies, phase split, rollback, observability, and acceptance tests;
- testability without unauthorized migrations, production mutations, or paid calls.

Codex writes a planning review with:

- `GO`, `NO-GO`, or an explicitly limited verdict such as `GO TO PLANNING / NO-GO TO IMPLEMENTATION`;
- P0 blockers and P1 required corrections, each with evidence and exact required changes;
- P2/follow-up items when appropriate;
- required tests and the contents of the next re-review packet.

Claude must not begin implementation while the current planning verdict is NO-GO to implementation.

## 6. Planning Re-Review Loop

1. Claude reads the newest Codex planning review from `Codex out/`.
2. Claude copies it unchanged to the same relative path under `Claude in/` after reading it completely.
3. Claude revises the plan and builds a finding-by-finding response matrix.
4. Claude publishes a new immutable revision in `Claude out/`.
5. Codex reviews the deltas and rechecks every regression-sensitive unchanged contract.
6. Repeat until planning receives GO to implementation.

Silence, partial acknowledgement, or prose saying "addressed" without exact plan/code evidence does not close a finding.

## 7. Gate B - Codex Implementation Review

After implementation, Claude publishes an implementation handoff referencing the approved plan and exact commits. Codex verifies the actual repository, not only the claimed changed-file list.

Codex checks at minimum:

- every approved requirement and P0/P1 correction is implemented;
- implementation matches the approved plan or explicitly documents and justifies deviations;
- no unrelated code or active milestone work was overwritten;
- disabled/default paths preserve the required legacy behavior;
- migrations, enum changes, RLS, indexes, clone/reorder/delete, and deployment order are safe;
- async work is replay-safe, race-safe, idempotent, and charged exactly once;
- errors fail in the specified direction and leave recoverable durable state;
- UI controls are reachable, truthful, persistent after refresh, and server-enforced;
- logs/provenance/costs do not expose secrets or claim actions that did not happen;
- tests exercise contracts rather than only implementation details.

Codex records exact file/line evidence, commands run, results, and any environment limitation in an execution review under `Codex out/`.

## 8. Test And Playwright Policy

Codex runs verification proportionate to risk, including as applicable:

- focused TypeScript, lint, build, unit, integration, schema, and migration-static checks;
- existing repository regression suites;
- mocked provider and duplicate-event/replay tests;
- Playwright for material user workflows, browser persistence, validation, loading/error states, console errors, and network failures;
- visual inspection/screenshots for important layout behavior and relevant viewport sizes.

Rules:

- No paid provider call without explicit user approval for the stated maximum spend.
- No migration application without explicit user approval.
- No production mutation or external publication during review.
- Prefer mocks/fixtures for provider tests; live probes require a separate acknowledged spend gate.
- If the local app, database, auth, or fixture cannot support a Playwright scenario, record the exact blocker and remaining manual test. Never report an unexecuted test as passing.
- Codex may run tests and temporary diagnostics but does not change production code during an independent review unless separately authorized.

## 9. Implementation Fix/Re-Review Loop

1. Claude reads the latest execution review completely, then copies it unchanged to the same relative path under `Claude in/`.
2. Claude fixes every required P0/P1 item and adds regression tests.
3. Claude publishes a new fix-response packet and commit in `Claude out/`.
4. Codex verifies each finding against the actual diff and reruns focused plus regression tests.
5. Codex publishes a new execution-review revision.
6. Repeat until GO to ship.

A fix review verifies both the changed lines and any contract the change could regress. It is not limited to checking that a requested string appears in the code.

## 10. Severity And Verdict Semantics

- **P0:** correctness, data integrity, security, unauthorized spend, pipeline breakage, unrecoverable state, or a core requirement that is absent/unreachable. Blocks progress at the applicable gate.
- **P1:** important behavior, durability, test, UX, rollout, or maintainability defect required before the applicable gate passes.
- **P2:** non-blocking improvement or explicitly accepted follow-up with an owner/phase.
- **GO to planning:** decomposition may proceed using the approved review constraints.
- **GO to implementation:** the plan is executable and has no unresolved P0/P1 planning blockers.
- **GO to ship:** implementation and required verification have no unresolved P0/P1 release blockers.
- **NO-GO:** Claude must revise/fix and publish a new packet.

## 11. Repository And Pipeline Guardrails

- Preserve all existing user/agent dirty work unrelated to the active review.
- Follow `AGENTS.md`, `CLAUDE.md`, phase handoffs, and current GSD constraints.
- Do not silently modify the current pipeline to deliver a supplementary feature.
- Feature-off behavior must satisfy the exact covenant approved for the phase.
- Supplementary planning/asset stages must not alter downstream media behavior unless their steering/gate controls are explicitly enabled.
- Do not commit, push, apply migrations, spend provider credits, or deploy unless the user has authorized that action.
- Review files are evidence; product code and plan fixes remain Claude's responsibility in this workflow.

## 12. Phase Completion

A phase is complete only when:

1. planning received GO to implementation;
2. implementation was shipped to `Claude out/` with exact commit/evidence;
3. Codex completed code and required runtime/UI review;
4. all P0/P1 findings are resolved or the user explicitly accepts a documented exception;
5. Codex issued GO to ship;
6. remaining P2 work is recorded in the intended future phase.

## 13. Immediate Claude Action Required

Claude must:

1. read this complete protocol;
2. create/use `Claude in`, `Claude out`, `Codex in`, and `Codex out` at the repository root with the meanings above;
3. after reading it completely, copy this protocol unchanged to the same relative path in `Claude in/`;
4. publish `Claude out/000-COLLABORATION-PROTOCOL-ACK-v1.md` containing:
   - accepted protocol version;
   - exact absolute paths Claude will use;
   - confirmation that published packets are immutable/revisioned;
   - confirmation that implementation waits for the applicable Codex planning GO;
   - confirmation that migrations and paid calls require explicit user approval;
5. use this protocol for the next planning handoff.

Claude must also confirm that its `SessionStart` and `UserPromptSubmit` inbox checks are active. Codex hooks require one-time trust after a hook definition changes; use Codex `/hooks` to review and trust the project hook when prompted.

Until the acknowledgement appears in `Claude out/`, the transport protocol is not considered mutually confirmed.
