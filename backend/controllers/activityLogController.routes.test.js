const request = require('supertest');

jest.mock('../repositories/activityLogRepository');
jest.mock('../repositories/settingsRepository');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

const app = require('../server');
const activityLogRepository = require('../repositories/activityLogRepository');
const settingsRepository = require('../repositories/settingsRepository');

describe('activity log routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    activityLogRepository.findRecent.mockResolvedValue([]);
    activityLogRepository.count.mockResolvedValue(0);
    activityLogRepository.getOldestEventTimestamp.mockResolvedValue(null);
    activityLogRepository.insert.mockResolvedValue({ lastID: 1 });
    settingsRepository.getMultiple.mockResolvedValue({});
    settingsRepository.setSetting.mockResolvedValue();
  });

  test('GET recent events returns parsed events and pagination metadata', async () => {
    activityLogRepository.findRecent.mockResolvedValue([{
      event_type: 'expense_added',
      entity_type: 'expense',
      entity_id: 1,
      user_action: 'Added synthetic expense',
      metadata: JSON.stringify({ source: 'test' }),
      timestamp: '2026-01-02T03:04:05.000Z'
    }]);
    activityLogRepository.count.mockResolvedValue(3);

    const res = await request(app).get('/api/activity-logs?limit=1&offset=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      events: [expect.objectContaining({ metadata: { source: 'test' } })],
      total: 3,
      limit: 1,
      offset: 2
    });
    expect(activityLogRepository.findRecent).toHaveBeenCalledWith(1, 2);
  });

  test.each([
    ['limit', '/api/activity-logs?limit=201', 'Invalid limit parameter. Must be between 1 and 200.'],
    ['offset', '/api/activity-logs?offset=-1', 'Invalid offset parameter. Must be non-negative.']
  ])('GET rejects invalid %s with its existing response', async (_label, path, error) => {
    const res = await request(app).get(path);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(activityLogRepository.findRecent).not.toHaveBeenCalled();
  });

  test('GET returns the existing safe error when event retrieval fails', async () => {
    activityLogRepository.findRecent.mockRejectedValue(new Error('synthetic database failure'));

    const res = await request(app).get('/api/activity-logs');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch activity log events' });
  });

  test('GET cleanup stats returns the service result', async () => {
    settingsRepository.getMultiple.mockResolvedValue({
      activity_log_max_age_days: '45',
      activity_log_max_count: '250'
    });
    activityLogRepository.count.mockResolvedValue(12);
    activityLogRepository.getOldestEventTimestamp.mockResolvedValue('2026-01-02T03:04:05.000Z');

    const res = await request(app).get('/api/activity-logs/stats');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      retentionDays: 45,
      maxEntries: 250,
      currentCount: 12,
      oldestEventTimestamp: '2026-01-02T03:04:05.000Z'
    }));
  });

  test('GET cleanup stats returns the existing safe error when retrieval fails', async () => {
    activityLogRepository.count.mockRejectedValue(new Error('synthetic database failure'));

    const res = await request(app).get('/api/activity-logs/stats');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch cleanup statistics' });
  });

  test('GET settings returns current retention values', async () => {
    settingsRepository.getMultiple.mockResolvedValue({
      activity_log_max_age_days: '45',
      activity_log_max_count: '250'
    });

    const res = await request(app).get('/api/activity-logs/settings');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ maxAgeDays: 45, maxCount: 250 });
  });

  test.each([
    [{ maxCount: 500 }, 'Missing required field: maxAgeDays'],
    [{ maxAgeDays: 60 }, 'Missing required field: maxCount']
  ])('PUT settings preserves the missing-field response', async (body, error) => {
    const res = await request(app).put('/api/activity-logs/settings').send(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(settingsRepository.setSetting).not.toHaveBeenCalled();
  });

  test('PUT settings without a body returns a bad-request response', async () => {
    const res = await request(app).put('/api/activity-logs/settings');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Missing required field: maxAgeDays' });
  });

  test('PUT settings preserves validation errors and success payloads', async () => {
    const invalid = await request(app)
      .put('/api/activity-logs/settings')
      .send({ maxAgeDays: 5, maxCount: 500 });

    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: 'maxAgeDays must be between 7 and 365' });
    expect(settingsRepository.setSetting).not.toHaveBeenCalled();

    const valid = await request(app)
      .put('/api/activity-logs/settings')
      .send({ maxAgeDays: 60, maxCount: 500 });

    expect(valid.status).toBe(200);
    expect(valid.body).toEqual({
      maxAgeDays: 60,
      maxCount: 500,
      message: 'Retention settings updated successfully'
    });
  });

  test('PUT settings returns the existing safe error on persistence failure', async () => {
    settingsRepository.setSetting.mockRejectedValue(new Error('synthetic database failure'));

    const res = await request(app)
      .put('/api/activity-logs/settings')
      .send({ maxAgeDays: 60, maxCount: 500 });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to update retention settings' });
  });
});
