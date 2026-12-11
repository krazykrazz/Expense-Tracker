# Database Migrations

## Current Model

The project uses a consolidated schema-first approach (introduced in v1.0.0, replacing ~50 sequential migration functions):

1. `backend/database/schema.js` is the single declarative source of truth for table, trigger, index and seed statements (`ALL_STATEMENTS`).
2. `backend/database/db.js` executes `ALL_STATEMENTS` during initialization. Every statement is idempotent (`CREATE ... IF NOT EXISTS`, `INSERT OR IGNORE`).
3. `backend/database/migrations.js` holds a small `MIGRATIONS` array of incremental changes for databases created before the change was added to `schema.js`.

## Startup Flow

`initializeDatabase()` in `backend/database/db.js`:

1. Ensures config directories exist (`ensureDirectories()`), initializes invoice storage, and copies a legacy `backend/database/expenses.db` to the config path if needed (`migrateOldDatabase()`).
2. Opens `<CONFIG_DIR>/database/expenses.db` and runs `PRAGMA foreign_keys = ON`.
3. Executes every statement in `ALL_STATEMENTS` sequentially. Any error here rejects `initializeDatabase()` (server does not start).
4. Calls `runMigrations(db)`. A migration error closes the connection and rejects `initializeDatabase()`, so the server does not start (`server.js` logs it and exits). Each migration is applied atomically (see below), so the failed one leaves no partial change and is retried on the next start.
5. Hands the connection over as the process-wide one returned by `getDatabase()`. If a process-wide connection already exists (a backup restore re-runs `initializeDatabase()`), the new connection is closed and the existing one is returned, so no handle is leaked.

`backend/server.js` then calls `authService.initializeDefaultUser()`. Connection settings (`foreign_keys = ON`, `busy_timeout = 5000`, `journal_mode = WAL`) are applied by `applyConnectionPragmas()` in `db.js` when the connection opens, whichever way it is opened.

`initializeDatabase()` is also re-run by `backupService` after a backup restore, so restored (older) databases are brought up to the current schema and migrations.

Test databases (`createTestDatabase()` in `db.js` and `createIsolatedTestDb()` in `backend/test/dbIsolation.js`) execute `ALL_STATEMENTS` only — they do **not** call `runMigrations()`.

## Migration Tracking

Migration state is recorded in `schema_migrations` (`migration_name` is UNIQUE).

Exports of `backend/database/migrations.js`:

- `checkMigrationApplied(db, migrationName)`
- `markMigrationApplied(db, migrationName)` (`INSERT OR IGNORE`)
- `runMigrations(db, migrations = MIGRATIONS)`

`runMigrations()` first records the `consolidated_schema_v1` marker if missing, then iterates `MIGRATIONS` in order, skipping any already recorded. Each entry is `{ name, async apply(db), manageTransaction? }`.

By default `runMigrations()` wraps `apply()` and the `schema_migrations` insert in one transaction: if `apply()` throws, both roll back, so there is no half-applied migration. A migration that must switch `PRAGMA foreign_keys` (a no-op inside a transaction), such as the table rebuilds `plaid_accounts_file_source_v1` and `investments_resp_type_v1`, sets `manageTransaction: true`. It then owns its own `BEGIN`/`COMMIT`/`ROLLBACK` and its name is recorded after `apply()` resolves. A test fails if a migration that turns `foreign_keys` off lacks the flag (a nested `BEGIN` would fail at startup).

Current migrations (in run order):

| Name | Effect |
|------|--------|
| `consolidated_schema_v1` | Marker only (schema baseline) |
| `auth_infrastructure_v1` | Seeds the default `admin` user with an empty password hash |
| `dismissed_anomalies_nullable_expense_id_v1` | Recreates `dismissed_anomalies` with nullable `expense_id` and `UNIQUE(expense_id, anomaly_type)`, copies rows, adds `idx_dismissed_anomalies_expense_id` and `idx_dismissed_anomalies_anomaly_type` |
| `performance_compound_indexes_v1` | Adds `idx_expenses_date_type`, `idx_expenses_date_method`, `idx_expenses_week`, `idx_expenses_place_type`, `idx_expenses_date_place` |
| `analytics_hub_revamp_v1` | Adds `anomaly_type`/`action` columns to `dismissed_anomalies` if missing; creates `anomaly_suppression_rules` and its indexes |
| `fixed_expenses_payment_method_id_backfill_v1` | Sets `fixed_expenses.payment_method_id` from the `payment_type` display name where it was NULL or pointed at a different payment method (left stale by edits); legacy names such as `Fixed` are untouched |
| `plaid_transactions_pending_v1` | Adds `pending`, `pending_transaction_id` and `removed_at` to `plaid_transactions` (idempotent; tolerates columns already created by `schema.js`) |
| `plaid_account_balances_v1` | Adds `current_balance`, `available_balance`, `credit_limit`, `balance_currency` and `balance_as_of` to `plaid_accounts`, for the credit card balance check (idempotent) |
| `plaid_item_freshness_v1` | Adds `bank_updated_at`, `bank_update_failed_at`, `institution_status` and `institution_status_since` to `plaid_items`, for the "Not updating" check (idempotent) |
| `plaid_transactions_pfc_v1` | Adds `pfc_primary`, `pfc_detailed` and `pfc_confidence` (Plaid's personal finance category) to `plaid_transactions`, used to recognise credit card payments (idempotent). Existing rows stay NULL |
| `plaid_insurance_links_outside_bank_v1` | Adds `outside_bank` to `plaid_insurance_links` (what a claim marked Paid by hand had reimbursed outside the bank; idempotent). Existing links stay NULL |
| `plaid_capture_v1` | Adds `merchant_entity_id`, `logo_url`, `website`, `original_description`, `payment_channel` (other fields Plaid sends) and `review_bucket` / `bucket_overridden` (Inbox tabs To review / Not expenses) to `plaid_transactions`, and the index `idx_plaid_transactions_merchant_entity` (idempotent). Rows already staged with a category, `new` or `ignored`, are classified with `bucketFor`; the other fields are not backfilled |
| `plaid_accounts_investment_v1` | Adds `investment_id` (REFERENCES investments, ON DELETE SET NULL) to `plaid_accounts`, so an investment account can be linked to an investment and show its bank balance (idempotent). Existing accounts stay NULL |
| `plaid_transactions_split_links_v1` | Replaces the trigger `plaid_transactions_unlink_on_expense_delete` (drop and recreate, idempotent) so a bank charge split across several expenses stays linked while it has other parts: deleting the primary expense promotes the first remaining part, and the row only returns to the Inbox when the last expense is gone. The table `plaid_split_links` and its exclusivity triggers come from `schema.js` (`CREATE ... IF NOT EXISTS`) |
| `plaid_fixed_expense_links_loan_payment_v1` | Adds `loan_payment_id` (REFERENCES loan_payments, ON DELETE SET NULL) to `plaid_fixed_expense_links` and the partial unique index `idx_plaid_fixed_expense_links_loan_payment` (idempotent), then links each earlier confirmation of a loan-linked fixed expense to the loan's payment in that fixed expense's month, only when that month holds exactly one payment of the loan that no confirmation names yet. Anything less certain stays NULL |
| `plaid_accounts_file_source_v1` | Rebuilds `plaid_accounts` (foreign keys off, copy, drop, rename, index and `updated_at` trigger recreated; skipped when `source` already exists) so `plaid_item_id` can be NULL, and adds `source` (`plaid` default, or `file`) with `CHECK(source = 'file' OR plaid_item_id IS NOT NULL)`. A payment method imported from bank files only has a stand-in `file` account (spec 2.9). Existing accounts become `plaid`; staged rows keep their account |
| `purge_sync_broadcast_logs_v1` | Deletes the `sync_broadcast` rows from `activity_logs`. SSE broadcasts are no longer written to the activity log (they used to roughly double its writes and crowd real events out of the retention window) |
| `plaid_accounts_show_balance_v1` | Adds `show_balance` (INTEGER NOT NULL DEFAULT 0, CHECK 0 or 1) to `plaid_accounts` (idempotent), so a savings account with no payment method can show its balance on the Financial Overview and count toward net worth. Existing accounts stay 0 |

Because migrations also run on brand-new production databases (immediately after `schema.js`), every migration must be idempotent against a database that already has the end-state schema.

## What To Do For New Schema Changes

1. Update `backend/database/schema.js` so fresh databases (production and test) get the end-state structure.
2. If existing databases need the change, append a new entry (new unique `name`, e.g. `feature_name_v1`) to the `MIGRATIONS` array in `backend/database/migrations.js`. Never rename or edit an already-released migration.
3. Make the migration idempotent: `CREATE ... IF NOT EXISTS`, and catch `duplicate column name` around `ALTER TABLE ... ADD COLUMN` (see `analytics_hub_revamp_v1`).
4. `CREATE TABLE IF NOT EXISTS` in `schema.js` does not alter existing tables. New columns on existing tables need an `ALTER TABLE` migration.
5. Do not add a `schema.js` index on a column that existing databases only receive via a migration: `ALL_STATEMENTS` runs **before** `runMigrations()`, so the `CREATE INDEX` would fail on an old database and abort startup. Create such indexes inside the migration.
6. Anything tests depend on must be in `schema.js` — test databases do not run migrations.
7. Update the schema tests: `EXPECTED_TABLES` in `backend/database/schema.test.js` and `backend/database/schema.pbt.test.js`, and `backend/database/schemaConsistency.test.js` where relevant. Add `DELETE FROM` for new tables to `resetTestDatabase()` in `db.js` if tests rely on it.
8. Update [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

When recreating a table, follow the foreign-key guidance in [database.instructions.md](../.github/instructions/database.instructions.md).

## Operational Notes

- Database files use path resolution from `backend/config/paths.js` (`CONFIG_DIR` env var overrides).
- Containerized deployments persist data in `/config`.
- Local development uses backend config paths under `backend/config/`.
- `getDatabase()` returns a memoised, process-wide connection. Never call `db.close()` on it in request code; `closeDatabase()` (WAL checkpoint + close) is reserved for backup restore.

## Related Docs

- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)
- [TECH-DEBT.md](TECH-DEBT.md)
- [Schema change instructions](../.github/instructions/database.instructions.md)
