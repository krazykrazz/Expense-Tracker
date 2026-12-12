# Change files

Every pull request with a change users can notice adds a change file here: one small JSON file per change, written
in the PR while the change is fresh. The Release workflow turns them into the release notes (`CHANGELOG.md`, the
in-app Updates list and the GitHub Release) and deletes them. CI's **Change File** check requires one when a PR
changes `backend/` or `frontend/src/` (tests and maintenance scripts don't count).

```json
{ "type": "fixed", "summary": "Recording a statement without a PDF works on a new billing cycle" }
```

| Field      | Values                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `type`     | `added` (new feature), `changed` (improvement or behaviour change), `fixed`, `security`, `removed`                   |
| `summary`  | One sentence for users, up to 300 characters: what they can now do or what no longer goes wrong. Not how it was done |
| `breaking` | Optional, `true` when users must change something (makes the release a major version)                                |

- **Name** the file after the change (`billing-statement-without-pdf.json`). Any name works; it only needs to be unique.
- **Several changes** in one PR: one file each.
- **Nothing users would notice** (refactor, tests, CI, docs): add the `no-changelog` label to the PR instead.
- **Version bump:** decided at release time from the files: `added` makes a minor release, `breaking` a major one,
  anything else a patch. Check what the next release would be with `node scripts/release-notes.js plan`.
- **Validate** locally with `node scripts/release-notes.js check`.
