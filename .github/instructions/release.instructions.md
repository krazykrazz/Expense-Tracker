---
description: "Use when releasing, bumping versions, writing release notes or change files, editing changelogs, or promoting/deploying images to staging or production."
applyTo: "**/package.json,CHANGELOG.md,**/changelog.json,**/changelog.js,.changes/**,.github/workflows/release.yml,.github/workflows/version-check.yml,.github/workflows/change-file.yml,scripts/release-notes.js,scripts/update-release-files.js"
---
# Versioning and Release

Full process: `docs/deployment/DEPLOYMENT_WORKFLOW.md`.

## Release notes: change files

- **Every PR with a change users can notice adds a change file** to `.changes/` (one JSON file per change, format in
  `.changes/README.md`): `{ "type": "added|changed|fixed|security|removed", "summary": "…", "breaking": false }`.
  Write the summary for users (what they can now do, or what no longer goes wrong), not for developers.
- PRs with no user-visible change (refactor, tests, CI, docs) get the `no-changelog` label instead. The **Change File**
  check (`.github/workflows/change-file.yml`, `scripts/check-change-file.js`) fails a PR that changes `backend/` or
  `frontend/src/` (excluding tests and maintenance scripts) with neither. Release and Dependabot branches are exempt.
- Release notes are written **only** from change files. Never hand-write them into `CHANGELOG.md`,
  `changelog.json` or a component.

## Rules

- Never bump versions on `feature/*` or `hotfix/*` branches (blocked by `scripts/git-hooks/pre-commit` and flagged by
  `version-check.yml`, which compare version values). Versions change only on `release/vX.Y.Z` branches created by the
  Release workflow.
- The Release workflow runs `scripts/update-release-files.js`, which writes from the change files and then deletes them:
  1. `backend/package.json` (source of `/api/version` and the `vX.Y.Z` image tag), `frontend/package.json` and both
     lockfiles
  2. `CHANGELOG.md`: the full history, [Keep a Changelog](https://keepachangelog.com) sections (`### Added`,
     `### Changed`, `### Fixed`, `### Security`, `### Removed`)
  3. `frontend/src/utils/changelog.json`: the in-app notes (System → Updates, the upgrade modal), newest 10
     (`IN_APP_RELEASES`)
- The GitHub Release body (written by CI after the release merges) leads with the same notes
  (`node scripts/release-notes.js github-notes X.Y.Z`).
- Semver, derived from the change files (`scripts/release-notes.js plan`): any `breaking` → MAJOR, any `added` → MINOR,
  otherwise PATCH. The workflow's `bump_type` can override it.
- `RELEASE_PAT` is required for release PR creation and PAT-based auto-merge.

## Commands

```powershell
node scripts/release-notes.js check   # validate .changes/*.json
node scripts/release-notes.js plan    # what the next release would be: {"current","next","bump","headline"}
gh workflow run release.yml -f auto_merge=true                         # bump derived from the change files
gh workflow run release.yml -f bump_type=MINOR -f auto_merge=true      # explicit bump
# after main CI's "Build and Push to GHCR" succeeds for the merge commit, from an up-to-date main checkout:
.\scripts\build-and-push.ps1 -Environment staging
.\scripts\build-and-push.ps1 -Environment latest -SkipDeploy   # production runs from its own compose file
```

- The workflow refuses to release when `.changes/` has no change file (there is nothing to describe).
- A failed release run leaves `origin/release/vX.Y.Z`; delete it before re-running.
- `build-and-push.ps1` uses the SHA of the current checkout — run it from `main` at a commit CI has built (docs-only commits have no image).
- Before releasing: required checks green, `cd frontend; npm run build` clean, migrations idempotent and backward-compatible (rolling back the image does not undo them).
