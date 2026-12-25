const request = require('supertest');

jest.mock('../repositories/incomeRepository');
jest.mock('../repositories/plaidLinkRepository');
jest.mock('../services/activityLogService', () => ({
  logEvent: jest.fn().mockResolvedValue(),
  setSseService: jest.fn()
}));
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

const app = require('../server');
const incomeRepository = require('../repositories/incomeRepository');
const plaidLinkRepository = require('../repositories/plaidLinkRepository');

describe('income routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    incomeRepository.getIncomeSources.mockResolvedValue([]);
    incomeRepository.getTotalMonthlyGross.mockResolvedValue(0);
    incomeRepository.getIncomeByCategoryForMonth.mockResolvedValue({});
    incomeRepository.getIncomeByCategoryForYear.mockResolvedValue({ byCategory: {}, total: 0 });
    incomeRepository.findById.mockResolvedValue(null);
    incomeRepository.updateIncomeSource.mockResolvedValue(null);
    incomeRepository.deleteIncomeSource.mockResolvedValue(false);
    incomeRepository.copyFromPreviousMonth.mockResolvedValue([]);
    plaidLinkRepository.findConfirmationsForIncomeSources.mockResolvedValue(new Map());
  });

  test('GET monthly returns sources, totals and bank confirmations', async () => {
    const source = { id: 12, name: 'Synthetic income', amount: 25 };
    incomeRepository.getIncomeSources.mockResolvedValue([source]);
    incomeRepository.getTotalMonthlyGross.mockResolvedValue(25);
    incomeRepository.getIncomeByCategoryForMonth.mockResolvedValue({ Other: 25 });

    const res = await request(app).get('/api/income/2024/2');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sources: [{ ...source, bankConfirmation: null }],
      total: 25,
      byCategory: { Other: 25 }
    });
    expect(incomeRepository.getIncomeSources).toHaveBeenCalledWith(2024, 2);
  });

  test.each([
    ['/api/income/invalid/2', 'Year and month must be valid numbers'],
    ['/api/income/2024/13', 'Month must be between 1 and 12'],
    ['/api/income/annual/invalid/by-category', 'Year must be a valid number']
  ])('GET validates %s', async (path, error) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });

  test('GET annual returns the category breakdown', async () => {
    incomeRepository.getIncomeByCategoryForYear.mockResolvedValue({ byCategory: { Other: 25 }, total: 25 });
    const res = await request(app).get('/api/income/annual/2024/by-category');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ byCategory: { Other: 25 }, total: 25 });
    expect(incomeRepository.getIncomeByCategoryForYear).toHaveBeenCalledWith(2024);
  });

  test.each([
    ['/api/income/2024/2', 'getIncomeSources'],
    ['/api/income/annual/2024/by-category', 'getIncomeByCategoryForYear']
  ])('GET masks an unexpected repository failure for %s', async (path, method) => {
    incomeRepository[method].mockRejectedValue(new Error('synthetic database failure'));
    const res = await request(app).get(path);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('POST creates a source and reports validation errors', async () => {
    const source = { id: 12, year: 2024, month: 2, name: 'Synthetic income', amount: 25, category: 'Other' };
    incomeRepository.createIncomeSource.mockResolvedValue(source);
    const created = await request(app).post('/api/income').send({
      year: 2024, month: 2, name: 'Synthetic income', amount: 25
    });
    expect(created.status).toBe(201);
    expect(created.body).toEqual(source);

    const missing = await request(app).post('/api/income').send({ year: 2024 });
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ error: 'Year, month, name, and amount are required' });

    const invalid = await request(app).post('/api/income').send({
      year: 2024, month: 2, name: 'Synthetic income', amount: -1
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('Amount must be a non-negative number');
  });

  test.each([
    ['post', '/api/income', 'Year, month, name, and amount are required'],
    ['put', '/api/income/12', 'Name and amount are required']
  ])('%s without a body returns a safe validation error', async (method, path, error) => {
    const res = await request(app)[method](path);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });

  test.each([
    ['name', { toString: null }, 'Name must be a string'],
    ['amount', { toString: null }, 'Amount must be a valid number'],
    ['year', { toString: null }, 'Year must be a valid number'],
    ['month', { toString: null }, 'Month must be between 1 and 12']
  ])('POST rejects a non-scalar %s without exposing coercion errors', async (field, value, error) => {
    const body = { year: 2024, month: 2, name: 'Synthetic income', amount: 25, [field]: value };
    const res = await request(app).post('/api/income').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(error);
  });

  test.each([
    ['post', '/api/income', 'createIncomeSource', { year: 2024, month: 2, name: 'Synthetic income', amount: 25 }],
    ['put', '/api/income/12', 'updateIncomeSource', { name: 'Synthetic income', amount: 25 }],
    ['post', '/api/income/2024/2/copy-previous', 'getIncomeSources', {}]
  ])('%s masks unexpected repository failures for %s', async (method, path, repositoryMethod, body) => {
    incomeRepository[repositoryMethod].mockRejectedValue(new Error('synthetic database failure'));
    const res = await request(app)[method](path).send(body);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('GET monthly returns a validation error for an out-of-range year', async () => {
    const res = await request(app).get('/api/income/1800/2');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Year must be at least 1900' });
  });

  test('PUT returns an updated source or a missing-source response', async () => {
    const source = { id: 12, name: 'Synthetic income', amount: 30, category: 'Other' };
    incomeRepository.updateIncomeSource.mockResolvedValueOnce(source);
    const updated = await request(app).put('/api/income/12').send({ name: 'Synthetic income', amount: 30 });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual(source);

    const missing = await request(app).put('/api/income/12').send({ name: 'Synthetic income', amount: 30 });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Income source not found' });

    const invalid = await request(app).put('/api/income/invalid').send({ name: 'Synthetic income', amount: 30 });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: 'Invalid income source ID' });

    const missingFields = await request(app).put('/api/income/12').send({ name: 'Synthetic income' });
    expect(missingFields.status).toBe(400);
    expect(missingFields.body).toEqual({ error: 'Name and amount are required' });
  });

  test('DELETE reports success or a missing source', async () => {
    incomeRepository.deleteIncomeSource.mockResolvedValueOnce(true);
    const deleted = await request(app).delete('/api/income/12');
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ message: 'Income source deleted successfully' });

    const missing = await request(app).delete('/api/income/12');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Income source not found' });

    const invalid = await request(app).delete('/api/income/invalid');
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: 'Invalid income source ID' });
  });

  test('DELETE reports a zero ID as invalid input', async () => {
    const res = await request(app).delete('/api/income/0');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Income source ID is required' });
  });

  test.each([
    ['/api/income/invalid/2/copy-previous', 'Year and month must be valid numbers'],
    ['/api/income/2024/13/copy-previous', 'Month must be between 1 and 12']
  ])('POST copy validates %s', async (path, error) => {
    const res = await request(app).post(path);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });

  test('POST copy reports copied, missing and already-existing sources', async () => {
    const source = { id: 12, name: 'Synthetic income', amount: 25 };
    incomeRepository.copyFromPreviousMonth.mockResolvedValueOnce([source]);
    const copied = await request(app).post('/api/income/2024/2/copy-previous');
    expect(copied.status).toBe(201);
    expect(copied.body).toEqual({ message: 'Copied 1 income source(s) from previous month', sources: [source] });

    const missing = await request(app).post('/api/income/2024/2/copy-previous');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'No income sources found in previous month to copy' });

    incomeRepository.getIncomeSources.mockResolvedValueOnce([source]);
    const existing = await request(app).post('/api/income/2024/2/copy-previous');
    expect(existing.status).toBe(400);
    expect(existing.body).toEqual({ error: 'Cannot copy from previous month. Current month already has income sources.' });
  });
});
