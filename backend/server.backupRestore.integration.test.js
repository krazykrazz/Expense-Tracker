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
const backupService = require('./services/backupService');
const jwtSecret = require('./config/jwtSecret');
const archiveUtils = require('./utils/archiveUtils');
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

  test('applies the password stored in the restored database at once', async () => {
    await authService.setPassword(null, PASSWORD);
    const protectedBackup = path.join(workDir, `protected-${Date.now()}.db`);
    await run(await getDatabase(), 'VACUUM INTO ?', [protectedBackup]);
    await authService.removePassword(PASSWORD);

    await request(app).post('/api/backup/restore').attach('backup', protectedBackup, 'old.db').expect(200);

    try {
      await request(app).get('/api/expenses?year=2026&month=1').expect(401);
      await authService.login(PASSWORD);
    } finally {
      await authService.removePassword(PASSWORD);
    }
  });
});

describe('restores and the login signing key', () => {
  const RESTORES = {
    'a legacy .db file': async () => {
      const file = path.join(workDir, `key-${Date.now()}.db`);
      await run(await getDatabase(), 'VACUUM INTO ?', [file]);
      return () => backupService.restoreLegacyDatabase(file, 'old.db');
    },
    'an archive': async () => {
      const { path: archive } = await backupService.performBackup();
      return () => backupService.restoreBackup(archive);
    }
  };

  beforeAll(async () => {
    fs.mkdirSync(workDir, { recursive: true });
    await initializeDatabase();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => closeDatabase());

  test.each(Object.keys(RESTORES))('restoring %s replaces the key', async (kind) => {
    const restore = await RESTORES[kind]();
    const before = await authService.getJwtSecret();

    await restore();

    expect(await authService.getJwtSecret()).not.toBe(before);
  });

  test.each(Object.keys(RESTORES))('restoring %s changes nothing when the key cannot be written', async (kind) => {
    await setProbe('backup-state');
    const restore = await RESTORES[kind]();
    await setProbe('live-state');
    jest.spyOn(jwtSecret, 'rotateJwtSecret').mockImplementation(() => { throw new Error('secrets folder is read-only'); });

    await expect(restore()).rejects.toThrow('read-only');

    expect(await readProbe()).toBe('live-state');
  });

  test('an archive with a damaged database is refused, and the live data stays', async () => {
    const { path: archive } = await backupService.performBackup();
    const damaged = path.join(workDir, 'damaged.db');
    fs.writeFileSync(damaged, Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(8192, 0xff)]));
    await archiveUtils.createArchive(archive, [{ source: damaged, archivePath: 'database/expenses.db' }]);
    await setProbe('live-state');

    await expect(backupService.restoreBackup(archive)).rejects.toThrow();

    expect(await readProbe()).toBe('live-state');
  });

  test('an archive restore that fails later rolls back to a copy with the latest commits', async () => {
    await setProbe('backup-state');
    const restore = await RESTORES['an archive']();
    await setProbe('live-state');
    // Still only in the WAL: the case a snapshot of the main file alone would lose
    expect(fs.statSync(`${DB_PATH}-wal`).size).toBeGreaterThan(0);
    jest.spyOn(backupService, 'loadConfig').mockImplementationOnce(() => { throw new Error('restore failed midway'); });

    await expect(restore()).rejects.toThrow('restore failed midway');

    expect(await readProbe()).toBe('live-state');
  });
});
