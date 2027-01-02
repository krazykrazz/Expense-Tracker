const fs = require('fs');
const os = require('os');
const path = require('path');

const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-routes-'));
process.env.SKIP_TEST_DB = 'true';
process.env.CONFIG_DIR = configDir;
jest.resetModules();

const request = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const activityLogService = require('./services/activityLogService');
const budgetRepository = require('./repositories/budgetRepository');
const { initializeDatabase, getDatabase, closeDatabase } = require('./database/db');

const CATEGORY_MESSAGE = 'Budget can only be set for Automotive, Clothing, Dining Out, Entertainment, Gas, ' +
  'Gifts, Groceries, Housing, Insurance, Personal Care, Pet Care, Recreation Activities, Subscriptions, ' +
  'Utilities, Other categories';
const AMOUNT_ERROR = {
  code: 'INVALID_BUDGET_AMOUNT',
  message: 'Budget limit must be a positive number greater than zero',
  details: { field: 'limit', constraint: 'must be > 0' }
};
const DATE_ERROR = { code: 'INVALID_DATE', message: 'Invalid year or month specified' };
const DATE_REQUIRED = { code: 'INVALID_DATE', message: 'Year and month query parameters are required' };
const NOT_FOUND = { code: 'BUDGET_NOT_FOUND', message: 'Budget not found' };
const invalidRequest = (message) => ({ code: 'INVALID_REQUEST', message });

const budget = { year: 2031, month: 5, category: 'Groceries', limit: 400 };
const copy = { sourceYear: 2031, sourceMonth: 5, targetYear: 2031, targetMonth: 7 };

const call = (method, url, body) => request(app)[method](`/api/budgets${url}`).send(body);
const expectResponse = (response, status, body) =>
  expect([response.status, response.body]).toEqual([status, body]);
const expectError = (response, status, error) => expectResponse(response, status, { error });
const run = async (sql, params = []) => {
  const db = await getDatabase();
  return new Promise((resolve, reject) => db.run(sql, params, err => (err ? reject(err) : resolve())));
};
const createBudget = async (overrides = {}) =>
  (await call('post', '', { ...budget, ...overrides }).expect(201)).body;

beforeAll(async () => {
  await initializeDatabase();
  await authService.initializeDefaultUser();
});

beforeEach(async () => {
  await run('DELETE FROM budgets');
  await run('DELETE FROM activity_logs');
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
  fs.rmSync(configDir, { recursive: true, force: true });
});

describe('budget route characterization through server.js', () => {
  it.each([
    ['get', '', undefined, DATE_REQUIRED],
    ['get', '?year=2031', undefined, DATE_REQUIRED],
    ['get', '?year=2031&month=13', undefined, DATE_ERROR],
    ['get', '/summary?month=5', undefined, DATE_REQUIRED],
    ['get', '/summary?year=abc&month=5', undefined, DATE_ERROR],
    ['get', '/history?year=2031', undefined, DATE_REQUIRED],
    ['get', '/history?year=2031&month=0', undefined, DATE_ERROR],
    ['get', '/history?year=2031&month=5&months=4', undefined,
      invalidRequest('Period must be 3, 6, or 12 months')],
    ['get', '/history?year=2031&month=5&months=abc', undefined,
      invalidRequest('Period must be 3, 6, or 12 months')],
    ['get', '/suggest?year=2031&month=5', undefined,
      invalidRequest('Year, month, and category query parameters are required')],
    ['get', '/suggest?year=2031&month=13&category=Nope', undefined, DATE_ERROR],
    ['get', '/suggest?year=2031&month=5&category=Nope', undefined,
      { code: 'INVALID_CATEGORY', message: CATEGORY_MESSAGE }],
    ['post', '', {}, invalidRequest('Year, month, category, and limit are required')],
    ['post', '', { ...budget, limit: null }, invalidRequest('Year, month, category, and limit are required')],
    ['post', '', { ...budget, month: 13 }, DATE_ERROR],
    ['post', '', { ...budget, category: 'Tax - Medical' },
      { code: 'INVALID_CATEGORY', message: CATEGORY_MESSAGE }],
    ['post', '', { ...budget, limit: -1 }, AMOUNT_ERROR],
    ['put', '/abc', { limit: 10 }, invalidRequest('Invalid budget ID')],
    ['put', '/1', {}, invalidRequest('Limit is required')],
    ['put', '/1', { limit: 0 }, AMOUNT_ERROR],
    ['delete', '/abc', undefined, invalidRequest('Invalid budget ID')],
    ['post', '/copy', { sourceYear: 2031 },
      invalidRequest('sourceYear, sourceMonth, targetYear, and targetMonth are required')],
    ['post', '/copy', { ...copy, targetMonth: 13 }, DATE_ERROR],
    ['post', '/copy', copy, { code: 'NO_BUDGETS_TO_COPY', message: 'No budgets found in source month' }]
  ])('%s "%s" %j answers 400', async (method, url, body, error) => {
    expectError(await call(method, url, body), 400, error);
  });

  it.each([
    ['put', '/999999', { limit: 10 }],
    ['delete', '/999999', undefined]
  ])('%s %s answers 404 for a missing budget', async (method, url, body) => {
    expectError(await call(method, url, body), 404, NOT_FOUND);
  });

  it('answers 409 for a duplicate budget', async () => {
    await createBudget();
    expectError(await call('post', '', budget), 409, {
      code: 'DUPLICATE_BUDGET',
      message: 'A budget already exists for this category and month'
    });
  });

  it('answers 409 when the copy target has budgets', async () => {
    await createBudget();
    await createBudget({ month: 7 });
    expectError(await call('post', '/copy', copy), 409, {
      code: 'COPY_CONFLICT',
      message: 'Target month already has budgets. Set overwrite=true to replace.'
    });
  });

  it.each([
    ['get', '?year=2031&month=5', undefined, 'findByYearMonth', 500, 'INTERNAL_ERROR'],
    ['get', '/summary?year=2031&month=5', undefined, 'findByYearMonth', 500, 'INTERNAL_ERROR'],
    ['get', '/history?year=2031&month=5', undefined, 'findByYearMonth', 500, 'INTERNAL_ERROR'],
    ['delete', '/1', undefined, 'findById', 500, 'INTERNAL_ERROR'],
    ['post', '', budget, 'create', 400, 'INVALID_REQUEST'],
    ['put', '/1', { limit: 10 }, 'findById', 400, 'INVALID_REQUEST'],
    ['post', '/copy', copy, 'findByYearMonth', 400, 'INVALID_REQUEST']
  ])('%s "%s" keeps its answer to an unexpected failure', async (method, url, body, repositoryMethod, status, code) => {
    jest.spyOn(budgetRepository, repositoryMethod).mockRejectedValue(new Error('Synthetic database failure'));
    expectError(await call(method, url, body), status, { code, message: 'Synthetic database failure' });
  });

  it('answers 500 when a suggestion fails unexpectedly', async () => {
    const budgetService = require('./services/budgetService');
    jest.spyOn(budgetService, 'getSpentAmount').mockRejectedValue(new Error('Synthetic database failure'));
    expectError(await call('get', '/suggest?year=2031&month=5&category=Groceries'), 500,
      { code: 'INTERNAL_ERROR', message: 'Synthetic database failure' });
  });

  it.each([
    ['post', '', "Cannot destructure property 'year' of 'req.body' as it is undefined."],
    ['put', '/1', "Cannot destructure property 'limit' of 'req.body' as it is undefined."],
    ['post', '/copy', "Cannot destructure property 'sourceYear' of 'req.body' as it is undefined."]
  ])('%s "%s" without a body answers 400 with the TypeError text', async (method, url, message) => {
    expectError(await request(app)[method](`/api/budgets${url}`), 400, invalidRequest(message));
  });

  it('stores a string limit but answers 400, as the activity message cannot format it', async () => {
    expectError(await call('post', '', { ...budget, limit: '400' }), 400,
      invalidRequest('limit.toFixed is not a function'));
    const { body } = await call('get', '?year=2031&month=5').expect(200);
    expect(body.budgets).toMatchObject([{ category: 'Groceries', limit: 400 }]);
  });

  it('serves reads, writes one activity event per write and deletes with an empty 204', async () => {
    const logEvent = jest.spyOn(activityLogService, 'logEvent');
    const created = await createBudget();
    expect(created).toMatchObject(budget);

    const updated = await call('put', `/${created.id}`, { limit: 450 }).expect(200);
    expect(updated.body).toMatchObject({ id: created.id, limit: 450 });

    const list = await call('get', '?year=2031&month=5').expect(200);
    expect(list.body.budgets).toMatchObject([{ id: created.id, spent: 0 }]);

    const summary = await call('get', '/summary?year=2031&month=5').expect(200);
    expect(summary.body).toMatchObject({ totalBudgeted: 450, totalSpent: 0, totalBudgets: 1 });

    const history = await call('get', '/history?year=2031&month=5&months=3').expect(200);
    expect(history.body.period).toEqual({ start: '2031-03-01', end: '2031-05-01', months: 3 });

    const suggestion = await call('get', '/suggest?year=2031&month=5&category=Groceries').expect(200);
    expect(suggestion.body).toEqual(
      { category: 'Groceries', suggestedAmount: 0, averageSpending: 0, basedOnMonths: 6 });

    expectResponse(await call('post', '/copy', copy), 200, { copied: 1, skipped: 0, overwritten: 0 });

    const deleted = await call('delete', `/${created.id}`).expect(204);
    expect(deleted.text).toBe('');

    expect(logEvent.mock.calls.map(([eventType]) => eventType))
      .toEqual(['budget_added', 'budget_updated', 'budgets_copied', 'budget_deleted']);
  });
});
