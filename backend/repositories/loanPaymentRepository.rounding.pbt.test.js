/**
 * @invariant Each loan and month aggregate equals its integer-cent sum. Random payment lists exercise
 * combinations of cent amounts, loan identities, empty groups and month boundaries.
 */
const fc = require('fast-check');
const { getDatabase } = require('../database/db');
const { dbPbtOptions } = require('../test/pbtArbitraries');
const loanPaymentRepository = require('./loanPaymentRepository');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(error) {
      if (error) return reject(error);
      resolve(this.lastID);
    });
  });
}

describe('loan payment aggregate cent properties', () => {
  let db;
  const loanIds = [];
  const dates = ['2023-12-31', '2024-01-31', '2024-02-01', '2024-02-29', '2024-03-01', '2025-01-01'];

  beforeAll(async () => {
    db = await getDatabase();
    for (let i = 0; i < 2; i++) {
      loanIds.push(await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
        [`Synthetic property ${i}`, 1000, '2023-01-01']));
    }
  });

  afterAll(async () => {
    for (const id of loanIds) {
      await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [id]);
      await run(db, 'DELETE FROM loans WHERE id = ?', [id]);
    }
  });

  test('matches exact cents across loans, dates and empty groups', async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.record({
        loan: fc.integer({ min: 0, max: 1 }),
        cents: fc.integer({ min: 1, max: 100000 }),
        date: fc.constantFrom(...dates)
      }), { maxLength: 20 }),
      async (payments) => {
        for (const id of loanIds) {
          await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [id]);
        }
        for (const payment of payments) {
          await loanPaymentRepository.create({
            loan_id: loanIds[payment.loan], amount: payment.cents / 100, payment_date: payment.date
          });
        }

        for (let index = 0; index < loanIds.length; index++) {
          const own = payments.filter(payment => payment.loan === index);
          const total = rows => rows.reduce((sum, payment) => sum + payment.cents, 0) / 100;
          expect(await loanPaymentRepository.getTotalPayments(loanIds[index])).toBe(total(own));
          expect(await loanPaymentRepository.getTotalPaymentsAfterMonth(loanIds[index], 2024, 2))
            .toBe(total(own.filter(payment => payment.date > '2024-02-31')));
        }

        const expected = new Map();
        for (const payment of payments) {
          const key = `${loanIds[payment.loan]}-${payment.date.slice(0, 7)}`;
          expected.set(key, (expected.get(key) || 0) + payment.cents);
        }
        const actual = (await loanPaymentRepository.getMonthlyTotalsByLoan())
          .filter(row => loanIds.includes(row.loan_id));
        expect(actual).toHaveLength(expected.size);
        for (const row of actual) {
          const key = `${row.loan_id}-${row.year}-${String(row.month).padStart(2, '0')}`;
          expect(expected.has(key)).toBe(true);
          expect(row.total).toBe(expected.get(key) / 100);
        }
      }
    ), dbPbtOptions());
  });
});
