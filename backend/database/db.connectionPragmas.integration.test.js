/**
 * Connection settings of the production database (both ways it is opened).
 *
 * NOTE: Works on a real database file in its own config directory (see backupService.legacyRestore.integration.test.js
 * for why), so it skips the in-memory test database.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.SKIP_TEST_DB = 'true';
// jest.setup.js has already loaded config/paths with the shared test config dir, so reload everything after switching
const isolatedConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connection-pragmas-'));
process.env.CONFIG_DIR = isolatedConfigDir;
jest.resetModules();

const { initializeDatabase, getDatabase, closeDatabase } = require('./db');

const pragma = (db, name) => new Promise((resolve, reject) => {
  db.get(`PRAGMA ${name}`, (err, row) => (err ? reject(err) : resolve(Object.values(row)[0])));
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
});
