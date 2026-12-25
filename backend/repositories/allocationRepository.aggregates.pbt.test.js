/**
 * @invariant Stored monthly allocation totals equal the exact sum of cents within each month. Randomized
 * amounts and months exercise binary floating-point accumulation and grouping across a year boundary.
 */
const fc = require('fast-check');
const allocationRepository = require('./allocationRepository');
const { getDatabase } = require('../database/db');
const { dbPbtOptions } = require('../test/pbtArbitraries');

const TEST_YEAR = 2098;
const monthIndex = (year, month) => year * 12 + month - 1;

describe('allocationRepository monthly totals', () => {
  test('returns only stored months in the inclusive cross-year range', async () => {
    await withAllocations([
      { year: TEST_YEAR, month: 10, cents: 100 },
      { year: TEST_YEAR, month: 11, cents: 250 },
      { year: TEST_YEAR + 1, month: 1, cents: 400 },
      { year: TEST_YEAR + 1, month: 2, cents: 500 }
    ], async () => {
      const rows = await allocationRepository.sumByMonthRange(
        monthIndex(TEST_YEAR, 11),
        monthIndex(TEST_YEAR + 1, 1)
      );
      expect(sortRows(rows)).toEqual([
        { year: TEST_YEAR, month: 11, total: 2.5 },
        { year: TEST_YEAR + 1, month: 1, total: 4 }
      ]);
      await expect(allocationRepository.sumByMonthRange(
        monthIndex(TEST_YEAR, 12), monthIndex(TEST_YEAR, 12)
      )).resolves.toEqual([]);
    });
  });

  test('returns exact cents for a floating-point-sensitive sum', async () => {
    await withAllocations([
      { year: TEST_YEAR, month: 12, cents: 10 },
      { year: TEST_YEAR, month: 12, cents: 20 }
    ], async () => {
      await expect(allocationRepository.sumByMonthRange(
        monthIndex(TEST_YEAR, 12), monthIndex(TEST_YEAR, 12)
      )).resolves.toEqual([{ year: TEST_YEAR, month: 12, total: 0.3 }]);
    });
  });

  test('matches integer-cent totals for every month in the range', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({
          year: fc.integer({ min: TEST_YEAR, max: TEST_YEAR + 1 }),
          month: fc.integer({ min: 1, max: 12 }),
          cents: fc.integer({ min: 1, max: 1_000_000 })
        }), { maxLength: 30 }),
        async (rows) => {
          await withAllocations(rows, async () => {
            const start = monthIndex(TEST_YEAR, 11);
            const end = monthIndex(TEST_YEAR + 1, 2);
            const totals = new Map();
            for (const row of rows) {
              const index = monthIndex(row.year, row.month);
              if (index >= start && index <= end) {
                totals.set(index, (totals.get(index) || 0) + row.cents);
              }
            }
            const expected = [...totals.entries()]
              .sort(([a], [b]) => a - b)
              .map(([index, cents]) => ({
                year: Math.floor(index / 12),
                month: (index % 12) + 1,
                total: cents / 100
              }));
            const actual = await allocationRepository.sumByMonthRange(start, end);
            expect(sortRows(actual)).toEqual(expected);
          });
        }
      ),
      dbPbtOptions()
    );
  });
});

function sortRows(rows) {
  return rows.sort((a, b) => monthIndex(a.year, a.month) - monthIndex(b.year, b.month));
}

async function withAllocations(rows, assertion) {
  const db = await getDatabase();
  try {
    await run(db, 'DELETE FROM budget_allocations WHERE year IN (?, ?)', [TEST_YEAR, TEST_YEAR + 1]);
    for (const [index, row] of rows.entries()) {
      await run(
        db,
        'INSERT INTO budget_allocations (year, month, name, amount) VALUES (?, ?, ?, ?)',
        [row.year, row.month, `Synthetic allocation ${index}`, row.cents / 100]
      );
    }
    await assertion();
  } finally {
    await run(db, 'DELETE FROM budget_allocations WHERE year IN (?, ?)', [TEST_YEAR, TEST_YEAR + 1]);
  }
}

function run(db, sql, params) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (error) => (error ? reject(error) : resolve()));
  });
}
