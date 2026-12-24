/**
 * Property-based tests for income monetary aggregates.
 *
 * @invariant Monthly and yearly income aggregates equal the exact sum of stored cents; randomized amounts, months,
 * and categories expose floating-point accumulation errors that a few fixed examples can miss.
 */

const fc = require('fast-check');
const incomeRepository = require('./incomeRepository');
const { getDatabase } = require('../database/db');
const { dbPbtOptions } = require('../test/pbtArbitraries');

const TEST_YEAR = 9001;
const incomeRowsArbitrary = fc.array(
  fc.record({
    month: fc.integer({ min: 1, max: 12 }),
    category: fc.constantFrom('Salary', 'Freelance', 'Other'),
    cents: fc.integer({ min: 0, max: 1_000_000 })
  }),
  { minLength: 0, maxLength: 30 }
);

describe('incomeRepository monetary aggregate properties', () => {
  test('monthly gross equals the exact cent sum', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 12 }),
        incomeRowsArbitrary,
        async (month, rows) => {
          await withIncomeRows(rows, async () => {
            const expectedCents = rows
              .filter((row) => row.month === month)
              .reduce((total, row) => total + row.cents, 0);

            await expect(incomeRepository.getTotalMonthlyGross(TEST_YEAR, month)).resolves.toBe(
              expectedCents / 100
            );
          });
        }
      ),
      dbPbtOptions()
    );
  });

  test('monthly category totals equal their exact cent sums', async () => {
    await fc.assert(
      fc.asyncProperty(incomeRowsArbitrary, async (rows) => {
        await withIncomeRows(rows, async () => {
          const expected = totalsByCategory(rows.filter((row) => row.month === 1));
          await expect(incomeRepository.getIncomeByCategoryForMonth(TEST_YEAR, 1)).resolves.toEqual(
            expected
          );
        });
      }),
      dbPbtOptions()
    );
  });

  test('yearly category totals and grand total equal the exact cent sums', async () => {
    await fc.assert(
      fc.asyncProperty(incomeRowsArbitrary, async (rows) => {
        await withIncomeRows(rows, async () => {
          const byCategory = totalsByCategory(rows);
          const totalCents = rows.reduce((total, row) => total + row.cents, 0);

          await expect(incomeRepository.getIncomeByCategoryForYear(TEST_YEAR)).resolves.toEqual({
            byCategory,
            total: totalCents / 100
          });
        });
      }),
      dbPbtOptions()
    );
  });
});

function totalsByCategory(rows) {
  const centsByCategory = rows.reduce((totals, row) => {
    totals[row.category] = (totals[row.category] || 0) + row.cents;
    return totals;
  }, {});

  return Object.fromEntries(
    Object.entries(centsByCategory).map(([category, cents]) => [category, cents / 100])
  );
}

async function withIncomeRows(rows, assertion) {
  const db = await getDatabase();

  try {
    await run(db, 'DELETE FROM income_sources WHERE year = ?', [TEST_YEAR]);
    for (const [index, row] of rows.entries()) {
      await run(
        db,
        'INSERT INTO income_sources (year, month, name, category, amount) VALUES (?, ?, ?, ?, ?)',
        [TEST_YEAR, row.month, `Property income ${index}`, row.category, row.cents / 100]
      );
    }

    await assertion();
  } finally {
    await run(db, 'DELETE FROM income_sources WHERE year = ?', [TEST_YEAR]);
  }
}

function run(db, sql, params) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (error) => (error ? reject(error) : resolve()));
  });
}
