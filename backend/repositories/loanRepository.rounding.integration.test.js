const { getDatabase } = require('../database/db');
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

describe('loan balance aggregate characterization', () => {
  let db;
  const ids = [];

  beforeAll(async () => {
    db = await getDatabase();
  });

  afterEach(async () => {
    for (const id of ids) {
      await run(db, 'DELETE FROM loan_payments WHERE loan_id = ?', [id]);
      await run(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [id]);
      await run(db, 'DELETE FROM loans WHERE id = ?', [id]);
    }
    ids.length = 0;
  });

  test('preserves loan groups, snapshots, empty payments and monthly selection', async () => {
    const createLoan = async (name, start) => {
      const id = await run(db, 'INSERT INTO loans (name, initial_balance, start_date, fixed_interest_rate) VALUES (?, ?, ?, ?)',
        [name, 100, start, 3.5]);
      ids.push(id);
      return id;
    };
    const anchored = await createLoan('Synthetic anchored', '2024-01-01');
    const unanchored = await createLoan('Synthetic unanchored', '2024-01-01');
    const future = await createLoan('Synthetic future', '2024-06-01');
    await run(db, 'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
      [anchored, 2024, 2, 80, 4.25]);
    await run(db, 'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
      [anchored, 2024, 4, 60, 5]);
    for (const [id, amount, date] of [
      [anchored, 10, '2024-02-29'],
      [anchored, 15, '2024-03-01'],
      [anchored, 20, '2024-05-01'],
      [unanchored, 25, '2024-07-01']
    ]) {
      await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)', [id, amount, date]);
    }

    const all = await loanRepository.getAllWithCurrentBalances();
    const march = await loanRepository.getLoansForMonth(2024, 3);
    const byId = (rows, id) => rows.find(row => row.id === id);
    expect(byId(all, anchored)).toMatchObject({ currentBalance: 40, currentRate: 5 });
    expect(byId(march, anchored)).toMatchObject({ currentBalance: 65, currentRate: 4.25 });
    expect(byId(march, unanchored)).toMatchObject({ currentBalance: 100, currentRate: 3.5 });
    expect(byId(all, future)).toMatchObject({ currentBalance: 100, currentRate: 3.5 });
    expect(byId(march, future)).toBeUndefined();
    expect(await loanRepository.getLoansForMonth(2023, 12)).toEqual([]);
  });

  test('uses the latest rate effective by the requested month', async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const future = new Date(year, month, 1);
    const futureYear = future.getFullYear();
    const futureMonth = future.getMonth() + 1;
    const id = await run(db,
      'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
      ['Synthetic future rate', 100, '2024-01-01']);
    ids.push(id);
    await run(db,
      'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
      [id, year, month, 100, 5]);
    await run(db,
      'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
      [id, futureYear, futureMonth, 90, 7]);

    const allLoans = await loanRepository.getAllWithCurrentBalances();
    const currentMonthLoans = await loanRepository.getLoansForMonth(year, month);
    const futureMonthLoans = await loanRepository.getLoansForMonth(futureYear, futureMonth);

    expect(allLoans.find(loan => loan.id === id).currentRate).toBe(5);
    expect(currentMonthLoans.find(loan => loan.id === id).currentRate).toBe(5);
    expect(futureMonthLoans.find(loan => loan.id === id).currentRate).toBe(7);
  });

  test('retains the full balance for service-boundary rounding', async () => {
    for (const anchored of [false, true]) {
      const id = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
        ['Synthetic cents', 0.6, '2024-01-01']);
      ids.push(id);
      if (anchored) {
        await run(db, 'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
          [id, 2024, 1, 0.6, 4]);
      }
      for (const amount of [0.1, 0.2]) {
        await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
          [id, amount, '2024-02-01']);
      }
    }

    for (const rows of [await loanRepository.getAllWithCurrentBalances(), await loanRepository.getLoansForMonth(2024, 2)]) {
      for (const id of ids) {
        expect(round2(rows.find(row => row.id === id).currentBalance)).toBe(0.3);
      }
    }
  });

  test('retains legacy sub-cent payments until after balance subtraction', async () => {
    const idsWithAnchors = [];
    for (const anchored of [false, true]) {
      const id = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
        ['Synthetic legacy precision', 100, '2024-01-01']);
      ids.push(id);
      idsWithAnchors.push(id);
      if (anchored) {
        await run(db, 'INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate) VALUES (?, ?, ?, ?, ?)',
          [id, 2024, 1, 100, 4]);
      }
      await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
        [id, 10.125, '2024-02-01']);
    }

    for (const rows of [await loanRepository.getAllWithCurrentBalances(), await loanRepository.getLoansForMonth(2024, 2)]) {
      for (const id of idsWithAnchors) {
        expect(rows.find(row => row.id === id).currentBalance).toBe(89.875);
      }
    }
  });

  test('keeps non-finite legacy payments isolated to their loan aggregates', async () => {
    const id = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
      ['Synthetic non-finite legacy payment', 100, '2024-01-01']);
    ids.push(id);
    const healthyId = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
      ['Synthetic healthy loan beside non-finite legacy payment', 80, '2024-01-01']);
    ids.push(healthyId);
    await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [id, Infinity, '2024-02-01']);
    await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [healthyId, 10, '2024-02-01']);

    for (const rows of [await loanRepository.getAllWithCurrentBalances(), await loanRepository.getLoansForMonth(2024, 2)]) {
      expect(rows.find(row => row.id === id)).toMatchObject({
        currentBalance: null,
        hasNonFinitePaymentAmount: true
      });
      expect(rows.find(row => row.id === healthyId)).toMatchObject({ currentBalance: 70 });
    }
  });

  test('keeps malformed legacy text payments unavailable instead of coercing them to zero', async () => {
    const id = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
      ['Synthetic malformed legacy payment', 100, '2024-01-01']);
    ids.push(id);
    await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [id, 'unknown', '2024-02-01']);

    for (const rows of [await loanRepository.getAllWithCurrentBalances(), await loanRepository.getLoansForMonth(2024, 2)]) {
      expect(rows.find(row => row.id === id)).toMatchObject({
        currentBalance: null,
        hasNonFinitePaymentAmount: true
      });
    }
  });

  test('isolates a non-finite legacy opening balance from healthy loans', async () => {
    const invalidId = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
      ['Synthetic non-finite legacy opening balance', Infinity, '2024-01-01']);
    ids.push(invalidId);
    const healthyId = await run(db, 'INSERT INTO loans (name, initial_balance, start_date) VALUES (?, ?, ?)',
      ['Synthetic healthy loan beside invalid opening balance', 80, '2024-01-01']);
    ids.push(healthyId);
    await run(db, 'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [healthyId, 10, '2024-02-01']);

    for (const rows of [await loanRepository.getAllWithCurrentBalances(), await loanRepository.getLoansForMonth(2024, 2)]) {
      expect(rows.find(row => row.id === invalidId)).toMatchObject({
        currentBalance: null,
        hasNonFiniteStartingBalance: true
      });
      expect(rows.find(row => row.id === healthyId)).toMatchObject({ currentBalance: 70 });
    }
  });
});
