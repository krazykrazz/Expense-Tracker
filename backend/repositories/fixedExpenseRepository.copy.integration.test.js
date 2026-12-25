const { getDatabase, withTransaction } = require('../database/db');
const fixedExpenseRepository = require('./fixedExpenseRepository');
const fixedExpenseService = require('../services/fixedExpenseService');
const activityLogService = require('../services/activityLogService');
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');

let db;
let broadcast;

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, (error) => error ? reject(error) : resolve());
});
const all = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

beforeAll(async () => {
  db = await getDatabase();
  broadcast = jest.fn().mockResolvedValue();
  activityLogService.setSseService({ broadcast });
});

beforeEach(async () => {
  broadcast.mockClear();
  await run('DELETE FROM fixed_expenses WHERE year = 2096');
  await run("DELETE FROM activity_logs WHERE event_type = 'fixed_expenses_copied' AND metadata LIKE ?", ['%2096-02%']);
});

afterEach(async () => {
  await run('DROP TRIGGER IF EXISTS synthetic_fixed_copy_failure');
  await run('DELETE FROM fixed_expenses WHERE year = 2096');
  await run("DELETE FROM activity_logs WHERE event_type = 'fixed_expenses_copied' AND metadata LIKE ?", ['%2096-02%']);
});

afterAll(() => activityLogService.setSseService(null));

async function seedSource() {
  for (const name of ['Synthetic Alpha', 'Synthetic Beta']) {
    await fixedExpenseRepository.createFixedExpense({
      year: 2096, month: 1, name, amount: 12.34, category: 'Other',
      payment_type: 'Fixed', payment_due_day: 15
    });
  }
}

test('carry-forward preserves the copied fields and emits one event and broadcast', async () => {
  await seedSource();

  const result = await fixedExpenseService.carryForwardFixedExpenses(2096, 2, 'synthetic-tab');
  const rows = await fixedExpenseRepository.getFixedExpenses(2096, 2);
  const events = await all("SELECT event_type FROM activity_logs WHERE event_type = 'fixed_expenses_copied' AND metadata LIKE ?", ['%2096-02%']);

  expect(result.count).toBe(2);
  expect(result.items.map(({ name, amount, payment_due_day }) => ({ name, amount, payment_due_day }))).toEqual([
    { name: 'Synthetic Alpha', amount: 12.34, payment_due_day: 15 },
    { name: 'Synthetic Beta', amount: 12.34, payment_due_day: 15 }
  ]);
  expect(rows).toHaveLength(2);
  expect(events).toHaveLength(1);
  expect(broadcast).toHaveBeenCalledTimes(1);
  expect(broadcast).toHaveBeenCalledWith('fixed_expense', 'synthetic-tab');
});

test('a later insert failure rolls back copied rows without changing existing rows or emitting an event', async () => {
  await seedSource();
  await fixedExpenseRepository.createFixedExpense({
    year: 2096, month: 2, name: 'Synthetic Existing', amount: 5, category: 'Other', payment_type: 'Fixed'
  });
  await run(`CREATE TRIGGER synthetic_fixed_copy_failure BEFORE INSERT ON fixed_expenses
    WHEN NEW.year = 2096 AND NEW.month = 2 AND NEW.name = 'Synthetic Beta'
    BEGIN SELECT RAISE(ABORT, 'synthetic copy failure'); END`);

  await expect(fixedExpenseService.carryForwardFixedExpenses(2096, 2)).rejects.toThrow('synthetic copy failure');

  expect((await fixedExpenseRepository.getFixedExpenses(2096, 2)).map(row => row.name)).toEqual(['Synthetic Existing']);
  expect(await fixedExpenseRepository.getFixedExpenses(2096, 1)).toHaveLength(2);
  expect(await all("SELECT event_type FROM activity_logs WHERE event_type = 'fixed_expenses_copied' AND metadata LIKE ?", ['%2096-02%'])).toHaveLength(0);
  expect(broadcast).not.toHaveBeenCalled();
});

test('a copy joins an existing transaction and rolls back with it', async () => {
  await seedSource();

  await expect(withTransaction(db, async () => {
    const items = await fixedExpenseRepository.copyFixedExpenses(2096, 1, 2096, 2);
    expect(items).toHaveLength(2);
    throw new Error('synthetic outer failure');
  })).rejects.toThrow('synthetic outer failure');

  expect(await fixedExpenseRepository.getFixedExpenses(2096, 2)).toEqual([]);
});

test('a detached failing copy makes its enclosing transaction roll back', async () => {
  await seedSource();
  await run(`CREATE TRIGGER synthetic_fixed_copy_failure BEFORE INSERT ON fixed_expenses
    WHEN NEW.year = 2096 AND NEW.month = 2 AND NEW.name = 'Synthetic Beta'
    BEGIN SELECT RAISE(ABORT, 'synthetic copy failure'); END`);

  await expect(withTransaction(db, async () => {
    fixedExpenseRepository.copyFixedExpenses(2096, 1, 2096, 2);
  })).rejects.toThrow('synthetic copy failure');

  expect(await fixedExpenseRepository.getFixedExpenses(2096, 2)).toEqual([]);
});

test('a copy rejects a transaction on a different connection without writing', async () => {
  await seedSource();
  const otherDb = await createIsolatedTestDb();
  try {
    await expect(withTransaction(otherDb, () =>
      fixedExpenseRepository.copyFixedExpenses(2096, 1, 2096, 2)
    )).rejects.toThrow('different database connection');
    expect(await fixedExpenseRepository.getFixedExpenses(2096, 2)).toEqual([]);
  } finally {
    cleanupIsolatedTestDb(otherDb);
  }
});
