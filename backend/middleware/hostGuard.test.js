const express = require('express');
const request = require('supertest');

jest.mock('../config/logger', () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../services/authService', () => ({ ensureCacheInitialized: jest.fn(), isPasswordGateActive: jest.fn() }));

const authService = require('../services/authService');
const hostGuard = require('./hostGuard');

const app = express();
app.use('/api', hostGuard);
app.get('/api/backup', (req, res) => res.json({ ok: true }));
const getAs = (host) => request(app).get('/api/backup').set('Host', host);

describe('hostGuard', () => {
  const saved = process.env.ALLOWED_HOSTS;
  beforeEach(() => {
    delete process.env.ALLOWED_HOSTS;
    authService.isPasswordGateActive.mockReturnValue(false);
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.ALLOWED_HOSTS;
    else process.env.ALLOWED_HOSTS = saved;
  });

  test.each(['localhost:2424', '192.168.1.10:2424', '[::1]:2424', 'nas:2424', 'expenses.lan', 'NAS.local:2424'])(
    'without a password, accepts the local address %s',
    async (host) => {
      await getAs(host).expect(200);
    }
  );

  test.each(['evil.example:2424', '192.168.1.10.evil.example', 'local.evil.example'])(
    'without a password, refuses the public name %s',
    async (host) => {
      const res = await getAs(host).expect(403);
      expect(res.body.error).toMatch(/ALLOWED_HOSTS/);
    }
  );

  test('accepts the names in ALLOWED_HOSTS, but not their subdomains', async () => {
    process.env.ALLOWED_HOSTS = 'expenses.example, Other.example';
    await getAs('expenses.example').expect(200);
    await getAs('other.example:443').expect(200);
    await getAs('x.expenses.example').expect(403);
  });

  test('accepts any name once a password is set', async () => {
    authService.isPasswordGateActive.mockReturnValue(true);
    await getAs('evil.example').expect(200);
  });
});
