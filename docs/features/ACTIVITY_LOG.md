# Activity Log Feature

## Overview

The Activity Log feature provides comprehensive event tracking across the expense tracking application. It captures user actions and system events and displays them in a human-readable format in the System modal.

## Features

### Event Tracking

The system automatically logs events for:

- **Expenses**: Create, update, delete operations
- **Fixed Expenses**: Create, update, delete operations
- **Loans**: Create, update, delete, paid-off status changes
- **Loan Payments**: Create, update, delete operations
- **Loan Balances**: Create, update, delete operations, rate changes
- **Investments**: Create, update, delete operations
- **Investment Values**: Create, update, delete operations
- **Budgets**: Create, update, delete operations
- **Payment Methods**: Create, update, deactivate, delete operations
- **Billing Cycles**: Create, update, delete operations
- **Credit Card Payments**: Record, delete operations
- **Credit Card Statements**: Upload, delete operations
- **Income Sources**: Create, update, delete, copy operations
- **People**: Create, update, delete operations
- **Invoices**: Upload, delete, person link updates
- **Mortgage Payments**: Set, update, delete operations
- **Auto-Logged Payments**: Automated payment logging from fixed expenses
- **Settings**: Retention policy updates
- **Insurance Status Changes**: When medical expense insurance status changes
- **Anomalies**: Dismissals, mark-as-expected, suppression rule deletion, event group detection
- **Authentication**: Login, failed login, logout, password set/changed/removed
- **System**: Backup creation/restoration, version upgrades, billing cycle scheduler runs/errors

### User Interface

**Location**: System (monitor icon in the header) → Activity Log tab (`ActivityLogTable` component, data via `useActivityLog` hook)

**Features**:
- Human-readable timestamps ("2 hours ago", "Yesterday at 3:45 PM")
- Configurable display limit (25, 50, 100, 200 events)
- Load More functionality for viewing older events
- Event count display ("Showing X of Y events")
- Retention policy information display

### Automatic Cleanup

**Retention Policy** (configurable):
- Default: 90 days or 1000 events (whichever is reached first)
- Scheduled cleanup runs daily at 2:00 AM
- Cleanup statistics available via API

## Technical Architecture

### Database Schema

```sql
CREATE TABLE activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  user_action TEXT NOT NULL,
  metadata TEXT,
  timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_activity_logs_timestamp ON activity_logs(timestamp DESC);
CREATE INDEX idx_activity_logs_entity ON activity_logs(entity_type, entity_id);
```

### API Endpoints

#### GET /api/activity-logs

Retrieve recent activity events with pagination.

**Query Parameters**:
- `limit` (optional, default: 50, range 1–200): Maximum number of events to return
- `offset` (optional, default: 0, non-negative): Number of events to skip

Out-of-range values return `400`.

**Response**:
```json
{
  "events": [
    {
      "id": 1234,
      "event_type": "expense_added",
      "entity_type": "expense",
      "entity_id": 567,
      "user_action": "Added expense: Groceries - $45.67",
      "metadata": {
        "amount": 45.67,
        "category": "Groceries",
        "date": "2025-01-27"
      },
      "timestamp": "2025-01-27T14:30:00.000Z"
    }
  ],
  "total": 150,
  "limit": 50,
  "offset": 0
}
```

#### GET /api/activity-logs/stats

Retrieve cleanup statistics and retention policy information.

**Response**:
```json
{
  "retentionDays": 90,
  "maxEntries": 1000,
  "currentCount": 847,
  "oldestEventTimestamp": "2024-11-15T08:22:00.000Z",
  "lastCleanupRun": "2025-01-27T02:00:00.000Z",
  "lastCleanupDeletedCount": 23
}
```

`lastCleanupRun` / `lastCleanupDeletedCount` are held in memory and reset on server restart.

#### GET/PUT /api/activity-logs/settings

Read or update the retention policy. `PUT` body: `{ "maxAgeDays": number, "maxCount": number }` (both required integers; validation errors return `400`).

### Event Types

Update events include detailed change tracking showing old → new values for modified fields. Example:
`Updated expense: Pharmacy - $45.00 (amount: $30.00 → $45.00, category: health → medical)`

| Event Type | Entity Type | Description |
|------------|-------------|-------------|
| `expense_added` | expense | New expense created |
| `expense_updated` | expense | Expense modified (shows what changed: place, amount, category, date, method, posted date) |
| `expense_deleted` | expense | Expense removed |
| `place_names_standardized` | expense | Merchant/place names standardized in bulk (includes updated count and renames) |
| `fixed_expense_added` | fixed_expense | New fixed expense created |
| `fixed_expense_updated` | fixed_expense | Fixed expense modified (shows what changed: name, amount, category, payment type, due day, loan linkage) |
| `fixed_expense_deleted` | fixed_expense | Fixed expense removed |
| `fixed_expenses_copied` | fixed_expense | Fixed expenses carried forward from previous month |
| `loan_added` | loan | New loan created (includes initial_balance, start_date) |
| `loan_updated` | loan | Loan modified (shows what changed: name, notes, rate/property value/renewal date) |
| `loan_deleted` | loan | Loan removed (includes initial_balance, start_date) |
| `loan_paid_off` | loan | Loan marked as paid off (includes paid_off_date) |
| `loan_reactivated` | loan | Loan reactivated from paid-off status |
| `loan_payment_added` | loan_payment | New loan payment recorded |
| `loan_payment_updated` | loan_payment | Loan payment modified (shows what changed: amount, date, notes) |
| `loan_payment_deleted` | loan_payment | Loan payment removed |
| `loan_balances_migrated` | loan_payment | Balance history converted to payment entries by the migration utility |
| `loan_balance_updated` | loan_balance | Loan balance created or updated (includes year, month, balance, rate) |
| `loan_balance_deleted` | loan_balance | Loan balance removed |
| `balance_override_applied` | loan_balance | Mortgage balance override applied during payment (includes override value, calculated value, mortgage name, source: 'balance_override') |
| `loan_rate_updated` | loan | Loan interest rate changed (shows previous → new rate) |
| `investment_added` | investment | New investment created (includes initial_value) |
| `investment_updated` | investment | Investment modified (shows what changed: name, type) |
| `investment_deleted` | investment | Investment removed (includes initial_value; `contributionsDeleted` and `transfersReturned` when its contributions went with it, also named in the description) |
| `investment_value_updated` | investment_value | Investment value created or updated (includes year, month, value) |
| `investment_value_deleted` | investment_value | Investment value removed |
| `investment_contribution_added` | investment_contribution | Contribution added by hand, or recorded from a bank transfer in the Import Inbox (spec 3.3; includes investmentId, investmentName, amount, date, notes, `source` `manual` or `bank`, plaidTransactionId) |
| `investment_contribution_deleted` | investment_contribution | Contribution removed (same metadata); one from the bank also logs `plaid_transaction_updated` `contribution_undone` for its transfer |
| `budget_added` | budget | New budget created |
| `budget_updated` | budget | Budget modified (shows old → new limit) |
| `budget_deleted` | budget | Budget removed |
| `budget_allocation_added` | budget | Planned savings/investment allocation created |
| `budget_allocation_updated` | budget | Allocation modified (shows old → new amount) |
| `budget_allocation_deleted` | budget | Allocation removed |
| `budgets_copied` | budget | Budgets copied from another month (button, or saving carried-forward budgets before the first edit) |
| `budget_allocations_copied` | budget | Allocations copied from another month (Plan tab, or with an income/fixed-expense copy) |
| `payment_method_added` | payment_method | New payment method created |
| `payment_method_updated` | payment_method | Payment method modified (shows what changed: name, type, credit limit, billing/due days) |
| `payment_method_activated` | payment_method | Payment method reactivated |
| `payment_method_deactivated` | payment_method | Payment method deactivated |
| `payment_method_deleted` | payment_method | Payment method deleted |
| `billing_cycle_added` | billing_cycle | Billing cycle record created (service layer) |
| `billing_cycle_created` | billing_cycle | Billing cycle created via API, includes discrepancy (logged by `billingCycleController` in addition to `billing_cycle_added`) |
| `billing_cycle_auto_generated` | billing_cycle | Billing cycle auto-generated (by the scheduler, or when billing cycle history is opened) |
| `billing_cycle_updated` | billing_cycle | Billing cycle record updated (shows what changed: statement balance, minimum payment, notes) |
| `billing_cycle_deleted` | billing_cycle | Billing cycle record deleted |
| `billing_cycle_scheduler_run` | system | Scheduler run that generated cycles or hit errors (no-op runs are not logged) |
| `billing_cycle_scheduler_error` | system | Scheduler failed for a specific card |
| `credit_card_payment_added` | credit_card_payment | Credit card payment recorded (service layer), including from the Import Inbox (Record payment; the inbox also logs `plaid_transaction_updated` for each bank row it linked) |
| `credit_card_payment_recorded` | credit_card_payment | Credit card payment recorded via API (logged by `creditCardPaymentController` in addition to `credit_card_payment_added`) |
| `credit_card_payment_deleted` | credit_card_payment | Credit card payment deleted |
| `credit_card_statement_uploaded` | credit_card_statement | Credit card statement uploaded |
| `credit_card_statement_deleted` | credit_card_statement | Credit card statement deleted |
| `income_source_added` | income_source | New income source created |
| `income_source_updated` | income_source | Income source modified (shows what changed: name, amount, category) |
| `income_source_deleted` | income_source | Income source removed |
| `income_sources_copied` | income_source | Income sources copied from previous month |
| `person_added` | person | New person created |
| `person_updated` | person | Person modified (shows what changed: name) |
| `person_deleted` | person | Person removed (includes expense count) |
| `invoice_uploaded` | invoice | Invoice PDF uploaded for expense |
| `invoice_deleted` | invoice | Invoice PDF deleted |
| `invoice_person_link_updated` | invoice | Invoice person association changed |
| `mortgage_payment_set` | mortgage_payment | Mortgage payment amount set |
| `mortgage_payment_updated` | mortgage_payment | Mortgage payment modified (shows what changed: amount, effective date) |
| `mortgage_payment_deleted` | mortgage_payment | Mortgage payment removed |
| `auto_payment_logged` | loan_payment | Payment automatically logged from fixed expense |
| `settings_updated` | settings | System settings changed (shows old → new values): retention, business timezone, backup settings |
| `insurance_status_changed` | expense | Medical expense insurance status changed |
| `anomaly_dismissed` | anomaly | Anomaly dismissed by user (includes anomaly_type, classification) |
| `anomaly_marked_expected` | anomaly | Anomaly marked as expected, suppression rule created (includes anomaly_type, classification, suppression_rule_id) |
| `suppression_rule_deleted` | suppression_rule | Anomaly suppression rule deleted (includes rule_type, merchant_name) |
| `event_group_detected` | anomaly | Life-event group detected during anomaly detection (includes event_theme, transaction_count, total_amount, date_range) |
| `auth_user_initialized` | auth | Default admin user created on startup |
| `auth_password_gate_enabled` | auth | Password set (authentication enabled) |
| `auth_password_changed` | auth | Password changed |
| `auth_password_gate_disabled` | auth | Password removed (authentication disabled) |
| `auth_login` | auth | Successful login |
| `auth_login_failed` | auth | Failed login attempt |
| `auth_logout` | auth | Logout |
| `backup_created` | system | Database backup created |
| `backup_restored` | system | Database backup restored (archive, or legacy `.db` with `legacyDatabase: true`) |
| `version_upgraded` | system | Application version upgrade detected on startup (includes old_version, new_version) |
| `plaid_item_added` | plaid_item | Bank connected through Plaid (institution name and environment only; never tokens) |
| `plaid_item_deleted` | plaid_item | Bank disconnected (institution name, count of unreviewed transactions removed) |
| `plaid_item_updated` | plaid_item | Bank reconnected through Plaid update mode after an expired login (institution name and the error it cleared) |
| `plaid_file_imported` | plaid_transaction | A bank CSV export imported into an account (Connections → Import file) or into a card with no Plaid connection (Connections → Bank files without Plaid): institution (none for a file-only card), account, file format, start date and counts added / updated / already from the bank. Not logged when nothing changed |
| `plaid_sync_completed` | plaid_transaction | One per bank per sync that brought anything (Sync now, scheduled, on opening the app, or the sync after a login): new, updated, removed and re-attached transaction counts, and changed balances of accounts that import into a payment method or are linked to an investment (e.g. "Bank sync (scheduled) Wealthsimple (Canada): Credit Card ••KL54 balance $2,269.12 → $2,333.38"; the available credit when only that moved). Metadata: `source`, `institutionName`, the counts and `balances` [{ name, mask, field, from, to }]. Syncs that brought nothing aren't logged; balances of unlinked accounts (investments not linked to an investment, loans) aren't reported |
| `plaid_transaction_updated` | plaid_transaction | An Import Inbox decision: `metadata.action` is `add`, `add_split` (**Split across categories** in the Add form: `expenseIds`, `primaryExpenseId` and the charge `total`; each expense is also `expense_added`), `match`, `match_split`, `split_added`, `split_removed`, `match_fixed`, `match_income`, `add_income`, `card_payment`, `insurance`, `insurance_undone`, `reimbursement`, `reimbursement_undone`, `contribution` (recorded as an investment contribution, with `investmentContributionId` and `investmentId`; the contribution itself is `investment_contribution_added`), `contribution_undone` (back in the Inbox because its contribution, or that contribution's investment, was deleted), `ignore`, `unignore`, `bucket` (moved to To review, or marked not an expense: `done: true`, with `bucket` and `previousBucket`), `unlink` (Unlink from bank; the expense / fixed expense / income is kept), `cancelled_keep` or `cancelled_delete`, with the bank description, amount, date and the linked expense / fixed expense / income source id (`match_fixed`: `amountUpdated`, and `loanPaymentId` and `loanPaymentCreated` when the confirmation also recorded or linked a loan payment, which is logged as `loan_payment_added` when recorded) (`match_split` / `split_added`: `expenseIds` and their `total`, `primaryExpenseId` for `match_split`, and how many expenses got a posted date; `split_removed`: the `expenseId` and how many `remaining`; no expense is changed, so there is no `expense_updated`) (`reimbursement`: `kind` `refund` or `deposit` and the expenses repaid with their amounts, plus `creditCardPaymentId` for a refund; the expenses change through `expense_updated`, a refund's payment through `credit_card_payment_added`, an undo through `credit_card_payment_deleted`) (`card_payment`: the payment id and `side`, `card` or `funding`, one event per bank row linked; `automatic: true` and "Automatically linked…" when it linked itself to a payment recorded earlier, after a sync, file import or a payment entered by hand). Also logged by the sync when a pending charge linked to an expense settles (`settled`) or changes amount while pending (`pending_changed`), or when the bank changes the amount of an already reviewed and settled row linked to an expense (`amount_changed`), with the previous amount, whether the expense was updated, and, for a credit card, whether its posted date was set from the bank (`postedDateUpdated`; also logged by Match, whose description then ends "; posted date <date>"). When Plaid takes over a settled bank-file row linked to a card expense and that sets the expense's posted date, the sync logs `posted_date`. If that expense update fails (the bank row is settled regardless, so nothing retries it), `settle_failed` says what to correct by hand. The created or changed record is logged by its own service as well (`expense_added`, `expense_updated`, `fixed_expense_updated`, `income_source_added`/`_updated`) |
| `plaid_balances_updated` | investment_value | A sync set this month's value of investments linked to the bank's accounts (spec 4.1b), e.g. "Investment values for 2026-12 from the bank: Kelly Managed RRSP $188,130.49". One per sync that changed a value. Metadata: `year`, `month`, `plaidItemId`, `values` [{ investmentId, name, value }] |
| `plaid_account_updated` | plaid_account | A bank account's import mapping changed (payment method, or Don't import), or an investment account was linked to or unlinked from an investment (`metadata.investmentId`, `investmentName`) |
| `plaid_transactions_cleaned` | plaid_transaction | The daily cleanup removed ignored bank transactions older than the retention period (default 2 months, setting `plaid_retention_months`). Metadata: `deleted`, `cutoff`, `months`. Not logged when nothing was removed |
| `plaid_data_backfilled` | plaid_transaction | One-off, after upgrading: Plaid's category and details filled in for earlier transactions of a bank still to review or ignored, and how many moved to Not expenses. Metadata: `institutionName`, `filled`, `moved` |
| `plaid_posted_dates_backfilled` | expense | One-off, after upgrading: posted dates filled in for credit card expenses linked to settled bank transactions that had none. Metadata: `changed`, `expenseIds` |
| `plaid_sync_failed` | plaid_item | A bank went into error during sync (Plaid error code only). Logged when the error first appears, not on every retry |

Plaid entity types (`plaid_item`, `plaid_account`, `plaid_transaction`) are routed as `plaid`, refreshing open Bank Import modals and the Financial page bank badges in other tabs. Adding a bank transaction from the Import Inbox also logs the normal `expense_added`. Saving or removing Plaid keys (Settings → Bank Import) logs `settings_updated` with `metadata.section = 'plaid'` and a description of what changed, never the key values; changing the automatic sync schedule logs `settings_updated` with `metadata.section = 'plaid_auto_sync'`. Syncs with nothing new are not logged.

## Configuration

### Retention Policy

Retention settings are configurable via the Settings API and UI:

- **Max Age (days)**: 7–365 (default: 90)
- **Max Count**: 100–10,000 (default: 1,000)

Settings are stored in the `settings` table (keys `activity_log_max_age_days`, `activity_log_max_count`) and managed through:
- **UI**: Settings → General tab → Activity Log Retention Policy
- **API**: `GET/PUT /api/activity-logs/settings`

Changes are logged as a `settings_updated` event.

The cleanup job reads settings from the database on each run, so changes take effect on the next scheduled cleanup.

### Cleanup Schedule

The cleanup job is registered in `backend/server.js` with `node-cron` (`'0 2 * * *'`, daily at 2:00 AM) and calls `activityLogService.cleanupOldEvents()`, which deletes events older than `maxAgeDays` and then trims the oldest events beyond `maxCount`.

## Error Handling

The activity log uses a **fire-and-forget** pattern to ensure logging failures never impact core application functionality:

- All logging operations are wrapped in try-catch blocks
- Errors are logged for debugging but not thrown to calling code
- Main application operations continue even if logging fails

After a successful insert, `logEvent` broadcasts an SSE sync event for the entity type (see [Real-Time Sync](./REAL_TIME_SYNC.md)).

Shared test helpers live in `backend/test/activityLogTestHelpers.js`.

## Performance Considerations

- **Indexes**: Timestamp and entity lookups are indexed for fast queries
- **Pagination**: API supports pagination to handle large result sets
- **Automatic Cleanup**: Daily cleanup prevents unbounded database growth
- **Async Logging**: Fire-and-forget pattern ensures minimal performance impact

## User Guide

### Viewing Recent Activity

1. Click **System** (🖥️) in the header
2. Click the **Activity Log** tab

### Changing Display Limit

1. Use the **Show** dropdown to choose how many events to display (25, 50, 100, or 200)
2. Your preference is saved in `localStorage` (`activityLogDisplayLimit`) and restored on next visit

### Loading More Events

1. Click the **Load More** button at the bottom of the event list
2. Additional older events will be appended to the list
3. The button disappears when all events have been loaded

### Understanding Timestamps

Timestamps are displayed in human-readable format:
- "Just now" - Less than 1 minute ago
- "5 minutes ago" - Less than 1 hour ago
- "3 hours ago" - Less than 24 hours ago
- "Yesterday at 2:30 PM" - Yesterday's events
- "3 days ago" - Less than 7 days ago
- "Jan 27 at 2:30 PM" - Older events (full date)

## Related Documentation

- [Database Schema](../DATABASE_SCHEMA.md) - Complete database schema including activity_logs table
- [API Documentation](../API_DOCUMENTATION.md) - Full API reference
- [User Guide](../guides/USER_GUIDE.md) - Complete user guide

## Implementation Details

### Metadata Patterns

Activity log events include rich metadata to provide complete audit context:

**Loan Events**:
- Create/delete events include `initial_balance` and `start_date`
- Paid-off events include `paid_off_date`
- Rate updates include `previousRate` and `newRate`
- Balance override events include `overrideValue`, `calculatedValue`, `mortgageName`, and `source: 'balance_override'`
- Balance snapshots created via override include `source: 'balance_override'` in `loan_balance_updated` metadata

**Investment Events**:
- Create/delete events include `initial_value`

**Credit Card Events**:
- Service-layer events include `cardName` (payment method display name)
- Payment events include `amount` and `payment_date`
- Statement events include `filename`, `statementDate`, `statementPeriodStart` and `statementPeriodEnd`
- Billing cycle events include `cycleEndDate` and `actualBalance`; deletes also include `cycleStartDate`
- Controller-level events (`billing_cycle_created`, `credit_card_payment_recorded`) use `paymentMethodName` instead of `cardName`. Statement uploads, payment deletes and billing cycle deletes are logged once, by the service

**Copy Events** (`budgets_copied`, `budget_allocations_copied`, `fixed_expenses_copied`):
- Include `sourceMonth`, `targetMonth`, `copied`, `overwritten` and `skipped`
- Not logged when the copy changed nothing

**Income Events**:
- All events include `name`, `amount`, and `category`
- Copy operations include `sourceMonth`, `targetMonth`, and `count`

**People Events**:
- Delete events include `hadExpenses` and `expenseCount`

**Invoice Events**:
- All events include `expenseId` and `filename`
- Person link updates include `oldPersonId` and `newPersonId`

**Anomaly Events**:
- `anomaly_dismissed`: `{ anomaly_type, classification, expense_id, merchant, amount }`
- `anomaly_marked_expected`: `{ anomaly_type, classification, expense_id, merchant, amount, suppression_rule_id }`
- `suppression_rule_deleted` (entity_id = rule ID): `{ rule_type: "merchant_amount"|"merchant_category"|"specific_date", merchant_name, category, amount_min, amount_max, specific_date }`
- `event_group_detected`: `{ event_theme: "Travel_Event"|"Moving_Event"|"Home_Purchase"|"Holiday_Spending", transaction_count, total_amount, date_range: { start, end } }` (logged once per theme/date range per server process)
- `anomaly_type` is the legacy type (`amount`, `new_merchant`, `daily_total`)
- `classification` is one of the 8 `ANOMALY_CLASSIFICATIONS` values (`Large_Transaction`, `Category_Spending_Spike`, `New_Merchant`, `Frequency_Spike`, `Recurring_Expense_Increase`, `Seasonal_Deviation`, `Emerging_Behavior_Trend`, `New_Spending_Tier`); when absent it is resolved via `LEGACY_TYPE_MAP` (`amount` → `Large_Transaction`, `new_merchant` → `New_Merchant`, `daily_total` → `Large_Transaction`). See [Anomaly Detection](./ANOMALY_DETECTION.md) for detection rules.
- The `user_action` string uses the human-readable classification label, e.g. "Dismissed Large Transaction anomaly for Costco (500)"

**Update Events**:
- All update operations include a `changes` array showing field-level diffs
- Format: `[{ field: 'fieldName', from: oldValue, to: newValue }]`

### Adding Event Logging to New Features

To add activity logging to a new feature:

```javascript
const activityLogService = require('./activityLogService');

// After successful operation
await activityLogService.logEvent(
  'entity_added',           // event_type
  'entity',                 // entity_type
  entityId,                 // entity_id (or null for system events)
  'Added entity: Name',     // user_action (human-readable)
  {                         // metadata (optional)
    field1: value1,
    field2: value2
  }
);
```

The logging call should be:
1. **After** the main operation succeeds
2. **Wrapped** in try-catch (or use the service's built-in error handling)
3. **Non-blocking** - don't await if you want fire-and-forget behavior

**Last Updated:** 2026-10-31

