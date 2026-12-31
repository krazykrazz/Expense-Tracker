const express = require('express');
const cookieParser = require('cookie-parser');
const request = require('supertest');
const authService = require('../services/authService');
const activityLogService = require('../services/activityLogService');
const logger = require('../config/logger');
const authRoutes = require('../routes/authRoutes');
const { errorHandler } = require('../middleware/errorHandler');

jest.mock('../services/authService');
jest.mock('../services/activityLogService');
jest.mock('../config/logger');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/auth', authRoutes);
  return app;
}

describe('Auth HTTP contract', () => {
  let app;

  beforeEach(() => {
    jest.clearAllMocks();
    app = createApp();
  });

  test('GET /status returns the service payload unchanged', async () => {
    const status = { passwordRequired: true, username: 'admin' };
    authService.getAuthStatus.mockResolvedValue(status);

    const response = await request(app).get('/api/auth/status').expect(200);

    expect(response.body).toEqual(status);
  });

  test('POST /login validates the password body before calling the service', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({})
      .expect(400);

    expect(response.body).toEqual({ error: 'Password is required' });
    expect(authService.login).not.toHaveBeenCalled();
  });

  test('POST /login returns an access token and an HTTP-only refresh cookie', async () => {
    authService.login.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token'
    });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ password: 'secret' })
      .expect(200);

    expect(response.body).toEqual({ accessToken: 'access-token' });
    expect(authService.login).toHaveBeenCalledWith('secret');
    expect(response.headers['set-cookie']).toEqual([
      expect.stringMatching(/^refreshToken=refresh-token; Max-Age=604800; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Strict$/)
    ]);
  });

  test('POST /refresh requires and forwards the refresh cookie', async () => {
    await request(app).post('/api/auth/refresh').expect(401, {
      error: 'Invalid refresh token'
    });
    expect(authService.refreshAccessToken).not.toHaveBeenCalled();

    authService.refreshAccessToken.mockResolvedValue({
      accessToken: 'new-access',
      refreshToken: 'new-refresh'
    });

    const response = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'refreshToken=old-refresh')
      .expect(200);

    expect(authService.refreshAccessToken).toHaveBeenCalledWith('old-refresh');
    expect(response.body).toEqual({ accessToken: 'new-access' });
    expect(response.headers['set-cookie'][0]).toMatch(/^refreshToken=new-refresh;/);
  });

  test('POST /logout clears the cookie and records the logout event', async () => {
    const response = await request(app).post('/api/auth/logout').expect(200);

    expect(response.body).toEqual({ message: 'Logged out' });
    expect(response.headers['set-cookie'][0]).toMatch(/^refreshToken=; Path=\/; Expires=/);
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'auth_logout',
      'auth',
      null,
      "User 'admin' logged out",
      { username: 'admin' }
    );
  });

  test('PUT /password requires a new password', async () => {
    await request(app)
      .put('/api/auth/password')
      .send({ currentPassword: 'current' })
      .expect(400, { error: 'New password is required' });

    expect(authService.setPassword).not.toHaveBeenCalled();
  });

  test('PUT /password treats an omitted current password as Open_Mode', async () => {
    authService.setPassword.mockResolvedValue();

    await request(app)
      .put('/api/auth/password')
      .send({ newPassword: 'replacement' })
      .expect(200, { message: 'Password updated' });

    expect(authService.setPassword).toHaveBeenCalledWith(null, 'replacement');
  });

  test('DELETE /password validates and forwards the current password', async () => {
    await request(app)
      .delete('/api/auth/password')
      .send({})
      .expect(400, { error: 'Current password is required' });

    authService.removePassword.mockResolvedValue();
    await request(app)
      .delete('/api/auth/password')
      .send({ currentPassword: 'current' })
      .expect(200, { message: 'Password removed' });

    expect(authService.removePassword).toHaveBeenCalledWith('current');
  });

  test.each([
    ['login', () => request(app).post('/api/auth/login').send({ password: 'wrong' }), 'login'],
    ['refresh', () => request(app).post('/api/auth/refresh').set('Cookie', 'refreshToken=invalid'), 'refreshAccessToken'],
    ['password update', () => request(app).put('/api/auth/password').send({ newPassword: 'short' }), 'setPassword'],
    ['password removal', () => request(app).delete('/api/auth/password').send({ currentPassword: 'wrong' }), 'removePassword']
  ])('returns the service status code for %s errors', async (_name, makeRequest, serviceMethod) => {
    authService[serviceMethod].mockRejectedValue(
      Object.assign(new Error('Invalid authentication input'), { statusCode: 401 })
    );

    const response = await makeRequest().expect(401);

    expect(response.body).toEqual({ error: 'Invalid authentication input' });
  });

  test('maps unexpected status failures to a safe 500 response', async () => {
    authService.getAuthStatus.mockRejectedValue(new Error('database secret'));

    const response = await request(app).get('/api/auth/status').expect(500);

    expect(response.body).toEqual({ error: 'Internal server error' });
    expect(logger.error).toHaveBeenCalledWith(
      'Auth: Status error',
      expect.objectContaining({ error: 'database secret' })
    );
  });

  test.each([
    ['login', () => request(app).post('/api/auth/login').send({ password: 'synthetic-password' }), 'login'],
    ['refresh', () => request(app).post('/api/auth/refresh').set('Cookie', 'refreshToken=synthetic'), 'refreshAccessToken'],
    ['password update', () => request(app).put('/api/auth/password').send({ newPassword: 'synthetic-password' }), 'setPassword'],
    ['password removal', () => request(app).delete('/api/auth/password').send({ currentPassword: 'synthetic-password' }), 'removePassword']
  ])('preserves explicit server-error responses for %s', async (_name, makeRequest, serviceMethod) => {
    authService[serviceMethod].mockRejectedValue(
      Object.assign(new Error('Admin user not found'), { statusCode: 500 })
    );

    await makeRequest().expect(500, { error: 'Admin user not found' });
    expect(logger.error).not.toHaveBeenCalled();
  });

  test.each([
    ['login', () => request(app).post('/api/auth/login').send({ password: 'synthetic-password' }), 'login', 'Login'],
    ['refresh', () => request(app).post('/api/auth/refresh').set('Cookie', 'refreshToken=synthetic'), 'refreshAccessToken', 'Refresh'],
    ['password update', () => request(app).put('/api/auth/password').send({ newPassword: 'synthetic-password' }), 'setPassword', 'Set password'],
    ['password removal', () => request(app).delete('/api/auth/password').send({ currentPassword: 'synthetic-password' }), 'removePassword', 'Remove password']
  ])('does not disclose unexpected %s errors', async (_name, makeRequest, serviceMethod, operation) => {
    authService[serviceMethod].mockRejectedValue(new Error('synthetic internal detail'));

    await makeRequest().expect(500, { error: 'Internal server error' });
    expect(logger.error).toHaveBeenCalledWith(`Auth: ${operation} error`, { error: 'synthetic internal detail' });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  test('status ignores explicit status codes and logs unexpected errors', async () => {
    authService.getAuthStatus.mockRejectedValue(Object.assign(new Error('synthetic internal detail'), { statusCode: 401 }));

    await request(app).get('/api/auth/status').expect(500, { error: 'Internal server error' });
    expect(logger.error).toHaveBeenCalledWith('Auth: Status error', { error: 'synthetic internal detail' });
  });

  test('logout ignores explicit status codes and logs unexpected response errors', async () => {
    const failingApp = express();
    failingApp.use((_req, res, next) => {
      res.clearCookie = () => { throw Object.assign(new Error('synthetic internal detail'), { statusCode: 401 }); };
      next();
    });
    failingApp.use('/api/auth', authRoutes);

    await request(failingApp).post('/api/auth/logout').expect(500, { error: 'Internal server error' });
    expect(logger.error).toHaveBeenCalledWith('Auth: Logout error', { error: 'synthetic internal detail' });
  });

  test('unexpected errors remain generic in development', async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    authService.getAuthStatus.mockRejectedValue(new Error('synthetic internal detail'));
    try {
      await request(app).get('/api/auth/status').expect(500, { error: 'Internal server error' });
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test('logout still clears the cookie if refresh-token revocation fails', async () => {
    authService.revokeRefreshToken.mockRejectedValue(new Error('synthetic revocation failure'));

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', 'refreshToken=synthetic')
      .expect(200, { message: 'Logged out' });

    expect(response.headers['set-cookie'][0]).toMatch(/^refreshToken=; Path=\/; Expires=/);
    expect(logger.error).toHaveBeenCalledWith(
      'Auth: Failed to revoke refresh token on logout',
      { error: 'synthetic revocation failure' }
    );
    expect(activityLogService.logEvent).toHaveBeenCalledTimes(1);
  });

  test('a response failure after headers are sent propagates when the error response also fails', async () => {
    authService.login.mockResolvedValue({ accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' });
    const responseError = new Error('synthetic response failure');
    const headersError = new Error('headers already sent');
    const postHeadersApp = express();
    const stderr = jest.spyOn(console, 'error').mockImplementation(() => {});
    postHeadersApp.use(express.json(), cookieParser(), (_req, res, next) => {
      res.json = jest.fn().mockImplementation(() => { throw headersError; }).mockImplementationOnce(() => {
        res.writeHead(200);
        throw responseError;
      });
      next();
    });
    postHeadersApp.use('/api/auth', authRoutes);
    postHeadersApp.use(errorHandler);

    try {
      await expect(request(postHeadersApp).post('/api/auth/login').send({ password: 'synthetic-password' }))
        .rejects.toThrow();
      expect(logger.error).toHaveBeenCalledWith('Auth: Login error', { error: responseError.message });
      expect(logger.error).toHaveBeenCalledWith('Error occurred:', expect.objectContaining({ message: headersError.message }));
    } finally {
      stderr.mockRestore();
    }
  });
});
