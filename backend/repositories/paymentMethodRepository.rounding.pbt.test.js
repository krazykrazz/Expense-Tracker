/**
 * @invariant Each grouped payment-method aggregate equals the exact integer-cent sum of eligible rows.
 * Randomized groups, date cutoffs, and nullable original costs exercise SQLite aggregation boundaries.
 */
jest.mock('../database/db', () => ({ getDatabase: jest.fn() }));

const fc = require('fast-check');
const { getDatabase } = require('../database/db');
const paymentMethodRepository = require('./paymentMethodRepository');
const { dbPbtOptions } = require('../test/pbtArbitraries');
const { createDatabase, run, closeDatabase } = require('../test/paymentMethodAggregateDatabase');

const CUTOFF = '2097-11-15';
const DATE_BY_CODE = ['2097-11-14', CUTOFF, '2097-11-16'];
const METHOD_NAMES = ['Synthetic PBT method A', 'Synthetic PBT method B', 'Synthetic PBT method C'];

describe('payment method aggregate precision', () => {
  let db;
  let methodIds;

  beforeAll(async () => {
    db = await createDatabase();
    getDatabase.mockResolvedValue(db);
    methodIds = [];
    for (const displayName of METHOD_NAMES) {
      methodIds.push(await run(
        db,
        'INSERT INTO payment_methods (type, display_name) VALUES (?, ?)',
        ['credit_card', displayName]
      ));
    }
  });

  afterAll(async () => {
    await closeDatabase(db);
    jest.clearAllMocks();
  });

  test('matches exact cent totals for each method and effective-date group', async () => {
    const expenseRows = fc.array(fc.record({
      method: fc.integer({ min: 0, max: 2 }),
      amountCents: fc.integer({ min: 0, max: 1_000_000 }),
      originalCostCents: fc.option(fc.integer({ min: 0, max: 1_000_000 }), { nil: null }),
      dateCode: fc.integer({ min: 0, max: 2 }),
      postedDateCode: fc.option(fc.integer({ min: 0, max: 2 }), { nil: null })
    }), { maxLength: 30 });
    const paymentRows = fc.array(fc.record({
      method: fc.integer({ min: 0, max: 2 }),
      amountCents: fc.integer({ min: 1, max: 1_000_000 }),
      dateCode: fc.integer({ min: 0, max: 2 })
    }), { maxLength: 30 });

    await fc.assert(
      fc.asyncProperty(expenseRows, paymentRows, async (expenses, payments) => {
        await cleanup();
        for (const row of expenses) {
          await run(
            db,
            'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
            [
              DATE_BY_CODE[row.dateCode],
              row.postedDateCode === null ? null : DATE_BY_CODE[row.postedDateCode],
              row.amountCents / 100,
              methodIds[row.method],
              row.originalCostCents === null ? null : row.originalCostCents / 100
            ]
          );
        }
        for (const row of payments) {
          await run(
            db,
            'INSERT INTO credit_card_payments (payment_method_id, amount, payment_date) VALUES (?, ?, ?)',
            [methodIds[row.method], row.amountCents / 100, DATE_BY_CODE[row.dateCode]]
          );
        }

        const expected = methodIds.map(() => ({ expenseCents: 0, paymentCents: 0 }));
        for (const row of expenses) {
          const effectiveDate = row.postedDateCode === null ? row.dateCode : row.postedDateCode;
          if (effectiveDate <= 1) {
            expected[row.method].expenseCents += row.originalCostCents ?? row.amountCents;
          }
        }
        for (const row of payments) {
          if (row.dateCode <= 1) expected[row.method].paymentCents += row.amountCents;
        }

        const results = await paymentMethodRepository.findAllWithExpenseCounts(CUTOFF);
        const byId = new Map(results.map(row => [row.id, row]));
        methodIds.forEach((id, index) => {
          expect(byId.get(id).expense_total_to_date).toBe(expected[index].expenseCents / 100);
          expect(byId.get(id).payment_total_to_date).toBe(expected[index].paymentCents / 100);
        });
      }),
      dbPbtOptions()
    );
  });

  async function cleanup() {
    for (const id of methodIds) {
      await run(db, 'DELETE FROM expenses WHERE payment_method_id = ?', [id]);
      await run(db, 'DELETE FROM credit_card_payments WHERE payment_method_id = ?', [id]);
    }
  }
});
