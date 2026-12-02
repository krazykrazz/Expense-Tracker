/**
 * Legacy (.db) restore and the process-wide connection
 *
 * NOTE: These tests replace the production database file, so they run against their own config directory. The files
 * of a Jest run share one process, and work an earlier file left dangling (an un-awaited activity-log write, say) can
 * reopen a connection to the shared test database while this test swaps the file under it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.SKIP_TEST_DB = 'true';
// jest.setup.js has already loaded config/paths with the shared test config dir, so reload everything after switching
const isolatedConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-restore-'));
process.env.CONFIG_DIR = isolatedConfigDir;
jest.resetModules();

const sqlite3 = require('sqlite3').verbose();
const backupService = require('./backupService');
const { initializeDatabase, getDatabase, closeDatabase, DB_PATH } = require('../database/db');

const PROBE_KEY = 'restore_probe';
const workDir = path.join(path.dirname(DB_PATH), 'legacy-restore-test');

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (err) => (err ? reject(err) : resolve()));
});
const get = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
});
const setProbe = async (value) => {
  const db = await getDatabase();
  await run(db, 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [PROBE_KEY, value]);
};
const readProbe = async () => (await get(await getDatabase(), 'SELECT value FROM settings WHERE key = ?', [PROBE_KEY]))?.value;

/** Read a database file the way a separate process would: its own connection, WAL ignored unless present. */
async function readProbeFromFile(file) {
  const db = await new Promise((resolve, reject) => {
    const handle = new sqlite3.Database(file, sqlite3.OPEN_READONLY, (err) => (err ? reject(err) : resolve(handle)));
  });
  try {
    return (await get(db, 'SELECT value FROM settings WHERE key = ?', [PROBE_KEY]))?.value;
  } finally {
    await new Promise((resolve) => db.close(resolve));
  }
}

describe('BackupService.restoreLegacyDatabase', () => {
  let legacyFile;

  beforeAll(async () => {
    fs.mkdirSync(workDir, { recursive: true });
    await initializeDatabase();
    // The production server runs in WAL mode; commits then sit in the -wal file until a checkpoint
    await run(await getDatabase(), 'PRAGMA journal_mode = WAL');
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    // A valid legacy backup that holds the "backup" state of the probe
    await setProbe('backup-state');
    legacyFile = path.join(workDir, `legacy-${Date.now()}.db`);
    await run(await getDatabase(), 'VACUUM INTO ?', [legacyFile]);
    // Newer live data: committed, but still in the WAL
    await setProbe('live-state');
  });

  test('serves the restored data, and the pre-restore snapshot holds the WAL-resident live data', async () => {
    // Invariant under test: the snapshot copy is taken after a checkpoint, so it includes recent commits
    expect(fs.existsSync(`${DB_PATH}-wal`)).toBe(true);

    const upload = path.join(workDir, 'upload.db');
    fs.copyFileSync(legacyFile, upload);

    const { preRestoreBackup } = await backupService.restoreLegacyDatabase(upload, 'legacy.db');

    expect(await readProbe()).toBe('backup-state');
    expect(await readProbeFromFile(path.join(path.dirname(DB_PATH), preRestoreBackup))).toBe('live-state');
  });

  test('reverts to the previous database when the restored file cannot be opened', async () => {
    // Passes the "SQLite format 3" header check but is not a usable database
    const upload = path.join(workDir, 'broken.db');
    fs.writeFileSync(upload, Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(4096, 0xff)]));

    await expect(backupService.restoreLegacyDatabase(upload, 'broken.db')).rejects.toThrow();

    expect(await readProbe()).toBe('live-state');
  });
});

describe('initializeDatabase connection ownership', () => {
  beforeAll(async () => {
    await initializeDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  test('repeated calls return the process-wide connection instead of leaking a new one', async () => {
    const singleton = await getDatabase();
    expect(await initializeDatabase()).toBe(singleton);
    expect(await initializeDatabase()).toBe(singleton);
  });

  test('the connection it opens becomes the one closeDatabase() releases', async () => {
    await closeDatabase();
    const opened = await initializeDatabase();
    expect(await getDatabase()).toBe(opened);
  });
});

afterAll(async () => {
  await closeDatabase();
  await fs.promises.rm(isolatedConfigDir, { recursive: true, force: true, maxRetries: 3 });
});
