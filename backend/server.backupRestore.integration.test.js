/**
 * Legacy (.db) restore through the real app (server.js), the way the Backup settings page uses it.
 *
 * The service-level behaviour (checkpointing, rollback) is covered by backupService.legacyRestore.integration.test.js; this
 * checks the wiring around it: the password gate in front of a destructive route, the upload field, the format checks,
 * and that the restored data is what the app serves afterwards. The restore replaces the database file, so it runs against
 * its own config directory (see the note in the service-level test). The name contains "backup" so CI runs it serially
 * with the other backup suites.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.SKIP_TEST_DB = 'true';
const isolatedConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'http-restore-'));
process.env.CONFIG_DIR = isolatedConfigDir;
jest.resetModules();

const request = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const { initializeDatabase, getDatabase, closeDatabase, DB_PATH } = require('./database/db');

const PROBE_KEY = 'restore_probe';
const PASSWORD = 'restore-test-password';
const workDir = path.join(path.dirname(DB_PATH), 'http-restore-test');

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (err) => (err ? reject(err) : resolve()));
});
const get = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
});
const setProbe = async (value) => run(await getDatabase(), 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [PROBE_KEY, value]);
const readProbe = async () => (await get(await getDatabase(), 'SELECT value FROM settings WHERE key = ?', [PROBE_KEY]))?.value;

describe('POST /api/backup/restore with a legacy .db file', () => {
  let legacyFile;

  beforeAll(async () => {
    fs.mkdirSync(workDir, { recursive: true });
    await initializeDatabase();
    await authService.initializeDefaultUser();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await setProbe('backup-state');
    legacyFile = path.join(workDir, `legacy-${Date.now()}.db`);
    await run(await getDatabase(), 'VACUUM INTO ?', [legacyFile]);
    await setProbe('live-state');
  });

  test('is refused without a token when a password is set, and changes nothing', async () => {
    await authService.setPassword(null, PASSWORD);
    try {
      // A small body: the server answers 401 before reading the upload, and a large one would reset the connection
      await request(app).post('/api/backup/restore').attach('backup', Buffer.from('x'), 'old.db').expect(401);
      expect(await readProbe()).toBe('live-state');
    } finally {
      await authService.removePassword(PASSWORD);
    }
  });

  test('refuses a file that is not a SQLite database, and leaves the live data alone', async () => {
    const notSqlite = path.join(workDir, 'not-sqlite.db');
    fs.writeFileSync(notSqlite, 'this is not a database');

    const res = await request(app).post('/api/backup/restore').attach('backup', notSqlite, 'old.db').expect(400);

    expect(res.body.error).toMatch(/SQLite/);
    expect(await readProbe()).toBe('live-state');
  });

  test('restores the uploaded database, keeps a snapshot of the live one, and serves the restored data', async () => {
    const res = await request(app).post('/api/backup/restore').attach('backup', legacyFile, 'old.db').expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.preRestoreBackup).toEqual(expect.any(String));
    expect(fs.existsSync(path.join(path.dirname(DB_PATH), res.body.preRestoreBackup))).toBe(true);
    expect(await readProbe()).toBe('backup-state');
    await request(app).get('/api/expenses?year=2026&month=1').expect(200);
  });

  test('applies the password stored in the restored database at once, and ends earlier sessions', async () => {
    await authService.setPassword(null, PASSWORD);
    const protectedBackup = path.join(workDir, `protected-${Date.now()}.db`);
    await run(await getDatabase(), 'VACUUM INTO ?', [protectedBackup]);
    const { accessToken } = await authService.login(PASSWORD);
    await authService.removePassword(PASSWORD);

    await request(app).post('/api/backup/restore').attach('backup', protectedBackup, 'old.db').expect(200);

    try {
      await request(app).get('/api/expenses?year=2026&month=1').expect(401);
      await request(app).get('/api/expenses?year=2026&month=1').set('Authorization', `Bearer ${accessToken}`).expect(401);
      await authService.login(PASSWORD);
    } finally {
      await authService.removePassword(PASSWORD);
    }
  });
});
