# Failure evidence pack template (GSD-ACP acp.12, quality-rules Q2)

<!-- When an acceptance check fails, whoever ran it copies this to
     .planning/evidence/<YYYY-MM-DD>-<plan-id>-<criterion-slug>/README.md before the hand-back, puts the files it names in the
     same directory, commits both by path, and appends one row to .planning/FAILURES.md (templates/failures-register.md).
     A file over about 5 MB stays where it is: name its path, size and sha256 here. Never a secret, a key or personal data.
     The next plan lists this directory in follows_failure: and builds its diagnosis from it. Every line is filled; "none" is
     an answer. Paths are relative to the repository root. -->

# {plan-id} {criterion}: FAILED {YYYY-MM-DD}

## The criterion
- Line: {the plan's success-criteria line, verbatim (its User sees: line)}
- Measured: {the score or verdict, e.g. "1 of 3 passed"}; judged by {person, script or reviewer}

## What the user saw
- {file in this directory, or path + size + sha256}: {what it shows, one line; what is wrong in it, labelled}

## The exact inputs sent
- {request bodies, parameters, texts, configuration, record ids, versions: files here (inputs/), or a log path:line}

## The outputs received
- {responses, statuses, run or request ids, output files (outputs/)}

## The approach tried
- Approach: {the mechanism, the same words as FAILURES.md's approach column}
- Plan: {path of the PLAN.md}; commits: {hashes}

## Diagnosis
- Cause: {named, with the evidence above that shows it}, or "not yet: {who diagnoses, by when}"
- Cheapest reproduction: {command or file; its cost}; shows the fix works: {yes, run id or file | not yet}
