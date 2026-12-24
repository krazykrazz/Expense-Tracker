/**
 * Merchant analytics routes through server.js and the central error handler.
 */
const request = require('supertest');

jest.mock('../repositories/expenseRepository');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

const app = require('../server');
const expenseRepository = require('../repositories/expenseRepository');

describe('merchant analytics routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    expenseRepository.getMerchantAnalytics.mockResolvedValue([]);
    expenseRepository.getMerchantExpenses.mockResolvedValue([]);
    expenseRepository.getMerchantTrend.mockResolvedValue([]);
  });

  test('GET merchants returns service results and forwards filters', async () => {
    const merchants = [{ name: 'Example Cafe', totalSpend: 20, visitCount: 2 }];
    expenseRepository.getMerchantAnalytics.mockResolvedValue(merchants);

    const res = await request(app)
      .get('/api/analytics/merchants?period=month&sortBy=visits&includeFixedExpenses=true&year=2025&month=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ ...merchants[0], percentOfTotal: 100 }]);
    expect(expenseRepository.getMerchantAnalytics).toHaveBeenCalledWith(
      { startDate: '2025-02-01', endDate: '2025-02-28' },
      true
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
    expect(expenseRepository.getMerchantAnalytics).not.toHaveBeenCalled();
    expect(expenseRepository.getMerchantExpenses).not.toHaveBeenCalled();
    expect(expenseRepository.getMerchantTrend).not.toHaveBeenCalled();
  });

  test('GET merchant details returns a not-found response', async () => {
    const res = await request(app).get('/api/analytics/merchants/Unknown%20Merchant');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Merchant not found' });
  });

  test('GET merchant details returns service results', async () => {
    expenseRepository.getMerchantAnalytics.mockResolvedValue([{
      name: 'Example Cafe',
      totalSpend: 20,
      visitCount: 2,
      averageSpend: 10,
      firstVisit: '2025-02-01',
      lastVisit: '2025-02-02'
    }]);
    expenseRepository.getMerchantExpenses.mockResolvedValue([{
      type: 'Food',
      amount: 20,
      method: 'Cash'
    }]);

    const res = await request(app)
      .get('/api/analytics/merchants/Example%20Cafe?period=month&includeFixedExpenses=true&year=2025&month=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({
      name: 'Example Cafe',
      totalSpend: 20,
      categoryBreakdown: [{ category: 'Food', amount: 20, count: 1, percentage: 100 }],
      paymentMethodBreakdown: [{ method: 'Cash', amount: 20, count: 1 }]
    }));
    expect(expenseRepository.getMerchantAnalytics).toHaveBeenCalledWith(
      { startDate: '2025-02-01', endDate: '2025-02-28' },
      true
    );
    expect(expenseRepository.getMerchantExpenses).toHaveBeenCalledWith(
      'Example Cafe',
      { startDate: '2025-02-01', endDate: '2025-02-28' },
      true
    );
  });

  test('GET merchant trend returns service results and forwards filters', async () => {
    const res = await request(app)
      .get('/api/analytics/merchants/Example/trend?months=3&includeFixedExpenses=true');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    expect(expenseRepository.getMerchantTrend).toHaveBeenCalledWith('Example', 3, true);
  });

  test('GET merchant expenses returns service results and forwards filters', async () => {
    const expenses = [{ id: 1, place: 'Example Cafe', amount: 20 }];
    expenseRepository.getMerchantExpenses.mockResolvedValue(expenses);

    const res = await request(app)
      .get('/api/analytics/merchants/Example%20Cafe/expenses?period=month&includeFixedExpenses=true&year=2025&month=2');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expenses);
    expect(expenseRepository.getMerchantExpenses).toHaveBeenCalledWith(
      'Example Cafe',
      { startDate: '2025-02-01', endDate: '2025-02-28' },
      true
    );
  });

  test('GET returns a generic 500 when the service fails unexpectedly', async () => {
    expenseRepository.getMerchantAnalytics.mockRejectedValue(new Error('database internals'));

    const res = await request(app).get('/api/analytics/merchants');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });
});
