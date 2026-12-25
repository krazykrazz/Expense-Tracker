const request = require('supertest');

jest.mock('../repositories/investmentValueRepository');
jest.mock('../repositories/investmentRepository');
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
const valueRepository = require('../repositories/investmentValueRepository');
const investmentRepository = require('../repositories/investmentRepository');

describe('investment value routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    valueRepository.getValueHistory.mockResolvedValue([]);
    valueRepository.findByInvestmentAndMonth.mockResolvedValue(null);
    valueRepository.findById.mockResolvedValue(null);
    valueRepository.update.mockResolvedValue(null);
    valueRepository.delete.mockResolvedValue(false);
    investmentRepository.findById.mockResolvedValue({ name: 'Synthetic account' });
  });

  test('GET history returns entries and rejects an invalid investment ID', async () => {
    const success = await request(app).get('/api/investment-values/12');
    expect(success.status).toBe(200);
    expect(success.body).toEqual([]);
    expect(valueRepository.getValueHistory).toHaveBeenCalledWith(12);

    const invalid = await request(app).get('/api/investment-values/invalid');
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: 'Invalid investment ID' });
  });

  test('GET history masks unexpected repository failures', async () => {
    valueRepository.getValueHistory.mockRejectedValue(new Error('synthetic database failure'));
    const res = await request(app).get('/api/investment-values/12');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('GET history reports a zero investment ID as invalid input', async () => {
    const res = await request(app).get('/api/investment-values/0');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Investment ID is required' });
  });

  test('GET month returns a stored entry and a missing entry returns 404', async () => {
    const entry = { id: 5, investment_id: 12, year: 2026, month: 3, value: 20 };
    valueRepository.findByInvestmentAndMonth.mockResolvedValueOnce(entry);

    const found = await request(app).get('/api/investment-values/12/2026/3');
    expect(found.status).toBe(200);
    expect(found.body).toEqual(entry);
    expect(valueRepository.findByInvestmentAndMonth).toHaveBeenCalledWith(12, 2026, 3);

    const missing = await request(app).get('/api/investment-values/12/2026/3');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Value entry not found for the specified month' });
  });

  test.each([
    ['/api/investment-values/invalid/2026/3', 'Invalid investment ID'],
    ['/api/investment-values/12/invalid/3', 'Year and month must be valid numbers'],
    ['/api/investment-values/12/2026/13', 'Month must be between 1 and 12']
  ])('GET month validates %s', async (path, error) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });

  test('POST creates a value entry', async () => {
    const entry = { id: 5, investment_id: 12, year: 2026, month: 3, value: 20 };
    valueRepository.upsert.mockResolvedValue(entry);
    const res = await request(app).post('/api/investment-values').send({
      investment_id: 12, year: 2026, month: 3, value: 20
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(entry);
  });

  test('POST returns existing missing-field and service-validation errors', async () => {
    const missing = await request(app).post('/api/investment-values').send({ year: 2026 });
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ error: 'Investment ID, year, month, and value are required' });

    const invalid = await request(app).post('/api/investment-values').send({
      investment_id: 12, year: 2026, month: 13, value: 20
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({ error: 'Month must be between 1 and 12' });
  });

  test('POST without a body returns a safe validation error', async () => {
    const res = await request(app).post('/api/investment-values');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Investment ID, year, month, and value are required' });
  });

  test('POST masks unexpected repository failures', async () => {
    valueRepository.upsert.mockRejectedValue(new Error('synthetic database failure'));
    const res = await request(app).post('/api/investment-values').send({
      investment_id: 12, year: 2026, month: 3, value: 20
    });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test.each([
    ['investment_id', 'Investment ID must be a positive integer'],
    ['year', 'Year must be a valid number'],
    ['month', 'Month must be a valid number'],
    ['value', 'Value must be a valid number']
  ])('POST rejects a non-scalar %s without leaking coercion errors', async (field, error) => {
    const body = { investment_id: 12, year: 2026, month: 3, value: 20 };
    body[field] = { toString: null };
    const res = await request(app).post('/api/investment-values').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(error);
  });

  test('PUT returns the updated entry, 404 when missing, and validation errors', async () => {
    const entry = { id: 5, value: 25 };
    valueRepository.update.mockResolvedValueOnce(entry);
    const updated = await request(app).put('/api/investment-values/5').send({ value: 25 });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual(entry);

    const missing = await request(app).put('/api/investment-values/5').send({ value: 25 });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Value entry not found' });

    const invalid = await request(app).put('/api/investment-values/5').send({ value: -1 });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('Value must be a non-negative number');
  });

  test('PUT without a body returns a safe validation error', async () => {
    const res = await request(app).put('/api/investment-values/5');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Value is required' });
  });

  test('PUT masks unexpected repository failures', async () => {
    valueRepository.update.mockRejectedValue(new Error('synthetic database failure'));
    const res = await request(app).put('/api/investment-values/5').send({ value: 25 });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('PUT rejects a non-scalar value without leaking coercion errors', async () => {
    const res = await request(app).put('/api/investment-values/5').send({ value: { toString: null } });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Value must be a valid number' });
  });

  test('DELETE reports success or a missing entry', async () => {
    valueRepository.delete.mockResolvedValueOnce(true);
    const removed = await request(app).delete('/api/investment-values/5');
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ message: 'Value entry deleted successfully' });

    const missing = await request(app).delete('/api/investment-values/5');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Value entry not found' });
  });

  test('DELETE reports a zero entry ID as invalid input', async () => {
    const res = await request(app).delete('/api/investment-values/0');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Value entry ID is required' });
  });
});
