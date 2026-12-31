/**
 * Backup routes through the real app (server.js): statuses and bodies, and that no temporary file outlives a request.
 *
 * Restores replace the database file, so this runs against its own config directory. The system temp directory is
 * redirected too, so "nothing is left behind" can be checked by listing it. The name contains "backup" so CI runs it
 * serially with the other backup suites.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-routes-'));
const isolatedConfigDir = path.join(sandbox, 'config');
const isolatedTempDir = path.join(sandbox, 'tmp');
const workDir = path.join(sandbox, 'work');
[isolatedConfigDir, isolatedTempDir, workDir].forEach((dir) => fs.mkdirSync(dir));

// Setting TEMP or TMPDIR here would do nothing: a test's process.env is a copy that the os module does not read
const realTmpdir = os.tmpdir;
os.tmpdir = () => isolatedTempDir;
process.env.SKIP_TEST_DB = 'true';
process.env.CONFIG_DIR = isolatedConfigDir;
// Backup and restore routes share a limit of 5 requests an hour per client; each request below is a new client
process.env.TRUST_PROXY = '1';
jest.resetModules();

const supertest = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const backupService = require('./services/backupService');
const archiveUtils = require('./utils/archiveUtils');
const { getBackupConfigPath, getBackupPath } = require('./config/paths');
const { initializeDatabase, getDatabase, closeDatabase, DB_PATH } = require('./database/db');

let clients = 0;
const send = (method, url) => supertest(app)[method](url).set('X-Forwarded-For', `203.0.113.${++clients}`);
const upload = (content, name) => send('post', '/api/backup/restore').attach('backup', content, name);

const run = async (sql, params = []) => {
  const db = await getDatabase();
  return new Promise((resolve, reject) => { db.run(sql, params, (err) => (err ? reject(err) : resolve())); });
};
const setProbe = (value) => run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['restore_probe', value]);
const readProbe = async () => {
  const db = await getDatabase();
  return new Promise((resolve, reject) => {
    db.get("SELECT value FROM settings WHERE key = 'restore_probe'", (err, row) => (err ? reject(err) : resolve(row?.value)));
  });
};
const readBinary = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

/** Every file below the system temp directory. */
const tempFiles = () => fs.readdirSync(isolatedTempDir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name);

beforeAll(async () => {
  await initializeDatabase();
  await authService.initializeDefaultUser();
});

afterEach(() => {
  jest.restoreAllMocks();
  backupService.stopScheduler();
});

afterAll(async () => {
  await closeDatabase();
  os.tmpdir = realTmpdir;
  await fs.promises.rm(sandbox, { recursive: true, force: true, maxRetries: 3 });
});

describe('backup settings', () => {
  test('are saved and returned with the next backup time', async () => {
    const put = await send('put', '/api/backup/config').send({ enabled: true, time: '03:30', keepLastN: 5 }).expect(200);

    expect(put.body).toMatchObject({
      enabled: true, time: '03:30', keepLastN: 5, message: 'Backup configuration updated successfully'
    });
    expect(new Date(put.body.nextBackup).getMinutes()).toBe(30);
    const { message: _message, ...saved } = put.body;
    expect((await send('get', '/api/backup/config').expect(200)).body).toEqual(saved);
    expect(JSON.parse(fs.readFileSync(getBackupConfigPath(), 'utf8'))).toMatchObject({ time: '03:30', keepLastN: 5 });
  });

  test('have no next backup time while scheduled backups are off', async () => {
    const res = await send('put', '/api/backup/config').send({ enabled: false }).expect(200);

    expect(res.body.nextBackup).toBeNull();
  });
});

describe('creating and listing backups', () => {
  test('a manual backup is reported, listed and counted', async () => {
    const created = await send('post', '/api/backup/manual').expect(200);

    expect(created.body).toMatchObject({ success: true, filename: expect.stringMatching(/\.tar\.gz$/) });
    const list = await send('get', '/api/backup/list').expect(200);
    expect(list.body.map((backup) => backup.name)).toContain(created.body.filename);
    const stats = await send('get', '/api/backup/stats').expect(200);
    expect(stats.body.backupCount).toBe(list.body.length);
  });

  test.each([
    ['post', '/api/backup/manual', 'performBackup'],
    ['get', '/api/backup', 'performBackup'],
    ['get', '/api/backup/list', 'getBackupList'],
    ['get', '/api/backup/stats', 'getStorageStats'],
    ['get', '/api/backup/config', 'getConfig']
  ])('%s %s answers an unexpected failure with a generic 500', async (method, url, serviceMethod) => {
    jest.spyOn(backupService, serviceMethod).mockImplementation(() => { throw new Error('internal detail'); });

    const res = await send(method, url).expect(500);

    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('a failure the user can act on keeps its message', async () => {
    const realExistsSync = fs.existsSync;
    jest.spyOn(fs, 'existsSync').mockImplementation((file) => file !== DB_PATH && realExistsSync(file));

    const res = await send('post', '/api/backup/manual').expect(500);

    expect(res.body).toEqual({ error: 'Database file not found' });
  });
});

describe('GET /api/backup', () => {
  test('downloads a complete archive and leaves no temporary file', async () => {
    const res = await send('get', '/api/backup').buffer(true).parse(readBinary).expect(200);

    expect(res.headers['content-type']).toBe('application/gzip');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="expense-tracker-backup-v[^"]+\.tar\.gz"$/);
    const archive = path.join(workDir, 'downloaded.tar.gz');
    fs.writeFileSync(archive, res.body);
    const names = (await archiveUtils.listArchiveContents(archive)).map((entry) => entry.name);
    expect(names).toContain('database/expenses.db');
    expect(tempFiles()).toEqual([]);
  });
});

describe('POST /api/backup/restore', () => {
  let archive;

  beforeAll(async () => {
    await setProbe('backup-state');
    archive = fs.readFileSync((await backupService.performBackup(workDir)).path);
  });

  beforeEach(() => setProbe('live-state'));

  test.each(['backup.tar.gz', 'backup.tgz'])('restores an uploaded archive named %s', async (name) => {
    const res = await upload(archive, name).expect(200);

    expect(res.body).toEqual({
      success: true,
      message: `Backup restored successfully. ${res.body.filesRestored} files restored.`,
      filesRestored: expect.any(Number)
    });
    expect(res.body.filesRestored).toBeGreaterThanOrEqual(1);
    expect(await readProbe()).toBe('backup-state');
    expect(tempFiles()).toEqual([]);
  });

  test('answers 400 when no file is uploaded', async () => {
    const res = await send('post', '/api/backup/restore').expect(400);

    expect(res.body).toEqual({ error: 'No backup file uploaded' });
  });

  test.each([
    ['notes.txt', 'Invalid backup file format. Must be .tar.gz archive or .db database file.'],
    ['backup.tar.gz', 'Invalid or corrupted backup archive.'],
    ['expenses.db', 'Invalid backup file. Must be a SQLite database.']
  ])('refuses an unreadable %s, and removes the upload', async (name, error) => {
    const res = await upload(Buffer.from('neither an archive nor a database'), name).expect(400);

    expect(res.body).toEqual({ error });
    expect(await readProbe()).toBe('live-state');
    expect(tempFiles()).toEqual([]);
  });

  test('answers 404 for a .db upload when there is no live database to replace', async () => {
    const realExistsSync = fs.existsSync;
    jest.spyOn(fs, 'existsSync').mockImplementation((file) => file !== DB_PATH && realExistsSync(file));

    const res = await upload(Buffer.from('SQLite format 3\0'), 'expenses.db').expect(404);

    expect(res.body).toEqual({ error: 'Database file not found' });
    expect(tempFiles()).toEqual([]);
  });

  test.each([
    ['backup.tar.gz', 'restoreBackup', () => archive],
    ['expenses.db', 'restoreLegacyDatabase', () => Buffer.from('SQLite format 3\0')]
  ])('answers an unexpected failure restoring %s with a generic 500, and removes the upload', async (name, serviceMethod, content) => {
    let filesDuringRestore;
    jest.spyOn(backupService, serviceMethod).mockImplementation(async () => {
      filesDuringRestore = tempFiles();
      throw new Error('internal detail');
    });

    const res = await upload(content(), name).expect(500);

    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(filesDuringRestore).toHaveLength(1);
    expect(tempFiles()).toEqual([]);
  });
});

describe('POST /api/backup/restore-archive', () => {
  test('restores a backup from the backup folder and keeps the file', async () => {
    await setProbe('backup-state');
    const { filename } = await backupService.performBackup();
    await setProbe('live-state');

    const res = await send('post', '/api/backup/restore-archive').send({ filename }).expect(200);

    expect(res.body).toEqual({
      success: true,
      filesRestored: expect.any(Number),
      message: `Restore completed successfully. ${res.body.filesRestored} files restored.`
    });
    expect(await readProbe()).toBe('backup-state');
    expect(fs.existsSync(path.join(getBackupPath(), filename))).toBe(true);
  });

  test.each([
    [{}, 400, 'Backup filename is required'],
    [{ filename: 42 }, 400, 'Backup filename is required'],
    [{ filename: '../escape.tar.gz' }, 400, 'Invalid backup filename'],
    [{ filename: 'expenses.db' }, 400, 'Invalid backup file format. Expected .tar.gz archive'],
    [{ filename: 'missing.tar.gz' }, 404, 'Backup file not found']
  ])('%j answers %i', async (body, status, error) => {
    const res = await send('post', '/api/backup/restore-archive').send(body).expect(status);

    expect(res.body).toEqual({ error });
  });
});
