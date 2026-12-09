const dbHelper = require('../utils/dbHelper');

const SELECT = `SELECT c.id, c.investment_id, c.date, c.amount, c.notes, c.created_at,
       l.plaid_transaction_id, pt.name AS bank_name, pt.date AS bank_date, pa.name AS bank_account_name, pa.mask AS bank_account_mask
  FROM investment_contributions c
  LEFT JOIN plaid_contribution_links l ON l.investment_contribution_id = c.id
  LEFT JOIN plaid_transactions pt ON pt.id = l.plaid_transaction_id
  LEFT JOIN plaid_accounts pa ON pa.id = pt.plaid_account_id`;

/**
 * Contributions to investments (spec 3.3), with the bank transfer each was recorded from, if any.
 */
class InvestmentContributionRepository {
  /** @returns {Promise<Array>} newest first */
  async findByInvestment(investmentId) {
    return dbHelper.queryAll(`${SELECT} WHERE c.investment_id = ? ORDER BY c.date DESC, c.id DESC`, [investmentId]);
  }

  async findById(id) {
    return dbHelper.queryOne(`${SELECT} WHERE c.id = ?`, [id]);
  }

  /**
   * Insert a contribution. Pass `tx` (a runInTransaction connection) to commit it with a bank link.
   * @returns {Promise<number>} the new id
   */
  async create({ investment_id, date, amount, notes = null }, tx = null) {
    const sql = 'INSERT INTO investment_contributions (investment_id, date, amount, notes) VALUES (?, ?, ?, ?)';
    const params = [investment_id, date, amount, notes];
    const { lastID } = tx ? await tx.run(sql, params) : await dbHelper.execute(sql, params);
    return lastID;
  }

  /** @returns {Promise<boolean>} false when it didn't exist (the delete trigger returns a linked transfer to the Inbox) */
  async delete(id) {
    const { changes } = await dbHelper.execute('DELETE FROM investment_contributions WHERE id = ?', [id]);
    return changes > 0;
  }

  /**
   * Contributions recorded from bank transfers, newest first, for suggesting the investment of the next one: the
   * transfer's description and amount, and the investment it went to.
   * @returns {Promise<Array<{investmentId: number, name: string, amount: number, date: string}>>}
   */
  async findBankHistory(limit = 200) {
    return dbHelper.queryAll(
      `SELECT c.investment_id AS investmentId, pt.name, pt.merchant_name AS merchantName, pt.amount, c.date
       FROM investment_contributions c
       JOIN plaid_contribution_links l ON l.investment_contribution_id = c.id
       JOIN plaid_transactions pt ON pt.id = l.plaid_transaction_id
       ORDER BY c.date DESC, c.id DESC
       LIMIT ?`,
      [limit]
    );
  }

  /**
   * What deleting the investment takes with it, for its activity log entry: how many contributions, and the bank
   * transfers they were recorded from (which return to the Import Inbox).
   * @returns {Promise<{count: number, transfers: Array<{id: number, name: string, amount: number, date: string}>}>}
   */
  async findForInvestmentDelete(investmentId) {
    const [counted, transfers] = await Promise.all([
      dbHelper.queryOne('SELECT COUNT(*) AS count FROM investment_contributions WHERE investment_id = ?', [investmentId]),
      dbHelper.queryAll(
        `SELECT pt.id, pt.name, pt.amount, pt.date FROM plaid_contribution_links l
         JOIN investment_contributions c ON c.id = l.investment_contribution_id
         JOIN plaid_transactions pt ON pt.id = l.plaid_transaction_id
         WHERE c.investment_id = ?`,
        [investmentId]
      )
    ]);
    return { count: counted ? counted.count : 0, transfers };
  }

  /** @returns {Promise<Array<{investmentId: number, date: string}>>} contributions dated from `fromDate` to `toDate` */
  async findInRange(fromDate, toDate) {
    return dbHelper.queryAll(
      'SELECT investment_id AS investmentId, date, amount FROM investment_contributions WHERE date >= ? AND date <= ?',
      [fromDate, toDate]
    );
  }
}

module.exports = new InvestmentContributionRepository();
