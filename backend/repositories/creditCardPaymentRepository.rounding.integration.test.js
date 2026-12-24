const { getDatabase } = require('../database/db');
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

describe('CreditCardPaymentRepository payment totals', () => {
  let db;
  let paymentMethodId;

  beforeAll(async () => {
    db = await getDatabase();
    paymentMethodId = await run(
      db,
      'INSERT INTO payment_methods (type, display_name, full_name) VALUES (?, ?, ?)',
      ['credit_card', `P1-M aggregate ${process.pid} ${Date.now()}`, 'P1-M aggregate']
    );
  });

  afterAll(async () => {
    if (!paymentMethodId) return;

    await run(db, 'DELETE FROM credit_card_payments WHERE payment_method_id = ?', [paymentMethodId]);
    await run(db, 'DELETE FROM payment_methods WHERE id = ?', [paymentMethodId]);
  });

  test('sums payments in the inclusive date range and returns zero for an empty range', async () => {
    await creditCardPaymentRepository.create({
      payment_method_id: paymentMethodId,
      amount: 12.34,
      payment_date: '2024-01-01'
    });
    await creditCardPaymentRepository.create({
      payment_method_id: paymentMethodId,
      amount: 21.02,
      payment_date: '2024-01-31'
    });
    await creditCardPaymentRepository.create({
      payment_method_id: paymentMethodId,
      amount: 1000,
      payment_date: '2024-02-01'
    });

    await expect(
      creditCardPaymentRepository.getTotalPayments(paymentMethodId, '2024-01-01', '2024-01-31')
    ).resolves.toBe(33.36);
    await expect(
      creditCardPaymentRepository.getTotalPayments(paymentMethodId, '2024-02-02', '2024-02-28')
    ).resolves.toBe(0);
  });

  test('returns an exact cent total when binary fractions do not add exactly', async () => {
    await creditCardPaymentRepository.create({
      payment_method_id: paymentMethodId,
      amount: 0.1,
      payment_date: '2024-03-01'
    });
    await creditCardPaymentRepository.create({
      payment_method_id: paymentMethodId,
      amount: 0.2,
      payment_date: '2024-03-01'
    });

    await expect(
      creditCardPaymentRepository.getTotalPayments(paymentMethodId, '2024-03-01', '2024-03-01')
    ).resolves.toBe(0.3);
  });
});
