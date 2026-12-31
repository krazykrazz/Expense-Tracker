---
description: "Use when creating, reviewing, or implementing a feature spec in specs/."
applyTo: "specs/**"
---
# Feature Specs

- One file per feature: `specs/<feature-name>/spec.md` combining requirements, design and tasks. Do not split into `requirements.md` / `design.md` / `tasks.md`.
- Move completed specs to `specs/archive/<feature-name>/`, staged with `git add -f` (`.gitignore` ignores `archive/`).
- Architecture, code-quality and UX-debt work belongs in the plan of record, `specs/architecture-modernization/spec.md`, not in a new spec.
- Implement on a `feature/<feature-name>` branch. If already on a feature branch, ask whether to continue there or create a new one.

## Review Checklist

1. Activity log: new, updated and deleted entities emit events (`<entity>_added|_updated|_deleted`).
2. Note safe cleanup/refactor opportunities found while implementing.
3. Docs updated: affected `docs/features/*`, `docs/API_DOCUMENTATION.md` (Endpoint Reference), `docs/DATABASE_SCHEMA.md`, `docs/guides/USER_GUIDE.md`, README.
4. Tests follow the testing rules (test type choice, PBT invariant comments, no raw `fetch`).
5. Validation tasks name the targeted tests to run; the full suites run in the PR's CI.
