---
description: "Use when releasing, bumping versions, editing changelogs, or promoting/deploying images to staging or production."
applyTo: "**/package.json,CHANGELOG.md,**/changelog.json,**/changelog.js,.github/workflows/release.yml,.github/workflows/version-check.yml"
---
# Versioning and Release

Full process: `docs/deployment/DEPLOYMENT_WORKFLOW.md`.

## Rules

- Never bump versions on `feature/*` or `hotfix/*` branches (blocked by `scripts/git-hooks/pre-commit` and flagged by `version-check.yml`). Versions change only on `release/vX.Y.Z` branches created by the Release workflow.
- The root `package.json` has no version. The release workflow updates package/changelog locations together:
  1. `frontend/package.json`
  2. `backend/package.json` (source of `/api/version` and the `vX.Y.Z` image tag)
  3. `frontend/package-lock.json`
  4. `backend/package-lock.json`
  5. `CHANGELOG.md` (new `## [X.Y.Z] - YYYY-MM-DD` + `### description` under `# Changelog`): the full history
  6. `frontend/src/utils/changelog.json`: the in-app release notes (System → Updates tab and the upgrade modal). The script prepends the release and keeps the newest 10 (`IN_APP_RELEASES`); the Updates tab links to `CHANGELOG.md` for the rest. Never hand-write release notes into a component.
- Release file updates are performed by `scripts/update-release-files.js`, not fragile inline `sed` commands.
- `RELEASE_PAT` is required for release PR creation and PAT-based auto-merge.
- Semver: MAJOR breaking, MINOR features, PATCH fixes.

## Commands

```powershell
gh workflow run release.yml -f bump_type=MINOR -f description="Short summary" -f auto_merge=true
# after main CI's "Build and Push to GHCR" succeeds for the merge commit, from an up-to-date main checkout:
.\scripts\build-and-push.ps1 -Environment staging
.\scripts\build-and-push.ps1 -Environment latest -SkipDeploy   # production runs from its own compose file
```

- A failed release run leaves `origin/release/vX.Y.Z`; delete it before re-running.
- In PowerShell, put the description in **single quotes** when it contains `$`: inside double quotes `"$0.00"` is the
  (empty) variable `$0` followed by `.00`, which is how the 1.39.1 notes ended up reading "\.00". Single quotes keep
  the text literal; double a `'` inside them (`'It''s'`).
- `build-and-push.ps1` uses the SHA of the current checkout — run it from `main` at a commit CI has built (docs-only commits have no image).
- Before releasing: required checks green, `cd frontend; npm run build` clean, migrations idempotent and backward-compatible (rolling back the image does not undo them).
