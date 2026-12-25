const fixedExpenseRepository = require('./fixedExpenseRepository');
const { getDatabase } = require('../database/db');

describe('fixed expense aggregates', () => {
  let db;

  beforeAll(async () => {
    db = await getDatabase();
  });

  beforeEach(cleanup);
  afterEach(cleanup);

  test('returns empty totals when no expenses exist for the month', async () => {
    await run(
      'INSERT INTO fixed_expenses (year, month, name, amount, category, payment_type) VALUES (?, ?, ?, ?, ?, ?)',
      [2097, 12, 'Aggregate synthetic other month', 50, 'Home', 'Bank']
    );

    await expect(fixedExpenseRepository.getTotalFixedExpenses(2097, 11)).resolves.toBe(0);
    await expect(fixedExpenseRepository.getCategoryTotals(2097, 11)).resolves.toEqual({});
    await expect(fixedExpenseRepository.getPaymentTypeTotals(2097, 11)).resolves.toEqual({});
  });

  test('groups the selected month by category and payment type', async () => {
    const rows = [
      [2097, 11, 'Aggregate synthetic one', 2, 'Home', 'Bank'],
      [2097, 11, 'Aggregate synthetic two', 3, 'Home', 'Card'],
      [2097, 11, 'Aggregate synthetic three', 4, 'Utilities', 'Bank'],
      [2097, 12, 'Aggregate synthetic other month', 50, 'Home', 'Bank'],
      [2098, 11, 'Aggregate synthetic other year', 60, 'Home', 'Bank']
    ];
    for (const row of rows) {
      await run(
        'INSERT INTO fixed_expenses (year, month, name, amount, category, payment_type) VALUES (?, ?, ?, ?, ?, ?)',
        row
      );
    }

    await expect(fixedExpenseRepository.getTotalFixedExpenses(2097, 11)).resolves.toBe(9);
    await expect(fixedExpenseRepository.getCategoryTotals(2097, 11)).resolves.toEqual({
      Home: 5,
      Utilities: 4
    });
    await expect(fixedExpenseRepository.getPaymentTypeTotals(2097, 11)).resolves.toEqual({
      Bank: 6,
      Card: 3
    });
  });

  function cleanup() {
    return run('DELETE FROM fixed_expenses WHERE name LIKE ? AND year IN (?, ?)', [
      'Aggregate synthetic %', 2097, 2098
    ]);
  }

  function run(sql, params) {
    return new Promise((resolve, reject) => {
      db.run(sql, params, (error) => error ? reject(error) : resolve());
    });
  }
});
