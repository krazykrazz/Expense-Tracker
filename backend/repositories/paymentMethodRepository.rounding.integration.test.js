jest.mock('../database/db', () => ({ getDatabase: jest.fn() }));

const { getDatabase } = require('../database/db');
const paymentMethodRepository = require('./paymentMethodRepository');
const { createDatabase, run, closeDatabase } = require('../test/paymentMethodAggregateDatabase');

describe('payment method aggregate query characterization', () => {
  let db;

  beforeEach(async () => {
    db = await createDatabase();
    getDatabase.mockResolvedValue(db);
  });

  afterEach(async () => {
    await closeDatabase(db);
    jest.clearAllMocks();
  });

  test('keeps per-method totals, date cutoffs, empty groups, and one-query behavior', async () => {
    const methodIds = {};
    for (const [name, displayName] of [
      ['primary', 'Synthetic primary method'],
      ['empty', 'Synthetic empty method'],
      ['other', 'Synthetic other method']
    ]) {
      methodIds[name] = await run(
        db,
        'INSERT INTO payment_methods (type, display_name) VALUES (?, ?)',
        ['credit_card', displayName]
      );
    }

    await run(
      db,
      'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
      ['2097-11-14', null, 10.01, methodIds.primary, null]
    );
    await run(
      db,
      'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
      ['2097-11-14', '2097-11-15', 20.02, methodIds.primary, 25.02]
    );
    await run(
      db,
      'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
      ['2097-11-16', null, 100, methodIds.primary, null]
    );
    await run(
      db,
      'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
      ['2097-11-14', '2097-11-16', 200, methodIds.primary, null]
    );
    await run(
      db,
      'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
      ['2097-11-15', null, 40.04, methodIds.other, null]
    );
    await run(
      db,
      'INSERT INTO expenses (date, posted_date, amount, payment_method_id, original_cost) VALUES (?, ?, ?, ?, ?)',
      ['2097-11-16', null, 300, methodIds.empty, null]
    );

    await run(
      db,
      'INSERT INTO credit_card_payments (payment_method_id, amount, payment_date) VALUES (?, ?, ?)',
      [methodIds.primary, 5.03, '2097-11-14']
    );
    await run(
      db,
      'INSERT INTO credit_card_payments (payment_method_id, amount, payment_date) VALUES (?, ?, ?)',
      [methodIds.primary, 6.04, '2097-11-15']
    );
    await run(
      db,
      'INSERT INTO credit_card_payments (payment_method_id, amount, payment_date) VALUES (?, ?, ?)',
      [methodIds.primary, 100, '2097-11-16']
    );

    const allSpy = jest.spyOn(db, 'all');
    const results = await paymentMethodRepository.findAllWithExpenseCounts('2097-11-15');

    expect(results.map(({ id, expense_total_to_date, payment_total_to_date }) => ({
      id,
      expense_total_to_date,
      payment_total_to_date
    }))).toEqual([
      { id: methodIds.empty, expense_total_to_date: 0, payment_total_to_date: 0 },
      { id: methodIds.other, expense_total_to_date: 40.04, payment_total_to_date: 0 },
      { id: methodIds.primary, expense_total_to_date: 35.03, payment_total_to_date: 11.07 }
    ]);
    expect(allSpy).toHaveBeenCalledTimes(1);
  });

  test('returns exact cents when binary fractions are summed', async () => {
    const paymentMethodId = await run(
      db,
      'INSERT INTO payment_methods (type, display_name) VALUES (?, ?)',
      ['credit_card', 'Synthetic rounding method']
    );

    for (const amount of [0.1, 0.2]) {
      await run(
        db,
        'INSERT INTO expenses (date, amount, payment_method_id) VALUES (?, ?, ?)',
        ['2097-11-14', amount, paymentMethodId]
      );
      await run(
        db,
        'INSERT INTO credit_card_payments (payment_method_id, amount, payment_date) VALUES (?, ?, ?)',
        [paymentMethodId, amount, '2097-11-14']
      );
    }

    const [result] = await paymentMethodRepository.findAllWithExpenseCounts('2097-11-15');

    expect(result.expense_total_to_date).toBe(0.3);
    expect(result.payment_total_to_date).toBe(0.3);
  });
});
