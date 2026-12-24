/**
 * Merchant analytics routes through server.js and the central error handler.
 */
const request = require('supertest');

jest.mock('../services/merchantAnalyticsService');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

const app = require('../server');
const merchantAnalyticsService = require('../services/merchantAnalyticsService');

describe('merchant analytics routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    merchantAnalyticsService.getTopMerchants.mockResolvedValue([]);
    merchantAnalyticsService.getMerchantDetails.mockResolvedValue(null);
    merchantAnalyticsService.getMerchantTrend.mockResolvedValue([]);
    merchantAnalyticsService.getMerchantExpenses.mockResolvedValue([]);
  });

  test('GET merchants returns service results and forwards filters', async () => {
    const merchants = [{ name: 'Example Cafe', totalSpend: 20, visitCount: 2 }];
    merchantAnalyticsService.getTopMerchants.mockResolvedValue(merchants);

    const res = await request(app)
      .get('/api/analytics/merchants?period=month&sortBy=visits&includeFixedExpenses=true&year=2025&month=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(merchants);
    expect(merchantAnalyticsService.getTopMerchants).toHaveBeenCalledWith(
      { period: 'month', includeFixedExpenses: true, year: 2025, month: 2 },
      'visits'
    );
  });

  test.each([
    ['period', '/api/analytics/merchants?period=invalid', "Invalid period. Must be 'all', 'year', 'previousYear', 'month', or '3months'"],
    ['sortBy', '/api/analytics/merchants?sortBy=invalid', "Invalid sortBy. Must be 'total', 'visits', or 'average'"],
    ['details period', '/api/analytics/merchants/Example?period=invalid', "Invalid period. Must be 'all', 'year', 'previousYear', 'month', or '3months'"],
    ['trend months', '/api/analytics/merchants/Example/trend?months=0', 'Invalid months parameter. Must be a number between 1 and 60'],
    ['expenses period', '/api/analytics/merchants/Example/expenses?period=invalid', "Invalid period. Must be 'all', 'year', 'previousYear', 'month', or '3months'"]
  ])('GET rejects invalid %s with its existing response', async (_label, path, error) => {
    const res = await request(app).get(path);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });

  test('GET merchant details returns a not-found response', async () => {
    const res = await request(app).get('/api/analytics/merchants/Unknown%20Merchant');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Merchant not found' });
  });

  test('GET merchant details returns service results', async () => {
    const details = { name: 'Example Cafe', totalSpend: 20 };
    merchantAnalyticsService.getMerchantDetails.mockResolvedValue(details);

    const res = await request(app)
      .get('/api/analytics/merchants/Example%20Cafe?period=month&includeFixedExpenses=true&year=2025&month=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(details);
    expect(merchantAnalyticsService.getMerchantDetails).toHaveBeenCalledWith(
      'Example Cafe',
      { period: 'month', includeFixedExpenses: true, year: 2025, month: 2 }
    );
  });

  test('GET merchant trend returns service results and forwards filters', async () => {
    const trend = [{ year: 2025, month: 2, amount: 20 }];
    merchantAnalyticsService.getMerchantTrend.mockResolvedValue(trend);

    const res = await request(app)
      .get('/api/analytics/merchants/Example/trend?months=3&includeFixedExpenses=true');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(trend);
    expect(merchantAnalyticsService.getMerchantTrend).toHaveBeenCalledWith('Example', 3, true);
  });

  test('GET merchant expenses returns service results and forwards filters', async () => {
    const expenses = [{ id: 1, place: 'Example Cafe', amount: 20 }];
    merchantAnalyticsService.getMerchantExpenses.mockResolvedValue(expenses);

    const res = await request(app)
      .get('/api/analytics/merchants/Example%20Cafe/expenses?period=month&includeFixedExpenses=true&year=2025&month=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expenses);
    expect(merchantAnalyticsService.getMerchantExpenses).toHaveBeenCalledWith(
      'Example Cafe',
      { period: 'month', includeFixedExpenses: true, year: 2025, month: 2 }
    );
  });

  test('GET returns a generic 500 when the service fails unexpectedly', async () => {
    merchantAnalyticsService.getTopMerchants.mockRejectedValue(new Error('database internals'));

    const res = await request(app).get('/api/analytics/merchants');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });
});
