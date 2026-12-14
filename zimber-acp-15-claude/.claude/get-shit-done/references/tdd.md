<overview>
TDD is about design quality, not coverage metrics: the red-green-refactor cycle forces thinking about behavior before implementation.
**Principle:** If you can describe the behavior as `expect(fn(input)).toBe(output)` before writing `fn`, TDD improves the result.
TDD work is heavier than standard tasks (2-3 execution cycles, each with reads, test runs and debugging), so a TDD feature gets a dedicated plan.
</overview>

<when_to_use_tdd>
**TDD candidates (create a TDD plan):** business logic with defined inputs/outputs; API endpoints with request/response
contracts; data transformations, parsing, formatting; validation rules and constraints; algorithms with testable behavior;
state machines and workflows; utility functions with clear specifications.

**Skip TDD (use standard plan with `type="auto"` tasks):** UI layout, styling, visual components; configuration changes;
glue code connecting existing components; one-off scripts and migrations; simple CRUD with no business logic;
exploratory prototyping.

**Heuristic:** Can you write `expect(fn(input)).toBe(output)` before writing `fn`?
→ Yes: Create a TDD plan
→ No: Use standard plan, add tests after if needed
</when_to_use_tdd>

<tdd_plan_structure>
Each TDD plan implements **one feature** through the full RED-GREEN-REFACTOR cycle.

```markdown
---
phase: XX-name
plan: NN
type: tdd
---

<objective>
[What feature and why]
Purpose: [Design benefit of TDD for this feature]
Output: [Working, tested feature]
</objective>

<context>
@.planning/PROJECT.md
@relevant/source/files.ts
</context>

<feature>
  <name>[Feature name]</name>
  <files>[source file, test file]</files>
  <behavior>
    [Expected behavior in testable terms]
    Cases: input → expected output
  </behavior>
  <implementation>[How to implement once tests pass]</implementation>
</feature>

<verification>
[Test command that proves feature works, with --config and --outputFile]
</verification>

<success_criteria>
- Failing test written and committed
- Implementation passes test
- Refactor complete (if needed)
- All 2-3 commits present
</success_criteria>

<output>
After completion, create SUMMARY.md: RED (the test, why it failed), GREEN (what made it pass), REFACTOR (if any), the commits.
</output>
```

**One feature per TDD plan.** If features are trivial enough to batch, they're trivial enough to skip TDD. A TDD plan
targets about 40 percent context (the cycle's back-and-forth is heavier than linear execution).
</tdd_plan_structure>

<execution_flow>
## Red-Green-Refactor Cycle

**RED - Write failing test:**
1. Create test file following project conventions
2. Write test describing expected behavior (from `<behavior>` element)
3. Run test - it MUST fail
4. If test passes: feature exists or test is wrong. Investigate.
5. Commit: `test({phase}-{plan}): add failing test for [feature]`

**GREEN - Implement to pass:**
1. Write minimal code to make test pass
2. No cleverness, no optimization - just make it work
3. Run test - it MUST pass
4. Commit: `feat({phase}-{plan}): implement [feature]`

**REFACTOR (if needed):**
1. Clean up implementation if obvious improvements exist
2. Run tests - MUST still pass
3. Only commit if changes made: `refactor({phase}-{plan}): clean up [feature]`

**Result:** Each TDD plan produces 2-3 atomic commits, `{type}({phase}-{plan}): {description}`, by pathspec.

**Running tests here** (read-contract.md section 5): vitest is configured; run it with `--config` and
`--reporter=json --outputFile=.deploy-temp/PLAN-SUITE.json`, counts by grep. `npx vitest run <path>` without
`--config` finds no tests and exits green: a RED check run that way proves nothing.
</execution_flow>

<error_handling>
- **Test doesn't fail in RED phase:** the feature may exist or the test is wrong; investigate and fix before proceeding.
- **Test doesn't pass in GREEN phase:** debug the implementation; don't skip to refactor; iterate until green.
- **Tests fail in REFACTOR phase:** undo the refactor; refactor in smaller steps.
- **Unrelated tests break:** stop and investigate (a coupling issue); fix before proceeding.
</error_handling>
