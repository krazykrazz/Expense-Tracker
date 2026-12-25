/**
 * @invariant Monthly fixed-expense sums equal integer-cent sums, overall and by category and payment type.
 * Randomized values and groups exercise floating-point accumulation and period isolation.
 */
const fc = require('fast-check');
const fixedExpenseRepository = require('./fixedExpenseRepository');
const { getDatabase } = require('../database/db');
const { dbPbtOptions } = require('../test/pbtArbitraries');

describe('fixed expense aggregate precision', () => {
  test('rounds a floating-point-sensitive sum in every aggregate', async () => {
    await withExpenses([
      { month: 11, cents: 10, category: 'Home', paymentType: 'Bank' },
      { month: 11, cents: 20, category: 'Home', paymentType: 'Bank' }
    ], async () => {
      await expect(fixedExpenseRepository.getTotalFixedExpenses(2097, 11)).resolves.toBe(0.3);
      await expect(fixedExpenseRepository.getCategoryTotals(2097, 11)).resolves.toEqual({ Home: 0.3 });
      await expect(fixedExpenseRepository.getPaymentTypeTotals(2097, 11)).resolves.toEqual({ Bank: 0.3 });
    });
  });

  test('matches exact cent totals for each selected group', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({
          month: fc.integer({ min: 10, max: 12 }),
          cents: fc.integer({ min: 0, max: 1_000_000 }),
          category: fc.constantFrom('Home', 'Utilities'),
          paymentType: fc.constantFrom('Bank', 'Card')
        }), { maxLength: 30 }),
        async (rows) => {
          await withExpenses(rows, async () => {
            const selected = rows.filter(row => row.month === 11);
            const categories = {};
            const paymentTypes = {};
            let total = 0;
            for (const row of selected) {
              total += row.cents;
              categories[row.category] = (categories[row.category] || 0) + row.cents;
              paymentTypes[row.paymentType] = (paymentTypes[row.paymentType] || 0) + row.cents;
            }
            const dollars = groups => Object.fromEntries(
              Object.entries(groups).map(([key, cents]) => [key, cents / 100])
            );
            await expect(fixedExpenseRepository.getTotalFixedExpenses(2097, 11)).resolves.toBe(total / 100);
            await expect(fixedExpenseRepository.getCategoryTotals(2097, 11)).resolves.toEqual(dollars(categories));
            await expect(fixedExpenseRepository.getPaymentTypeTotals(2097, 11)).resolves.toEqual(dollars(paymentTypes));
          });
        }
      ),
      dbPbtOptions()
    );
  });
});

async function withExpenses(rows, assertion) {
  const db = await getDatabase();
  const run = (sql, params) => new Promise((resolve, reject) => {
    db.run(sql, params, error => error ? reject(error) : resolve());
  });
  const cleanup = () => run('DELETE FROM fixed_expenses WHERE year = ? AND name LIKE ?', [
    2097, 'Aggregate PBT %'
  ]);
  try {
    await cleanup();
    for (const [index, row] of rows.entries()) {
      await run(
        'INSERT INTO fixed_expenses (year, month, name, amount, category, payment_type) VALUES (?, ?, ?, ?, ?, ?)',
        [2097, row.month, `Aggregate PBT ${index}`, row.cents / 100, row.category, row.paymentType]
      );
    }
    await assertion();
  } finally {
    await cleanup();
  }
}
