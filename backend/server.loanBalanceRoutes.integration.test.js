const fs = require('fs');
const os = require('os');
const path = require('path');

const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loan-balance-routes-'));
process.env.SKIP_TEST_DB = 'true';
process.env.CONFIG_DIR = configDir;
jest.resetModules();

const request = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const service = require('./services/loanBalanceService');
const loanRepository = require('./repositories/loanRepository');
const logger = require('./config/logger');
const { initializeDatabase, closeDatabase } = require('./database/db');
const { fail } = require('./utils/httpError');

const entry = { id: 7, loan_id: 3, year: 2025, month: 6, remaining_balance: 450, rate: 4 };
const call = (method, url, body) => request(app)[method](`/api/loan-balances${url}`).send(body);
const expectResponse = (response, status, body) =>
  expect([response.status, response.body]).toEqual([status, body]);
const legacyRoutes = [
  ['get', '/3', 'getBalanceHistory'],
  ['get', '/3/2025/6', 'getBalanceForMonth'],
  ['delete', '/7', 'deleteBalance'],
  ['get', '/total/history', 'getTotalDebtOverTime']
];

beforeAll(async () => {
  await initializeDatabase();
  await authService.initializeDefaultUser();
});

beforeEach(() => {
  jest.spyOn(logger, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  delete service.getBalanceForMonth;
});

afterAll(async () => {
  await closeDatabase();
  fs.rmSync(configDir, { recursive: true, force: true });
});

// The service currently lacks this method. Keep the real failure characterized as well as
// the controller's intended found/not-found branches, without fixing it in an error refactor.
function mockService(method) {
  if (method === 'getBalanceForMonth') {
    service[method] = jest.fn();
    return service[method];
  }
  return jest.spyOn(service, method);
}

describe('loan balance route characterization through server.js', () => {
  it.each([
    ['get', '/abc', undefined, 'Invalid loan ID'],
    ['get', '/abc/2025/6', undefined, 'Invalid loan ID'],
    ['get', '/3/abc/6', undefined, 'Year and month must be valid numbers'],
    ['get', '/3/2025/abc', undefined, 'Year and month must be valid numbers'],
    ['get', '/3/2025/0', undefined, 'Month must be between 1 and 12'],
    ['get', '/3/2025/13', undefined, 'Month must be between 1 and 12'],
    ['delete', '/abc', undefined, 'Invalid balance entry ID'],
    ['put', '/abc', entry, 'Invalid balance entry ID'],
    ['put', '/7', undefined, 'remaining_balance and rate are required'],
    ['put', '/7', { remaining_balance: 450 }, 'remaining_balance and rate are required'],
    ['post', '/', undefined, 'loan_id, year, month, and remaining_balance are required'],
    ['post', '/', { loan_id: 3, year: 2025, month: 6 },
      'loan_id, year, month, and remaining_balance are required']
  ])('%s %s preserves local validation', async (method, url, body, message) => {
    expectResponse(await call(method, url, body), 400, { error: message });
  });

  it.each([
    ['get', '/3', 'getBalanceHistory', [entry], 200, [entry], [3]],
    ['get', '/3', 'getBalanceHistory', [], 200, [], [3]],
    ['get', '/3/2025/6', 'getBalanceForMonth', entry, 200, entry, [3, 2025, 6]],
    ['get', '/3/2025/6', 'getBalanceForMonth', null, 404,
      { error: 'Balance entry not found for specified month' }, [3, 2025, 6]],
    ['delete', '/7', 'deleteBalance', true, 200,
      { message: 'Balance entry deleted successfully' }, [7]],
    ['delete', '/7', 'deleteBalance', false, 404, { error: 'Balance entry not found' }, [7]],
    ['get', '/total/history', 'getTotalDebtOverTime', [{ year: 2025, month: 6, total_debt: 450 }],
      200, [{ year: 2025, month: 6, total_debt: 450 }], []]
  ])('%s %s preserves service results (%s)', async (method, url, name, result, status, body, args) => {
    const mock = mockService(name).mockResolvedValue(result);
    expectResponse(await call(method, url), status, body);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(mock).toHaveBeenCalledWith(...args);
  });

  it('preserves the current missing monthly service method as a generic 500', async () => {
    expectResponse(await call('get', '/3/2025/6'), 500, { error: 'Internal server error' });
  });

  it.each(legacyRoutes)('%s %s preserves unexpected failures', async (method, url, name) => {
    mockService(name).mockRejectedValue(new Error('Synthetic database failure'));
    expectResponse(await call(method, url), 500, { error: 'Internal server error' });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it.each(legacyRoutes)('%s %s keeps typed failures at 500', async (method, url, name) => {
    mockService(name).mockRejectedValue(fail('Synthetic service refusal', 409));
    expectResponse(await call(method, url), 500, { error: 'Synthetic service refusal' });
  });

  it.each(legacyRoutes)('%s %s keeps unexposed status failures private', async (method, url, name) => {
    mockService(name).mockRejectedValue(Object.assign(new Error('Synthetic internal detail'), { status: 404 }));
    expectResponse(await call(method, url), 500, { error: 'Internal server error' });
  });

  it.each(legacyRoutes)('%s %s does not newly translate constraints', async (method, url, name) => {
    mockService(name).mockRejectedValue(Object.assign(
      new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed: synthetic.value'),
      { code: 'SQLITE_CONSTRAINT' }
    ));
    expectResponse(await call(method, url), 500, { error: 'Internal server error' });
  });

  it.each([
    ['post', '/', 'createOrUpdateBalance', 201],
    ['put', '/7', 'updateBalance', 200]
  ])('%s retains existing central error semantics', async (method, url, name, status) => {
    jest.spyOn(loanRepository, 'findById').mockResolvedValue({ id: 3, fixed_interest_rate: 4 });
    const mock = mockService(name).mockResolvedValue(entry);
    expectResponse(await call(method, url, entry), status, entry);
    mock.mockRejectedValueOnce(fail('Synthetic validation failure', 400));
    expectResponse(await call(method, url, entry), 400, { error: 'Synthetic validation failure' });
    mock.mockRejectedValueOnce(new Error('Synthetic database failure'));
    expectResponse(await call(method, url, entry), 500, { error: 'Internal server error' });
  });

  it('preserves an unknown loan and a missing variable rate on create', async () => {
    const mock = jest.spyOn(loanRepository, 'findById').mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 3, fixed_interest_rate: null });
    expectResponse(await call('post', '/', entry), 404, { error: 'Loan not found' });
    const { rate: _rate, ...withoutRate } = entry;
    expectResponse(await call('post', '/', withoutRate), 400,
      { error: 'Interest rate is required for loans without a fixed interest rate' });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('preserves a missing balance on update', async () => {
    jest.spyOn(service, 'updateBalance').mockResolvedValue(null);
    expectResponse(await call('put', '/7', entry), 404, { error: 'Balance entry not found' });
  });
});
