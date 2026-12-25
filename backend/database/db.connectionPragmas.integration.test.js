/**
 * Connection settings of the production database (both ways it is opened).
 *
 * NOTE: Works on a real database file in its own config directory (see backupService.legacyRestore.integration.test.js
 * for why), so it skips the in-memory test database.
 */

const fs = require('fs');
const path = require('path');
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');

process.env.SKIP_TEST_DB = 'true';
// jest.setup.js has already loaded config/paths with the shared test config dir, so reload everything after switching
const isolatedConfigDir = path.join(__dirname, 'connection-pragmas-test-config');
fs.rmSync(isolatedConfigDir, { recursive: true, force: true });
process.env.CONFIG_DIR = isolatedConfigDir;
jest.resetModules();

const {
  initializeDatabase,
  getDatabase,
  withTransaction,
  withSharedDatabaseTransaction,
  closeDatabase
} = require('./db');
const dbHelper = require('../utils/dbHelper');

const pragma = (db, name) => new Promise((resolve, reject) => {
  db.get(`PRAGMA ${name}`, (err, row) => (err ? reject(err) : resolve(Object.values(row)[0])));
});
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (error) => (error ? reject(error) : resolve()));
});
const get = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
});

async function expectProductionSettings(db) {
  expect(await pragma(db, 'journal_mode')).toBe('wal');
  expect(await pragma(db, 'busy_timeout')).toBe(5000);
  expect(await pragma(db, 'foreign_keys')).toBe(1);
}

describe('production connection settings', () => {
  afterAll(async () => {
    await closeDatabase();
    await fs.promises.rm(isolatedConfigDir, { recursive: true, force: true, maxRetries: 3 });
  });

  test('initializeDatabase() applies them (server startup and restores)', async () => {
    await closeDatabase();

    await expectProductionSettings(await initializeDatabase());
  });

  test('getDatabase() applies them when it opens the connection itself', async () => {
    await closeDatabase();

    await expectProductionSettings(await getDatabase());
  });

  test('managed connections reject request-level raw transaction control', async () => {
    const db = await getDatabase();
    const error = await new Promise((resolve) => {
      db.run('BEGIN TRANSACTION', resolve);
    });
    const execError = await new Promise((resolve) => {
      db.exec('BEGIN TRANSACTION;', resolve);
    });
    const multiStatementExecError = await new Promise((resolve) => {
      db.exec('PRAGMA busy_timeout = 5000; /* keep ; inside comment */ BEGIN TRANSACTION;', resolve);
    });
    const preparedControl = db.prepare('BEGIN TRANSACTION');
    const preparedError = await new Promise((resolve) => preparedControl.run(resolve));
    await new Promise((resolve) => preparedControl.finalize(resolve));

    expect(error.message).toMatch(/withTransaction/);
    expect(execError.message).toMatch(/withTransaction/);
    expect(multiStatementExecError.message).toMatch(/withTransaction/);
    expect(preparedError.message).toMatch(/withTransaction/);

    await new Promise((resolve, reject) => {
      db.exec(
        'CREATE TABLE tx_control_guard_test (value TEXT); ' +
        'CREATE TRIGGER tx_control_guard_trigger AFTER INSERT ON tx_control_guard_test ' +
        'BEGIN UPDATE tx_control_guard_test SET value = value || \'_trigger\'; END;',
        (triggerError) => (triggerError ? reject(triggerError) : resolve())
      );
    });
    await run(db, 'DROP TABLE tx_control_guard_test');
    expect(await pragma(db, 'foreign_keys')).toBe(1);
  });

  test('shutdown drains existing statements and refuses new ones outside the owner', async () => {
    const db = await initializeDatabase();
    const existing = db.prepare('SELECT 1 AS value');
    const started = deferred();
    const release = deferred();
    const transaction = withTransaction(db, async (txDb) => {
      started.resolve();
      await release.promise;
      const owned = txDb.prepare('SELECT 2 AS value');
      const row = await new Promise((resolve, reject) => {
        owned.get((err, result) => err ? reject(err) : resolve(result));
      });
      owned.finalize();
      return row;
    });
    await started.promise;
    const read = new Promise((resolve, reject) => {
      existing.get((err, result) => err ? reject(err) : resolve(result));
    });
    const closing = closeDatabase();
    const finalized = new Promise(resolve => existing.finalize(resolve));
    const prepared = deferred();
    const late = db.prepare('SELECT 3', prepared.resolve);
    const refused = new Promise(resolve => late.get(resolve));
    const cleanup = new Promise(resolve => late.finalize(resolve));
    release.resolve();

    await expect(transaction).resolves.toEqual({ value: 2 });
    await expect(read).resolves.toEqual({ value: 1 });
    await closing;
    expect(db.open).toBe(false);
    await expect(finalized).resolves.toBeUndefined();
    for (const result of [prepared.promise, refused, cleanup]) {
      await expect(result).resolves.toMatchObject({ code: 'SQLITE_MISUSE' });
    }
  });

  test('a busy close preserves the live handle for cleanup and retry', async () => {
    const db = await initializeDatabase();
    const stmt = db.prepare('SELECT 1');
    await expect(closeDatabase()).rejects.toMatchObject({ code: 'SQLITE_BUSY' });
    expect(await getDatabase()).toBe(db);
    await new Promise((resolve, reject) => stmt.finalize(err => err ? reject(err) : resolve()));
    await closeDatabase();
    expect(db.open).toBe(false);
  });

  test('closeDatabase waits for an active transaction before checkpointing and closing', async () => {
    const db = await getDatabase();
    const otherDb = await createIsolatedTestDb();
    await run(db, 'CREATE TABLE close_gate_test (value TEXT NOT NULL)');
    const transactionStarted = deferred();
    const finishTransaction = deferred();
    const transaction = withTransaction(db, async (txDb) => {
      await run(txDb, 'INSERT INTO close_gate_test (value) VALUES (?)', ['committed']);
      const closeError = await closeDatabase().then(() => null, error => error);
      expect(closeError.message).toMatch(/active transaction/);
      transactionStarted.resolve();
      await finishTransaction.promise;
      const pendingCloseError = await closeDatabase().then(() => null, error => error);
      expect(pendingCloseError.message).toMatch(/active transaction/);
      await withTransaction(otherDb, async () => {
        const sharedDb = await getDatabase();
        expect(sharedDb).toBe(db);
        await run(sharedDb, 'INSERT INTO close_gate_test (value) VALUES (?)', ['nested-connection-during-close']);
      });
      await dbHelper.runInTransaction(async ({ run: runInTransaction }) => {
        await runInTransaction('INSERT INTO close_gate_test (value) VALUES (?)', ['nested-during-close']);
      });
      await withSharedDatabaseTransaction(
        (activeDb) => run(activeDb, 'INSERT INTO close_gate_test (value) VALUES (?)', ['custom-provider-during-close']),
        () => getDatabase()
      );
    });
    await transactionStarted.promise;

    let closeFinished = false;
    const close = closeDatabase().then(() => { closeFinished = true; });
    let reopenFinished = false;
    const reopening = getDatabase().then((connection) => {
      reopenFinished = true;
      return connection;
    });
    await new Promise(resolve => setTimeout(resolve, 15));
    expect(closeFinished).toBe(false);
    expect(reopenFinished).toBe(false);

    finishTransaction.resolve();
    await transaction;
    const reopened = await reopening;
    await close;

    expect(await get(reopened, 'SELECT value FROM close_gate_test')).toEqual({ value: 'committed' });
    expect(await get(reopened, 'SELECT value FROM close_gate_test WHERE value = ?', ['nested-during-close']))
      .toEqual({ value: 'nested-during-close' });
    expect(await get(reopened, 'SELECT value FROM close_gate_test WHERE value = ?', ['custom-provider-during-close']))
      .toEqual({ value: 'custom-provider-during-close' });
    expect(await get(reopened, 'SELECT value FROM close_gate_test WHERE value = ?', ['nested-connection-during-close']))
      .toEqual({ value: 'nested-connection-during-close' });
    await run(reopened, 'DROP TABLE close_gate_test');
    cleanupIsolatedTestDb(otherDb);
  });
});
