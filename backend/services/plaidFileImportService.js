const plaidConfig = require('../config/plaid');
const plaidFileImportRepository = require('../repositories/plaidFileImportRepository');
const paymentMethodRepository = require('../repositories/paymentMethodRepository');
const activityLogService = require('./activityLogService');
const plaidSettlementService = require('./plaidSettlementService');
const { parseBankFile } = require('../utils/bankFileImport');
const { shiftDate } = require('../utils/plaidMatching');
const { getTodayString } = require('../utils/dateUtils');
const { runWithTabId } = require('../utils/requestContext');

/** Without anything from Plaid for the account, start this many days back. */
const DEFAULT_DAYS_BACK = 30;
const TYPE_LABELS = { credit: 'credit card', depository: 'bank', investment: 'investment', loan: 'loan' };
/** The Plaid account type a payment method's file must be for. */
const ACCOUNT_TYPE_OF = { credit_card: 'credit', debit: 'depository', cheque: 'depository' };

const { fail } = require('../utils/httpError');
const plaidCardPaymentService = require('./plaidCardPaymentService');

/**
 * Bank file import: a fallback for when Plaid can't fetch from a bank, or the only way in for a bank Plaid can't
 * connect (spec 2.9). A CSV exported from the bank's website is merged into the same staged rows as Plaid's, so the
 * Inbox, pending/settled handling and the card balance check all work unchanged, and Plaid takes the rows over
 * when it catches up (plaidSyncRepository._takeOverFileRow).
 */
class PlaidFileImportService {
  /**
   * Preview (`dryRun`) or import a bank CSV into a connected bank account.
   * @param {number|string} accountId plaid_accounts.id
   * @param {{csv: string, fromDate?: string, dryRun?: boolean}} input fromDate defaults to the first date Plaid
   *   sent for the account: older history is already in the tracker
   * @returns {Promise<object>} counts: total, beforeFrom, alreadyFromBank, unchanged, updated, added, pendingAdded, settled
   */
  async importFile(accountId, input = {}) {
    const account = await plaidFileImportRepository.findAccountForImport(parseInt(accountId, 10));
    if (!account) throw fail('Bank account not found', 404);
    if (account.source !== 'file') {
      const { environment } = plaidConfig.getPlaidConfig();
      if (account.environment !== environment) {
        throw fail(`${account.institutionName} was connected in ${account.environment}; Plaid is now set to ${environment}.`, 409);
      }
      if (account.paymentMethodId == null) {
        throw fail(`Choose a payment method for ${account.name} first, so its transactions show in the Inbox.`, 400);
      }
    }
    return this._import(account, input);
  }

  /**
   * Preview or import a bank CSV into a payment method that has no Plaid connection (spec 2.9). Its stand-in
   * account is created by the first import; a preview writes nothing.
   * @param {number|string} paymentMethodId
   * @param {{csv: string, fromDate?: string, dryRun?: boolean}} input
   */
  async importFileForPaymentMethod(paymentMethodId, input = {}) {
    const paymentMethod = await paymentMethodRepository.findById(Number(paymentMethodId));
    if (!paymentMethod || !paymentMethod.is_active) throw fail('Payment method not found or inactive', 404);
    const type = ACCOUNT_TYPE_OF[paymentMethod.type];
    if (!type) throw fail(`${paymentMethod.display_name} is a ${paymentMethod.type} payment method: a bank file can't be imported into it.`, 400);
    if (await plaidFileImportRepository.hasPlaidAccount(paymentMethod.id)) {
      throw fail(`${paymentMethod.display_name} imports from a connected bank: use Import file on that bank's account in Connections.`, 409);
    }
    const account = (await plaidFileImportRepository.findFileAccount(paymentMethod.id)) || {
      id: null, name: paymentMethod.display_name, mask: null, type, source: 'file', paymentMethodId: paymentMethod.id, institutionName: null
    };
    return this._import(account, input);
  }

  /** Stand-in accounts of the payment methods imported from files only, with their row counts. */
  async listFileAccounts() {
    return plaidFileImportRepository.listFileAccounts();
  }

  async _import(account, { csv, fromDate, dryRun = false } = {}) {
    if (fromDate !== undefined && fromDate !== null && fromDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
      throw fail('From date must be YYYY-MM-DD', 400);
    }

    const isFileAccount = account.source === 'file';
    // A file account's rows are keyed by its payment method, so a preview (no account row yet) and the import agree
    const file = parseBankFile(csv, isFileAccount ? `pm${account.paymentMethodId}` : account.id);
    if (file.accountType !== account.type) {
      throw fail(`This is a ${file.label} file, but ${account.name} is a ${TYPE_LABELS[account.type] || account.type} account.`, 400);
    }
    // A card file can list more than one card on the account (a second cardholder); one must be this account's
    if (file.accountNumbers.length > 0 && account.mask && !file.accountNumbers.some(number => number.endsWith(account.mask))) {
      const numbers = file.accountNumbers.map(number => `••${number.slice(-4)}`).join(', ');
      throw fail(`This file is for ${numbers}, not ${account.name} ••${account.mask}.`, 400);
    }

    const firstPlaidDate = account.id == null || isFileAccount ? null : await plaidFileImportRepository.findFirstPlaidDate(account.id);
    const defaultFromDate = firstPlaidDate || shiftDate(getTodayString(), -DEFAULT_DAYS_BACK);
    const from = fromDate || defaultFromDate;
    const rows = file.rows.filter(row => row.date >= from);
    let accountId = account.id;
    if (!dryRun && accountId == null) {
      // Only the file's own card number is kept (its last four digits), and only when the file names a single card
      const lastFour = file.accountNumbers.length === 1 ? file.accountNumbers[0].slice(-4) : null;
      accountId = (await plaidFileImportRepository.ensureFileAccount(account.paymentMethodId, { name: account.name, type: account.type, mask: lastFour })).id;
    }
    const { settlements, ...counts } = await plaidFileImportRepository.applyFileImport(accountId, rows, { fromDate: from, dateKind: file.dateKind, dryRun });

    const result = {
      format: file.format,
      formatLabel: file.label,
      accountName: account.name,
      fromDate: from,
      defaultFromDate,
      total: file.rows.length,
      beforeFrom: file.rows.length - rows.length,
      ...counts,
      dryRun: Boolean(dryRun)
    };
    if (dryRun || counts.added + counts.updated === 0) return result;

    if (settlements.length > 0) {
      // Outside the request's tab context so every tab, including this one, refreshes the updated expenses
      await runWithTabId(null, () => plaidSettlementService.applySettlements(settlements));
    }
    await runWithTabId(null, () => plaidCardPaymentService.autoLink());
    const target = account.institutionName ? `${account.institutionName} ${account.name}` : account.name;
    await activityLogService.logEvent(
      'plaid_file_imported',
      'plaid_transaction',
      null,
      `Imported ${file.label} file into ${target}: ${counts.added} new, ${counts.updated} updated`,
      {
        institutionName: account.institutionName, accountName: account.name, format: file.format, fromDate: from,
        added: counts.added, updated: counts.updated, alreadyFromBank: counts.alreadyFromBank
      }
    );
    return result;
  }
}

module.exports = new PlaidFileImportService();
