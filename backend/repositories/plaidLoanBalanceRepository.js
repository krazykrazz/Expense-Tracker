const dbHelper = require('../utils/dbHelper');

/** How many of a loan's most recent balance entries the Inbox picker offers. */
const ENTRY_LIMIT = 12;

/**
 * Data access for lender deposits linked to manual loan balance entries (spec 3.10). The link itself is written
 * with plaidLinkRepository.linkTransaction (kind `loanBalance`), so the deposit and its link commit together.
 */
class PlaidLoanBalanceRepository {
  /** Lines of credit not paid off: the loans a lender's deposit can be a draw on. */
  async findLinesOfCredit() {
    return dbHelper.queryAll(
      "SELECT id, name FROM loans WHERE loan_type = 'line_of_credit' AND is_paid_off = 0 ORDER BY name, id"
    );
  }

  /**
   * A loan's most recent balance entries, newest first, with what linked deposits add up to.
   * @returns {Promise<Array<{id: number, year: number, month: number, balance: number, rate: number, drawn: number, drawCount: number}>>}
   */
  async findEntries(loanId, limit = ENTRY_LIMIT) {
    return dbHelper.queryAll(
      `SELECT b.id, b.year, b.month, b.remaining_balance AS balance, b.rate,
              COALESCE((SELECT SUM(ABS(pt.amount)) FROM plaid_loan_balance_links l
                        JOIN plaid_transactions pt ON pt.id = l.plaid_transaction_id WHERE l.loan_balance_id = b.id), 0) AS drawn,
              (SELECT COUNT(*) FROM plaid_loan_balance_links l WHERE l.loan_balance_id = b.id) AS drawCount
       FROM loan_balances b WHERE b.loan_id = ?
       ORDER BY b.year DESC, b.month DESC LIMIT ?`,
      [loanId, limit]
    );
  }

  /** A balance entry with its loan, on `conn` when given. */
  async findEntryById(id, conn = null) {
    const sql = `SELECT b.id, b.loan_id AS loanId, b.year, b.month, b.remaining_balance AS balance,
                        l.name AS loanName, l.loan_type AS loanType, l.is_paid_off AS isPaidOff
                 FROM loan_balances b JOIN loans l ON l.id = b.loan_id WHERE b.id = ?`;
    return conn ? conn.get(sql, [id]) : dbHelper.queryOne(sql, [id]);
  }

  /**
   * The loans earlier deposits with the same bank description were linked to (the Inbox suggests the same loan).
   * @returns {Promise<Array<{loanId: number, merchantName: (string|null), name: string}>>} newest first
   */
  async findLearnedLoans() {
    return dbHelper.queryAll(
      `SELECT b.loan_id AS loanId, pt.merchant_name AS merchantName, pt.name
       FROM plaid_loan_balance_links l
       JOIN plaid_transactions pt ON pt.id = l.plaid_transaction_id
       JOIN loan_balances b ON b.id = l.loan_balance_id
       ORDER BY l.id DESC`
    );
  }

  /** What a deposit is linked to, or null. */
  async findLinkForTransaction(transactionId, conn = null) {
    const sql = `SELECT l.id, l.loan_balance_id AS loanBalanceId, b.loan_id AS loanId, b.year, b.month, ln.name AS loanName
                 FROM plaid_loan_balance_links l
                 JOIN loan_balances b ON b.id = l.loan_balance_id
                 JOIN loans ln ON ln.id = b.loan_id
                 WHERE l.plaid_transaction_id = ?`;
    return (conn ? conn.get(sql, [transactionId]) : dbHelper.queryOne(sql, [transactionId])) || null;
  }

  /**
   * The deposits linked to a loan's balance entries, for its balance history.
   * @returns {Promise<Array<{loanBalanceId: number, transactionId: number, date: string, amount: number, name: string}>>}
   */
  async findDrawsForLoan(loanId) {
    return dbHelper.queryAll(
      `SELECT l.loan_balance_id AS loanBalanceId, pt.id AS transactionId, COALESCE(pt.authorized_date, pt.date) AS date,
              ABS(pt.amount) AS amount, COALESCE(pt.merchant_name, pt.name) AS name
       FROM plaid_loan_balance_links l
       JOIN loan_balances b ON b.id = l.loan_balance_id
       JOIN plaid_transactions pt ON pt.id = l.plaid_transaction_id
       WHERE b.loan_id = ?
       ORDER BY COALESCE(pt.authorized_date, pt.date), pt.id`,
      [loanId]
    );
  }
}

module.exports = new PlaidLoanBalanceRepository();
module.exports.ENTRY_LIMIT = ENTRY_LIMIT;
