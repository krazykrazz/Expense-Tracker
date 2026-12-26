/**
 * @invariant Each loan balance equals its anchor less its own eligible payments in integer cents,
 * clamped to zero. Random lists exercise grouped sums, empty groups and month boundaries.
 */
const fc = require('fast-check');
const { getDatabase } = require('../database/db');
const { dbPbtOptions } = require('../test/pbtArbitraries');
const loanRepository = require('./loanRepository');
const { round2 } = require('../utils/money');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(error) {
      if (error) return reject(error);
      resolve(this.lastID);
    });
  });
}

describe('loan balance aggregate cent properties', () => {
  let db;
  const ids = [];
  const anchorCents = 100000;

  beforeAll(async () => {
    db = await getDatabase();
    for (let i = 0; i < 2; i++) {
      ids.push(await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
        [`Synthetic property ${i}`, anchorCents / 100, '2024-01-01']));
    }
    await run(db, 'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
      [ids[1], 2024, 2, anchorCents / 100, 4]);
  });

  afterAll(async () => {
    for (const id of ids) {
      await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [id]);
      await run(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [id]);
      await run(db, 'DELETE FROM loans WHERE id = ?', [id]);
    }
  });

  test('matches exact cents for anchored and unanchored loan groups', async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.record({
        loan: fc.integer({ min: 0, max: 1 }),
        cents: fc.integer({ min: 1, max: 20000 }),
        date: fc.constantFrom('2024-01-31', '2024-02-29', '2024-03-01', '2024-05-01')
      }), { maxLength: 20 }),
      async payments => {
        for (const id of ids) await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [id]);
        for (const payment of payments) {
          await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
            [ids[payment.loan], payment.cents / 100, payment.date]);
        }

        const variants = [
          { rows: await loanRepository.getAllWithCurrentBalances(), month: false },
          { rows: await loanRepository.getLoansForMonth(2024, 3), month: true }
        ];
        for (const { rows, month } of variants) {
          for (let index = 0; index < ids.length; index++) {
            const eligible = payments.filter(payment =>
              payment.loan === index &&
              (index === 0 || payment.date > '2024-02-31') &&
              (!month || payment.date <= '2024-03-31'));
            const cents = eligible.reduce((sum, payment) => sum + payment.cents, 0);
            expect(round2(rows.find(row => row.id === ids[index]).currentBalance))
              .toBe(Math.max(0, anchorCents - cents) / 100);
          }
        }
      }
    ), dbPbtOptions());
  });
});
