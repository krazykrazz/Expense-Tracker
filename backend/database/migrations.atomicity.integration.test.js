/**
 * runMigrations: atomic apply-and-record, and recovery from an interrupted table rebuild.
 */
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');
const { ALL_STATEMENTS } = require('./schema');
const { runMigrations, checkMigrationApplied } = require('./migrations');

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (err) => (err ? reject(err) : resolve()));
});
const all = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
});
const tableExists = async (db, name) =>
  (await all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [name])).length === 1;

describe('runMigrations atomicity', () => {
  let db;

  beforeEach(async () => {
    db = await createIsolatedTestDb();
  });

  afterEach(() => {
    cleanupIsolatedTestDb(db);
  });

  test('a migration that throws leaves no partial change and is not recorded, while earlier ones stay applied', async () => {
    const migrations = [
      { name: 'atomic_ok_v1', apply: (conn) => run(conn, 'CREATE TABLE atomic_ok (id INTEGER)') },
      {
        name: 'atomic_fail_v1',
        async apply(conn) {
          await run(conn, 'CREATE TABLE atomic_partial (id INTEGER)');
          throw new Error('boom');
        }
      }
    ];

    await expect(runMigrations(db, migrations)).rejects.toThrow('boom');

    expect(await tableExists(db, 'atomic_ok')).toBe(true);
    expect(await checkMigrationApplied(db, 'atomic_ok_v1')).toBe(true);
    expect(await tableExists(db, 'atomic_partial')).toBe(false);
    expect(await checkMigrationApplied(db, 'atomic_fail_v1')).toBe(false);
    // The connection is usable afterwards (the failed transaction was closed)
    await run(db, 'CREATE TABLE atomic_after (id INTEGER)');
  });

  test('a migration marked manageTransaction owns its BEGIN/COMMIT and is recorded afterwards', async () => {
    const migrations = [{
      name: 'atomic_own_tx_v1',
      manageTransaction: true,
      async apply(conn) {
        await run(conn, 'PRAGMA foreign_keys = OFF');
        try {
          await run(conn, 'BEGIN TRANSACTION');
          await run(conn, 'CREATE TABLE atomic_own_tx (id INTEGER)');
          await run(conn, 'COMMIT');
        } finally {
          await run(conn, 'PRAGMA foreign_keys = ON');
        }
      }
    }];

    await runMigrations(db, migrations);

    expect(await tableExists(db, 'atomic_own_tx')).toBe(true);
    expect(await checkMigrationApplied(db, 'atomic_own_tx_v1')).toBe(true);
  });

  test('every migration that switches foreign_keys declares manageTransaction (a nested BEGIN would fail)', () => {
    // Guards the contract in the migrations.js header: PRAGMA foreign_keys is a no-op inside a transaction
    const source = require('fs').readFileSync(require.resolve('./migrations'), 'utf8');
    const pragmaMigrations = source.split(/\n {2}\{\n/).filter(block => block.includes("'PRAGMA foreign_keys = OFF'"));
    expect(pragmaMigrations.length).toBeGreaterThan(0);
    for (const block of pragmaMigrations) {
      expect(block).toContain('manageTransaction: true');
    }
  });
});

describe('dismissed_anomalies rebuild interrupted between DROP and RENAME', () => {
  let db;

  beforeAll(async () => {
    db = await createIsolatedTestDb();
  });

  afterAll(() => {
    cleanupIsolatedTestDb(db);
  });

  test('the next start (schema, then migrations) completes and keeps the copied rows', async () => {
    await runMigrations(db);

    // State left by the pre-transaction migration if the process stopped after DROP TABLE
    await run(db, 'DROP TABLE dismissed_anomalies');
    await run(db, `CREATE TABLE dismissed_anomalies_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, expense_id INTEGER, anomaly_type TEXT,
      action TEXT DEFAULT 'dismiss' CHECK(action IN ('dismiss', 'mark_as_expected')),
      dismissed_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(expense_id, anomaly_type),
      FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE)`);
    await run(db, "INSERT INTO dismissed_anomalies_new (expense_id, anomaly_type) VALUES (NULL, 'Category_Spending_Spike')");
    await run(db, "DELETE FROM schema_migrations WHERE migration_name = 'dismissed_anomalies_nullable_expense_id_v1'");

    // initializeDatabase() runs every schema statement (recreating the dropped table) before the migrations
    for (const statement of ALL_STATEMENTS) {
      await run(db, statement);
    }
    await runMigrations(db);

    expect(await tableExists(db, 'dismissed_anomalies_new')).toBe(false);
    expect(await all(db, 'SELECT expense_id, anomaly_type FROM dismissed_anomalies'))
      .toEqual([{ expense_id: null, anomaly_type: 'Category_Spending_Spike' }]);
    expect(await checkMigrationApplied(db, 'dismissed_anomalies_nullable_expense_id_v1')).toBe(true);
  });
});
