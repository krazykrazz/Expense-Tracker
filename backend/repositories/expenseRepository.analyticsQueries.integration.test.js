/**
 * Analytics queries of expenseRepository: month totals per year in SQL, and merchant trends with a bound `months`.
 */
const { getDatabase } = require('../database/db');
const expenseRepository = require('./expenseRepository');

const run = async (sql, params = []) => {
  const db = await getDatabase();
  return new Promise((resolve, reject) => db.run(sql, params, (err) => (err ? reject(err) : resolve())));
};
const addExpense = (date, amount, place = 'Shop') => run(
  "INSERT INTO expenses (date, amount, type, week, method, place) VALUES (?, ?, 'Other', 1, 'Cash', ?)",
  [date, amount, place]
);

afterEach(async () => {
  await run('DELETE FROM expenses');
  await run('DELETE FROM fixed_expenses');
});

describe('getMonthTotalsByYear', () => {
  test('totals one calendar month per year, newest first, leaving out the excluded year and other months', async () => {
    await addExpense('2023-05-03', 10.1);
    await addExpense('2023-05-28', 20.2);
    await addExpense('2024-05-15', 5);
    await addExpense('2025-05-01', 99); // the excluded year
    await addExpense('2023-06-10', 1000); // another month

    expect(await expenseRepository.getMonthTotalsByYear(5, 2025)).toEqual([
      { year: 2024, total: 5 },
      { year: 2023, total: 30.3 }
    ]);
  });

  test('rounds to cents like the money rules elsewhere (0.1 + 0.2 is 0.3, not 0.30000000000000004)', async () => {
    await addExpense('2023-02-01', 0.1);
    await addExpense('2023-02-02', 0.2);

    expect(await expenseRepository.getMonthTotalsByYear(2, 2025)).toEqual([{ year: 2023, total: 0.3 }]);
  });

  test('is empty when no other year has data for the month', async () => {
    await addExpense('2025-05-01', 99);

    expect(await expenseRepository.getMonthTotalsByYear(5, 2025)).toEqual([]);
  });
});

describe('getMerchantTrend months', () => {
  const monthsAgo = (n) => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - n);
    return d.toISOString().slice(0, 10);
  };

  test('includes only the requested window, with the same bound value for expenses and fixed expenses', async () => {
    await addExpense(monthsAgo(1), 10, 'Cafe');
    await addExpense(monthsAgo(8), 20, 'Cafe');
    const old = new Date(monthsAgo(1));
    await run("INSERT INTO fixed_expenses (year, month, name, amount, category, payment_type) VALUES (?, ?, 'Cafe', 7, 'Other', 'Cash')",
      [old.getFullYear(), old.getMonth() + 1]);
    const older = new Date(monthsAgo(8));
    await run("INSERT INTO fixed_expenses (year, month, name, amount, category, payment_type) VALUES (?, ?, 'Cafe', 9, 'Other', 'Cash')",
      [older.getFullYear(), older.getMonth() + 1]);

    const narrow = await expenseRepository.getMerchantTrend('Cafe', 3, true);
    const wide = await expenseRepository.getMerchantTrend('Cafe', 12, true);

    expect(narrow.map(r => r.amount)).toEqual([17]);
    expect(wide.map(r => r.amount)).toEqual([29, 17]);
  });

  test.each([0, -1, 1.5, 601, '12', NaN, null])('rejects %p instead of building SQL from it', async (months) => {
    await expect(expenseRepository.getMerchantTrend('Cafe', months)).rejects.toThrow('months must be an integer');
  });
});
