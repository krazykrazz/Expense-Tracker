# Codebase Audit 2026-12

> **Spec format:** Single-document spec (requirements + design + tasks combined).
> **Source:** Full-codebase review on 2026-12-01 (backend 1.36.0) using the `expense-tracker-audit` skill, then a
> second pass the same day that re-read every cited file. That pass corrected 5 findings, rejected 2 and added 5
> (see [Cross-check log](#cross-check-log)).
> **Status:** **Complete (closed 2026-12-02).** All planned work is merged: PR 1 (`feature/restore-safety`: R23, R24), PR 2
> (`feature/migration-atomicity`: R12), PR 3 (`feature/auth-health-fix`: R1), PR 4 (`feature/auth-hardening`: R2, R3, R4, part of
> R7), PR 5 (`feature/db-pragmas-and-sync-log`: R9, R10, R6, part of R13), PR 6 (`feature/analytics-sql-aggregates`: R8, R11),
> the unplanned `tar` advisory fix, PR 7 (`feature/ci-hardening`: R19, R20, R22), PR 8 (`feature/sse-ticket`: R5), PR 9
> (`feature/frontend-bundle`: R15, R17), PR 10 (`feature/error-message-leak`: R25), PR 11 (`feature/health-output`: rest of R7),
> PR 12 (`feature/nightly-checks`: rest of R21), the flaky-test fix #592, the CodeQL test-file exclusion #597, and three fixes
> the first nightly runs led to (#599, #600, #601). Verified on staging against a copy of production data and by a green
> nightly run. Left open on purpose (none blocking): dead-CSS cleanup, the Prettier `format:check` decision, SHA-pinning
> `dorny/paths-filter`, and the ongoing R14 and R18; see [Close-out](#close-out-2026-12-02) and the
> [Implementation log](#implementation-log).
> **Evidence labels:** **Verified** = reproduced or read in source (file:line given). **Unverified** = lead; confirm first.
> **Complements** [`codebase-quality-remediation`](../../codebase-quality-remediation/spec.md) (2026-09). Its ESLint ratchet and
> mega-component items still apply and are referenced, not repeated.

## Introduction

The codebase is healthy: 0 `npm audit` findings (production deps, both packages), 0 lint errors, lazy-loaded modals,
memoized contexts, per-task request sharing for Plaid status, strict filename whitelists on restore, PDF signature checks
on every upload, and a large test suite (about 606 test files).

The debt is concentrated in four places:

1. **Restore safety.** The legacy `.db` restore overwrote the live database without closing it, and every restore leaked a
   connection (both fixed in PR 1).
2. **Auth hardening.** The health check is broken under the password gate, there is no brute-force throttling, and
   tokens are never revoked. These are latent today (production runs in Open mode) but bite the moment a password is set.
3. **Full-table analytics reads and write amplification** in the backend.
4. **Permissive CI gates:** a loose lint cap, tag-pinned actions, no code scanning and no coverage floor.

### Scope

- **In scope:** `backend/`, `frontend/src/`, `Dockerfile`, compose files, `.github/workflows/`.
- **Out of scope:** TypeScript migration, a new database engine, multi-user support, feature work.
  A `better-sqlite3` migration is recorded as a future option only (R14).

### Threat model (for judging severity)

Single household, self-hosted on a LAN. Production runs in **Open mode** (no password): `docker inspect` on
2026-12-01 showed `healthy`, which R1 proves is only possible with the gate off. In Open mode every endpoint is
reachable by any device on the network; `crossSiteGuard` blocks browser cross-site writes. Auth findings (R1–R5)
matter for users who enable a password and for any install exposed beyond the LAN.

### Delivery Guardrails

- One requirement per PR unless paired below. Branch `feature/<name>`; keep it current by merging `main`.
- Preserve public API behaviour unless a requirement says otherwise.
- Narrowest validation per slice; `.\scripts\run-test-summary.ps1` before closing a phase.
- Backup and restore work: run `npm run test:backup:ci` (the suites need `SKIP_TEST_DB`), and do a staging restore.
- New debt found mid-task goes into this spec, not into the PR.
- No version bumps outside the Release workflow.

---

## Findings and Requirements

Severity: **H** high, **M** medium, **L** low.

### Phase 0 — Data safety (do first)

**R23 (H, verified) — Legacy `.db` restore overwrites the live database without closing it.**
`backupController.restoreBackup`, legacy branch (`controllers/backupController.js` ~301–313):
1. It copies the live `DB_PATH` with `fs.copyFileSync` as the "pre-restore backup". Under WAL that copy misses every
   commit still in `expenses.db-wal`, so the safety copy can be incomplete.
2. It then copies the upload over `DB_PATH` while the singleton connection is still open. It never calls
   `closeDatabase()`, never checkpoints, and never removes `-wal`/`-shm`.

`db.js` `closeDatabase()` documents the consequence: "stale WAL data can replay on the next connection and undo the restore."
The `.tar.gz` path in `backupService.restoreBackup` does this correctly (`closeDatabase()` at ~610 and WAL/SHM removal
at ~617), so the legacy branch is the outlier.
- Fix: route the legacy `.db` restore through the same service steps as the archive path: snapshot with `VACUUM INTO`
  (or `closeDatabase()` first, then copy), `closeDatabase()`, remove `-wal`/`-shm`, copy, reopen via `getDatabase()`, and
  roll back on failure. Better still, move the whole branch into `backupService` so the controller only parses the upload.
- Acceptance: an integration test writes a row (left in the WAL), restores a legacy `.db`, and asserts that the restored
  content is what is served and that the pre-restore snapshot contains the row.

**R24 (M, verified) — Database connections leak outside the singleton.**
`db.js` `initializeDatabase()` (~50–125) opens its **own** `new sqlite3.Database` and resolves it. It does not set
`dbInstance`.
- `server.js` keeps that handle forever (it only uses it for `PRAGMA journal_mode = WAL`).
- `gracefulShutdown` → `closeDatabase()` closes only the singleton.
- `backupController` (~275 and ~313) and `backupService` (~1070) call `initializeDatabase()` after each restore and
  discard the handle.

Result: 2 handles at runtime, plus one more per restore (the earlier spec's R26 counted FDs on `expenses.db*` for this reason).
- Fix: `initializeDatabase()` runs schema and migrations on a connection it closes (or adopts as `dbInstance`).
  Restore paths call a `reinitializeDatabase()` that does `closeDatabase()` → schema/migrations → singleton.
- Acceptance: FD count on `expenses.db*` is unchanged after 3 consecutive restores (test or staging check).
  **Checked on staging 2026-12-02:** the count was 4 (the same 4 production holds) before and after each of four successful
  legacy restores; a restore that failed (`EPERM` on a file my host-side copy had left owned by the wrong user) rolled back to
  its pre-restore snapshot, as designed. The fifth restore in the hour was refused by the backup limiter (429).

**R12 (L, verified; was rated H, see correction) — `runMigrations` is not atomic.**
`runMigrations` ran `apply` and `markMigrationApplied` as separate steps with no transaction, so a migration that failed
midway left a partial change behind and the next start re-ran it against that partial state.

Correction (second implementation pass): the specific scenario this spec first described, a boot loop after a stop
between `DROP` and `RENAME` in `dismissed_anomalies_nullable_expense_id_v1`, **does not happen**. `initializeDatabase()` runs
every `schema.js` statement before the migrations, and `schema.js` has `CREATE TABLE IF NOT EXISTS dismissed_anomalies` with
the end-state definition, so the dropped table is recreated empty and the re-run migration copies the rows from `_new`,
then renames it. A test pins this. The remaining value of R12 is general hardening (no half-applied migrations), not a
reachable outage.
- Fix: `runMigrations` wraps each `apply` and its `markMigrationApplied` in one transaction. A migration that must toggle
  `foreign_keys` declares `manageTransaction: true` and does it itself (`plaid_accounts_file_source_v1`,
  `investments_resp_type_v1`). No migration was renamed or edited.
- Acceptance: a throwing migration is not marked applied and leaves no partial table; earlier migrations stay applied; a
  guard test fails if a migration that turns `foreign_keys` off lacks `manageTransaction`.
### Phase 1 — Security

**R1 (H, verified; latent in production) — `/api/health` returns 401 when a password is set.**
`server.js` mounts `app.use('/api', authMiddleware)` before `healthRoutes`. Inside that mount `req.path` is `/health`, but
`PUBLIC_ENDPOINTS` in `middleware/authMiddleware.js` (~14–19) lists `/api/health`, `/api/auth/status`, and so on. A probe
mounting the real middleware the same way returned 401 for `/api/health`.

Impact:
- The Docker `HEALTHCHECK` (unauthenticated `wget`) marks gated installs unhealthy, so any autoheal or orchestrator
  restarts them.
- The UI's System modal is unaffected (`SystemModal.jsx:112` uses `authAwareFetch`).
- The auth entries in the list are dead code; they only work because `/api/auth` is mounted before the middleware.

Why tests and CI miss it:
- `authMiddleware.integration.test.js` (~25–35) registers the public routes *before* the middleware.
- The CI deployment health check (`ci.yml` ~1037–1053) starts a fresh container, which is in Open mode.
- Fix: compare against `req.baseUrl + req.path` (or `req.originalUrl` without the query), or mount the health route above
  the middleware. Remove the dead `/api/auth/*` entries or keep them behind the same fix.
- Acceptance: tests against the real `app` from `server.js`. With the gate on, `GET /api/health` returns 200,
  `GET /api/expenses` returns 401 and `GET /api/version` returns 401.

**R2 (H, verified) — No brute-force protection on auth routes.**
`POST /login`, `PUT /password` and `DELETE /password` (`routes/authRoutes.js`) rely on the 1000 req/min `generalLimiter`.
- `services/authService.js` sets `MIN_PASSWORD_LENGTH = 4` (~20) and `BCRYPT_COST_FACTOR = 10` (~19).
- The frontend duplicates the rule: `components/system/SecuritySettings.jsx:18` checks `password.length < 4`.
- In Open mode, `PUT /api/auth/password` needs no current password, so any LAN client can set one and lock the owner out.
  That is inherent to Open mode; document it rather than fix it.

Fixes:
- Add an `authLimiter` (about 10 attempts per 15 min per IP, with `skipSuccessfulRequests`) on those three routes.
- Require a minimum length of 8 for **new** passwords in both the backend and `SecuritySettings.jsx`; existing passwords
  keep working.
- Raise the bcrypt cost to 12. **Not done (decision, PR 4):** with the limiter in place the hash only protects against someone who
  already holds the database file, and cost 12 is about 4x the CPU per login on small NAS/Pi hardware; the cost stays at 10.

Acceptance:
- The 11th failed attempt inside the window returns 429.
- `/auth/status` and `/auth/refresh` are not limited.
- A 4-character existing password still logs in.

**R3 (H, verified) — Tokens are never revoked.**
- `setPassword` and `removePassword` (`authService.js` ~147–250) don't rotate `jwt_secret`.
- `logout` (`controllers/authController.js` ~85–105) only clears the cookie.
- `refreshAccessToken` (~335–372) issues a new 7-day refresh token on every call (sliding forever). It has no `jti`, so
  every earlier refresh token stays valid until it expires, and replay works.
- Refresh doesn't re-check that the user exists or that the gate is still on.

Fixes (as built in PR 4; the logout design changed from the first draft):
- A `auth_token_version` setting (no migration needed), bumped on password set/remove. Both tokens carry it (`ver`) and
  `verifyToken` and `refreshAccessToken` reject a mismatch. Tokens without `ver` count as version 0, so existing sessions
  survive the upgrade until the first password change.
- Logout does **not** bump the version: that would sign out every device (tablets, other browsers) when one logs out.
  Instead each refresh token has a `jti`, and logout adds that session's `jti` to `auth_revoked_refresh_tokens` (a JSON map
  in `settings`, pruned as entries expire). Refresh rejects revoked ids.
- Refresh also requires the gate to be on and the user to exist, and refuses a session older than 30 days (`authAt` claim,
  carried over by refreshes; old tokens without it are capped from their own issue time).
- New finding fixed in the same PR: a refresh token was accepted as an access token (`Authorization: Bearer <refresh>`).
  The middleware now rejects tokens with `type: 'refresh'`.

Acceptance: a token issued before a password change returns 401 afterwards; a logged-out session's refresh token returns
401 while another session's keeps working.
Known limits: an access token already issued stays valid for up to 15 minutes after logout; refresh tokens are not
rotated on use (rotating would sign out a second tab that refreshes at the same moment).

**R4 (L, verified; downgraded from M) — Failed-login side effects.**
Correction: `activityLogService.logEvent` catches all its own errors (`services/activityLogService.js` ~31–80), so there is no
unhandled rejection. What remains: each failed login inserts `auth_login_failed`. It also triggers an SSE broadcast, and
with any tab open, a second `sync_broadcast` row (see R9). So a brute-force attempt causes two writes per try and pushes
refreshes to every tab.
- Fix: R2's limiter bounds this. `activityLogService.logEvent` no longer broadcasts events whose `entityType` is `auth`
  (`useDataSync` already ignored them). The rows are still recorded.

**R5 (M, verified) — SSE token in the query string.**
`useDataSync.js:216–224` appends `?token=<access JWT>`; `sseAuthMiddleware` reads `req.query.token` and validates only at
connect time. The 15-minute JWT ends up in proxy and access logs.
- Fix: add `POST /api/sync/ticket` (authenticated). It returns a random single-use ticket valid for 30 s, kept in memory,
  and `/api/sync` accepts only that. Update `useDataSync` to fetch a ticket before each (re)connect.
- Docs: `docs/API_DOCUMENTATION.md` endpoint row; `docs/features/REAL_TIME_SYNC.md`.
  **Done (PR 8).** Open mode is unchanged (the stream opens at once, no ticket). `sseAuthMiddleware` now consumes a ticket
  and refuses `?token=`; `POST /api/sync/ticket` sits behind the normal Bearer auth and the cross-site guard. Not covered by
  the spec's first draft: the sync router is mounted ahead of the global guards (so the stream isn't rate limited), so those
  guards are applied to the ticket route explicitly. Known effect: a tab left open across the upgrade runs the old code, which
  sends `?token=`, and gets `401` until reloaded (the app's update banner covers that case).

**R6 (L, verified) — Restore upload limits.**
- `routes/backupRoutes.js:11` uses `multer({ dest })` with no `limits` (file size, files, fields).
- Archive extraction (`utils/archiveUtils.js` ~155) has no cap on decompressed size or entry count (gzip bomb). Path
  safety is fine: node-tar 7 strips `..` and absolute paths by default, and extraction goes to a temp directory.
- The endpoints are rate-limited to 5/hour.
- Fix: `limits: { fileSize: 2 GB (configurable), files: 1, fields: 5 }`. Abort extraction once the total `entry.size`
  exceeds a cap, using the existing `onentry` counter.
- Correction: the earlier draft's R6(b) ("PDF uploads may not check the signature") is **rejected**. Both
  `invoiceService.js:61` and `creditCardStatementService.js:104` call `fileValidation.validateFileBuffer` before writing.
  Invoice uploads use memory storage capped at 10 MB, 1 file, 10 fields (`uploadMiddleware.js` ~18, ~178–183).

**R7 (L, verified) — Small auth and disclosure items.**
- Refresh cookie (`authController.js` ~16–20) has no `secure`; set it when `req.secure` (with `trust proxy` already 1).
- Pin `algorithms: ['HS256']` in both `jwt.verify` calls.
- Unauthenticated `/api/health` (after R1) exposes image tag, commit, uptime and SSE count; return only `status` and
  `database` unless authenticated. **Deferred from PR 4:** `/api/health` is public in the middleware, so telling a caller with a
  valid token apart needs an optional token check in the route, and the deployment scripts and System modal read this body. Do
  it separately with a check of who consumes which fields.
  **Done (PR 11).** Consumers checked: Docker, compose and the CI/deploy `health-check.sh` read only the HTTP status; the System
  modal (signed in) reads `sseConnections`. The public branch of `authMiddleware` now verifies an optional Bearer token
  (an invalid one is anonymous, not a 401), and the route returns the full body only with a valid token or in open mode;
  anonymous callers get `{ status, database }` and, on a 503, no `error` text.

**R25 (L–M, verified; new) — 500 responses leak internal error text.**
The centralized `errorHandler` (`middleware/errorHandler.js`) masks 5xx messages unless `expose` is set, but 49 call sites
in 10 controller/route files bypass it with `res.status(500).json({ error: error.message })`. Examples:
`expenseController.js:165`, `backupController.js` (~222 and ~337). SQLite and filesystem messages, including paths,
reach the client.
- Fix: replace those sites with `next(error)` (or `asyncHandler`), one controller per PR, as part of the
  `codebase-quality-remediation` `asyncHandler` adoption. Add a lint rule (`no-restricted-syntax` on
  `status(500).json({ error: error.message })`) at `warn` with a ratchet.
- **Done (PR 10), differently.** Moving every controller to `asyncHandler` would change dozens of signatures, so the 50
  sites (49 plus one `UPDATE_FAILED` variant in `billingCycleController`) now call `sendServerError(req, res, error)`
  (`middleware/errorHandler.js`): it logs the real error and answers with the message `errorHandler` would send. The lint rule
  is at `error`, not `warn`, because the count is zero, so no ratchet is needed. Catches that deliberately map messages to
  400/404 are unchanged. Three backup errors an operator needs to read (database file missing, backup directory not writable,
  archive extraction failed) now use `fail(..., 500)` so they still reach the client. `asyncHandler` adoption stays tracked in
  `codebase-quality-remediation`.

### Phase 2 — Backend performance and correctness

**R8 (M, verified) — Full-table loads remain.**

Three paths load every expense:
- `anomalyDetectionService.calculateCategoryBaseline` (~129–137, direct calls) and `_cycleCategoryBaseline` (~150,
  once per run).
- `predictionService.compareToHistorical` (~308): loads all expenses to total one calendar month across years. It
  parses dates as UTC (`new Date(expense.date)`, `getUTCMonth`) and sums floats.
- `GET /api/expenses` with no query params: `expenseController.getExpenses` (~103–162) applies `limit` only when it is
  given, so the call returns every row plus the medical/people joins.

There is also a concurrency defect (new):
- The service is a singleton (`module.exports = new AnomalyDetectionService()`, ~3294), and the per-run caches live on
  `this` (~273–279, reset in `finally` ~571).
- When two runs overlap, the first `finally` nulls the cache mid-run for the second. The second then falls back to one
  full-table load per category, which is the pre-fix 6–10 s behaviour.
- `analyticsCache.cacheMiddleware` stores only completed responses, so concurrent cache misses both run detection.

Fixes (as built in PR 6, with corrections):
- `compareToHistorical`: **done.** One SQL aggregate, `expenseRepository.getMonthTotalsByYear(month, excludeYear)`.
- Anomaly runs: **done differently from the first draft.** Instead of a per-call context object, `detectAnomalies` now queues
  runs so they never overlap (a small change to a 3.3k-line service); the per-run baseline cache stays. Moving the baselines
  into SQL is **not done**: the baseline for a category is defined over all history by month, and the rules that use it need
  row-level data, so it is one bounded load per run, not one per category. Revisit only if a measured run is still slow.
- `analyticsCache`: **done.** Identical concurrent requests share one in-flight computation; if it fails, the waiters compute
  their own. A response computed before an `invalidate()` is no longer cached (a pre-existing stale-cache race).
- **Retracted: `GET /api/expenses` is not a defect.** The frontend's global view (`ExpenseContext`, `expenseApi.getExpenses`)
  deliberately fetches every expense when no filter is set, so a default `limit` would break it.

Acceptance:
- Two concurrent anomaly requests never run detection at the same time (a test pins it), and identical URLs share one run
  (a test pins that). A test that greps for unfiltered `findAll()` was not added: the remaining call sites are the
  deliberate ones above.
- Cold `/api/analytics/anomalies` timing was **not** measured before and after (no production-sized data here); measure on
  staging. **Measured 2026-12-02 on staging with a copy of production data (21,757 expenses): 1.25 s cold, 4 ms cached**,
  against the 6–10 s cold the audit recorded.

**R9 (M, verified) — `sync_broadcast` write amplification.**
`sseService.broadcast` (`services/sseService.js` ~66–81) inserts an `activity_logs` row for every broadcast while any client
is connected, roughly doubling activity-log writes. Two places depend on it: `docs/features/REAL_TIME_SYNC.md:148`
documents it, and `sseService.broadcast.pbt.test.js` asserts it ("sync_broadcast log entry written iff at least one client
is connected"). No frontend code reads it.
- Fix: replace the row with `logger.debug`. Update the PBT invariant and `REAL_TIME_SYNC.md` in the same PR. Optionally delete old `sync_broadcast` rows once in a migration.
  **Done (PR 5).** The PBT invariant is inverted (a broadcast never writes a row), and `purge_sync_broadcast_logs_v1` deletes the old rows.

**R10 (M, verified) — Connection pragmas.**
- `initializeDatabase` (`db.js` ~72–85) and `openProductionDatabase` (~172–192) set only `foreign_keys = ON`.
- WAL is set by a fire-and-forget `db.run` in `server.js` on the non-singleton handle (see R24). WAL persists in the
  file, so it works, but only by accident.
- No `busy_timeout`: concurrent writes from schedulers and requests can get `SQLITE_BUSY` immediately.
- No `synchronous = NORMAL` (the safe and faster setting under WAL).
- Fix: one awaited `applyConnectionPragmas(db)` (`foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`,
  and `journal_mode = WAL` for the production DB only), called by `openProductionDatabase`. Pair with R24.
  **Done (PR 5), except `synchronous`:** `applyConnectionPragmas` sets `foreign_keys`, `busy_timeout = 5000` and WAL, and both
  open paths call it. `synchronous` stays at the default `FULL` by decision: writes here are low-volume, so `NORMAL` would buy
  almost nothing, and under `NORMAL` a power loss can lose the last committed transactions of a finance app.

**R11 (L, verified; downgraded from M) — Query shape.**
- Correction: `getMerchantTrend` interpolates `months` into SQL (`expenseRepository.js` ~952, ~969), but
  `merchantAnalyticsController.js:93` already validates an integer from 1 to 60. Binding it is defence in depth only.
- The month-only branch `strftime("%m", e.date) = ?` (`expenseRepository.js` ~84–86, ~148–150) is reachable via
  `GET /api/expenses?month=N` without `year`. It is a full scan, which is acceptable for a rare cross-year query.
- Fix: bind `months` (as `date('now', ?)` with `'-N months'`); leave the month-only scan as is and document it.
  **Done (PR 6):** `getMerchantTrend` binds `months` in both queries and rejects anything but an integer from 1 to 600
  (tests cover the window and the parameter order in the fixed-expenses union). The month-only scan is unchanged.

**R13 (L, verified) — Sync filesystem calls in `backupService`.**
`backupService.js` has 74 `*Sync(` calls. The whole restore (snapshot, copy of the invoice and statement trees, rollback,
~560–815) and `getConfig`/`saveConfig` (~34–71) block the event loop, so SSE keepalives and other requests stall while a
large restore runs.
- Fix: `fs.promises` (`cp`, `rm`, `copyFile`) in the restore and backup paths. Write config atomically (temp file + `rename`).
  **Partly done (PR 5):** the config write is atomic (temp file + rename; a test fails the rename and checks the old config
  survives). The `fs.promises` conversion of the restore is **deliberately not done**: it would touch about 70 calls inside the
  restore and its rollback, the most safety-critical code in the service, for an operation that is manual and limited to 5
  per hour. Revisit if a restore of a large invoice tree is seen to stall the SSE keepalive.

**R14 (Future) — Repository layer.** Add a small `run/get/all` helper to remove the repeated callback-to-Promise wrappers. A
`better-sqlite3` migration is an option for later; do not start it in this spec.

### Phase 3 — Frontend

**R15 (M, measured) — Bundle.**
- Production `vite build` on 2026-12-01: main chunk `index-*.js` is 526 kB (149 kB gzip), global CSS 281 kB (40 kB gzip),
  `FinancialOverviewModal` 184 kB and `BankImportModal` 72 kB. Vite warns at 500 kB.
- `vite.config.js` has no `build` section.
- Modals are already lazy-loaded (`App.jsx` ~19–27).
- Fix:
  - Add `build.rolldownOptions.output.codeSplitting` groups for `react`/`react-dom` and `react-plaid-link`.
  - Find what keeps the main chunk large: run `npx vite-bundle-visualizer` once and record the result here.
  - Find dead CSS: `TaxDeductible.css` is 2,157 lines, and `ExpenseList.css`, `FinancialOverviewModal.css` and
    `BackupSettings.css` are each over 1,500.
- Acceptance: main chunk under 400 kB. A CI step in `frontend-build` fails when it exceeds a budget stored in `bundle-budget.json`
  (beside `test-budget.json`; see PR 9).
- **Done (PR 9), except dead CSS.** Main chunk 526 kB → 297 kB; `react-vendor` (213 kB) and `plaid-vendor` (7 kB) split out.
  The first download is the same size (526 kB of JavaScript); the gain is that React stays cached across releases and the app
  chunk is smaller to parse. The CSS cleanup was not done: global CSS is still 281 kB and needs a per-selector coverage
  analysis, which this PR does not attempt.

**R17 (L, verified) — Float total in `ExpenseList.jsx:631–632`.**
`filteredExpenses.reduce((sum, e) => sum + parseFloat(e.amount), 0)` accumulates float error. Fix: sum integer cents
(`Math.round(amount * 100)`) and divide once. **Done (PR 9):** the list total and the per-day totals sum `toCents` values.
Display was never wrong (amounts are two decimals and are rounded for display), so there is no test that fails against the
old code; the fix removes drift from the `total / rangeDays` average.

**R18 (Ongoing) — Mega-components.** Handled opportunistically: extract hooks when a file is touched.
- Frontend: `BackupSettings.jsx` (1.7k lines), `LoanDetailView` (1.6k), `ExpenseForm` (1.55k), `TaxDeductible` (1.5k,
  more than 8 `useState`), `ExpenseList` (1.3k), `SystemModal` (1.3k).
- Backend: split `anomalyDetectionService.js` (about 3.3k lines) by rule, and move logic from `billingCycleController.js`
  (about 1k lines) into a service.

### Phase 4 — CI/CD, Docker, tests

**R19 (M, verified) — Lint ratchet.**
`npm run lint` reports 0 errors and 514 warnings (26 s); `ci.yml` lint job runs with `--max-warnings=587`.
- Fix:
  - Set the cap to the current count and lower it in every PR that fixes warnings. **Done (PR 7):** the cap is 514.
  - Promote rule groups to `error` per `codebase-quality-remediation`. (Ongoing; not part of PR 7.)
  - Add `npm run format:check` to the lint job: Prettier is configured in the root `package.json`, but nothing in
    `.github/workflows` runs it. **Dropped:** `prettier --check .` reports **1,195 files** that don't match, so a gate would
    fail every PR. Either format the tree in one dedicated, mechanical PR and then gate it, or remove the unused Prettier
    scripts and dependencies; that is a decision for the owner.

**R20 (M, verified) — Scanning and supply chain.**
The only workflows were `ci.yml`, `release.yml`, `version-check.yml` and `ghcr-cleanup.yml`.
- Add CodeQL (JavaScript), `actions/dependency-review-action` on PRs, and Hadolint on the Dockerfile.
  **Done (PR 7) for CodeQL** (`codeql.yml`: push and PR to `main`, weekly; skipped for Dependabot, whose token can't upload
  results) **and dependency review** (`dependency-review.yml`: only when a `package.json` or lockfile changes; fails on high
  or critical *runtime* dependency findings). **Hadolint evaluated and not added:** on the current Dockerfile it reports only
  things that are intentional (unpinned `apk add` versions, a shell-form `HEALTHCHECK`), so a gate adds noise and finds nothing.
- Pin third-party actions by commit SHA. Dependabot's `github-actions` ecosystem already updates them. Add the `docker`
  ecosystem for base images (see R22). **Not done for `dorny/paths-filter`, and why:** the repository's allowed-actions
  list (Settings > Actions) names `dorny/paths-filter@v3` and `@v4` explicitly, so a SHA reference is not permitted. A first
  attempt with the SHA made the whole CI workflow fail at startup (`startup_failure`, "workflow file issue"), which is how
  this was found. To pin it, the owner would first add `dorny/paths-filter@*` (or the SHA) to that list. The actions added
  by PR 7 are pinned by SHA with a `# vN` comment; they are covered by the list (`actions/*` and GitHub-owned). GitHub's own
  `actions/*` and Docker's actions stay on major tags by decision: they are first-party and Dependabot-tracked, and pinning
  all 41 `uses:` lines is a large churn for little risk reduction. The Dependabot `docker` ecosystem is added.
- `security-audit` (`ci.yml` ~558–634): run `npm audit --omit=dev --audit-level=high` as the blocking check, and report
  dev-dependency advisories without blocking. **Done (PR 7).**
- Optional: Trivy `fs` mode on PRs; today Trivy scans only the image built on `main` (`ci.yml` ~743). Not done.

**R21 (M) — Test strategy.**
- Add a real-app smoke suite (`supertest` against `server.js`, which already exports `app` without starting runtime in
  `NODE_ENV=test`). Cover:
  - the auth gate (R1);
  - body limits per `config/requestLimits.js`;
  - `crossSiteGuard`;
  - `/api/health`;
  - the legacy restore (R23).
- Add coverage floors for `middleware/`, `services/authService.js`, `services/backupService.js` and `database/`. Do not add a global threshold.
- Run property-based tests with `FAST_CHECK_NUM_RUNS` of 200 or more in a nightly scheduled workflow; CI keeps 15.
- Local housekeeping: delete untracked result files (`test-*.txt`, `*-results*.txt`, `vitest-output.txt`, `coverage/`)
  in the repo root, `backend/` and `frontend/`.
- **Done (PR 12), housekeeping included.** The legacy-restore smoke test is `server.backupRestore.integration.test.js` (gate in
  front of the route, format checks, restored data served). Coverage floors and the nightly PBT run live in
  `.github/workflows/nightly.yml`, not in PR CI: a serial run with coverage is too slow for pull requests, and
  `backupService` only has coverage when the serial backup suites run. The floors are in `backend/coverage-floors.json`
  and applied by `backend/jest.coverage.config.js`, because Jest ignores path-keyed thresholds given on the command line.
  The git-ignored local result files were deleted at close-out.

**R22 (L, verified) — Dockerfile and compose.** **Done (PR 7), with the changes below.**
- Remove `RUN npm rebuild esbuild` from the Dockerfile: Vite 8 uses Rolldown/Lightning CSS and
  `frontend/package-lock.json` has no `node_modules/esbuild`. Done; a local `docker build` succeeds without it.
- Pin `node:22-alpine` by digest (Dependabot `docker` ecosystem, R20). Done (all three `FROM` lines).
- `docker-compose.ghcr.yml` is **published as a release asset** (`ci.yml` ~894–931), so users deploy it as is. Changes:
  - add `read_only: true` with `tmpfs: /tmp`; done;
  - add `cap_drop: [ALL]` and `security_opt: [no-new-privileges:true]`; done;
  - add memory and CPU limits; **commented guidance only** (`mem_limit`, `cpus`), since the right size depends on the host
    and a backup or restore of a large invoice folder needs headroom;
  - drop the obsolete `version:` key; done;
  - default to the versioned tag the release step already substitutes, rather than `:latest`. **Not changed:** the release
    job's `sed` replaces the literal `:latest`, so the in-repo file must keep it as the placeholder; the published asset
    already carries the version tag.

  Production already runs with `CapDrop [ALL]` and `no-new-privileges` (earlier spec), so this brings the published
  file in line. **Tested:** the image was built locally and run with `--read-only --tmpfs /tmp --cap-drop ALL
  --security-opt no-new-privileges --memory 512m --cpus 1`; health, the web page, a manual backup, a download, a
  restore by file name and a restore by upload all worked, with no `EROFS`/`EACCES` in the log.
- Fix the startup log in `server.js`: it says "500 req/min general, 10 uploads/15min", but the real limits are 1000 and 30.
  Build the text from the limiter constants. Done (`RATE_LIMITS`).

---

## Action Plan

Order is by risk, then effort. Each row is one PR.

| PR | Branch | Requirements | Effort | Validation |
|---|---|---|---|---|
| 1 | `feature/restore-safety` | R23, R24 | M | `npm run test:backup:ci`; new legacy-restore WAL test; FD count after 3 restores on staging |
| 2 | `feature/migration-atomicity` | R12 (hardening only; see its correction) | S | Atomicity tests; schema/migration suites; boot against a copy of production DB |
| 3 | `feature/auth-health-fix` | R1, R21 (smoke suite skeleton) | S | Real-app tests (gate on/off) |
| 4 | `feature/auth-hardening` | R2, R3, R4, R7 | M | Auth unit + PBT; manual: login, change password, old token returns 401, 11th attempt returns 429 |
| 5 | `feature/sse-ticket` (done, PR 8) | R5 | S–M | `sseService` / `syncRoutes` tests; two-tab sync check with gate on |
| 6 | `feature/db-pragmas-and-sync-log` (done) | R9, R10, R6, part of R13 | M | Backup suites; `sseService.broadcast` PBT updated |
| 7 | `feature/analytics-sql-aggregates` (done) | R8, R11 | M | Analytics unit + PBT; concurrency tests; cold anomaly timing measured on staging: 1.25 s |
| 8 | `feature/frontend-bundle` (done, PR 9; CSS cleanup open) | R15, R17 | S–M | `vite build` sizes; bundle budget step |
| 9 | `feature/ci-hardening` (done; R21 rest in PR 12) | R19, R20, R22 | M | CI run; `actionlint`; local hardened `docker run` |
| 10 | ongoing | R14, R18, R25 | — | Per file when touched; R25 lint ratchet |

Dependencies:
- PR 1 before PR 6: both touch `db.js` and `backupService`; R10's pragma helper goes into the connection code that R24 reworks.
- PR 3 before PR 4: the real-app harness is reused.
- PR 9 can run any time. Doing it early lets CodeQL watch PRs 1–8.

### Tasks

**Phase 0 — Data safety**
- [x] R23 Legacy `.db` restore via `closeDatabase()` + WAL/SHM cleanup + consistent snapshot; moved into `backupService.restoreLegacyDatabase` (PR 1)
- [x] R24 `initializeDatabase()` stops leaking a handle (it now becomes, or yields to, the singleton) (PR 1)
- [x] R12 Atomic `runMigrations` with `manageTransaction` opt-out (PR 2). The `dismissed_anomalies` recovery step was dropped: it self-heals

**Phase 1 — Security**
- [x] R1 Fix public-endpoint matching; real-app health test (PR 3)
- [x] R2 Auth limiter; min length 8 in `authService.js` and `SecuritySettings.jsx` (PR 4). bcrypt cost deliberately left at 10 (see PR 4 log)
- [x] R3 `auth_token_version` setting bumped on password set/removal; per-session refresh revocation on logout; 30-day session cap (PR 4)
- [x] R4 Skip SSE broadcast for `auth` events (PR 4)
- [x] R5 SSE ticket endpoint; `useDataSync` uses it (PR 8)
- [x] R6 Restore upload `limits` (413) and a pre-extraction cap on the unpacked size (PR 5)
- [x] R7 Cookie `Secure` behind HTTPS and JWT `algorithms` pinned (PR 4); trimmed anonymous health output (PR 11)
- [x] R25 No raw `error.message` in 500 responses: `sendServerError` + lint rule at `error` (PR 10); `asyncHandler` adoption stays in `codebase-quality-remediation`

**Phase 2 — Backend**
- [x] R8 SQL aggregate for `compareToHistorical`; anomaly runs queue; in-flight dedupe in `analyticsCache` (PR 6). Baselines in SQL and a bounded `GET /api/expenses` dropped (see R8)
- [x] R9 Replace `sync_broadcast` row with debug log; update PBT and `REAL_TIME_SYNC.md`; purge old rows (PR 5)
- [x] R10 `applyConnectionPragmas` with `busy_timeout` and WAL; `synchronous` left at `FULL` by decision (PR 5)
- [x] R11 Bind `months` (PR 6)
- [~] R13 Atomic config write done (PR 5); async fs in the restore deliberately not done (see R13)

**Phase 3 — Frontend**
- [x] R15 Chunking, bundle budget (PR 9); bundle analysis done by chunk listing; **CSS cleanup not done**
- [x] R17 Cents-safe expense total (PR 9)

**Phase 4 — CI/CD**
- [~] R19 Lint cap = current count (PR 7). `format:check` dropped (1,195 unformatted files; see R19)
- [x] R20 CodeQL, dependency review, Dependabot `docker`, `--omit=dev` audit gate (PR 7). Not done: SHA-pinning `dorny/paths-filter` (blocked by the repo's allowed-actions list), Hadolint (skipped), first-party actions on major tags (see R20)
- [x] R21 Smoke suite (PR 3: auth gate, cross-site guard, body limits; PR 12: legacy restore), coverage floors and nightly PBT (PR 12, `nightly.yml`)
- [x] R22 Dockerfile and published compose hardening; startup log text (PR 7; compose tested read-only)

### Docs to update with the work

- `docs/API_DOCUMENTATION.md`: SSE ticket endpoint (R5), 429 on auth routes (R2), health response shape (R7),
  default limit on `GET /api/expenses` (R8).
- `docs/features/REAL_TIME_SYNC.md`: `sync_broadcast` removal (R9) and SSE ticket (R5).
- Auth feature doc under `docs/features/` and `docs/guides/USER_GUIDE.md`: password length, rate limit, sign-out
  invalidates sessions, and what Open mode exposes on the LAN.
- `docs/DATABASE_MIGRATIONS.md`: the transactional runner contract and `manageTransaction` (R12).
- `docs/deployment/DEPLOYMENT_WORKFLOW.md` and `docs/development/GITHUB_ACTIONS_CICD.md`: new CI jobs, bundle budget,
  compose hardening.
- Activity log: R3 adds no entity types. Keep `auth_*` events logged once, in the service only.

## Success Metrics

| Metric | At audit | Target | Result (2026-12-02) |
|---|---|---|---|
| Legacy `.db` restore closes the live DB first | no | yes | yes (test + staging) |
| `expenses.db*` handles after 3 restores | grows by 3 | unchanged | unchanged at 4 across 4 restores (staging) |
| Half-applied migration leaves partial changes | possible | no (atomic) | no; migrations applied on a production copy |
| `/api/health` with gate on | 401 | 200 | 200, `{ status, database }` to anonymous callers |
| Failed logins before 429 | about 1000 per minute | about 10 per 15 min | 10 per 15 min |
| Token valid after password change | yes | no | no |
| Refresh token valid after logout | yes | no (access token up to 15 min) | no |
| Token in the SSE URL | access token | none | single-use 30 s ticket (checked in a browser on staging) |
| Unbounded `expenseRepository.findAll()` in services | 3 call sites | 2 (baselines, once per run; and the deliberate global view) | 2 |
| Concurrent anomaly requests → overlapping detection runs | 2 (second degrades) | 0 (queued; identical URLs share one) | 0 |
| Cold `/api/analytics/anomalies` | 6–10 s | not set | 1.25 s on 21,757 expenses (staging) |
| `res.status(500).json({ error: error.message })` sites | 49 | ratcheting to 0 | 0, and ESLint forbids it |
| Main JS chunk | 526 kB | under 400 kB | 297 kB (first download unchanged at 526 kB; React is a cached chunk) |
| Lint warnings / cap | 514 / 587 | cap equals count, then falling | 514 / 514 |
| Code scanning in CI | none | CodeQL + dependency review | CodeQL on every PR; dependency review not yet run on a real dependency change |

## Implementation log

### PR 1 — `feature/restore-safety` (R23, R24)

- **R23.** `backupController.restoreBackup` (legacy branch) now delegates to the new `backupService.restoreLegacyDatabase()`.
  It closes the live connection first (the close checkpoints the WAL, so the `pre-restore-backup-*.db` snapshot holds every
  committed row), removes `-wal`/`-shm`, copies the upload over the database, and re-runs `initializeDatabase()`. If that fails it
  copies the snapshot back. It then re-initialises auth state and logs `backup_restored`, as the archive path does. The
  controller keeps the upload validation and the HTTP responses (404, 400).
- **R24.** `initializeDatabase()` now ends with `adoptAsSingleton(db)`: its connection becomes the process-wide singleton, or is
  closed when a singleton exists or is opening. This also fixes the server's own copy (it kept the handle forever) and the
  extra handles that every restore added (`backupController` and `backupService._checkAndRunPaymentMethodMigration`).
  The spec's planned `reinitializeDatabase()` was not needed.
- **Tests.** New `backupService.legacyRestore.integration.test.js` (WAL-resident data survives into the snapshot, restored data is
  served, a corrupt upload rolls back, and `initializeDatabase()` returns the singleton). One route-level test added to
  `backupController.integration.test.js`. With both fixes reverted, 3 of the 4 new service tests fail.
- **Validation.** `npm run test:backup:ci` (7 suites, 61 tests) and the db/schema/auth/shutdown/controller suites (10 suites,
  200 tests) pass; ESLint reports no new warnings.
- **Left alone (new debt).** The legacy restore does not reload Plaid settings or reset notification state after the swap, which the
  archive restore does. Low impact for a legacy database-only restore; record here rather than widen the PR.
- **Observation.** `initializeDatabase()` is still called twice per restore (the controller and
  `_checkAndRunPaymentMethodMigration` both call it). That is harmless now (the second call closes its extra handle) but is
  redundant; remove it when R13 reworks the restore path.

### PR 2 — `feature/migration-atomicity` (R12, stacked on PR 1)

- `runMigrations(db, migrations = MIGRATIONS)` now applies each migration and records it inside one transaction
  (`applyInTransaction`). The optional second argument exists so tests can inject migrations.
- `plaid_accounts_file_source_v1` and `investments_resp_type_v1` got `manageTransaction: true`: they already own a
  `BEGIN`/`COMMIT` with `foreign_keys = OFF` outside it, which a wrapping transaction would break. All other migrations only
  run DDL, index/trigger and DML statements, which SQLite makes transactional; none uses another connection.
- **Spec correction.** Re-reading the startup order showed the boot loop originally described for the
  `dismissed_anomalies` rebuild cannot happen (see R12). The recovery step planned for that migration was therefore not written,
  and no released migration was edited. A test pins the self-healing behaviour.
- **Docs.** `docs/DATABASE_MIGRATIONS.md` and `database.instructions.md` describe the transactional runner and the
  `manageTransaction` contract. `DATABASE_MIGRATIONS.md` also said migration errors are "swallowed" and the app still starts;
  that was wrong (`applyPendingMigrations` rethrows and `server.js` exits), so it is corrected. It also notes the
  connection hand-over from PR 1.
- **Tests.** `migrations.atomicity.integration.test.js`: a throwing migration rolls back and is not recorded while earlier
  ones stay applied; a `manageTransaction` migration owns its transaction; a guard fails if a migration that turns
  `foreign_keys` off lacks the flag; the interrupted `dismissed_anomalies` rebuild completes with its rows. On the old runner
  3 of these 4 fail (the interrupted-rebuild test passes there too, which is what disproved the boot loop).
- **Validation.** schema, schema PBT, db initialization and fixed-expense link suites: 6 suites, 124 tests pass.
- **Not verified.** I did not boot against a copy of production data, so confirm that on staging before release.
  **Verified 2026-12-02:** the staging container (image `9f80ead`) booted on a snapshot of the production database and applied
  every pending migration (including `plaid_accounts_file_source_v1`, `investments_resp_type_v1` and
  `purge_sync_broadcast_logs_v1`) without error.

### PR 3 — `feature/auth-health-fix` (R1, stacked on PR 2)

- `authMiddleware` now matches `PUBLIC_ENDPOINTS` against `(req.baseUrl || '') + req.path`. Mounted at `/api`, Express strips the
  mount from `req.path`, so the old comparison never matched `/api/health` (or the `/api/auth/*` entries, which only worked
  because `/api/auth` is mounted before the middleware). The `|| ''` keeps bare mock requests in tests working.
- **Reproduced against the real app first:** `GET /api/health` returned 401 with a password set. With the fix reverted, the new
  smoke test fails with exactly that (`expected 200, got 401`).
- **Tests.** New `server.smoke.integration.test.js` drives the app exported by `server.js` (8 tests): open mode; with a password
  set, `/api/health` is public, `/api/expenses` and `/api/version` give 401, a valid token works, `auth/status` and login stay
  public; the cross-site guard refuses a cross-site POST but not a read; the bank file import route is not cut off by the 100 kB
  body limit while another route is. The auth middleware property test now also generates the mounted request shape
  (`baseUrl: '/api'`) that production uses.
- **Other docs.** `backend.instructions.md` now says `PUBLIC_ENDPOINTS` entries are full paths and to test auth against the real app.
- **Validation.** middleware, auth controller/service/routes and activity-log controller suites: 70+ tests pass; ESLint reports
  no new warnings.
- **Still open from R1.** The test in `authMiddleware.integration.test.js` still builds its own app; it remains valid for token
  behaviour but cannot catch mount problems, which the smoke suite now covers.

### PR 4 — `feature/auth-hardening` (R2, R3, R4, part of R7; stacked on PR 3)

- **R2.** `authLimiter` (10 failed attempts per IP per 15 minutes, `skipSuccessfulRequests`) on `POST /api/auth/login`,
  `PUT` and `DELETE /api/auth/password`. New passwords need 8 characters (`authService` and `SecuritySettings.jsx`, shared
  `MIN_PASSWORD_LENGTH`); an existing shorter password still logs in. Decision: bcrypt cost stays 10 (see R2).
- **R3.** Token version, per-session logout revocation, 30-day session cap, refresh checks the gate and the user, and
  refresh tokens are no longer accepted as access tokens (see R3). New settings keys `auth_token_version` and
  `auth_revoked_refresh_tokens` are documented in `DATABASE_SCHEMA.md`.
- **R4.** `auth` events are no longer broadcast over SSE.
- **R7 (part).** Refresh cookie is `Secure` when the request is HTTPS (`req.secure`); `jwt.verify` pins `HS256`.
- **Tests.** New `server.authSessions.integration.test.js` (8 tests, real app): refresh keeps `authAt` and changes `jti`; a
  refresh token is not an access token; logout revokes only that session; the session cap; a password change signs out earlier
  sessions; removing the password makes refresh refuse; the cookie is `Secure` only behind HTTPS; the limiter trips after 10
  failures and leaves `auth/status` and `refresh` alone. One test added to `activityLogService.tabContext.integration.test.js`.
  With the source reverted, 9 of these 9 new tests fail. Fixtures that used passwords shorter than 8 characters were updated
  (`authService` integration, activity-log and property tests; `SecuritySettings` tests).
- **Validation.** Backend unit suite 203 suites / 3,205 tests pass; frontend auth tests (5 files, 76 tests) pass; ESLint, PBT
  guardrails and the raw-fetch check report nothing new.
- **Docs.** `API_DOCUMENTATION.md` (rate limit row, session rules, 429, minimum length, refresh and logout behaviour),
  `DATABASE_SCHEMA.md` (settings keys), `REAL_TIME_SYNC.md` (auth events not broadcast).
- **Upgrade effect to mention in release notes.** Nobody is signed out by the upgrade itself (tokens without `ver` stay valid),
  but changing the password signs out every device, and a password gate user who has a 4 to 7 character password must pick
  8 or more the next time they change it.

### PR 6 — `feature/analytics-sql-aggregates` (R8, R11)

- `expenseRepository.getMonthTotalsByYear` replaces the load-everything loop in `predictionService.compareToHistorical`.
- `anomalyDetectionService.detectAnomalies` queues runs (`_detectionQueue`); the old body is `_detectAnomaliesRun`.
- `analyticsCache`: in-flight sharing per URL, and a generation counter so a response computed before an `invalidate()` is not
  cached.
- `getMerchantTrend`: `months` bound and validated (1 to 600).
- **Corrections found while doing it (see R8):** `GET /api/expenses` without filters is the frontend's global view, so it stays
  unbounded; the anomaly baselines were not moved to SQL.
- **Tests.** `expenseRepository.analyticsQueries.integration.test.js` (11), `analyticsCache.test.js` (5, real Express app),
  `anomalyDetectionService.queueing.test.js` (2). Against the old sources 4 of the 7 cache and queueing tests fail (the other
  3 pass there because they describe unchanged behaviour). The existing prediction, anomaly, merchant and analytics suites
  (44 suites, 654 tests) pass unchanged; the CI-equivalent backend unit run passes (201 suites, 3,180 tests).

### PR 5 — `feature/db-pragmas-and-sync-log` (R9, R10, R6, part of R13)

- **R10.** `applyConnectionPragmas()` in `db.js` sets `foreign_keys`, `busy_timeout = 5000` and WAL, awaited, for both open paths
  (`initializeDatabase`, `openProductionDatabase`). The fire-and-forget WAL statement in `server.js` is gone. A filesystem that
  cannot do WAL logs a warning and keeps the default mode, as before. `synchronous` unchanged (see R10).
- **R9.** `sseService.broadcast` logs at debug level instead of inserting a row; `purge_sync_broadcast_logs_v1` deletes the
  existing rows. The property test's invariant is inverted.
- **R6.** `middleware/restoreUpload.js` (`createRestoreUpload`) gives the restore upload `fileSize` (2 GB), `files: 1` and
  `fields: 5` limits and answers 413; the controller refuses an archive whose entries sum to more than 8 GB before extracting
  anything. Limits live in `config/requestLimits.js`.
- **R13 (part).** `backupService.saveConfig` writes a temp file and renames it.
- **Tests.** `db.connectionPragmas.integration.test.js`, `migrations.syncBroadcastPurge.integration.test.js`,
  `backupController.restoreLimits.integration.test.js` (limits mocked tiny), `backupService.configWrite.integration.test.js`.
- **Test-isolation fix (found while doing this, and by CI).** With WAL on from `initializeDatabase`, a connection leaked by one
  backup test file locked the database for the next file (the files of one run share a process), which broke the restore tests
  with `SQLITE_BUSY`. `jest.setup.js` now calls `closeDatabase()` after every file that sets `SKIP_TEST_DB`. CI then failed two
  tests that passed on Windows, because Linux is stricter about replacing a WAL database under an open connection:
  `backupService.pbt.test.js` (Property 15) imitated a restore by copying the file over `DB_PATH` without closing the live
  connection (the bug PR 1 fixed in the real restore), so it now calls `closeDatabase()` first; and the new legacy-restore
  test was flaky because work left dangling by earlier files can reopen a connection to the shared test database. The new
  real-database tests (`legacyRestore`, `connectionPragmas`) therefore run in their own `CONFIG_DIR` (set, then
  `jest.resetModules()`, because `jest.setup.js` has already loaded `config/paths`). Production has a single connection since
  PR 1, so none of this affects the app.
- **Checking on Linux locally.** CI runs Ubuntu, so Windows-only passes are not enough for file and locking behaviour. A
  `node:22-trixie` container (the prebuilt `sqlite3` needs glibc 2.38 or newer; `node:22` is Debian 12 and fails to load it)
  with a copy of the repo and `npm ci` runs `npm run test:backup:ci` in about 2 minutes. On it the backup suites pass three
  times in a row except `backupService.activityLog.integration`, which only passes when an earlier suite has created the real
  database file (a pre-existing order dependency; CI's order satisfies it).
- **Validation.** CI-equivalent backend unit run (199 suites, 3,156 tests), `test:backup:ci` (8 suites, 64 tests) pass.
  `test:pbt:ci`: 134 of 135 suites pass; `activityLogService.cleanup.pbt` fails on this machine with 30 s timeouts **identically
  on a clean `main` worktree** (3 tests, about 130 s), so it is a pre-existing local slowness, and CI runs it fine.
- **Naming note.** New tests that touch the real database or config use `*.integration.test.js` so CI's
  `backup.*(integration|pbt)` pattern runs them serially in the PBT shard 1, not in the parallel unit shards.

### Unplanned: `tar` advisory blocking the image build (`fix/tar-8-advisory`)

- **Symptom.** After #584 merged, the CI run on every push to `main` failed at "Run Trivy vulnerability scan" in the "Build and
  Push to GHCR" job, so **no image was published for #584 to #588**. Trivy reported one HIGH finding: `tar` 7.5.24,
  CVE-2026-140252 ("UnpackSync never completes sync-stream extraction after any failing entry"), fixed in 8.0.0. It was a
  newly published advisory, not caused by any of these PRs (`npm audit` in the PR checks did not list it yet).
- **Reachability.** The app only uses the async `tar.create`, `tar.extract` and `tar.list`, not `UnpackSync`, so it was not
  exploitable here; the gate fails on any HIGH regardless.
- **Fix.** `tar` is now `^8.0.5` and `overrides` forces it for `sqlite3` and `node-gyp`, which carry their own copy (bumping only the
  direct dependency would have left a nested 7.5.24 for Trivy to flag). `npm audit` reports 0 vulnerabilities.
- **Verified.** The archive and backup suites pass (24 + 66 tests); an image built from this branch runs, and a backup, a
  download and a restore by upload work with `tar` 8.0.5; Trivy 0.57.1 (the version CI uses) on an uncached build reports 0
  findings for both the OS and Node packages. (A cached local build showed 4 stale OpenSSL findings; an uncached build
  upgrades them, as CI's does.)
- **Not verified.** Linux CI for the backup suites on `tar` 8 (they pass on Windows); CI on this PR covers it.

### PR 7 — `feature/ci-hardening` (R19, R20, R22)

- **CI.** Lint cap 514 (was 587). The security audit blocks on production dependencies only and lists dev-dependency
  advisories in the job summary.
- **New workflows.** `codeql.yml` and `dependency-review.yml` (see R20). CodeQL ran on this PR and passed; the dependency
  review only runs when a `package.json` or lockfile changes, so its first real run is the next dependency PR (it needs the
  repository's dependency graph, which should be on for a public repository).
- **Dockerfile.** `npm rebuild esbuild` removed; base image pinned by digest; Dependabot `docker` ecosystem added.
- **Compose.** `docker-compose.ghcr.yml` hardened (read-only root, `/tmp` tmpfs, no capabilities, no-new-privileges, obsolete
  `version` key removed). Verified with a real hardened `docker run` (see R22).
- **`server.js`.** The startup log line is built from `RATE_LIMITS`, which the limiters also use.
- **Validation.** `actionlint` (v1.7 container) clean on every workflow; the CI-enforcement script tests (8 suites, 89 tests)
  pass; ESLint is at the cap (514, exit 0); a local `docker build` succeeds; CI on the PR passed.
- **Found by CI (see R20):** the repository's allowed-actions list names `dorny/paths-filter` by tag, so a SHA-pinned reference
  stopped the whole CI workflow from starting; it was reverted to `@v4`.
- **Follow-up (CodeQL on test code).** The `CodeQL` check (code scanning's "new alerts" gate) failed two later PRs on
  `js/missing-rate-limiting` and `js/bad-tag-filter`. One finding was in production code and was fixed there; another was in
  `authMiddleware.integration.test.js`, whose hand-built app has routes with no limiter by design (and the same alert was already
  open on `main`). `.github/codeql/codeql-config.yml` now excludes test files and fixtures from analysis.

### PR 11 — `feature/health-output` (R7, remainder)

- `authMiddleware` verifies an optional Bearer token on public endpoints (sets `req.user`; failures are ignored).
- `GET /api/health` returns `{ status, database }` to anonymous callers when a password is set; version, uptime, image details,
  `sseConnections` and the failure reason need a valid token (open mode: everyone).
- **Tests.** Two new smoke tests through the real `server.js` (anonymous body is exactly `status` + `database`; a signed-in
  caller gets the details; a bad token is anonymous). Both fail against the old code.
- **Docs.** `API_DOCUMENTATION.md` (endpoint table and the health section).

### PR 9 — `feature/frontend-bundle` (R15, R17)

- **`vite.config.js`.** `build.rolldownOptions.output.codeSplitting` groups for `react`/`react-dom`/`scheduler` and
  `react-plaid-link`. Main chunk 526 kB → 297 kB; the Vite size warning is gone.
- **Bundle budget.** `scripts/check-bundle-size.js` reads the Vite manifest (`vite build --manifest`), follows the entry chunk's
  static imports, and compares the entry chunk, the up-front JavaScript and the up-front CSS with `bundle-budget.json`
  (entry JS 340 kB, initial JS 600 kB, initial CSS 320 kB; measured 297 / 526 / 281). It runs after the build in the
  `frontend-build` job (which builds with `--manifest`; the Docker image is built without it), and
  `bundle-budget.json` is in the `shared` path filter. Run against the old 526 kB build it fails; against the new one it
  passes. `scripts/__tests__/check-bundle-size.test.js` covers the import walk and the limits. (A first version parsed
  `index.html` with a regular expression; CodeQL's `js/bad-tag-filter` flagged it, and the manifest is more exact anyway.)
- **`ExpenseList.jsx`.** List total and day totals summed in cents (R17).
- **Validation.** `src/components/expenses` suite (260 tests) passes; ESLint at the cap (514); CI-script tests (9 suites) pass.
- **Not done.** Dead-CSS cleanup (281 kB global CSS). Left as a follow-up that needs real coverage data, not guesses.

### PR 8 — `feature/sse-ticket` (R5)

- **Backend.** `services/sseTicketService.js` (random 32-byte tickets, single use, 30 s, in memory, bounded to 200);
  `POST /api/sync/ticket` (60 requests per minute per IP, Bearer auth + cross-site guard; the limiter was added after CodeQL
  flagged `js/missing-rate-limiting` on the route, which is mounted ahead of the global limiter);
  `sseAuthMiddleware` consumes a ticket and no longer accepts
  `?token=`. `server.js` mounts `syncRoutes` directly; the routes carry their own auth.
- **Frontend.** `useDataSync.connect()` stays synchronous in open mode (so the 13 existing hook suites are untouched). With a
  password it requests a ticket through `authAwareFetch`, then opens `?ticket=`. A `connectSeqRef` counter plus the
  hidden/unmounted flags drop a ticket that arrives after the tab was hidden, the hook unmounted or a newer connect started,
  so at most one stream opens. A failed ticket request uses the existing backoff and a dropped stream asks for a fresh ticket.
- **Tests.** `sseTicketService.test.js` (single use, expiry, uniqueness, bound); `server.syncTicket.integration.test.js` (real
  app on a socket: ticket needs Bearer, cross-site refused, `no-store`, stream refuses no ticket / the access token / a reused
  ticket, opens with a ticket; 4 of 7 fail against the old sources); `useDataSync.ticket.test.js` (7; 6 fail against the old
  hook); the two existing SSE-auth test files were rewritten for tickets.
- **Found while doing it.** My PR 6 test `getMerchantTrend months` failed when run on 2 December in a US timezone: it parsed
  `'YYYY-MM-DD'` with `new Date()` (UTC) and then read the local month, which lands a month early west of UTC. It now builds
  the dates from local parts and passes in UTC, New York and Auckland. (The repo's checklist warns about exactly this; I
  should have caught it in review.)
- **Validation.** CI-equivalent backend unit run and the full frontend suite (273 files) pass; ESLint is still at the cap
  (514); the raw-fetch check is clean.
- **Release note.** With a password set, open tabs from before the upgrade will not reconnect until reloaded.

### PR 10 — `feature/error-message-leak` (R25)

- **Helper.** `sendServerError(req, res, error)` in `middleware/errorHandler.js`; `errorHandler` and the helper share one
  `respond()`, so logging and the client message cannot drift apart.
- **Migration.** 50 sites in 11 files (`backup`, `expense`, `fixedExpense`, `income`, `investment`, `investmentValue`,
  `loan`, `loanBalance`, `loanPayment`, `reminder`, `billingCycle`). None of those catches logged the error before; they do now.
- **Guard.** ESLint `no-restricted-syntax` (error) for `res.status(500).json({ error: <x>.message })` in `backend/`. The lint
  count stays at the 514 cap.
- **Tests.** Two for `sendServerError` (generic body plus log; an `expose` error still shows its message); four existing
  controller tests that asserted the leaked text now assert `Internal server error`.
- **Validation.** CI-equivalent backend unit run (203 suites) and the backup suites pass; the one failure on this branch is the
  timezone test that PR 8 fixes.

### PR 12 — `feature/nightly-checks` (R21, rest)

- **`nightly.yml`** (05:23 UTC, plus manual with a case count): three PBT shards at `FAST_CHECK_NUM_RUNS=200` (shard 1 also runs the
  serial backup suites), and a `Coverage Floors` job (one serial `jest --runInBand --coverage` run). Not a required check.
- **Floors** (`backend/coverage-floors.json`, statements/branches/functions/lines, a few points under what was measured):
  `middleware/` 70/55/75/70 (measured 73/62/81/73), `authService.js` 84/84/90/84 (87/88/95/88), `backupService.js` 75/50/85/75
  (79/58/91/79), `database/` 75/55/80/75 (79/64/86/81). No global threshold.
- **Why a config file.** Jest silently ignores path-keyed `--coverageThreshold` given on the command line (tested: exit 0 with
  coverage at 3%); `backend/jest.coverage.config.js` loads the floors, and that is the only way they are enforced. They are
  not in `package.json` because `npm run test:coverage` skips the backup suites, so `backupService` would always miss.
- **Smoke test.** `server.backupRestore.integration.test.js`: legacy `.db` restore through the real app (gate, upload field,
  format check, restored data served, snapshot kept). It runs against its own config directory and, having "backup" in its
  name, in CI's serial backup run.
- **Found while doing it.** A request refused with 401 before its upload is read resets the client's connection (`ECONNRESET`)
  if the body is large, so the gate test uploads a tiny body.
- **First real run.** A new workflow can only be dispatched from the default branch, so this was checked after merge: the
  first run was red and led to three fixes (PR 13–15 below); the third run was green. The coverage command was also run end to
  end in a `node:22-trixie` container beforehand.

### PR 13 — `fix/nightly-pbt-timeouts` (#599) and PR 14 — `fix/top-n-tiebreak` (#600): what the first nightly found

The first manual run of `nightly.yml` on `main` (run 47024154417, 200 cases) was red, which is what it is for:
- **Coverage Floors passed** on GitHub, so the floors and `jest.coverage.config.js` work.
- **Shard 2: `activityLogService.cleanup.pbt.test.js` timed out** (fixed 30/45 s jest timeouts against a runtime that grows with
  the case count). Not a defect in the code. The file's timeout now scales with `FAST_CHECK_NUM_RUNS` (#599); verified on Linux
  at 200 cases (9 tests, 18.5 min).
- **Shard 1: a real counterexample in the monthly summary** (seed 12345, case 71): two categories tied at $0.11 for 5th place.
  `ORDER BY total DESC LIMIT 5` has no defined order for ties, so the summary could swap tied categories or merchants between
  loads. Both queries now order by the displayed (rounded) total and then by name, and the counterexample plus a merchant
  version of it are pinned as examples; both failed before the change (#600). Other `ORDER BY total DESC LIMIT n` queries were
  not audited.
- **Shard 1's serial backup suites were skipped** because the step before them failed; the re-run after both fixes covers them
  (result below).

### PR 15 — `fix/pbt-timeout-global` (#601)

The second nightly run (after #599 and #600) was green except shard 3: `expenseService.filtering.pbt.test.js` timed out on the
45 s CI timeout (it had passed in the first run). Same cause as #599, so `jest.setup.js` now sets
`max(base, FAST_CHECK_NUM_RUNS × 2 s)` for every suite instead of fixing files one by one; at 15 cases nothing changes.
Verified on Linux at 200 cases (6 tests, 6 min).

**Third nightly run, on `main` after #599, #600 and #601 (run 47033472026): all four jobs green** — three PBT shards at 200
cases (shard 1 with the serial backup suites) and Coverage Floors (every floor met).

### Close-out, 2026-12-02

- **Verified on staging** (image `9f80ead` on a snapshot of the production database, 21,757 expenses):
  - the migrations applied without error;
  - cold `/api/analytics/anomalies` took 1.25 s (it was 6–10 s);
  - the handle count on `expenses.db*` stayed at 4 across four successful legacy restores (a failed one rolled back cleanly);
  - cross-tab sync works in open mode and with a password set, in a real browser: `POST /api/sync/ticket`, a stream opened with
    a single-use ticket, and a second tab's change appeared in the open page ("↻ Expenses updated"). A reused ticket, the access
    token in the URL and a ticket request without a Bearer token all returned 401; logins produced no sync event; an anonymous
    `/api/health` returned only `status` and `database`.
  - the staging container logs a non-critical `EPERM` when it tries to `chmod /config/invoices` on the Windows bind mount
    (capabilities are dropped); the app is unaffected and it is not caused by this work.
- **Housekeeping done:** the git-ignored local result files (`coverage/`, `test-*.txt`, `vitest-output.txt` and similar) were deleted.
- **Left open on purpose, none blocking:**
  - dead-CSS cleanup (R15): global CSS is still 281 kB; it needs per-selector coverage data, and removing CSS blind risks
    visual regressions;
  - the Prettier `format:check` gate (R19) needs a decision: reformat 1,195 files, or remove the unused Prettier setup;
  - SHA-pinning `dorny/paths-filter` (R20) needs the repository's allowed-actions list widened; Hadolint and Trivy `fs` mode on
    PRs were optional and skipped;
  - the restore's synchronous fs calls (R13) were left alone because the code works and the change touches about 70 calls;
  - Dependency Review has not yet run on a real dependency change (it triggers only on `package.json` or lockfile changes);
  - R14 (repository helper) and R18 (mega-component splits) are per-file work for whoever touches those files, not part of this spec.

## Cross-check log

Second pass, 2026-12-01: every finding was re-read in source.

| Item | Change | Evidence |
|---|---|---|
| R4 | **Corrected**, M → L: no unhandled rejection | `activityLogService.logEvent` wraps everything in `try/catch` (~31–80) |
| R6(b) | **Rejected**: PDF signature is checked before storage | `invoiceService.js:61`, `creditCardStatementService.js:104` |
| R11 | **Corrected**, M → L: `months` already validated 1–60 | `merchantAnalyticsController.js:93` |
| R12 | **Upgraded**, M → H: boot loop on half-applied rebuild (**retracted in the implementation pass, now L**: `schema.js` recreates the dropped table before migrations run, so the rebuild self-heals; a test pins it) | `schema.js` ~238 (`CREATE TABLE IF NOT EXISTS dismissed_anomalies`); `db.js` `initializeDatabase` runs `ALL_STATEMENTS` before `runMigrations` |
| R16 (Plaid status duplicates) | **Rejected**: requests in the same task are already shared | `plaidApi.getPlaidStatus` (~33–48) |
| R1 | **Clarified**: latent in production (Open mode); CI cannot catch it | production `healthy`; `ci.yml` ~1037–1053 |
| R2 | **Added**: frontend duplicates the 4-char rule | `SecuritySettings.jsx:18` |
| R3 | **Added**: refresh tokens replayable (no `jti`) | `authService.js` ~355–370 |
| R8 | **Added**: singleton per-run cache race; no in-flight dedupe; unbounded `GET /api/expenses` | `anomalyDetectionService.js` ~273–279, ~571, ~3294; `analyticsCache.js` ~60–79; `expenseController.js` ~135 |
| R9 | **Added**: consumers to update | `REAL_TIME_SYNC.md:148`; `sseService.broadcast.pbt.test.js` |
| R22 | **Added**: compose file is a release asset | `ci.yml` ~894–931 |
| R23 | **New**, H: legacy restore overwrites the live DB | `backupController.js` ~301–313 vs `backupService.js` ~610–623 |
| R24 | **New**, M: connection leaks | `db.js` ~50–125; `backupController.js` ~275, ~313; `backupService.js` ~1070 |
| R25 | **New**, L–M: 49 raw 500 messages | grep `status(500).json({ error: error.message` in `controllers/` and `routes/` |

## Rejected / Not Re-logged

- "Plaintext secrets in the repo": not found. `.env`, `secrets/` and databases are git-ignored and in `.dockerignore`
  (`**/.env*` at any depth).
- "Provider values not memoized" and "ExpenseList renders every row": false. Contexts are memoized and the list is paginated.
- "No SSE keepalive": false. `syncController.js:40` sets a keepalive interval.
- "Dependency vulnerabilities": none. `npm audit --omit=dev` was clean for both packages on 2026-12-01.
- "Path traversal in restore": false. `restoreFromArchive` uses a strict `^[A-Za-z0-9._-]+$` whitelist plus a resolved
  path prefix check (`backupController.js` ~186–205). node-tar 7 strips `..` and absolute entry paths by default.
- "PDF uploads trust the client MIME type": false. See R6.
- "Duplicate `/api/plaid/status` requests": false within a task. See the cross-check log.
