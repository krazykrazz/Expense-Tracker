---
description: "Use when changing the SQLite schema, adding tables/columns/indexes, writing migrations, or rebuilding tables with foreign keys."
applyTo: "backend/database/**"
---
# Schema Changes and Migrations

Background: `docs/DATABASE_MIGRATIONS.md`, `docs/DATABASE_SCHEMA.md`.

## Checklist

1. Update `backend/database/schema.js` (`ALL_STATEMENTS`) with the end-state definition. This covers fresh production DBs and every test DB.
2. If existing databases need the change, append `{ name, async apply(db) }` to `MIGRATIONS` in `backend/database/migrations.js`. Never edit or rename a released migration.
3. Make the migration idempotent — it also runs on fresh DBs that already have the end state (`IF NOT EXISTS`, tolerate `duplicate column name`).
4. Update `EXPECTED_TABLES` in `backend/database/schema.test.js` / `schema.pbt.test.js` (and `schemaConsistency.test.js` if relevant).
5. Update `docs/DATABASE_SCHEMA.md`.

## Pitfalls

- Column only in `schema.js`: `CREATE TABLE IF NOT EXISTS` never alters existing tables, so deployed DBs never get it.
- Migration only: test DBs never run migrations, so tests won't see it.
- Index on a migration-added column in `schema.js`: `ALL_STATEMENTS` runs before `runMigrations()`, so startup fails on old DBs. Create that index inside the migration.
- `runMigrations()` wraps each migration and its `schema_migrations` row in one transaction, so a failed migration leaves no partial change. Do not issue `BEGIN`/`COMMIT` inside a normal migration; one that must toggle `PRAGMA foreign_keys` sets `manageTransaction: true` and owns its transaction (see below).

## Transactions

Use `withTransaction(db, async (txDb) => { ... })` from `backend/database/db.js` for transaction callbacks. It queues
transactions per connection and holds an exclusive operation lease from `BEGIN IMMEDIATE TRANSACTION` through
commit or rollback. The callback receives the actual `sqlite3.Database` handle. Reads and writes made on that
connection by other async contexts wait until the transaction ends; they cannot observe uncommitted rows or have
their writes rolled back with it. Calls made in the transaction's async context run inside that transaction, and
their statements are tracked until callbacks settle. A nested call on the same connection joins the open
transaction; a nested rejection marks it rollback-only, even if the outer callback catches it. Joins do not create
savepoints, so their writes roll back with the outer transaction. Await each statement to handle its result and
preserve the intended order.

`dbHelper.runInTransaction` and `dbHelper.transaction` preserve their legacy callback/query-array shapes through
`withSharedDatabaseTransaction`. It registers nested work before awaiting the provider and verifies the returned
handle matches the active transaction. Outside a transaction it resolves
the process-wide connection and delegates to `withTransaction`. Retain these adapters only until their adopters are
migrated in P1-T slice 2. Do not add a new raw
`BEGIN`/`COMMIT` sequence or use raw transaction-control statements for request transactions; managed connections
reject user-issued transaction control both outside and inside a `withTransaction` callback. The helper's own
begin/commit/rollback commands bypass the public connection wrapper.

The app's request paths use one shared managed connection. Its `run`, `get`, `all`, `each`, `map`, and `exec` calls and
prepared-statement methods are gated against active transactions; `prepare` itself does not execute SQL. This
protects work on that connection in other async contexts; it does not claim to coordinate unmanaged connections,
other processes, or backup/restore file replacement beyond the lifecycle barrier in `closeDatabase`. Initialization
migrations run before request use; migrations with `manageTransaction` retain their own transaction-control
sequence. `closeDatabase` waits for queued work before checkpointing and closing; `getDatabase` waits for that close
before opening a replacement, while calls from the active transaction context keep using its own handle. Closing
from that transaction is rejected to avoid self-deadlock. During shutdown, new preparations outside the owner
are rejected; existing statements can still finalize after queued uses. A failed native close rejects and
retains the live connection for cleanup and retry. Initialization failures still close through
`closeFailedConnection`.

Statement callbacks retain their originating async context, including callbacks invoked after waiting for a transaction.
Statements submitted in `serialize()` while a transaction owns the connection retain their submission order when released.

## Rebuilding a Referenced Table

With `foreign_keys = ON`, `DROP TABLE` does an implicit `DELETE`: CASCADE children are deleted, SET NULL children are nulled, and no-action children make the drop fail. `PRAGMA foreign_keys` is a no-op inside a transaction, so a rebuild migration declares `manageTransaction: true` (otherwise `runMigrations()` has already opened one) and toggles it outside its own transaction:

```javascript
{
  name: 'some_table_rebuild_v1',
  manageTransaction: true,
  async apply(db) {
    await runSql(db, 'PRAGMA foreign_keys = OFF');
    try {
      await runSql(db, 'BEGIN TRANSACTION');
      try {
        await runSql(db, 'CREATE TABLE some_table_new ( ... )');
        await runSql(db, 'INSERT INTO some_table_new (...) SELECT ... FROM some_table');
        await runSql(db, 'DROP TABLE some_table');
        await runSql(db, 'ALTER TABLE some_table_new RENAME TO some_table');
        await runSql(db, 'CREATE INDEX IF NOT EXISTS ... ON some_table(...)');
        await runSql(db, 'COMMIT');
      } catch (err) {
        await runSql(db, 'ROLLBACK').catch(() => {});
        throw err;
      }
    } finally {
      await runSql(db, 'PRAGMA foreign_keys = ON');
    }
  }
}
```

Recreate indexes and triggers after the rename. Foreign keys: CASCADE from `loans` (loan_balances, loan_payments, mortgage_payments), `investments` (investment_values), `expenses` (expense_people, expense_invoices, dismissed_anomalies), `people` (expense_people), `payment_methods` (credit_card_payments, credit_card_statements, credit_card_billing_cycles); SET NULL for `fixed_expenses.linked_loan_id` and `expense_invoices.person_id`; no action for `expenses.payment_method_id` and `fixed_expenses.payment_method_id`.
