/**
 * Backup routes through the real app (server.js): statuses and bodies, and that no temporary file outlives a request.
 *
 * Restores replace the database file, so this runs against its own config directory. The system temp directory is
 * redirected too, so "nothing is left behind" can be checked by listing it. The name contains "backup" so CI runs it
 * serially with the other backup suites.
 */

const crypto = require('crypto');
const { once } = require('events');
const fs = require('fs');
const http = require('http');
const net = require('net');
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
const backupFileService = require('./services/backupFileService');
const archiveUtils = require('./utils/archiveUtils');
const { getBackupConfigPath, getBackupPath, getInvoicesPath } = require('./config/paths');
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

/** Directories downloads are built in. They are removed just after the response ends, so wait for that. */
const downloadDirs = () => fs.readdirSync(isolatedTempDir).filter((name) => name.startsWith('expense-tracker-download'));
const expectNoDownloadLeft = async () => {
  for (let i = 0; i < 50 && downloadDirs().length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  expect(downloadDirs()).toEqual([]);
  expect(tempFiles()).toEqual([]);
};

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

  test.each([
    ['no body', undefined, 'Backup settings are required'],
    ['an empty object', {}, 'Backup settings are required'],
    ['a cleared time', { enabled: true, time: '' }, 'Backup time must be a 24-hour time such as 02:00'],
    ['an impossible time', { enabled: true, time: '25:00' }, 'Backup time must be a 24-hour time such as 02:00'],
    ['a folder that is not text', { targetPath: 42 }, 'Backup folder must be a path']
  ])('with %s are refused before anything is saved', async (_case, body, error) => {
    const before = fs.readFileSync(getBackupConfigPath(), 'utf8');

    const res = await send('put', '/api/backup/config').send(body).expect(400);

    expect(res.body).toEqual({ error });
    expect(fs.readFileSync(getBackupConfigPath(), 'utf8')).toBe(before);
    expect(backupService.getConfig()).toEqual(JSON.parse(before));
  });

  test('saved with an unusable time fall back to the default time', () => {
    const configPath = getBackupConfigPath();
    fs.writeFileSync(configPath, JSON.stringify({ ...backupService.getConfig(), enabled: true, time: '' }));

    backupService.loadConfig();

    expect(backupService.getConfig()).toMatchObject({ enabled: true, time: '02:00' });
  });

  test('that cannot be written answer a generic 500 and stay as they were', async () => {
    const before = { ...backupService.getConfig() };
    jest.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('internal detail'); });

    const res = await send('put', '/api/backup/config').send({ keepLastN: 99 }).expect(500);

    expect(res.body).toEqual({ error: 'Internal server error' });
    expect(backupService.getConfig()).toEqual(before);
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
    expect(res.headers['content-length']).toBe(String(res.body.length));
    const archive = path.join(workDir, 'downloaded.tar.gz');
    fs.writeFileSync(archive, res.body);
    const names = (await archiveUtils.listArchiveContents(archive)).map((entry) => entry.name);
    expect(names).toContain('database/expenses.db');
    await expectNoDownloadLeft();
  });

  test.each([['If-None-Match', '*'], ['If-Match', '"other"'], ['Range', 'bytes=0-9']])(
    'sends the complete archive whatever %s asks for', async (header, value) => {
      const res = await send('get', '/api/backup').set(header, value).buffer(true).parse(readBinary).expect(200);

      expect(res.body.length).toBeGreaterThan(10);
      expect(res.headers['content-length']).toBe(String(res.body.length));
    }
  );

  test('leaves nothing behind when the backup fails', async () => {
    jest.spyOn(backupService, 'performBackup').mockRejectedValue(new Error('internal detail'));

    await send('get', '/api/backup').expect(500);

    await expectNoDownloadLeft();
  });

  test("a download this installation was stopped in the middle of is removed at startup, another installation's is not", async () => {
    const otherInstallation = path.join(isolatedTempDir, 'expense-tracker-download-0123456789ab-a1b2c3');
    fs.mkdirSync(otherInstallation);
    let stopServer;
    const download = backupFileService.withTemporaryBackup(() => new Promise((resolve) => { stopServer = resolve; }));
    for (let i = 0; i < 100 && !stopServer; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(downloadDirs()).toHaveLength(2);

    await backupFileService.removeAbandonedDownloads();

    expect(downloadDirs()).toEqual([path.basename(otherInstallation)]);
    fs.rmdirSync(otherInstallation);
    stopServer();
    await download;
  });

  test('two downloads at the same moment each get a complete archive', async () => {
    const download = () => send('get', '/api/backup').buffer(true).parse(readBinary).expect(200);

    const results = await Promise.all([download(), download()]);

    for (const [index, res] of results.entries()) {
      const archive = path.join(workDir, `concurrent-${index}.tar.gz`);
      fs.writeFileSync(archive, res.body);
      expect(await archiveUtils.verifyArchive(archive)).toMatchObject({ valid: true });
    }
    await expectNoDownloadLeft();
  });

  test('answers 500 without a server path when the archive cannot be read', async () => {
    jest.spyOn(backupService, 'performBackup').mockResolvedValue({ path: path.join(workDir, 'gone.tar.gz'), filename: 'gone.tar.gz' });

    const res = await send('get', '/api/backup').expect(500);

    expect(res.body).toEqual({ error: 'Failed to download backup' });
    await expectNoDownloadLeft();
  });

  describe('interrupted partway', () => {
    const largeInvoice = path.join(getInvoicesPath(), 'large.pdf');
    let server;
    let responses;
    let sending;

    beforeAll(async () => {
      // Random bytes do not compress, so the archive is far larger than the socket buffers
      fs.mkdirSync(path.dirname(largeInvoice), { recursive: true });
      fs.writeFileSync(largeInvoice, crypto.randomBytes(32 * 1024 * 1024));
      server = app.listen(0, '127.0.0.1');
      server.on('request', (_req, res) => {
        responses.push(res);
        res.on('pipe', (archive) => sending.push({ res, archive }));
      });
      await once(server, 'listening');
    });

    beforeEach(() => {
      responses = [];
      sending = [];
    });

    afterAll(async () => {
      fs.rmSync(largeInvoice);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    /** Hands every archive opened for a download to the test. `beforeOpen` runs once the backup is made. */
    const captureArchives = (onOpen = () => {}, beforeOpen = async () => {}) => {
      const opened = [];
      const realPerformBackup = backupService.performBackup.bind(backupService);
      const realCreateReadStream = fs.createReadStream;
      jest.spyOn(backupService, 'performBackup').mockImplementation(async (...args) => {
        const backup = await realPerformBackup(...args);
        await beforeOpen();
        // From here on, because making the backup reads files too
        jest.spyOn(fs, 'createReadStream').mockImplementation((...streamArgs) => {
          const stream = realCreateReadStream(...streamArgs);
          opened.push(stream);
          onOpen(stream);
          return stream;
        });
        return backup;
      });
      return opened;
    };

    const startDownload = async () => {
      const [res] = await once(http.get({ port: server.address().port, path: '/api/backup' }), 'response');
      res.on('error', () => {});
      return res;
    };
    test('by the client leaves no temporary file', async () => {
      const res = await startDownload();
      expect(tempFiles()).toHaveLength(1);

      res.destroy();

      await expectNoDownloadLeft();
    });

    const downloadRequest = 'GET /api/backup HTTP/1.1\r\nHost: localhost\r\n\r\n';
    /** A connection that is not read until the test resumes it. */
    const connectPaused = () => {
      const socket = net.connect(server.address().port, '127.0.0.1');
      socket.on('error', () => {});
      socket.pause();
      return socket;
    };
    const waitForSending = async (count) => {
      for (let i = 0; i < 200 && sending.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 100));
      expect(sending).toHaveLength(count);
    };
    /** Two downloads on one unread connection: the first stays in progress, the second waits its turn. */
    const startQueuedDownload = async () => {
      const socket = connectPaused();
      socket.write(downloadRequest);
      await waitForSending(1);
      socket.write(downloadRequest);
      await waitForSending(2);
      const { res, archive } = sending[1];
      expect(res).toBe(responses[1]);
      expect(res).toMatchObject({ socket: null, writableFinished: false, destroyed: false });
      return { socket, archive };
    };
    /** Makes the second backup one that fits in the response's buffer, so it is read completely while it waits. */
    const makeSecondBackupSmall = () => {
      const smallBackup = path.join(workDir, 'small.tar.gz');
      fs.writeFileSync(smallBackup, 'small');
      const realPerformBackup = backupService.performBackup.bind(backupService);
      jest.spyOn(backupService, 'performBackup')
        .mockResolvedValue({ path: smallBackup, filename: 'small.tar.gz', size: 5 })
        .mockImplementationOnce(realPerformBackup);
      return smallBackup;
    };
    const failToClose = (stream) => {
      const realDestroy = stream._destroy.bind(stream);
      stream._destroy = (error, done) => realDestroy(error, () => done(new Error('close failed')));
    };

    test('by the client while queued behind another download leaves no temporary file', async () => {
      const { socket } = await startQueuedDownload();

      socket.destroy();

      await expectNoDownloadLeft();
    });

    test('by the client while queued with the whole archive already read leaves no temporary file', async () => {
      makeSecondBackupSmall();
      const { socket, archive } = await startQueuedDownload();
      if (!archive.closed) await once(archive, 'close');

      socket.destroy();

      await expectNoDownloadLeft();
    });

    test('by the client while queued and before the archive is ready leaves no temporary file', async () => {
      let socket;
      let disconnected;
      const opened = captureArchives(() => {}, () => {
        disconnected ??= once(responses[0].req.socket, 'close');
        socket.destroy();
        return disconnected;
      });

      socket = connectPaused();
      socket.write(downloadRequest + downloadRequest);
      for (let i = 0; i < 200 && opened.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));

      expect(opened).toHaveLength(2);
      await expectNoDownloadLeft();
    });

    test('by a read error while queued behind another download closes the connection', async () => {
      const { socket, archive } = await startQueuedDownload();
      const closed = once(responses[0].req.socket, 'close');

      archive.destroy(new Error('disk error'));

      await closed;
      socket.destroy();
      await expectNoDownloadLeft();
    });

    test('by nothing but an error closing the completely read archive still arrives', async () => {
      const smallBackup = makeSecondBackupSmall();
      const realCreateReadStream = fs.createReadStream;
      jest.spyOn(fs, 'createReadStream').mockImplementation((file, ...rest) => {
        const stream = realCreateReadStream(file, ...rest);
        if (file === smallBackup) failToClose(stream);
        return stream;
      });
      const { socket, archive } = await startQueuedDownload();
      if (!archive.closed) await new Promise((resolve) => archive.once('close', resolve));

      let received = '';
      socket.on('data', (chunk) => { received = (received + chunk.toString('latin1')).slice(-1000); });
      socket.resume();
      await once(responses[1], 'finish');
      socket.end();
      await once(socket, 'close');

      expect(received).toMatch(/\r\n\r\nsmall$/);
      await expectNoDownloadLeft();
    });

    test('by the client before the archive is ready removes it, even when closing it reports an error', async () => {
      const request = http.get({ port: server.address().port, path: '/api/backup' });
      request.on('error', () => {});
      const opened = captureArchives(failToClose, async () => {
        const closed = once(responses[0], 'close');
        request.destroy();
        await closed;
      });

      for (let i = 0; i < 200 && opened.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));

      await expectNoDownloadLeft();
      expect(opened.map((stream) => stream.destroyed)).toEqual([true]);
    });

    test('by a read error before anything was sent answers 500', async () => {
      captureArchives((stream) => stream.once('open', () => stream.destroy(new Error('disk error'))));

      const res = await send('get', '/api/backup').expect(500);

      expect(res.body).toEqual({ error: 'Failed to download backup' });
      await expectNoDownloadLeft();
    });

    test('by a read error closes the connection, so the browser does not keep a truncated backup', async () => {
      const opened = captureArchives();
      const res = await startDownload();

      opened[0].destroy(new Error('disk error'));
      res.resume();
      await new Promise((resolve) => res.once('close', resolve));

      expect(res.complete).toBe(false);
      await expectNoDownloadLeft();
    });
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

describe('restoring an archive without a database', () => {
  const error = 'The backup archive contains no database. Your current data was not changed.';
  const filename = 'expense-tracker-backup-without-database.tar.gz';
  let archive;

  beforeAll(async () => {
    archive = path.join(getBackupPath(), filename);
    const invoice = path.join(workDir, 'invoice.pdf');
    fs.writeFileSync(invoice, 'an invoice');
    await archiveUtils.createArchive(archive, [{ source: invoice, archivePath: 'invoices/invoice.pdf' }]);
  });

  test('is refused with 400 when uploaded', async () => {
    const res = await upload(archive, 'backup.tar.gz').expect(400);

    expect(res.body).toEqual({ error });
    expect(tempFiles()).toEqual([]);
  });

  test('is refused with 400 when picked from the backup folder', async () => {
    const res = await send('post', '/api/backup/restore-archive').send({ filename }).expect(400);

    expect(res.body).toEqual({ error });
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
    [undefined, 400, 'Backup filename is required'],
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
