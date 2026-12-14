/**
 * Integration tests: a credit card's balance is always computed as of today (2.4 R7). The stored
 * payment_methods.current_balance is no longer maintained or read: expenses (including future-dated ones) and
 * payments don't write it, and the payment reminder for a card without a statement uses the computed balance.
 */
const { getDatabase } = require('../database/db');
const creditCardPaymentService = require('./creditCardPaymentService');
const expenseService = require('./expenseService');
const paymentMethodBalanceService = require('./paymentMethodBalanceService');
const reminderService = require('./reminderService');
const { runSql } = require('../test/activityLogTestHelpers');
const { getTodayString } = require('../utils/dateUtils');

const STORED = 9999;

const addDays = (dateStr, days) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

describe('credit card balance is computed, not stored', () => {
  let db;
  let paymentMethodId;
  let today;

  const storedBalance = () => new Promise((resolve, reject) => {
    db.get('SELECT current_balance FROM payment_methods WHERE id = ?', [paymentMethodId], (err, row) => (err ? reject(err) : resolve(row.current_balance)));
  });

  const addCard = async ({ billingCycleDay = null } = {}) => {
    const result = await runSql(
      db,
      `INSERT INTO payment_methods (display_name, type, credit_limit, current_balance, payment_due_day, billing_cycle_day, is_active)
       VALUES ('Computed Balance Visa', 'credit_card', 5000, ?, 3, ?, 1)`,
      [STORED, billingCycleDay]
    );
    paymentMethodId = result.lastID;
  };

  const addExpense = (date, amount) => expenseService.createExpense({
    date, place: 'Shop', amount, type: 'Other', payment_method_id: paymentMethodId
  });

  beforeAll(async () => {
    db = await getDatabase();
  });

  beforeEach(() => {
    today = getTodayString();
  });

  afterEach(async () => {
    if (paymentMethodId) {
      await runSql(db, 'DELETE FROM credit_card_payments WHERE payment_method_id = ?', [paymentMethodId]);
      await runSql(db, 'DELETE FROM credit_card_billing_cycles WHERE payment_method_id = ?', [paymentMethodId]);
      await runSql(db, 'DELETE FROM expenses WHERE payment_method_id = ?', [paymentMethodId]);
      await runSql(db, 'DELETE FROM payment_methods WHERE id = ?', [paymentMethodId]);
      paymentMethodId = null;
    }
  });

  it('counts activity since the last statement, and payments and expenses no longer write the stored value', async () => {
    await addCard({ billingCycleDay: 13 });
    await runSql(
      db,
      `INSERT INTO credit_card_billing_cycles (
        payment_method_id, cycle_start_date, cycle_end_date,
        actual_statement_balance, calculated_statement_balance,
        is_user_entered, effective_balance, balance_type
      ) VALUES (?, ?, ?, ?, ?, 1, ?, 'actual')`,
      [paymentMethodId, addDays(today, -30), addDays(today, -1), 1000, 1000, 1000]
    );
    await addExpense(today, 200);

    await creditCardPaymentService.recordPayment({ payment_method_id: paymentMethodId, amount: 150, payment_date: today });

    expect(await paymentMethodBalanceService.calculateCurrentBalance(paymentMethodId)).toBe(1050);
    expect(await storedBalance()).toBe(STORED);
  });

  it('counts what was bought up to today, posted or not, and charges still pending at the bank after an entered statement', async () => {
    await addCard({ billingCycleDay: 13 });
    await runSql(
      db,
      `INSERT INTO credit_card_billing_cycles (
        payment_method_id, cycle_start_date, cycle_end_date,
        actual_statement_balance, calculated_statement_balance,
        is_user_entered, effective_balance, balance_type
      ) VALUES (?, ?, ?, 1000, 1100, 1, 1000, 'actual')`,
      [paymentMethodId, addDays(today, -30), addDays(today, -1)]
    );
    // Bought today, posts tomorrow: counted now
    await runSql(db, 'INSERT INTO expenses (date, posted_date, place, amount, type, week, method, payment_method_id) VALUES (?, ?, \'Shop\', 30, \'Other\', 1, \'Visa\', ?)',
      [today, addDays(today, 1), paymentMethodId]);
    // Dated inside the statement: on it unless the bank still holds it as pending
    const pending = await runSql(db, 'INSERT INTO expenses (date, place, amount, type, week, method, payment_method_id) VALUES (?, \'Shop\', 40, \'Other\', 1, \'Visa\', ?)',
      [addDays(today, -1), paymentMethodId]);
    await runSql(db, 'INSERT INTO expenses (date, place, amount, type, week, method, payment_method_id) VALUES (?, \'Shop\', 60, \'Other\', 1, \'Visa\', ?)',
      [addDays(today, -2), paymentMethodId]);
    await runSql(db, `INSERT INTO plaid_transactions (transaction_id, amount, date, name, status, pending, expense_id)
      VALUES ('computed-pending', 40, ?, 'SHOP', 'added', 1, ?)`, [addDays(today, -1), pending.lastID]);

    try {
      expect(await paymentMethodBalanceService.calculateCurrentBalance(paymentMethodId)).toBe(1070);

      // A calculated statement already counts it by purchase date
      await runSql(db, 'UPDATE credit_card_billing_cycles SET is_user_entered = 0, actual_statement_balance = 0, effective_balance = 1100, balance_type = \'calculated\' WHERE payment_method_id = ?', [paymentMethodId]);
      expect(await paymentMethodBalanceService.calculateCurrentBalance(paymentMethodId)).toBe(1130);
    } finally {
      await runSql(db, "DELETE FROM plaid_transactions WHERE transaction_id = 'computed-pending'");
    }
  });

  describe('the Cycle figure: what the current billing cycle adds to what is owed', () => {
    const paymentMethodService = require('./paymentMethodService');

    // The statement closed yesterday, so today opens a new cycle and the last statement is $1000
    const openNewCycleAfterStatement = async () => {
      await addCard({ billingCycleDay: Number(addDays(today, -1).slice(8)) });
      await runSql(
        db,
        `INSERT INTO credit_card_billing_cycles (
          payment_method_id, cycle_start_date, cycle_end_date,
          actual_statement_balance, calculated_statement_balance,
          is_user_entered, effective_balance, balance_type
        ) VALUES (?, ?, ?, 1000, 1000, 1, 1000, 'actual')`,
        [paymentMethodId, addDays(today, -31), addDays(today, -1)]
      );
      await addExpense(today, 200);
      await addExpense(addDays(today, 3), 50);
    };

    const cycleOf = async () => (await paymentMethodService.getCreditCardWithComputedFields(paymentMethodId)).current_cycle;

    it('starts from zero in the new cycle and projects its pre-logged charges, leaving the unpaid statement out', async () => {
      await openNewCycleAfterStatement();

      const card = await paymentMethodService.getCreditCardWithComputedFields(paymentMethodId);

      expect(card.current_balance).toBe(1200);
      expect(card.current_cycle).toMatchObject({ projected_balance: 1250, cycle_balance: 250 });
    });

    it('payments go to the last statement first, and only an overpayment reduces the cycle', async () => {
      await openNewCycleAfterStatement();

      await creditCardPaymentService.recordPayment({ payment_method_id: paymentMethodId, amount: 400, payment_date: today });
      expect((await cycleOf()).cycle_balance).toBe(250);

      await creditCardPaymentService.recordPayment({ payment_method_id: paymentMethodId, amount: 700, payment_date: today });
      expect((await cycleOf()).cycle_balance).toBe(150);
    });

    it('is the cycle\'s own charges for a card without a statement to carry forward', async () => {
      await addCard({ billingCycleDay: null });
      await runSql(db, 'UPDATE payment_methods SET billing_cycle_start = 1, billing_cycle_end = 28 WHERE id = ?', [paymentMethodId]);
      await addExpense(today, 80);

      const cycle = await cycleOf();

      expect(cycle.cycle_balance).toBe(cycle.total_amount);
    });
  });

  it('a future-dated expense joins the balance on its date, not when it is entered', async () => {
    await addCard();
    await addExpense(today, 200);
    const future = await addExpense(addDays(today, 10), 500);
    await creditCardPaymentService.recordPayment({ payment_method_id: paymentMethodId, amount: 50, payment_date: today });

    expect(await paymentMethodBalanceService.calculateCurrentBalance(paymentMethodId)).toBe(150);
    expect(await paymentMethodBalanceService.calculateProjectedBalance(paymentMethodId)).toBe(650);

    await expenseService.updateExpense(future.id, {
      date: addDays(today, 20), place: 'Shop', amount: 600, type: 'Other', payment_method_id: paymentMethodId
    });
    await expenseService.deleteExpense(future.id);
    expect(await paymentMethodBalanceService.calculateCurrentBalance(paymentMethodId)).toBe(150);
    expect(await storedBalance()).toBe(STORED);
  });

  it('projects the balance as of a later date, counting pre-logged future charges and payments up to it', async () => {
    await addCard({ billingCycleDay: 13 });
    await runSql(
      db,
      `INSERT INTO credit_card_billing_cycles (
        payment_method_id, cycle_start_date, cycle_end_date,
        actual_statement_balance, calculated_statement_balance,
        is_user_entered, effective_balance, balance_type
      ) VALUES (?, ?, ?, 1000, 1000, 1, 1000, 'actual')`,
      [paymentMethodId, addDays(today, -30), addDays(today, -1)]
    );
    await addExpense(today, 200);
    await addExpense(addDays(today, 10), 500);
    await addExpense(addDays(today, 20), 700);
    await creditCardPaymentService.recordPayment({ payment_method_id: paymentMethodId, amount: 150, payment_date: today });

    expect(await paymentMethodBalanceService.calculateBalanceAsOf(paymentMethodId, today)).toBe(1050);
    expect(await paymentMethodBalanceService.calculateBalanceAsOf(paymentMethodId, addDays(today, 10))).toBe(1550);
    // The overall projection counts everything logged, anchored on the statement like the other two
    expect(await paymentMethodBalanceService.calculateProjectedBalance(paymentMethodId)).toBe(2250);
  });

  it('the payment reminder for a card without a statement uses the balance as of today', async () => {
    await addCard();
    await addExpense(today, 200);
    await addExpense(addDays(today, 10), 500);

    const { allCreditCards } = await reminderService.getCreditCardReminders();
    const card = allCreditCards.find(c => c.id === paymentMethodId);

    expect(card.statement_balance).toBeNull();
    expect(card.required_payment).toBe(200);
    expect(card.current_balance).toBe(200);
  });
});
