/**
 * Restore upload limits: an oversized upload is refused with 413, and so is an archive that would unpack to too much.
 *
 * NOTE: The limits are mocked to tiny values; the real ones are 2 GB (upload) and 8 GB (unpacked). The backup
 * controller needs the real database file, so this skips the in-memory test database.
 */

process.env.SKIP_TEST_DB = 'true';

jest.mock('../config/requestLimits', () => ({
  ...jest.requireActual('../config/requestLimits'),
  RESTORE_UPLOAD_MAX_BYTES: 2048,
  RESTORE_EXTRACTED_MAX_BYTES: 4096
}));

const request = require('supertest');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tar = require('tar');
const backupRoutes = require('../routes/backupRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api', backupRoutes);
app.use(errorHandler);

describe('POST /api/backup/restore limits', () => {
  let workDir;

  beforeAll(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-limits-'));
  });

  afterAll(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('refuses an upload larger than the limit with 413', async () => {
    const res = await request(app)
      .post('/api/backup/restore')
      .attach('backup', Buffer.alloc(4096, 1), 'backup.tar.gz')
      .expect(413);

    expect(res.body.error).toMatch(/too large/);
  });

  test('refuses an archive whose contents unpack to more than the limit, before extracting it', async () => {
    // Compresses to a few hundred bytes but would unpack to 64 kB
    fs.writeFileSync(path.join(workDir, 'big.txt'), Buffer.alloc(64 * 1024, 'a'));
    const archive = path.join(workDir, 'bomb.tar.gz');
    await tar.create({ gzip: true, file: archive, cwd: workDir }, ['big.txt']);
    expect(fs.statSync(archive).size).toBeLessThan(2048);

    const res = await request(app)
      .post('/api/backup/restore')
      .attach('backup', fs.readFileSync(archive), 'bomb.tar.gz')
      .expect(413);

    expect(res.body.error).toMatch(/unpacks to more than/);
  });
});
