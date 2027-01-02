# Tech Debt

Small, local items that don't belong to any phase of the plan of record.

> **Plan of record:** all architecture, code-quality and UX-debt work (error handling, validation, transactions, money,
> data fetching, routing, design system, backend domains, analytics performance) is tracked in
> [specs/architecture-modernization/spec.md](../specs/architecture-modernization/spec.md). Its Traceability Matrix lists
> where each item from earlier versions of this file went (consolidated 2026-12-11; the full previous text is in git
> history).

## Rules

- An item belongs here only if it is **one PR or less, local, and unrelated** to any phase in the plan of record.
  Otherwise add it to that spec's Findings and assign it a phase.
- When you fix an item, delete it here and note it in the PR. Don't keep a "done" list.
- Verify against current source before starting; these items are not re-checked regularly.

## Backend

- **Centralize magic numbers**: backup size limits, token expiry, interest divisors → named constants in
  `backend/utils/constants.js` (or the owning module).
- **Extend log redaction** beyond tokens: amounts, file paths, personal data. Start from the redaction rules in
  `backend/config/logger.js`.
- **Restore uses synchronous fs calls** (~70 calls in the restore path; codebase-audit-2026-12 R13). It works; switch to
  `fs.promises` only when the restore code is next touched.
- **A browser download can skip that night's backup**: `performBackup` sets `lastBackup` for downloads too, and the
  scheduler skips a run less than 5 minutes after `lastBackup`. Record it only for backups kept in the backup folder.
- **`restore-archive` answers a generic 500 for a damaged stored archive**, and doesn't check its unpacked size, while an
  uploaded archive gets a 400 or 413. Share the upload path's checks in `backupFileService`.
- **Restore archive checks**: accept only regular files and directories when an archive is validated, for uploaded and
  stored archives alike.
- **Backup downloads have no limit of their own**: give `GET /api/backup` a rate limit and cap simultaneous builds.
- **Restoring a config doesn't restart the backup scheduler**: the old timer stays (or none runs, if backups were
  off) until it next fires, the settings are saved, or the server restarts.
- **Invoice and billing-cycle PDF downloads stream with a bare `pipe`** (`invoiceController`, `billingCycleController`):
  a client that leaves doesn't close the file, and a read failure part way through leaves the response hanging.
  `creditCardStatementController.streamStatement` handles both; share it from a util when these are touched.
- **Saving a balance for a month that already has one returns the wrong `id`**: `loanBalanceRepository.upsert` answers
  with `lastID`, which SQLite doesn't change when it updates a row. The `loan_balance_updated` event gets the same id.
- **Deleting a balance entry doesn't recalculate later estimated months**: `loanBalanceController.deleteBalance` calls the
  service without the loan ID, and the service only recalculates them when it gets one. Use the deleted row's `loan_id`.
- **`preserveAmount` in `loanPaymentRepository.update` only decides the shape of the result** (full row or four fields),
  now that the read and the write share a transaction. Return one shape and drop the option.
- **Confirming income from the bank undoes by hand and shows raw error text**: `plaidReviewService.matchToIncome` removes
  the link itself when saving the amount fails, and answers 500 with the database message. Run it in one transaction like
  `matchToFixedExpense`.
- **Projected payoff date can be a month late**: `mortgageInsightsService` adds months to today with `setMonth`, so on the
  29th-31st it can overflow (Jan 31 plus one month is Mar 3). Use `addMonths` from `utils/dateUtils.js`.
- **Default first payment date can skip a month**: `mortgageService.generateAmortizationSchedule`, without a linked due
  day, adds a month to today the same way (Oct 31 gives Dec 1, then the 1st of every month). Clamp the first date and keep
  today's day as the due day.
- **Anomaly detection groups some expenses under the wrong month**: `anomalyDetectionService` parses `YYYY-MM-DD` with
  `new Date()` and reads local `getMonth()`, so west of UTC the 1st counts toward the previous month. Read the month from
  the string.
- **Merchant trend starts mid-month**: `expenseRepository.getMerchantTrend` filters from `date('now', '-N months')`, so
  the oldest month is only partly counted. Start from the first of that month.
- **Missing-cycle walk repeats a month**: `cycleGenerationService.getMissingCyclePeriods` steps back with `setUTCMonth`,
  so from the 29th-31st it can check one cycle twice and look back one month less. No month is skipped and the unique
  constraint rejects the duplicate, but it logs a warning.

## Frontend

- **Editing a loan payment previews it as a second payment**: `LoanPaymentForm.jsx` subtracts the entered amount from a
  balance that already includes the payment being edited, so "Projected After Payment" is too low (saving is correct).
  Hide the projection while editing, or add the original amount back first.
- **The mortgage rate editor loses keyboard focus after an error**: `MortgageTabbedContent.jsx` disables the input while it
  saves. Focus it again when saving fails.
- **A skipped auto-log suggestion comes back on the next live refresh**: `SummaryPanel.jsx` only drops it from its state,
  and the refresh loads the list again.
- **Rate History chart shows `NaN%`** in `MortgageTabbedContent.jsx` when a stored mortgage rate isn't numeric. Leave the
  point out, or say the history is unavailable as the balance and equity charts do.
- **A negative net worth has no minus sign on the Annual Summary**: `AnnualSummary.jsx` formats `Math.abs(netWorth)` and
  only the colour shows that it is negative (the Balance card at least says Deficit).
- **Login logo lacks `width`/`height`** in `LoginScreen.jsx` (minor layout shift).
- **Duplicate billing cycle message never shows**: `BillingCycleHistoryForm.jsx` detects a duplicate by looking for
  "duplicate" in the error message, which the 409 message ("Billing cycle record already exists for this period") has
  never contained. Key it on the 409 status (`ApiError.status`) instead.

## Docs

- **`PLACE_NAME_STANDARDIZATION.md` API section is stale**: it documents `/api/place-names/*` paths, a `preview`
  endpoint that doesn't exist and old request/response shapes. The real endpoints are
  `GET /api/expenses/place-names/analyze` and `POST /api/expenses/place-names/standardize` (`{ updates: [{ from, to }] }`).

## Tests

- **`BankImportButton.test.jsx` "opens on the requested tab from openBankImport" flakes in CI** (failed once on
  #634, 2026-12-12; passes locally): it waits with the 1 s `findByTestId` default for a lazily imported modal, which a
  loaded CI runner can exceed. Pre-load the lazy module in the test or pass a longer `timeout`.
- **`backupController` happy-path restore integration test** can exceed the 30s Jest timeout under parallel load
  (passes alone in ~37s). Raise its per-test timeout.
- **`loanPaymentService.balanceOverride.pbt.test.js` times out late in a long local run**: about 2 s alone, over the 30 s
  limit as the last of 75 suites in one process. It reloads every module for each random case. Load the services once and
  reset only the database.
- **`activityLogService.cleanup.pbt.test.js` times out locally** (4 tests at 30s under `test:pbt:parallel`, and the
  suite alone ran over 20 minutes on 2026-12-11) while passing in CI. It is database-bound; find what makes it slow on
  Windows (likely per-case inserts on the shared test DB) before raising timeouts.

## CI / DevOps

- **Jest's own glob/minimatch are flagged by Dependabot** (glob 13.0.7 / 10.5.0, minimatch 10.2.6 / 9.0.9, from
  `jest@30.5.2`, the latest; alerts dismissed as tolerable risk on 2026-12-11). Dev-only: the runtime image installs with
  `--omit=dev`, and the advisories concern glob patterns the tests themselves supply. Re-check when Jest releases a
  version on glob ≥ 14.0.6 / minimatch ≥ 11.0.8; don't force the majors with `overrides`.
- **Compiling `sqlite3` from source would fail.** The backend's `tar` override gives `node-gyp` 12 (via `sqlite3`) tar 8,
  whose `extract()` no longer accepts node-gyp 12's streaming call. Only matters when no prebuilt `sqlite3` binary fits
  (e.g. a new Node major). node-gyp 13 supports tar 8: try overriding it for `sqlite3`, and test a source build.

- **Cache `node_modules` across jobs** (installs run 6×: 2 unit shards, 3 PBT shards, frontend). `actions/cache` keyed
  on the lockfile hash, or a setup job that uploads `node_modules` as an artifact.
- **PR comment with test timing delta** against `main`.
- **SHA-pin `dorny/paths-filter`** (codebase-audit-2026-12 R20). Needs the repository's allowed-actions list widened.
- **PBT result caching** for deterministic-seed shards, keyed on source + test hash.
- **Trivy results as SARIF** for the GitHub Security tab.
- **Dependency Review** has not run on a real dependency change yet; check its output on the next `package.json`
  change.

## Docs / Config

- Drift between docs and config around versioning and local port defaults; fix when editing adjacent docs.
