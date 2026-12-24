/**
 * scripts/resetPassword.js run as its own process while the app is running, as `docker exec` does. Both use the normal
 * database path in their own config directory: the shared test database is recreated by every process that opens it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

process.env.SKIP_TEST_DB = 'true';
process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'password-reset-'));
jest.resetModules();

const request = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const settingsRepository = require('./repositories/settingsRepository');
const { initializeDatabase, closeDatabase } = require('./database/db');

const PASSWORD = 'forgotten-password';
// `env` is explicit because Jest gives tests a copy of process.env, which a child process would not see
const runReset = () => promisify(execFile)(process.execPath, ['scripts/resetPassword.js'], { cwd: __dirname, env: process.env });
const login = (password) => request(app).post('/api/auth/login').send({ password });
const readWith = (token) => request(app).get('/api/expenses?year=2026&month=1').set('Authorization', `Bearer ${token}`);

describe('password reset from the server', () => {
  beforeAll(async () => {
    await initializeDatabase();
    await authService.initializeDefaultUser();
  });

  afterAll(async () => {
    await closeDatabase();
    fs.rmSync(process.env.CONFIG_DIR, { recursive: true, force: true });
  });

  test('refuses when no password is set, and leaves the app open', async () => {
    await expect(runReset()).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('no password is set') });

    expect((await request(app).get('/api/auth/status').expect(200)).body.passwordRequired).toBe(false);
  });

  test('the running app then accepts only the temporary password, and earlier sessions end', async () => {
    await authService.setPassword(null, PASSWORD);
    const before = await login(PASSWORD).expect(200);

    const { stdout } = await runReset();
    const temporary = stdout.match(/^Temporary password: (\S+)$/m)[1];
    // Nothing else is printed, such as startup log lines
    expect(stdout.trim().split('\n')).toHaveLength(2);

    await login(PASSWORD).expect(401);
    const after = await login(temporary).expect(200);
    await readWith(after.body.accessToken).expect(200);
    await readWith(before.body.accessToken).expect(401);
    await request(app).post('/api/auth/refresh').set('Cookie', before.headers['set-cookie'][0].split(';')[0]).expect(401);

    await authService.removePassword(temporary);
  });

  test('a failure while saving keeps the old password', async () => {
    await authService.setPassword(null, PASSWORD);
    jest.spyOn(settingsRepository, 'setSetting').mockRejectedValueOnce(new Error('disk full'));

    await expect(authService.resetPassword()).rejects.toThrow('disk full');

    await login(PASSWORD).expect(200);
    await authService.removePassword(PASSWORD);
  });
});
