const plaidRepository = require('../repositories/plaidRepository');
const investmentRepository = require('../repositories/investmentRepository');
const investmentContributionRepository = require('../repositories/investmentContributionRepository');
const { linkTransaction } = require('../repositories/plaidLinkRepository');
const investmentContributionService = require('./investmentContributionService');
const dbHelper = require('../utils/dbHelper');
const { toCents, descriptionKey, isFundingDebit } = require('../utils/plaidMatching');
const { kindFor } = require('../utils/plaidClassification');
const { fail, money, describeTxn, exclusive, requireNew, logReview } = require('./plaidInboxSupport');

const monthOf = (date) => String(date).slice(0, 7);
const words = (text) => String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length >= 3);

/**
 * The investment a transfer most likely went to, from earlier transfers recorded as contributions (same description,
 * same amount first), else from the transfer's text naming one investment ("RRSP contribution" → the only RRSP).
 * Several investments can share one description and amount (two RESPs funded by two identical "Transfer out $75.00"
 * on the same day), so the first of them that has no contribution of that amount in the transfer's month yet is
 * suggested; `taken` holds those, and the rows suggested earlier in the same listing.
 * @param {object} row an Inbox row
 * @param {Array<{investmentId: number, name: string, merchantName: (string|null), amount: number}>} history newest first
 * @param {Array<{id: number, name: string, type: string}>} investments
 * @param {Set<string>} taken `${investmentId}|${YYYY-MM}|${cents}`
 * @returns {number|null}
 */
function suggestInvestment(row, history, investments, taken) {
  const key = descriptionKey(row);
  const cents = toCents(row.amount);
  const known = new Set(investments.map(investment => investment.id));
  const sameText = history.filter(entry => descriptionKey(entry) === key && known.has(entry.investmentId));
  const ranked = [
    ...sameText.filter(entry => toCents(entry.amount) === cents),
    ...sameText.filter(entry => toCents(entry.amount) !== cents)
  ].map(entry => entry.investmentId);
  const learned = [...new Set(ranked)];
  if (learned.length > 0) {
    return learned.find(id => !taken.has(`${id}|${monthOf(row.date)}|${cents}`)) ?? null;
  }

  const text = new Set(words([row.name, row.merchantName].filter(Boolean).join(' ')));
  const scored = investments
    .map(investment => ({ id: investment.id, score: words(`${investment.name} ${investment.type}`).filter(word => text.has(word)).length }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0 || (scored.length > 1 && scored[0].score === scored[1].score)) return null;
  return scored[0].id;
}

/**
 * Contributions from the Import Inbox (spec 3.3): a transfer out of a bank account recorded as money put into an
 * investment (an RESP or RRSP contribution). The contribution and the bank link commit together; deleting the
 * contribution returns the transfer to the Inbox (trigger plaid_transactions_unlink_on_contribution_delete).
 */
class PlaidContributionService {
  /**
   * What the Inbox shows for contributions: `{ suggestedInvestmentId }` on settled transfers out of a bank account
   * (Plaid's transfer kind, or a description recorded as a contribution before), and the investments to choose from.
   * @param {Array} rows Inbox rows (findInbox), in listing order
   * @returns {Promise<{byRow: Map<number, {suggestedInvestmentId: (number|null)}>, investments: Array<{id: number, name: string, type: string}>}>}
   */
  async describeRows(rows) {
    const byRow = new Map();
    const debits = rows.filter(row => !row.pending && isFundingDebit(row));
    if (debits.length === 0) return { byRow, investments: [] };

    const [history, allInvestments] = await Promise.all([
      investmentContributionRepository.findBankHistory(),
      investmentRepository.findAll()
    ]);
    const investments = (allInvestments || []).map(({ id, name, type }) => ({ id, name, type }));
    if (investments.length === 0) return { byRow, investments: [] };
    const learnedKeys = new Set(history.map(entry => descriptionKey(entry)));
    const offered = debits.filter(row => kindFor({ ...row, isCard: false }) === 'transfer' || learnedKeys.has(descriptionKey(row)));
    if (offered.length === 0) return { byRow, investments: [] };

    const months = offered.map(row => monthOf(row.date)).sort();
    const existing = await investmentContributionRepository.findInRange(`${months[0]}-01`, `${months[months.length - 1]}-31`);
    const taken = new Set(existing.map(c => `${c.investmentId}|${monthOf(c.date)}|${toCents(c.amount)}`));
    const ordered = [...offered].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    for (const row of ordered) {
      const suggestedInvestmentId = suggestInvestment(row, history, investments, taken);
      if (suggestedInvestmentId !== null) taken.add(`${suggestedInvestmentId}|${monthOf(row.date)}|${toCents(row.amount)}`);
      byRow.set(row.id, { suggestedInvestmentId });
    }
    return { byRow, investments };
  }

  /**
   * Record bank transfer `id` as a contribution to `investmentId` (the bank's amount and date) and link it.
   * @returns {Promise<{contribution: object, transaction: object}>}
   */
  async record(id, { investmentId } = {}) {
    return exclusive(id, async () => {
      const txn = await requireNew(id, { settled: true });
      if (!isFundingDebit(txn)) {
        throw fail('Only money leaving a bank account (not a card) can be recorded as a contribution', 400);
      }
      const values = investmentContributionService.validate({
        investment_id: investmentId,
        date: txn.date,
        amount: Math.abs(txn.amount),
        notes: `Bank: ${(txn.name || 'transfer').trim()}`
      });
      const investment = await investmentRepository.findById(values.investment_id);
      if (!investment) throw fail('Investment not found', 404);

      const contributionId = await dbHelper.runInTransaction(async (tx) => {
        const created = await investmentContributionRepository.create(values, tx);
        if (!(await linkTransaction(tx, 'contribution', txn.id, [created]))) {
          throw fail('Bank transaction was already reviewed', 409);
        }
        return created;
      });

      const contribution = await investmentContributionService.findById(contributionId);
      investmentContributionService.logAdded(contribution, investment.name);
      await logReview(txn, 'contribution', `Recorded bank transaction ${describeTxn(txn)} as a ${money(contribution.amount)} contribution to ${investment.name}`, {
        investmentContributionId: contribution.id, investmentId: investment.id
      });
      return { contribution, transaction: await plaidRepository.findTransactionById(id) };
    });
  }
}

module.exports = new PlaidContributionService();
module.exports.suggestInvestment = suggestInvestment;
