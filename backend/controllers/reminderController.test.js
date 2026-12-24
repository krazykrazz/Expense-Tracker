/**
 * reminderController through its routes and the central errorHandler: the services are mocked; the HTTP status and
 * body are what the client sees.
 */
const request = require('supertest');
const express = require('express');

jest.mock('../services/reminderService');
jest.mock('../services/autoPaymentLoggerService');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const reminderService = require('../services/reminderService');
const autoPaymentLoggerService = require('../services/autoPaymentLoggerService');
const reminderRoutes = require('../routes/reminderRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use('/api/reminders', reminderRoutes);
app.use(errorHandler);

const endpoints = [
  ['status', () => reminderService.getReminderStatus],
  ['auto-log-suggestions', () => autoPaymentLoggerService.getPendingAutoLogSuggestions],
];

describe('reminder routes', () => {
  beforeEach(() => jest.clearAllMocks());

  test('GET status returns the reminder status for the month', async () => {
    const status = { missingInvestments: 1, missingLoans: 0, investments: [{ id: 3, hasValue: false }] };
    reminderService.getReminderStatus.mockResolvedValue(status);

    const res = await request(app).get('/api/reminders/status/2026/3');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(status);
    expect(reminderService.getReminderStatus).toHaveBeenCalledWith(2026, 3);
  });

  test('GET auto-log-suggestions returns the suggestions for the month', async () => {
    const suggestions = [{ fixedExpenseId: 7, loanId: 2, amount: 450 }];
    autoPaymentLoggerService.getPendingAutoLogSuggestions.mockResolvedValue(suggestions);

    const res = await request(app).get('/api/reminders/auto-log-suggestions/2026/12');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(suggestions);
    expect(autoPaymentLoggerService.getPendingAutoLogSuggestions).toHaveBeenCalledWith(2026, 12);
  });

  describe.each(endpoints)('GET %s', (path, serviceMethod) => {
    test.each([
      ['abc', '3', 'Invalid year or month'],
      ['2026', 'x', 'Invalid year or month'],
      ['2026', '0', 'Month must be between 1 and 12'],
      ['2026', '13', 'Month must be between 1 and 12'],
    ])('rejects year %s month %s with 400 before calling the service', async (year, month, message) => {
      const res = await request(app).get(`/api/reminders/${path}/${year}/${month}`);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: message });
      expect(serviceMethod()).not.toHaveBeenCalled();
    });

    test('an unexpected service failure is a generic 500', async () => {
      serviceMethod().mockRejectedValue(new Error('SQLITE_BUSY: database is locked'));

      const res = await request(app).get(`/api/reminders/${path}/2026/3`);

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
    });
  });
});
