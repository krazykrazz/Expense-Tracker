/**
 * purge_sync_broadcast_logs_v1: old `sync_broadcast` activity rows go, everything else stays.
 */
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');
const { runMigrations, checkMigrationApplied } = require('./migrations');

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (err) => (err ? reject(err) : resolve()));
});
const all = (db, sql) => new Promise((resolve, reject) => {
  db.all(sql, (err, rows) => (err ? reject(err) : resolve(rows)));
});

describe('purge_sync_broadcast_logs_v1', () => {
  let db;

  beforeAll(async () => {
    db = await createIsolatedTestDb();
  });

  afterAll(() => {
    cleanupIsolatedTestDb(db);
  });

  test('deletes sync_broadcast rows and keeps other events', async () => {
    await runMigrations(db);
    await run(db, "DELETE FROM schema_migrations WHERE migration_name = 'purge_sync_broadcast_logs_v1'");
    const insert = (type, entity) => run(
      db,
      'INSERT INTO activity_logs (event_type, entity_type, user_action, timestamp) VALUES (?, ?, ?, ?)',
      [type, entity, `${type} row`, new Date().toISOString()]
    );
    await insert('sync_broadcast', 'expense');
    await insert('sync_broadcast', 'loan');
    await insert('expense_added', 'expense');

    await runMigrations(db);

    expect((await all(db, 'SELECT event_type FROM activity_logs')).map(r => r.event_type)).toEqual(['expense_added']);
    expect(await checkMigrationApplied(db, 'purge_sync_broadcast_logs_v1')).toBe(true);
  });
});
