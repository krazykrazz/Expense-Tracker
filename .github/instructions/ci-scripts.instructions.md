---
description: 'Use when editing CI workflows or the CI enforcement scripts in scripts/: test naming, raw fetch check, PBT guardrails, runtime budgets, path filtering.'
applyTo: 'scripts/**,.github/workflows/**,test-budget.json,arch-budget.json'
---

# CI Workflows and Enforcement Scripts

Full CI reference: `docs/development/GITHUB_ACTIONS_CICD.md`.

## Enforcement Scripts (`scripts/`, run by `.github/workflows/ci.yml`)

| Script                                    | Job(s)                                                   | Fails when                                                                                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `validate-no-raw-fetch.js`                | Frontend Tests                                           | bare `fetch(`, `XMLHttpRequest`, or a link, iframe or navigation to `API_ENDPOINTS` in `frontend/src` source                                                                                                                         |
| `validate-pbt-guardrails.js`              | Backend PBT Shard 1/3                                    | missing invariant comment, PBT share > 48%, unit test importing `database/db`                                                                                                                                                        |
| `check-test-budget.js <job> <seconds>`    | every test job (last step)                               | elapsed > `budgets.<job>.maxSeconds` in `test-budget.json`, even if all tests passed                                                                                                                                                 |
| `check-bundle-size.js [dist]`             | Frontend Production Build                                | entry JS, up-front JS or up-front CSS (entry chunk, its static imports and their CSS, from the Vite manifest written by `vite build --manifest`) exceeds `bundle-budget.json`; lazy modal chunks are not counted                     |
| `validate-no-personal-data.js [--staged]` | Change File (every PR), pre-commit hook (`--staged`)     | a tracked/staged file looks like personal app data (database, backup, statement, export, key, `.env`), by name, folder or content                                                                                                    |
| `check-change-file.js <base-ref>`         | Change File (`change-file.yml`, PRs incl. label changes) | a PR changes app code (`backend/`, `frontend/src/`; not tests or maintenance scripts) with no `.changes/*.json` and no `no-changelog` label, or any change file is invalid. Release/Dependabot branches exempt                       |
| `check-arch-budget.js [--tighten]`        | ESLint                                                   | a count from `report-arch-metrics.js` (non-test source) is above its limit in `arch-budget.json`, or the file's metric list is out of date. Limits only go down: a PR that removes occurrences runs `--tighten` and commits the file |
| `report-test-health.js`                   | Test Health Report                                       | (never; reports inventory plus uploaded pass/fail/skip/retry/unhandled/duration data)                                                                                                                                                |

Tests for these scripts live in `scripts/__tests__/` and run in Backend Unit Tests via `npx jest --config ../scripts/jest.config.js` (from `backend/`, which supplies jest and fast-check). Run the same command locally after changing a script.

New scripts: `process.exit(1)` on failure, export logic and guard with `if (require.main === module) main();`, add a step in `ci.yml`, add tests in `scripts/__tests__/`.

Other scripts: `health-check.sh` and `rollback.sh` (used by the Deployment Health Check job), `release-notes.js` (change files → bump, notes; used by `release.yml` and CI's GitHub Release step), `update-release-files.js` (used by `release.yml` to update every version/changelog location), `build-and-push.ps1`, `deploy-feature-preview.ps1`, `create-feature-branch.ps1`, `promote-feature.ps1`, `create-pr-from-main.ps1`, `run-test-summary.ps1`, `install-git-hooks.ps1` + `git-hooks/pre-commit`.

## Workflow Facts

- Required checks: `Backend Tests Status` and `Frontend Tests Status`. A path filter (`dorny/paths-filter`) skips irrelevant jobs. Documentation (`**/*.md`, `docs/**`, `specs/**`, `.github/instructions/**`, `.github/skills/**`, `.changes/**`): pushes to `main` don't trigger CI; PRs always trigger it (never add `paths-ignore` to `pull_request`, or the required checks stay pending) and skip every test job. Keep the `push` `paths-ignore` list and the `code` filter in sync.
- The repo enforces an Actions allowlist (`actions/*`, `docker/*`, `aquasecurity/*`, `dorny/paths-filter`); other third-party actions cause `startup_failure`.
- `nightly.yml` (schedule + manual) runs the PBT at 200 cases and the per-path coverage floors from `backend/coverage-floors.json` (applied by `backend/jest.coverage.config.js`; Jest ignores path-keyed thresholds on the command line). It is not a required check.
- GHCR build/push only runs on pushes to `main`, never on PRs. Release commits are created via `gh api graphql createCommitOnBranch` (signed); the release PR is opened and auto-merged with `RELEASE_PAT` (a `GITHUB_TOKEN` PR is authored by `github-actions[bot]`, which the "approval for all external contributors" policy holds for manual approval).
- `[skip-budget]` in the commit message bypasses the budget check only on `push` events.
