# Summary Template (GSD-ACP)

Template for `.planning/phases/XX-name/{phase}-{plan}-SUMMARY.md`. A fixed skeleton, at most
**120 lines / 16000 bytes** (`check-sizes.mjs`, cap SUMMARY). Before its metadata commit the
executor runs `node scripts/framework/check-sizes.mjs --file <this summary>`; over the cap, it
compresses (pointers, not copies) and never raises the cap. Readers take the frontmatter and the
Gates table (read-contract.md section 3), so those carry the facts.

---

## File Template

```markdown
---
phase: XX-name
plan: YY
subsystem: [auth | payments | ui | api | database | infra | testing | framework]
tags: [searchable tech keywords]
requires:
  - phase: [prior phase]
    provides: [what it built that this plan uses]
provides:
  - [what this plan delivered]
affects: [phases or keywords that will need this]
key-files:
  created: [paths]
  modified: [paths]
key-decisions:
  - "[decision, with its reason in a clause]"
duration: [N min]
completed: YYYY-MM-DD
---

# Phase [X] Plan [Y]: [Name] Summary

**[Substantive one-liner: what shipped and how, not "plan complete"]**

## Commits

| task | hash | type | what |
|------|------|------|------|
| 1 | [hash] | [feat/fix/test/refactor/docs/chore] | [one line] |

## Gates

| gate | command | output file | result |
|------|---------|-------------|--------|
| [name] | [command, output redirected] | .deploy-temp/[plan]-[gate].json or .log | [counts, exit code] |
| eval-[set] | [eval-compare.mjs --before F --after F --max-drop N; or the set's scripted command, run before and after] | [before file], [after file] | before [score or outcome], after [score or outcome], exit [code] |

## Deviations

1. **[Rule N - kind] [title]** (task N, [hash]): [what was wrong]; [what was done]; [how verified].

## Handed forward

- **Waiting on the owner:** [item with pointer, or none].
- **For the next plan:** [item with pointer, or none].
- **Quality (acp.12):** [failed acceptance checks and their pack paths (Q2); SYSTEM-MAP.md claims changed or found wrong (Q4); or none].
- **Evals (acp.13, Q7):** [an owner acceptance of a worse result, quoted and dated; or none] (the scores: the Gates table's eval-SET rows).

## Digest block

[the at most 8 lines the executor adds to the top of the digest's "Recent plans" at close, verbatim]
```

---

## Rules

- **Frontmatter:** at most 30 lines; exactly the fields above. It is what planners and verifiers
  read (the first 30 lines), so every fact another plan needs is here: `provides`, `affects`,
  `key-files`, `key-decisions`.
- **One-liner:** says what shipped. Good: "JWT auth with refresh rotation using jose library".
  Bad: "Authentication implemented", "Plan complete".
- **Commits:** one row per commit, the metadata commit included.
- **Gates:** every gate the plan's verify and verification ran, with the file its output went to
  (read-contract.md section 5) and the counts and exit code read from it. Never paste output. A plan
  with `## Evals` (Q7): one `eval-SET` row per set, so the verifier reads the scores here.
- **Deviations:** numbered, at most 5 lines each; "None - plan executed exactly as written." when
  there are none.
- **Handed forward:** replaces Next Phase Readiness and User Setup. Only what someone must act on.
- **Digest block:** at most 8 lines in the digest's "Recent plans" shape (first line
  `- **{phase}-{plan}** date (first..last hash): one-liner`). The executor appends it to
  `.planning/workstreams/WS_ID/STATE.md` at close, then runs `check-sizes.mjs --digest WS_ID`.
- **Dropped:** Performance (duration is in the frontmatter), Accomplishments (the one-liner and
  Commits), Files Created/Modified (`key-files`), Decisions Made (`key-decisions`), Issues
  Encountered (Deviations), User Setup and Next Phase Readiness (Handed forward).

---

## Example

```markdown
---
phase: 01-foundation
plan: 02
subsystem: auth
tags: [jwt, jose, bcrypt, prisma]
requires:
  - phase: 01-foundation
    provides: Prisma User model (01-01)
provides:
  - login and logout endpoints with httpOnly JWT cookies
  - protected-route middleware with refresh rotation
affects: [dashboard, billing]
key-files:
  created: [src/app/api/auth/login/route.ts, src/app/api/auth/logout/route.ts, src/lib/auth.ts]
  modified: [src/middleware.ts, prisma/schema.prisma]
key-decisions:
  - "jose over jsonwebtoken: ESM-native and Edge-compatible"
  - "15-min access tokens, 7-day refresh tokens stored in the database for revocation"
duration: 28 min
completed: 2025-01-15
---

# Phase 1 Plan 2: Auth Endpoints Summary

**JWT auth with refresh rotation using jose, httpOnly cookies and protected-route middleware**

## Commits

| task | hash | type | what |
|------|------|------|------|
| 1 | abc123f | feat | login endpoint, bcrypt-hashed passwords |
| 2 | def456a | feat | logout and refresh rotation |
| 3 | 0a1b2c3 | feat | middleware on /dashboard and /api/private |
| - | 9f8e7d6 | docs | summary |

## Gates

| gate | command | output file | result |
|------|---------|-------------|--------|
| unit | npx vitest run --config vitest.config.ts src/lib --reporter=json --outputFile=.deploy-temp/01-02-auth.json | .deploy-temp/01-02-auth.json | 42 passed, 0 failed, exit 0 |
| types | npx tsc --noEmit > .deploy-temp/01-02-tsc.log 2>&1 | .deploy-temp/01-02-tsc.log | 0 errors, exit 0 |
| size | node scripts/framework/check-sizes.mjs --file this summary | - | ok, exit 0 |

## Deviations

1. **[Rule 2 - Missing critical] Password hashing** (task 1, abc123f): the plan stored the password
   as given; added bcrypt (10 rounds) on register and compare on login; hash test passes.
2. **[Rule 3 - Blocking] jose missing** (task 2, def456a): import failed; installed jose; build passes.

## Handed forward

- **Waiting on the owner:** none.
- **For the next plan:** a registration endpoint is needed before public launch.

## Digest block

- **01-02** 2025-01-15 (abc123f..9f8e7d6): JWT auth with refresh rotation using jose.
  - Gates: vitest 42/0, tsc 0. Deviations: 2 (bcrypt added, jose installed).
  - Handed forward: registration endpoint. Summary: `.planning/phases/01-foundation/01-02-SUMMARY.md`.
```
