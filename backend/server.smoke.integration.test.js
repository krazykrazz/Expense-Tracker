/**
 * Smoke tests against the real Express app from server.js.
 *
 * Unit tests of a middleware or router mount it in a hand-built app, and a hand-built app can differ from server.js in
 * mount points and order, which is how `/api/health` came to answer 401 under the password gate without any test
 * failing. These tests send requests through the app exactly as the server wires it.
 */
const request = require('supertest');
const app = require('./server');
const authService = require('./services/authService');

const PASSWORD = 'smoke-test-password';

describe('server.js wiring', () => {
  beforeAll(async () => {
    await authService.initializeDefaultUser();
  });

  describe('open mode (no password)', () => {
    test('serves protected routes and health without a token', async () => {
      await request(app).get('/api/health').expect(200);
      await request(app).get('/api/expenses?year=2026&month=1').expect(200);
    });
  });

  describe('password gate', () => {
    let accessToken;

    beforeAll(async () => {
      await authService.setPassword(null, PASSWORD);
      accessToken = (await request(app).post('/api/auth/login').send({ password: PASSWORD }).expect(200)).body.accessToken;
    });

    afterAll(async () => {
      await authService.removePassword(PASSWORD);
    });

    test('GET /api/health stays public so the container health check passes, with only status and database', async () => {
      const res = await request(app).get('/api/health').expect(200);

      expect(res.body).toEqual({ status: 'ok', database: 'connected' });
      // What the health check really sends: wget --spider
      await request(app).head('/api/health').expect(200);
      await request(app).head('/api/backup').expect(401);
    });

    test('GET /api/health gives a signed-in caller the details, and treats a bad token as anonymous', async () => {
      const signedIn = await request(app).get('/api/health').set('Authorization', `Bearer ${accessToken}`).expect(200);
      expect(signedIn.body).toEqual(expect.objectContaining({
        status: 'ok',
        database: 'connected',
        version: expect.any(String),
        uptime: expect.any(Number),
        sseConnections: expect.any(Number)
      }));

      const badToken = await request(app).get('/api/health').set('Authorization', 'Bearer not-a-token').expect(200);
      expect(badToken.body).toEqual({ status: 'ok', database: 'connected' });
    });

    test('other API routes, including /api/version, require a token', async () => {
      await request(app).get('/api/expenses?year=2026&month=1').expect(401);
      await request(app).get('/api/version').expect(401);
    });

    test('a valid token is accepted', async () => {
      await request(app)
        .get('/api/expenses?year=2026&month=1')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
    });

    test('auth status and login stay public', async () => {
      const res = await request(app).get('/api/auth/status').expect(200);

      expect(res.body.passwordRequired).toBe(true);
      await request(app).post('/api/auth/login').send({ password: 'wrong-password' }).expect(401);
    });

    test('password changes require the current password even without a bearer token', async () => {
      await request(app).put('/api/auth/password')
        .send({ currentPassword: 'wrong-password', newPassword: 'synthetic-replacement' })
        .expect(401, { error: 'Current password is incorrect' });
      await request(app).delete('/api/auth/password')
        .send({ currentPassword: 'wrong-password' })
        .expect(401, { error: 'Current password is incorrect' });
      await request(app).get('/api/expenses?year=2026&month=1')
        .set('Authorization', `Bearer ${accessToken}`).expect(200);
    });
  });

  describe('cross-site guard', () => {
    test('refuses a state-changing request the browser marks cross-site, but not reads', async () => {
      await request(app).post('/api/expenses').set('Sec-Fetch-Site', 'cross-site').send({}).expect(403);
      await request(app).get('/api/health').set('Sec-Fetch-Site', 'cross-site').expect(200);
    });
  });

  describe('request body limits', () => {
    const csv = 'x'.repeat(500 * 1024);

    test('the bank file import route accepts a 500 kB body (anything but 413)', async () => {
      const res = await request(app).post('/api/plaid/payment-methods/9/import-file').send({ csv });

      expect(res.status).not.toBe(413);
    });

    test('other routes keep the 100 kB default', async () => {
      await request(app).post('/api/expenses').send({ note: csv }).expect(413);
    });
  });
});
