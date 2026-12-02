/**
 * Sessions through the real app: refresh, logout, password change, session cap and the login limiter.
 * Driven through server.js (see server.smoke.integration.test.js for why).
 */
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('./server');
const authService = require('./services/authService');

const PASSWORD = 'session-test-password';
const NEW_PASSWORD = 'session-test-password-2';

const cookieFrom = (res) => {
  const setCookie = res.headers['set-cookie'] || [];
  return setCookie.map(c => c.split(';')[0]).find(c => c.startsWith('refreshToken=')) || null;
};
const login = async (password = PASSWORD) => {
  const res = await request(app).post('/api/auth/login').send({ password }).expect(200);
  return { accessToken: res.body.accessToken, cookie: cookieFrom(res), res };
};
const expenses = (token) => request(app).get('/api/expenses?year=2026&month=1').set('Authorization', `Bearer ${token}`);

describe('sessions', () => {
  beforeAll(async () => {
    await authService.initializeDefaultUser();
    await authService.setPassword(null, PASSWORD);
  });

  afterAll(async () => {
    await authService.removePassword(authService.isPasswordGateActive() ? PASSWORD : NEW_PASSWORD).catch(() => {});
  });

  test('a refresh issues a new pair that keeps the session start (authAt) but has its own id', async () => {
    const { cookie } = await login();

    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(200);

    const before = jwt.decode(cookie.split('=')[1]);
    const after = jwt.decode(cookieFrom(res).split('=')[1]);
    expect(after.authAt).toBe(before.authAt);
    expect(after.jti).not.toBe(before.jti);
    await expenses(res.body.accessToken).expect(200);
  });

  test('a refresh token cannot be used as an access token', async () => {
    const { cookie } = await login();

    await expenses(cookie.split('=')[1]).expect(401);
  });

  test('logout revokes that session\'s refresh token but not another session\'s', async () => {
    const first = await login();
    const second = await login();

    await request(app).post('/api/auth/logout').set('Cookie', first.cookie).expect(200);

    await request(app).post('/api/auth/refresh').set('Cookie', first.cookie).expect(401);
    await request(app).post('/api/auth/refresh').set('Cookie', second.cookie).expect(200);
  });

  test('a refresh token older than the session cap is refused', async () => {
    const secret = await authService.getJwtSecret();
    const { cookie } = await login();
    const { iat, exp, ...claims } = jwt.decode(cookie.split('=')[1]);
    const thirtyOneDaysAgo = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const stale = jwt.sign({ ...claims, authAt: thirtyOneDaysAgo, jti: 'stale' }, secret, { expiresIn: '7d' });

    await request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${stale}`).expect(401);
  });

  test('changing the password signs out every earlier session', async () => {
    const { accessToken, cookie } = await login();
    await expenses(accessToken).expect(200);

    await authService.setPassword(PASSWORD, NEW_PASSWORD);

    await expenses(accessToken).expect(401);
    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    // The new password works and gets a working session
    const fresh = await login(NEW_PASSWORD);
    await expenses(fresh.accessToken).expect(200);
  });

  test('removing the password makes refresh refuse (the gate is off)', async () => {
    const { cookie } = await login(NEW_PASSWORD);

    await authService.removePassword(NEW_PASSWORD);

    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(401);
  });
});

describe('refresh cookie', () => {
  beforeAll(async () => {
    await authService.initializeDefaultUser();
    await authService.setPassword(null, PASSWORD);
  });

  afterAll(async () => {
    await authService.removePassword(PASSWORD);
  });

  test('is Secure only when the request arrived over HTTPS (behind a proxy)', async () => {
    const plain = await request(app).post('/api/auth/login').send({ password: PASSWORD }).expect(200);
    const proxied = await request(app).post('/api/auth/login').set('X-Forwarded-Proto', 'https').send({ password: PASSWORD }).expect(200);

    expect(plain.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(plain.headers['set-cookie'][0]).not.toMatch(/;\s*Secure/i);
    expect(proxied.headers['set-cookie'][0]).toMatch(/;\s*Secure/i);
  });
});

// Last: a tripped limiter stays tripped for 15 minutes for this IP
describe('login limiter', () => {
  test('refuses after 10 failed attempts, but only the password routes', async () => {
    const statuses = [];
    for (let attempt = 0; attempt < 12; attempt++) {
      statuses.push((await request(app).post('/api/auth/login').send({ password: 'wrong-password' })).status);
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
    await request(app).get('/api/auth/status').expect(200);
    await request(app).post('/api/auth/refresh').expect(401);
    const limited = await request(app).post('/api/auth/login').send({ password: 'wrong-password' });
    expect(limited.body.error).toMatch(/Too many failed attempts/);
  });
});
