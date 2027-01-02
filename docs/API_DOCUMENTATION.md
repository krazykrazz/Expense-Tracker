# API Documentation

REST API served by the Express backend (`backend/server.js`, routes in `backend/routes/`). The frontend calls it through `API_ENDPOINTS` in `frontend/src/config.js`.

## General

### Base URL

```
http://<host>:2424/api     # Docker image (PORT=2424)
http://localhost:2626/api  # Local backend (default PORT); the Vite dev server proxies /api here
```

### Authentication

Authentication is optional (see [Authentication API](#authentication-api)).

- **Open mode** (no password set): every endpoint is accessible without credentials.
- **Password gate** (password set): every `/api` endpoint requires `Authorization: Bearer <accessToken>`, except `GET /api/health`, `GET /api/auth/status`, `POST /api/auth/login` and `POST /api/auth/refresh`. The access token (15 minutes) comes from login/refresh; the refresh token (7 days) is an HTTP-only cookie that survives closing the browser, which is `Secure` when the request arrived over HTTPS (behind a reverse proxy, with `TRUST_PROXY` set). A refresh token is not accepted as an access token. The SSE stream (`/api/sync/events`) takes a single-use ticket as `?ticket=` (see `POST /api/sync/ticket`); the access token is not accepted in the URL.
- **Sessions end** when the password is set, changed or removed (every earlier access and refresh token stops working), when that session logs out (its refresh token is revoked; an access token already issued stays valid until it expires), and 30 days after the login that started it (refreshing does not extend this).
- **Cross-site requests** (both modes): a `POST`, `PUT`, `PATCH` or `DELETE` that a browser sent from another site or another app on the same host is refused with `403 { error: 'Cross-site requests are not allowed' }`, unless its `Origin` is the one set in `CORS_ORIGIN`. It is recognised by `Sec-Fetch-Site` (`cross-site` or `same-site`) or, where browsers leave that out (plain HTTP on a LAN address), by an `Origin` that differs from the request's host. Clients that send neither header (scripts, curl) are not affected.
- **Host names** (open mode only): requests for a public host name are refused with `403` unless it is listed in `ALLOWED_HOSTS`, which stops DNS rebinding. IP addresses, `localhost`, single-word names and local suffixes such as `.local` and `.lan` always work.

### Rate Limiting

| Scope | Limit | Window |
|-------|-------|--------|
| All `/api` routes (except `GET /api/health` and `/api/sync`) | 1000 requests | 1 minute |
| `POST /api/invoices/upload`, `POST /api/payment-methods/:id/statements` | 30 requests | 15 minutes |
| `POST /api/backup/manual`, `/api/backup/restore`, `/api/backup/restore-archive` | 5 requests | 1 hour |
| `POST /api/auth/login`, `PUT /api/auth/password`, `DELETE /api/auth/password` | 10 **failed** requests per IP and 100 across all clients (successful ones are not counted) | 15 minutes |

Rate-limited requests get `429` with `{ "error": "Too many requests, please try again later" }` (message varies by limiter) and standard `RateLimit-*` headers.

### Errors

Errors are JSON: `{ "error": "<message>" }`. Most controllers map validation errors to `400`, missing resources to `404`, conflicts to `409`, and unexpected errors to `500`. Endpoints served by the central error handler (Plaid, budget plan, notifications and any controller migrated to `asyncHandler`) never echo an internal exception text for a `5xx`: the body is `{ "error": "Internal server error" }` and the details are in the server log. The exception is a `5xx` the service raised on purpose for the user to act on (for example Plaid's "log in again" `502`), which keeps its message. `4xx` messages are always specific.

### File Uploads

Invoices, statements and billing-cycle PDFs are `multipart/form-data`, PDF only, max 10 MB per file. Files are validated by content (PDF signature/structure), not just extension.

## Endpoint Reference

Complete list of mounted endpoints. Paths are relative to the server root. Detailed request/response documentation for selected areas follows below.

### Expenses — `expenseRoutes.js`, `placeNameRoutes.js`

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/expenses` | List expenses. Filters: `year`, `month`, `startDate`/`endDate` (inclusive `YYYY-MM-DD`), `limit`/`offset` |
| POST | `/api/expenses` | Create an expense (optional `peopleAllocations`, `futureMonths`) |
| POST | `/api/expenses/split` | Create one expense per category from a single receipt. Body: `date`, `place`, `payment_method_id` (or `method`), optional `posted_date`, and `parts` (at least two `{ type, amount, notes? }`). Answers `201 { expenses }`, in the order of the parts; all are created or none (`400` with the reason otherwise). Each expense is independent afterwards |
| GET | `/api/expenses/:id` | Get an expense with its people allocations |
| PUT | `/api/expenses/:id` | Update an expense |
| DELETE | `/api/expenses/:id` | Delete an expense |
| PATCH | `/api/expenses/:id/insurance-status` | Quick insurance claim status update |
| GET | `/api/expenses/count` | Lightweight expense count |
| GET | `/api/expenses/places` | Distinct place names |
| GET | `/api/expenses/suggest-category` | Suggested category for a place |
| GET | `/api/expenses/summary` | Monthly summary data; loan balances are as of the end of the requested month (later payments are not subtracted); mortgage loans include `currentEquity` calculated from the exact balance; `totalOutstandingDebt` is `null` when an active loan balance is unavailable |
| GET | `/api/expenses/annual-summary` | Annual summary data |
| GET | `/api/expenses/tax-deductible` | Tax-deductible expenses summary |
| GET | `/api/expenses/tax-deductible/summary` | Lightweight tax-deductible summary (year-over-year) |
| GET | `/api/expenses/place-names/analyze` | Group similar place names |
| POST | `/api/expenses/place-names/standardize` | Apply place-name standardization |
| GET | `/api/monthly-gross` | Get monthly gross income |
| POST | `/api/monthly-gross` | Set monthly gross income |
| GET | `/api/categories` | Valid expense categories |

### Income, Fixed Expenses, Budgets

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/income/:year/:month` | Income sources for a month |
| GET | `/api/income/annual/:year/by-category` | Annual income by category |
| POST | `/api/income` | Create an income source |
| POST | `/api/income/:year/:month/copy-previous` | Copy income sources from the previous month |
| PUT | `/api/income/:id` | Update an income source |
| DELETE | `/api/income/:id` | Delete an income source |
| GET | `/api/fixed-expenses/:year/:month` | Fixed expenses for a month |
| GET | `/api/fixed-expenses/by-loan/:loanId` | Fixed expenses linked to a loan |
| POST | `/api/fixed-expenses` | Create a fixed expense |
| POST | `/api/fixed-expenses/carry-forward` | Carry forward fixed expenses from the previous month |
| PUT | `/api/fixed-expenses/:id` | Update a fixed expense |
| DELETE | `/api/fixed-expenses/:id` | Delete a fixed expense |
| GET | `/api/budgets` | Budgets for a month |
| GET | `/api/budgets/summary` | Budget summary |
| GET | `/api/budgets/history` | Budget history |
| GET | `/api/budgets/suggest` | Budget suggestion from historical spending |
| POST | `/api/budgets` | Create a budget |
| POST | `/api/budgets/copy` | Copy budgets between months |
| PUT | `/api/budgets/:id` | Update a budget limit |
| DELETE | `/api/budgets/:id` | Delete a budget |
| GET | `/api/budgets/plan` | Monthly plan: income − fixed − budgets − allocations = unassigned |
| GET | `/api/budgets/allocations` | Planned savings/investment allocations for a month |
| POST | `/api/budgets/allocations` | Create an allocation |
| POST | `/api/budgets/allocations/copy` | Copy allocations between months |
| PUT | `/api/budgets/allocations/:id` | Update an allocation |
| DELETE | `/api/budgets/allocations/:id` | Delete an allocation |

Fixed-expense endpoints return `400` for validation failures and a generic `500` for unexpected failures outside development.

Request/response details for the plan and allocation endpoints: [Budget Plan Endpoints](#budget-plan-endpoints).
### Payment Methods, Credit Cards, Billing Cycles — `paymentMethodRoutes.js`, `billingCycleRoutes.js`

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/payment-methods` | All payment methods |
| GET | `/api/payment-methods/active` | Active payment methods (dropdowns) |
| GET | `/api/payment-methods/display-names` | All display names |
| GET | `/api/payment-methods/:id` | One payment method |
| POST | `/api/payment-methods` | Create a payment method |
| PUT | `/api/payment-methods/:id` | Update a payment method |
| DELETE | `/api/payment-methods/:id` | Delete a payment method |
| PATCH | `/api/payment-methods/:id/active` | Activate/deactivate |
| POST | `/api/payment-methods/:id/recalculate-balance` | Credit card balance as of today (computed, not stored) |
| GET | `/api/payment-methods/:id/statement-balance` | Calculated statement balance |
| GET | `/api/payment-methods/:id/credit-card-detail` | Unified credit card detail. A payment recorded from, or linked to, bank transactions in the Import Inbox carries `bankLinks: [{ side: 'card'\|'funding', date, name, amount, accountName, accountMask }]`; one a bank refund recorded also carries `refund: { expenseId, place, date }` (the purchase it refunded) |
| GET | `/api/payment-methods/:id/payments` | Credit card payment history |
| GET | `/api/payment-methods/:id/payments/total` | Total payments in a date range, rounded to cents |
| POST | `/api/payment-methods/:id/payments` | Record a credit card payment |
| DELETE | `/api/payment-methods/:id/payments/:paymentId` | Delete a payment |
| GET | `/api/payment-methods/:id/statements` | List uploaded statements |
| POST | `/api/payment-methods/:id/statements` | Upload a statement (multipart) |
| GET | `/api/payment-methods/:id/statements/:statementId` | Download a statement |
| DELETE | `/api/payment-methods/:id/statements/:statementId` | Delete a statement |
| GET | `/api/payment-methods/:id/billing-cycles` | Billing cycle history (payment method controller) |
| GET | `/api/payment-methods/:id/billing-cycles/unified` | Unified billing cycles, auto-generating missing cycles |
| GET | `/api/payment-methods/:id/billing-cycles/current` | Current cycle status |
| GET | `/api/payment-methods/:id/billing-cycles/history` | Billing cycle history |
| GET | `/api/payment-methods/:id/billing-cycles/recalculate` | Recalculate balance for a cycle period |
| POST | `/api/payment-methods/:id/billing-cycles` | Create a billing cycle record (optional PDF) |
| PUT | `/api/payment-methods/:id/billing-cycles/:cycleId` | Update a billing cycle record (optional PDF) |
| DELETE | `/api/payment-methods/:id/billing-cycles/:cycleId` | Delete a billing cycle record |
| GET | `/api/payment-methods/:id/billing-cycles/:cycleId/pdf` | Get a billing cycle statement PDF |
| POST | `/api/payment-methods/billing-cycles/dismiss-auto-generated` | Dismiss auto-generated cycle notifications |

### Loans, Mortgages, Investments

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/loans` | All loans with current balances; mortgages include `currentEquity` calculated from the exact balance; an unavailable legacy balance is `null` |
| GET | `/api/loans/current-debt-total` | Current active-loan debt, summed at full precision and rounded once; `totalOutstandingDebt` is `null` if any active balance is unavailable |
| POST | `/api/loans` | Create a loan |
| PUT | `/api/loans/:id` | Update a loan |
| DELETE | `/api/loans/:id` | Delete a loan |
| PUT | `/api/loans/:id/paid-off` | Mark paid off / reactivate |
| PUT | `/api/loans/:id/rate` | Update current rate (variable-rate mortgages) |
| PUT | `/api/loans/:id/property-value` | Update estimated property value (mortgage); body `{ estimated_property_value }` |
| GET | `/api/loans/:id/amortization` | Amortization schedule (mortgage) |
| GET | `/api/loans/:id/equity-history` | Equity history (mortgage) |
| GET | `/api/loans/:id/insights` | Mortgage insights |
| POST | `/api/loans/:id/insights/scenario` | What-if scenario |
| GET | `/api/loans/:loanId/loan-payments` | Loan payments, newest first, each with `bankConfirmation` (`{ landedDate, amount, plannedAmount, name, fixedExpenseName }`, or `null`): the bank payment that confirmed the loan's fixed expense and is this payment (Import Inbox, spec 3.5). A legacy non-finite amount is returned as `amount: null` with `hasNonFinitePaymentAmount: true` so the row remains removable. |
| GET | `/api/loans/:loanId/loan-payments/:paymentId` | One loan payment |
| POST | `/api/loans/:loanId/loan-payments` | Create a loan payment |
| POST | `/api/loans/:loanId/loan-payments/auto-log` | Auto-log a payment from a linked fixed expense |
| PUT | `/api/loans/:loanId/loan-payments/:paymentId` | Update a loan payment |
| DELETE | `/api/loans/:loanId/loan-payments/:paymentId` | Delete a loan payment |
| GET | `/api/loans/:loanId/calculated-balance` | Calculated balance from payments |
| GET | `/api/loans/:loanId/payment-balance-history` | Balance after each payment (mortgages: interest-aware, with interest and principal per payment) |
| GET | `/api/loans/:loanId/payment-suggestion` | Suggested payment amount |
| GET | `/api/loans/:loanId/migrate-balances/preview` | Preview balance-entry → payment migration |
| POST | `/api/loans/:loanId/migrate-balances` | Migrate balance entries to payments |
| GET | `/api/loan-balances/:loanId` | Balance entry history; a non-finite legacy balance is returned as `remaining_balance: null` with `hasNonFiniteBalance: true` so the row remains identifiable and removable |
| GET | `/api/loan-balances/:loanId/:year/:month` | Balance entry for a month |
| GET | `/api/loan-balances/total/history` | Total debt over time; `total_debt` and `loan_count` are null for months with unavailable legacy balances |
| POST | `/api/loan-balances` | Create or update a balance entry. If a mortgage's later balances can't be rebuilt, the change is undone and the answer is 500 (also for PUT, DELETE and `PUT /api/loans/:id/rate`) |
| PUT | `/api/loan-balances/:id` | Update a balance entry. 409 when it is moved to a month that already has one |
| DELETE | `/api/loan-balances/:id` | Delete a balance entry |
| GET | `/api/investments` | All investments with current values |
| POST | `/api/investments` | Create an investment; 400 invalid input, 500 unexpected failure (generic message outside development) |
| PUT | `/api/investments/:id` | Update an investment; 400 ID must be a positive safe integer or input is invalid, 404 not found, 500 unexpected failure (generic message outside development) |
| DELETE | `/api/investments/:id` | Delete an investment; 400 ID must be a positive safe integer, 404 not found, 500 unexpected failure (generic message outside development) |
| GET | `/api/investment-values/:investmentId` | Value history (each entry has `source`: `manual`, or `bank` when written from a linked bank account; POST/PUT always save `manual`) |
| GET | `/api/investment-values/:investmentId/:year/:month` | Value for a month |
| POST | `/api/investment-values` | Create or update a value entry; 400 invalid or missing input, 500 unexpected failure (generic message outside development) |
| PUT | `/api/investment-values/:id` | Update a value entry; 400 invalid or missing input, 404 not found, 500 unexpected failure (generic message outside development) |
| DELETE | `/api/investment-values/:id` | Delete a value entry |
| GET | `/api/investment-contributions/:investmentId` | Contributions to an investment (spec 3.3), newest first: `{ contributions: [{ id, investmentId, date, amount, notes, createdAt, bank }], totals: { year, thisYear, allTime } }`. `bank` is the transfer it was recorded from (`{ transactionId, name, date, accountName, accountMask }`) or `null`; `year` is the current year in the business timezone. 404 unknown investment |
| POST | `/api/investment-contributions` | Add a contribution by hand. Body `{ investment_id, date (YYYY-MM-DD, a real date), amount (> 0, at most 2 decimals), notes? }`. 201 with the contribution; 400 invalid input; 404 unknown investment. Logged as `investment_contribution_added` (entity `investment_contribution`) |
| DELETE | `/api/investment-contributions/:id` | Delete a contribution; one recorded from a bank transfer sends that transfer back to the Import Inbox. Returns the deleted contribution; 404 not found. Logged as `investment_contribution_deleted` |

### People, Invoices, Reminders

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/people` | All people |
| POST | `/api/people` | Create a person: body `{ name, dateOfBirth? }` (`YYYY-MM-DD`). 400 invalid name/date, 409 when a person with that name already exists |
| PUT | `/api/people/:id` | Update a person (same body). 400 invalid, 404 unknown id, 409 when the new name belongs to another person |
| DELETE | `/api/people/:id` | Delete a person (their expense assignments go with them). 404 unknown id |
| POST | `/api/invoices/upload` | Upload an invoice (multipart; optional `personId`) |
| GET | `/api/invoices/:expenseId` | All invoices for an expense |
| GET | `/api/invoices/:expenseId/:invoiceId` | Download a specific invoice |
| GET | `/api/invoices/:expenseId/file` | Download the first invoice (legacy) |
| GET | `/api/invoices/:expenseId/metadata` | Invoice metadata |
| PUT | `/api/invoices/:expenseId` | Replace the existing invoice |
| PATCH | `/api/invoices/:invoiceId` | Update the invoice's person link |
| DELETE | `/api/invoices/:invoiceId` | Delete a specific invoice |
| DELETE | `/api/invoices/expense/:expenseId` | Delete all invoices for an expense (legacy) |
| GET | `/api/reminders/status/:year/:month` | Reminder status (investments, loans, credit cards, insurance) |
| GET | `/api/reminders/auto-log-suggestions/:year/:month` | Pending loan auto-log suggestions |

### Analytics — `analyticsRoutes.js`, `merchantAnalyticsRoutes.js`

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/analytics/monthly-summary/:year/:month` | Monthly summary (Analytics Hub) |
| GET | `/api/analytics/trends/:year/:month` | Consolidated trends |
| GET | `/api/analytics/activity-insights/:year/:month` | Activity insights |
| GET | `/api/analytics/period-summary` | Income/spending breakdown over `start`..`end` (`YYYY-MM`) |
| GET | `/api/analytics/data-sufficiency` | Data availability for analytics |
| GET | `/api/analytics/patterns` | Recurring spending patterns |
| GET | `/api/analytics/patterns/day-of-week` | Day-of-week analysis |
| GET | `/api/analytics/seasonal` | Seasonal analysis |
| GET | `/api/analytics/predictions/:year/:month` | Month-end prediction |
| GET | `/api/analytics/predictions/:year/:month/comparison` | Historical comparison |
| GET | `/api/analytics/anomalies` | Detected anomalies |
| POST | `/api/analytics/anomalies/:expenseId/dismiss` | Dismiss an anomaly |
| POST | `/api/analytics/anomalies/:expenseId/mark-expected` | Mark an anomaly as expected (creates a suppression rule) |
| GET | `/api/analytics/anomaly-suppression-rules` | Suppression rules |
| DELETE | `/api/analytics/anomaly-suppression-rules/:id` | Delete a suppression rule |
| GET | `/api/analytics/merchants` | Top merchants |
| GET | `/api/analytics/merchants/:name` | Merchant details |
| GET | `/api/analytics/merchants/:name/trend` | Merchant monthly trend |
| GET | `/api/analytics/merchants/:name/expenses` | Merchant expenses |

### System — backup, activity log, settings, auth, health, sync

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/backup` | Download a backup (legacy) |
| GET | `/api/backup/list` | List backups |
| GET | `/api/backup/stats` | Backup storage statistics |
| GET | `/api/backup/config` | Backup configuration |
| PUT | `/api/backup/config` | Update backup configuration. `400`, with nothing saved, if `time` isn't a 24-hour `HH:MM` time or the folder can't be used |
| POST | `/api/backup/manual` | Run a backup now |
| POST | `/api/backup/restore` | Restore from an uploaded backup file (multipart `backup`, one file, up to 2 GB; `413` if larger, or if the archive would unpack to more than 8 GB) |
| POST | `/api/backup/restore-archive` | Restore from an existing backup by filename |
| GET | `/api/activity-logs` | Recent activity events (paginated) |
| GET | `/api/activity-logs/stats` | Cleanup statistics |
| GET | `/api/activity-logs/settings` | Retention settings |
| PUT | `/api/activity-logs/settings` | Update retention settings |
| GET | `/api/settings/timezone` | Get timezone setting |
| PUT | `/api/settings/timezone` | Update timezone setting |
| GET | `/api/auth/status` | Auth mode and status (public) |
| POST | `/api/auth/login` | Log in (public) |
| POST | `/api/auth/refresh` | Refresh access token via cookie (public) |
| POST | `/api/auth/logout` | Log out |
| PUT | `/api/auth/password` | Set or change the password |
| DELETE | `/api/auth/password` | Remove the password (back to open mode) |
| GET | `/api/health` | Health check (public; 503 if the database is unreachable). Anonymous callers with a password set get only `status` and `database`; a valid Bearer token (or open mode) adds version, uptime, image details and the SSE count |
| GET | `/api/version` | Version, commit, build date, `startupId` |
| GET | `/api/version/check-update` | Check GitHub Releases for a newer version |
| GET | `/api/sync/events` | Server-Sent Events stream for real-time sync (with a password set: `?ticket=` from the endpoint below) |
| POST | `/api/sync/ticket` | Single-use, 30-second ticket for opening the stream (Bearer token required when a password is set) |

### Notifications — `notificationRoutes.js`

Discord notifications through Notifiarr Passthrough (Settings → Notifications). The API key is stored encrypted and only returned as a masked hint.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/settings/notifications` | `{ enabled, configured, keyHint, keyError, channelId, pingUserId, events: [{ key, label, enabled }] }` |
| PUT | `/api/settings/notifications` | Save: body `{ apiKey?, channelId?, pingUserId?, enabled?, events? }` (strings; Discord IDs must be strings because they exceed JavaScript's safe integer range;`events` is the list of enabled event keys; a blank `apiKey` keeps the saved key; an empty `channelId` / `pingUserId` clears it). Logged as `settings_updated` (`section: 'notifications'`, no key). 400 when invalid or when turning on without an API key and channel |
| POST | `/api/settings/notifications/test` | Post a test message with the given or saved credentials (same body, nothing saved): `{ ok, message }` |
| DELETE | `/api/settings/notifications` | Remove the API key, channel and ping user and turn notifications off (the event selection is kept). Logged as `settings_updated` |

### Plaid Bank Import — `plaidRoutes.js`

Every route except `/status`, `/settings`, the Inbox (`/inbox...`, `/transactions...`) and the file imports (`/file-accounts`, `/payment-methods/:id/import-file`) returns `503` until Plaid is configured (Settings → Bank Import, or `PLAID_*` environment variables): the Inbox and file imports never contact Plaid. Plaid API failures return `502` with Plaid's error code in the message. See [Plaid Bank Import](features/PLAID_INTEGRATION.md).

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/plaid/status` | `{ enabled, source: 'settings'\|'env'\|'none', environment, trial: { limit, used } \| null, toReview, fileAccounts, needsAttention: [{ id, institutionName, status: 'needs_login'\|'gone' }], staleData: [{ id, institutionName, bankUpdatedAt, institutionStatus }] }` (Production only reports Trial usage; `toReview` is the number of rows the Inbox's To review tab lists: `new` rows in bucket `spending` on accounts mapped to a payment method plus pending charges the bank dropped (Not expenses rows are not counted); `fileAccounts` is how many payment methods are imported from files only; without Plaid keys only `enabled`, `source`, `fileAccounts` and `toReview` are sent; `needsAttention` lists banks in the current environment that need the user, `staleData` banks Plaid hasn't had new data from for over 12 hours) |
| GET | `/api/plaid/settings` | `{ source, editable, enabled, environment, clientIdHint, secretHint, problems, keySource, connectedBanks: { sandbox, production } }`; keys only as masked hints |
| PUT | `/api/plaid/settings` | Save keys: body `{ clientId?, secret?, environment? }` (blank keeps the saved value). 400 invalid, 409 when `PLAID_*` env vars are set or banks from the other environment are connected |
| POST | `/api/plaid/settings/test` | Check keys with Plaid without saving (same body): `{ ok, environment, message }` |
| DELETE | `/api/plaid/settings` | Remove saved keys (409 while banks are connected or when env vars are set) |
| POST | `/api/plaid/link-token` | Create a Plaid Link token (`{ linkToken, expiration }`). Body `{ itemId? }`: with `itemId`, a token for *update mode* to repair that bank's login (no Trial slot used; 404 unknown bank, 409 bank from the other environment). `{ itemId, selectAccounts: true }` also lets the user choose which accounts to share, to add one opened since (ignored without `itemId`) |
| POST | `/api/plaid/items` | Connect a bank: body `{ publicToken, institutionName? }`; returns the item with its accounts (201) |
| POST | `/api/plaid/items/:id/reconnected` | After update mode succeeds: clears the bank's error, logs `plaid_item_updated` and syncs it at once. Returns `{ item, sync }` (`sync` is the sync result, or `{ error }` if it still fails). 404 unknown bank, 409 other environment |
| POST | `/api/plaid/items/:id/refresh` | Ask Plaid to fetch from the bank now (`/transactions/refresh`; Log in again). Returns `{ status: 'refreshing', item }`, or `{ status: 'needs_login', item }` when the bank needs a login first (the bank is marked as needing one; open update mode). 404 unknown bank, 409 other environment, 502 other Plaid errors |
| GET | `/api/plaid/items` | Connected banks with their accounts (`{ items }`; each account has `paymentMethodId`, `investmentId` (the investment an `investment` account is linked to) and the balances stored by the last sync: `currentBalance`, `availableBalance`, `balanceCurrency`, `balanceAsOf`, null before the first), each with `status`: `ok`, `needs_login`, `gone`, `error` or `stale` (no new data from Plaid for over 12 hours), and `bankUpdatedAt`, `bankUpdateFailedAt`, `institutionStatus`, `institutionStatusSince` (recorded after each sync); never includes tokens |
| DELETE | `/api/plaid/items/:id` | Disconnect a bank (removes it at Plaid; keeps added/matched links) (204) |
| PUT | `/api/plaid/accounts/:id` | Map an account to a payment method: body `{ paymentMethodId }` (`null` = don't import); or link an `investment` account to an investment: body `{ investmentId }` (`null` = unlink; nothing is imported, the bank's balance shows next to the investment); or `{ showBalance: true \| false }` to show the balance of a `depository` account, or of an `investment` account no investment is linked to (a savings or brokerage account), on the Financial Overview and count it in net worth (nothing is imported). An account has one target: mapping it to a payment method or linking an investment clears the other and resets `showBalance`. Returns the account (`investmentId`, `paymentMethodId`, `showBalance`, balances). 400 `investmentId` on a non-investment account / unknown investment / unknown or inactive payment method, `showBalance` that isn't a boolean / on a card or loan account / on an account mapped to a payment method or linked to an investment, 404. Logged as `plaid_account_updated` |
| POST | `/api/plaid/accounts/:id/import-file` | Import a CSV exported from the bank's website into the account (fallback when Plaid can't fetch): body `{ csv, fromDate?, dryRun? }` (up to 2 MB and 10,000 rows). `fromDate` defaults to the first date Plaid has for the account. Supported formats: Wealthsimple credit card and chequing, CIBC credit card, RBC credit card. Rows matching transactions already received fill in missing details (settled amount, dates, merchant) and count as `updated`; `settled` counts pending rows the file settled. Returns `{ format, formatLabel, accountName, fromDate, defaultFromDate, total, beforeFrom, alreadyFromBank, unchanged, updated, added, pendingAdded, settled, dryRun }`; with `dryRun` nothing is saved. Logged as `plaid_file_imported` when rows were added or updated. 400 unknown format / more than 10,000 rows / wrong account type or number / account not mapped / bad date, 404, 409 other environment |
| POST | `/api/plaid/payment-methods/:id/import-file` | Import a bank CSV into payment method `:id` when no Plaid account imports into it (a bank Plaid can't connect, such as RBC; credit cards only so far). Same body and result as the account import; `fromDate` defaults to 30 days back. The first import creates the payment method's stand-in account (`plaid_accounts.source = 'file'`) and keeps the file's card number's last four digits, so a later file of another card is refused; a preview (`dryRun`) writes nothing, not even the account. Works without Plaid keys. 400 unknown format / wrong account type or card / payment method that can't take a file (cash), 404 unknown or inactive, 409 a Plaid account already imports into it |
| GET | `/api/plaid/file-accounts` | Payment methods imported from files only: `{ accounts: [{ id, name, mask, type, paymentMethodId, rowCount, lastImportedAt }] }`. Works without Plaid keys |
| POST | `/api/plaid/sync` | Sync all banks: `{ results: [{ id, institutionName, added, updated, removed, updateStatus } \| { id, institutionName, error }], totals }` |
| POST | `/api/plaid/sync?ifStaleMinutes=N` | Sync on opening the app: starts a background sync of banks not synced (or attempted) in the last N minutes (5-1440), skipping banks that need the user; answers at once with `{ started, banks }`. 400 for N out of range |
| GET | `/api/plaid/sync-settings` | Automatic sync schedule: `{ enabled, intervalMinutes, startHour, endHour }` (default `true, 30, 6, 23`; business timezone) |
| GET | `/api/plaid/card-balances` | Credit card balance check for every active credit card mapped to a bank account (current environment): `{ cards: [{ paymentMethodId, name, accounts, itemIds, status: 'match'\|'differs'\|'unknown', bank: { owed, includesPending, availableLagging?, asOf, currency } \| null, tracker, difference, futureDated: { amount, count }, causes, unexplained, awaitingMatch, splitCharges, limit: { bank, tracker, utilization }, bankError }] }`. `difference` is bank − tracker (tracker = as-of-today balance). Each cause has `type` (`bank_only`, `tracker_only`, `settling`, `likely_pending`, `from_file`, `cancelled`, `fixed_expense`, `credit_balance`), date, name, amount and its `effect` on the difference. Read-only |
| GET | `/api/plaid/card-cycles/:id` | Statement check for credit card (payment method) `:id`: the last (up to 3) closed billing cycles the bank's history fully covers, newest first: `{ paymentMethodId, name, billingCycleDay, cycles: [{ startDate, endDate, bank: { total, count }, tracker: { total, count }, difference, status: 'match'\|'differs', matchedCount, awaitingMatch, causes }] }`. Bank = settled, non-removed bank transactions posted in the cycle; tracker = the card's expenses by posted date (else date) minus its payments. `difference` is bank − tracker; each cause has `type` (`bank_only`, `tracker_only`, `other_statement`, `amount_differs`, `fixed_expense`, `cancelled`, `pending`), date, name and its `effect` on the difference (the effects add up to it). `cycles` is empty without a billing cycle day or bank history. 404 not linked to a bank. Read-only |
| POST | `/api/plaid/card-balances/:id/use-bank-limit` | Set credit card `:id`'s limit to the one its bank reports; returns the payment method. Logged as `payment_method_updated`. 404 not linked to a bank, 400 the bank sent no limit |
| PUT | `/api/plaid/sync-settings` | Save the schedule: body `{ enabled?, intervalMinutes? (30\|60\|120), startHour? (0-23), endHour? (1-24, after start) }`. Logged as `settings_updated` (`section: 'plaid_auto_sync'`). 400 when invalid |
| GET | `/api/plaid/inbox?status=new\|ignored&bucket=spending\|not_expense` | Staged transactions from mapped accounts. For `new`, `bucket` picks the tab (default `spending` = To review; `not_expense` = Not expenses: card payments, and transfers out of a bank account other than Interac e-Transfers); `ignored` lists every ignored row whatever its bucket (400 for an unknown status or bucket). Each row has `bucket`, `kind` (`card_payment`\|`transfer`\|`loan_payment`\|null), `billingCycleDay` (the card's statement close day, or null), `place` (for charges: the place chosen before for the same bank description, else an existing place the description starts with, else the bank's text; `rawName` is the bank's description), `suggestedCategory`, `matchCandidates` (each with `amount`, `originalCost`, `chargedAmount`, `amountDiff` (the bank's amount minus the charged amount; 0 for an exact match, otherwise a near miss within max($1.00, 1%)) and `canUseBankAmount` (a near miss on a plain expense: it can be matched with `updateAmount`); exact amounts first), `fixedCandidates` (each with `name`, `amount`, `dueDay`, `expectedDate`, `amountDiffers` and, for a fixed expense linked to a loan that isn't paid off, `loanPayment`: `{ loanId, loanName, existing: { id, date, amount } | null }`, `existing` being the unclaimed logged payment within 5 days of the landing that the bank payment most likely is), `isDeposit` (money in on a non-credit-card account), `incomeCandidates` (each with `name`, `year`, `month`, `amount`, `amountDiffers`, `nameMatch`), `incomeSuggestion` (`{ name, category }` for Add income), `insurance` (deposits: `{ suggested }`, true when the description was applied to insurance before or an open claim's expected payout equals the deposit; `null` otherwise), `reimbursement` (a settled credit on a card that isn't a card payment, or a settled deposit into a mapped account: `{ kind: 'refund'\|'deposit', suggested }`, `suggested` when a purchase at that merchant or an expense that fits exists; `null` otherwise), `split` (a settled charge that at least two unlinked expenses could be parts of: `{ suggested }`, true when exactly one combination of 2 to 4 of them adds up to the charge; `null` otherwise; spec 3.9), `contribution` (a settled transfer out of a bank account, or a debit whose description was recorded as a contribution before: `{ suggestedInvestmentId }`, the investment earlier bank contributions with that description and amount went to that has none of that amount in the row's month yet (computed over both tabs), else one the description names, else `null`; `null` for other rows; spec 3.3), `loanBalance` (a settled deposit into a mapped account when a line of credit that isn't paid off exists: `{ suggested }`, true when a deposit with the same description was linked to a loan balance before; `null` otherwise; spec 3.10), `pending` (not settled yet: addable/matchable, never offered fixed-expense or income candidates) and `canAdd`, and `cardPayment` (`null`, or for a credit on a card / a debit that may be a card payment: `{ side: 'card'\|'funding', kind: 'card_payment'\|null, looksLikeCardPayment, pairCandidates: [{ id, date, amount, accountName, accountMask, paymentMethodName }] (the other side's settled rows: same cents, within 5 days), paymentCandidates: [{ id, paymentMethodId, paymentMethodName, date, amount, notes }] (recorded payments it could be one side of) }`); plus `counts` (`{ toReview, notExpenses }` for the tab labels; `toReview` equals `/status` `toReview`), `hiddenUnmapped` (new rows hidden because their account has no payment method), `hiddenUnknown` (new rows hidden because their account was never listed by Plaid), `unconnectedCards` (`[{ id, name }]`: active credit cards with no bank account, for `new` only), `investments` (`[{ id, name, type }]`: the investments to record a contribution to, when a row has `contribution`) and, for `new` with bucket `spending`, `cancelled` (pending charges added as expenses that the bank dropped: `{ id, date, place, amount, expense: { id, place, amount, date }, settledCandidates: [{ id, date, place, amount }] }`) |
| POST | `/api/plaid/inbox/:id/add` | Create an expense: body `{ type, place?, date?, notes? }` (201; 400 for refunds/validation, 409 if already reviewed) |
| POST | `/api/plaid/inbox/:id/add-split` | Create one expense per category for a charge still to review: body `{ parts: [{ type, amount, notes? }], place?, date? }`. At least two parts whose amounts add up to the bank amount to the cent; the expenses share the place and date (defaults as for `add`). The row becomes `added`: its primary expense (`expense_id`) is the largest part and the rest are `plaid_split_links`, so it works like a split matched from the Inbox. A settled credit card charge gives every part the bank's posted date when later than the purchase date. All of it commits together or not at all. Returns `201 { transaction, expenses }` in the order of the parts. Logged as `expense_added` per expense and `plaid_transaction_updated` (`action: 'add_split'`). 400 not adding up / fewer than two parts / invalid part / a credit / unmapped account, 404, 409 already reviewed or the row changed meanwhile |
| POST | `/api/plaid/inbox/:id/match` | Link to an existing expense: body `{ expenseId, updateAmount? }`. With `updateAmount: true` a plain expense (no original cost, not insurance-tracked) also takes the bank's amount, through the expense service (logged as `expense_updated`); it is done first and reverted if the link then fails. Returns `{ transaction, postedDateUpdated, amountUpdated }`. 400 different payment method / `updateAmount` on a credit, a reimbursed or an insurance-tracked expense, 404, 409 already linked or the row changed meanwhile |
| POST | `/api/plaid/inbox/:id/match-fixed` | Confirm a fixed expense: body `{ fixedExpenseId, loanPayment?, loanPaymentId? }`. Records the landing date; a different bank amount updates the fixed expense amount (logged as `fixed_expense_updated`). For a fixed expense linked to a loan that isn't paid off, `loanPayment` ties the bank payment to the loan's payment history (spec 3.5): `'log'` records a payment at the bank's posted date and amount (through the loan payment service: `loan_payment_added`, a mortgage's balances rebuilt; note "Recorded from bank: <fixed expense>"), `'link'` names the logged payment `loanPaymentId` (same loan, dated within 5 days of the landing, not named by another bank payment); omitted or `'none'`: no loan payment is touched. Returns `{ transaction, fixedExpense: { id, name, plannedAmount, amount, amountUpdated, landedDate, loanPayment: { id, loanId, loanName, amount, date, created } \| null } }`. The confirmation, the amount and the loan payment are saved together or not at all, including when a mortgage's balances can't be rebuilt. 400 other payment method / outside the due window / update failed / not linked to a loan / loan paid off / payment of another loan / payment too far from the landing / unknown `loanPayment`, 404, 409 already confirmed / payment already named by another bank payment |
| POST | `/api/plaid/inbox/:id/match-income` | Confirm expected income with a deposit: body `{ incomeSourceId, updateAmount? = true }`. Records the landing date; with `updateAmount` a different deposit amount becomes the income amount (logged as `income_source_updated`). 400 not a deposit / outside the month window / update failed, 404, 409 already confirmed |
| POST | `/api/plaid/inbox/:id/add-income` | Create an income source in the deposit's month from a deposit: body `{ name?, category? }` (`Salary`, `Government`, `Gifts`, `Other`; default `Other`). Logged as `income_source_added` (201; 400 not a deposit / invalid category, 409 already reviewed) |
| POST | `/api/plaid/inbox/:id/card-payment` | Credit card payments. The row's side decides what the body may carry: `{ creditCardPaymentId }` links the row (a credit on a card, or a debit elsewhere) to a payment that is already recorded; `{ alsoLinkId? }` on a settled credit on a card records the payment on that card (bank amount, the credit's posted date) and links it, taking the paying debit `alsoLinkId` along (same amount to the cent, settled, within 5 days, not on a card); `{ paymentMethodId }` on a settled debit records the payment to a card that has **no bank account connected**. Returns `{ created, payment, transaction, linkedTransactionIds }`: 201 when a payment was recorded, 200 when linked. Logged as `credit_card_payment_added` (when recorded) and `plaid_transaction_updated` (`action: 'card_payment'`) per bank row. 400 wrong side / pending / body that doesn't fit the row / payment on another card or not the same amount and window / connected card; 404 row or payment not found; 409 row already reviewed or the payment already has a bank row on that side. Nothing is created when any row can't be linked |
| POST | `/api/plaid/inbox/:id/contribution` | Record a settled transfer out of a bank account (not a card) as a contribution to an investment (spec 3.3). Body `{ investmentId }`; the contribution takes the bank amount and posted date (notes `Bank: <description>`) and is linked in one transaction (`plaid_contribution_links`, row status `matched`). Returns `{ contribution, transaction }` with 201. Logged as `investment_contribution_added` and `plaid_transaction_updated` (`action: 'contribution'`). 400 a card row, money in, pending or no investment chosen; 404 row or investment not found; 409 row already reviewed. Deleting the contribution (or its investment) returns the row to the Inbox |
| POST | `/api/plaid/inbox/:id/cancelled` | Review a pending charge that was added/matched as an expense and then dropped by the bank: body `{ action: 'keep' \| 'delete_expense' \| 'link', postedId? }`. `link` moves the expense link to `postedId` (a settled, unreviewed row on the same account) and brings the expense amount in line. 404 not a dropped pending charge, 400 invalid action/row |
| GET | `/api/plaid/inbox/:id/loan-balance-candidates` | Lines of credit (not paid off) with their last 12 balance entries, and the entry a lender's deposit most likely explains (spec 3.10). Returns `{ deposit: { id, amount, date, name }, loans: [{ id, name, entries: [{ id, year, month, balance, rate, increase (over the entry before, null for the first), drawn (linked deposits' total), drawCount, remaining (increase − drawn) }] }], suggestion: { loanId, entryId, reason: 'exact'\|'room'\|'next' } \| null }`. 400 not a settled deposit into a mapped account, 404, 409 already reviewed |
| POST | `/api/plaid/inbox/:id/loan-balance` | Link a lender's deposit to the balance entry it explains. Body `{ loanBalanceId }`; the entry's balance is not changed (`plaid_loan_balance_links`, row status `matched`). Returns `{ transaction, link: { loanId, loanBalanceId } }` with 201. Logged as `plaid_transaction_updated` (`action: 'loan_balance'`). 400 not a settled deposit into a mapped account, no entry chosen, or an entry of a loan that isn't a line of credit or is paid off; 404 row or entry not found; 409 row already reviewed |
| DELETE | `/api/plaid/inbox/:id/loan-balance` | Undo: the deposit returns to the Inbox; the entry is untouched. Logged as `loan_balance_undone`. 404 not linked, 409 |
| GET | `/api/plaid/loans/:id/draws` | The deposits linked to a loan's balance entries, for its balance history: `{ draws: [{ loanBalanceId, transactionId, date, amount, name }] }` |
| GET | `/api/plaid/inbox/:id/insurance-candidates?includePaid=true` | Insurance claims a deposit could reimburse: insurance-eligible medical expenses from the 180 days before it (In progress, Not claimed; Paid with an out-of-pocket above $0 only with `includePaid`). Returns `{ deposit: { id, amount, date, name }, candidates: [{ expenseId, date, place, claimStatus, originalCost, outOfPocket, reimbursed (by the bank so far), unreimbursed (what may still be applied), expectedPayout, rank: 'exact'\|'combination'\|null, people: [{ personId, name, originalAmount, amount }] }], suggestion: [{ expenseId, amount }] \| null (the exact match, or the one combination adding up to the deposit), paidAvailable }`. 400 not a deposit, 404, 409 already reviewed |
| POST | `/api/plaid/inbox/:id/insurance` | Apply a deposit to insurance claims: body `{ claims: [{ expenseId, amount }] }`, amounts above $0 adding up to the deposit to the cent, each at most what is still unreimbursed. In one transaction each claim becomes Paid with out-of-pocket = original cost − everything reimbursed and each person's share recomputed (in proportion to their original amounts); the deposit is `matched`. Returns `{ transaction, deposit, claims: [{ expenseId, place, date, amount, previousOutOfPocket, outOfPocket, previousStatus, claimStatus, people: [{ personId, amount }] }] }`. Logged as `plaid_transaction_updated` (`action: 'insurance'`) plus `expense_updated` and `insurance_status_changed` per claim. 400 not a deposit / amounts don't add up / over-reimbursed / not an insurance claim, 404, 409 already reviewed |
| DELETE | `/api/plaid/inbox/:id/insurance` | Undo: the deposit returns to the inbox; each claim's out-of-pocket is recomputed from the deposits still linked, or restored exactly (out-of-pocket, status, people) when none is left. Returns `{ transaction, claims }`; logged as `plaid_transaction_updated` (`action: 'insurance_undone'`) plus the claim events. 404 not applied to insurance |
| GET | `/api/plaid/inbox/:id/reimbursement-candidates?all=true` | Expenses a settled credit on a credit card (a refund) or a settled deposit into a mapped bank account could have repaid, best first (spec 3.6, 3.8). Expenses from the 90 days before the row; never insurance claims or expenses split between people. A refund: purchases on that card charged at least the refund, at the same merchant (place, or the bank's merchant id) or with a reimbursement entered by hand of at least the refund; `all` adds other merchants. A deposit: expenses on any payment method with something left, ranked by a sender learned from earlier deposits, a reimbursement entered by hand that covers the deposit (all or part of it), an exact amount (or half of it), a shared name, then the newest; 40 listed, `all` up to 300. Returns `{ kind: 'refund'\|'deposit', row: { id, amount, date, name }, candidates: [{ expenseId, date, place, notes, type, method, paymentMethodId, amount (out of pocket), originalCost, charged, reimbursed, enteredPool (reimbursement entered by hand that no bank row accounts for yet), tags: ['learned'\|'entered'\|'exact'\|'half'\|'name'\|'merchant'], alreadyEntered }], suggestion: [{ expenseId, amount, alreadyEntered }] \| null, moreAvailable }` (+ `place` for a refund). 400 pending / not a credit on a card or a deposit, 404, 409 already reviewed |
| POST | `/api/plaid/inbox/:id/reimbursement` | Apply a refund or deposit to expenses: body `{ expenses: [{ expenseId, amount, alreadyEntered? }] }`. A refund repays exactly one purchase on that card, for the whole credit; a deposit's amounts add up to it to the cent, each above $0 and at most what the expense still cost out of pocket. `alreadyEntered: true` (counts against a reimbursement you entered by hand that is at least that large and not yet claimed by another bank row, so a part payment of it works) leaves the expense as it is. In one transaction each expense becomes a reimbursement (`original_cost` = what was charged, kept when set; `amount` = out of pocket, $0.00 for a full refund), the row is `matched`, and a refund is also recorded as a payment on the card on its posted date (`notes` "Refund: <place>"). Returns `{ transaction, kind, expenses: [{ expenseId, place, date, reimbursed, previousAmount, amount, originalCost, alreadyEntered }], payment? }`. Logged as `plaid_transaction_updated` (`action: 'reimbursement'`), `credit_card_payment_added` (refund) and `expense_updated` per expense that changed. 400 amounts don't add up / more than is left / insurance claim / split between people / another card / charged less than the refund / nothing entered by hand, 404, 409 already reviewed |
| DELETE | `/api/plaid/inbox/:id/reimbursement` | Undo: each expense gets back what the row took off it (and its original cost when no other bank row still reimburses it), a refund's card payment is deleted, and the row returns to the inbox. Returns `{ transaction, expenses }`; logged as `plaid_transaction_updated` (`action: 'reimbursement_undone'`), `credit_card_payment_deleted` and `expense_updated`. 404 not applied, 409 changed meanwhile |
| GET | `/api/plaid/transactions/:id/split-candidates` | The unlinked expenses a **settled charge** on a mapped account could be split across (spec 3.9): same payment method, dated like a normal match (±3 days, or up to 10 days earlier for a posting-dated row), charged less than what is left of the charge (`COALESCE(original_cost, amount)`), closest date first, 40 listed. Works for a charge still to review (`mode: 'match'`: needs a complete set of at least two) and for one already linked to an expense (`mode: 'complete'`: more expenses, within what is left). Returns `{ mode, row: { id, date, name }, bankAmount, partsTotal (what its linked expenses were charged), remaining, minExpenses (2 or 1), parts: [{ expenseId, date, place, notes, type, amount, originalCost, charged }] (already linked), candidates: [same fields], suggestion: [expenseId] \| null }`; `suggestion` is the one combination of 2 to 4 candidates (1 to 4 for `complete`) that adds up to `remaining` to the cent, `null` when none or several do. 400 pending / dropped / a credit / no payment method / linked to no expense, 404, 409 ignored |
| POST | `/api/plaid/transactions/:id/split` | Link the charge to several expenses: body `{ expenseIds: [number] }`. A charge **to review** must get a complete set (at least two expenses whose charged amounts add up to the bank amount to the cent): the row becomes `matched`, its primary expense (`expense_id`) is the largest and the rest are `plaid_split_links`. A charge **already linked** takes one or more expenses as long as the total stays within the charge (it can be completed one expense at a time). All expenses must use the account's payment method and be unlinked. A settled credit card charge gives each expense the bank's posted date, as a plain match does; nothing else about the expenses changes. Returns `{ transaction, expenseIds, total, complete }`. Logged as `plaid_transaction_updated` (`action: 'match_split'`, or `'split_added'` for a charge already linked); no expense events. 400 not adding up / over the charge / one expense for a charge to review / another payment method / pending / a credit, 404, 409 an expense is already linked, the row changed meanwhile |
| DELETE | `/api/plaid/transactions/:id/split/:expenseId` | Take an expense out of a split charge; it becomes unlinked and the others stay linked (the next one becomes the row's `expense_id` when it was the primary). Returns `{ transaction, expenseIds }` (what remains); logged as `plaid_transaction_updated` (`action: 'split_removed'`). 400 a charge with a single expense / not linked to expenses, 404 not part of this charge |
| POST | `/api/plaid/inbox/:id/ignore` | Ignore a transaction (409 if already reviewed) |
| POST | `/api/plaid/inbox/:id/unignore` | Return an ignored transaction to the inbox; a row marked not an expense returns to To review |
| POST | `/api/plaid/inbox/:id/bucket` | Body `{ bucket: 'spending'\|'not_expense' }`: `spending` moves a Not expenses row to To review; `not_expense` marks a row still to review as not an expense (done: status `ignored`, listed under Done & ignored). The choice sticks (`bucket_overridden`): later syncs no longer classify the row. Returns `{ transaction }`; logged as `plaid_transaction_updated` (`action: 'bucket'`). 400 bad id or bucket, 404, 409 already reviewed |
| POST | `/api/plaid/inbox/not-expenses/done` | Mark every open Not expenses row done (as `bucket: 'not_expense'` does for one; a row changed meanwhile is skipped). Returns `{ done }` (how many) |
| POST | `/api/plaid/transactions/:id/unlink` | Unlink from bank: an added or matched row, or one confirming a fixed expense or income, goes back to the Inbox; the expense / fixed expense / income (and a loan payment recorded from the confirmation) is kept. Returns `{ transaction }`; logged as `plaid_transaction_updated` (`action: 'unlink'`). 404; 409 not linked, the row changed meanwhile, a pending charge the bank cancelled, or a split / card payment / insurance / reimbursement link (each has its own undo, named in the error) |

`GET /api/expenses` adds a `bankLink` field to each expense: `{ bankTransactionId, status: 'added'|'matched', name, rawName, date, amount, pending, removed, disconnected, probablyPending? }`, or `null` when it is not linked to a bank transaction. `split: { parts, total }` is added when the bank charge is split across several expenses (spec 3.9): how many expenses it is linked to and what they were charged in all; every one of those expenses has the same `bankLink` (the charge), so each is compared with the bank by the total. `probablyPending: true` marks a recent charge that a bank which doesn't report pending charges (Wealthsimple) sent as posted but its card balance doesn't include yet (the balance check's `likely_pending`). Insurance-eligible expenses also get `insuranceReimbursements: [{ plaidTransactionId, amount, date, name }]` (insurer deposits applied in the Inbox; `[]` when none). Other expenses repaid through the bank (a card refund or a deposit from a person) get `bankReimbursements: [{ plaidTransactionId, kind: 'refund'\|'deposit', amount, date, name }]` (absent when none). `GET /api/fixed-expenses/:year/:month` adds `bankConfirmation` to each item: `{ bankTransactionId, landedDate, amount, plannedAmount, name, expectedDate, daysFromDue }`, or `null` (income sources' `bankConfirmation` also has `bankTransactionId`, for Unlink from bank).

---

# Invoice API

## Endpoints

### 1. Upload Invoice

Upload a PDF invoice for a tax-deductible expense (Tax - Medical or Tax - Donation). Supports multiple invoices per expense with optional person linking (medical expenses only).

**Endpoint:** `POST /invoices/upload`

**Content-Type:** `multipart/form-data`

**Request Body:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| expenseId | number | Yes | ID of the tax-deductible expense to attach invoice to |
| invoice | File | Yes | PDF file to upload (max 10MB) |
| personId | number | No | ID of person to link invoice to (v4.13.0+, medical expenses only) |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "invoice": {
    "id": 1,
    "expenseId": 123,
    "personId": 5,
    "personName": "John Doe",
    "filename": "123_1704067200_receipt.pdf",
    "originalFilename": "receipt.pdf",
    "fileSize": 245760,
    "uploadDate": "2025-01-01T12:00:00Z"
  }
}
```

**Error Responses:**

```json
HTTP/1.1 400 Bad Request
{
  "error": "Only PDF files are allowed"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "error": "Person is not assigned to this expense"
}
```

```json
HTTP/1.1 413 Payload Too Large
{
  "error": "File size exceeds 10MB limit"
}
```

```json
HTTP/1.1 404 Not Found
{
  "error": "Expense not found"
}
```

```json
HTTP/1.1 409 Conflict
{
  "error": "Invoices can only be attached to tax-deductible expenses (Tax - Medical or Tax - Donation)"
}
```

**Example:**
```javascript
const formData = new FormData();
formData.append('expenseId', 123);
formData.append('invoice', pdfFile);
formData.append('personId', 5); // Optional: link to person (medical expenses only)

const response = await fetch('http://localhost:2424/api/invoices/upload', {
  method: 'POST',
  body: formData,
  credentials: 'include'
});

const data = await response.json();
```

---

### 2. Get All Invoices for Expense

Retrieve all invoices attached to an expense.

**Endpoint:** `GET /invoices/:expenseId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| expenseId | number | Yes | ID of the expense |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "invoices": [
    {
      "id": 1,
      "expenseId": 123,
      "personId": 5,
      "personName": "John Doe",
      "filename": "123_1704067200_receipt.pdf",
      "originalFilename": "receipt.pdf",
      "fileSize": 245760,
      "uploadDate": "2025-01-01T12:00:00Z"
    },
    {
      "id": 2,
      "expenseId": 123,
      "personId": 6,
      "personName": "Jane Doe",
      "filename": "123_1704153600_medical_bill.pdf",
      "originalFilename": "medical_bill.pdf",
      "fileSize": 512000,
      "uploadDate": "2025-01-02T12:00:00Z"
    }
  ],
  "count": 2
}
```

**Error Responses:**

```json
HTTP/1.1 404 Not Found
{
  "error": "Expense not found"
}
```

**Example:**
```javascript
const response = await fetch(`http://localhost:2424/api/invoices/${expenseId}`, {
  credentials: 'include'
});

const data = await response.json();
console.log(`Found ${data.count} invoices`);
```

---

### 3. Get Specific Invoice File

Retrieve a specific PDF file by invoice ID.

**Endpoint:** `GET /invoices/:expenseId/:invoiceId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| expenseId | number | Yes | ID of the expense |
| invoiceId | number | Yes | ID of the specific invoice |

**Success Response:**
```
HTTP/1.1 200 OK
Content-Type: application/pdf
Content-Disposition: inline; filename="receipt.pdf"
Content-Length: 245760

[PDF file binary data]
```

**Error Responses:**

```json
HTTP/1.1 404 Not Found
{
  "error": "Invoice not found"
}
```

```json
HTTP/1.1 403 Forbidden
{
  "error": "You don't have permission to access this invoice"
}
```

**Example:**
```javascript
const response = await fetch(`http://localhost:2424/api/invoices/${expenseId}/${invoiceId}`, {
  credentials: 'include'
});

if (response.ok) {
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  // Use url to display PDF
}
```

---

### 4. Get Invoice Metadata

Retrieve invoice information for all invoices without downloading files.

**Endpoint:** `GET /invoices/:expenseId/metadata`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| expenseId | number | Yes | ID of the expense |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "invoices": [
    {
      "id": 1,
      "expenseId": 123,
      "personId": 5,
      "personName": "John Doe",
      "filename": "123_1704067200_receipt.pdf",
      "originalFilename": "receipt.pdf",
      "fileSize": 245760,
      "uploadDate": "2025-01-01T12:00:00Z"
    }
  ],
  "count": 1
}
```

**Error Responses:**

```json
HTTP/1.1 404 Not Found
{
  "error": "Expense not found"
}
```

**Example:**
```javascript
const response = await fetch(`http://localhost:2424/api/invoices/${expenseId}/metadata`, {
  credentials: 'include'
});

const data = await response.json();
console.log(`Total invoices: ${data.count}`);
```

---

### 5. Delete Specific Invoice

Remove a specific invoice by its ID.

**Endpoint:** `DELETE /invoices/:invoiceId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| invoiceId | number | Yes | ID of the invoice to delete |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "message": "Invoice deleted successfully"
}
```

**Error Responses:**

```json
HTTP/1.1 404 Not Found
{
  "error": "Invoice not found"
}
```

```json
HTTP/1.1 403 Forbidden
{
  "error": "You don't have permission to delete this invoice"
}
```

**Example:**
```javascript
const response = await fetch(`http://localhost:2424/api/invoices/${invoiceId}`, {
  method: 'DELETE',
  credentials: 'include'
});

const data = await response.json();
if (data.success) {
  console.log('Invoice deleted');
}
```

---

### 6. Update Invoice Person Link

Update the person association for an invoice.

**Endpoint:** `PATCH /invoices/:invoiceId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| invoiceId | number | Yes | ID of the invoice to update |

**Request Body:**
```json
{
  "personId": 5  // or null to unlink
}
```

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "invoice": {
    "id": 1,
    "expenseId": 123,
    "personId": 5,
    "personName": "John Doe",
    "filename": "123_1704067200_receipt.pdf",
    "originalFilename": "receipt.pdf",
    "fileSize": 245760,
    "uploadDate": "2025-01-01T12:00:00Z"
  }
}
```

**Error Responses:**

```json
HTTP/1.1 404 Not Found
{
  "error": "Invoice not found"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "error": "Person is not assigned to this expense"
}
```

**Example:**
```javascript
const response = await fetch(`http://localhost:2424/api/invoices/${invoiceId}`, {
  method: 'PATCH',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ personId: 5 }),
  credentials: 'include'
});

const data = await response.json();
if (data.success) {
  console.log(`Invoice linked to ${data.invoice.personName}`);
}
```

---

### 7. Delete Invoice by Expense ID (Legacy)

Remove all invoices for an expense. Maintained for backward compatibility.

**Endpoint:** `DELETE /invoices/expense/:expenseId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| expenseId | number | Yes | ID of the expense |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "message": "All invoices deleted successfully",
  "deletedCount": 3
}
```

**Note:** This endpoint deletes ALL invoices for the expense. Use `DELETE /invoices/:invoiceId` to delete specific invoices.

---

## Enhanced Expense Endpoints

### Update Insurance Status (Quick)

Quickly update the insurance claim status for a medical expense without modifying other fields.

**Endpoint:** `PATCH /expenses/:id/insurance-status`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | ID of the medical expense |

**Request Body:**
```json
{
  "status": "in_progress"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| status | string | Yes | New claim status: 'not_claimed', 'in_progress', 'paid', 'denied' |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "id": 123,
  "date": "2026-01-15",
  "place": "Medical Clinic",
  "amount": 50.00,
  "type": "Tax - Medical",
  "insurance_eligible": 1,
  "claim_status": "in_progress",
  "original_cost": 200.00
}
```

**Error Responses:**

```json
HTTP/1.1 400 Bad Request
{
  "error": "Claim status must be one of: not_claimed, in_progress, paid, denied"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "error": "Insurance fields are only valid for Tax - Medical expenses"
}
```

```json
HTTP/1.1 404 Not Found
{
  "error": "Expense not found"
}
```

**Example:**
```javascript
const response = await fetch(`http://localhost:2424/api/expenses/${expenseId}/insurance-status`, {
  method: 'PATCH',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ status: 'paid' }),
  credentials: 'include'
});

const updatedExpense = await response.json();
```

---

### Get Expense (Enhanced)

The existing expense endpoint now includes invoice information.

**Endpoint:** `GET /expenses/:id`

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "expense": {
    "id": 123,
    "date": "2025-01-01",
    "place": "Medical Clinic",
    "amount": 150.00,
    "type": "Tax - Medical",
    "method": "Credit Card",
    "week": 1,
    "people": [
      {
        "personId": 1,
        "name": "John Doe",
        "amount": 150.00
      }
    ],
    "invoices": [
      {
        "id": 1,
        "personId": 1,
        "personName": "John Doe",
        "filename": "123_1704067200_receipt.pdf",
        "originalFilename": "receipt.pdf",
        "fileSize": 245760,
        "uploadDate": "2025-01-01T12:00:00Z"
      }
    ],
    "invoiceCount": 1,
    "hasInvoice": true
  }
}
```

---

### Get Tax Deductible Expenses (Enhanced)

The tax deductible endpoint now includes invoice counts and supports filtering.

**Endpoint:** `GET /expenses/tax-deductible`

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| year | number | No | Filter by year (default: current year) |
| invoiceStatus | string | No | Filter by invoice status: 'with', 'without', 'all' (default: 'all') |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "expenses": [
    {
      "id": 123,
      "date": "2025-01-01",
      "posted_date": "2025-01-03",
      "place": "Medical Clinic",
      "amount": 150.00,
      "payment_method_id": 4,
      "type": "Tax - Medical",
      "people": [...],
      "invoiceCount": 2,
      "hasInvoice": true
    },
    {
      "id": 124,
      "date": "2025-01-05",
      "posted_date": null,
      "place": "Pharmacy",
      "amount": 45.00,
      "payment_method_id": 1,
      "type": "Tax - Medical",
      "people": [...],
      "invoiceCount": 0,
      "hasInvoice": false
    }
  ]
}
```

---

# Payment Methods API

## Overview

The Payment Methods API provides endpoints for managing configurable payment methods. Payment methods are now stored in the database instead of being hardcoded, allowing users to create, update, and manage their own payment methods with type-specific attributes.

### Payment Method Types

| Type | Description | Required Fields | Optional Fields |
|------|-------------|-----------------|-----------------|
| `cash` | Cash payments | display_name | - |
| `cheque` | Cheque payments | display_name | account_details |
| `debit` | Debit card payments | display_name | account_details |
| `credit_card` | Credit card payments | display_name, full_name | credit_limit, payment_due_day, billing_cycle_start, billing_cycle_end |

---

## Payment Method Endpoints

### 1. Get All Payment Methods

Retrieve all payment methods with optional filtering.

**Endpoint:** `GET /payment-methods`

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| type | string | No | Filter by type: 'cash', 'cheque', 'debit', 'credit_card' |
| activeOnly | boolean | No | If true, return only active payment methods (default: false) |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "paymentMethods": [
    {
      "id": 1,
      "type": "cash",
      "display_name": "Cash",
      "full_name": "Cash",
      "account_details": null,
      "credit_limit": null,
      "current_balance": 0,
      "payment_due_day": null,
      "billing_cycle_start": null,
      "billing_cycle_end": null,
      "is_active": 1,
      "expense_count": 45,
      "created_at": "2026-01-01T00:00:00Z",
      "updated_at": "2026-01-01T00:00:00Z"
    },
    {
      "id": 4,
      "type": "credit_card",
      "display_name": "CIBC MC",
      "full_name": "CIBC Mastercard",
      "account_details": null,
      "credit_limit": 5000.00,
      "current_balance": 1250.50,
      "payment_due_day": 15,
      "billing_cycle_start": 16,
      "billing_cycle_end": 15,
      "is_active": 1,
      "expense_count": 120,
      "utilization_percentage": 25.01,
      "days_until_due": 5,
      "created_at": "2026-01-01T00:00:00Z",
      "updated_at": "2026-01-15T10:30:00Z"
    }
  ]
}
```

**Example:**
```javascript
// Get all payment methods
const response = await fetch('http://localhost:2424/api/payment-methods');

// Get only active credit cards
const response = await fetch('http://localhost:2424/api/payment-methods?type=credit_card&activeOnly=true');
```

---

### 2. Get Payment Method by ID

Retrieve a specific payment method with computed fields.

**Endpoint:** `GET /payment-methods/:id`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Payment method ID |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "paymentMethod": {
    "id": 4,
    "type": "credit_card",
    "display_name": "CIBC MC",
    "full_name": "CIBC Mastercard",
    "credit_limit": 5000.00,
    "current_balance": 1250.50,
    "statement_balance": 0,
    "projected_balance": 1350.50,
    "has_pending_expenses": true,
    "payment_due_day": 15,
    "billing_cycle_day": 15,
    "is_active": 1,
    "expense_count": 12,
    "utilization_percentage": 25.01,
    "days_until_due": 5,
    "current_billing_cycle": { "startDate": "2026-11-16", "endDate": "2026-12-15" },
    "current_cycle": {
      "start_date": "2026-11-16",
      "end_date": "2026-12-15",
      "transaction_count": 12,
      "total_amount": 450.00,
      "payment_count": 1,
      "payment_total": 200.00,
      "projected_balance": 1250.50
    }
  }
}
```

Credit card balances (all computed, anchored on the latest statement): `current_balance` is what is owed today including pending charges; `projected_balance` also counts everything dated after today; `current_cycle.projected_balance` is the balance at the end of the current billing cycle (charges and payments dated up to the cycle end). `current_cycle.cycle_balance` is what the cycle adds to what is owed: `projected_balance` less `statement_balance` (floored at 0; the cycle's own charges when there is no statement). `current_cycle.total_amount` and `payment_total` are the cycle's charges and payments on their own. `statement_balance` is what is still owed on the last closed statement (0 once paid). The cycle runs from the day after `billing_cycle_day` closes through the next close day; `billing_cycle_start`/`billing_cycle_end` are only used when `billing_cycle_day` is not set.

**Error Responses:**
```json
HTTP/1.1 404 Not Found
{
  "error": "Payment method not found"
}
```

---

### 3. Get Display Names

Retrieve all payment method display names (for validation and dropdowns).

**Endpoint:** `GET /payment-methods/display-names`

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "displayNames": ["Cash", "Debit", "Cheque", "CIBC MC", "PCF MC", "WS VISA", "RBC VISA"]
}
```

---

### 4. Create Payment Method

Create a new payment method.

**Endpoint:** `POST /payment-methods`

**Request Body:**
```json
{
  "type": "credit_card",
  "display_name": "Amex Gold",
  "full_name": "American Express Gold Card",
  "credit_limit": 10000.00,
  "payment_due_day": 20,
  "billing_cycle_start": 21,
  "billing_cycle_end": 20
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| type | string | Yes | Payment method type |
| display_name | string | Yes | Short name for dropdowns (must be unique) |
| full_name | string | Credit cards only | Full name of the card |
| account_details | string | No | Optional account reference (last 4 digits, etc.) |
| credit_limit | number | No | Credit limit (credit cards only) |
| payment_due_day | number | No | Day of month payment is due (1-31) |
| billing_cycle_start | number | No | Day billing cycle starts (1-31) |
| billing_cycle_end | number | No | Day billing cycle ends (1-31) |

**Success Response:**
```json
HTTP/1.1 201 Created
Content-Type: application/json

{
  "paymentMethod": {
    "id": 8,
    "type": "credit_card",
    "display_name": "Amex Gold",
    "full_name": "American Express Gold Card",
    "credit_limit": 10000.00,
    "current_balance": 0,
    "payment_due_day": 20,
    "is_active": 1
  }
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{
  "error": "Display name is required"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "error": "A payment method with this display name already exists"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "error": "Full name is required for credit cards"
}
```

---

### 5. Update Payment Method

Update an existing payment method.

**Endpoint:** `PUT /payment-methods/:id`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Payment method ID |

**Request Body:**
```json
{
  "display_name": "Amex Gold",
  "full_name": "American Express Gold Card",
  "credit_limit": 15000.00,
  "payment_due_day": 25
}
```

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "paymentMethod": {
    "id": 8,
    "type": "credit_card",
    "display_name": "Amex Gold",
    "full_name": "American Express Gold Card",
    "credit_limit": 15000.00,
    "current_balance": 500.00,
    "payment_due_day": 25,
    "is_active": 1
  }
}
```

**Error Responses:**
```json
HTTP/1.1 404 Not Found
{
  "error": "Payment method not found"
}
```

---

### 6. Delete Payment Method

Delete a payment method (only if no associated expenses).

**Endpoint:** `DELETE /payment-methods/:id`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Payment method ID |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "message": "Payment method deleted successfully"
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{
  "error": "Cannot delete payment method with associated expenses. Mark it as inactive instead"
}
```

```json
HTTP/1.1 404 Not Found
{
  "error": "Payment method not found"
}
```

---

### 7. Set Payment Method Active/Inactive

Toggle the active status of a payment method.

**Endpoint:** `PATCH /payment-methods/:id/active`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Payment method ID |

**Request Body:**
```json
{
  "isActive": false
}
```

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "paymentMethod": {
    "id": 8,
    "display_name": "Amex Gold",
    "is_active": 0
  }
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{
  "error": "Cannot deactivate the last active payment method"
}
```

---

## Credit Card Payment Endpoints

### 1. Record Credit Card Payment

Record a payment made to a credit card.

**Endpoint:** `POST /payment-methods/:id/payments`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |

**Request Body:**
```json
{
  "amount": 500.00,
  "payment_date": "2026-01-15",
  "notes": "Monthly payment"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| amount | number | Yes | Payment amount (must be positive) |
| payment_date | string | Yes | Payment date (YYYY-MM-DD) |
| notes | string | No | Optional notes, at most 500 characters |

**Success Response:**
```json
HTTP/1.1 201 Created
Content-Type: application/json

{
  "success": true,
  "payment": {
    "id": 1,
    "payment_method_id": 4,
    "amount": 500.00,
    "payment_date": "2026-01-15",
    "notes": "Monthly payment"
  }
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{
  "success": false,
  "error": "Payments can only be recorded for credit card payment methods"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "success": false,
  "error": "Payment amount must be greater than zero"
}
```

An unexpected failure answers `500` with a fixed message per action, without the cause.

---

### 2. Get Payment History

Retrieve payment history for a credit card.

**Endpoint:** `GET /payment-methods/:id/payments`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| startDate | string | No | Filter start date (YYYY-MM-DD) |
| endDate | string | No | Filter end date (YYYY-MM-DD) |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "payments": [
    {
      "id": 2,
      "payment_method_id": 4,
      "amount": 500.00,
      "payment_date": "2026-01-15",
      "notes": "Monthly payment",
      "created_at": "2026-01-15T10:30:00Z"
    },
    {
      "id": 1,
      "payment_method_id": 4,
      "amount": 300.00,
      "payment_date": "2025-12-15",
      "notes": "December payment",
      "created_at": "2025-12-15T09:00:00Z"
    }
  ],
  "count": 2,
  "total": null
}
```

`total` is the sum of the payments when both `startDate` and `endDate` are given, otherwise `null`.

---

### 3. Delete Payment

Delete a credit card payment record.

**Endpoint:** `DELETE /payment-methods/:id/payments/:paymentId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |
| paymentId | number | Yes | Payment record ID |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "message": "Payment deleted successfully"
}
```

---

## Credit Card Statement Endpoints

### 1. Upload Statement

Upload a credit card statement PDF.

**Endpoint:** `POST /payment-methods/:id/statements`

**Content-Type:** `multipart/form-data`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |

**Request Body:**
| Field | Type | Required | Description |
|-------|------|----------|-------------|
| statement | File | Yes | PDF file (max 10MB) |
| statement_date | string | Yes | Statement date (YYYY-MM-DD) |
| statement_period_start | string | Yes | Period start date (YYYY-MM-DD) |
| statement_period_end | string | Yes | Period end date (YYYY-MM-DD) |

**Success Response:**
```json
HTTP/1.1 201 Created
Content-Type: application/json

{
  "statement": {
    "id": 1,
    "payment_method_id": 4,
    "statement_date": "2026-01-15",
    "statement_period_start": "2025-12-16",
    "statement_period_end": "2026-01-15",
    "filename": "4_1705312200_statement.pdf",
    "original_filename": "january_statement.pdf",
    "file_size": 245760,
    "created_at": "2026-01-15T10:30:00Z"
  }
}
```

---

### 2. Get Statements

Retrieve statement history for a credit card.

**Endpoint:** `GET /payment-methods/:id/statements`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "statements": [
    {
      "id": 1,
      "payment_method_id": 4,
      "statement_date": "2026-01-15",
      "statement_period_start": "2025-12-16",
      "statement_period_end": "2026-01-15",
      "original_filename": "january_statement.pdf",
      "file_size": 245760,
      "created_at": "2026-01-15T10:30:00Z"
    }
  ]
}
```

---

### 3. Download Statement

Download a specific statement PDF.

**Endpoint:** `GET /payment-methods/:id/statements/:statementId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |
| statementId | number | Yes | Statement ID |

**Success Response:**
```
HTTP/1.1 200 OK
Content-Type: application/pdf
Content-Disposition: inline; filename="january_statement.pdf"

[PDF file binary data]
```

---

### 4. Delete Statement

Delete a statement record and file.

**Endpoint:** `DELETE /payment-methods/:id/statements/:statementId`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |
| statementId | number | Yes | Statement ID |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "message": "Statement deleted successfully"
}
```

---

## Expense Payment Method Fields

The expense API accepts either `payment_method_id` (preferred) or `method` (display name); the service resolves one from the other. The `method` column keeps the display name for UI display and filtering.

---

## Credit Card Balance Tracking

- **Current balance** is anchored to the latest billing cycle record: its effective balance (actual if entered, else calculated), plus expenses bought up to today that aren't on that statement (effective date `COALESCE(posted_date, date)` after the cycle end, or, after an entered statement, linked to a bank charge still pending), minus payments after the cycle end up to today: what you owe today, including pending. Without any billing cycle record it falls back to all expenses bought up to today minus all payments up to today. Computed on read by `GET /api/payment-methods`, `/:id/credit-card-detail` and the payment reminders; `POST /:id/recalculate-balance` returns it. The stored `payment_methods.current_balance` column is no longer maintained.
- **Utilization**: `current_balance / credit_limit × 100`; warning at ≥ 30%, danger at ≥ 70%.
- **Due date**: `days_until_due` from `payment_due_day`; payment reminders appear when due within 7 days and the statement isn't paid.

See [Configurable Payment Methods](features/CONFIGURABLE_PAYMENT_METHODS.md#credit-card-balance-calculation) for details.

---

## Credit Card Posted Date

### Overview

For credit card expenses, an optional `posted_date` field allows distinguishing between the transaction date (when the purchase was made) and the posted date (when the charge appeared on the credit card statement).

### How It Works

- **Transaction Date (`date`)**: When the purchase was made
- **Posted Date (`posted_date`)**: When the charge posted to the credit card (optional)

Balance calculations use `COALESCE(posted_date, date)` - meaning the posted date is used if set, otherwise the transaction date is used.

### API Usage

When creating or updating an expense with a credit card payment method, include the optional `posted_date` field:

**Create Expense with Posted Date:**
```json
POST /api/expenses
{
  "date": "2026-01-25",
  "place": "Amazon",
  "amount": 50.00,
  "type": "Other",
  "payment_method_id": 4,
  "posted_date": "2026-01-28"
}
```

**Validation Rules:**
- `posted_date` must be in YYYY-MM-DD format or null
- `posted_date` must be >= `date` (transaction date)
- `posted_date` is only meaningful for credit card payment methods

**Response:**
```json
{
  "id": 123,
  "date": "2026-01-25",
  "place": "Amazon",
  "amount": 50.00,
  "type": "Other",
  "method": "CIBC MC",
  "payment_method_id": 4,
  "posted_date": "2026-01-28"
}
```

### Balance Calculation Impact

When calculating credit card balances for a specific date:
- Expenses with `posted_date` set: counted if `posted_date <= target_date`
- Expenses without `posted_date`: counted if `date <= target_date`

This allows pre-logging expenses that haven't posted yet without affecting the current balance.

---

## Billing Cycle History Endpoints

### Overview

The billing cycle history feature provides comprehensive tracking of credit card billing cycles with automatic cycle generation, statement balance entry, trend analysis, and transaction counting.

### 1. Get Unified Billing Cycles

Retrieve all billing cycles (actual and auto-generated) for a credit card.

**Endpoint:** `GET /api/payment-methods/:id/billing-cycles/unified`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Credit card payment method ID |

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| limit | number | No | Maximum cycles to return (default 12) |
| include_auto_generate | boolean | No | `true`/`false`/`1`/`0`. Whether to auto-generate missing cycles on request (default `true`). Missing cycles are also generated by the background billing cycle scheduler |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "success": true,
  "billingCycles": [
    {
      "id": 1,
      "payment_method_id": 4,
      "cycle_start_date": "2026-01-16",
      "cycle_end_date": "2026-02-15",
      "actual_statement_balance": 1234.56,
      "calculated_statement_balance": 1189.23,
      "effective_balance": 1234.56,
      "balance_type": "actual",
      "transaction_count": 23,
      "trend_indicator": {
        "type": "higher",
        "icon": "↑",
        "amount": 145.33,
        "cssClass": "trend-higher"
      },
      "minimum_payment": 25.00,
      "notes": "Statement received via email",
      "statement_pdf_path": "4_2026-02-15_statement.pdf"
    }
  ],
  "autoGeneratedCount": 0,
  "totalCount": 1
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| calculated_statement_balance | number | System-computed balance: `max(0, round(previousBalance + expenses − payments, 2))`. Includes carry-forward from the previous cycle's effective balance, expenses posted during the cycle, and credit card payments made during the cycle. Floored at zero. |
| effective_balance | number | Balance to display (actual if entered, otherwise calculated) |
| balance_type | string | "actual" or "calculated" |
| transaction_count | number | Number of expenses in the cycle |
| trend_indicator | object/null | Comparison to previous cycle |

**Trend Indicator Types:**
| Type | Icon | CSS Class | Meaning |
|------|------|-----------|---------|
| higher | ↑ | trend-higher | Higher than previous cycle |
| lower | ↓ | trend-lower | Lower than previous cycle |
| same | ✓ | trend-same | Same as previous cycle (within $0.01) |

---

### 2. Create Billing Cycle Record

Record the statement balance for the card's most recently closed cycle. The cycle dates are determined by the server from the card's billing cycle day.

**Endpoint:** `POST /api/payment-methods/:id/billing-cycles`

**Content-Type:** `application/json`, or `multipart/form-data` when attaching a PDF

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| actual_statement_balance | number | Yes | Statement balance (≥ 0) |
| minimum_payment | number | No | Minimum payment due (≥ 0) |
| notes | string | No | User notes |
| statement | File | No | Statement PDF (multipart only, max 10 MB) |

**Success Response:** `201 Created` with `{ "success": true, "billingCycle": { ... } }`

**Errors** (body `{ "error": "message" }`, as for every endpoint answered by the central error handler): `400` validation, `404` payment method not found, `409` a record already exists for that period.

---

### 3. Update Billing Cycle Record

**Endpoint:** `PUT /api/payment-methods/:id/billing-cycles/:cycleId`

Same fields as create, all optional. A new `statement` PDF replaces (and deletes) the previous file. Accepts JSON when no file is attached.

**Success Response:** `200 OK` with `{ "success": true, "billingCycle": { ... } }`

---

### 4. Delete Billing Cycle Record

**Endpoint:** `DELETE /api/payment-methods/:id/billing-cycles/:cycleId`

Deletes the record and its statement PDF, if any.

**Success Response:**
```json
{
  "success": true,
  "message": "Billing cycle record deleted successfully"
}
```

---

### 5. Get Billing Cycle Statement PDF

**Endpoint:** `GET /api/payment-methods/:id/billing-cycles/:cycleId/pdf`

Returns the PDF (`Content-Type: application/pdf`), or `404` if the cycle has no PDF or the file is missing.

---

### Other Billing Cycle Endpoints

- `GET /api/payment-methods/:id/billing-cycles/current` — current cycle status
- `GET /api/payment-methods/:id/billing-cycles/history` — history (`limit`, `startDate`, `endDate`)
- `GET /api/payment-methods/:id/billing-cycles/recalculate` — recalculate the balance for a cycle period
- `GET /api/payment-methods/:id/credit-card-detail` — unified detail: card, current cycle status, billing cycles, and an `errors` array for partial failures
- `POST /api/payment-methods/billing-cycles/dismiss-auto-generated` — dismiss auto-generated cycle notifications

---

## Credit Card Statement Balance

### Overview

The statement balance feature automatically calculates what amount is due from the previous billing cycle, enabling smart payment alert suppression when statements are paid in full.

### Key Concepts

- **Statement Balance**: The calculated amount due from the previous billing cycle (expenses in cycle minus payments made)
- **Billing Cycle Day**: The day of the month when the statement closes (1-31)
- **Current Balance**: The total outstanding balance including current cycle charges

### How Statement Balance is Calculated

1. **Determine Previous Billing Cycle**: Based on `billing_cycle_day` and current date
   - Example: If billing_cycle_day = 15 and today is Feb 2, previous cycle is Dec 16 - Jan 15
2. **Sum Expenses**: All expenses where `COALESCE(posted_date, date)` falls within the cycle
3. **Subtract Payments**: Payments made since the statement date
4. **Floor at Zero**: Negative balances (overpayments) are reported as zero

### Credit Card Reminder Response (Enhanced)

The reminder endpoint now includes statement balance information:

**Endpoint:** `GET /api/reminders/status/:year/:month`

**Enhanced Response Fields for Credit Cards:**
```json
{
  "creditCards": {
    "overdueCount": 0,
    "dueSoonCount": 1,
    "overdueCards": [],
    "dueSoonCards": [
      {
        "id": 4,
        "display_name": "CIBC MC",
        "current_balance": 1500.00,
        "statement_balance": 850.00,
        "required_payment": 850.00,
        "credit_limit": 5000.00,
        "payment_due_day": 20,
        "billing_cycle_day": 15,
        "days_until_due": 5,
        "is_statement_paid": false,
        "cycle_start_date": "2025-12-16",
        "cycle_end_date": "2026-01-15",
        "is_due_soon": true,
        "is_overdue": false
      }
    ],
    "allCreditCards": [...]
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| statement_balance | number | Calculated statement balance (expenses - payments) |
| required_payment | number | Amount user needs to pay (same as statement_balance) |
| is_statement_paid | boolean | True if statement_balance <= 0 |
| cycle_start_date | string | Start date of the statement period (YYYY-MM-DD) |
| cycle_end_date | string | End date of the statement period (YYYY-MM-DD) |

### Alert Logic

- **Show Reminder**: When `statement_balance > 0` AND `days_until_due` is between 0 and 7
- **Suppress Reminder**: When `statement_balance <= 0` (statement paid in full)
- **No statement**: Cards without `billing_cycle_day` use the balance as of today (as on the Financial page) for alerts

### Required Fields for New Credit Cards

When creating a credit card, the following fields are now required:
- `billing_cycle_day` (1-31): Day the statement closes
- `payment_due_day` (1-31): Day payment is due

**Validation Errors:**
```json
HTTP/1.1 400 Bad Request
{
  "error": "Billing cycle day is required for credit cards"
}
```

```json
HTTP/1.1 400 Bad Request
{
  "error": "Billing cycle day must be between 1 and 31"
}
```

---

# Loan Payment Tracking API

## Overview

Payment-based tracking system for loans and mortgages. Records individual payments and calculates balance dynamically. Lines of credit continue to use balance-based tracking.

## Loan Payment Endpoints

### 1. Create Payment

Record a new loan payment.

**Endpoint:** `POST /api/loans/:loanId/loan-payments`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| loanId | number | Yes | Loan ID (must be loan or mortgage type) |

**Request Body:**
```json
{
  "amount": 500.00,
  "payment_date": "2026-01-15",
  "notes": "Monthly payment",
  "balanceOverride": 192500.00
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| amount | number | Yes | Positive payment amount with at most two decimal places. Existing stored sub-cent payments are not rewritten. |
| payment_date | string | Yes | Payment date (YYYY-MM-DD, not future) |
| notes | string | No | Optional notes |
| balanceOverride | number | No | Actual remaining balance from mortgage statement (mortgages only, must be non-negative with at most two decimal places). Stored as a user-entered (`manual`) balance for the payment's month that anchors later months. Silently ignored for non-mortgage loans. |

**Side Effects (Mortgages):**
- The generated (`auto`) monthly balance snapshots are rebuilt from the payment's month through the current month. The payment and the rebuild are saved together: if the rebuild fails, the payment is not saved and the response is 500 (see below). Overlapping changes run one after another.
- If `balanceOverride` is provided: also stores it as a `manual` snapshot for the payment's month, rebuilds the following months from it and logs a `balance_override_applied` activity event.

**Success Response:**
```json
HTTP/1.1 201 Created
{
  "id": 1,
  "loan_id": 1,
  "amount": 500.00,
  "payment_date": "2026-01-15",
  "notes": "Monthly payment",
  "created_at": "2026-01-15T10:30:00Z"
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "Payment amount must be a positive number" }
```

Amounts with more than two decimal places are also rejected.

```json
HTTP/1.1 400 Bad Request
{ "error": "Payment tracking is only available for loans and mortgages" }
```

```json
HTTP/1.1 500 Internal Server Error
{ "error": "The mortgage balances could not be recalculated, so this change was not saved" }
```

---

### 2. Get All Payments

Retrieve all payments for a loan.

**Endpoint:** `GET /api/loans/:loanId/loan-payments`

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "payments": [
    {
      "id": 2,
      "loan_id": 1,
      "amount": 500.00,
      "payment_date": "2026-01-15",
      "notes": "January payment",
      "running_balance": 9500.00
    },
    {
      "id": 1,
      "loan_id": 1,
      "amount": 500.00,
      "payment_date": "2025-12-15",
      "notes": "December payment",
      "running_balance": 10000.00
    }
  ],
  "totalPayments": 1000.00,
  "paymentCount": 2
}
```

If a legacy stored amount is non-finite, that payment is returned with `amount: null` and
`hasNonFinitePaymentAmount: true`; its ID and other fields remain available for deletion.

---

### 3. Update Payment

Update an existing payment entry.

**Endpoint:** `PUT /api/loans/:loanId/loan-payments/:paymentId`

**Request Body:**
```json
{
  "amount": 550.00,
  "payment_date": "2026-01-15",
  "notes": "Updated payment",
  "balanceOverride": 192000.00
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| amount | number | Yes | Positive payment amount with at most two decimal places. An unchanged legacy sub-cent amount may remain unchanged; editing it to a different amount with more than two decimal places is rejected. |
| payment_date | string | Yes | Payment date (YYYY-MM-DD, not future) |
| notes | string | No | Optional notes |
| balanceOverride | number | No | Same behavior as Create Payment (mortgages only) |

**Side Effects (Mortgages):** Balances are rebuilt from the earlier of the old and new payment dates; `balanceOverride` behaves as in Create Payment. Deleting a payment rebuilds from its date. If a rebuild fails, the edit or deletion is undone and the response is the 500 shown in Create Payment.

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "id": 1,
  "loan_id": 1,
  "amount": 550.00,
  "payment_date": "2026-01-15",
  "notes": "Updated payment"
}
```

---

### 4. Delete Payment

Delete a payment entry.

**Endpoint:** `DELETE /api/loans/:loanId/loan-payments/:paymentId`

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "success": true,
  "message": "Payment deleted successfully"
}
```

---

### 5. Get Calculated Balance

Get the dynamically calculated balance for a loan. For mortgages with an interest rate, returns interest-aware balance using monthly accrual.

**Endpoint:** `GET /api/loans/:loanId/calculated-balance`

**Success Response (non-mortgage):**
```json
HTTP/1.1 200 OK
{
  "loanId": 1,
  "initialBalance": 10000.00,
  "totalPayments": 2500.00,
  "currentBalance": 7500.00,
  "paymentCount": 5,
  "lastPaymentDate": "2026-01-15"
}
```

**Success Response (mortgage with interest accrual):**
```json
HTTP/1.1 200 OK
{
  "loanId": 1,
  "initialBalance": 200000.00,
  "totalPayments": 15000.00,
  "currentBalance": 192500.00,
  "totalInterestAccrued": 7500.00,
  "interestAware": true,
  "paymentCount": 10,
  "lastPaymentDate": "2026-02-15"
}
```

| Field | Type | Description |
|-------|------|-------------|
| totalInterestAccrued | number | Sum of monthly interest applied (mortgages only) |
| interestAware | boolean | Whether interest accrual was used (`false` when no rate available) |

---

### 6. Get Payment Suggestion

Get a suggested payment amount based on loan type and history.

**Endpoint:** `GET /api/loans/:loanId/payment-suggestion`

**Success Response (Mortgage):**
```json
HTTP/1.1 200 OK
{
  "suggestedAmount": 1500.00,
  "source": "monthly_payment",
  "confidence": "high",
  "message": "Based on your monthly payment setting"
}
```

**Success Response (Loan with history):**
```json
HTTP/1.1 200 OK
{
  "suggestedAmount": 500.00,
  "source": "average_history",
  "confidence": "medium",
  "message": "Based on average of 5 previous payments"
}
```

**Success Response (No history):**
```json
HTTP/1.1 200 OK
{
  "suggestedAmount": null,
  "source": "none",
  "confidence": "low",
  "message": "No payment history available"
}
```

---

### 7. Migrate Balance Entries

Convert existing balance entries to payment entries.

**Endpoint:** `POST /api/loans/:loanId/migrate-balances`

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "loanId": 1,
  "converted": [
    { "balanceEntryId": 1, "paymentAmount": 500.00, "paymentDate": "2025-12-01" },
    { "balanceEntryId": 2, "paymentAmount": 500.00, "paymentDate": "2026-01-01" }
  ],
  "skipped": [
    { "balanceEntryId": 3, "reason": "Balance increased (line of credit usage)" }
  ],
  "summary": {
    "totalConverted": 2,
    "totalSkipped": 1,
    "totalPaymentAmount": 1000.00
  }
}
```

---

### 8. Auto-Log Payment

Create a loan payment from a linked fixed expense.

**Endpoint:** `POST /api/loans/:loanId/loan-payments/auto-log`

**Request Body:**
```json
{
  "fixedExpenseId": 5,
  "paymentDate": "2026-01-15"
}
```

**Success Response:**
```json
HTTP/1.1 201 Created
{
  "payment": {
    "id": 10,
    "loan_id": 1,
    "amount": 350.00,
    "payment_date": "2026-01-15",
    "notes": "Auto-logged from fixed expense: Car Payment"
  }
}
```

---

## Fixed Expense Loan Linkage

### Extended Fixed Expense Fields

When creating or updating fixed expenses, two new optional fields are available:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| payment_due_day | number | No | Day of month payment is due (1-31) |
| linked_loan_id | number | No | ID of loan to link (active loans only) |

**Example Request:**
```json
POST /api/fixed-expenses
{
  "name": "Car Payment",
  "amount": 350.00,
  "category": "Other",
  "payment_type": "Debit",
  "year": 2026,
  "month": 1,
  "payment_due_day": 15,
  "linked_loan_id": 2
}
```

---

## Loan Payment Reminders

### Extended Reminder Status

The reminder status endpoint now includes loan payment reminders and auto-generated billing cycle notifications.

**Endpoint:** `GET /api/reminders/status/:year/:month`

**Enhanced Response:**
```json
HTTP/1.1 200 OK
{
  "investments": { ... },
  "loans": { ... },
  "creditCards": { ... },
  "autoGeneratedCycleNotifications": {
    "count": 2,
    "cycles": [
      {
        "paymentMethodId": 4,
        "displayName": "Visa",
        "cycleEndDate": "2026-02-15",
        "calculatedBalance": 1234.56
      }
    ]
  },
  "loanPaymentReminders": {
    "overdueCount": 1,
    "dueSoonCount": 2,
    "overduePayments": [
      {
        "fixedExpenseId": 3,
        "fixedExpenseName": "Student Loan",
        "amount": 200.00,
        "paymentDueDay": 5,
        "daysUntilDue": -10,
        "loanId": 3,
        "loanName": "Student Loan",
        "loanType": "loan",
        "isOverdue": true,
        "isDueSoon": false,
        "hasPaymentThisMonth": false
      }
    ],
    "dueSoonPayments": [
      {
        "fixedExpenseId": 5,
        "fixedExpenseName": "Car Payment",
        "amount": 350.00,
        "paymentDueDay": 15,
        "daysUntilDue": 3,
        "loanId": 2,
        "loanName": "Car Loan",
        "loanType": "loan",
        "isOverdue": false,
        "isDueSoon": true,
        "hasPaymentThisMonth": false
      }
    ]
  }
}
```

**Auto-Generated Cycle Notification Fields:**

| Field | Type | Description |
|-------|------|-------------|
| count | number | Total number of unreviewed auto-generated billing cycles |
| cycles | array | List of auto-generated cycles pending user review |
| cycles[].paymentMethodId | number | Credit card payment method ID |
| cycles[].displayName | string | Credit card display name |
| cycles[].cycleEndDate | string | Cycle end date (YYYY-MM-DD) |
| cycles[].calculatedBalance | number | Sum of expenses in the cycle period |

Notifications appear for billing cycles auto-generated by the background scheduler where `is_user_entered = 0` and `actual_statement_balance = 0`. Once the user enters an actual statement balance, the notification is dismissed.

For mortgages, `POST`/`PUT` on loan payments also accept an optional `balanceOverride`; `calculated-balance` adds `totalInterestAccrued` and `interestAware`, and `payment-balance-history` adds `interestAccrued` and `principalPaid` per entry (a month's closing balance is its snapshot when one exists; its first payment absorbs the month's interest).

---

# Activity Log API

## Overview

The Activity Log API provides comprehensive tracking of all data changes in the application. Events are automatically logged by the backend services using a fire-and-forget pattern to ensure logging failures don't impact main functionality.

### Event Types

Each event has an `event_type`, an `entity_type`, an optional `entity_id`, a human-readable `user_action`, and optional JSON `metadata`. Event types follow `<entity>_<verb>`, for example:

| Entity Type | Example Event Types |
|-------------|---------------------|
| expense | `expense_added`, `expense_updated`, `expense_deleted`, `insurance_status_changed` |
| fixed_expense, income_source, budget, investment, person | `<entity>_added`, `_updated`, `_deleted` (plus `income_sources_copied`) |
| loan | `loan_added`, `loan_updated`, `loan_deleted`, `loan_paid_off`, `loan_reactivated`, `loan_rate_updated` |
| loan_payment, loan_balance, mortgage_payment | `loan_payment_added`/`_updated`/`_deleted`, `auto_payment_logged`, `balance_override_applied`, `mortgage_payment_set` |
| payment_method, credit_card_payment, credit_card_statement, billing_cycle | `payment_method_deactivated`, `credit_card_payment_recorded`, `credit_card_statement_uploaded`, `billing_cycle_created`, `billing_cycle_auto_generated` |
| invoice | `invoice_uploaded`, `invoice_deleted`, `invoice_person_link_updated` |
| auth, settings | `auth_login`, `auth_login_failed`, `auth_password_gate_enabled`, `settings_updated` |
| system | `backup_created`, `backup_restored`, `version_upgraded`, `billing_cycle_scheduler_run` |

### Retention Policy

- Activity logs are automatically cleaned up based on configurable retention settings
- Cleanup runs daily at **02:00 UTC** via a `node-cron` job in `server.js`
- Default: 90 days max age, 1000 max events
- Retention settings are managed via the Settings API endpoints (see below)

---

## Endpoints

### 1. Get Activity Logs

Retrieve recent activity events, newest first.

**Endpoint:** `GET /api/activity-logs`

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| limit | number | No | Events to return (default: 50, 1–200) |
| offset | number | No | Events to skip (default: 0) |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "events": [
    {
      "id": 1234,
      "event_type": "expense_added",
      "entity_type": "expense",
      "entity_id": 567,
      "user_action": "Added expense: Supermarket - 150.00 (2026-02-10, CIBC MC)",
      "metadata": { "amount": 150.00, "category": "Groceries", "date": "2026-02-10", "place": "Supermarket", "method": "CIBC MC", "tabId": null },
      "timestamp": "2026-02-10T14:30:00.000Z",
      "created_at": "2026-02-10 14:30:00"
    }
  ],
  "total": 234,
  "limit": 50,
  "offset": 0
}
```

`metadata` is parsed from its stored JSON (or `null`).

**Error Responses:** `400` with `"Invalid limit parameter. Must be between 1 and 200."` or `"Invalid offset parameter. Must be non-negative."`

---

### 2. Get Activity Log Statistics

Retention settings and cleanup statistics.

**Endpoint:** `GET /api/activity-logs/stats`

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "retentionDays": 90,
  "maxEntries": 1000,
  "currentCount": 234,
  "oldestEventTimestamp": "2025-11-12T08:00:00.000Z",
  "lastCleanupRun": "2026-02-10T07:00:00.000Z",
  "lastCleanupDeletedCount": 0
}
```

`lastCleanupRun` / `lastCleanupDeletedCount` are kept in memory and are `null` until the cleanup job has run since startup.

---

### 3. Get Retention Settings

Retrieve current retention policy settings.

**Endpoint:** `GET /api/activity-logs/settings`

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "maxAgeDays": 90,
  "maxCount": 1000
}
```

---

### 4. Update Retention Settings

Update retention policy settings. Both fields are required.

**Endpoint:** `PUT /api/activity-logs/settings`

**Request Body:**
```json
{
  "maxAgeDays": 60,
  "maxCount": 500
}
```

**Validation Rules:**
| Field | Type | Range | Description |
|-------|------|-------|-------------|
| maxAgeDays | integer | 7–365 | Maximum age of events in days |
| maxCount | integer | 100–10,000 | Maximum number of events to retain |

**Success Response:**
```json
HTTP/1.1 200 OK
Content-Type: application/json

{
  "maxAgeDays": 60,
  "maxCount": 500,
  "message": "Retention settings updated successfully"
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "Missing required field: maxAgeDays" }

HTTP/1.1 400 Bad Request
{ "error": "maxAgeDays must be an integer" }

HTTP/1.1 400 Bad Request
{ "error": "maxAgeDays must be between 7 and 365" }
```

An absent request body is treated as a missing `maxAgeDays` field and returns `400`.

---

## Logging Events (Backend)

`activityLogService.logEvent(eventType, entityType, entityId, userAction, metadata)` validates the required fields, inserts the row (`timestamp` = ISO string), then broadcasts an SSE sync event for `entityType` (passing `metadata.tabId` so the originating tab can ignore it). It never throws: failures are logged and swallowed, so logging cannot break the calling operation. Metadata content is specific to each call site.

```javascript
await activityLogService.logEvent(
  'expense_added',
  'expense',
  createdExpense.id,
  `Added expense: ${expense.place || 'Unknown'} - ${expense.amount.toFixed(2)} (${expense.date}, ${method})`,
  { amount: expense.amount, category: expense.type, date: expense.date, place: expense.place, method, tabId }
);
```

---

## Configuration

Retention settings are managed via the API and UI rather than environment variables:

- **UI**: Settings → General tab → Activity Log Retention Policy
- **API**: `GET/PUT /api/activity-logs/settings`
- **Defaults**: maxAgeDays: 90, maxCount: 1000

Settings are stored in the `settings` database table and persist across restarts.

---

# Budget Plan API

## Overview

The monthly plan shows where a month's income goes: fixed expenses, category budgets, and planned savings/investment **allocations** (RRSP, TFSA, emergency fund, any named goal). Allocations are plans only. They are not expenses and never appear in spending, Cash Flow or "Saved".

Income, fixed and variable figures come from the same calculation as Analytics → Cash Flow, so the plan always agrees with it. Like category budgets, a month with no allocations shows the previous month's allocations as transient rows (`carriedForward: true`, no `id`) without storing them; use `POST /api/budgets/allocations/copy` (or any create) to store them.

All endpoints are prefixed with `/api/budgets`. Errors use `{ "error": "message" }` with the HTTP status set by the service (400 validation, 404 not found, 409 duplicate name).

## Endpoints

### GET /api/budgets/plan?year=2025&month=11

```json
{
  "year": 2025,
  "month": 11,
  "income": 5000,
  "fixedExpenses": 1500,
  "budgeted": 600,
  "allocated": 750,
  "unassigned": 2150,
  "variableExpenses": 500,
  "balance": 3000,
  "balanceAfterPlannedSavings": 2250,
  "allocationRate": 15,
  "allocations": [
    { "id": 3, "year": 2025, "month": 11, "name": "TFSA", "amount": 500, "investmentId": 2 }
  ]
}
```

- `unassigned` = `income − fixedExpenses − budgeted − allocated` (negative means over-planned).
- `balance` = income − fixed − variable spending (the main-screen Balance); `balanceAfterPlannedSavings` = `balance − allocated`.
- `allocationRate` is `allocated / income` as a percentage, or `null` when no income is recorded.

### GET /api/budgets/allocations?year=2025&month=11

Returns `{ "allocations": [...] }` (with carry-forward, see above).

### POST /api/budgets/allocations

Body: `{ "year": 2025, "month": 11, "name": "RRSP", "amount": 300, "investmentId": 4 }`. `investmentId` is optional and must be an existing investment; when `name` is omitted the account's name is used. `amount` must be greater than zero. Returns `201` with the created allocation; `409` if the name already exists for that month.

### PUT /api/budgets/allocations/:id

Body: any of `name`, `amount`, `investmentId` (`null` unlinks). Returns the updated allocation, or `404`.

### DELETE /api/budgets/allocations/:id

Returns `204`, or `404`.

### POST /api/budgets/allocations/copy

Body: `{ "sourceYear", "sourceMonth", "targetYear", "targetMonth", "overwrite" }`. Copies the allocations the source month shows (including carried-forward ones). Existing target allocations are kept unless `overwrite` is `true`. Returns `{ "copied": 2, "skipped": 0, "overwritten": 0 }`.

### Activity log and sync

Mutations log `budget_allocation_added|updated|deleted` events with entity type `budget`, so other open tabs refresh through the existing budget sync.

Monthly summary (`GET /api/expenses/summary`) includes `plannedAllocations` (total planned for the month, carry-forward aware); the main-screen Balance card uses it for the "After planned savings" line. It also includes `plannedBudgets` (category budget total, carry-forward aware) and `plannedUnassigned` (`monthlyGross - totalFixedExpenses - plannedBudgets - plannedAllocations`, the same figure as the Plan tab's `unassigned`); a negative value with income recorded shows the "plan is over" notification.

### Planned savings elsewhere

Range views compare planned savings with what was actually saved (income − fixed − variable). They use the same carry-forward rule as the Plan tab, and months after the current month count as `0` because they have no actuals yet.

- `GET /api/analytics/period-summary`: `totals.plannedSavings` and `totals.plannedSavingsRate` (see below).
- `GET /api/expenses/annual-summary`: `totalPlannedSavings` and `monthlyTotals[].plannedSavings`.
- When a legacy investment or loan balance is non-finite, the annual summary excludes that value from net worth and includes `hasNonFiniteNetWorthValue: true`.
- `GET /api/budgets/history`: `plannedSavings` = `{ history: [{ year, month, planned, saved, met }], totalPlanned, totalSaved, successRate }`. `met` is `null` for months without a plan; the totals and `successRate` only cover planned months (`successRate` is `null` when none).

---

# Analytics Hub API

## Overview

The Analytics Hub API provides consolidated endpoints for the revamped analytics dashboard. Includes monthly spending summaries, trend analysis, activity insights, and anomaly management with smart suppression rules.

All analytics endpoints are prefixed with `/api/analytics`.

---

## Endpoints

### 1. Get Monthly Summary

Get a single-screen monthly spending report card with top categories, top merchants, month-over-month comparison, and budget status.

**Endpoint:** `GET /api/analytics/monthly-summary/:year/:month`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| year | number | Yes | Year (2000-2100) |
| month | number | Yes | Month (1-12) |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "totalSpending": 2345.67,
  "topCategories": [
    { "category": "Groceries", "total": 567.89 },
    { "category": "Dining", "total": 234.56 },
    { "category": "Transport", "total": 189.00 },
    { "category": "Utilities", "total": 150.00 },
    { "category": "Entertainment", "total": 95.50 }
  ],
  "topMerchants": [
    { "merchant": "Costco", "total": 234.56 },
    { "merchant": "Metro", "total": 189.00 },
    { "merchant": "Shell", "total": 120.00 },
    { "merchant": "Netflix", "total": 15.99 },
    { "merchant": "Tim Hortons", "total": 12.50 }
  ],
  "monthOverMonth": {
    "previousTotal": 2100.00,
    "difference": 245.67,
    "percentageChange": 11.7
  },
  "budgetSummary": {
    "totalBudgeted": 3000.00,
    "totalSpent": 2345.67,
    "utilizationPercentage": 78.2
  }
}
```

**Notes:**
- `topCategories` and `topMerchants` are limited to 5 entries, sorted by total descending.
- `monthOverMonth` is `null` when the previous month has no expense data.
- `budgetSummary` is `null` when no budgets exist for the month and the previous month has none either. Totals come from the same calculation as `/api/budgets/summary`, so budgets carried forward from the previous month are included.

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "Invalid year. Must be between 2000 and 2100" }
```

```json
HTTP/1.1 400 Bad Request
{ "error": "Invalid month. Must be between 1 and 12" }
```

---

### 2. Get Consolidated Trends

Get combined prediction, spending history, and recurring pattern data for the Trends tab.

**Endpoint:** `GET /api/analytics/trends/:year/:month`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| year | number | Yes | Year (2000-2100) |
| month | number | Yes | Month (1-12) |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "prediction": {
    "predictedTotal": 2500.00,
    "confidenceLevel": "medium",
    "currentSpent": 1800.00,
    "daysRemaining": 8
  },
  "monthlyHistory": [
    { "year": 2024, "month": 8, "total": 1950.00 },
    { "year": 2024, "month": 9, "total": 2100.00 },
    { "year": 2024, "month": 10, "total": 2345.67 },
    { "year": 2024, "month": 11, "total": 2200.00 },
    { "year": 2024, "month": 12, "total": 2050.00 },
    { "year": 2025, "month": 1, "total": 1800.00 }
  ],
  "recurringPatterns": [
    {
      "merchant": "Netflix",
      "frequency": "monthly",
      "averageAmount": 15.99,
      "occurrences": 6
    }
  ],
  "dataSufficiency": {
    "prediction": true,
    "monthlyHistory": true,
    "recurringPatterns": false
  },
  "dataQuality": {
    "score": 85,
    "monthsOfData": 10
  }
}
```

**Notes:**
- Sub-sections (`prediction`, `monthlyHistory`, `recurringPatterns`) are `null` when the corresponding `dataSufficiency` flag is `false`.
- `recurringPatterns` limited to top 10 by occurrence count.
- `dataQuality` is computed from completed months only (current in-progress month excluded).

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "Invalid year. Must be between 2000 and 2100" }
```

---

### 3. Get Activity Insights

Get activity log analytics including entry velocity, entity breakdown, recent changes, and day-of-week patterns.

**Endpoint:** `GET /api/analytics/activity-insights/:year/:month`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| year | number | Yes | Year (2000-2100) |
| month | number | Yes | Month (1-12) |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "entryVelocity": {
    "currentMonth": 45,
    "previousMonth": 38,
    "difference": 7
  },
  "entityBreakdown": [
    { "entityType": "expense", "count": 30 },
    { "entityType": "budget", "count": 8 },
    { "entityType": "loan", "count": 4 }
  ],
  "recentChanges": [
    {
      "id": 1234,
      "timestamp": "2025-01-27T14:30:00.000Z",
      "entityType": "expense",
      "userAction": "Added expense: Groceries - $45.67",
      "metadata": { "amount": 45.67 }
    }
  ],
  "dayOfWeekPatterns": [
    { "day": "Monday", "count": 12 },
    { "day": "Wednesday", "count": 10 },
    { "day": "Friday", "count": 8 }
  ]
}
```

**Notes:**
- `entityBreakdown` sorted by count descending.
- `recentChanges` limited to 10 most recent entries, sorted by timestamp descending.
- `dayOfWeekPatterns` only includes days with activity, sorted by count descending.

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "Invalid year. Must be between 2000 and 2100" }
```

---

### 3a. Get Period Summary

Income and spending breakdown over an inclusive month range. Powers the Analytics Hub **Spending** and **Cash Flow** tabs. Spending = variable expenses + fixed expenses (same model as the annual summary).

**Endpoint:** `GET /api/analytics/period-summary?start=YYYY-MM&end=YYYY-MM`

**Query Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| start | string | Yes | First month, `YYYY-MM` (2000-2100) |
| end | string | Yes | Last month (inclusive), `YYYY-MM`. Range may not exceed 120 months |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "range": { "startYear": 2026, "startMonth": 1, "endYear": 2026, "endMonth": 9, "monthCount": 9 },
  "totals": {
    "income": 10000,
    "expenses": 7500,
    "variableExpenses": 4500,
    "fixedExpenses": 3000,
    "net": 2500,
    "savingsRate": 25,
    "plannedSavings": 3000,
    "plannedSavingsRate": 30,
    "averageMonthlyExpenses": 833.33,
    "transactionCount": 120
  },
  "incomeByCategory": [
    { "category": "Salary", "total": 9500, "percentOfIncome": 95 }
  ],
  "expensesByCategory": [
    {
      "category": "Housing",
      "total": 3000,
      "variable": 0,
      "fixed": 3000,
      "transactionCount": 0,
      "percentOfExpenses": 40,
      "percentOfIncome": 30
    }
  ]
}
```

**Notes:**
- Category lists are sorted by total descending; zero-total categories are omitted.
- `savingsRate` is `null` when no income is recorded in the range.
- `plannedSavings` is the budget allocation total for the range (carry-forward aware; months after the current month count as 0). It is never counted in `expenses` or `net`. `plannedSavingsRate` is its percentage of income, or `null` without income.
- `transactionCount` counts variable expenses only.

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "start and end are required in YYYY-MM format (years 2000-2100)" }
```

---

### 4. Get Anomalies

Detect and return enriched spending anomalies for the current user. Each anomaly includes a classification, structured explanation, historical context, financial impact estimate, behavior pattern, confidence score, and optional cluster or budget suggestion data.

**Endpoint:** `GET /api/analytics/anomalies`

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "anomalies": [
    {
      "expenseId": 456,
      "date": "2025-01-15",
      "place": "Costco",
      "amount": 450.00,
      "category": "Groceries",
      "anomalyType": "amount",
      "severity": "high",
      "classification": "Large_Transaction",
      "explanation": {
        "typeLabel": "Large Transaction",
        "observedValue": 450.00,
        "expectedRange": {
          "min": 35.00,
          "max": 120.00
        },
        "deviationPercent": 275.0,
        "comparisonPeriod": "last 12 months"
      },
      "historicalContext": {
        "purchaseRank": 3,
        "purchaseRankTotal": 48,
        "percentile": null,
        "deviationFromAverage": 478.5,
        "frequency": "approximately once every 9 months"
      },
      "impactEstimate": {
        "annualizedChange": 3960.00,
        "savingsRateChange": -2.1,
        "budgetImpact": {
          "budgetLimit": 500.00,
          "currentSpent": 380.00,
          "projectedMonthEnd": 620.00,
          "projectedOverage": 120.00
        }
      },
      "behaviorPattern": "One_Time_Event",
      "confidence": "high",
      "cluster": null,
      "budgetSuggestion": null
    }
  ],
  "metadata": {
    "totalCount": 1,
    "dismissedCount": 0
  }
}
```

**Response Fields — Anomaly Object:**

| Field | Type | Description |
|-------|------|-------------|
| expenseId | number | ID of the flagged expense (null for drift/cluster alerts) |
| date | string | Date of the expense (`YYYY-MM-DD`) |
| place | string | Merchant or place name |
| amount | number | Transaction amount |
| category | string | Expense category |
| anomalyType | string | Legacy type: `amount`, `daily_total`, or `new_merchant` (preserved for backward compatibility) |
| severity | string | Alert severity: `low`, `medium`, or `high` |
| classification | string | Expanded classification (see below) |
| explanation | object | Structured explanation of the anomaly |
| historicalContext | object | Historical spending comparisons |
| impactEstimate | object | Projected financial impact |
| behaviorPattern | string | `One_Time_Event`, `Recurring_Change`, or `Emerging_Trend` |
| confidence | string | Data reliability indicator: `low`, `medium`, or `high` |
| cluster | object \| null | Cluster data when anomaly is part of a transaction cluster |
| budgetSuggestion | object \| null | Budget recommendation for drift alerts |

**Classification Values:**

| Value | Description |
|-------|-------------|
| `Large_Transaction` | Single expense exceeds 3 standard deviations above category average |
| `Category_Spending_Spike` | Monthly category total exceeds historical average by >50% |
| `New_Merchant` | First purchase at an unseen merchant with amount above threshold |
| `Frequency_Spike` | Monthly transaction count exceeds historical average by >100% |
| `Recurring_Expense_Increase` | Recurring expense amount increased >20% over last 3 occurrences |
| `Seasonal_Deviation` | Spending deviates >25% from same month prior year (requires 12+ months data) |
| `Emerging_Behavior_Trend` | Gradual spending drift detected across multiple months |

**Explanation Object:**

| Field | Type | Description |
|-------|------|-------------|
| typeLabel | string | Human-readable classification label |
| observedValue | number | The flagged value |
| expectedRange | object | `{ min: number, max: number }` — computed from mean ± stdDev |
| deviationPercent | number | Percentage above the expected range upper bound |
| comparisonPeriod | string | Time window used (e.g., `"last 12 months"`, `"all available data (8 months)"`) |

**Historical Context Object:**

| Field | Type | Description |
|-------|------|-------------|
| purchaseRank | number \| null | Rank among category purchases (e.g., 3 = 3rd largest). Null for category-level anomalies |
| purchaseRankTotal | number \| null | Total purchases in the ranking pool |
| percentile | number \| null | 0–100 percentile for category-level anomalies. Null for transaction-level anomalies |
| deviationFromAverage | number | Percentage deviation from historical average |
| frequency | string \| null | Average purchase interval (e.g., `"approximately once every 9 months"`). Null when fewer than 2 purchases |

**Impact Estimate Object:**

| Field | Type | Description |
|-------|------|-------------|
| annualizedChange | number | Projected yearly dollar change if behavior continues |
| savingsRateChange | number \| null | Projected savings rate percentage change. Null when no income data available |
| budgetImpact | object \| null | Budget projection when a budget exists for the category |

**Budget Impact Object** (within impactEstimate):

| Field | Type | Description |
|-------|------|-------------|
| budgetLimit | number | The category's budget limit |
| currentSpent | number | Amount spent so far this month |
| projectedMonthEnd | number | Projected total at current daily rate |
| projectedOverage | number | Projected amount over (positive) or under (negative) budget |

**Cluster Object** (non-null when anomaly is part of a transaction cluster):

| Field | Type | Description |
|-------|------|-------------|
| label | string | Cluster label: `Travel_Event`, `Moving_Event`, `Home_Renovation`, or `Holiday_Spending` |
| totalAmount | number | Sum of all clustered transaction amounts |
| transactionCount | number | Number of transactions in the cluster |
| dateRange | object | `{ start: string, end: string }` — date range in `YYYY-MM-DD` format |
| transactions | array | Constituent transactions: `[{ expenseId, place, amount, date }]` |

**Budget Suggestion Object** (non-null on drift alerts with budget recommendations):

| Field | Type | Description |
|-------|------|-------------|
| action | string | `create_budget` (no budget exists) or `adjust_budget` (budget exceeded) |
| category | string | The category for the budget suggestion |
| suggestedLimit | number | Recommended budget limit (recent 3-month avg rounded up to nearest $50) |
| currentLimit | number \| null | Current budget limit. Null for `create_budget` actions |

**Error Responses:**
```json
HTTP/1.1 500 Internal Server Error
{ "error": "Internal server error" }
```

---

### 5. Mark Anomaly as Expected

Dismiss an anomaly and create a suppression rule to prevent similar anomalies from being flagged in the future.

**Endpoint:** `POST /api/analytics/anomalies/:expenseId/mark-expected`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| expenseId | number | Yes | Expense ID of the anomaly |

**Request Body:**
```json
{
  "anomalyType": "amount",
  "expenseDetails": {
    "merchant_name": "Costco",
    "category": "Groceries",
    "amount": 450.00,
    "date": "2025-01-15"
  }
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| anomalyType | string | Yes | Type of anomaly: `amount`, `new_merchant`, or `daily_total` |
| expenseDetails | object | No | Expense details used to create the suppression rule |

**Suppression rule created by anomaly type:**
- `amount` → `merchant_amount` rule (merchant name + amount ±20%)
- `new_merchant` → `merchant_category` rule (merchant name + category)
- `daily_total` → `specific_date` rule (exact date)

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "success": true,
  "message": "Anomaly for expense 123 marked as expected",
  "suppressionRuleId": 5
}
```

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{ "error": "Expense ID is required" }
```

```json
HTTP/1.1 400 Bad Request
{ "error": "anomalyType is required" }
```

---

### 6. Get Suppression Rules

Get all active anomaly suppression rules.

**Endpoint:** `GET /api/analytics/anomaly-suppression-rules`

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "rules": [
    {
      "id": 1,
      "rule_type": "merchant_amount",
      "merchant_name": "Costco",
      "category": null,
      "amount_min": 360.00,
      "amount_max": 540.00,
      "specific_date": null,
      "created_at": "2025-01-15T10:30:00Z"
    },
    {
      "id": 2,
      "rule_type": "merchant_category",
      "merchant_name": "New Store",
      "category": "Groceries",
      "amount_min": null,
      "amount_max": null,
      "specific_date": null,
      "created_at": "2025-01-16T09:00:00Z"
    }
  ]
}
```

---

### 7. Delete Suppression Rule

Remove a suppression rule, re-enabling anomaly detection for that pattern.

**Endpoint:** `DELETE /api/analytics/anomaly-suppression-rules/:id`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| id | number | Yes | Suppression rule ID |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "success": true,
  "message": "Suppression rule 1 deleted"
}
```

**Error Responses:**
```json
HTTP/1.1 404 Not Found
{ "error": "Suppression rule not found" }
```

```json
HTTP/1.1 400 Bad Request
{ "error": "Invalid rule ID. Must be a positive number" }
```

---

### 8. Dismiss Anomaly (Updated)

Dismiss a specific anomaly. Now accepts an optional `anomalyType` in the request body for more precise tracking.

**Endpoint:** `POST /api/analytics/anomalies/:expenseId/dismiss`

**URL Parameters:**
| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| expenseId | number | Yes | Expense ID of the anomaly |

**Request Body (optional):**
```json
{
  "anomalyType": "amount"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| anomalyType | string | No | Type of anomaly: `amount`, `new_merchant`, or `daily_total` |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "success": true,
  "message": "Anomaly for expense 123 dismissed successfully"
}
```

---

# Real-Time Sync API (SSE)

## Overview

The real-time sync endpoint provides a persistent Server-Sent Events (SSE) stream. Clients subscribe once and receive lightweight push notifications whenever data changes on the server. No polling required.

The SSE route bypasses the general rate limiter so connections are not subject to the 200 req/min limit.

---

## Authentication

In open mode the stream needs no credentials. With a password set, `EventSource` cannot send an `Authorization` header, so the client first asks for a ticket and uses that in the URL instead of its access token (which would otherwise end up in proxy and access logs):

### Get a stream ticket

**Endpoint:** `POST /api/sync/ticket` (requires `Authorization: Bearer <accessToken>` when a password is set; refused with `403` for a cross-site browser request; limited to 60 requests per minute per IP, then `429`)

```json
HTTP/1.1 200 OK
Cache-Control: no-store

{ "ticket": "<64 hex characters>", "expiresInSeconds": 30 }
```

Then connect with `GET /api/sync/events?ticket=<ticket>`. A ticket works **once** and for 30 seconds; a missing, used, expired or unknown ticket (or the access token passed as `?token=`) gets `401`. Tickets are kept in memory only, so a server restart drops them and clients request a new one. A client that loses its stream asks for a fresh ticket before reconnecting.

---

## Endpoint

### Subscribe to Real-Time Events

**Endpoint:** `GET /api/sync/events`

**Headers (response):**

| Header | Value |
|--------|-------|
| `Content-Type` | `text/event-stream` |
| `Cache-Control` | `no-cache` |
| `Connection` | `keep-alive` |
| `X-Accel-Buffering` | `no` |

**Initial event (on connect):**
```
data: {"type":"connected","timestamp":"2026-02-19T12:00:00.000Z"}
```

**Keepalive (every 25 seconds):**
```
: keepalive
```

**Data change event:**
```
data: {"entityType":"expense","tabId":"550e8400-e29b-41d4-a716-446655440000"}
```

**Event payload fields:**

| Field | Type | Description |
|-------|------|-------------|
| `entityType` | string | Type of data that changed. One of: `expense`, `budget`, `people`, `payment_method`, `loan`, `income`, `investment`, `fixed_expense` |
| `tabId` | string \| null | The `X-Tab-ID` header value from the originating request, or `null` if not provided. Clients should ignore events where `tabId` matches their own tab ID. |

**Example (JavaScript):**
```javascript
const es = new EventSource('/api/sync/events');

es.onopen = () => console.log('Connected');

es.onmessage = (event) => {
  const data = JSON.parse(event.data);
  if (data.type === 'connected') return; // initial handshake
  if (data.tabId === MY_TAB_ID) return;  // self-update suppression
  console.log('Data changed:', data.entityType);
};

es.onerror = () => {
  es.close();
  // implement exponential backoff before reconnecting
};
```

**Self-update suppression:**

Include the `X-Tab-ID` header on all mutation requests. The server echoes this value in the SSE broadcast payload. Clients that originated the change can compare `data.tabId` against their own tab ID and skip the refresh — they already have current state.

```javascript
fetch('/api/expenses', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Tab-ID': MY_TAB_ID
  },
  body: JSON.stringify(expense)
});
```

---

## Health Endpoint — SSE Connection Count

The existing health endpoint includes the current SSE connection count:

**Endpoint:** `GET /api/health`

**Response (excerpt):**
```json
{
  "status": "ok",
  "sseConnections": 3,
  ...
}
```

`sseConnections` is a non-negative integer representing the number of currently active SSE client connections. This value is also displayed in the System Information modal (About tab → Real-Time Sync).

**Who sees what.** `GET /api/health` is public so Docker and the CI health check can call it without a token, but then it returns only `status` and `database` (and `503` when the database is unreachable). With a password set, `sseConnections`, `timestamp`, `uptime`, `version`, `docker` (image tag, build date, commit) and, on a `503`, `error` are returned only when the request carries a valid `Authorization: Bearer <accessToken>`; an invalid or expired token is treated as anonymous (still `200`, minimal body). In open mode (no password) every caller gets the full body.

---

## Version Endpoint

**Endpoint:** `GET /api/version`

Returns application version, startup identifier, and Docker image information.

**Response:**
```json
{
  "version": "1.0.0",
  "startupId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "environment": "production",
  "docker": {
    "tag": "sha-abc1234",
    "buildDate": "2026-02-25T10:30:00Z",
    "commit": "abc1234"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `version` | String | Application version from package.json |
| `startupId` | String | Unique UUID generated on server startup. Changes on every process restart, enabling detection of container restarts even without version bumps. |
| `environment` | String | Runtime environment (production, development) |
| `docker` | Object\|null | Docker build metadata (null if not in container) |

---

## Update Check Endpoint

**Endpoint:** `GET /api/version/check-update`

Check if a newer version is available on GitHub Releases.

**Response (update available):**
```json
{
  "updateAvailable": true,
  "currentVersion": "1.0.0",
  "latestVersion": "1.1.0",
  "checkedAt": "2026-02-25T10:30:00.000Z"
}
```

**Response (no update / error):**
```json
{
  "updateAvailable": false,
  "currentVersion": "1.0.0",
  "latestVersion": "1.0.0",
  "checkedAt": "2026-02-25T10:30:00.000Z",
  "error": "GitHub API unreachable"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `updateAvailable` | Boolean | Whether a newer version exists on GitHub |
| `currentVersion` | String | Current running application version |
| `latestVersion` | String\|null | Latest release version from GitHub (null on error) |
| `checkedAt` | String | ISO timestamp of when the check was performed |
| `error` | String\|undefined | Error message, only present when GitHub API is unreachable |

Results are cached in memory for 24 hours (configurable via `UPDATE_CHECK_INTERVAL_SECONDS` env var). Cache resets on server restart.

---

# Authentication API

## Overview

The Authentication API provides optional password-based authentication for the Expense Tracker. The system operates in two modes:

- **Open_Mode** (default): No password set, all endpoints accessible without authentication
- **Password_Gate**: Password configured, JWT-based authentication required for all non-public endpoints

### Public Endpoints (always accessible)

| Endpoint | Description |
|----------|-------------|
| `GET /api/health` | Health check |
| `GET /api/auth/status` | Check if authentication is required |
| `POST /api/auth/login` | Authenticate with password |
| `POST /api/auth/refresh` | Refresh access token |

### Token Lifecycle

- Access tokens expire after 15 minutes
- Refresh tokens expire after 7 days and are delivered as HTTP-only, SameSite=Strict cookies
- On 401 with `"code": "TOKEN_EXPIRED"`, clients should attempt a silent refresh before retrying

---

## Auth Endpoints

### 1. Get Auth Status

Check whether authentication is required.

**Endpoint:** `GET /api/auth/status`

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "passwordRequired": true,
  "username": "admin"
}
```

| Field | Type | Description |
|-------|------|-------------|
| passwordRequired | boolean | Whether Password_Gate is active |
| username | string | The admin username |

---

### 2. Login

Authenticate with password to receive an access token.

**Endpoint:** `POST /api/auth/login`

**Request Body:**
```json
{
  "password": "your-password"
}
```

**Success Response:**
```json
HTTP/1.1 200 OK
Set-Cookie: refreshToken=<jwt>; HttpOnly; SameSite=Strict; Path=/

{
  "accessToken": "<jwt>"
}
```

**Error Response:**
```json
HTTP/1.1 401 Unauthorized
{
  "error": "Invalid credentials"
}
```

After 10 failed attempts from one IP within 15 minutes the endpoint answers `429 { "error": "Too many failed attempts, please try again in 15 minutes" }`.

**Notes:**
- Uses constant-time bcrypt comparison to prevent timing attacks
- Logs `auth_login` or `auth_login_failed` event to activity_logs (auth events are not broadcast to other tabs)

---

### 3. Refresh Access Token

Obtain a new access token using the refresh token cookie.

**Endpoint:** `POST /api/auth/refresh`

**Request:** No body required. The refresh token is read from the HTTP-only cookie.

**Success Response:**
```json
HTTP/1.1 200 OK
Set-Cookie: refreshToken=<new-jwt>; HttpOnly; SameSite=Strict; Path=/

{
  "accessToken": "<new-jwt>"
}
```

**Error Response:**
```json
HTTP/1.1 401 Unauthorized
{
  "error": "Invalid refresh token"
}
```

**Notes:**
- Refused (401) when the token was issued before a password change, was logged out, is older than the 30-day session cap, or the password gate is off.
- Each refresh issues a new refresh token with a new `jti`; the session start (`authAt`) carries over.

---

### 4. Logout

Revoke the session's refresh token, clear the cookie and end the session.

**Endpoint:** `POST /api/auth/logout`

**Success Response:**
```json
HTTP/1.1 200 OK
Set-Cookie: refreshToken=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0

{
  "message": "Logged out successfully"
}
```

**Notes:**
- Logs `auth_logout` event to activity_logs

---

### 5. Set or Change Password

Set a new password or change the existing password.

**Endpoint:** `PUT /api/auth/password`

**Request Body:**
```json
{
  "currentPassword": "old-password",
  "newPassword": "new-password"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| currentPassword | string | When Password_Gate active | Current password for verification |
| newPassword | string | Yes | New password (minimum 8 characters; an existing shorter password keeps working until it is changed) |

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "message": "Password updated successfully"
}
```

Every token issued before the change stops working, so the caller must log in again (the app does this automatically).

**Error Responses:**
```json
HTTP/1.1 400 Bad Request
{
  "error": "Password must be at least 8 characters"
}
```

```json
HTTP/1.1 401 Unauthorized
{
  "error": "Current password is incorrect"
}
```

**Notes:**
- When transitioning from Open_Mode to Password_Gate, logs `auth_password_gate_enabled`
- Password is hashed with bcrypt (cost factor 10)

---

### 6. Remove Password

Remove the password and return to Open_Mode.

**Endpoint:** `DELETE /api/auth/password`

**Request Body:**
```json
{
  "currentPassword": "current-password"
}
```

**Success Response:**
```json
HTTP/1.1 200 OK
{
  "message": "Password removed successfully"
}
```

**Error Response:**
```json
HTTP/1.1 401 Unauthorized
{
  "error": "Current password is incorrect"
}
```

**Notes:**
- Logs `auth_password_gate_disabled` event to activity_logs
- After removal, all endpoints become accessible without authentication

---

## Authentication Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `AUTH_REQUIRED` | 401 | Missing or invalid token when Password_Gate is active |
| `TOKEN_EXPIRED` | 401 | Access token has expired (client should attempt refresh) |

**Example error response:**
```json
{
  "error": "Token expired",
  "code": "TOKEN_EXPIRED"
}
```

---

**Last Updated:** 2026-10-05
