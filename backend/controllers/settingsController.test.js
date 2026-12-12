/**
 * settingsController through its routes and the central errorHandler: the service is mocked; the HTTP status and body
 * are what the client sees.
 */
const request = require('supertest');
const express = require('express');

jest.mock('../services/settingsService');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const settingsService = require('../services/settingsService');
const settingsRoutes = require('../routes/settingsRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

const app = express();
app.use(express.json());
app.use('/api/settings/timezone', settingsRoutes);
app.use(errorHandler);

describe('settings timezone routes', () => {
  beforeEach(() => jest.clearAllMocks());

  test('GET returns the business timezone', async () => {
    settingsService.getBusinessTimezone.mockResolvedValue('America/Toronto');

    const res = await request(app).get('/api/settings/timezone');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ timezone: 'America/Toronto' });
  });

  test('PUT saves a valid timezone and returns it', async () => {
    settingsService.updateBusinessTimezone.mockResolvedValue('America/New_York');

    const res = await request(app)
      .put('/api/settings/timezone')
      .send({ timezone: 'America/New_York' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ timezone: 'America/New_York' });
    expect(settingsService.updateBusinessTimezone).toHaveBeenCalledWith('America/New_York');
  });

  test.each([
    ['missing', {}],
    ['empty', { timezone: '' }],
  ])('PUT rejects a %s timezone with 400 before calling the service', async (_, body) => {
    const res = await request(app).put('/api/settings/timezone').send(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'timezone is required' });
    expect(settingsService.updateBusinessTimezone).not.toHaveBeenCalled();
  });

  test.each([
    [400, 'Invalid IANA timezone identifier: bad-tz'],
    [500, 'Failed to update business timezone'],
  ])('PUT answers a service failure with its status (%i) and message', async (status, message) => {
    settingsService.updateBusinessTimezone.mockRejectedValue(fail(message, status));

    const res = await request(app).put('/api/settings/timezone').send({ timezone: 'bad-tz' });

    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message });
  });

  test('an unexpected failure is a generic 500', async () => {
    settingsService.getBusinessTimezone.mockRejectedValue(
      new Error('SQLITE_BUSY: database is locked')
    );

    const res = await request(app).get('/api/settings/timezone');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });
});
