const request = require('supertest');

jest.mock('../repositories/paymentMethodRepository');
jest.mock('../repositories/fixedExpenseRepository');
jest.mock('../repositories/loanRepository');
jest.mock('../repositories/plaidLinkRepository');
jest.mock('../services/activityLogService', () => ({
  logEvent: jest.fn().mockResolvedValue(),
  setSseService: jest.fn()
}));
jest.mock('../config/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()
}));

const app = require('../server');
const paymentMethodRepository = require('../repositories/paymentMethodRepository');
const fixedExpenseRepository = require('../repositories/fixedExpenseRepository');
const loanRepository = require('../repositories/loanRepository');
const plaidLinkRepository = require('../repositories/plaidLinkRepository');
const activityLogService = require('../services/activityLogService');

describe('fixed expense routes', () => {
  const entry = {
    id: 1, year: 2024, month: 2, name: 'Synthetic expense',
    amount: 10, category: 'Groceries', payment_type: 'Cash',
    payment_due_day: null, linked_loan_id: null
  };

  beforeEach(() => {
    jest.clearAllMocks();
    paymentMethodRepository.findAll.mockResolvedValue([]);
    fixedExpenseRepository.findById.mockResolvedValue(entry);
    fixedExpenseRepository.getFixedExpensesWithLoans.mockResolvedValue([entry]);
    fixedExpenseRepository.getTotalFixedExpenses.mockResolvedValue(10);
    plaidLinkRepository.findConfirmationsForFixedExpenses.mockResolvedValue(new Map());
  });

  test('monthly GET returns entries and total', async () => {
    const response = await request(app).get('/api/fixed-expenses/2024/2');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [{ ...entry, bankConfirmation: null }], total: 10 });
  });

  test.each([1899, 2101])('monthly GET rejects out-of-range year %i', async (year) => {
    const response = await request(app).get(`/api/fixed-expenses/${year}/2`);
    expect(response.status).toBe(400);
  });

  test('POST creates a fixed expense and emits its event', async () => {
    fixedExpenseRepository.createFixedExpense.mockResolvedValue(entry);
    const response = await request(app).post('/api/fixed-expenses').send(entry);
    expect(response.status).toBe(201);
    expect(response.body).toEqual(entry);
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'fixed_expense_added', 'fixed_expense', 1, expect.any(String), expect.any(Object)
    );
  });

  test('PUT updates an existing fixed expense', async () => {
    fixedExpenseRepository.updateFixedExpense.mockResolvedValue(entry);
    const response = await request(app).put('/api/fixed-expenses/1').send(entry);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(entry);
  });

  test('DELETE reports success or a missing entry', async () => {
    fixedExpenseRepository.deleteFixedExpense.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const deleted = await request(app).delete('/api/fixed-expenses/1');
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ message: 'Fixed expense deleted successfully' });
    const missing = await request(app).delete('/api/fixed-expenses/2');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Fixed expense not found' });
  });

  test('DELETE rejects a zero ID', async () => {
    const response = await request(app).delete('/api/fixed-expenses/0');
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Fixed expense ID is required' });
  });

  test('carry-forward reports when the previous month is empty', async () => {
    fixedExpenseRepository.getFixedExpenses.mockResolvedValue([]);
    const response = await request(app).post('/api/fixed-expenses/carry-forward').send({ year: 2024, month: 2 });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: 'No fixed expenses found in previous month to carry forward',
      items: [],
      count: 0
    });
  });

  test('GET by loan returns linked expenses', async () => {
    fixedExpenseRepository.getFixedExpensesByLoanId.mockResolvedValue([entry]);
    const response = await request(app).get('/api/fixed-expenses/by-loan/1');
    expect(response.status).toBe(200);
    expect(response.body).toEqual([entry]);
  });

  test.each([
    ['post', '/api/fixed-expenses', 'Year, month, name, and amount are required'],
    ['put', '/api/fixed-expenses/1', 'Name and amount are required'],
    ['post', '/api/fixed-expenses/carry-forward', 'Year and month are required']
  ])('%s %s rejects a missing body', async (method, path, error) => {
    const response = await request(app)[method](path);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error });
  });

  test('POST returns a validation error for a negative amount', async () => {
    const response = await request(app).post('/api/fixed-expenses').send({
      year: 2024, month: 2, name: 'Synthetic expense',
      amount: -1, category: 'Groceries', payment_type: 'Cash'
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('Amount must be a non-negative number');
  });

  test.each([
    [{ category: 'Invalid category' }, 'Invalid category'],
    [{ payment_due_day: 32 }, 'Payment due day must be between 1 and 31'],
    [{ linked_loan_id: 99 }, 'Invalid loan ID']
  ])('POST reports invalid input', async (changes, message) => {
    loanRepository.findById.mockResolvedValue(null);
    const response = await request(app).post('/api/fixed-expenses').send({ ...entry, ...changes });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain(message);
  });

  test('PUT reports validation errors', async () => {
    const response = await request(app).put('/api/fixed-expenses/1').send({ ...entry, amount: -1 });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('Amount must be a non-negative number');
  });

  test.each([
    ['name', { toString: null }],
    ['amount', { toString: null }],
    ['category', { toString: null }],
    ['payment_type', { toString: null }],
    ['year', { toString: null }],
    ['month', { toString: null }],
    ['payment_due_day', { toString: null }],
    ['linked_loan_id', { toString: null }]
  ])('POST rejects a non-scalar %s', async (field, value) => {
    const response = await request(app).post('/api/fixed-expenses').send({
      year: 2024, month: 2, name: 'Synthetic expense',
      amount: 10, category: 'Groceries', payment_type: 'Cash',
      [field]: value
    });
    expect(response.status).toBe(400);
  });

  test.each([
    { year: 1800, month: 2 },
    { year: { toString: null }, month: 2 }
  ])('carry-forward rejects invalid year input', async (body) => {
    const response = await request(app).post('/api/fixed-expenses/carry-forward').send(body);
    expect(response.status).toBe(400);
  });

  test('POST masks unexpected database failures', async () => {
    paymentMethodRepository.findAll.mockRejectedValue(new Error('synthetic database failure'));
    const response = await request(app).post('/api/fixed-expenses').send({
      year: 2024, month: 2, name: 'Synthetic expense',
      amount: 10, category: 'Groceries', payment_type: 'Cash'
    });
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Internal server error' });
  });
});
