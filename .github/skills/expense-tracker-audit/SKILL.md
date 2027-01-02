---
name: expense-tracker-audit
description: 'Audit the Expense Tracker codebase for bugs, security issues, code smells, and refactor opportunities. Use when asked to review, audit, or do a code-quality pass on the backend (Express/Node/SQLite) or frontend (React/Vite), find bugs/smells, or assess tech debt. Covers async error handling, SQL/parameterization, money/date/timezone correctness, React effect/closure bugs, fetch lifecycle, and mega-component detection.'
argument-hint: 'optional: backend | frontend | a specific path or area'
---

# Expense Tracker Code Audit

Repeatable technique for reviewing the Expense Tracker for bugs, security issues,
code smells, and refactor opportunities. Optimized for this repo's conventions
(Express + SQLite backend, React + Vite frontend).

## When to Use
- "Review/audit the code for bugs and code smells"
- Pre-release quality pass, tech-debt assessment, or PR review
- Targeted review of a subsystem (expenses, invoices, backups, analytics, billing cycle, loans/LOC)
- After removing feature-gates or type-exclusions (loan type changes, LOC handling)
- After a UI fix in one component: audit its siblings in the same flow (manager →
  banner → modal), not just the changed file. The 2026-10 banner-overlap fix led to a
  High bug next door (alerts silently missing for carried-forward budgets).

## Procedure

### 1. Scope and parallelize
- Decide scope: backend, frontend, or a specific area. Default to both.
- Exclude test files from the audit (`*.test.js`, `*.test.jsx`, `*.pbt.test.*`,
  `*.integration.test.*`) — skim them only for intent/context.
- For broad audits, dispatch read-only `Explore` subagents in parallel (one
  backend, one frontend). Ask each for: severity, file + line, 1-2 sentence
  description, suggested fix, grouped by category, plus recurring anti-patterns.

### 2. ALWAYS verify before reporting (critical)
Subagent/LLM findings frequently contain false positives and wrong line numbers.
Before presenting any High/Critical finding as fact, open the cited file and confirm.
Past false positives on THIS repo:
- "Empty useEffect dependency array → stale closure" — the deps were actually
  present in `ExpenseContext.jsx`. Verify the real `[...]` array.
- "Missing asyncHandler → server will crash" — controllers actually wrap bodies
  in `try/catch`. The real issue is a *smell* (see backend checklist), not a crash.
- "LoanPaymentHistory conditional columns break table" — React renders nothing for
  `{false && <th>}`, and both thead/tbody exclude the column consistently. Valid.
- "Unreachable controller catch branches for `Payment amount`/`Payment date`/
  `Balance override`" — `loanPaymentService.validatePayment` DOES throw those exact
  message prefixes, so the `error.message.includes(...)` branches in
  `loanPaymentController` are reachable. Confirm the service's actual `throw` strings
  before calling a branch dead.
- "`autoPaymentLoggerService` builds dates without clamping the due day" — it DOES
  clamp via `Math.min(dueDay, new Date(year, month, 0).getDate())`. Read the map()
  body before flagging.
- "`hasPaymentForMonth` uses `${year}-${month}-31` → invalid-date bug" — that's a
  lexicographic STRING comparison upper bound against `YYYY-MM-DD` text columns
  (`'2024-02-29' <= '2024-02-31'` holds), so it is correct, not a bug. Date-string
  clamping only matters when the string is parsed into a `Date` or persisted.
- "`LoanDetailView` doesn't reset form state on loan switch" — it DOES, in the
  `isOpen && loan` effect (`setEditingPayment(null)`, `setShowPaymentForm(false)`).

Past confirmed-true patterns on THIS repo:
- A `sendServerError` catch always forces 500, even for `fail()` or SQLite constraint errors.
  Migrating to central middleware can silently change statuses and disclosure. Characterize both
  typed and unexpected failures through `server.js`; preserve the old policy explicitly for
  parity-only slices. Also check that each service method a route calls actually exists:
  `loanBalanceService.getBalanceForMonth` was missing even though its controller had found/not-found branches.
- Dead error-message branches left in catch blocks after feature-gate removal.
  When a `throw` is removed from a service, the matching `if (error.message === '...')`
  in the controller becomes unreachable. Always audit controller catch blocks
  after modifying service-layer throws.
- `parseFloat(null)` → NaN when destructuring optional body params. Always guard
  with `!= null && !== ''` before parseFloat.
- JSON objects with a non-callable `toString` can make `parseInt` or `parseFloat`
  throw instead of returning NaN. Validate numeric input types before coercion, and
  test malformed objects through the route so they produce a safe 400, not a 500.
- `parseInt` on route IDs accepts numeric prefixes and decimal suffixes (`7abc` or
  `7.5` becomes `7`). Require the entire path value to be a positive safe integer,
  and test malformed IDs through the router.
- Invalid date construction: `"${year}-${month}-${day}"` without clamping day to
  month length (e.g. day 31 in Feb → `"2024-02-31"`). Any code building date
  strings from a user-configured `due_day` must clamp.
- Duplicate activity log events when a helper already logs and the caller logs again.
- `editingPayment`/form state not reset in useEffect when the underlying entity
  (loan, expense) changes — stale form data from a previous entity persists.
- Auto-log path bypasses the service layer: `autoPaymentLoggerService`.
  `createPaymentFromFixedExpense` writes directly via `loanPaymentRepository.create()`
  instead of `loanPaymentService.createPayment()`. It validates amount precision and
  date shape, but does not inherit the full manual-payment validation; test the route
  as well as the service because controller error mapping can still turn validation
  failures into 500s. It rebuilds mortgage snapshots after the create.
- Legacy loan payments may contain fractional cents. Preserve their full precision
  through subtraction and across every monthly mortgage snapshot rebuild; round only
  returned balances. SQLite `ROUND` and JavaScript `Math.round` can disagree at
  half-cent boundaries, so compare list, summary, calculated-balance and history
  with a fixture such as a $1.015 payment, not only $10.125.
- Mortgage payments from months before `start_date` reduce an unanchored initial balance.
  `_getMortgageBalanceHistory` must apply them before reporting running balances, matching
  `_initialBalanceAtStart`; test history against list, summary and calculated balance.
- Legacy non-finite payments or snapshot balances can make exact balance arithmetic fail.
  Isolate the invalid value to its loan, return an explicit marker when JSON must encode
  the amount as `null`, and keep the payment or snapshot identifiable/removable without
  rewriting it. A valid manual snapshot at the loan's start month can replace a corrupt
  opening balance; a later valid trusted anchor can supersede an earlier corrupt snapshot.
  Only mark a mortgage incomplete when the invalid value remains after its latest valid
  anchor; annual net worth should exclude and flag unresolved invalid values.
- Rounded amortization payments can leave a residual beyond the nominal term. Limit the
  schedule to the quoted planned period count and settle the remaining balance plus interest
  in its final installment; test a low-balance, zero-rate long-term schedule. A positive
  balance whose regular installment rounds to $0.00 must still produce its final payoff.
- An exact decimal aggregate can still lose a half-cent if converted to `Number`
  before subtraction or final rounding. Keep exact decimal values through the final
  clamp/round boundary, and only use a cents fast path when the original decimal
  digits prove the fractional part is zero beyond cents; `Number(value) * 100`
  can hide a tiny legacy fraction.
- SQLite's 17-digit REAL rendering can differ from Node's shortest `Number.toString()`
  for the same stored payment. Grouped balance totals must round-trip each SQLite value
  through `Number` and canonicalize it in JS before exact summing; summing formatted
  text directly can move a result across a half-cent boundary.
- An edit form resubmits the stored amount when changing only a legacy payment's
  date or notes. Permit an unchanged existing sub-cent amount on update, but reject
  any changed amount with more than two decimal places.
- Generated mortgage snapshots may retain fractional precision for later calculations.
  Round balances and balance changes on every API read, but preserve the exact stored
  snapshot when an edit submits only its rounded display value. Balance-to-payment
  migration should create cent-valued payments and skip differences that round to zero;
  keep the original snapshots unchanged.
- Mortgage interest must multiply the exact decimal balance by the period rate before
  rounding interest. Converting a legacy fractional-cent balance to `Number` first can
  move it across a half-cent interest boundary (for example, $100.4999999999999999 at 1%).
- Amortization must carry exact interest through subsequent periods; converting it to
  `Number` and applying a fixed decimal `toFixed()` can move it across a half-cent boundary.
- A current-rate update must capture existing mortgage rate transitions before changing
  the loan rate. Otherwise an unchanged future auto snapshot can be mistaken for a scheduled
  rate change and silently restore the old rate during snapshot rebuilding.
- Reconstructed mortgage history can be unavailable even when its stored auto snapshot is
  finite. Derive validity from the reconstructed balance, keep null through API formatting,
  and guard before rounding because `round2(null)` becomes zero.
- When editing an auto mortgage snapshot, rebuild before deciding payoff status; a
  rate-only edit can make a previously zero balance positive. Return the reconstructed
  target-month balance rounded for display, not the SQLite `REAL` reread, which can
  land on the other side of a half-cent boundary.
- Monthly-summary mortgage batch reads must be scoped to eligible mortgage IDs and the
  selected month while retaining earlier snapshots needed for anchors and rate fallback.
- A current variable mortgage rate of zero does not prove that earlier months had no
  interest. Reconstruct the selected month when rate history contains an earlier positive
  rate, even if the latest snapshot records zero.
- Clear or key payment rows, calculated totals and per-payment history when switching
  loans; a rejected derived request must not leave the previous loan's totals visible.
- Current mortgage rates must ignore snapshots dated after the current month in both
  payment suggestions and detail KPIs.
- A monthly summary must reconstruct mortgage balances through the selected month even
  when the latest auto snapshot is older; otherwise interest disappears at month rollover
  or a rounded SQLite snapshot changes the displayed cent. A manual snapshot in the
  selected month remains authoritative.
- Auto mortgage snapshots are stored as SQLite `REAL` and may round an exact computed
  value when written. Do not treat generated snapshots as exact balance anchors: rebuild
  from the initial balance or a manual snapshot while retaining auto-snapshot rate changes.
  Total-debt history must use the same reconstructed monthly balances as loan detail.
- Invalid legacy balances must remain editable in loan history, and payment charts must
  refuse flagged/null/non-finite amounts rather than rendering them as zero.
- Payment charts must sort by date and ascending payment ID, matching server running-balance
  order; date-only sorting can leave the chart's final "Remaining" value at an earlier payment.
- Snapshot rebuilds that begin at a later affected month must still insert missing generated
  rows in earlier gaps while leaving existing earlier auto snapshots untouched; otherwise
  older balance and equity histories start too late.
- A mortgage's first recorded rate takes effect in its snapshot month. Do not use a later
  first rate as the fallback for earlier months, or a new rate accrues retroactively.
- Edit an existing auto balance through `PUT /api/loan-balances/:id`, not the POST upsert:
  the update path compares against the reconstructed display balance and preserves its
  hidden precision. Test the actual edit form request, not just the service method.
- For nominal mortgage interest, calculate balance × annual percentage / 1200 exactly
  before cent rounding. The floating-point `annualRate / 12` approximation can turn a
  half-cent into a lower cent.
- A property-test oracle for decimal money must use integer-cent generators or independent
  decimal arithmetic; binary subtraction can disagree with the canonical decimal inputs.
- Mortgage history can infer a half-cent interest amount from a manual month-end balance.
  Avoid `Math.min`/`Math.max` or conversion to `Number` before allocating that interest to
  payments; use exact decimal minimum/clamp operations through the final display rounding.
- Derived rows need their source read and their writes in one transaction: `recomputeMortgageSnapshots` once
  read payments, walked the months and wrote snapshots without one, so two overlapping payments could leave a
  snapshot that missed one of them (fixed in P1-T). Load the parent row inside the transaction too. Firing
  requests at a server rarely hits this; to prove it, hold one call between its read and its write.
- A transaction around the derived rows alone is not enough: values read before it and passed in (a rate history, the
  old payment date, the balance to write back) go stale the same way. Start the transaction before the first read the
  write depends on, and log activity after the commit, or a rolled-back change is announced.
- Joined transactions have no savepoints: code that can run inside one must not log and swallow a database error,
  because the outer transaction still rolls back. Translate the error for the user inside the nested
  `withSharedDatabaseTransaction` callback; the outer one rejects with the error the nested one rejected with.
- Undoing a step with a second write (create, then delete if linking fails) breaks once that write can be refused too.
  Put both steps in one transaction. When a change starts refusing requests, check that every caller shows the error:
  a handler that logs it and returns looks like success.
- An overlap test proves nothing until it has failed on the old code. Hold the request in the actual gap: after the
  check it relies on, not at a write that was already inside the transaction.
- A suite that mocks `database/db` with only `getDatabase` leaves `withSharedDatabaseTransaction` undefined.
  When the caller logs and swallows the error, the tests still pass without running the code. Add the helper to
  the mock, bound to the test's database, or mock the rebuild openly when the test's hand-made schema lacks the
  tables it needs.
- A guard that marks bad history unavailable must match the reader's anchor rules: a bad rate on an
  auto snapshot affects its own month, on a manual snapshot the following month, and a later manual
  balance clears both. Test list, detail, summary and debt history with the same bad row.
- `Math.abs(x)` in a money display drops the sign and leaves colour as the only cue
  (`AnnualSummary.jsx` net worth). `formatCurrency` already handles negatives.
- Inconsistent fire-and-forget `activityLogService.logEvent(...)`: some calls are
  `await`ed, siblings are not and lack `.catch()` (e.g. `balance_override_applied`
  in `loanPaymentService.updatePayment` line ~318). Un-awaited + uncaught =
  unhandled rejection risk. Flag the inconsistency, pick one convention.
- Fire-and-forget nested SQLite transactions can escape the outer unit of work if a
  compatibility wrapper awaits `getDatabase()` before registering its join. Register
  joins synchronously, wait for every joined operation, and make any nested rejection
  rollback-only; test unawaited calls through each wrapper and preserve the first nested
  failure even when the outer callback catches it.
- A joined transaction's callback can finish before the outer transaction commits.
  Do not emit activity events or SSE broadcasts at that point: a later outer rollback
  would leave observers reporting a write that never committed. Defer events until the
  owning transaction commits, or reject nested use before any writes or events.
- `_getMortgageBalanceHistory` multi-payment-in-month bug: when 2+ payments occur
  in the same month, each payment's `interestAccrued` is set to the full month's
  interest (line ~512), double-counting interest for display. First payment should
  absorb the interest, subsequent ones should show `interestAccrued: 0`.
- Duplicate `findById()` method in `loanBalanceRepository.js` (lines 9 and 67) —
  identical, one should be removed.
- Dead frontend API: `loanPaymentApi.getBalanceHistory` is exported and the
  `/api/loans/:id/payment-balance-history` endpoint exists and returns
  `interestAccrued`/`principalPaid` per payment, BUT no component imports it.
  `LoanPaymentHistory.jsx` computes its own naive running balances from raw payments.
  The per-payment interest/principal breakdown is never shown to the user.
- `totalInterestAccrued` in the Payment Summary is always 0 when mortgage is paid
  monthly (snapshot created each payment anchors to current month → zero months to
  walk → zero interest). Field was removed from `MortgageTabbedContent.jsx`.
- `formatCurrency()` already includes `$`. Any wrapper that prepends `$` causes
  double-`$$` display (was in `MortgageKpiStrip.jsx fmt()` function, now fixed).
- In-lieu holiday observance collision in `frontend/src/utils/businessDays.js`
  `addObserved()`: the original two-branch form (weekday → `set.add` as-is;
  weekend → roll forward skipping weekends AND already-taken days) loses the second
  holiday when two fixed holidays are adjacent and the first lands on a weekday in
  the other's in-lieu slot. Concrete case: when **Dec 25 is a Sunday** (2022, 2033),
  Christmas rolls to Mon Dec 26, then Boxing Day (Mon Dec 26) hits the weekday branch
  and re-adds Dec 26 — the intended Tue Dec 27 in-lieu day is never registered.
  Fix is to unify both branches into one loop:
  `let d = dateStr; while (isWeekend(d) || set.has(d)) d = addDays(d, 1); set.add(d);`
  Tests covering only the Saturday-Christmas cascade (2027) miss this — always test
  the Sunday-Christmas year too. The posted-date auto-suggestion is frontend-only and
  user-overridable, so this is Medium, not High.
- **Carried-forward rows have no `id`** (fixed 2026-10, PR #417). `GET /api/budgets`
  and `GET /api/budgets/allocations` return the previous month's rows for an empty
  month as transient objects (`carriedForward: true`, no `id`), via
  `utils/monthlyRows.loadWithCarryForward`. Any consumer that validates/keys/dedupes
  on `id` silently breaks in every month whose budgets were never edited:
  `BudgetAlertManager` required `id` and showed NO alerts; `BudgetCard` was keyed by
  `budget.id`. Identity within a month is the category (budgets) or name
  (allocations). Grep `\.id\b` / `key={...id}` in every consumer of these endpoints.
  Writes must go through `useCarryForward.ensurePersisted` first.
- Partial local-state updates after a mutation: `ManageTabContent` delete did
  `setBudgets(filtered)` but never refreshed the separate `summary` state, so the
  overview totals went stale. When a component holds two derived states from two
  endpoints, a mutation must reload both (reuse the shared `load*` function).
- Nested `role="button"` rows inside a `role="button"` banner (`BudgetReminderBanner`):
  rows had `onClick` + `stopPropagation` but no `onKeyDown`, so Enter bubbled to the
  banner and ran the banner action without the row's argument. Check keyboard parity
  for every clickable child.
- `progress.toFixed(0)` rounds 99.6 to "100%" next to a "Near Limit" (< 100) label.
  Threshold-labelled percentages should round DOWN for display.
- **Activity-log coverage gaps cluster in bulk/secondary mutations** (fixed 2026-10,
  PR #417): month copies (`budgets/copy`, `allocations/copy`, fixed-expense
  carry-forward), place-name standardization, payment-method *activation* (only
  deactivation logged), timezone/backup-config settings, legacy `.db` restore, loan
  balance migration, and billing cycles auto-generated on a GET (only the scheduler
  logged). CRUD paths were fine. Missing events also mean NO cross-tab sync, because
  `activityLogService.logEvent` is the only thing that triggers the SSE broadcast.
  Enumerate every POST/PUT/PATCH/DELETE route and trace it to a `logEvent` call.
- **Same event logged twice** (controller AND service, same `event_type`): credit card
  payment delete, statement upload, billing cycle delete (fixed PR #417; the service
  copy was kept). `billing_cycle_created`/`credit_card_payment_recorded` are documented
  intentional controller-level companions, not duplicates.
- **SSE entity-type mismatch (fixed 2026-10, PR for `feature/cross-tab-sync-coverage`):**
  the backend logs `person`, `income_source`, `loan_payment`, `loan_balance`,
  `investment_value`, `mortgage_payment`, `billing_cycle`, `credit_card_*`, but
  `useDataSync` only routed `people`, `income`, `loan`, ... , and nothing in `frontend/src`
  listened for the window `syncEvent` it dispatched. Now: `ENTITY_TYPE_ALIASES` maps them,
  `useSyncEvent` subscribes components (SummaryPanel, FinancialOverviewModal sections).
  When adding an event/entity type or a screen that shows server data, check both ends:
  does the entity type route, and does a consumer actually refresh? The last stale-until-reopened
  screens (detail views, editors, Budgets tabs, Annual Summary, Analytics Hub) were wired in P2.2.
- **Per-service tab id plumbing was incomplete** (28 logged endpoints, e.g. loans,
  investments, credit cards, invoices, income copy, passed none), so the sending tab also
  got its own event. Fixed centrally with `utils/requestContext.js` (AsyncLocalStorage set
  by middleware; `logEvent` falls back to it). Don't re-add per-call `tabId` threading.
- **Keyboard bubbling in clickable banners** (found 2026-11, 8 banners: Over-planned,
  Bank attention, Budget/Credit card/Billing cycle/Loan payment/Insurance reminders,
  Auto-generated cycle). The banner `div role="button"` guards its `onClick` with
  `e.target.closest('.reminder-dismiss-btn')` but its `onKeyDown` doesn't: Enter/Space on the
  focused × bubbles up, `preventDefault()` cancels the button's own activation, and the
  banner action runs instead of dismissing. Fixed 2026-11 (PR #446) with
  `if (e.target !== e.currentTarget) return;` at the top of each handler; new banners copy this
  template, so check the guard is there.
- **`formatCurrency` put the sign after the `$`** (`$-72,941.61` for a negative net worth;
  fixed 2026-11, PR #446: the sign is decided on the rounded value, so `-0.001` is `$0.00`).
  Watch for the same bug in any hand-rolled `'$' + value` formatting.
- **Dark theme gaps in the Financial modal** (fixed 2026-11, PR #446): the `--financial-*`
  palette in `FinancialOverviewModal.css` had no dark values, so `loan-row`, `investment-row`,
  the Active tabs, type badges and secondary/danger buttons stayed near-white in dark mode. Now
  remapped in one dark block at the end of that file. The `--color-*-light` tints are still
  light-only app-wide by design: small chips with dark text read fine; override them only on
  large surfaces that hold theme text (cards, rows). Screenshots can miss it; measure (see 2a).
- **Global class-name collisions**: `SummaryPanel.css` styled a bare `.balance-card` with a
  yellow gradient, which leaked into the credit card detail view's `balance-card` cards
  (yellow in light mode, a light gradient under light text in dark mode). Fixed by scoping it
  to `.summary-card.balance-card`. When a style shows up where it shouldn't, list the matching
  rules (`document.styleSheets` + `el.matches(rule.selectorText)`) to find the source file.
- **CSS selector-list edits by string replace**: a light selector like
  `.x.bank-pill-differs {` is a substring of `:root[data-theme='dark'] .x.bank-pill-differs {`,
  so a scripted replace that appends `,\n.y.bank-pill-differs {` also lands in the dark block
  WITHOUT the prefix, and dark colours win in the light theme. After editing grouped
  selectors, grep the dark block for lines that lack `:root[data-theme='dark']`.
- **Plaid (bank import)** confirmed patterns:
  - `/transactions/sync` only returns `accounts` that had transactions in that response; a
    quiet sync carries no balances. Balances need `/accounts/get` (fixed in 1.19.1).
  - A sync whose only changes are re-attached rows (`counts.reattached`) or refreshed
    balances logs no `plaid_sync_completed`, so other tabs/open views don't refresh.
  - Card balance check causes first covered only unreviewed/ignored bank rows and unlinked
    tracker entries, so these surfaced as "unexplained": a linked pending charge the bank
    cancelled (`removed_at` set), a bank charge matched to a card-paid fixed expense (fixed
    expenses aren't in the card balance), and a card in credit (tracker balance is clamped
    with `Math.max(0, …)`, bank `limit − available` goes negative). Fixed 2026-11 (PR #446):
    `cancelled`, `fixed_expense`, `credit_balance` causes.
  - Reconciliation must respect the tracker's balance anchor: `calculateCurrentBalance` starts
    from the latest billing cycle's effective balance and only adds activity posted after its
    end date. With a user-entered (actual) statement, earlier entries can't cause a difference,
    so listing them as causes was wrong (fixed in the same PR). Check any new "why does X
    differ" logic against how X is actually computed.
  - Plaid status is one cached query (`usePlaidStatus`), refreshed by one subscriber in `QueryProvider`
    (fixed 2026-12, P2.1). Never add a per-hook event listener that invalidates a shared key (one request per
    consumer), and note `invalidateQueries` joins a first load still in flight: cancel it first.
  - **Conditional state moves must be checked** (fixed 2026-11): `resolveTransaction` is
    `UPDATE … WHERE status = 'new'` and returns false if a sync changed the row meanwhile.
    `addAsExpense` ignored it (expense left with no bank row) and match/ignore reported success.
    Any create-then-link must undo the create on false (as `addAsIncome` does) and return 409.
  - **Irreversible decisions need fresh inputs**: `settleFromBalance` (settles Wealthsimple
    pending charges from the card balance) ran even when `/accounts/get` had just failed, so it
    could act on an old balance. Gate such steps on the refresh actually succeeding.
  - `-Number('')` is `-0` and passes `Number.isFinite`: CSV money columns must treat an empty
    cell as NaN (`amountOf` in `utils/bankFileImport.js`), or blank rows import as $0.00.
  - `if (!err.statusCode) err.statusCode = 400` around service calls labels database errors as
    bad input; `asInputError` in `plaidInboxSupport` leaves errors with a sqlite `code` unlabelled, so
    `errorHandler` decides (constraint violation → 400/409 with a generic message, anything else 500).
  - **SQLite constraint errors carry no kind-specific code** (found 2026-12, P1-E slice 0): node-sqlite3 reports
    UNIQUE, FOREIGN KEY, CHECK and NOT NULL all as `code: 'SQLITE_CONSTRAINT'`; the kind is only in the message,
    which also names tables/columns. `errorHandler` maps them centrally; flag any new `includes('UNIQUE constraint')`
    in a controller, and any client message built from the raw text.
  - **A link that changes nothing must still use up what it claims** (found 2026-11, PR #528):
    `plaid_reimbursement_links` rows applied as "entered by hand" have `applied_amount = 0`, and the
    hand-entered pool was `original_cost − amount − Σ applied_amount`, so the first deposit never consumed
    it: the expense stayed tagged **Entered by hand**, pre-selected, and accepted a second same-amount
    deposit without lowering anything. Pool now subtracts `Σ amount`. For any "already accounted for"
    shortcut, test applying a SECOND bank row to the same target.
  - **A second route for the same large payload needs its own body limit** (found 2026-11-28, 2.9):
    `server.js` gave only `/api/plaid/accounts/:id/import-file` the 2 MB JSON limit, so the new
    `/payment-methods/:id/import-file` answered 413 for any real CSV (default is 100 kB) while every
    unit/integration test passed (they post tiny bodies through the router, not `server.js`). The pattern
    now lives in `config/requestLimits.js` with a test that posts 500 kB to each route. When adding an
    endpoint that takes a big body (file import, restore, bulk), grep `server.js` for `limit:` first.
  - **`usePlaidLink` loads Plaid's CDN script whenever the hook runs**, token or not (`useScript` is
    unconditional in react-plaid-link). Any component that calls `usePlaidLinkFlow` (BankConnections,
    StuckBanks) contacts Plaid just by rendering. That was invisible while the Bank Import modal only
    opened with keys; letting the Inbox/Connections open without keys (2.9) made it real. Hooks can't be
    conditional: split into a wrapper that renders the Plaid component only when `status.enabled`, and
    assert `usePlaidLink` was not called.
  - **"Plaid off" guards written for the old world** (found 2026-11-28): after file-only accounts existed,
    `plaidCardPaymentService.autoLink` and `plaidRetentionService.run` still returned early on
    `!isEnabled()` although neither calls Plaid. When a feature starts working without Plaid, grep every
    `isEnabled()` / `getPlaidConfig().enabled` guard and decide per caller whether it guards a Plaid
    *call* (keep) or just "is there any bank data" (widen with `plaidRepository.countFileAccounts()`).
  - **Making an FK nullable by table rebuild changes every INNER JOIN through it**: `plaid_accounts.plaid_item_id`
    became nullable for file accounts, so queries joining `plaid_items` silently drop them. Audit each join:
    the balance check / cycle check / auto payment logger dropping file accounts is intended;
    `findAccountForImport` needed a LEFT JOIN. Also decide what `ON DELETE SET NULL` leaves behind (a file
    account whose payment method was deleted kept counting; count/list now require `payment_method_id IS NOT NULL`).
  - **`DATE_RE` only checks shape, not the calendar** (`2026-17-11` passes). A format that converts another
    notation (RBC `M/D/YYYY`) must validate the real date and return the raw text so the row is refused;
    otherwise a day-first export imports rows with impossible dates. Unknown column conventions (RBC
    `USD$`-only rows) must refuse with a message that says what to do, not "isn't a transaction (date ...)".
  - Known limit left by 2.9: a file account keeps the card's last four digits from its first file and there is
    no way to change them, so a reissued card refuses its new files (documented in the spec).
- **File replaced before the write that justifies it** (found 2026-12, P1-E billing cycles): `updateBillingCycle`
  deleted the old statement PDF *before* the service update. A rejected update (negative balance, or a `cycleId` of
  another card, which it had looked up without an ownership check) lost a file the database still pointed to, even
  another card's. For any upload that replaces a file: write the new file, run the DB write, delete the old file only
  after it succeeds, and delete the new file if it fails.
- **`validateUploadRequest` on a route that also takes JSON** (found 2026-12, P1-E billing cycles): it rejects any
  non-multipart `Content-Type`, so `POST /payment-methods/:id/billing-cycles` answered 400 to the client's JSON body
  (a statement without a PDF) from 2026-02 on; only `PUT` had been fixed. Unit tests that call the controller directly
  can't see route middleware: test such routes through the router (supertest).
- **`req.body` is `undefined` without a JSON body** (found 2026-12, P1-E place names): Express 5 / body-parser 2 leave
  it unset when nothing was parsed (no body, or a `Content-Type` no registered parser handles: not JSON or
  urlencoded), so `const { x } = req.body` throws a
  TypeError and the request answers 500 instead of 400. Read optional fields with `req.body?.x` until P1-V validates
  bodies, and test the no-body request through the router.
- **Repository wraps a sqlite error in a new `Error`** (found 2026-12, P1-E place names):
  `updatePlaceNamesTransaction` rejects with ``new Error(`Transaction failed: ${err.message}`)``, which drops
  `err.code`, so `errorHandler` can no longer translate a constraint violation. Reject with the original error (or
  pass it as `cause` and keep `code`).
- **SSE cleanup could leave an apparently open but unsubscribed stream** (found 2026-12, P1-E sync; fixed in P2.2):
  every path that drops a client from the broadcast registry must also end its response, or the browser never
  reconnects. Register close/error listeners before the first write.
- **Background reload reusing the foreground loader** (found 2026-12, P2.2): a loader that clears data, sets the
  spinner or resets a form is wrong for a sync-driven reload. Use `useReloadTracker` so it keeps data on failure, ignores
  overtaken responses and leaves open forms alone.
- **`setTimeout` with a computed `NaN` delay runs at once** (found 2026-12, P1-E backup): a cleared backup time was saved
  as `''`, the next run became an invalid date, and a scheduler that re-arms itself then looped about 90 times a second.
  Validate a stored time or interval both when it is saved and when it is loaded.
- **Streaming a temporary file with `pipe`** (found 2026-12, P1-E backup): cleanup on the read stream's `end` never runs
  when the client disconnects, and its `error` handler answered with `res.status(500)` after the headers were sent, an
  uncaught `ERR_HTTP_HEADERS_SENT`. Settle on the response's `finish`, the connection's `close` or the file's `error`,
  whichever is first, check `req.socket.destroyed` before starting, and remove the file in `finally`. `res.sendFile` and
  `stream.pipeline` are not substitutes: when the client leaves while its response waits behind another one on the same
  connection, Node 22 never closes that response and neither settles. `sendFile` also honours conditional headers even
  with `etag: false`. Test with a file larger than the socket buffers, or the transfer finishes before the disconnect.
- **Stream and socket behaviour differs between Node versions** (found 2026-12, P1-E backup): CI and the Docker image
  run Node 22. The leak above passed every local test on Node 24. Run tests of streams, sockets or HTTP on Node 22.
- **A file stream's `error` can arrive after the whole file was sent** (found 2026-12, P1-E card statements): a failed
  close raises it too. Return if `readableEnded` before destroying the socket, or a keep-alive connection that is already
  serving another request is cut.
- **A status added to a shared service's error reaches every caller** (found 2026-12, P1-E card payments): the Plaid
  services pass `creditCardPaymentService` errors through `asInputError`, which answers 400 only when the error has no
  status. Before replacing `new Error` with `fail()`, grep the callers and test what each one answers.
- **An invalidated query nobody is watching keeps its old data** (found 2027-01, P2.3 payment methods): the next screen
  that mounts gets that data first and the refetch second. Fine to display, wrong to decide from: a form picked a
  payment method deactivated minutes earlier as its default. Wait for `isFetching` to end before choosing a default.
- **An edit form that omits a field can erase it** (found 2027-01, P2.3 payment methods): `updateExpense` writes every
  column, so a field missing from the body is saved as empty. The Income Tax edit form lost the posted date this way
  (fixed) and still loses the insurance fields. Compare each edit form's request with the columns of the UPDATE.
- **`getTaxDeductibleExpenses` maps rows field by field**: a new column needs the SELECT and the mapping. Tests with a
  mocked repository can't see a missing one; use a real test database.

- **A write that formats raw input after saving** (found 2027-01, P1-E budgets): `budgetService.createBudget` calls
  `limit.toFixed(2)` on the request value, so a string limit is stored and then answered with a 400, with no activity
  event. Format the parsed value that was saved.

Past confirmed-false patterns (subagent hallucinations on THIS repo):
- "`findCreditCards().connected` counts a file-only card as bank-connected" — TRUE but harmless: `connected`
  only drives a hint ("its credit links when it arrives"), and the credit does arrive via the file import
  and `autoLink`. Check what a flag drives before calling it a bug.
- Backend test failures in `backupService.activityLog.integration.test.js` when run with
  `npm test -- --testPathPatterns ...`: environmental, they fail on a clean tree too. Backup suites need
  `npm run test:backup:ci` (SKIP_TEST_DB). `test:unit:parallel` runs them against one shared database file, so a
  different few fail each time. Compare against `git stash` first.
- "Duplicate `findById()` in `loanPaymentRepository.js`" — FALSE, there is only
  one `findById()` (line 98). The two methods at lines 47/68 are `findByLoan` and
  `findByLoanOrdered` (different methods). Always verify method names.
- "`mortgageInsights` state never fetched in LoanDetailView" — FALSE, the fetch is
  at line 197 (`fetchMortgageInsights` callback) and called in a useEffect at line
  222. The subagent only read lines 1-150 and missed it. Always read the full file.
- "`parseFloat` without NaN guard in controller is a bug" — DOWNGRADE to smell.
  `loanPaymentService.createPayment` validates `balanceOverride` at line 151 with
  `Number.isFinite`. NaN from `parseFloat("abc")` and Infinity from
  `parseFloat("1e309")` are rejected by the service; `isNaN` alone misses Infinity.
  SQLite can persist Infinity in a REAL column, so test numeric overflow through the
  route and verify no record was written.
- "`createPayment` vs `updatePayment` guard drift on `balanceOverride`" — FALSE
  for current code. Both now use identical `!= null && !== ''` guards (lines 38
  and 150 in the controller). Was true historically but since fixed.
- "Financial card table shows amounts without thousands separators (`$2129.92`)" —
  FALSE in the browser. Both formatters group digits; jsdom's `toLocaleString` doesn't,
  so the text only lacks commas inside Vitest. Don't "fix" it from a test failure.

Downgrade or drop any finding you cannot reproduce by reading the source.

### 2a. Layout / CSS findings: measure the real container
The right column is `.content-layout` `1fr 400px` (350px at ≤1024px, full width on
mobile via `styles/mobile.css`). Nested padding eats most of it: summary-panel 20px,
notifications-content 12px, banner 16px + icon + dismiss button, row padding 8px.
A notification row ends up with about **215px on desktop and 165px on tablet**.
- Verify CSS fixes against those widths, not one guessed width. Throwaway HTML that
  links the real stylesheets (`variables.css`, `App.css`, the component CSS) works,
  but it must live INSIDE the workspace (browser tools 403 on `%TEMP%`), the test
  columns need `flex-shrink: 0`/`min-width` or they silently shrink, and the file must
  be deleted afterwards. Measure with `getBoundingClientRect` rather than trusting
  screenshots.
- Prefer a container query on the component's own list (`container-type: inline-size`)
  over viewport media queries: the same banner renders at 165-375px depending on
  the layout, not the viewport.
- `flex: 1; min-width: 0` on a text label next to `flex-shrink: 0` siblings lets the
  label collapse to zero width and overlap them; that was the banner-overlap bug.

**Checking a view for real (UI and dark theme):**
- **CSS changes must also be checked on a production build** (`vite build` then `vite preview`). The
  production minifier (Lightning CSS) rewrites `light-dark()` into `var(--lightningcss-light, a)
  var(--lightningcss-dark, b)` and only defines those variables where CSS declares `color-scheme`. The
  app set `color-scheme` from JS only, so in 1.21.2–1.24.3 every `light-dark()` declaration was invalid in
  production (headers lost their gradients and white text vanished) while the dev server looked fine.
  Fixed by declaring `color-scheme` in `variables.css`. Check: built CSS has `--lightningcss-light:` defined.
- Run the dev servers on a throwaway COPY of production data: `VACUUM INTO` inside the
  container, `docker cp` it under the session folder, point `CONFIG_DIR` at it. In the copy,
  delete the `plaid_client_id`/`plaid_secret_enc`/`plaid_environment` settings (the secret
  can't be decrypted locally) and set `plaid_items.environment = 'sandbox'`; load the
  `PLAID_*` values from `backend/.env` into the server's environment (it doesn't read `.env`).
  Stop the servers by PID and delete the copy afterwards; a stale `node server.js` keeps the
  port and the new one silently never binds.
- Measure, don't eyeball: in dark mode, list elements whose computed `backgroundColor` has
  r, g and b above 200 (`page.evaluate` over the modal). That found 11 light elements a
  screenshot didn't make obvious.
- Browser tool quirks: `screenshotPage` can return a stale frame after HMR (check computed
  styles to confirm a CSS fix); `click()` can time out waiting for "stable" in animated
  modals, so use `locator.dispatchEvent('click')`.

### 2b. Performance-specific audit patterns
When auditing for performance issues, check these verified patterns:

**Confirmed performance issues (fixed in this repo):**
- `strftime()` in WHERE clauses prevents SQLite from using indexes — always use
  `date >= ? AND date < ?` range comparisons instead.
- Services calling `expenseRepository.findAll()` without date bounds load ALL rows
  (21k+) into memory. Use `findByDateRange(start, end)` with a bounded window.
- `predictionService._getHistoricalMonthlyAverage()` and `calculateConfidenceLevel()`
  were loading all expenses into JS and iterating — replaced with SQL aggregations.
- `trendsService._fetchMonthlyHistory()` was making 6 separate strftime queries in a
  loop — replaced with single GROUP BY query with date range bounds.
- `spendingPatternsService.checkDataSufficiency()` loaded all expenses to get
  min/max/count — replaced with `SELECT MIN(date), MAX(date), COUNT(*)`.
- `anomalyDetectionService.calculateCategoryBaseline()` ran `findAll()` (every expense) on EACH
  call, and a detection run called it once per category in two loops: 29 full-table loads, 6-10s
  on a cold `/api/analytics/anomalies` (cached 5 min, cleared on every expense change), which
  slowed every request fired alongside it on page load (fixed 2026-12: `_cycleCategoryBaseline`
  loads once per run). Look for per-item helpers that reload a whole table inside a loop.
- Missing WAL mode on production database — only test DB had it enabled.
- Missing compound indexes on expenses (date+type, date+method, week, place+type).
- Missing index on `activity_logs(timestamp)`.
- Frontend `ExpenseContext` fetched all current-month expenses just to get `.length`
  — replaced with lightweight `/api/expenses/count` endpoint.
- Frontend `ExpenseList` payment method filter used `.find()` inside `.filter()` loop
  (O(n×m)) — replaced with pre-built Map for O(1) lookup.

**Performance anti-patterns to flag:**
- Any `findAll()` call without year/month/date filters in analytics services
- `strftime('%Y', date)` or `strftime('%m', date)` in WHERE clauses
- N+1 query patterns (loops making DB calls per iteration)
- Services that call `findAll()` multiple times in the same request path
- Missing WAL mode (`PRAGMA journal_mode = WAL`) in database initialization

### 3. Apply the checklists
Work through [the audit checklist](./references/audit-checklist.md). It encodes
repo-specific conventions and the highest-signal checks for each layer.

### 4. Report
- Group by category: Bugs, Security, Code Smells, Refactor Opportunities.
- Each finding: **severity** · `path#Lnn` link · what & why · suggested fix.
- Lead with a short prioritized summary table (Critical/High first).
- Distinguish *verified* findings from *worth-investigating* ones.
- Do NOT create markdown report files unless explicitly requested — answer inline.
- Do NOT make code changes during an audit unless the user asks for fixes.

## Repo Conventions (ground truth for judging findings)
- Backend errors: prefer `asyncHandler` + centralized `errorHandler`
  (`backend/middleware/errorHandler.js`). Inline `try/catch` returning a blanket
  `res.status(400)` is a smell — it mislabels 500-class errors and duplicates logic.
- Logging: use `backend/config/logger.js`; flag `console.*` in backend prod code.
- DB/schema: SQLite via `backend/database/db.js`; schema changes must touch
  migrations + `initializeDatabase` + `initializeTestDatabase`.
- New API flow: route → controller → service → repository, plus frontend
  `config.js` `API_ENDPOINTS` and `authAwareFetch`/`apiClient`.
- Frontend data calls should go through `authAwareFetch`/`apiClient`, not raw `fetch`.
- Money: never use floats for currency math without rounding; check cents handling.
- Dates: watch `new Date('YYYY-MM-DD')` UTC parsing; repo uses `+ 'T00:00:00'` to
  force local time — flag date construction that omits it.

## References
- [Audit checklist](./references/audit-checklist.md) — backend, frontend, security checks
