const { withSharedDatabaseTransaction } = require('../database/db');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const loanRepository = require('../repositories/loanRepository');
const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const activityLogService = require('./activityLogService');
const balanceCalculationService = require('./balanceCalculationService');
const { getMortgageRateChanges } = require('./mortgageHistory');
const loanDebtHistoryService = require('./loanDebtHistoryService');
const {
  round2, subtractMoneyExact, maxZeroMoneyExact, isFiniteMoneyAmount
} = require('../utils/money');
const { validateNumber, validateYearMonth } = require('../utils/validators');
const { fail } = require('../utils/httpError');

const monthStart = (year, month) => `${year}-${String(month).padStart(2, '0')}-01`;
const nextMonthStart = (year, month) => (month === 12 ? monthStart(year + 1, 1) : monthStart(year, month + 1));
const roundedBalanceEntry = (entry) => {
  if (!entry) return entry;
  const balance = entry.exact_remaining_balance ?? entry.remaining_balance;
  const result = {
    ...entry,
    remaining_balance: isFiniteMoneyAmount(balance) ? round2(balance) : null
  };
  delete result.exact_remaining_balance;
  return result;
};

/**
 * Each change reads the stored balances, writes and rebuilds a mortgage's later balances in one
 * transaction, so overlapping changes can't restore each other's old values and a failed rebuild
 * undoes the change. Activity is logged after the commit: it announces the change.
 */
class LoanBalanceService {
  /**
   * Validate balance entry data
   * @param {Object} entry - Balance entry data to validate
   * @throws {Error} With status 400 if validation fails
   */
  validateBalanceEntry(entry) {
    try {
      validateNumber(entry.loan_id, 'Loan ID');
      validateYearMonth(entry.year, entry.month);
      validateNumber(entry.remaining_balance, 'Remaining balance', { min: 0 });
      validateNumber(entry.rate, 'Interest rate', { min: 0, max: 100 });
    } catch (error) {
      throw fail(error.message, 400);
    }
  }

  /**
   * Create or update a balance entry (upsert)
   * @param {Object} data - Balance entry data
   * @returns {Promise<Object>} Created or updated balance entry
   */
  async createOrUpdateBalance(data) {
    const { entry, event } = await withSharedDatabaseTransaction(() => this.saveBalance(data));
    await activityLogService.logEvent(...event);
    return entry;
  }

  /**
   * Save a user-entered balance and rebuild the months after it. Call inside a transaction and
   * log the returned event after it commits.
   * @param {Object} data - Balance entry data
   * @param {Object} [options]
   * @param {boolean} [options.preserveUnchangedBalance] - Keep the stored exact balance when the entered one rounds to it
   * @returns {Promise<{entry: Object, event: Array}>} The saved entry and its activityLogService.logEvent arguments
   */
  async saveBalance(data, { preserveUnchangedBalance = true } = {}) {
    this.validateBalanceEntry(data);

    const previous = await loanBalanceRepository.findByLoanAndMonth(data.loan_id, data.year, data.month);
    const loan = await loanRepository.findById(data.loan_id);
    const previousHistory = loan?.loan_type === 'mortgage'
      ? await loanBalanceRepository.getBalanceHistory(data.loan_id)
      : null;
    let previousBalance = previous?.exact_remaining_balance ?? previous?.remaining_balance;
    if (preserveUnchangedBalance && previous?.source === 'auto') {
      const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
        data.loan_id, data.year, data.month
      );
      previousBalance = timeline.get(data.year * 12 + data.month - 1) ?? previousBalance;
    }
    const unchangedBalance = preserveUnchangedBalance && previous && isFiniteMoneyAmount(previousBalance) &&
      round2(previousBalance) === data.remaining_balance;
    const exactRemainingBalance = unchangedBalance
      ? (previous.exact_remaining_balance ?? (
        previous.source === 'auto' ? String(previousBalance) : null
      ))
      : null;
    const balanceData = {
      loan_id: data.loan_id,
      year: data.year,
      month: data.month,
      remaining_balance: unchangedBalance ? previous.remaining_balance : data.remaining_balance,
      exact_remaining_balance: exactRemainingBalance,
      rate: data.rate,
      source: 'manual'
    };

    const result = await loanBalanceRepository.upsert(balanceData);

    // Auto-mark loan as paid off if balance reaches zero
    if (result.remaining_balance === 0) {
      await this.autoMarkPaidOff(data.loan_id, 0);
    }
    
    // Recalculate estimated months left
    await this.recalculateEstimatedMonths(data.loan_id);

    // A user-entered mortgage balance anchors the months after it
    let rateChangeOverrides = null;
    if (previousHistory) {
      const changes = new Map(
        getMortgageRateChanges(previousHistory)
          .map(({ year, month, rate }) => [`${year}-${month}`, { year, month, rate }])
      );
      changes.set(`${data.year}-${data.month}`, {
        year: data.year,
        month: data.month,
        rate: data.rate
      });
      rateChangeOverrides = [...changes.values()];
    }
    await balanceCalculationService.recomputeMortgageSnapshots(
      data.loan_id, nextMonthStart(data.year, data.month), rateChangeOverrides
    );

    const loanName = loan ? loan.name : 'Unknown';
    return {
      entry: roundedBalanceEntry(result),
      event: [
        'loan_balance_updated',
        'loan_balance',
        result.id,
        `Updated loan balance for ${loanName} (${data.year}-${String(data.month).padStart(2, '0')}) to $${data.remaining_balance.toFixed(2)}`,
        { loanId: data.loan_id, year: data.year, month: data.month, remaining_balance: data.remaining_balance, rate: data.rate, loanName }
      ]
    };
  }

  /**
   * Update an existing balance entry
   * @param {number} id - Balance entry ID
   * @param {Object} data - Updated balance entry data
   * @returns {Promise<Object|null>} Updated balance entry or null if not found
   */
  async updateBalance(id, data) {
    this.validateBalanceEntry(data);
    const entry = await withSharedDatabaseTransaction(() => this._updateBalance(id, data));
    if (entry) {
      await activityLogService.logEvent(
        'loan_balance_updated',
        'loan_balance',
        id,
        `Updated loan balance #${id} (${data.year}-${String(data.month).padStart(2, '0')}) to $${data.remaining_balance.toFixed(2)}`,
        { id, year: data.year, month: data.month, remaining_balance: data.remaining_balance, rate: data.rate }
      );
    }
    return entry;
  }

  async _updateBalance(id, data) {
    const previous = await loanBalanceRepository.findById(id);
    if (!previous) return null;
    if (Number(data.loan_id) !== Number(previous.loan_id)) {
      throw fail('Loan ID cannot be changed', 400);
    }
    const rateHistoryChanged = previous.rate !== data.rate ||
      Number(previous.year) !== Number(data.year) ||
      Number(previous.month) !== Number(data.month);
    const previousHistory = rateHistoryChanged
      ? await loanBalanceRepository.getBalanceHistory(previous.loan_id)
      : null;

    const sameMonth = previous.year === data.year && previous.month === data.month;
    let previousBalance = previous.exact_remaining_balance ?? previous.remaining_balance;
    if (previous.source === 'auto') {
      const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
        previous.loan_id, previous.year, previous.month
      );
      previousBalance = timeline.get(previous.year * 12 + previous.month - 1) ?? previousBalance;
    }

    const unchangedBalance = isFiniteMoneyAmount(previousBalance) && round2(previousBalance) === data.remaining_balance;
    const remainingBalance = unchangedBalance ? previousBalance : data.remaining_balance;
    const rateOnlyAutoEdit = unchangedBalance && sameMonth &&
      previous.source === 'auto' &&
      previous.rate !== data.rate;
    const exactRemainingBalance = unchangedBalance
      ? (previous.exact_remaining_balance ?? (
        previous.source === 'auto' && !rateOnlyAutoEdit ? String(previousBalance) : null
      ))
      : null;
    const balanceData = {
      year: data.year,
      month: data.month,
      remaining_balance: remainingBalance,
      exact_remaining_balance: exactRemainingBalance,
      rate: data.rate,
      source: rateOnlyAutoEdit ? 'auto' : 'manual'
    };

    await loanBalanceRepository.update(id, balanceData);

    let exactAutoBalance = null;
    // Same month: the edited anchor drives the months after it. Moved: rebuild from the
    // earlier month, since the old month lost its anchor.
    const newIndex = data.year * 12 + data.month;
    const oldIndex = previous.year * 12 + previous.month;
    const fromDate = oldIndex === newIndex
      ? (rateOnlyAutoEdit ? monthStart(data.year, data.month) : nextMonthStart(data.year, data.month))
      : (oldIndex < newIndex ? monthStart(previous.year, previous.month) : monthStart(data.year, data.month));
    let rateChangeOverrides = null;
    if (previousHistory) {
      const changes = new Map(
        getMortgageRateChanges(previousHistory)
          .map(({ year, month, rate }) => [`${year}-${month}`, { year, month, rate }])
      );
      if (oldIndex !== newIndex) {
        changes.delete(`${previous.year}-${previous.month}`);
      }
      changes.set(`${data.year}-${data.month}`, {
        year: data.year,
        month: data.month,
        rate: data.rate
      });
      rateChangeOverrides = [...changes.values()];
    }
    await balanceCalculationService.recomputeMortgageSnapshots(previous.loan_id, fromDate, rateChangeOverrides);

    if (previous.source === 'auto' && unchangedBalance && sameMonth) {
      const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
        previous.loan_id, data.year, data.month
      );
      exactAutoBalance = timeline.get(data.year * 12 + data.month - 1) ?? null;
    }

    // Recompute first so both payoff status and the estimate reflect the rebuilt balance.
    const balanceForPayoff = exactAutoBalance ?? balanceData.remaining_balance;
    if ((exactAutoBalance === null && Number(balanceForPayoff) === 0) ||
      (exactAutoBalance !== null && maxZeroMoneyExact(balanceForPayoff) === '0')) {
      await this.autoMarkPaidOff(previous.loan_id, 0);
    }
    await this.recalculateEstimatedMonths(previous.loan_id);

    const updatedEntry = await loanBalanceRepository.findById(id);
    if (exactAutoBalance !== null) {
      updatedEntry.remaining_balance = exactAutoBalance;
    }
    return roundedBalanceEntry(updatedEntry);
  }

  /**
   * Delete a balance entry
   * @param {number} id - Balance entry ID
   * @param {number} loanId - Loan ID (for recalculation)
   * @returns {Promise<boolean>} True if deleted, false if not found
   */
  async deleteBalance(id, loanId) {
    const deletedBalance = await withSharedDatabaseTransaction(async () => {
      const existingBalance = await loanBalanceRepository.findById(id);
      if (!existingBalance) return null;

      await loanBalanceRepository.delete(id);
      if (loanId) {
        await this.recalculateEstimatedMonths(loanId);
      }
      await balanceCalculationService.recomputeMortgageSnapshots(
        existingBalance.loan_id, monthStart(existingBalance.year, existingBalance.month)
      );
      return existingBalance;
    });
    if (!deletedBalance) return false;

    await activityLogService.logEvent(
      'loan_balance_deleted',
      'loan_balance',
      id,
      `Deleted loan balance #${id} (${deletedBalance.year}-${String(deletedBalance.month).padStart(2, '0')})`,
      { id, loanId: deletedBalance.loan_id, year: deletedBalance.year, month: deletedBalance.month }
    );
    return true;
  }

  /**
   * Get balance history for a loan with balance and rate change calculations
   * @param {number} loanId - Loan ID
   * @returns {Promise<Array>} Array of balance entries with change calculations
   */
  async getBalanceHistory(loanId) {
    let balances = await loanBalanceRepository.getBalanceHistory(loanId);
    balances = balances.map(balance => {
      const remainingBalance = balance.exact_remaining_balance ?? balance.remaining_balance;
      const hasNonFiniteBalance = !isFiniteMoneyAmount(remainingBalance);
      return {
        ...balance,
        remaining_balance: hasNonFiniteBalance ? null : remainingBalance,
        ...(hasNonFiniteBalance ? { hasNonFiniteBalance: true } : {})
      };
    });
    const loan = balances.some(balance => balance.source === 'auto')
      ? await loanRepository.findById(loanId)
      : null;
    if (loan?.loan_type === 'mortgage') {
      const last = balances[balances.length - 1];
      const monthIndex = balance => balance.year * 12 + balance.month - 1;
      const timelineSnapshots = balances
        .map(balance => balance.hasNonFiniteBalance
          ? { ...balance, exact_remaining_balance: null }
          : balance);
      const monthlyPayments = await loanPaymentRepository.getMonthlyTotalsByLoanForBalance({
        loanIds: [loanId],
        throughYear: last.year,
        throughMonth: last.month
      });
      const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
        loanId,
        last.year,
        last.month,
        { loan, snapshots: timelineSnapshots, monthlyPayments, targetOnly: false }
      );
      balances = balances.map(balance => {
        if (balance.source !== 'auto') return balance;
        const index = monthIndex(balance);
        if (!timeline.has(index)) return balance;
        const reconstructedBalance = timeline.get(index);
        const isUnavailable = !isFiniteMoneyAmount(reconstructedBalance);
        const reconstructed = {
          ...balance,
          remaining_balance: isUnavailable ? null : reconstructedBalance,
          exact_remaining_balance: isUnavailable ? null : String(reconstructedBalance)
        };
        if (isUnavailable) reconstructed.hasNonFiniteBalance = true;
        else delete reconstructed.hasNonFiniteBalance;
        return reconstructed;
      });
    }
    
    // Calculate changes from previous month (balances are in chronological order)
    const balancesWithChanges = balances.map((balance, index) => {
      let balanceChange = null;
      let rateChange = null;
      
      if (index > 0) {
        const previousBalance = balances[index - 1];
        if (balance.remaining_balance != null && previousBalance.remaining_balance != null) {
          balanceChange = this.calculateBalanceChange(balance.remaining_balance, previousBalance.remaining_balance);
        }
        rateChange = this.calculateRateChange(balance.rate, previousBalance.rate);
      }
      
      return {
        ...balance,
        balanceChange,
        rateChange
      };
    });
    
    // Reverse to show most recent first, but recalculate changes for display order
    const reversed = balancesWithChanges.reverse();
    
    // Recalculate changes for reversed order (compare to next month, not previous)
    return reversed.map((balance, index) => {
      let balanceChange = null;
      let rateChange = null;
      
      // For reversed order, compare to the next item (which is chronologically previous)
      if (index < reversed.length - 1) {
        const previousBalance = reversed[index + 1];
        if (balance.remaining_balance != null && previousBalance.remaining_balance != null) {
          balanceChange = this.calculateBalanceChange(balance.remaining_balance, previousBalance.remaining_balance);
        }
        rateChange = this.calculateRateChange(balance.rate, previousBalance.rate);
      }
      
      const visibleBalance = { ...balance };
      delete visibleBalance.exact_remaining_balance;
      return {
        ...visibleBalance,
        remaining_balance: balance.remaining_balance == null ? null : round2(balance.remaining_balance),
        balanceChange: balanceChange === null ? null : round2(balanceChange),
        rateChange
      };
    });
  }

  /**
   * Calculate balance change from previous month
   * @param {number} currentBalance - Current month's balance
   * @param {number} previousBalance - Previous month's balance
   * @returns {number} Balance change (negative means paid down)
   */
  calculateBalanceChange(currentBalance, previousBalance) {
    return subtractMoneyExact(currentBalance, previousBalance);
  }

  /**
   * Calculate rate change from previous month
   * @param {number} currentRate - Current month's rate
   * @param {number} previousRate - Previous month's rate
   * @returns {number} Rate change
   */
  calculateRateChange(currentRate, previousRate) {
    return currentRate - previousRate;
  }

  /**
   * Automatically mark a loan as paid off when balance reaches zero
   * Only applies to traditional loans, not lines of credit
   * @param {number} loanId - Loan ID
   * @param {number} balance - Current balance
   * @returns {Promise<void>}
   */
  async autoMarkPaidOff(loanId, balance) {
    if (balance === 0) {
      // Check loan type - only auto-mark traditional loans as paid off
      const loan = await loanRepository.findById(loanId);
      if (loan && loan.loan_type !== 'line_of_credit') {
        await loanRepository.markPaidOff(loanId, 1);
      }
    }
  }

  /**
   * Calculate estimated months left based on balance history
   * @param {Array} balanceHistory - Array of balance entries sorted chronologically
   * @param {number} currentBalance - Current remaining balance
   * @returns {number|null} Estimated months or null if cannot calculate
   */
  calculateEstimatedMonths(balanceHistory, currentBalance) {
    if (balanceHistory.length < 2) {
      return null; // Need at least 2 data points
    }

    if (currentBalance <= 0) {
      return 0; // Already paid off
    }

    // Use the most recent entries (up to 12 months)
    const recentEntries = balanceHistory.slice(-12);

    if (recentEntries.length < 2) {
      return null;
    }

    // Calculate average monthly paydown
    let totalPaydown = 0;
    let monthCount = 0;

    for (let i = 1; i < recentEntries.length; i++) {
      const prev = recentEntries[i - 1];
      const curr = recentEntries[i];
      
      const monthsDiff = (curr.year - prev.year) * 12 + (curr.month - prev.month);
      
      if (monthsDiff > 0) {
        const balanceChange = prev.remaining_balance - curr.remaining_balance;
        const monthlyPaydown = balanceChange / monthsDiff;
        
        if (monthlyPaydown > 0) {
          totalPaydown += monthlyPaydown;
          monthCount++;
        }
      }
    }

    if (monthCount === 0 || totalPaydown <= 0) {
      return null; // No positive paydown trend
    }

    const avgMonthlyPaydown = totalPaydown / monthCount;
    const estimatedMonths = Math.ceil(currentBalance / avgMonthlyPaydown);

    return estimatedMonths;
  }

  /**
   * Recalculate and update estimated months left for a loan
   * @param {number} loanId - Loan ID
   * @returns {Promise<void>}
   */
  async recalculateEstimatedMonths(loanId) {
    const loan = await loanRepository.findById(loanId);
    
    // Only calculate for traditional loans, not lines of credit or mortgages
    // Mortgages have their own amortization schedule
    if (!loan || loan.loan_type === 'line_of_credit' || loan.loan_type === 'mortgage') {
      return;
    }

    // Get balance history
    const balanceHistory = await loanBalanceRepository.getBalanceHistory(loanId);
    
    // Get current balance
    const currentBalanceEntry = await loanRepository.getCurrentBalance(loanId);
    const currentBalance = currentBalanceEntry ? currentBalanceEntry.remaining_balance : loan.initial_balance;

    // Calculate estimated months
    let estimatedMonths = this.calculateEstimatedMonths(balanceHistory, currentBalance);
    
    // If balance is zero but calculation returned null (not enough history), set to 0
    if (currentBalance === 0 && estimatedMonths === null) {
      estimatedMonths = 0;
    }

    // Update the loan - preserve all existing fields including mortgage fields
    await loanRepository.update(loanId, {
      name: loan.name,
      initial_balance: loan.initial_balance,
      start_date: loan.start_date,
      notes: loan.notes,
      loan_type: loan.loan_type,
      estimated_months_left: estimatedMonths,
      // Preserve mortgage fields (will be null for non-mortgages)
      amortization_period: loan.amortization_period,
      term_length: loan.term_length,
      renewal_date: loan.renewal_date,
      rate_type: loan.rate_type,
      payment_frequency: loan.payment_frequency,
      estimated_property_value: loan.estimated_property_value
    });
  }

  /**
   * Get total debt over time across all loans, including paid-off loans for the months they had balances.
   * Months without a snapshot use the anchor rule (last snapshot minus later payments), as the current-balance calculation does.
   * Active loans are carried forward to the current month; paid-off loans stop at their last snapshot or last payment, whichever is later.
   * Balances are anchored on snapshots, never on initial_balance, so loans whose tracking began mid-life are handled.
   * @returns {Promise<Array>} Monthly totals, with total_debt and loan_count null when any loan balance is unavailable
   */
  async getTotalDebtOverTime() {
    return loanDebtHistoryService.getTotalDebtOverTime(
      (...args) => this.buildTotalDebtHistory(...args)
    );
  }

  /**
   * Combine per-loan snapshots and monthly payment totals into a monthly total-debt series
   * @param {Array} snapshots - {loan_id, is_paid_off, year, month, remaining_balance} sorted by loan then month
   * @param {Array} payments - {loan_id, year, month, total}
   * @param {number} currentYear - Year active loans are carried forward to
   * @param {number} currentMonth - Month (1-12) active loans are carried forward to
   * @param {Map<number, Map<number, number|string>>} [mortgageBalances] - Exact mortgage balances by loan/month index
   * @returns {Array} Monthly totals; total_debt and loan_count are null when any included loan balance is unavailable
   */
  buildTotalDebtHistory(snapshots, payments, currentYear, currentMonth, mortgageBalances = new Map()) {
    return loanDebtHistoryService.buildTotalDebtHistory(
      snapshots, payments, currentYear, currentMonth, mortgageBalances
    );
  }

  /**
   * Update the interest rate from the current month on (variable-rate mortgages).
   * Sets the rate on the current month's snapshot (creating one at the calculated balance
   * when none exists), then rebuilds the mortgage's generated snapshots from this month.
   * @param {number} loanId - Loan ID
   * @param {number} newRate - New interest rate (percentage)
   * @returns {Promise<Object>} The current month's balance entry
   */
  async updateCurrentRate(loanId, newRate) {
    validateNumber(loanId, 'Loan ID');
    validateNumber(newRate, 'Interest rate', { min: 0, max: 100 });

    const { entry, previousRate } = await withSharedDatabaseTransaction(() => this._updateCurrentRate(loanId, newRate));
    await activityLogService.logEvent(
      'loan_rate_updated',
      'loan',
      loanId,
      `Updated loan #${loanId} rate from ${previousRate}% to ${newRate}%`,
      { loanId, newRate, previousRate }
    );
    return entry;
  }

  async _updateCurrentRate(loanId, newRate) {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    const existingEntry = await loanBalanceRepository.findByLoanAndMonth(loanId, currentYear, currentMonth);
    let previousHistory = existingEntry
      ? await loanBalanceRepository.getBalanceHistory(loanId)
      : null;
    let previousRate;

    if (existingEntry) {
      previousRate = existingEntry.rate;
      await loanBalanceRepository.update(existingEntry.id, {
        year: existingEntry.year,
        month: existingEntry.month,
        remaining_balance: existingEntry.remaining_balance,
        exact_remaining_balance: existingEntry.exact_remaining_balance ?? null,
        rate: newRate,
        source: existingEntry.source
      });
    } else {
      const loan = await loanRepository.findById(loanId);
      if (!loan) {
        throw new Error('Loan not found');
      }
      const balanceHistory = await loanBalanceRepository.findByLoan(loanId);
      previousHistory = [...balanceHistory].sort((a, b) =>
        a.year - b.year || a.month - b.month
      );
      previousRate = balanceHistory.length > 0 ? balanceHistory[0].rate : null;

      const calc = await balanceCalculationService.calculateBalance(loanId);
      if (calc.currentBalance == null || !Number.isFinite(Number(calc.currentBalance))) {
        throw fail('Mortgage balance is unavailable; record a valid balance before updating the rate', 409);
      }
      await loanBalanceRepository.create({
        loan_id: loanId,
        year: currentYear,
        month: currentMonth,
        remaining_balance: calc.currentBalance,
        rate: newRate,
        source: loan.loan_type === 'mortgage' ? 'auto' : 'manual'
      });
    }

    const startOfMonth = monthStart(currentYear, currentMonth);
    let rateChangeOverrides = null;
    if (previousHistory) {
      const changes = new Map(
        getMortgageRateChanges(previousHistory)
          .map(({ year, month, rate }) => [`${year}-${month}`, { year, month, rate }])
      );
      changes.set(`${currentYear}-${currentMonth}`, {
        year: currentYear,
        month: currentMonth,
        rate: newRate
      });
      rateChangeOverrides = [...changes.values()];
    }
    if (existingEntry && existingEntry.source !== 'auto') {
      // A user-entered balance stays; only the following months change
      await balanceCalculationService.recomputeMortgageSnapshots(
        loanId, nextMonthStart(currentYear, currentMonth), rateChangeOverrides
      );
    } else {
      await balanceCalculationService.recomputeMortgageSnapshots(loanId, startOfMonth, rateChangeOverrides);
    }

    const updatedEntry = await loanBalanceRepository.findByLoanAndMonth(loanId, currentYear, currentMonth);
    if (updatedEntry?.source === 'auto') {
      const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
        loanId, currentYear, currentMonth
      );
      const exactBalance = timeline.get(currentYear * 12 + currentMonth - 1);
      if (exactBalance !== undefined) updatedEntry.remaining_balance = exactBalance;
    }
    return { entry: roundedBalanceEntry(updatedEntry), previousRate };
  }
}

module.exports = new LoanBalanceService();
