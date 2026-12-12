/**
 * billingCycleController through its routes, the upload middleware and the central errorHandler: the service is
 * mocked; the HTTP status and body are what the client sees.
 */
const request = require('supertest');
const express = require('express');

jest.mock('../services/billingCycleHistoryService');
jest.mock('../services/activityLogService', () => ({
  logEvent: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../repositories/paymentMethodRepository', () => ({
  findById: jest.fn().mockResolvedValue(null),
}));
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const billingCycleHistoryService = require('../services/billingCycleHistoryService');
const billingCycleRoutes = require('../routes/billingCycleRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

const app = express();
app.use(express.json());
app.use('/api/payment-methods', billingCycleRoutes);
app.use(errorHandler);

const CYCLE = {
  id: 7,
  payment_method_id: 4,
  cycle_start_date: '2026-10-16',
  cycle_end_date: '2026-11-15',
};

describe('billing cycle routes', () => {
  beforeEach(() => jest.clearAllMocks());

  test('creates a cycle from a JSON body (no statement PDF)', async () => {
    billingCycleHistoryService.createBillingCycle.mockResolvedValue(CYCLE);

    const res = await request(app)
      .post('/api/payment-methods/4/billing-cycles')
      .send({ actual_statement_balance: 120.5 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ success: true, billingCycle: CYCLE });
    expect(billingCycleHistoryService.createBillingCycle).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ actual_statement_balance: 120.5 })
    );
  });

  test.each([
    ['a missing balance', {}, 'Missing required field: actual_statement_balance'],
    [
      'a negative balance',
      { actual_statement_balance: -1 },
      'Actual statement balance must be a non-negative number',
    ],
    [
      'a balance that is not a number',
      { actual_statement_balance: 'abc' },
      'Actual statement balance must be a non-negative number',
    ],
  ])('rejects %s on create with 400 before calling the service', async (_, body, error) => {
    const res = await request(app).post('/api/payment-methods/4/billing-cycles').send(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(billingCycleHistoryService.createBillingCycle).not.toHaveBeenCalled();
  });

  test.each([
    ['actual_statement_balance', 'Actual statement balance must be a non-negative number'],
    ['minimum_payment', 'Minimum payment must be a non-negative number'],
  ])('rejects a non-numeric %s on update instead of storing NaN', async (field, error) => {
    const res = await request(app)
      .put('/api/payment-methods/4/billing-cycles/7')
      .send({ [field]: 'abc' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(billingCycleHistoryService.updateBillingCycle).not.toHaveBeenCalled();
  });

  test.each([
    [404, 'Payment method not found'],
    [409, 'Billing cycle record already exists for this period'],
  ])('answers a service failure with its status (%i) and message', async (status, message) => {
    billingCycleHistoryService.createBillingCycle.mockRejectedValue(fail(message, status));

    const res = await request(app)
      .post('/api/payment-methods/4/billing-cycles')
      .send({ actual_statement_balance: 1 });

    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message });
  });

  test('answers an unexpected failure with a generic 500', async () => {
    billingCycleHistoryService.getBillingCycleHistory.mockRejectedValue(
      new Error('SQLITE_BUSY: database is locked')
    );

    const res = await request(app).get('/api/payment-methods/4/billing-cycles/history');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('rejects an invalid id with 400 naming it', async () => {
    const res = await request(app).delete('/api/payment-methods/4/billing-cycles/abc');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid billing cycle ID' });
  });
});
