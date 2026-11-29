# Expense Tracker Audit Checklist

Layer-specific, high-signal checks. Confirm each finding against source before reporting.

## Backend (Express / Node / SQLite)

### Async & error handling
- [ ] Async route handlers use `asyncHandler(...)` OR controllers consistently
      `try/catch`. Flag blanket `res.status(400)` catch-alls that hide 500-class errors.
- [ ] No unawaited promises that should be awaited; no missing `await` on
      service/repository calls.
- [ ] Fire-and-forget calls (e.g. `activityLogService.logEvent(...).catch(...)`)
      are intentional and errors are at least logged — not silently swallowed.
- [ ] Multi-step writes (expense + activity log, backup + config restore) use a
      transaction or are idempotent; otherwise flag partial-state risk.

### SQL & data
- [ ] All queries parameterized (`?` placeholders) — no string concatenation of
      user input into SQL.
- [ ] Filter params (year/month/id) validated as integers/ranges before use.
- [ ] No N+1 queries: `for (const x of items) { await repo.findById(...) }` should
      usually be `Promise.all(items.map(...))`.

### Security
- [ ] Path traversal in file handling (invoices, backups, statements): resolve with
      `path.resolve` + verify with `path.relative(base, target)` not containing `..`;
      consider `fs.realpathSync` for symlinks. `filename.includes('..')` is insufficient
      (URL-encoding bypass) — prefer a strict filename whitelist regex.
- [ ] Auth middleware (`backend/middleware/authMiddleware.js`): understand Open_Mode
      vs Password_Gate. Note absence of resource-ownership checks (acceptable for
      single-user, but flag if schema implies multi-user).
- [ ] CORS (`server.js`): `CORS_ORIGIN` unset disables protection — flag for prod.
- [ ] No secrets/sensitive amounts/paths logged at info level without need.

### Smells / refactor
- [ ] `console.*` in backend prod code → should use `config/logger.js`.
- [ ] Repository boilerplate (`new Promise((res,rej)=>db.run/get/all))` duplicated
      across ~40 repos → candidate for a `BaseRepository`.
- [ ] God methods in services (e.g. `expenseService.createExpense` doing validation
      + future months + balance updates + logging) → extract private helpers.
- [ ] Magic numbers (sizes, expiries, rates) → centralize constants.
- [ ] Inline validation duplicated instead of using `backend/utils/validators.js`.
- [ ] Dead catch branches: after removing a `throw` from a service, the matching
      `if (error.message === '...')` in the controller is unreachable. Audit
      controller catch blocks whenever service throws change.
- [ ] Duplicate activity log events: if a helper (e.g. `createPaymentFromFixedExpense`)
      already calls `activityLogService.logEvent`, the caller must NOT log again.
      Check for double-fire patterns on `'auto_payment_logged'`, `'expense_created'`, etc.
      Also check controller + service pairs logging the SAME `event_type`.
- [ ] Every POST/PUT/PATCH/DELETE route reaches a `logEvent` call, including bulk/copy,
      activate (not just deactivate), settings and on-read writes. No-op bulk operations
      should not log. Pass `req.headers['x-tab-id']` through so the originating tab
      ignores its own SSE broadcast.
- [ ] The `entity_type` of a new event is routed by `frontend/src/hooks/useDataSync.js`
      (directly or via `ENTITY_TYPE_ALIASES`), and a window `syncEvent` type has at least
      one `useSyncEvent` consumer; otherwise other tabs never refresh.
- [ ] Background jobs that change what a screen shows (syncs, balance refreshes,
      re-attachments) log an event when they change something, even if the change isn't one
      of the counted kinds; otherwise open views stay stale.

### Plaid / bank import
- [ ] Data read from a Plaid response is only present when Plaid sends it (e.g.
      `/transactions/sync` `accounts` only lists accounts with transactions in that page).
      Don't treat "missing" as "unchanged" or "zero".
- [ ] Reconciliation logic (card balance check) names every way the two sides can differ;
      list what each query excludes (`removed_at`, linked rows, fixed-expense matches,
      clamped balances) and check those cases fall into a named cause, not "unexplained".
- [ ] Plaid errors never suggest Disconnect for a login problem (costs a Trial slot and
      duplicates history); `LOGIN_CODES` → Reconnect.
- [ ] Link tables with a "no-op" mode (e.g. reimbursement `alreadyEntered`, `applied_amount = 0`):
      the capacity check counts every link's claimed amount, not only what it changed; a second bank
      row on the same expense must not re-claim it. Hand edits to a linked expense (amount, original
      cost, payment method) between apply and undo: does undo still land somewhere sensible?
- [ ] A new route that carries a whole file/CSV as JSON is covered by the larger body limit
      (`config/requestLimits.js`, mounted before the default parser in `server.js`); a router-level test
      with a tiny body will not catch a 413.
- [ ] Routes placed above the `isEnabled()` 503 gate never reach `plaidClient()`; trace each handler's
      service for Plaid calls. Every remaining `isEnabled()` guard: does it guard a Plaid call, or "any bank
      data"? (see file-only accounts, `countFileAccounts`).
- [ ] Anything that can render without Plaid keys must not call `usePlaidLink`/`usePlaidLinkFlow` (the hook
      loads Plaid's CDN script on mount).
- [ ] A nullable `plaid_accounts.plaid_item_id` (`source = 'file'`): every query joining `plaid_items`
      either intentionally drops file accounts or uses LEFT JOIN; counts/lists exclude accounts whose
      payment method was deleted. File-format converters validate real calendar dates, not just shape.

### Loan / LOC subsystem
- [ ] After removing loan-type exclusions (e.g. `loan_type !== 'line_of_credit'`),
      ensure ALL downstream paths are cleared: controller, service, reminders,
      auto-payment-logger, fixed-expense modal, frontend detail views, tests.
- [ ] `balanceOverride` from request body: guard `parseFloat` with `!= null`
      check — `parseFloat(null)` → NaN triggers spurious validation errors.
- [ ] Date construction from `payment_due_day`: MUST clamp to month length with
      `Math.min(dueDay, new Date(year, month, 0).getDate())`. Without this,
      day 29/30/31 produces invalid dates in short months.
- [ ] LOC `currentBalance` is a snapshot from `loan_balances` table, NOT derived
      from payments. Any overpayment validation using this value would be incorrect
      for LOC — document/comment this semantic gap at the prop-passing site.
- [ ] Auto-logging linked fixed-expense payments must go through
      `loanPaymentService.createPayment` (not `loanPaymentRepository.create` directly).
      The service performs the mortgage auto-snapshot + shared validation; bypassing it
      leaves stale `loan_balances` anchors and causes historical-balance discrepancies
      for mortgages. Check `autoPaymentLoggerService.createPaymentFromFixedExpense`.
- [ ] Compare sibling controller actions (create vs update) for guard drift on the
      same optional body field (e.g. `balanceOverride`): create may guard
      `!= null && !== ''` while update only checks `!== undefined`, letting explicit
      `null` reach `parseFloat(null) → NaN`.

## Frontend (React / Vite)

### Effects & lifecycle
- [ ] `useEffect` dependency arrays include every captured value — but VERIFY the
      array; do not assume it's empty. Watch for genuinely stale closures.
- [ ] Cleanup present: `removeEventListener`, AbortController, SSE/interval teardown.
- [ ] `isMounted` guards before `setState` after await; better, AbortController to
      actually cancel in-flight requests and avoid out-of-order responses.
- [ ] Duplicated fetch logic (e.g. main effect + an `expensesUpdated` listener that
      re-implements the same fetch) → extract a shared fetch function/hook.
- [ ] No state mutation; correct, stable list `key`s.
- [ ] Form/editing state reset when the underlying entity changes: if a detail
      modal (e.g. `LoanDetailView`) shows an entity-scoped form, the `useEffect`
      that loads new entity data must also clear editing state (e.g.
      `setEditingPayment(null)`, `setShowForm(false)`). Otherwise stale form data
      from a previously-viewed entity persists.
- [ ] Redundant/dead conditions: when removing a feature-gate branch, verify that
      surrounding boolean logic is simplified (common: `(A || B) && A` → just `A`).
- [ ] Consumers of month-scoped carry-forward endpoints (`/api/budgets`,
      `/api/budgets/allocations`) must not require/key/dedupe on `id`: carried-forward
      rows have none (`carriedForward: true`). Use category/name as identity.
- [ ] After a mutation, every piece of state derived from the server is refreshed
      (e.g. list AND summary), not just the list via a local `filter`.
- [ ] Clickable children inside a `role="button"` container have their own
      `onKeyDown` (Enter/Space + `stopPropagation`), matching their `onClick`.
- [ ] A clickable banner's own `onKeyDown` ignores keys from its children
      (`if (e.target !== e.currentTarget) return;`), or Enter on the × dismiss button runs
      the banner action instead.

### Theme & presentation
- [ ] New CSS uses theme tokens (`--bg-card`, `--bg-subtle`, `--text-*`, `--border-*`) or
      has a `:root[data-theme='dark']` override. Light-only palettes (`--financial-*`) and
      hard-coded tints (`#f8f9fa`, `#fff3e0`, `#e3f2fd`) leave white blocks in dark mode.
- [ ] Grouped selectors edited in both themes: every selector in a dark block carries
      the `:root[data-theme='dark']` prefix.
- [ ] Money that can be negative uses `formatCAD` (`formatCurrency` renders `$-12.00`).
- [ ] The same label shows the same number everywhere (e.g. a card table's "Statement"
      vs the detail view's "Statement Balance"), and a label says what is computed
      ("pending" vs "future-dated").

### Data layer
- [ ] All requests via `authAwareFetch`/`apiClient` (per `config.js`), not raw `fetch`.
      Run `scripts/validate-no-raw-fetch.js` mentally / flag violations.
- [ ] Consistent API pattern — flag mixing `apiClient`, `authAwareFetch`,
      `fetchWithRetry` arbitrarily.
- [ ] Failed fetches surface an error state/retry to the user, not silent `console.error`.

### Performance
- [ ] Expensive per-render computations (grouping/sorting) wrapped in `useMemo`.
- [ ] Large context values split by domain or selector to avoid re-render storms
      (e.g. `SharedDataContext` bundling paymentMethods + people + budgets).
- [ ] Long lists consider virtualization (`react-window`) for years of data.

### Smells / refactor (size signals)
- [ ] Mega-components — flag and recommend splitting. Known large files:
      `ExpenseForm.jsx` (~1500 lines, 20+ useState), `FinancialOverviewModal.jsx`,
      `TaxDeductible.jsx`, `ExpenseList.jsx` (16+ useState), `useDataSync.js`.
- [ ] >5 `useState` in a component → `useReducer` or extracted custom hooks
      (`useInsuranceTracking`, `usePeopleAllocation`, `useInvoiceUpload`, ...).
- [ ] Prop drilling (e.g. `SearchBar` with 11+ props) → filter object/context.
- [ ] `console.*` in prod → centralized `utils/logger.js`.
- [ ] Error boundaries around heavy modals.

### Layout (narrow right column)
- [ ] Components rendered in the summary column fit about 215px (desktop) / 165px
      (tablet) of row width. No label with `min-width: 0` next to `flex-shrink: 0`
      siblings (it collapses and overlaps them); prefer a grid + container query.
- [ ] Percentages next to threshold labels round down for display.

## Money / Date correctness (both layers)
- [ ] Currency math rounds correctly; no accumulated float error; cents handled.
- [ ] `new Date('YYYY-MM-DD')` parses as UTC — confirm repo's `+ 'T00:00:00'`
      local-time pattern is used wherever a date string is turned into a Date.
- [ ] Month arithmetic stays in 1–12; billing-cycle / future-month logic guarded.
- [ ] Timezone handling via `backend/config/timezone.js` where applicable.
- [ ] Date string construction from configurable day-of-month (`payment_due_day`,
      billing cycle day, etc.) must clamp to last day of month:
      `Math.min(configDay, new Date(year, month, 0).getDate())`.
      Without clamping, day 29/30/31 in short months produces invalid dates like
      `"2024-02-31"`. Check `autoPaymentLoggerService`, billing cycle generators.
- [ ] In-lieu holiday observance (`frontend/src/utils/businessDays.js`): when two
      fixed-date holidays are adjacent (Christmas + Boxing Day), the "roll forward to
      next free weekday" logic must skip days already taken by the prior holiday's
      observance in BOTH the weekend and weekday paths. A weekday-only `set.add()`
      branch silently drops the second holiday when the first lands in its slot
      (Dec 25 on a Sunday → Boxing Day's Dec 27 lost). Prefer a single
      `while (isWeekend(d) || set.has(d)) d = addDays(d, 1)` loop. Verify with a
      Sunday-Christmas year (2022/2033), not just a Saturday one.

## Severity guide
- **Critical**: exploitable security hole, data loss/corruption, crash on normal input.
- **High**: incorrect results for common cases, race conditions, missing authz on
  multi-user data.
- **Medium**: silent failures, perf cliffs, inconsistent error handling.
- **Low**: magic numbers, naming, minor duplication, style.
