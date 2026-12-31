# Database Schema

Complete SQLite3 database schema documentation for the Expense Tracker application.

## Overview

The application uses SQLite3 for data persistence. The database file lives at `<CONFIG_DIR>/database/expenses.db` (`/config` in Docker, `backend/config` in local development — see `backend/config/paths.js`).

- `PRAGMA foreign_keys = ON` is issued on every connection (`backend/database/db.js`).
- Every production connection gets `foreign_keys = ON`, `busy_timeout = 5000` and `journal_mode = WAL` from `applyConnectionPragmas()` in `backend/database/db.js` (WAL is skipped with a warning on a filesystem that cannot support it). `synchronous` is not set explicitly, so the SQLite default (`FULL`) applies: a committed write survives a power loss.
- All `id` primary keys are `INTEGER PRIMARY KEY AUTOINCREMENT`. Timestamp columns default to `CURRENT_TIMESTAMP` (UTC).
- `updated_at` is maintained by application code, except for `budgets`, `budget_allocations`, `credit_card_billing_cycles` and the three `plaid_*` tables, which also have `AFTER UPDATE` triggers (see [Triggers](#triggers)).

The schema contains **31 tables**:

| Group | Tables |
|-------|--------|
| Core | `expenses`, `monthly_gross`, `income_sources`, `fixed_expenses` |
| Financial tracking | `loans`, `loan_balances`, `loan_payments`, `investments`, `investment_values`, `investment_contributions`, `budgets`, `budget_allocations` |
| Medical & tax | `people`, `expense_people`, `expense_invoices` |
| Payment methods | `payment_methods`, `credit_card_payments`, `credit_card_statements`, `credit_card_billing_cycles` |
| Bank import (Plaid) | `plaid_items`, `plaid_accounts`, `plaid_transactions`, `plaid_fixed_expense_links`, `plaid_income_links`, `plaid_card_payment_links`, `plaid_insurance_links`, `plaid_reimbursement_links`, `plaid_split_links`, `plaid_contribution_links`, `plaid_loan_balance_links` |
| Authentication | `users` |
| Utility | `place_names`, `reminders`, `dismissed_anomalies`, `anomaly_suppression_rules`, `activity_logs`, `settings`, `schema_migrations` |

## Core Tables

### expenses

Variable expense transactions with comprehensive tracking.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique expense identifier |
| date | TEXT NOT NULL | Transaction date (YYYY-MM-DD) |
| posted_date | TEXT DEFAULT NULL | Optional posted date for credit card expenses |
| place | TEXT | Merchant/place name |
| notes | TEXT | Optional notes |
| amount | REAL NOT NULL | Out-of-pocket cost (or full amount if not insurance eligible) |
| type | TEXT NOT NULL | Expense category (see Categories below; validated in code, no CHECK) |
| week | INTEGER NOT NULL | Week of month (CHECK 1-5) |
| method | TEXT NOT NULL | Payment method display name (no CHECK) |
| payment_method_id | INTEGER | Foreign key to payment_methods table |
| insurance_eligible | INTEGER DEFAULT 0 | 0 or 1 (Tax - Medical only) |
| claim_status | TEXT DEFAULT NULL | NULL or 'not_claimed', 'in_progress', 'paid', 'denied' (CHECK) |
| original_cost | REAL DEFAULT NULL | Original cost before insurance reimbursement |
| created_at | TEXT | Creation timestamp |

**Categories** (`backend/utils/categories.js`): Automotive, Clothing, Dining Out, Entertainment, Gas, Gifts, Groceries, Housing, Insurance, Personal Care, Pet Care, Recreation Activities, Subscriptions, Utilities, Other, Tax - Donation, Tax - Medical

**Foreign Keys**:
- `payment_method_id` → `payment_methods(id)` (no ON DELETE action — deleting a referenced payment method is rejected while foreign keys are enforced)

**Indexes**: `idx_date` (date), `idx_type` (type), `idx_method` (method), `idx_expenses_insurance_eligible`, `idx_expenses_claim_status`, `idx_expenses_posted_date`, `idx_expenses_payment_method_id`, `idx_expenses_date_type` (date, type), `idx_expenses_date_method` (date, method), `idx_expenses_week` (week), `idx_expenses_place_type` (place, type), and `idx_expenses_date_place` (date, place). The compound indexes are created for both fresh and migrated databases by `schema.js` and `performance_compound_indexes_v1`.

### monthly_gross

Monthly gross income totals.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (1-12) |
| gross_amount | REAL NOT NULL | Gross income for the month |
| created_at | TEXT | Creation timestamp |

**Constraints**:
- UNIQUE(year, month)

**Indexes**: `idx_year_month` (year, month)

### income_sources

Monthly income tracking with categorization.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique income source identifier |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (1-12) |
| name | TEXT NOT NULL | Income source name |
| amount | REAL NOT NULL | Income amount (CHECK >= 0) |
| category | TEXT DEFAULT 'Salary' | Income category (Salary, Government, Gifts, Other — validated in code) |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Indexes**: `idx_income_year_month` (year, month)

### fixed_expenses

Recurring monthly expenses with loan linkage support.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique fixed expense identifier |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (1-12) |
| name | TEXT NOT NULL | Fixed expense name |
| amount | REAL NOT NULL | Expense amount (CHECK >= 0) |
| category | TEXT DEFAULT 'Other' | Expense category (same list as `expenses.type`, validated in code) |
| payment_type | TEXT DEFAULT 'Fixed' | Payment method display name (validated in code against `payment_methods.display_name`); kept in step on rename |
| payment_method_id | INTEGER | Foreign key to payment_methods, resolved from `payment_type` on create/update/carry-forward (NULL for legacy names such as 'Fixed') |
| payment_due_day | INTEGER | Optional day of month payment is due (CHECK NULL or 1-31) |
| linked_loan_id | INTEGER | Optional foreign key to loans table |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Foreign Keys**:
- `payment_method_id` → `payment_methods(id)` (no ON DELETE action)
- `linked_loan_id` → `loans(id)` ON DELETE SET NULL

**Indexes**: `idx_fixed_expenses_year_month` (year, month), `idx_fixed_expenses_payment_method_id`, `idx_fixed_expenses_linked_loan`, `idx_fixed_expenses_due_day`

## Financial Tracking Tables

### loans

Loan, line of credit, and mortgage tracking.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique loan identifier |
| name | TEXT NOT NULL | Loan name |
| initial_balance | REAL NOT NULL | Original loan amount (CHECK >= 0) |
| start_date | TEXT NOT NULL | When loan started (YYYY-MM-DD) |
| notes | TEXT | Additional notes |
| loan_type | TEXT NOT NULL DEFAULT 'loan' | 'loan', 'line_of_credit', or 'mortgage' (CHECK) |
| is_paid_off | INTEGER DEFAULT 0 | 0 or 1 |
| estimated_months_left | INTEGER | Estimated months to payoff |
| amortization_period | INTEGER | Mortgage amortization in months |
| term_length | INTEGER | Mortgage term in months |
| renewal_date | TEXT | Mortgage renewal date |
| rate_type | TEXT | NULL, 'fixed' or 'variable' (CHECK; mortgages) |
| payment_frequency | TEXT | NULL, 'monthly', 'bi-weekly' or 'accelerated_bi-weekly' (CHECK; mortgages) |
| estimated_property_value | REAL | Property value for equity tracking |
| fixed_interest_rate | REAL DEFAULT NULL | Optional locked-in interest rate |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Indexes**: `idx_loans_paid_off` (is_paid_off), `idx_loans_loan_type` (loan_type)

### loan_balances

Monthly balance and rate snapshots for loans. `balanceCalculationService` uses the most recent snapshot as the anchor for payment-based balance calculation.

For mortgages, `source` separates balances the user entered (`manual`: balance entries, statement balance overrides) from month-end balances the interest-aware engine generated (`auto`). Every payment, rate or snapshot change rebuilds the `auto` rows from the affected month on; `manual` rows are never overwritten and re-anchor the months after them.

`exact_remaining_balance` preserves reconstructed decimal values that SQLite's `REAL` column cannot round-trip at full precision. New auto-generated mortgage snapshots store this exact value so current-month summaries can use the latest generated snapshot as a safe anchor. When a user confirms an auto snapshot as a manual anchor, its exact value is preserved. Older generated snapshots and other manual entries may have NULL here and are reconstructed from the preceding trusted balance.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique balance entry identifier |
| loan_id | INTEGER NOT NULL | Foreign key to loans table |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (1-12) |
| remaining_balance | REAL NOT NULL | Outstanding balance (CHECK >= 0) |
| exact_remaining_balance | TEXT | Exact reconstructed value for auto mortgage snapshots or confirmed manual anchors; NULL for older snapshots and other manual entries |
| rate | REAL NOT NULL | Interest rate percentage (CHECK >= 0) |
| source | TEXT NOT NULL | `manual` (default, user-entered) or `auto` (generated by the mortgage balance engine) |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Constraints**:
- UNIQUE(loan_id, year, month)

**Foreign Keys**:
- `loan_id` → `loans(id)` ON DELETE CASCADE

**Indexes**: `idx_loan_balances_loan_id`, `idx_loan_balances_year_month` (year, month)

### loan_payments

Payment-based tracking for loans and mortgages.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique payment identifier |
| loan_id | INTEGER NOT NULL | Foreign key to loans table |
| amount | REAL NOT NULL | Payment amount (CHECK > 0) |
| payment_date | TEXT NOT NULL | Date of payment (YYYY-MM-DD) |
| notes | TEXT | Optional notes |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Indexes**:
- `idx_loan_payments_loan_id` (loan_id)
- `idx_loan_payments_payment_date` (payment_date)

**Foreign Keys**:
- `loan_id` → `loans(id)` ON DELETE CASCADE

### investments

Investment account tracking (TFSA, RRSP, RESP).

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique investment identifier |
| name | TEXT NOT NULL | Investment name |
| type | TEXT NOT NULL | 'TFSA', 'RRSP' or 'RESP' (CHECK) |
| initial_value | REAL NOT NULL | Initial investment amount (CHECK >= 0) |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Indexes**: `idx_investments_type` (type)

### investment_values

Monthly investment value snapshots.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique value entry identifier |
| investment_id | INTEGER NOT NULL | Foreign key to investments table |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (1-12) |
| value | REAL NOT NULL | Investment value at end of month (CHECK >= 0) |
| source | TEXT NOT NULL | `manual` (default; entered or edited by hand) or `bank` (from a linked bank account's balance, updated after each sync until the month ends; spec 4.1b). Migration `investment_values_source_v1` |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Constraints**:
- UNIQUE(investment_id, year, month)

**Foreign Keys**:
- `investment_id` → `investments(id)` ON DELETE CASCADE

**Indexes**: `idx_investment_values_investment_id`, `idx_investment_values_year_month` (year, month)

### investment_contributions

Money put into an investment (spec 3.3), such as an RESP or RRSP contribution: entered by hand in the investment's view, or recorded from a bank transfer in the Import Inbox (`plaid_contribution_links`). Never spending, and it doesn't change the investment's value.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| investment_id | INTEGER NOT NULL | Foreign key to investments |
| date | TEXT NOT NULL | YYYY-MM-DD (the bank's posted date for one recorded from a transfer) |
| amount | REAL NOT NULL | Amount (CHECK > 0) |
| notes | TEXT | Optional; `Bank: <description>` when recorded from a transfer |
| created_at | TEXT NOT NULL | Creation timestamp |

**Foreign Keys**:
- `investment_id` → `investments(id)` ON DELETE CASCADE

**Indexes**: `idx_investment_contributions_investment_date` (investment_id, date)

Deleting a contribution (or its investment, which cascades) returns the transfer it was recorded from to the Import Inbox (trigger `plaid_transactions_unlink_on_contribution_delete`).

### budgets

Monthly budget limits per category.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique budget identifier |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (CHECK 1-12) |
| category | TEXT NOT NULL | Any budgetable category (all expense categories except `Tax - *`; validated in code via `BUDGETABLE_CATEGORIES`) |
| "limit" | REAL NOT NULL | Budget limit amount (CHECK > 0). Quoted identifier — `limit` is an SQL keyword |
| created_at | TEXT NOT NULL | Creation timestamp |
| updated_at | TEXT NOT NULL | Last update timestamp (also set by trigger `update_budgets_timestamp`) |

**Constraints**:
- UNIQUE(year, month, category)

**Indexes**: `idx_budgets_period` (year, month), `idx_budgets_category` (category)

### budget_allocations

Planned monthly savings/investment amounts (RRSP, TFSA, emergency fund, any named goal). Plan only: allocations are not expenses and are never counted as spending.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique allocation identifier |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (CHECK 1-12) |
| name | TEXT NOT NULL | Allocation name, unique within the month |
| amount | REAL NOT NULL | Planned amount (CHECK > 0) |
| investment_id | INTEGER | Optional link to an `investments` account |
| created_at | TEXT NOT NULL | Creation timestamp |
| updated_at | TEXT NOT NULL | Last update timestamp (also set by trigger `update_budget_allocations_timestamp`) |

**Constraints**:
- UNIQUE(year, month, name)

**Foreign Keys**:
- `investment_id` → `investments(id)` ON DELETE SET NULL

**Indexes**: `idx_budget_allocations_period` (year, month)

A month with no rows shows the previous month's allocations as unsaved (carried-forward) rows, the same way `budgets` behaves; they are stored when the user changes one or copies the month.

## Medical & Tax Tables

### people

Family member records for medical expense tracking.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique person identifier |
| name | TEXT NOT NULL UNIQUE | Person's name |
| date_of_birth | TEXT | Optional date of birth |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

### expense_people

Junction table linking expenses to people with allocation amounts.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique allocation identifier |
| expense_id | INTEGER NOT NULL | Foreign key to expenses table |
| person_id | INTEGER NOT NULL | Foreign key to people table |
| amount | DECIMAL(10,2) NOT NULL | Out-of-pocket amount allocated to this person |
| original_amount | REAL DEFAULT NULL | Original cost allocation for insurance tracking |
| created_at | TEXT | Creation timestamp |

**Constraints**:
- UNIQUE(expense_id, person_id)

**Foreign Keys**:
- `expense_id` → `expenses(id)` ON DELETE CASCADE
- `person_id` → `people(id)` ON DELETE CASCADE

**Indexes**: `idx_expense_people_expense` (expense_id), `idx_expense_people_person` (person_id)

### expense_invoices

Invoice PDF attachments with optional person linking.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique invoice identifier |
| expense_id | INTEGER NOT NULL | Foreign key to expenses table |
| person_id | INTEGER | Optional foreign key to people table |
| filename | TEXT NOT NULL | Stored filename |
| original_filename | TEXT NOT NULL | Original upload filename |
| file_path | TEXT NOT NULL | Full path to file |
| file_size | INTEGER NOT NULL | File size in bytes |
| mime_type | TEXT NOT NULL DEFAULT 'application/pdf' | File MIME type |
| upload_date | DATETIME DEFAULT CURRENT_TIMESTAMP | When invoice was uploaded |

**Indexes**:
- `idx_expense_invoices_expense_id` (expense_id)
- `idx_expense_invoices_upload_date` (upload_date)

**Foreign Keys**:
- `expense_id` → `expenses(id)` ON DELETE CASCADE
- `person_id` → `people(id)` ON DELETE SET NULL

## Payment Method Tables

### payment_methods

Configurable payment methods with credit card support.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique payment method identifier |
| type | TEXT NOT NULL | 'cash', 'cheque', 'debit', 'credit_card' (CHECK) |
| display_name | TEXT NOT NULL UNIQUE | Short name shown in dropdowns |
| full_name | TEXT | Full descriptive name |
| account_details | TEXT | Optional account details |
| credit_limit | REAL | Credit limit (credit cards only; CHECK NULL or > 0) |
| current_balance | REAL DEFAULT 0 | Unused: card balances are computed from expenses and payments (kept for old databases; CHECK >= 0) |
| payment_due_day | INTEGER | Day of month payment is due (CHECK NULL or 1-31) |
| billing_cycle_start | INTEGER | Day billing cycle starts (CHECK NULL or 1-31) |
| billing_cycle_end | INTEGER | Day billing cycle ends (CHECK NULL or 1-31) |
| billing_cycle_day | INTEGER | Day billing cycle/statement closes (CHECK NULL or 1-31) |
| is_active | INTEGER DEFAULT 1 | 1 = active, 0 = inactive |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Seed data**: `Cash` (cash), `Debit` (debit), `Cheque` (cheque), `Credit Card` (credit_card) are inserted with `INSERT OR IGNORE` on every initialization (`SEED_PAYMENT_METHODS` in `schema.js`).

**Indexes**: `idx_payment_methods_type`, `idx_payment_methods_display_name`, `idx_payment_methods_is_active`

### credit_card_payments

Credit card payment history.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique payment identifier |
| payment_method_id | INTEGER NOT NULL | Foreign key to payment_methods |
| amount | REAL NOT NULL | Payment amount (CHECK > 0) |
| payment_date | TEXT NOT NULL | Date of payment |
| notes | TEXT | Optional notes |
| created_at | TEXT | Creation timestamp |

**Foreign Keys**:
- `payment_method_id` → `payment_methods(id)` ON DELETE CASCADE

**Indexes**: `idx_cc_payments_method_id`, `idx_cc_payments_date` (payment_date)

### credit_card_statements

Credit card statement file uploads.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique statement identifier |
| payment_method_id | INTEGER NOT NULL | Foreign key to payment_methods |
| statement_date | TEXT NOT NULL | Statement date |
| statement_period_start | TEXT NOT NULL | Period start date |
| statement_period_end | TEXT NOT NULL | Period end date |
| filename | TEXT NOT NULL | Stored filename |
| original_filename | TEXT NOT NULL | Original upload filename |
| file_path | TEXT NOT NULL | Path to file |
| file_size | INTEGER NOT NULL | File size in bytes |
| mime_type | TEXT NOT NULL DEFAULT 'application/pdf' | MIME type |
| created_at | TEXT | Creation timestamp |

**Foreign Keys**:
- `payment_method_id` → `payment_methods(id)` ON DELETE CASCADE

**Indexes**: `idx_cc_statements_method_id`, `idx_cc_statements_date` (statement_date)

### credit_card_billing_cycles

Billing cycle history with statement balances.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique billing cycle identifier |
| payment_method_id | INTEGER NOT NULL | Foreign key to payment_methods |
| cycle_start_date | TEXT NOT NULL | Billing cycle start date |
| cycle_end_date | TEXT NOT NULL | Billing cycle end date |
| actual_statement_balance | REAL NOT NULL | User-entered statement balance (CHECK >= 0) |
| calculated_statement_balance | REAL NOT NULL | System-calculated statement balance (CHECK >= 0) |
| minimum_payment | REAL | Optional minimum payment amount (CHECK >= 0 or NULL) |
| notes | TEXT | Optional notes |
| statement_pdf_path | TEXT | Optional path to attached PDF statement |
| is_user_entered | INTEGER DEFAULT 0 | 0 = auto-generated, 1 = user-entered |
| reviewed_at | TEXT DEFAULT NULL | Timestamp when auto-generated cycle was acknowledged |
| effective_balance | REAL DEFAULT NULL | Effective balance override for manual adjustments |
| balance_type | TEXT DEFAULT 'calculated' | NULL, 'actual' or 'calculated' (CHECK) |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp (also set by trigger `update_billing_cycles_timestamp`) |

**Constraints**:
- UNIQUE(payment_method_id, cycle_end_date)

**Foreign Keys**:
- `payment_method_id` → `payment_methods(id)` ON DELETE CASCADE

**Indexes**: `idx_billing_cycles_payment_method`, `idx_billing_cycles_cycle_end` (cycle_end_date), `idx_billing_cycles_pm_cycle_end` (payment_method_id, cycle_end_date)

## Plaid Tables

Optional bank import ([Plaid Bank Import](features/PLAID_INTEGRATION.md)). `plaid_items`, `plaid_accounts` and `plaid_transactions` have `AFTER UPDATE` triggers that set `updated_at`.

### plaid_items

One row per bank login connected through Plaid.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| item_id | TEXT NOT NULL UNIQUE | Plaid item id |
| institution_name | TEXT | Bank name from Plaid Link |
| access_token_enc | TEXT NOT NULL | Plaid access token, AES-256-GCM encrypted with `PLAID_TOKEN_KEY` (`v1:iv:tag:ciphertext`) |
| sync_cursor | TEXT | `/transactions/sync` cursor; advanced only after a full sync is stored |
| environment | TEXT NOT NULL | 'sandbox' or 'production' (CHECK) |
| last_synced_at | TEXT | Last successful sync (UTC) |
| last_error | TEXT | Last Plaid error code, cleared by the next successful sync |
| bank_updated_at | TEXT | When Plaid last fetched new data from the bank (ISO 8601, from `/item/get`); over 12 hours ago (without an error) = "Not updating" |
| bank_update_failed_at | TEXT | Plaid's last failed fetch from the bank |
| institution_status | TEXT | Plaid's rating of the bank's transaction updates (`HEALTHY`, `DEGRADED`, `DOWN`), from `/institutions/get_by_id` |
| institution_status_since | TEXT | When that rating last changed |
| created_at, updated_at | TEXT NOT NULL | Timestamps |

### plaid_accounts

Bank accounts under an item, the payment method their transactions are imported as, or (investment accounts) the investment whose balance they show. A payment method imported from bank files only (a bank Plaid can't connect, spec 2.9) has a stand-in account with `source = 'file'` and no item.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_item_id | INTEGER | Foreign key to plaid_items (ON DELETE CASCADE). NULL only for `source = 'file'` (CHECK); nullable since migration `plaid_accounts_file_source_v1` |
| account_id | TEXT NOT NULL UNIQUE | Plaid account id; `file:pm:<payment method id>` for a file account |
| name, mask, type, subtype | TEXT | Account details from Plaid. A file account takes the payment method's name, the last four digits of the card number in its first file as `mask`, and `type` `credit` |
| source | TEXT NOT NULL | `plaid` (default) or `file`. A file account is created by the first file import into a payment method no Plaid account imports into, and its rows move to the Plaid account (and it is deleted) when a Plaid account is mapped to that payment method |
| payment_method_id | INTEGER | Payment method for imported expenses; NULL = don't import (ON DELETE SET NULL) |
| investment_id | INTEGER | Investment an `investment` account is linked to, so its balance shows next to it; NULL = not linked (ON DELETE SET NULL). Added by migration `plaid_accounts_investment_v1`. An account has at most one of `payment_method_id` and `investment_id` (the service clears the other when one is set); several accounts can share one investment |
| show_balance | INTEGER NOT NULL | 1 = a `depository` account, or an `investment` account no investment is linked to (a savings or brokerage account), with no payment method, shows its balance on the Financial Overview and counts toward net worth; nothing is imported from it. CHECK 0 or 1, default 0. Added by migration `plaid_accounts_show_balance_v1`. Mapping the account to a payment method or linking it to an investment resets it to 0 |
| current_balance, available_balance, credit_limit | REAL | Balances as received on the last sync (NULL until then or when the bank doesn't send them). For a credit card, `current_balance` is what's owed; `credit_limit − available_balance` also counts pending charges |
| balance_currency | TEXT | Currency of the balances |
| balance_as_of | TEXT | When the balances were received (ISO 8601) |
| created_at, updated_at | TEXT NOT NULL | Timestamps |

**Indexes**: `idx_plaid_accounts_item` (plaid_item_id)

### plaid_transactions

Posted bank transactions staged for review in the Import Inbox.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| transaction_id | TEXT NOT NULL UNIQUE | Plaid transaction id (makes re-syncs idempotent). Rows imported from a bank CSV use `file:<hash>` (stable across re-imports) until a matching Plaid transaction takes them over |
| plaid_account_id | INTEGER | Foreign key to plaid_accounts (ON DELETE SET NULL, so added/matched links survive a disconnect) |
| amount | REAL NOT NULL | Plaid amount: positive = money out, negative = refund/credit |
| iso_currency_code | TEXT | Currency code |
| date | TEXT NOT NULL | Posted date (YYYY-MM-DD) |
| authorized_date | TEXT | Purchase date when Plaid provides it |
| name, merchant_name | TEXT | Raw bank description and Plaid's cleaned merchant name |
| status | TEXT NOT NULL DEFAULT 'new' | 'new', 'added', 'matched' or 'ignored' (CHECK) |
| expense_id | INTEGER | Linked expense for 'added'/'matched' (ON DELETE SET NULL) |
| pending | INTEGER NOT NULL DEFAULT 0 | 1 while the transaction is pending at the bank |
| pending_transaction_id | TEXT | For a settled transaction, Plaid's id of its pending version |
| removed_at | TEXT | Set when the bank dropped a pending row that was added/matched (kept for review: cancelled hold or settled under a new reference) |
| pfc_primary, pfc_detailed, pfc_confidence | TEXT | Plaid's personal finance category (e.g. `LOAN_PAYMENTS` / `LOAN_PAYMENTS_CREDIT_CARD_PAYMENT`) and its confidence level. NULL for rows staged before it was stored and for rows from a bank file until Plaid takes them over; a sync without it keeps the stored value |
| merchant_entity_id, logo_url, website, original_description, payment_channel | TEXT | Other fields Plaid sends, kept for later use (merchant rules, logos, refunds): Plaid's merchant id, logo and website, the bank's original description (requested with `include_original_description`) and the channel (`online`, `in store`, `other`). NULL for rows staged before `plaid_capture_v1` and for rows from a bank file; a sync without them keeps the stored values |
| review_bucket | TEXT NOT NULL DEFAULT 'spending' | Inbox tab of a row: `'spending'` (To review) or `'not_expense'` (Not expenses: card payments, and transfers out of a bank account other than e-Transfers, see `utils/plaidClassification` `bucketFor`). Recomputed on every sync, file import and account mapping change while the row is `'new'`, unless `bucket_overridden` |
| bucket_overridden | INTEGER NOT NULL DEFAULT 0 | 1 when the user moved the row between tabs; later syncs keep its bucket |
| created_at, updated_at | TEXT NOT NULL | Timestamps |

**Indexes**: `idx_plaid_transactions_status_date` (status, date), `idx_plaid_transactions_account` (plaid_account_id), `idx_plaid_transactions_expense` (UNIQUE on expense_id WHERE expense_id IS NOT NULL: one bank transaction per expense), and `idx_plaid_transactions_merchant_entity` (merchant_entity_id; created for both fresh and migrated databases).

Sync only modifies or deletes rows whose status is still 'new', except pending ones: a settled transaction replaces its pending row in place (keeping status and links), and a linked pending row the bank drops gets `removed_at` instead of being deleted. Deleting a linked expense puts its row back to 'new' (trigger `plaid_transactions_unlink_on_expense_delete`).

### plaid_fixed_expense_links

A bank transaction confirming a planned fixed expense (Import Inbox → Match → Confirm). The transaction's status is `matched` with `expense_id` NULL.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL UNIQUE | Foreign key to plaid_transactions (ON DELETE CASCADE) |
| fixed_expense_id | INTEGER NOT NULL UNIQUE | Foreign key to fixed_expenses (ON DELETE CASCADE); one confirmation per fixed expense |
| landed_date | TEXT NOT NULL | Date the payment actually landed (the transaction's posted date) |
| planned_amount | REAL | Fixed expense amount before confirming (it is updated to the bank amount when they differed) |
| created_at | TEXT NOT NULL | Timestamp |
| loan_payment_id | INTEGER | For a fixed expense linked to a loan: the loan payment this bank payment is (foreign key to loan_payments, ON DELETE SET NULL, so deleting the payment leaves the confirmation); NULL = none. At most one confirmation per payment (partial unique index `idx_plaid_fixed_expense_links_loan_payment` on non-NULL values). Added by migration `plaid_fixed_expense_links_loan_payment_v1`, which also linked earlier confirmations to the one loan payment of their month where there was exactly one |

Deleting a confirmed fixed expense puts its transaction back to `'new'` (trigger `plaid_transactions_unlink_on_fixed_expense_delete`) and removes the link (cascade).

### plaid_income_links

A bank deposit confirming an expected income source (Import Inbox → Match → Confirm, transaction status `matched`) or creating one (Add income, status `added`). `expense_id` stays NULL.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL UNIQUE | Foreign key to plaid_transactions (ON DELETE CASCADE) |
| income_source_id | INTEGER NOT NULL UNIQUE | Foreign key to income_sources (ON DELETE CASCADE); one deposit per income source |
| landed_date | TEXT NOT NULL | Date the deposit landed (the transaction's posted date) |
| planned_amount | REAL | Income amount before confirming (updated to the deposit amount unless declined); NULL for Add income |
| created_at | TEXT NOT NULL | Timestamp |

Deleting an income source puts its deposit back to `'new'` (trigger `plaid_transactions_unlink_on_income_source_delete`) and removes the link (cascade). Earlier links also teach the inbox which income source a bank description belongs to.

### plaid_card_payment_links

A bank transaction that is one side of a credit card payment (Import Inbox → Record payment / Link to card payment): the **credit on the card** (`side = 'card'`) or the **debit that paid it** (`side = 'funding'`). Both link to the same `credit_card_payments` row. The transaction's status is `matched` with `expense_id` NULL.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL UNIQUE | Foreign key to plaid_transactions (ON DELETE CASCADE) |
| credit_card_payment_id | INTEGER NOT NULL | Foreign key to credit_card_payments (ON DELETE CASCADE); not unique, because the card row and the paying row share one payment |
| side | TEXT NOT NULL | `'card'` or `'funding'` (CHECK) |
| created_at | TEXT NOT NULL | Timestamp |

**Constraints**: `UNIQUE (credit_card_payment_id, side)`: at most one card row and one paying row per payment (its index also serves lookups by payment).

Deleting the payment, or the card it is on (which cascades its payments), puts **both** bank rows back to `'new'` (trigger `plaid_transactions_unlink_on_card_payment_delete`) and removes the links (cascade). Deleting a bank row only removes its link; the payment stays.

### plaid_contribution_links

The bank transfer an investment contribution was recorded from (Import Inbox → Record contribution, spec 3.3). The transaction's status is `matched` with `expense_id` NULL.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL UNIQUE | Foreign key to plaid_transactions (ON DELETE CASCADE) |
| investment_contribution_id | INTEGER NOT NULL UNIQUE | Foreign key to investment_contributions (ON DELETE CASCADE) |
| created_at | TEXT NOT NULL | Timestamp |

Deleting the contribution, or its investment, puts the bank row back to `'new'` (trigger `plaid_transactions_unlink_on_contribution_delete`) and removes the link (cascade). Deleting the bank row only removes its link; the contribution stays.

### plaid_loan_balance_links

A lender's deposit (a line-of-credit draw, spec 3.10) that explains a manual loan balance entry (Import Inbox → Link to loan balance). The typed balance is never changed. The transaction's status is `matched` with `expense_id` NULL.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL UNIQUE | Foreign key to plaid_transactions (ON DELETE CASCADE): a deposit explains one entry |
| loan_balance_id | INTEGER NOT NULL | Foreign key to loan_balances (ON DELETE CASCADE): several deposits may explain one entry |
| created_at | TEXT NOT NULL | Timestamp |

**Indexes**: `idx_plaid_loan_balance_links_balance` (loan_balance_id)

Deleting the balance entry, or its loan (which cascades its entries), puts the deposits back to `'new'` (trigger `plaid_transactions_unlink_on_loan_balance_delete`) and removes the links (cascade). Editing the entry keeps its id, so its links stay. Deleting the bank row only removes its link; the balance entry stays.

### plaid_insurance_links

An insurer's bank deposit applied to medical insurance claims (Import Inbox → Apply to insurance). One deposit can pay several claims, and a claim can be paid by several deposits. The deposit's status is `matched` with `expense_id` NULL. A claim's out-of-pocket is its original cost minus everything reimbursed (by the bank, plus what was reimbursed outside the bank when it was already Paid before its first deposit).

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL | Foreign key to plaid_transactions (ON DELETE CASCADE): the deposit |
| expense_id | INTEGER NOT NULL | Foreign key to expenses (ON DELETE CASCADE): the claim (indexed) |
| amount | REAL NOT NULL | What this deposit reimbursed on this claim (CHECK > 0) |
| previous_amount | REAL NOT NULL | The claim's out-of-pocket before the bank |
| previous_status | TEXT | Its claim status before the bank |
| previous_people | TEXT | JSON `[{ personId, amount }]`: each person's out-of-pocket before the bank |
| outside_bank | REAL | What was reimbursed outside the bank before the first deposit, decided when it was applied (a claim marked Paid by hand: 0 when the deposit is the payout, original − out-of-pocket when it is a second plan's co-pay). NULL on older links (derived as before) |
| created_at | TEXT NOT NULL | Timestamp |

**Constraints**: `UNIQUE (plaid_transaction_id, expense_id)`.

The **earliest** remaining link of a claim holds its before-the-bank snapshot: undoing that deposit hands the snapshot to the next link, and undoing the last one restores the claim (out-of-pocket, status, people) exactly. Deleting a claim removes its links (cascade); its deposit returns to `'new'` only when no other claim is linked to it (trigger `plaid_transactions_unlink_on_insurance_claim_delete`). Earlier links also teach the inbox which bank descriptions are insurance payouts.

### plaid_reimbursement_links

A bank row that paid part of an expense back (Import Inbox → Apply to an expense): a **refund** credit on the card the expense was bought with (`kind = 'refund'`, also recorded as a payment on the card) or a **deposit** from a person or business into a bank account (`kind = 'deposit'`). One deposit can repay several expenses, and an expense can be repaid by several rows. The bank row's status is `matched` with `expense_id` NULL. Insurance claims use `plaid_insurance_links` instead.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier |
| plaid_transaction_id | INTEGER NOT NULL | Foreign key to plaid_transactions (ON DELETE CASCADE): the refund or deposit |
| expense_id | INTEGER NOT NULL | Foreign key to expenses (ON DELETE CASCADE): the expense it repaid (indexed) |
| kind | TEXT NOT NULL | `'refund'` or `'deposit'` (CHECK) |
| amount | REAL NOT NULL | What this row repaid on this expense (CHECK > 0) |
| applied_amount | REAL NOT NULL | How much it lowered the expense's out-of-pocket (CHECK >= 0): equal to `amount`, or 0 when the reimbursement had already been entered by hand |
| previous_original_cost | REAL | The expense's original cost before the first bank row (copied onto later links); NULL when it had none |
| previous_amount | REAL NOT NULL | The expense's out-of-pocket before this row (for reference) |
| credit_card_payment_id | INTEGER | Foreign key to credit_card_payments (ON DELETE CASCADE): the payment a refund recorded on the card; NULL for a deposit (indexed) |
| created_at | TEXT NOT NULL | Timestamp |

**Constraints**: `UNIQUE (plaid_transaction_id, expense_id)`.

Undoing a link adds `applied_amount` back to the expense's amount, and restores `original_cost` to `previous_original_cost` when no other bank row still reimburses it. Deleting a refund's card payment does the same and returns the refund to `'new'` (trigger `plaid_reimbursement_undo_on_payment_delete`). Deleting the expense removes the card payment its refund created and returns a deposit once it repays no other expense (trigger `plaid_reimbursement_unlink_on_expense_delete`). Earlier deposit links also teach the inbox which expense a bank description repays.

### plaid_split_links

The other expenses of a bank **charge entered as several expenses** (Import Inbox → Match several expenses, or Edit Expense → Add another expense to this charge; spec 3.9). The bank row's `plaid_transactions.expense_id` is its first expense (the *primary*, the largest when matched) and keeps working everywhere it is read; every further expense is a row here. The bank row's status is `added` or `matched`, and it is only ever a settled charge.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique identifier (the order parts were added: the first one takes over when the primary goes) |
| plaid_transaction_id | INTEGER NOT NULL | Foreign key to plaid_transactions (ON DELETE CASCADE): the bank charge (indexed) |
| expense_id | INTEGER NOT NULL UNIQUE | Foreign key to expenses (ON DELETE CASCADE): the part. An expense is a part of at most one bank row |
| created_at | TEXT NOT NULL | Timestamp |

An expense is a bank row's primary **or** a part of its split, never both: triggers `plaid_split_links_part_not_primary`, `plaid_transactions_primary_not_part_insert` and `plaid_transactions_primary_not_part_update` abort the write with a `UNIQUE constraint failed` message (callers answer 409). The charged amounts (`COALESCE(original_cost, amount)`) of the primary and the parts add up to at most the bank amount; the service enforces it. Deleting the primary expense promotes the first remaining part (the row stays linked) and the bank row only returns to `'new'` when the last expense is deleted (trigger `plaid_transactions_unlink_on_expense_delete`, replaced by migration `plaid_transactions_split_links_v1`). Deleting a part, or the bank row, removes the link by cascade.

## Authentication Tables

### users

User accounts for optional authentication (Password_Gate).

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique user identifier |
| username | TEXT NOT NULL UNIQUE | Username (default: "admin") |
| password_hash | TEXT DEFAULT '' | bcrypt password hash (empty = Open_Mode) |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Indexes**: `idx_users_username` (username)

**Notes**:
- A default "admin" user with an empty password hash is created on first startup — by migration `auth_infrastructure_v1` (`INSERT OR IGNORE`) and by `authService.initializeDefaultUser()`, which `server.js` calls on every startup and `backupService` calls after a restore
- When `password_hash` is empty, the application operates in Open_Mode (no authentication required)
- When `password_hash` is non-empty, the application operates in Password_Gate mode (JWT authentication required)

## Utility Tables

### place_names

Place name standardization mapping.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique mapping identifier |
| original_name | TEXT NOT NULL UNIQUE | Original place name as entered |
| standardized_name | TEXT NOT NULL | Standardized/canonical name |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

### reminders

Monthly data reminder tracking.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique reminder identifier |
| year | INTEGER NOT NULL | Year |
| month | INTEGER NOT NULL | Month (1-12) |
| type | TEXT NOT NULL | 'investment_values' or 'loan_balances' (CHECK) |
| dismissed | INTEGER DEFAULT 0 | 0 or 1 |
| created_at | TEXT | Creation timestamp |
| updated_at | TEXT | Last update timestamp |

**Constraints**:
- UNIQUE(year, month, type)

### dismissed_anomalies

Persisted anomaly dismissals for analytics. Supports two actions: simple dismiss and mark-as-expected (which also creates a suppression rule).

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY AUTOINCREMENT | Unique dismissal identifier |
| expense_id | INTEGER | ID of the dismissed expense (FK → expenses). NULL for category-level anomalies (e.g. `Category_Spending_Spike`) |
| anomaly_type | TEXT | Anomaly type/classification supplied by the caller (e.g. `amount`, `new_merchant`, `daily_total`, `Category_Spending_Spike`) |
| action | TEXT DEFAULT 'dismiss' | Action taken: 'dismiss' or 'mark_as_expected' |
| dismissed_at | TEXT DEFAULT CURRENT_TIMESTAMP | When the anomaly was dismissed |

**Constraints**:
- UNIQUE(expense_id, anomaly_type)
- CHECK(action IN ('dismiss', 'mark_as_expected'))
- FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE

**Indexes**:
- `idx_dismissed_anomalies_expense_id` on expense_id
- `idx_dismissed_anomalies_anomaly_type` on anomaly_type (created for both fresh and migrated databases)

### anomaly_suppression_rules

Pattern-level suppression rules for adaptive anomaly detection. Created when user marks an anomaly as "expected" — prevents similar anomalies from being flagged in the future.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY AUTOINCREMENT | Unique rule identifier |
| rule_type | TEXT NOT NULL | Rule type: 'merchant_amount', 'merchant_category', or 'specific_date' |
| merchant_name | TEXT | Merchant name for merchant-based rules |
| category | TEXT | Category for merchant_category rules |
| amount_min | REAL | Minimum amount for merchant_amount rules |
| amount_max | REAL | Maximum amount for merchant_amount rules |
| specific_date | TEXT | Date for specific_date rules |
| created_at | TEXT DEFAULT CURRENT_TIMESTAMP | When the rule was created |

**Constraints**:
- CHECK(rule_type IN ('merchant_amount', 'merchant_category', 'specific_date'))

**Indexes**:
- idx_suppression_rules_type on rule_type
- idx_suppression_rules_merchant on merchant_name

### activity_logs

Comprehensive event tracking for all data changes.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique activity log identifier |
| event_type | TEXT NOT NULL | Event name (e.g. `expense_added`, `loan_updated`, `backup_created`) |
| entity_type | TEXT NOT NULL | Type of entity (see below) |
| entity_id | INTEGER | ID of the affected entity (nullable) |
| user_action | TEXT NOT NULL | Human-readable description of the action |
| metadata | TEXT | JSON string with entity-specific details |
| timestamp | TEXT NOT NULL DEFAULT (datetime('now')) | When the event occurred |
| created_at | TEXT | Creation timestamp |

**Indexes**:
- `idx_activity_logs_timestamp` (timestamp DESC)
- `idx_activity_logs_entity` (entity_type, entity_id)

**Retention**: Automatically cleaned up based on configurable retention settings (default: 90 days / 1000 events, managed via Settings → General)

**Entity Types in use** (not constrained by the schema):
- expense, fixed_expense, income_source, loan, loan_balance, loan_payment, mortgage_payment, investment, investment_value, budget, payment_method, credit_card_payment, credit_card_statement, billing_cycle, invoice, person, settings, auth, anomaly, suppression_rule, system (backups, version upgrades, scheduler)

### settings

Key-value store for application settings (e.g., retention policy configuration, JWT secret).

| Field | Type | Description |
|-------|------|-------------|
| key | TEXT PRIMARY KEY | Setting identifier (`activity_log_max_age_days`, `activity_log_max_count`, `business_timezone`, `last_known_version`, `auth_revoked_refresh_tokens`, Plaid: `plaid_client_id`, `plaid_secret_enc`, `plaid_environment`, `plaid_production_items_created`, `plaid_retention_months`, `plaid_capture_backfill_done`, `plaid_posted_date_backfill_done`, Notifications: `notifications_enabled`, `notifications_notifiarr_key_enc`, `notifications_channel_id`, `notifications_ping_user_id`, `notifications_events`, `notifications_state`) |
| value | TEXT NOT NULL | Setting value (stored as text, parsed by service layer). `plaid_secret_enc` is AES-256-GCM encrypted with the key in `<CONFIG_DIR>/secrets/plaid.key` (or `PLAID_TOKEN_KEY`); an empty string means "not set". `notifications_notifiarr_key_enc` is encrypted the same way. `notifications_events` is a JSON array of enabled event keys; `notifications_state` a JSON map of the last notified state per bank (`plaid:<id>`) and for the backup (see [Discord Notifications](features/NOTIFICATIONS.md)) |
| updated_at | TEXT | Last update timestamp |

### schema_migrations

Migration tracking for database schema changes.

| Field | Type | Description |
|-------|------|-------------|
| id | INTEGER PRIMARY KEY | Unique migration identifier |
| migration_name | TEXT NOT NULL UNIQUE | Name of the migration |
| applied_at | TEXT DEFAULT CURRENT_TIMESTAMP | When the migration was applied |

Current entries written by `runMigrations()`: `consolidated_schema_v1`, `auth_infrastructure_v1`, `dismissed_anomalies_nullable_expense_id_v1`, `performance_compound_indexes_v1`, `analytics_hub_revamp_v1`, `fixed_expenses_payment_method_id_backfill_v1`, `plaid_transactions_pending_v1`, `plaid_account_balances_v1`, `plaid_item_freshness_v1`, `plaid_transactions_pfc_v1`, `plaid_capture_v1`, `plaid_accounts_investment_v1`, `plaid_transactions_split_links_v1`, `plaid_fixed_expense_links_loan_payment_v1`, `investment_values_source_v1`, `plaid_accounts_file_source_v1`, `plaid_accounts_show_balance_v1`. See [Database Migrations](DATABASE_MIGRATIONS.md).

## Relationships

### One-to-Many Relationships

- `payment_methods` → `expenses` (via payment_method_id)
- `payment_methods` → `fixed_expenses` (via payment_method_id)
- `payment_methods` → `credit_card_payments`
- `payment_methods` → `credit_card_statements`
- `payment_methods` → `credit_card_billing_cycles`
- `loans` → `loan_balances`
- `loans` → `loan_payments`
- `loans` → `fixed_expenses` (via linked_loan_id)
- `investments` → `investment_values`
- `investments` → `investment_contributions`
- `expenses` → `expense_invoices`
- `expenses` → `dismissed_anomalies`
- `people` → `expense_invoices` (optional, via person_id)
- `plaid_items` → `plaid_accounts` → `plaid_transactions`
- `payment_methods` → `plaid_accounts` (optional, via payment_method_id)
- `investments` → `plaid_accounts` (optional, via investment_id)
- `expenses` → `plaid_transactions` (at most one, via expense_id)
- `fixed_expenses` ↔ `plaid_transactions` (at most one each, via plaid_fixed_expense_links)
- `credit_card_payments` ↔ `plaid_transactions` (at most one card row and one paying row per payment, via plaid_card_payment_links)

### Many-to-Many Relationships

- `expenses` ↔ `people` (via expense_people junction table)

## Indexes

All indexes are listed per table above. `schema.js` (`INDEX_STATEMENTS`) creates 51 indexes on every initialization (production and test). Migrations add the following on production databases only (test databases do not run migrations):

- `performance_compound_indexes_v1`: `idx_expenses_date_type`, `idx_expenses_date_method`, `idx_expenses_week`, `idx_expenses_place_type`, `idx_expenses_date_place`. It also issues `CREATE INDEX IF NOT EXISTS idx_activity_logs_timestamp ON activity_logs(timestamp)`, which is a no-op because `schema.js` already created an index with that name (on `timestamp DESC`).
- `dismissed_anomalies_nullable_expense_id_v1`: `idx_dismissed_anomalies_anomaly_type`

## Triggers

| Trigger | Table | Behaviour |
|---------|-------|-----------|
| `update_budgets_timestamp` | budgets | AFTER UPDATE: sets `updated_at = CURRENT_TIMESTAMP` |
| `update_budget_allocations_timestamp` | budget_allocations | AFTER UPDATE: sets `updated_at = CURRENT_TIMESTAMP` |
| `update_billing_cycles_timestamp` | credit_card_billing_cycles | AFTER UPDATE: sets `updated_at = CURRENT_TIMESTAMP` |
| `update_plaid_items_timestamp` | plaid_items | AFTER UPDATE: sets `updated_at = CURRENT_TIMESTAMP` |
| `update_plaid_accounts_timestamp` | plaid_accounts | AFTER UPDATE: sets `updated_at = CURRENT_TIMESTAMP` |
| `update_plaid_transactions_timestamp` | plaid_transactions | AFTER UPDATE: sets `updated_at = CURRENT_TIMESTAMP` |
| `plaid_transactions_unlink_on_expense_delete` | expenses | BEFORE DELETE: linked `plaid_transactions` go back to `status = 'new'`, `expense_id = NULL`, so the bank transaction returns to the Import Inbox instead of being stranded. A bank charge split across several expenses (`plaid_split_links`) keeps its link: the first remaining part becomes the row's `expense_id` (its link row is deleted) and the row only returns to the Inbox when the last expense is deleted |
| `plaid_split_links_part_not_primary` | plaid_split_links | BEFORE INSERT: aborts when the expense is already some bank row's `expense_id` |
| `plaid_transactions_primary_not_part_insert` / `_update` | plaid_transactions | BEFORE INSERT / BEFORE UPDATE OF expense_id: abort when the expense is a part of another bank row's split (a row's own part may become its primary) |
| `plaid_transactions_unlink_on_fixed_expense_delete` | fixed_expenses | BEFORE DELETE: the confirming `plaid_transactions` row goes back to `status = 'new'` (its link row is removed by cascade) |
| `plaid_transactions_unlink_on_income_source_delete` | income_sources | BEFORE DELETE: the confirming deposit goes back to `status = 'new'` (its link row is removed by cascade) |
| `plaid_transactions_unlink_on_card_payment_delete` | credit_card_payments | BEFORE DELETE: both linked bank rows (card credit and paying debit) go back to `status = 'new'` (link rows are removed by cascade). Also fires when deleting a card cascades its payments |
| `plaid_transactions_unlink_on_contribution_delete` | investment_contributions | BEFORE DELETE: the bank transfer the contribution was recorded from goes back to `status = 'new'` (Import Inbox); also fires when deleting an investment cascades its contributions |
| `plaid_transactions_unlink_on_loan_balance_delete` | loan_balances | BEFORE DELETE: the lender's deposits linked to the balance entry go back to `status = 'new'` (link rows are removed by cascade); also fires when deleting a loan cascades its entries |
| `plaid_transactions_unlink_on_insurance_claim_delete` | expenses | BEFORE DELETE: an insurer deposit linked to the claim goes back to `status = 'new'` when no other claim is linked to it (link rows are removed by cascade) |

## Foreign Key Constraints

Foreign keys are enforced (`PRAGMA foreign_keys = ON` per connection):

- **CASCADE DELETE**: Child records are deleted when parent is deleted
  - loan_balances, loan_payments (when loan deleted)
  - investment_values (when investment deleted)
  - investment_contributions (when investment deleted)
  - expense_people (when expense or person deleted)
  - expense_invoices (when expense deleted)
  - dismissed_anomalies (when expense deleted)
  - credit_card_payments, credit_card_statements, credit_card_billing_cycles (when payment method deleted)
  - plaid_accounts (when plaid item deleted)
  - plaid_fixed_expense_links (when its plaid transaction or fixed expense is deleted)
  - plaid_income_links (when its plaid transaction or income source is deleted)
  - plaid_card_payment_links (when its plaid transaction or credit card payment is deleted)
  - plaid_insurance_links (when its deposit or claim is deleted)
  - plaid_reimbursement_links (when its bank row or expense is deleted, or the card payment a refund recorded)
  - plaid_split_links (when its bank row or its expense is deleted)
  - plaid_contribution_links (when its bank row or its contribution is deleted)
  - plaid_loan_balance_links (when its bank row or its loan balance entry is deleted)

- **SET NULL**: Foreign key is set to NULL when parent is deleted
  - fixed_expenses.linked_loan_id (when loan deleted)
  - budget_allocations.investment_id (when investment deleted)
  - expense_invoices.person_id (when person deleted)
  - plaid_accounts.payment_method_id (when payment method deleted)
  - plaid_accounts.investment_id (when investment deleted)
  - plaid_transactions.plaid_account_id (when bank account deleted, e.g. on disconnect)
  - plaid_transactions.expense_id (when expense deleted)
  - plaid_fixed_expense_links.loan_payment_id (when loan payment deleted; the fixed expense stays confirmed)

- **No action (delete is rejected while referenced)**
  - expenses.payment_method_id
  - fixed_expenses.payment_method_id

## Data Integrity

### Unique Constraints

- `monthly_gross`: (year, month)
- `loan_balances`: (loan_id, year, month)
- `investment_values`: (investment_id, year, month)
- `budgets`: (year, month, category)
- `budget_allocations`: (year, month, name)
- `people`: (name)
- `expense_people`: (expense_id, person_id)
- `place_names`: (original_name)
- `reminders`: (year, month, type)
- `dismissed_anomalies`: (expense_id, anomaly_type)
- `payment_methods`: (display_name)
- `credit_card_billing_cycles`: (payment_method_id, cycle_end_date)
- `users`: (username)
- `plaid_items`: (item_id); `plaid_accounts`: (account_id); `plaid_transactions`: (transaction_id), and expense_id when not NULL; `plaid_fixed_expense_links`: (plaid_transaction_id), (fixed_expense_id); `plaid_income_links`: (plaid_transaction_id), (income_source_id); `plaid_card_payment_links`: (plaid_transaction_id), (credit_card_payment_id, side); `plaid_insurance_links`: (plaid_transaction_id, expense_id); `plaid_reimbursement_links`: (plaid_transaction_id, expense_id); `plaid_split_links`: (expense_id); `plaid_contribution_links`: (plaid_transaction_id), (investment_contribution_id); `plaid_loan_balance_links`: (plaid_transaction_id)
- `schema_migrations`: (migration_name)

### Check Constraints

- `expenses.week` between 1 and 5; `expenses.claim_status` NULL or one of 'not_claimed', 'in_progress', 'paid', 'denied'
- `income_sources.amount`, `fixed_expenses.amount` >= 0; `fixed_expenses.payment_due_day` NULL or 1-31
- `loans.initial_balance` >= 0; `loans.loan_type`, `loans.rate_type`, `loans.payment_frequency` enumerations
- `loan_balances.remaining_balance`, `loan_balances.rate` >= 0
- `loan_payments.amount` > 0
- `budgets.month` 1-12; `budgets."limit"` > 0
- `budget_allocations.month` 1-12; `budget_allocations.amount` > 0
- `investments.type` 'TFSA'/'RRSP'; `investments.initial_value`, `investment_values.value` >= 0
- `reminders.type` 'investment_values'/'loan_balances'
- `dismissed_anomalies.action` 'dismiss'/'mark_as_expected'
- `anomaly_suppression_rules.rule_type` enumeration
- `payment_methods.type` enumeration; `credit_limit` NULL or > 0; `current_balance` >= 0; `payment_due_day`, `billing_cycle_start`, `billing_cycle_end`, `billing_cycle_day` NULL or 1-31
- `credit_card_payments.amount` > 0
- `credit_card_billing_cycles.actual_statement_balance`, `calculated_statement_balance` >= 0; `minimum_payment` NULL or >= 0; `balance_type` NULL, 'actual' or 'calculated'
- `plaid_items.environment` 'sandbox'/'production'; `plaid_transactions.status` 'new'/'added'/'matched'/'ignored'; `plaid_transactions.review_bucket` 'spending'/'not_expense'

## Schema Definition

The database schema is defined declaratively in `backend/database/schema.js` as a single source of truth. It exports `TABLE_STATEMENTS`, `TRIGGER_STATEMENTS`, `INDEX_STATEMENTS`, `SEED_PAYMENT_METHODS` and the combined `ALL_STATEMENTS`. Production initialization (`initializeDatabase()` in `db.js`) and test databases (`createTestDatabase()` in `db.js`, `createIsolatedTestDb()` in `backend/test/dbIsolation.js`) all execute `ALL_STATEMENTS`, ensuring schema parity. Only production initialization then runs `runMigrations()`.

The `schema_migrations` table tracks applied migrations. Schema changes that existing databases need are added as new entries in the `MIGRATIONS` array in `backend/database/migrations.js` — see [Database Migrations](DATABASE_MIGRATIONS.md).
