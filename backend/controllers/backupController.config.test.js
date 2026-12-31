/**
 * PUT /api/backup/config through its route: the backup directory is validated before anything touches the filesystem.
 */
const request = require('supertest');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const backupRoutes = require('../routes/backupRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api', backupRoutes);
app.use(errorHandler);

describe('PUT /api/backup/config', () => {
  test('refuses a directory outside the config directory without creating it', async () => {
    const outsideRoot = path.join(
      os.tmpdir(),
      `expense-tracker-outside-${process.pid}-${Date.now()}`
    );

    const res = await request(app)
      .put('/api/backup/config')
      .send({ targetPath: path.join(outsideRoot, 'nested') });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Target path must be within the configuration directory' });
    expect(fs.existsSync(outsideRoot)).toBe(false);
  });
});
