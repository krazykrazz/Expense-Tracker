const incomeRepository = require('./incomeRepository');
const { getDatabase } = require('../database/db');

const TEST_YEAR = 9000;

describe('incomeRepository aggregate behavior', () => {
  let db;

  beforeAll(async () => {
    db = await getDatabase();
  });

  beforeEach(async () => {
    await run('DELETE FROM income_sources WHERE year = ?', [TEST_YEAR]);
  });

  afterEach(async () => {
    await run('DELETE FROM income_sources WHERE year = ?', [TEST_YEAR]);
  });

  it('returns monthly and category totals rounded to cents', async () => {
    await insertIncome(1, 'Salary', 0.1);
    await insertIncome(1, 'Salary', 0.2);
    await insertIncome(1, 'Other', 0.3);

    await expect(incomeRepository.getTotalMonthlyGross(TEST_YEAR, 1)).resolves.toBe(0.6);
    await expect(incomeRepository.getIncomeByCategoryForMonth(TEST_YEAR, 1)).resolves.toEqual({
      Salary: 0.3,
      Other: 0.3
    });
  });

  it('returns yearly category totals and a grand total', async () => {
    await insertIncome(1, 'Salary', 0.1);
    await insertIncome(1, 'Salary', 0.2);
    await insertIncome(1, 'Other', 0.3);
    await insertIncome(2, 'Other', 0.4);

    await expect(incomeRepository.getIncomeByCategoryForYear(TEST_YEAR)).resolves.toEqual({
      byCategory: { Salary: 0.3, Other: 0.7 },
      total: 1
    });
  });

  function run(sql, params) {
    return new Promise((resolve, reject) => {
      db.run(sql, params, (error) => (error ? reject(error) : resolve()));
    });
  }

  function insertIncome(month, category, amount) {
    return run(
      'INSERT INTO income_sources (year, month, name, category, amount) VALUES (?, ?, ?, ?, ?)',
      [TEST_YEAR, month, `${category} source`, category, amount]
    );
  }
});
