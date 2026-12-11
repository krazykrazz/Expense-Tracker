const plaidRepository = require('../repositories/plaidRepository');
const plaidLoanBalanceRepository = require('../repositories/plaidLoanBalanceRepository');
const { ENTRY_LIMIT } = require('../repositories/plaidLoanBalanceRepository');
const { linkTransaction, unlinkTransaction } = require('../repositories/plaidLinkRepository');
const dbHelper = require('../utils/dbHelper');
const { round2 } = require('../utils/money');
const { isDeposit, descriptionKey, transactionDate } = require('../utils/plaidMatching');
const { withIncreases, suggestEntry } = require('../utils/loanDraw');
const { fail, defaultPlace, describeTxn, exclusive, requireNew, logReview } = require('./plaidInboxSupport');

const CHANGED = 'This bank transaction changed meanwhile. Refresh the Inbox and try again.';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLabel = (entry) => `${MONTH_NAMES[entry.month - 1]} ${entry.year}`;

/** A settled deposit into a mapped (chequing or savings) account. */
function requireDeposit(txn) {
  if (!isDeposit(txn) || !txn.paymentMethodId) {
    throw fail('Only a settled deposit into a mapped bank account can be linked to a loan balance', 400);
  }
}

/**
 * A lender's deposit (a line-of-credit draw) linked to the manual balance entry it explains (spec 3.10). A link
 * only: the typed balance is never changed. One deposit explains one entry; several deposits may explain the same
 * entry. Deleting the entry (or its loan) returns the deposits to the Inbox (trigger
 * plaid_transactions_unlink_on_loan_balance_delete).
 */
class PlaidLoanBalanceService {
  /**
   * `loanBalance: { suggested }` for each deposit in the Inbox listing, when the install has a line of credit:
   * suggested when the same bank description was linked to a loan before.
   * @param {Array} rows inbox rows (plaidRepository.findInbox)
   * @returns {Promise<Map<number, {suggested: boolean}>>} keyed by row id, deposits only
   */
  async describeRows(rows) {
    const result = new Map();
    const deposits = rows.filter(row => isDeposit(row) && row.paymentMethodId);
    if (deposits.length === 0) return result;
    const loans = await plaidLoanBalanceRepository.findLinesOfCredit();
    if (loans.length === 0) return result;

    const learned = new Set((await plaidLoanBalanceRepository.findLearnedLoans()).map(row => descriptionKey(row)).filter(Boolean));
    for (const row of deposits) {
      result.set(row.id, { suggested: learned.has(descriptionKey(row)) });
    }
    return result;
  }

  /**
   * The lines of credit with their recent balance entries, and the entry the deposit most likely explains.
   * @param {number} id bank transaction id
   */
  async candidates(id) {
    const txn = await requireNew(id, { settled: true });
    requireDeposit(txn);
    const deposit = { id: txn.id, amount: round2(Math.abs(txn.amount)), date: transactionDate(txn), name: defaultPlace(txn) };

    const lines = await plaidLoanBalanceRepository.findLinesOfCredit();
    const loans = [];
    for (const line of lines) {
      // One more than shown, so the oldest shown entry still has an entry to compare its increase with
      const entries = withIncreases(await plaidLoanBalanceRepository.findEntries(line.id, ENTRY_LIMIT + 1)).slice(0, ENTRY_LIMIT);
      loans.push({ id: line.id, name: line.name, entries });
    }

    const learnedLoanId = await this._learnedLoanId(txn);
    const preferred = loans.find(loan => loan.id === learnedLoanId) || (loans.length === 1 ? loans[0] : null);
    const suggestion = preferred ? suggestEntry(preferred.entries, deposit) : null;
    return { deposit, loans, suggestion: suggestion ? { loanId: preferred.id, ...suggestion } : null };
  }

  /** The loan an earlier deposit with the same bank description was linked to, or null. */
  async _learnedLoanId(txn) {
    const key = descriptionKey(txn);
    const learned = (await plaidLoanBalanceRepository.findLearnedLoans()).find(row => descriptionKey(row) === key);
    return learned ? learned.loanId : null;
  }

  /**
   * Link deposit `id` to a balance entry. The entry and its balance are not changed.
   * @param {{loanBalanceId: number}} body
   */
  async link(id, { loanBalanceId } = {}) {
    return exclusive(id, async () => {
      const txn = await requireNew(id, { settled: true });
      requireDeposit(txn);
      const entryId = Number(loanBalanceId);
      if (!Number.isInteger(entryId) || entryId <= 0) throw fail('Choose a balance entry', 400);

      const entry = await plaidLoanBalanceRepository.findEntryById(entryId);
      if (!entry) throw fail('Balance entry not found', 404);
      if (entry.loanType !== 'line_of_credit' || entry.isPaidOff) {
        throw fail('A deposit can only be linked to the balance of a line of credit that is not paid off', 400);
      }

      await dbHelper.runInTransaction(async (tx) => {
        if (!(await linkTransaction(tx, 'loanBalance', txn.id, [entry.id]))) throw fail(CHANGED, 409);
      });

      await logReview(txn, 'loan_balance', `Linked bank deposit ${describeTxn(txn)} to the ${entry.loanName} balance for ${monthLabel(entry)}`, {
        loanId: entry.loanId, loanBalanceId: entry.id, loanName: entry.loanName, year: entry.year, month: entry.month
      });
      return { transaction: await plaidRepository.findTransactionById(id), link: { loanId: entry.loanId, loanBalanceId: entry.id } };
    });
  }

  /** Undo link: the deposit goes back to the Inbox; the balance entry is untouched. */
  async unlink(id) {
    return exclusive(id, async () => {
      const txn = await plaidRepository.findTransactionById(id);
      if (!txn) throw fail('Bank transaction not found', 404);
      const link = await plaidLoanBalanceRepository.findLinkForTransaction(id);
      if (!link) throw fail('This bank transaction is not linked to a loan balance', 404);
      if (txn.status !== 'matched') throw fail(`Bank transaction is ${txn.status}, not linked to a loan balance`, 409);

      await unlinkTransaction('loanBalance', id, ['matched']);
      await logReview(txn, 'loan_balance_undone', `Unlinked bank deposit ${describeTxn(txn)} from the ${link.loanName} balance for ${monthLabel(link)}; it is back in the Inbox`, {
        loanId: link.loanId, loanBalanceId: link.loanBalanceId
      });
      return { transaction: await plaidRepository.findTransactionById(id) };
    });
  }

  /**
   * The deposits linked to a loan's balance entries, for its balance history.
   * @returns {Promise<Array<{loanBalanceId: number, transactionId: number, date: string, amount: number, name: string}>>}
   */
  async drawsForLoan(loanId) {
    return plaidLoanBalanceRepository.findDrawsForLoan(loanId);
  }
}

module.exports = new PlaidLoanBalanceService();
