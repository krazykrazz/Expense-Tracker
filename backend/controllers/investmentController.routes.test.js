/**
 * Investment routes through server.js and the central error handler.
 */
const request = require('supertest');

jest.mock('../services/investmentService');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

const app = require('../server');
const investmentService = require('../services/investmentService');
const { fail } = require('../utils/httpError');

describe('investment routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    investmentService.getAllInvestments.mockResolvedValue([]);
    investmentService.createInvestment.mockResolvedValue({
      id: 7,
      name: 'Retirement account',
      type: 'TFSA',
      initial_value: 1250
    });
    investmentService.updateInvestment.mockResolvedValue({
      id: 7,
      name: 'Updated retirement account',
      type: 'RRSP',
      initial_value: 1250
    });
    investmentService.deleteInvestment.mockResolvedValue(true);
  });

  test('GET returns the investments from the service', async () => {
    const investments = [{ id: 7, name: 'Retirement account', currentValue: 1250 }];
    investmentService.getAllInvestments.mockResolvedValue(investments);

    const res = await request(app).get('/api/investments');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(investments);
  });

  test('GET returns a generic 500 when the service fails unexpectedly', async () => {
    investmentService.getAllInvestments.mockRejectedValue(new Error('SQLITE_BUSY: database is locked'));

    const res = await request(app).get('/api/investments');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('POST rejects missing required fields before calling the service', async () => {
    const res = await request(app).post('/api/investments').send({ name: 'Retirement account' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Name, type, and initial_value are required' });
    expect(investmentService.createInvestment).not.toHaveBeenCalled();
  });

  test('POST without a JSON body returns a 400 response', async () => {
    const res = await request(app).post('/api/investments');

    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe('string');
    expect(investmentService.createInvestment).not.toHaveBeenCalled();
  });

  test('POST returns a service validation error as a 400', async () => {
    investmentService.createInvestment.mockRejectedValue(fail('Name must not exceed 100 characters', 400));

    const res = await request(app)
      .post('/api/investments')
      .send({ name: 'A'.repeat(101), type: 'TFSA', initial_value: 1250 });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Name must not exceed 100 characters' });
  });

  test('POST returns a generic 500 when the service fails unexpectedly', async () => {
    investmentService.createInvestment.mockRejectedValue(new Error('SQLITE_BUSY: database is locked'));

    const res = await request(app)
      .post('/api/investments')
      .send({ name: 'Retirement account', type: 'TFSA', initial_value: 1250 });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('POST returns the created investment and forwards the tab ID', async () => {
    const body = { name: 'Retirement account', type: 'TFSA', initial_value: 1250 };
    const res = await request(app)
      .post('/api/investments')
      .set('X-Tab-ID', 'tab-123')
      .send(body);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: 7,
      name: 'Retirement account',
      type: 'TFSA',
      initial_value: 1250
    });
    expect(investmentService.createInvestment).toHaveBeenCalledWith(body, 'tab-123');
  });

  test('PUT rejects an invalid ID before calling the service', async () => {
    const res = await request(app)
      .put('/api/investments/not-an-id')
      .send({ name: 'Retirement account', type: 'TFSA', initial_value: 1250 });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid investment ID' });
    expect(investmentService.updateInvestment).not.toHaveBeenCalled();
  });

  test.each(['7abc', '7.5', '0', '9007199254740992'])(
    'PUT rejects a non-integer, non-positive, or unsafe ID (%s)',
    async (id) => {
      const res = await request(app)
        .put(`/api/investments/${id}`)
        .send({ name: 'Retirement account', type: 'TFSA', initial_value: 1250 });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid investment ID' });
      expect(investmentService.updateInvestment).not.toHaveBeenCalled();
    }
  );

  test('PUT rejects missing required fields before calling the service', async () => {
    const res = await request(app).put('/api/investments/7').send({ name: 'Retirement account' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Name, type, and initial_value are required' });
    expect(investmentService.updateInvestment).not.toHaveBeenCalled();
  });

  test('PUT without a JSON body returns a 400 response', async () => {
    const res = await request(app).put('/api/investments/7');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Name, type, and initial_value are required' });
    expect(investmentService.updateInvestment).not.toHaveBeenCalled();
  });

  test('PUT returns a service validation error as a 400', async () => {
    investmentService.updateInvestment.mockRejectedValue(fail('Type must be TFSA, RRSP or RESP', 400));

    const res = await request(app)
      .put('/api/investments/7')
      .send({ name: 'Retirement account', type: 'INVALID', initial_value: 1250 });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Type must be TFSA, RRSP or RESP' });
  });

  test('PUT returns a generic 500 when the service fails unexpectedly', async () => {
    investmentService.updateInvestment.mockRejectedValue(new Error('SQLITE_BUSY: database is locked'));

    const res = await request(app)
      .put('/api/investments/7')
      .send({ name: 'Retirement account', type: 'TFSA', initial_value: 1250 });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('PUT returns 404 when the service does not find an investment', async () => {
    investmentService.updateInvestment.mockResolvedValue(null);

    const res = await request(app)
      .put('/api/investments/7')
      .send({ name: 'Retirement account', type: 'TFSA', initial_value: 1250 });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Investment not found' });
  });

  test('PUT returns the updated investment', async () => {
    const body = { name: 'Updated retirement account', type: 'RRSP', initial_value: 1250 };
    const res = await request(app)
      .put('/api/investments/7')
      .set('X-Tab-ID', 'tab-456')
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 7,
      name: 'Updated retirement account',
      type: 'RRSP',
      initial_value: 1250
    });
    expect(investmentService.updateInvestment).toHaveBeenCalledWith(7, body, 'tab-456');
  });

  test('DELETE rejects an invalid ID before calling the service', async () => {
    const res = await request(app).delete('/api/investments/not-an-id');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid investment ID' });
    expect(investmentService.deleteInvestment).not.toHaveBeenCalled();
  });

  test.each(['7abc', '7.5', '0', '9007199254740992'])(
    'DELETE rejects a non-integer, non-positive, or unsafe ID (%s)',
    async (id) => {
      const res = await request(app).delete(`/api/investments/${id}`);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid investment ID' });
      expect(investmentService.deleteInvestment).not.toHaveBeenCalled();
    }
  );

  test('DELETE returns a generic 500 when the service fails unexpectedly', async () => {
    investmentService.deleteInvestment.mockRejectedValue(new Error('SQLITE_BUSY: database is locked'));

    const res = await request(app).delete('/api/investments/7');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('DELETE returns 404 when the service does not find an investment', async () => {
    investmentService.deleteInvestment.mockResolvedValue(false);

    const res = await request(app).delete('/api/investments/7');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Investment not found' });
  });

  test('DELETE returns the success response when the service deletes an investment', async () => {
    const res = await request(app).delete('/api/investments/7');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Investment deleted successfully' });
    expect(investmentService.deleteInvestment).toHaveBeenCalledWith(7, null);
  });
});
