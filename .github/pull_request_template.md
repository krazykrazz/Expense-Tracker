## What and why

<!-- What changes for the user or the codebase, and why. Link the issue or spec item. -->

## Release note

<!-- A change users can notice: add `.changes/<name>.json` (see .changes/README.md), e.g.
     { "type": "fixed", "summary": "Recording a statement without a PDF works on a new billing cycle" }
     Nothing users would notice (refactor, tests, CI, docs): add the `no-changelog` label instead. -->

- [ ] Change file added, or labelled `no-changelog`

## Plan slice

<!-- The specs/architecture-modernization/spec.md item this PR implements (e.g. P1-E billingCycleController),
     or "Not a plan slice" (feature, fix, release, dependency update). For a non-slice PR, delete the gate below. -->

## Slice Quality Gate

<!-- One line of evidence per step; N/A only with a reason. Gate definitions: the spec's "Slice Quality Gate". -->

- [ ] **G1 Scope and baseline:** touched files and their siblings read in full; characterization tests added first where coverage was thin; baseline recorded below.
- [ ] **G2 Implement:** only this slice; anything else found is listed under "Found, not fixed".
- [ ] **G3 Self-audit:** `expense-tracker-audit` checklist run over the diff, including the code standard and the public-grade check.
- [ ] **G4 Optimize:** no regression against the baseline; dead code deleted; `npm run arch:tighten` run and `arch-budget.json` committed if counts dropped; ESLint `--max-warnings` lowered if warnings dropped.
- [ ] **G5 Review:** code-review agent (and security-review where needed); High and Medium findings fixed after checking them against the source.
- [ ] **G6 Verify:** commands and results below; UI changes checked on a production build in both themes at 375 / ~800 / 1280 px and keyboard-only; after opening, CI green and every review comment and CodeQL result answered.
- [ ] **G7 Record:** spec Progress Tracking and Slice Log updated; new bug patterns added to the audit skill.

| Measure                                                                            | Before | After |
| ---------------------------------------------------------------------------------- | ------ | ----- |
| <!-- e.g. backend.controllerMessageMatches, p95 latency, bundle kB, re-renders --> |        |       |

**Verification:**

<!-- Commands run and their results. -->

**Review findings:**

<!-- Fixed / accepted (with a reason) / logged (with a destination). -->

**Found, not fixed:**

<!-- Item → destination (spec item ID or docs/TECH-DEBT.md), or "None". -->
