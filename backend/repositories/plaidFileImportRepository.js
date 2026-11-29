const dbHelper = require('../utils/dbHelper');
const { FILE_ID_PREFIX, planFileImport } = require('../utils/bankFileImport');
const { POSTING_LAG_DAYS } = require('../utils/plaidMatching');
const plaidBucketRepository = require('./plaidBucketRepository');
const { STAGED_COLUMNS, STAGED_COLUMN_NAMES } = require('./plaidSql');

/**
 * Data access for bank file imports (CSV exports merged into an account's staged rows, see utils/bankFileImport),
 * and deleting a single staged row.
 */
class PlaidFileImportRepository {
  /**
   * A bank account with what an import needs: its type and mask, mapping, and its bank's environment (null for
   * the stand-in account of a file-only payment method).
   */
  async findAccountForImport(id) {
    return dbHelper.queryOne(
      `SELECT pa.id, pa.name, pa.mask, pa.type, pa.source, pa.payment_method_id AS paymentMethodId,
              pi.id AS plaidItemId, pi.institution_name AS institutionName, pi.environment
       FROM plaid_accounts pa LEFT JOIN plaid_items pi ON pi.id = pa.plaid_item_id
       WHERE pa.id = ?`,
      [id]
    );
  }

  /** The stand-in account of a payment method imported from files only (spec 2.9), or null. */
  async findFileAccount(paymentMethodId) {
    return dbHelper.queryOne(
      `SELECT id, name, mask, type, source, payment_method_id AS paymentMethodId, NULL AS institutionName, NULL AS environment
       FROM plaid_accounts WHERE source = 'file' AND payment_method_id = ?`,
      [paymentMethodId]
    );
  }

  /** True when a Plaid-connected bank account imports into the payment method. */
  async hasPlaidAccount(paymentMethodId) {
    const row = await dbHelper.queryOne(
      "SELECT 1 AS found FROM plaid_accounts WHERE source = 'plaid' AND payment_method_id = ? LIMIT 1",
      [paymentMethodId]
    );
    return Boolean(row);
  }

  /**
   * The stand-in account of a payment method, created on its first import; the card number's last four digits
   * from the first file are kept to catch a file of another card later.
   */
  async ensureFileAccount(paymentMethodId, { name, type, mask }) {
    await dbHelper.execute(
      `INSERT OR IGNORE INTO plaid_accounts (plaid_item_id, account_id, name, mask, type, payment_method_id, source)
       VALUES (NULL, ?, ?, ?, ?, ?, 'file')`,
      [`file:pm:${paymentMethodId}`, name, mask ?? null, type, paymentMethodId]
    );
    if (mask) {
      await dbHelper.execute("UPDATE plaid_accounts SET mask = ? WHERE source = 'file' AND payment_method_id = ? AND mask IS NULL", [mask, paymentMethodId]);
    }
    return this.findFileAccount(paymentMethodId);
  }

  /** Stand-in accounts with how many rows they hold and when the last file was imported. */
  async listFileAccounts() {
    return dbHelper.queryAll(
      `SELECT pa.id, pa.name, pa.mask, pa.type, pa.payment_method_id AS paymentMethodId,
              COUNT(pt.id) AS rowCount, MAX(pt.created_at) AS lastImportedAt
       FROM plaid_accounts pa
       LEFT JOIN plaid_transactions pt ON pt.plaid_account_id = pa.id
       WHERE pa.source = 'file' AND pa.payment_method_id IS NOT NULL
       GROUP BY pa.id ORDER BY pa.name, pa.id`
    );
  }

  /**
   * A bank account was connected through Plaid and mapped to a payment method that had been imported from files:
   * its rows move to the Plaid account, so Plaid takes them over as it does for a file imported into it
   * (plaidSyncRepository._takeOverFileRow), and the stand-in account is removed.
   * @returns {Promise<number>} rows moved
   */
  async adoptFileAccount(paymentMethodId, plaidAccountId) {
    return dbHelper.runInTransaction(async (tx) => {
      const file = (await tx.all("SELECT id FROM plaid_accounts WHERE source = 'file' AND payment_method_id = ?", [paymentMethodId]))[0];
      if (!file) return 0;
      const { changes } = await tx.run('UPDATE plaid_transactions SET plaid_account_id = ? WHERE plaid_account_id = ?', [plaidAccountId, file.id]);
      await tx.run('DELETE FROM plaid_accounts WHERE id = ?', [file.id]);
      return changes;
    });
  }

  /** Earliest date Plaid itself sent for the account (rows from files excluded), or null. */
  async findFirstPlaidDate(plaidAccountId) {
    const row = await dbHelper.queryOne(
      `SELECT MIN(date) AS firstDate FROM plaid_transactions WHERE plaid_account_id = ? AND transaction_id NOT LIKE '${FILE_ID_PREFIX}%'`,
      [plaidAccountId]
    );
    return row?.firstDate ?? null;
  }

  /**
   * Merge parsed file rows into the account's staged rows atomically (see planFileImport): new rows are staged
   * for review; rows already there, from Plaid or an earlier file, keep their review state and expense link and
   * take whatever the file knows better (a pending charge shown settled, a purchase date, a merchant name).
   * With `dryRun` nothing is written. A null account (a payment method's first file, previewed) has no staged rows yet.
   * @param {number|null} plaidAccountId
   * @param {Array<object>} fileRows rows from parseBankFile, already limited to the import's date range
   * @param {{fromDate: string, dateKind: string, dryRun?: boolean}} options
   * @returns {Promise<{added: number, pendingAdded: number, updated: number, settled: number, unchanged: number,
   *   alreadyFromBank: number, settlements: Array}>}
   */
  async applyFileImport(plaidAccountId, fileRows, { fromDate, dateKind, dryRun = false }) {
    return dbHelper.runInTransaction(async (tx) => {
      const existing = plaidAccountId == null ? [] : await tx.all(
        `SELECT ${STAGED_COLUMNS} FROM plaid_transactions
         WHERE plaid_account_id = ? AND date >= date(?, '-${POSTING_LAG_DAYS + 2} days')
         ORDER BY date, id`,
        [plaidAccountId, fromDate]
      );
      const plan = planFileImport(fileRows, existing, dateKind);
      const result = {
        added: plan.inserts.length,
        pendingAdded: plan.inserts.filter(row => row.pending).length,
        updated: plan.updates.length,
        settled: plan.updates.filter(u => u.existing.pending && u.changes.pending === 0).length,
        unchanged: plan.unchanged,
        alreadyFromBank: plan.alreadyFromBank,
        settlements: plan.updates.map(u => u.settlement).filter(Boolean)
      };
      if (dryRun) return result;

      for (const file of plan.inserts) {
        await tx.run(
          `INSERT INTO plaid_transactions
             (transaction_id, plaid_account_id, amount, iso_currency_code, date, authorized_date, name, merchant_name, pending)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [file.key, plaidAccountId, file.amount, file.currency, file.date, file.authorizedDate, file.name, file.merchantName, file.pending ? 1 : 0]
        );
      }
      for (const { existing: row, changes } of plan.updates) {
        const columns = Object.keys(changes).map(name => `${STAGED_COLUMN_NAMES[name]} = ?`);
        await tx.run(`UPDATE plaid_transactions SET ${columns.join(', ')} WHERE id = ?`, [...Object.values(changes), row.id]);
      }
      await plaidBucketRepository.classify(tx, 'pt.plaid_account_id = ?', [plaidAccountId]);
      return result;
    });
  }

  /** Delete one staged row (a dropped pending charge reviewed in the Inbox). */
  async deleteTransaction(id) {
    const { changes } = await dbHelper.execute('DELETE FROM plaid_transactions WHERE id = ?', [id]);
    return changes > 0;
  }
}

module.exports = new PlaidFileImportRepository();
