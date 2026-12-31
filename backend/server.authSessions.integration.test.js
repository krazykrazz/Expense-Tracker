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

// First: each limiter checks this only on the first request it ever gets
describe('requests that come through a proxy or tunnel', () => {
  test('do not make a rate limiter report a misconfiguration', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    const proxied = { 'X-Forwarded-For': '203.0.113.7' };

    await request(app).get('/api/auth/status').set(proxied).expect(200);
    await request(app).post('/api/sync/ticket').set(proxied).expect(200);

    expect(errors.mock.calls.flat().filter((entry) => String(entry?.code).startsWith('ERR_ERL'))).toEqual([]);
    errors.mockRestore();
  });
});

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

  test('refreshing does not revoke the previous refresh token', async () => {
    const { cookie } = await login();

    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(200);
  });

  test('a refresh token cannot be used as an access token', async () => {
    const { cookie } = await login();

    await expenses(cookie.split('=')[1]).expect(401);
  });

  test('logout without a bearer or valid refresh token still succeeds and clears the cookie', async () => {
    for (const cookie of [undefined, 'refreshToken=invalid']) {
      let logout = request(app).post('/api/auth/logout');
      if (cookie) logout = logout.set('Cookie', cookie);
      const response = await logout.expect(200, { message: 'Logged out' });
      expect(response.headers['set-cookie'][0]).toMatch(/^refreshToken=; Path=\/; Expires=/);
    }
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
    const oldSecret = await authService.getJwtSecret();

    await authService.setPassword(PASSWORD, NEW_PASSWORD);

    await expenses(accessToken).expect(401);
    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    // Not even with the new password's version: the signing key itself changed
    const { iat, exp, ...claims } = jwt.decode(accessToken);
    const { ver } = jwt.decode((await login(NEW_PASSWORD)).accessToken);
    expect(ver).not.toBe(claims.ver);
    await expenses(jwt.sign({ ...claims, ver }, oldSecret)).expect(401);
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

  test('outlives closing the browser, for as long as its token is valid', async () => {
    const { res } = await login();

    expect(res.headers['set-cookie'][0]).toMatch(/Max-Age=604800/i);
  });

  test('is Secure only when a trusted proxy says the request arrived over HTTPS', async () => {
    const plain = await request(app).post('/api/auth/login').set('X-Forwarded-Proto', 'https').send({ password: PASSWORD }).expect(200);
    app.set('trust proxy', 1);
    const proxied = await request(app).post('/api/auth/login').set('X-Forwarded-Proto', 'https').send({ password: PASSWORD }).expect(200);
    app.set('trust proxy', false);

    expect(plain.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    expect(plain.headers['set-cookie'][0]).not.toMatch(/;\s*Secure/i);
    expect(proxied.headers['set-cookie'][0]).toMatch(/;\s*Secure/i);
  });

  test('refresh also sets the secure cookie behind a trusted HTTPS proxy', async () => {
    const { cookie } = await login();
    app.set('trust proxy', 1);
    try {
      const refreshed = await request(app).post('/api/auth/refresh')
        .set('X-Forwarded-Proto', 'https').set('Cookie', cookie).expect(200);
      expect(refreshed.headers['set-cookie'][0]).toMatch(/;\s*Secure/i);
      expect(refreshed.headers['set-cookie'][0]).toMatch(/;\s*HttpOnly/i);
      expect(refreshed.headers['set-cookie'][0]).toMatch(/;\s*SameSite=Strict/i);
    } finally {
      app.set('trust proxy', false);
    }
  });
});

// Last: a tripped limiter stays tripped for 15 minutes for this IP
describe('login limiter', () => {
  test('refuses after 10 failed attempts, but only the password routes', async () => {
    const statuses = [];
    for (let attempt = 0; attempt < 12; attempt++) {
      // A made-up client address must not start a new allowance
      statuses.push((await request(app).post('/api/auth/login').set('X-Forwarded-For', `203.0.113.${attempt}`).send({ password: 'wrong-password' })).status);
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
    await request(app).get('/api/auth/status').expect(200);
    await request(app).post('/api/auth/refresh').expect(401);
    const limited = await request(app).post('/api/auth/login').send({ password: 'wrong-password' });
    expect(limited.body.error).toMatch(/Too many failed attempts/);
  });
});
