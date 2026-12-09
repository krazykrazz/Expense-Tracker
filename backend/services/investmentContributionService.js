const investmentContributionRepository = require('../repositories/investmentContributionRepository');
const investmentRepository = require('../repositories/investmentRepository');
const activityLogService = require('./activityLogService');
const { fail } = require('../utils/httpError');
const { getTodayString } = require('../utils/dateUtils');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const cents = (value) => Math.round(value * 100);

/** A real calendar date in YYYY-MM-DD form (`2026-02-31` is refused). */
const isCalendarDate = (value) => {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/** Contribution as the API returns it: `bank` is the transfer it was recorded from, or null. */
const shape = (row) => ({
  id: row.id,
  investmentId: row.investment_id,
  date: row.date,
  amount: row.amount,
  notes: row.notes,
  createdAt: row.created_at,
  bank: row.plaid_transaction_id
    ? { transactionId: row.plaid_transaction_id, name: row.bank_name, date: row.bank_date, accountName: row.bank_account_name, accountMask: row.bank_account_mask }
    : null
});

/**
 * Money put into an investment (spec 3.3): entered by hand here, or recorded from a bank transfer in the Import
 * Inbox (plaidContributionService). Contributions are never spending and don't change the investment's value.
 */
class InvestmentContributionService {
  /**
   * @returns {Promise<{contributions: Array, totals: {thisYear: number, allTime: number, year: number}}>}
   */
  async list(investmentId) {
    const investment = await this._requireInvestment(investmentId);
    const contributions = (await investmentContributionRepository.findByInvestment(investment.id)).map(shape);
    const year = Number(getTodayString().slice(0, 4));
    const sum = (rows) => cents(rows.reduce((total, row) => total + cents(row.amount), 0) / 100) / 100;
    return {
      contributions,
      totals: {
        year,
        thisYear: sum(contributions.filter(c => c.date.startsWith(`${year}-`))),
        allTime: sum(contributions)
      }
    };
  }

  /**
   * Validate a contribution entered by hand (or from the bank: `validate` alone, before the bank link is written).
   * @returns {{investment_id: number, date: string, amount: number, notes: (string|null)}}
   */
  validate(data = {}) {
    const investmentId = parseInt(data.investment_id, 10);
    if (Number.isNaN(investmentId) || investmentId <= 0) throw fail('Choose an investment', 400);
    if (!isCalendarDate(data.date)) throw fail('Date must be a valid date (YYYY-MM-DD)', 400);
    const amount = typeof data.amount === 'string' ? Number(data.amount.trim()) : data.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw fail('Amount must be a number greater than 0', 400);
    }
    if (Math.abs(cents(amount) - amount * 100) > 1e-6) throw fail('Amount must have at most 2 decimal places', 400);
    const notes = data.notes == null ? null : String(data.notes).trim().slice(0, 500) || null;
    return { investment_id: investmentId, date: data.date, amount: cents(amount) / 100, notes };
  }

  async create(data) {
    const values = this.validate(data);
    const investment = await this._requireInvestment(values.investment_id);
    const id = await investmentContributionRepository.create(values);
    const contribution = shape(await investmentContributionRepository.findById(id));
    this.logAdded(contribution, investment.name);
    return contribution;
  }

  /** @returns {Promise<object>} the deleted contribution (a transfer it came from is back in the Inbox) */
  async delete(id) {
    const existing = await investmentContributionRepository.findById(id);
    if (!existing) throw fail('Contribution not found', 404);
    await investmentContributionRepository.delete(id);
    const contribution = shape(existing);
    const investment = await investmentRepository.findById(contribution.investmentId);
    const investmentName = investment ? investment.name : null;
    activityLogService.logEvent(
      'investment_contribution_deleted',
      'investment_contribution',
      id,
      `Deleted the $${contribution.amount.toFixed(2)} contribution to ${investmentName || 'an investment'} on ${contribution.date}${contribution.bank ? ' (the bank transfer is back in the Import Inbox)' : ''}`,
      { ...this._metadata(contribution), investmentName }
    );
    if (contribution.bank) {
      this.logReturnedToInbox(
        [{ id: contribution.bank.transactionId, name: contribution.bank.name, amount: contribution.amount, date: contribution.bank.date }],
        `its contribution to ${investmentName || 'an investment'} was deleted`
      );
    }
    return contribution;
  }

  /**
   * Transfers a delete sent back to the Import Inbox (trigger plaid_transactions_unlink_on_contribution_delete): a
   * plaid event naming each, so other tabs' Inbox and its header count refresh too (the contribution event only
   * reaches investment screens). Same metadata shape as the Inbox's own decisions (action, place, amount, date).
   * @param {Array<{id: number, name: string, amount: number, date: string}>} transfers
   */
  logReturnedToInbox(transfers, why) {
    for (const transfer of transfers) {
      const place = (transfer.name || 'bank transaction').trim();
      activityLogService.logEvent(
        'plaid_transaction_updated',
        'plaid_transaction',
        transfer.id,
        `Bank transaction "${place}" ($${Math.abs(transfer.amount).toFixed(2)}, ${transfer.date}) is back in the Import Inbox: ${why}`,
        { action: 'contribution_undone', place, amount: transfer.amount, date: transfer.date }
      );
    }
  }

  /** Activity log entry (and cross-tab sync) for a new contribution; also used for one recorded from the bank. */
  logAdded(contribution, investmentName) {
    activityLogService.logEvent(
      'investment_contribution_added',
      'investment_contribution',
      contribution.id,
      `Added a $${contribution.amount.toFixed(2)} contribution to ${investmentName} on ${contribution.date}${contribution.bank ? ' from the bank' : ''}`,
      { ...this._metadata(contribution), investmentName }
    );
  }

  _metadata(contribution) {
    return {
      investmentId: contribution.investmentId,
      amount: contribution.amount,
      date: contribution.date,
      notes: contribution.notes,
      source: contribution.bank ? 'bank' : 'manual',
      plaidTransactionId: contribution.bank ? contribution.bank.transactionId : null
    };
  }

  async findById(id) {
    const row = await investmentContributionRepository.findById(id);
    return row ? shape(row) : null;
  }

  async _requireInvestment(investmentId) {
    const id = parseInt(investmentId, 10);
    const investment = Number.isNaN(id) ? null : await investmentRepository.findById(id);
    if (!investment) throw fail('Investment not found', 404);
    return investment;
  }
}

module.exports = new InvestmentContributionService();
