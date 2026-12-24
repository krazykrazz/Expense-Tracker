const express = require('express');
const request = require('supertest');

jest.mock('../config/logger', () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const crossSiteGuard = require('./crossSiteGuard');

const app = () => {
  const server = express();
  server.use('/api', crossSiteGuard);
  server.all('/api/thing', (req, res) => res.json({ ok: true }));
  return server;
};

describe('crossSiteGuard', () => {
  const saved = process.env.CORS_ORIGIN;
  afterEach(() => {
    if (saved === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = saved;
  });

  test('refuses a change a page on another site sent, whatever the method', async () => {
    for (const method of ['post', 'put', 'delete', 'patch']) {
      const res = await request(app())[method]('/api/thing').set('Sec-Fetch-Site', 'cross-site').set('Origin', 'https://evil.example');
      expect(res.status).toBe(403);
    }
  });

  test('refuses a change sent by another app on the same machine or parent domain', async () => {
    await request(app()).post('/api/thing').set('Sec-Fetch-Site', 'same-site').expect(403);
  });

  // Browsers leave Sec-Fetch-Site out on a plain-HTTP LAN address, so Origin has to give the other site away
  test.each([
    ['another site', 'https://evil.example'],
    ['another port on this host', 'http://192.168.1.10:8080'],
    ['a sandboxed page', 'null']
  ])('without Sec-Fetch-Site, refuses a change from %s', async (label, origin) => {
    await request(app()).post('/api/thing').set('Host', '192.168.1.10:2424').set('Origin', origin).expect(403);
  });

  test.each([
    ['192.168.1.10:2424', 'http://192.168.1.10:2424'],
    ['Expenses.lan', 'http://expenses.lan'],
    ['expenses.example:443', 'https://expenses.example']
  ])('without Sec-Fetch-Site, accepts the app\'s own page on %s', async (host, origin) => {
    await request(app()).post('/api/thing').set('Host', host).set('Origin', origin).expect(200);
  });

  test('lets through the app\'s own requests, reads, and clients that send neither header', async () => {
    await request(app()).post('/api/thing').set('Sec-Fetch-Site', 'same-origin').set('Origin', 'http://proxy-name').expect(200);
    await request(app()).post('/api/thing').expect(200);
    await request(app()).get('/api/thing').set('Sec-Fetch-Site', 'cross-site').expect(200);
  });

  test('allows the origin configured in CORS_ORIGIN', async () => {
    process.env.CORS_ORIGIN = 'https://expenses.example';
    await request(app()).post('/api/thing').set('Sec-Fetch-Site', 'cross-site').set('Origin', 'https://expenses.example').expect(200);
    await request(app()).post('/api/thing').set('Sec-Fetch-Site', 'cross-site').set('Origin', 'https://evil.example').expect(403);
  });
});
