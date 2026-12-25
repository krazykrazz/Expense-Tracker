const { getDatabase } = require('../database/db');
const loanRepository = require('./loanRepository');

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
    expect(byId(march, anchored)).toMatchObject({ currentBalance: 45, currentRate: 4.25 });
    expect(byId(march, unanchored)).toMatchObject({ currentBalance: 75, currentRate: 3.5 });
    expect(byId(all, future)).toMatchObject({ currentBalance: 100, currentRate: 3.5 });
    expect(byId(march, future)).toBeUndefined();
    expect(await loanRepository.getLoansForMonth(2023, 12)).toEqual([]);
  });

  test('returns exact cent balances after summing and subtracting payments', async () => {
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
        expect(rows.find(row => row.id === id).currentBalance).toBe(0.3);
      }
    }
  });
});
