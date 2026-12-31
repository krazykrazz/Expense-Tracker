const { getDatabase } = require('../database/db');
const loanPaymentRepository = require('./loanPaymentRepository');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(error) {
      if (error) return reject(error);
      resolve(this.lastID);
    });
  });
}

describe('loan payment aggregates', () => {
  let db;
  let loanIds;

  beforeAll(async () => {
    db = await getDatabase();
    loanIds = [];
    for (let i = 0; i < 3; i++) {
      loanIds.push(await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
        [`Synthetic aggregate ${i}`, 1000, '2023-01-01']));
    }
  });

  afterAll(async () => {
    for (const id of loanIds || []) {
      await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [id]);
      await run(db, 'DELETE FROM loans WHERE id = ?', [id]);
    }
  });

  test('preserves empty totals, month boundaries, and groups by loan and month', async () => {
    const [first, second] = loanIds;
    expect(await loanPaymentRepository.getTotalPayments(first)).toBe(0);
    expect(await loanPaymentRepository.getTotalPaymentsAfterMonth(first, 2024, 1)).toBe(0);
    expect((await loanPaymentRepository.getMonthlyTotalsByLoan()).filter(row => loanIds.includes(row.loan_id))).toEqual([]);

    for (const [loanId, amount, paymentDate] of [
      [first, 10, '2024-01-31'],
      [first, 20, '2024-02-01'],
      [first, 30, '2024-02-29'],
      [first, 40, '2024-03-01'],
      [second, 50, '2024-02-01']
    ]) {
      await loanPaymentRepository.create({ loan_id: loanId, amount, payment_date: paymentDate });
    }

    expect(await loanPaymentRepository.getTotalPayments(first)).toBe(100);
    expect(await loanPaymentRepository.getTotalPaymentsAfterMonth(first, 2024, 1)).toBe(90);
    expect(await loanPaymentRepository.getTotalPaymentsAfterMonth(first, 2024, 2)).toBe(40);
    expect(await loanPaymentRepository.getTotalPaymentsAfterMonth(first, 2024, 3)).toBe(0);
    const rows = (await loanPaymentRepository.getMonthlyTotalsByLoan())
      .filter(row => loanIds.includes(row.loan_id))
      .sort((a, b) => a.loan_id - b.loan_id || a.year - b.year || a.month - b.month);
    expect(rows).toEqual([
      { loan_id: first, year: 2024, month: 1, total: 10 },
      { loan_id: first, year: 2024, month: 2, total: 50 },
      { loan_id: first, year: 2024, month: 3, total: 40 },
      { loan_id: second, year: 2024, month: 2, total: 50 }
    ]);
  });

  test('returns exact cents for each aggregate', async () => {
    const loanId = loanIds[2];
    for (const amount of [0.1, 0.2]) {
      await loanPaymentRepository.create({ loan_id: loanId, amount, payment_date: '2025-02-01' });
    }

    expect(await loanPaymentRepository.getTotalPayments(loanId)).toBe(0.3);
    expect(await loanPaymentRepository.getTotalPaymentsAfterMonth(loanId, 2025, 1)).toBe(0.3);
    expect((await loanPaymentRepository.getMonthlyTotalsByLoan()).filter(row => row.loan_id === loanId))
      .toEqual([{ loan_id: loanId, year: 2025, month: 2, total: 0.3 }]);
  });

  test('keeps exact legacy precision available to balance calculations', async () => {
    const loanId = loanIds[2];
    await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [loanId]);
    await loanPaymentRepository.create({ loan_id: loanId, amount: 10.125, payment_date: '2025-02-01' });

    expect(await loanPaymentRepository.getTotalPayments(loanId)).toBe(10.13);
    expect(await loanPaymentRepository.getTotalPaymentsForBalance(loanId)).toBe('10.125');
    expect(await loanPaymentRepository.getTotalPaymentsAfterMonthForBalance(loanId, 2025, 1)).toBe('10.125');
    expect((await loanPaymentRepository.getMonthlyTotalsByLoanForBalance()).filter(row => row.loan_id === loanId))
      .toEqual([{ loan_id: loanId, year: 2025, month: 2, total: '10.125' }]);
  });

  test('isolates non-finite legacy amounts to their loan-month aggregate', async () => {
    const loanId = loanIds[2];
    await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [loanId]);
    await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [loanId, Infinity, '2025-02-01']);
    await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [loanIds[1], 12, '2025-02-01']);

    await expect(loanPaymentRepository.getTotalPaymentsForBalance(loanId))
      .rejects.toThrow('sumMoney expects an array of finite amounts');
    await expect(loanPaymentRepository.getTotalPaymentsAfterMonthForBalance(loanId, 2025, 1))
      .rejects.toThrow('sumMoney expects an array of finite amounts');
    const monthlyTotals = await loanPaymentRepository.getMonthlyTotalsByLoanForBalance();
    expect(monthlyTotals).toContainEqual({
      loan_id: loanId,
      year: 2025,
      month: 2,
      total: '0',
      hasNonFinitePaymentAmount: true
    });
    expect(monthlyTotals).toContainEqual({
      loan_id: loanIds[1],
      year: 2025,
      month: 2,
      total: '12'
    });
  });
});
