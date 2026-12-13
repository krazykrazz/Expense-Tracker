const { getDatabase } = require('../database/db');
const expenseService = require('./expenseService');
const activityLogRepository = require('../repositories/activityLogRepository');

const TEST_YEAR = 2097;

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (err) => (err ? reject(err) : resolve()));
});
const all = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
});

describe('ExpenseService.createSplitExpenses', () => {
  let db;
  const shared = { date: `${TEST_YEAR}-03-10`, place: 'Split Test Store', method: 'Cash' };

  const clean = async () => {
    await run(db, "DELETE FROM expenses WHERE strftime('%Y', date) = ?", [String(TEST_YEAR)]);
    await run(db, "DELETE FROM activity_logs WHERE entity_type = 'expense'");
  };

  beforeAll(async () => { db = await getDatabase(); });
  beforeEach(clean);
  afterAll(clean);

  test('creates one independent expense per part, sharing date, place and payment method', async () => {
    const expenses = await expenseService.createSplitExpenses(shared, [
      { type: 'Groceries', amount: 60.5, notes: 'Food' },
      { type: 'Pet Care', amount: 20 },
      { type: 'Housing', amount: '9.99', notes: 'Batteries' }
    ]);

    expect(expenses.map(e => [e.type, e.amount])).toEqual([['Groceries', 60.5], ['Pet Care', 20], ['Housing', 9.99]]);
    const rows = await all(db, 'SELECT type, amount, notes, place, date, method, payment_method_id FROM expenses WHERE place = ? ORDER BY id', ['Split Test Store']);
    expect(rows).toHaveLength(3);
    expect(rows.every(r => r.date === shared.date && r.method === 'Cash' && r.payment_method_id)).toBe(true);
    expect(rows.map(r => r.notes)).toEqual(['Food', null, 'Batteries']);
  });

  test('logs an expense_added event for every part so other tabs refresh', async () => {
    const expenses = await expenseService.createSplitExpenses(shared, [
      { type: 'Groceries', amount: 10 },
      { type: 'Gifts', amount: 5 }
    ]);

    const events = await activityLogRepository.findRecent(10, 0);
    const added = events.filter(e => e.event_type === 'expense_added').map(e => e.entity_id);
    expect(added.sort()).toEqual(expenses.map(e => e.id).sort());
  });

  test('creates nothing when one part is invalid', async () => {
    await expect(expenseService.createSplitExpenses(shared, [
      { type: 'Groceries', amount: 10 },
      { type: 'Not A Category', amount: 5 }
    ])).rejects.toMatchObject({ statusCode: 400 });

    expect(await all(db, 'SELECT id FROM expenses WHERE place = ?', ['Split Test Store'])).toHaveLength(0);
  });

  test('rolls back the parts already written when a later insert fails', async () => {
    const expenseRepository = require('../repositories/expenseRepository');
    const create = expenseRepository.create.bind(expenseRepository);
    let calls = 0;
    const spy = jest.spyOn(expenseRepository, 'create').mockImplementation((expense, conn) => {
      if (++calls === 2) throw new Error('Injected insert failure');
      return create(expense, conn);
    });

    try {
      await expect(expenseService.createSplitExpenses(shared, [
        { type: 'Groceries', amount: 10 },
        { type: 'Gifts', amount: 5 }
      ])).rejects.toThrow('Injected insert failure');
    } finally {
      spy.mockRestore();
    }

    expect(await all(db, 'SELECT id FROM expenses WHERE place = ?', ['Split Test Store'])).toHaveLength(0);
  });

  test.each([
    ['no parts', undefined],
    ['a single part', [{ type: 'Groceries', amount: 10 }]],
    ['a part that is not an object', [{ type: 'Groceries', amount: 10 }, null]]
  ])('rejects %s with 400', async (_label, parts) => {
    await expect(expenseService.createSplitExpenses(shared, parts)).rejects.toMatchObject({ statusCode: 400 });
  });

  test('rejects an unknown payment method with 400', async () => {
    await expect(expenseService.createSplitExpenses({ ...shared, method: undefined, payment_method_id: 999999 }, [
      { type: 'Groceries', amount: 10 },
      { type: 'Gifts', amount: 5 }
    ])).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('Payment method') });
  });
});
