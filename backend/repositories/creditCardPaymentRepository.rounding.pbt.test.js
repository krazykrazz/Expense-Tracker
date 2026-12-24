/**
 * @invariant A range total equals the exact sum of payment cents; random lists exercise varied lengths and
 * decimal combinations that can expose floating-point aggregation drift.
 */
const fc = require('fast-check');
const { getDatabase } = require('../database/db');
const { dbPbtOptions } = require('../test/pbtArbitraries');
const creditCardPaymentRepository = require('./creditCardPaymentRepository');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(error) {
      if (error) {
        reject(error);
        return;
      }

      resolve(this.lastID);
    });
  });
}

describe('CreditCardPaymentRepository total rounding', () => {
  let db;
  let paymentMethodId;

  beforeAll(async () => {
    db = await getDatabase();
    paymentMethodId = await run(
      db,
      'INSERT INTO payment_methods (type, display_name, full_name) VALUES (?, ?, ?)',
      ['credit_card', `P1-M rounding PBT ${process.pid} ${Date.now()}`, 'P1-M rounding PBT']
    );
  });

  afterAll(async () => {
    if (!paymentMethodId) return;

    await run(db, 'DELETE FROM credit_card_payments WHERE payment_method_id = ?', [paymentMethodId]);
    await run(db, 'DELETE FROM payment_methods WHERE id = ?', [paymentMethodId]);
  });

  test('returns the exact cent sum for generated payment lists', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 10 }),
        async (paymentCents) => {
          await run(db, 'DELETE FROM credit_card_payments WHERE payment_method_id = ?', [paymentMethodId]);

          for (const cents of paymentCents) {
            await creditCardPaymentRepository.create({
              payment_method_id: paymentMethodId,
              amount: cents / 100,
              payment_date: '2024-03-15'
            });
          }

          const expected = paymentCents.reduce((total, cents) => total + cents, 0) / 100;
          const actual = await creditCardPaymentRepository.getTotalPayments(
            paymentMethodId,
            '2024-03-15',
            '2024-03-15'
          );

          expect(actual).toBe(expected);
          return true;
        }
      ),
      dbPbtOptions()
    );
  });
});
