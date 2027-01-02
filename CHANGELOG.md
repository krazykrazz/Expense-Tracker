# Changelog

## [2.0.5] - 2027-01-02

### Fixed

- Seasonal analysis, recurring patterns and anomaly alerts now include expenses dated today
- Card balances on an open Financial Overview now update when an expense is added, changed or deleted in another tab or device
- Editing an expense paid with an inactive payment method now shows and keeps that method, also on the Income Tax screen, and a credit card charge keeps its posted date
- Merchant analytics "Last 3 Months" no longer drops the first few days of the window at some month ends
- Mortgage payoff dates and the default payment schedule no longer slip into the following month when today is at the end of a month
- A payment method renamed, added or deactivated on the Financial screen or in another tab now shows up in the filter and every open form at once, and filtering by its new name works
- A monthly pattern last seen at the end of a long month is now expected at the end of the next month, not early in the one after
- Seasonal analysis no longer leaves out the earliest month when viewed on the 29th, 30th or 31st

## [2.0.4] - 2027-01-02

### Fixed

- Right after a card payment, a linked card's bank balance no longer shows the amount from before the payment while the bank's available credit catches up
- Changes made in another tab or device now appear on open detail views, the Income, Fixed Expenses and Budgets screens, Annual Summary and Analytics without reopening them
- Live updates now recover from a dropped connection, reconnecting and catching up on changes made in the meantime
- Editing an expense from the Income Tax screen no longer erases its insurance details, original cost or posted date

## [2.0.3] - 2027-01-01

### Changed

- If a mortgage's balances can't be recalculated after a payment, balance or rate change, the change is now undone and you see an error, instead of the change being kept with outdated balances

### Fixed

- An empty activity-log settings update now returns a validation error instead of an internal-server error.
- Fixed expenses no longer carry forward partially when an error interrupts the copy.
- Clearing the backup time no longer makes backups run nonstop; the settings page now says the time is invalid. Backup downloads that are cancelled or fail no longer leave files behind or stop the server, and two downloads at once both work.
- When a bank payment you confirm can't also be recorded as a loan payment, the planned amount of the fixed expense is no longer changed
- Saving a card payment with notes over 500 characters now says the notes are too long instead of reporting a server error
- Prevent partially saved expenses when assigning people or creating future months fails
- Fixed expense validation now reports invalid entries clearly and handles unexpected errors safely.
- Fixed expense totals stay accurate to the cent
- Invalid income requests now show clear errors without exposing internal failure details.
- Investment value updates now report server failures without exposing internal error details.
- Loan and mortgage balances stay consistent across summaries and payment history, including older fractional-cent payments; rates take effect in their recorded month and new payments are limited to cents
- Loan payment totals now consistently round to the nearest cent.
- The prompt to log a due loan payment now says why a payment couldn't be logged, no longer skips a loan or crashes when several are due, and can't log the same payment twice when two people confirm it at once
- The monthly summary API returns loan and mortgage balances as of the end of the requested month; past months no longer subtract payments made later
- Changing a mortgage's payments, balance or interest rate at almost the same moment from two places no longer brings back an old rate, replaces a balance you entered or leaves a deleted payment in earlier months
- Recording two mortgage payments at almost the same moment no longer leaves one of them out of the saved monthly balance.
- A statement download that fails part way now stops with an error instead of loading forever, and a full disk is reported without internal file paths
- A failed transaction no longer discards unrelated updates made at the same time.

### Security

- Backup and restore use an updated archive library that fixes several security flaws in how archives are read

## [2.0.2] - 2026-12-24

### Fixed

- Credit card payment totals now report exact amounts to the cent.
- With a password set, attaching invoice and statement PDFs, viewing statement PDFs and downloading a backup work again instead of failing with "Authentication required"
- Invalid investment input now returns a clear validation error, while unexpected failures return a generic server error outside development.

## [2.0.1] - 2026-12-24

### Fixed

- Docker no longer reports the app as unhealthy when a password is set
- Opening the app through a proxy or tunnel no longer writes an X-Forwarded-For error to the log

## [2.0.0] - 2026-12-24

### Added

- Forgot your password? The sign-in screen now shows how to set a temporary one from the computer that runs the app

### Changed

- You stay signed in for up to 7 days after closing the browser, instead of having to sign in again each time

### Fixed

- Restoring a damaged, empty or incompatible backup now fails and keeps your current data intact. Before, it could replace your data, or damage it while undoing the failed restore

### Security

- Other websites can no longer change or replace your data when the app is opened over plain HTTP on your network
- The limit on failed logins can no longer be avoided by faking the client address
- Backups no longer contain the key that signs logins, and changing the password or restoring a backup replaces it. You will need to sign in again once after updating
- Breaking: Without a password, the app only opens under local addresses. If you reach it through a public host name (reverse proxy or tunnel), set a password or add the name to ALLOWED_HOSTS. Behind a proxy, also set TRUST_PROXY=1
- A tampered backup can no longer read or delete files outside the invoice and statement folders, or move backups to another folder

## [1.41.2] - 2026-12-22

### Fixed

- Choose from existing places when adding an expense from the import inbox.

## [1.41.1] - 2026-12-14

### Fixed

- The credit card grid on the Financial page is clearer: This cycle (renamed from Cycle) shows what the current billing cycle adds to what you owe, starting from zero and leaving out any unpaid statement, and Last statement is muted with a Paid mark once settled, or says when the rest is due

## [1.41.0] - 2026-12-13

### Added

- In the Bank Import Inbox, Add → Split across categories adds a charge as one expense per category and links them all to the bank charge, so a mixed receipt no longer has to be entered by hand first
- Split one receipt across several categories: Add Expense has a Split across categories option that saves a separate expense for each category, and only saves when the parts add up to the receipt total

### Changed

- The floating Add Expense button is back on desktop, so adding an expense to a long list no longer means scrolling up to the header

## [1.40.2] - 2026-12-12

### Changed

- System → Updates now lists the 10 most recent releases, grouped by what changed, with a link to the full release history
- After an update, the what's-new window lists every release since the version you last saw, not just the newest one

### Fixed

- Release notes in the app now include security fixes

## [1.40.1] - 2026-12-12

### Changed

- Fixes: recording a statement on a new billing cycle without a PDF; a rejected statement edit no longer deletes the attached PDF; clearer error messages for invalid billing cycle and timezone input; the backup folder setting no longer creates folders outside the data directory; faster handling of unusual upload file names; dependency security updates

## [1.40.0] - 2026-12-11

### Changed

- HELOC draws: link a lender deposit to the loan balance entry it explains; Financial Overview sends one bank connections request instead of three; Plaid spec archived

## [1.39.1] - 2026-12-11

### Changed

- Show balance now works for brokerage (investment-type) accounts such as a Wealthsimple savings account; a fully reimbursed ($0.00 out of pocket) expense entered by hand is offered to its matching deposit, and a Paid-by-hand $0.00 insurance claim to its payout

## [1.39.0] - 2026-12-11

### Changed

- Savings accounts: show a bank account's balance on the Financial Overview and count it in net worth (Show balance in Connections); Add accounts to share an account opened since connecting; credit card Cycle/Projected balance fixes already in 1.38.1

## [1.38.1] - 2026-12-11

### Changed

- Credit card Cycle column is now the projected balance at cycle end and Projected Balance is anchored on the last statement, so Current, Cycle and Projected line up; cycle window follows the statement close day; Last statement label and hover hints

## [1.38.0] - 2026-12-09

### Changed

- RESP contributions: record contributions on an investment by hand or from bank transfers in the Import Inbox (two identical RESP transfers suggest one RESP each); fuller activity log entries; nightly property-test timeouts scale with the case count; project cleanup of dead code and stale docs

## [1.37.2] - 2026-12-05

### Changed

- Financial Overview: restores the original bank balance display (green = matches, orange = differs with a hover explanation, none = not linked); stale pills stay readable

## [1.37.1] - 2026-12-05

### Changed

- Calmer Financial Overview: icons and colour only where something needs attention, kids' savings collapsed, one bank-balance time per card, clearer card and account wording, fixes a wrapped bank icon and legend rounding

## [1.37.0] - 2026-12-03

### Changed

- Security and reliability hardening: login throttling and session revocation, single-use sync stream tickets, minimal public health output, no raw error text in 500 responses, atomic migrations, safer backup restore, faster analytics, smaller main bundle, CI security scanning

## [1.36.0] - 2026-11-28

### Changed

- Plaid workflow polish: card payments recorded from either side and linked automatically; Not an expense = done; Unlink from bank; stuck-bank strip; one primary action on deposits; split pending charges; Update to amount pre-ticked within 5%

## [1.35.0] - 2026-11-27

### Changed

- RRSP monthly values from the bank, loan payment prompt waits for the bank, unconfirmed loan payment notification, performance and cleanup sweep

## [1.34.0] - 2026-11-26

### Changed

- UI freshness: month title and picker, calm modal headers and banners, quiet row actions, phone filters

## [1.33.0] - 2026-11-25

### Changed

- Bank confirmation on loan payments, Plaid and notifications audit fixes (cross-site request guard), Plaid screens UI review

## [1.32.2] - 2026-11-24

### Changed

- Bank deposits can now be counted as a part payment against a reimbursement entered by hand

## [1.32.1] - 2026-11-23

### Changed

- Per-type Discord notification layouts, zero-count fix, faster Financial window and Annual Summary, dependency updates

## [1.32.0] - 2026-11-23

### Changed

- Discord notifications via Notifiarr for bank problems and backups (Settings → Notifications), a wider Settings window, Plaid audit fixes, CI and release hardening

## [1.31.0] - 2026-11-21

### Changed

- Match one bank charge to several expenses

## [1.30.1] - 2026-11-20

### Changed

- Investment bank balance aligned to the right like a payment method

## [1.30.0] - 2026-11-20

### Changed

- Refunds and repayments applied to expenses from the Import Inbox, and bank balances on linked investments

## [1.29.0] - 2026-11-18

### Changed

- Bank import: Match offers expenses entered a few cents off the bank amount (Match and use the bank amount) and posting-dated CIBC file rows; CIBC file rows pair with pending charges; ignored rows deleted after 2 months; one-off backfills of posted dates and Plaid details; amount changes on settled charges followed; dependency updates

## [1.28.2] - 2026-11-15

### Changed

- Credit card current balance includes pending charges and matches banks that count pending; card details scroll as one area

## [1.28.1] - 2026-11-14

### Changed

- Bank import Inbox: row actions on their own line so the bank description is readable

## [1.28.0] - 2026-11-14

### Changed

- Bank import: Inbox tabs To review and Not expenses, more Plaid fields captured; insurance claims marked Paid by hand take the payout; bank balance as of Plaid fetch; estimated posted dates for Wealthsimple charges settled from the balance

## [1.27.0] - 2026-11-13

### Changed

- Insurance reimbursements from the bank: apply an insurer deposit to one or more claims with per-person shares and undo; zero out-of-pocket for fully reimbursed expenses; Wealthsimple charges not yet in the card balance show as probably pending

## [1.26.0] - 2026-11-12

### Changed

- Mortgage balances rebuilt from payments with interest per payment, mortgage editing, net worth includes the house, chart and projection fixes

## [1.25.4] - 2026-11-11

### Changed

- Plaid 2.4 refactors R2 to R8: atomic add as expense, card balances always computed, shared helpers, smaller Plaid modules

## [1.25.3] - 2026-11-11

### Changed

- Receipt indicator refreshes after upload, dependency updates (plaid 51 via legacy entry point)

## [1.25.2] - 2026-11-10

### Changed

- Balance check explains recent WS charges that are probably still pending

## [1.25.1] - 2026-11-08

### Changed

- Quieter server log for bank syncs that changed nothing, plus internal Plaid inbox refactor

## [1.25.0] - 2026-11-08

### Changed

- Inbox count badge on the bank icon and bank balances for linked chequing accounts on the Financial page

## [1.24.7] - 2026-11-08

### Changed

- Balance check explains pending charges that post later in the tracker

## [1.24.6] - 2026-11-08

### Changed

- Activity log shows every bank sync that brought something, including balance changes and the sync after a login

## [1.24.5] - 2026-11-08

### Changed

- Wealthsimple pending charges settle when the card balance matches exactly

## [1.24.4] - 2026-11-07

### Changed

- Fix header and accent colours missing in production builds

## [1.24.3] - 2026-11-07

### Changed

- Light mode readability: text and buttons meet WCAG AA contrast across the app

## [1.24.2] - 2026-11-07

### Changed

- Posted date now follows Plaid after a bank file import, plus Plaid spot check fixes

## [1.24.1] - 2026-11-07

### Changed

- Keep an entered posted date when the bank only sends the purchase date (Wealthsimple)

## [1.24.0] - 2026-11-07

### Changed

- Posted date follows the bank for card expenses, statement check against the bank, pending turnover warning

## [1.23.0] - 2026-11-07

### Changed

- Record credit card payments from the Import Inbox: a payment paid from a bank account and received on the card becomes one payment, with the paying debit linked. Also fixes payment reminders not clearing after a statement is paid, the payment form defaulting to tomorrow in the evening, and bank syncs colliding with payments

## [1.22.0] - 2026-11-07

### Changed

- Log in again asks the bank for fresh data and opens the login only when the bank needs one; the summary hides inactive payment methods with no spending that month; bank transactions keep the Plaid category

## [1.21.4] - 2026-11-06

### Changed

- Log in again for banks that only update after a login, plus fixes from the bank import audit

## [1.21.3] - 2026-11-06

### Changed

- Wealthsimple pending charges settle automatically once the card balance shows they posted

## [1.21.2] - 2026-11-06

### Changed

- Dark mode now covers settings, the place name tool, budgets, tax, annual summary and the other finance screens

## [1.21.1] - 2026-11-06

### Changed

- Bank Import suggests known places for bank transactions, and the card balance check explains transactions only in a bank file

## [1.21.0] - 2026-11-05

### Changed

- Bank file import: Wealthsimple and CIBC CSV exports go into the Bank Import inbox and merge with Plaid in either order, keeping the best information

## [1.20.0] - 2026-11-04

### Changed

- Bank data freshness: flags a bank that Plaid has had no new data from for over 12 hours (amber dot, Not updating), and shows when Plaid last updated each bank and how Plaid rates it

## [1.19.2] - 2026-11-04

### Changed

- Financial and credit card views: balance check coloured like the expense list pill and folded into the card view, dark theme fixes, statement amount shown once paid, negative amounts as -$, banner keyboard fix, more balance-check causes

## [1.19.1] - 2026-11-03

### Changed

- Fix: refresh card balances after every bank sync, so the balance check works when a sync brings nothing new

## [1.19.0] - 2026-11-03

### Changed

- Credit card balance check: bank vs tracker balance on the Financial page and card details, with likely causes of a difference (unrecorded refunds, typos, unreviewed charges) and the bank credit limit

## [1.18.0] - 2026-11-03

### Changed

- Plaid: Reconnect for expired bank logins (no new Trial slot), connection-problem alerts (header dot, main-screen notification, status chips), and no duplicates when a disconnected bank is connected again

## [1.17.0] - 2026-11-02

### Changed

- Bank import: pending transactions can be added the day you spend (yellow payment pill) and update automatically when they settle (green); dropped pending charges are flagged for review

## [1.16.0] - 2026-11-02

### Changed

- Bank import: automatic sync (scheduled and on opening the app), bank badge on mapped payment methods, activity log for inbox decisions, mapping changes and sync failures, faster inbox loading

## [1.15.0] - 2026-11-02

### Changed

- Bank import: confirm expected income with bank deposits (or add unplanned deposits as income); bank-confirmed payment methods are coloured green with bank details on hover

## [1.14.0] - 2026-11-02

### Changed

- Bank import (Plaid): connect banks and review transactions in an Import Inbox (add, match, confirm fixed expenses, ignore), with in-app setup; charged-amount matching; fixed expenses linked to payment methods

## [1.13.1] - 2026-11-01

### Changed

- Fix Total Debt Trend: include paid-off loans for the months they had balances, carry active loans forward when no monthly balance is entered, and correct the Active Loans count. Make vX.Y.Z image tags immutable in CI.

## [1.13.0] - 2026-10-31

### Changed

- Monthly budget plan with planned savings and investments, shown in Cash Flow, Annual Summary and Budget History; budget alert and carry-forward fixes; wider activity log coverage; other tabs now refresh for loans, income, investments, credit cards and people

## [1.12.0] - 2026-10-16

### Changed

- Refreshed look: new logo and header, clearer monthly summary, colour-coded expense list, smoother dialogs; dependency and security updates

## [1.11.0] - 2026-10-03

### Changed

- Spending and Cash Flow analytics, date-grouped expense list with quick views, custom date range filter, month stepping

## [1.10.3] - 2026-09-14

### Changed

- Show a recoverable error instead of a blank page when part of the app fails, and shut down cleanly on restart

## [1.10.2] - 2026-09-14

### Changed

- Fix a regression where the health check could close the database connection after startup

## [1.10.1] - 2026-09-14

### Changed

- Fix a database connection leak and verify backup archives are restorable before reporting success

## [1.10.0] - 2026-07-02

### Changed

- Add ability to exclude fuzzy-matched names when standardizing place names; security dependency updates and removal of unused xlsx import.

## [1.9.7] - 2026-06-15

### Changed

- Security updates and smarter posting of credit card expenses

## [1.9.6] - 2026-06-10

### Changed

- Handle payments after balancing is anchored

## [1.9.5] - 2026-06-10

### Changed

- Anchor credit-card current balance to latest billing cycle to prevent historical drift

## [1.9.4] - 2026-06-06

### Changed

- Performance fixes

## [1.9.3] - 2026-06-06

### Changed

- Mortgage form bug fixes, audit cleanup, performance optimizations

## [1.9.2] - 2026-06-01

### Changed

- Optimizations to support historical data import

## [1.9.1] - 2026-05-31

### Changed

- Fix loan historical-balance discrepancy and mortgage auto-payment balance drift

## [1.9.0] - 2026-05-31

### Changed

- Phase 1 UX improvements, CI optimizations, event dedup fix, LOC payment tracking

## [1.8.0] - 2026-05-30

### Changed

- UI/UX improvements: code splitting, accessible confirm dialogs, keyboard autocomplete

## [1.7.1] - 2026-05-07

### Changed

- Add posted indicator icon on expense rows

## [1.7.0] - 2026-05-06

### Changed

- Mortgage rate edit, rate history, projection payment fix

## [1.6.1] - 2026-05-02

### Changed

- Fix LOC payment suppression, budget alert overflow, project cleanup

## [1.6.0] - 2026-04-18

### Changed

- Mortgage detail view redesign: KPI strip and tabbed layout

## [1.5.1] - 2026-03-22

### Changed

- Fix anomaly baseline to use monthly totals

## [1.5.0] - 2026-03-21

### Changed

- Actionable anomaly alerts with enriched detection, suppression pipeline, alert prioritization, and redesigned UX

## [1.4.0] - 2026-03-14

### Changed

- Frontend component domain grouping

## [1.3.3] - 2026-03-02

### Changed

- Fix statement balance payment calculation

## [1.3.2] - 2026-03-01

### Changed

- Fix loan/mortgage reminder balance status check

## [1.3.1] - 2026-02-28

### Changed

- Fix budget copy-from-previous-month bugs

## [1.3.0] - 2026-02-28

### Changed

- Mortgage balance interest tracking, UI refresh fix

## [1.2.4] - 2026-02-28

### Changed

- Anchor-based balance calculation fix for loans and financial overview

## [1.2.3] - 2026-02-28

### Changed

- Fix: use calculated balance as source of truth, fix PBT test cleanup

## [1.2.2] - 2026-02-27

### Changed

- CI pipeline hardening, health check fixes, script cleanup

## [1.2.1] - 2026-02-27

### Changed

- Fix version upgrade modal stale bundle deferral

## [1.2.0] - 2026-02-27

### Added
- Auth infrastructure: password gate, session tokens, authFetch wired into all frontend API calls
- User menu with logout button in header (greyed out when auth inactive)
- Fetch infrastructure consolidation: centralized fetchWithRetry with exponential backoff, retry logic, and tab ID tracking
- fetchProvider module (authAwareFetch) replacing raw fetch across all frontend services
- Raw fetch enforcement script to prevent regression

### Fixed
- Backup restore auth cache staleness: re-initialize auth state after restore to prevent lockout
- Backup WAL replay bug: flush WAL before restore file copy via closeDatabase()
- Billing cycle scheduler and activity log cleanup log noise reduced (debug level for no-op runs)
- Auth mode transition race conditions (enable/disable/refresh)
- Duplicate activity log entries when enabling password
- Graceful handling for deleted expense invoices

## [1.1.1] - 2026-02-26

### Changed

- Fix backup SQLITE_MISUSE and posted date PBT race condition

## [1.1.0] - 2026-02-25

### Added
- Container update detection: open browser tabs automatically detect backend restarts/updates and display an update banner prompting users to refresh
- `startupId` field in `/api/version` response — unique per server process, enables restart detection without version bumps
- `UpdateBanner` component with refresh and dismiss controls, keyboard accessible with ARIA role="alert"
- `useContainerUpdateCheck` hook with debounce, dedup, and banner-visible suppression for resilient reconnect handling
- `onReconnect` callback prop on `useDataSync` hook — fires on SSE reconnections (not initial connect)
- Version upgrade tracking: automatic detection and activity logging of version changes on server startup
- `version_upgraded` activity log event type with `{old_version, new_version}` metadata
- Version upgrade changelog modal — appears on first page load after an upgrade, shows categorized changes
- `useVersionUpgradeCheck` hook for frontend upgrade detection via localStorage comparison
- Remote update availability checking via GitHub Releases API (`GET /api/version/check-update`)
- In-memory cache for update checks (24h TTL, configurable via `UPDATE_CHECK_INTERVAL_SECONDS`)
- Update availability banner in System Modal Updates tab
- Persistent header update indicator dot next to System button
- Centralized `changelog.js` module replacing duplicated changelog entries in SystemModal and BackupSettings

## [1.0.0] - 2026-02-23

### Changed
- Consolidated ~50 incremental database migrations into single declarative schema module
- Rebased application version from 5.17.5 to 1.0.0
- Removed ~1744 auto-migration backup files
- Removed backward-compatibility fallback patterns in billing cycle repository
- Updated all product documentation to reflect consolidated schema

---

For release history prior to 1.0.0 (formerly v1.0.0–v5.17.5), see [CHANGELOG.pre-1.0.md](CHANGELOG.pre-1.0.md).
