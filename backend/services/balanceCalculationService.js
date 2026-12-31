/**
 * Balance Calculation Service
 * 
 * Computes current loan balance using an anchor-based approach:
 * - If balance history exists, uses the most recent snapshot as an anchor
 *   and subtracts only payments made after that snapshot month.
 * - If no balance history exists, falls back to initial_balance - all payments.
 * 
 * This handles both pre-existing loans (where tracking started mid-life with
 * migrated payments) and fresh loans (where all payments are tracked from the start).
 * 
 * Requirements: 2.1, 2.2, 2.4
 */

const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const loanRepository = require('../repositories/loanRepository');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const { calculateMonthlyInterest } = require('../utils/interestCalculation');
const {
  toCents, round2, sumMoneyExact, subtractMoneyExact, maxZeroMoneyExact, minMoneyExact
} = require('../utils/money');
const logger = require('../config/logger');

const monthIndex = (year, month) => year * 12 + (month - 1);
const dateIndex = (isoDate) => {
  const [year, month] = isoDate.split('-').map(Number);
  return monthIndex(year, month);
};
const currentIndex = () => {
  const now = new Date();
  return monthIndex(now.getFullYear(), now.getMonth() + 1);
};
const indexToYearMonth = (index) => ({ year: Math.floor(index / 12), month: (index % 12) + 1 });
const exactCents = (amount) => {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(amount).trim());
  if (!match || /[1-9]/.test((match[3] || '').slice(2))) return null;
  const cents = Number(`${match[1]}${match[2]}${(match[3] || '').slice(0, 2).padEnd(2, '0')}`);
  return Number.isSafeInteger(cents) ? cents : null;
};

class BalanceCalculationService {
  /**
   * Calculate current balance for a loan using anchor-based approach.
   * 
   * Strategy:
   * 1. If loan_balances has entries, use the most recent snapshot as anchor:
   *    currentBalance = max(0, snapshot_balance - sum(payments after snapshot month))
   * 2. If no loan_balances entries, fall back to:
   *    currentBalance = max(0, initial_balance - sum(all payments))
   * 
   * This correctly handles:
   * - Pre-existing loans with migrated payments (snapshot anchors the balance)
   * - Fresh loans with complete payment history (no snapshot, uses initial_balance)
   * - New payments logged after the latest snapshot (subtracted from anchor)
   * 
   * @param {number} loanId - Loan ID
   * @returns {Promise<Object>} { loanId, initialBalance, totalPayments, currentBalance, calculatedBalance, actualBalance, paymentCount, lastPaymentDate, hasDiscrepancy, anchorBased }
   * @throws {Error} If loan not found
   * 
   * Requirements: 2.1, 2.2, 2.4
   */
  async calculateBalance(loanId, options = {}) {
    // Get the loan to retrieve initial_balance
    const loan = await loanRepository.findById(loanId);
    
    if (!loan) {
      throw new Error('Loan not found');
    }

    // Dispatch to interest-aware engine for mortgages
    if (loan.loan_type === 'mortgage') {
      return this.calculateMortgageBalance(loan, options);
    }
    
    // Get total payments and payment count (for reporting purposes)
    const totalPayments = await loanPaymentRepository.getTotalPaymentsForBalance(loanId);
    const paymentCount = await loanPaymentRepository.getPaymentCount(loanId);
    
    // Get the last payment date
    const lastPayment = await loanPaymentRepository.getLastPayment(loanId);
    const lastPaymentDate = lastPayment ? lastPayment.payment_date : null;
    
    // Calculate the naive balance from all payments
    const calculatedBalance = maxZeroMoneyExact(subtractMoneyExact(loan.initial_balance, totalPayments));
    
    // Get the actual balance from balance history (most recent entry)
    const balanceHistory = await loanBalanceRepository.findByLoan(loanId);
    const latestSnapshot = balanceHistory.length > 0 ? balanceHistory[0] : null;
    const actualBalance = latestSnapshot ? this._snapshotBalance(latestSnapshot) : null;
    
    // Determine current balance using anchor-based approach
    let currentBalance;
    let anchorBased = false;
    
    if (latestSnapshot) {
      // Anchor-based: use snapshot balance minus payments after the snapshot month
      const paymentsAfterSnapshot = await loanPaymentRepository.getTotalPaymentsAfterMonthForBalance(
        loanId, latestSnapshot.year, latestSnapshot.month
      );
      currentBalance = maxZeroMoneyExact(subtractMoneyExact(
        this._snapshotBalance(latestSnapshot), paymentsAfterSnapshot
      ));
      anchorBased = true;
    } else {
      // No snapshot: fall back to initial_balance - all payments
      currentBalance = calculatedBalance;
    }
    
    // Check if there's a discrepancy between the naive calculation and anchor-based
    const hasDiscrepancy = actualBalance !== null &&
      Math.abs(toCents(actualBalance) - toCents(calculatedBalance)) > 1;
    
    return {
      loanId: loanId,
      initialBalance: loan.initial_balance,
      totalPayments: round2(totalPayments),
      currentBalance: round2(currentBalance),
      calculatedBalance: round2(calculatedBalance),
      actualBalance: actualBalance === null ? null : round2(actualBalance),
      paymentCount: paymentCount,
      lastPaymentDate: lastPaymentDate,
      hasDiscrepancy: hasDiscrepancy,
      anchorBased: anchorBased
    };
  }

  /**
   * Resolve the effective interest rate at a given year/month.
   * Finds the most recent loan_balances entry on or before the target month
   * that has a non-null rate.
   * 
   * @param {Array} snapshots - Balance snapshots sorted chronologically
   * @param {number} year - Target year
   * @param {number} month - Target month
   * @returns {number|null} Annual interest rate or null if unavailable
   * 
   * Requirements: 1.3
   */
  resolveRateAtDate(snapshots, year, month) {
    let resolved = null;
    for (const snapshot of snapshots) {
      if (snapshot.rate == null) continue;
      if (snapshot.year < year || (snapshot.year === year && snapshot.month <= month)) {
        resolved = snapshot.rate;
      }
    }
    return resolved;
  }

  /**
   * Prepare the inputs shared by every mortgage walk.
   * @param {Object} loan - Loan record
   * @returns {Promise<Object>} { snapshots, payments, snapshotByIndex, paymentsByIndex, rateChangeIndexes, startIndex, rateType }
   * @private
   */
  async _loadMortgageData(loan) {
    const snapshots = await loanBalanceRepository.getBalanceHistory(loan.id);
    const paymentsDesc = await loanPaymentRepository.findByLoanOrdered(loan.id);
    const payments = [...paymentsDesc].reverse();

    const snapshotByIndex = new Map();
    const rateChangeIndexes = new Set(
      this.getMortgageRateChanges(snapshots).map(({ year, month }) => monthIndex(year, month))
    );
    for (const snap of snapshots) {
      const index = monthIndex(snap.year, snap.month);
      snapshotByIndex.set(index, snap);
    }

    const paymentsByIndex = new Map();
    for (const payment of payments) {
      const index = dateIndex(payment.payment_date);
      if (!paymentsByIndex.has(index)) paymentsByIndex.set(index, []);
      paymentsByIndex.get(index).push(payment);
    }

    const startIndex = loan.start_date ? dateIndex(loan.start_date) : currentIndex();

    return {
      snapshots,
      payments,
      snapshotByIndex,
      paymentsByIndex,
      rateChangeIndexes,
      startIndex,
      rateType: loan.rate_type || null
    };
  }

  getMortgageRateChanges(snapshots) {
    const changes = [];
    let previousRate = null;
    for (const snapshot of snapshots) {
      if (snapshot.rate != null && (previousRate === null || snapshot.rate !== previousRate)) {
        changes.push({ year: snapshot.year, month: snapshot.month, rate: snapshot.rate });
      }
      previousRate = snapshot.rate;
    }
    return changes;
  }

  /**
   * Rate in effect at a month when no snapshot gives one: the latest snapshot on or before
   * that month, then the loan's fixed rate.
   * @private
   */
  _fallbackRate(loan, snapshots, index) {
    let rate = null;
    for (const snap of snapshots) {
      if (monthIndex(snap.year, snap.month) <= index) rate = snap.rate;
    }
    if (rate == null && loan.fixed_interest_rate) rate = loan.fixed_interest_rate;
    return rate;
  }

  _snapshotBalance(snapshot) {
    return snapshot.exact_remaining_balance ?? snapshot.remaining_balance;
  }

  _initialBalanceAtStart(loan, data, throughIndex) {
    const paymentsBeforeStart = [];
    for (const [index, payments] of data.paymentsByIndex) {
      if (index < data.startIndex && index <= throughIndex) {
        paymentsBeforeStart.push(...payments.map(payment => payment.amount));
      }
    }
    return maxZeroMoneyExact(subtractMoneyExact(
      loan.initial_balance, sumMoneyExact(paymentsBeforeStart)
    ));
  }

  /**
   * Calculate mortgage balance using interest accrual engine.
   *
   * Anchors on the latest snapshot on or before the target month (or initial_balance at
   * start_date), then walks forward month by month: add the month's interest, subtract
   * the month's payments. Payments in the anchor month are already reflected in the anchor.
   *
   * @param {Object} loan - Full loan object (already fetched)
   * @param {Object} [options] - { targetDate: 'YYYY-MM-DD', includeExactBalance: boolean } (defaults to today)
   * @returns {Promise<Object>} Public fields include currentBalance; internal callers can request currentBalanceExact and currentRate
   */
  async calculateMortgageBalance(loan, options = {}) {
    const data = await this._loadMortgageData(loan);
    const { snapshots, payments, snapshotByIndex, paymentsByIndex, rateChangeIndexes } = data;

    const totalPayments = sumMoneyExact(payments.map(payment => payment.amount));
    const paymentCount = payments.length;
    const lastPaymentDate = payments.length > 0 ? payments[payments.length - 1].payment_date : null;
    const calculatedBalance = maxZeroMoneyExact(subtractMoneyExact(loan.initial_balance, totalPayments));
    const latestSnapshot = [...snapshots].reverse().find(snapshot => snapshot.source !== 'auto') || null;
    const actualBalance = latestSnapshot ? this._snapshotBalance(latestSnapshot) : null;
    const hasDiscrepancy = actualBalance !== null &&
      Math.abs(toCents(actualBalance) - toCents(calculatedBalance)) > 1;

    const targetIndex = options.targetDate ? dateIndex(options.targetDate) : currentIndex();

    let anchor = null;
    for (const snap of snapshots) {
      if (snap.source !== 'auto' && monthIndex(snap.year, snap.month) <= targetIndex) anchor = snap;
    }
    const anchorBased = anchor !== null;
    const anchorIndex = anchorBased ? monthIndex(anchor.year, anchor.month) : data.startIndex;
    let balance = anchorBased
      ? this._snapshotBalance(anchor)
      : this._initialBalanceAtStart(loan, data, targetIndex);
    let rate = anchorBased ? anchor.rate : this._fallbackRate(loan, snapshots, anchorIndex);
    const interestAware = rate != null || [...rateChangeIndexes].some(index =>
      index > anchorIndex && index <= targetIndex
    );

    let totalInterestAccrued = 0;
    const openingSnapshot = !anchorBased && data.startIndex <= targetIndex
      ? data.snapshotByIndex.get(data.startIndex)
      : null;
    if (!anchorBased && data.startIndex <= targetIndex) {
      if (openingSnapshot && data.rateChangeIndexes.has(data.startIndex)) rate = openingSnapshot.rate;
      const interest = interestAware ? calculateMonthlyInterest(balance, rate, data.rateType) : 0;
      const paid = sumMoneyExact((paymentsByIndex.get(data.startIndex) || []).map(payment => payment.amount));
      totalInterestAccrued = sumMoneyExact([totalInterestAccrued, interest]);
      balance = maxZeroMoneyExact(subtractMoneyExact(sumMoneyExact([balance, interest]), paid));
    }
    for (let i = anchorIndex + 1; i <= targetIndex; i++) {
      if (rateChangeIndexes.has(i)) rate = snapshotByIndex.get(i).rate;
      const interest = rate != null ? calculateMonthlyInterest(balance, rate, data.rateType) : 0;
      const paid = sumMoneyExact((paymentsByIndex.get(i) || []).map(payment => payment.amount));
      totalInterestAccrued = sumMoneyExact([totalInterestAccrued, interest]);
      balance = maxZeroMoneyExact(subtractMoneyExact(sumMoneyExact([balance, interest]), paid));
    }

    const currentBalanceExact = !interestAware && !anchorBased && !options.targetDate
      ? calculatedBalance
      : balance;
    const currentRate = this.resolveRateAtDate(
      snapshots, Math.floor(targetIndex / 12), (targetIndex % 12) + 1
    ) ?? loan.fixed_interest_rate ?? 0;

    return {
      loanId: loan.id,
      initialBalance: loan.initial_balance,
      totalPayments: round2(totalPayments),
      // Without a rate or anchor every payment simply reduces the initial balance
      currentBalance: round2(currentBalanceExact),
      calculatedBalance: round2(calculatedBalance),
      actualBalance: actualBalance === null ? null : round2(actualBalance),
      paymentCount,
      lastPaymentDate,
      hasDiscrepancy,
      anchorBased,
      totalInterestAccrued: round2(totalInterestAccrued),
      interestAware,
      ...(options.includeExactBalance ? { currentBalanceExact, currentRate } : {})
    };
  }

  /**
   * Rebuild the generated ('auto') monthly snapshots of a mortgage from a month onward.
   *
   * Starts from the snapshot before `fromDate`'s month (or initial_balance at start_date)
   * and walks to the later of the current month and the last payment month. Each month
   * accrues interest at the rate in effect and subtracts that month's payments.
   * User-entered ('manual') snapshots are kept and re-anchor the walk. Recorded rate
   * changes are kept. Auto snapshots past the end of the walk are removed.
   *
   * Call after any change to a mortgage's payments, rate or balance snapshots.
   * @param {Object|number} loanOrId - Loan record or ID (no-op for non-mortgages)
   * @param {string} fromDate - First affected date (YYYY-MM-DD); only its month matters
   * @returns {Promise<number|null>} Balance at the end of the walk, or null when skipped
   */
  async recomputeMortgageSnapshots(loanOrId, fromDate, rateChangeOverrides = null) {
    const loan = typeof loanOrId === 'object' ? loanOrId : await loanRepository.findById(loanOrId);
    if (!loan || loan.loan_type !== 'mortgage') {
      return null;
    }

    const data = await this._loadMortgageData(loan);
    const { snapshots, snapshotByIndex, paymentsByIndex, rateChangeIndexes, startIndex } = data;
    const effectiveRateChanges = rateChangeOverrides === null
      ? null
      : new Map(rateChangeOverrides.map(({ year, month, rate }) => [
        monthIndex(year, month), rate
      ]));

    const fromIndex = Math.max(dateIndex(fromDate), startIndex);
    let base = null;
    for (const snap of snapshots) {
      if (snap.source !== 'auto' && monthIndex(snap.year, snap.month) < fromIndex) base = snap;
    }

    const lastPaymentIndex = Math.max(-Infinity, ...paymentsByIndex.keys());
    let balance;
    let rate;
    let begin;
    if (base) {
      balance = this._snapshotBalance(base);
      rate = base.rate;
      // Walk every month after the base snapshot so months without one still accrue interest
      begin = monthIndex(base.year, base.month) + 1;
    } else {
      rate = this._fallbackRate(loan, snapshots, startIndex) ?? 0;
      begin = startIndex;
    }
    const endIndex = Math.max(currentIndex(), lastPaymentIndex, begin - 1);
    if (!base) balance = this._initialBalanceAtStart(loan, data, endIndex);

    for (let i = begin; i <= endIndex; i++) {
      const snap = snapshotByIndex.get(i);
      if (snap && snap.source !== 'auto') {
        balance = this._snapshotBalance(snap);
        rate = snap.rate;
        continue;
      }
      if (snap && (effectiveRateChanges
        ? effectiveRateChanges.has(i)
        : rateChangeIndexes.has(i))) {
        rate = effectiveRateChanges ? effectiveRateChanges.get(i) : snap.rate;
      }
      const interest = calculateMonthlyInterest(balance, rate, data.rateType);
      const paid = sumMoneyExact((paymentsByIndex.get(i) || []).map(payment => payment.amount));
      balance = maxZeroMoneyExact(subtractMoneyExact(sumMoneyExact([balance, interest]), paid));

      const { year, month } = indexToYearMonth(i);
      if (i >= fromIndex || !snapshotByIndex.has(i)) {
        await loanBalanceRepository.upsertAuto({
          loan_id: loan.id,
          year,
          month,
          remaining_balance: balance,
          exact_remaining_balance: balance,
          rate
        });
      }
    }

    const end = indexToYearMonth(endIndex);
    await loanBalanceRepository.deleteAutoAfter(loan.id, end.year, end.month);

    logger.debug('Recomputed mortgage snapshots', { loanId: loan.id, fromDate, balance });
    return balance;
  }

  /**
   * Reconstruct mortgage balances by month from exact history, not rounded legacy auto snapshots.
   * @param {number} loanId - Mortgage ID
   * @param {number} throughYear - Last year to include
   * @param {number} throughMonth - Last month to include
   * @param {Object} [preloaded] - Optional loan/history; targetOnly permits an exact auto-snapshot anchor
   * @returns {Promise<Map<number, number|string>>} Exact balances keyed by month index
   */
  async getMortgageBalanceTimeline(loanId, throughYear, throughMonth, preloaded = null) {
    const loan = preloaded?.loan || await loanRepository.findById(loanId);
    if (!loan || loan.loan_type !== 'mortgage') return new Map();

    const data = preloaded?.snapshots && preloaded?.monthlyPayments
      ? this._loadMortgageTimelineData(loan, preloaded.snapshots, preloaded.monthlyPayments)
      : await this._loadMortgageData(loan);
    const {
      snapshots, snapshotByIndex, paymentsByIndex, invalidPaymentIndexes = new Set(),
      rateChangeIndexes, startIndex
    } = data;
    const endIndex = Math.max(startIndex, monthIndex(throughYear, throughMonth));
    const balances = new Map();
    const targetOnly = preloaded?.targetOnly === true;
    const anchor = [...snapshots].reverse().find(snapshot => {
      const index = monthIndex(snapshot.year, snapshot.month);
      return targetOnly
        ? index <= endIndex && (snapshot.source !== 'auto' || snapshot.exact_remaining_balance != null)
        : snapshot.source !== 'auto' && index < startIndex;
    });
    let balance = anchor
      ? this._snapshotBalance(anchor)
      : this._initialBalanceAtStart(loan, data, endIndex);
    let rate = anchor ? anchor.rate : this._fallbackRate(loan, snapshots, startIndex);
    const anchorIndex = anchor ? monthIndex(anchor.year, anchor.month) : null;
    const beginIndex = anchor ? anchorIndex + 1 : startIndex;
    if (anchor && targetOnly) balances.set(anchorIndex, balance);
    const openingCents = exactCents(balance);
    const monthlyPaymentCents = new Map();
    let canUseCentTimeline = openingCents !== null;
    for (const index of invalidPaymentIndexes) {
      if (index >= beginIndex) {
        canUseCentTimeline = false;
        break;
      }
    }
    for (const [index, payments] of paymentsByIndex) {
      if (index < beginIndex) continue;
      if (invalidPaymentIndexes.has(index)) {
        canUseCentTimeline = false;
        break;
      }
      const total = payments.length === 1
        ? payments[0].amount
        : sumMoneyExact(payments.map(payment => payment.amount));
      const cents = exactCents(total);
      if (cents === null) {
        canUseCentTimeline = false;
        break;
      }
      monthlyPaymentCents.set(index, cents);
    }
    if (canUseCentTimeline) {
      for (const snapshot of snapshots) {
        if (snapshot.source !== 'auto' &&
          monthIndex(snapshot.year, snapshot.month) >= beginIndex &&
          exactCents(this._snapshotBalance(snapshot)) === null) {
          canUseCentTimeline = false;
          break;
        }
      }
    }
    if (canUseCentTimeline) {
      let balanceCents = openingCents;
      const timelineBalances = new Map(balances);
      for (let index = beginIndex; index <= endIndex; index++) {
        const snapshot = snapshotByIndex.get(index);
        if (snapshot && snapshot.source !== 'auto') {
          balanceCents = exactCents(this._snapshotBalance(snapshot));
          rate = snapshot.rate;
        } else {
          if (snapshot && rateChangeIndexes.has(index)) rate = snapshot.rate;
          const interest = rate != null ? calculateMonthlyInterest(balanceCents / 100, rate, data.rateType) : 0;
          balanceCents = Math.max(
            0,
            balanceCents + toCents(interest) - (monthlyPaymentCents.get(index) || 0)
          );
        }
        timelineBalances.set(index, balanceCents / 100);
      }
      return timelineBalances;
    }

    for (let index = beginIndex; index <= endIndex; index++) {
      const snapshot = snapshotByIndex.get(index);
      if (snapshot && (snapshot.source !== 'auto' || snapshot.exact_remaining_balance != null)) {
        balance = this._snapshotBalance(snapshot);
        rate = snapshot.rate;
      } else {
        if (snapshot && rateChangeIndexes.has(index)) rate = snapshot.rate;
        if (invalidPaymentIndexes.has(index)) {
          balance = '0';
        } else {
          const interest = rate != null ? calculateMonthlyInterest(balance, rate, data.rateType) : 0;
          const paid = sumMoneyExact((paymentsByIndex.get(index) || []).map(payment => payment.amount));
          balance = maxZeroMoneyExact(subtractMoneyExact(sumMoneyExact([balance, interest]), paid));
        }
      }
      balances.set(index, balance);
    }
    return balances;
  }

  _loadMortgageTimelineData(loan, snapshots, monthlyPayments) {
    const snapshotByIndex = new Map();
    const rateChangeIndexes = new Set(
      this.getMortgageRateChanges(snapshots).map(({ year, month }) => monthIndex(year, month))
    );
    for (const snapshot of snapshots) {
      const index = monthIndex(snapshot.year, snapshot.month);
      snapshotByIndex.set(index, snapshot);
    }

    const paymentsByIndex = new Map();
    const invalidPaymentIndexes = new Set();
    for (const payment of monthlyPayments) {
      const index = monthIndex(payment.year, payment.month);
      if (payment.hasNonFinitePaymentAmount) {
        invalidPaymentIndexes.add(index);
      } else {
        paymentsByIndex.set(index, [{ amount: payment.total }]);
      }
    }

    return {
      snapshots,
      snapshotByIndex,
      rateChangeIndexes,
      paymentsByIndex,
      invalidPaymentIndexes,
      startIndex: loan.start_date ? dateIndex(loan.start_date) : currentIndex(),
      rateType: loan.rate_type || null
    };
  }

  /**
   * Get balance history with running totals
   * Returns payments in chronological order with running balance after each payment
   * 
   * @param {number} loanId - Loan ID
   * @returns {Promise<Array>} Array of { id, date, payment, notes, runningBalance }
   * @throws {Error} If loan not found
   * 
   * Requirements: 2.1, 2.2, 2.4
   */
  /**
   * Get balance history with running totals.
   * 
   * For mortgages: walks payments chronologically, accruing interest between
   * each payment to compute accurate running balances with interestAccrued
   * and principalPaid per entry.
   * 
   * For non-mortgages: returns payments with naive running balance
   * (initial_balance minus cumulative payments).
   * 
   * @param {number} loanId - Loan ID
   * @returns {Promise<Array>} Array of { id, date, payment, notes, runningBalance, interestAccrued?, principalPaid? }
   * @throws {Error} If loan not found
   * 
   * Requirements: 4.1, 4.2, 4.3, 4.4
   */
  async getBalanceHistory(loanId) {
    const loan = await loanRepository.findById(loanId);

    if (!loan) {
      throw new Error('Loan not found');
    }

    // Get all payments ordered by payment_date (reverse chronological)
    const payments = await loanPaymentRepository.findByLoanOrdered(loanId);

    // Reverse to get chronological order for running balance calculation
    const chronologicalPayments = [...payments].reverse();

    // For mortgages, use interest-aware calculation
    if (loan.loan_type === 'mortgage') {
      return this._getMortgageBalanceHistory(loan);
    }

    const snapshots = await loanBalanceRepository.getBalanceHistory(loanId);
    const snapshotByIndex = new Map(snapshots.map(snapshot => [
      monthIndex(snapshot.year, snapshot.month), snapshot
    ]));
    const paymentsByIndex = new Map();
    for (const payment of chronologicalPayments) {
      const index = dateIndex(payment.payment_date);
      if (!paymentsByIndex.has(index)) paymentsByIndex.set(index, []);
      paymentsByIndex.get(index).push(payment);
    }

    const monthIndexes = [...new Set([...snapshotByIndex.keys(), ...paymentsByIndex.keys()])]
      .sort((left, right) => left - right);
    let balance = loan.initial_balance;
    const history = [];
    for (const index of monthIndexes) {
      const snapshot = snapshotByIndex.get(index);
      const monthPayments = paymentsByIndex.get(index) || [];
      if (snapshot) {
        balance = this._snapshotBalance(snapshot);
        let balanceBeforePayment = balance;
        const monthHistory = [];
        for (let paymentIndex = monthPayments.length - 1; paymentIndex >= 0; paymentIndex--) {
          const payment = monthPayments[paymentIndex];
          monthHistory.push({
            id: payment.id,
            date: payment.payment_date,
            payment: payment.amount,
            notes: payment.notes,
            runningBalance: round2(maxZeroMoneyExact(balanceBeforePayment))
          });
          balanceBeforePayment = sumMoneyExact([balanceBeforePayment, payment.amount]);
        }
        history.push(...monthHistory.reverse());
        continue;
      }

      for (const payment of monthPayments) {
        balance = maxZeroMoneyExact(subtractMoneyExact(balance, payment.amount));
        history.push({
          id: payment.id,
          date: payment.payment_date,
          payment: payment.amount,
          notes: payment.notes,
          runningBalance: round2(balance)
        });
      }
    }

    return history.reverse();
  }

  /**
   * Compute interest-aware balance history for a mortgage.
   *
   * Walks every month from the start: a month's closing balance is its snapshot when one
   * exists (snapshots are authoritative), otherwise opening balance + interest − payments.
   * The month's interest is (closing − opening + payments); earlier payments in the month
   * absorb it first. The initial balance is the opening anchor for its month, so interest
   * accrues in that month. The last payment of a month lands on the month's closing balance.
   *
   * @param {Object} loan - Full loan object
   * @returns {Promise<Array>} History entries (newest first) with interestAccrued and principalPaid
   * @private
   */
  async _getMortgageBalanceHistory(loan) {
    const data = await this._loadMortgageData(loan);
    const { snapshots, payments, snapshotByIndex, paymentsByIndex, rateChangeIndexes, startIndex } = data;
    if (payments.length === 0) {
      return [];
    }

    const startSnapshot = snapshotByIndex.get(startIndex);
    const manualStartSnapshot = startSnapshot && startSnapshot.source !== 'auto' ? startSnapshot : null;
    const autoStartSnapshot = startSnapshot?.source === 'auto' ? startSnapshot : null;
    const preStartAnchor = [...snapshots].reverse().find(snapshot =>
      snapshot.source !== 'auto' && monthIndex(snapshot.year, snapshot.month) < startIndex
    );
    const openingAnchor = manualStartSnapshot || preStartAnchor;
    const openingIndex = openingAnchor ? monthIndex(openingAnchor.year, openingAnchor.month) : startIndex;
    let balance = openingAnchor ? this._snapshotBalance(openingAnchor) : loan.initial_balance;
    let rate = openingAnchor ? openingAnchor.rate : this._fallbackRate(loan, snapshots, startIndex);

    const history = [];
    const entry = (payment, runningBalance, interestAccrued, principalPaid) => ({
      id: payment.id,
      date: payment.payment_date,
      payment: payment.amount,
      notes: payment.notes,
      runningBalance: round2(maxZeroMoneyExact(runningBalance)),
      interestAccrued: round2(interestAccrued),
      principalPaid: round2(principalPaid)
    });

    // Pre-start payments reduce an unanchored initial balance; payments at a snapshot
    // month are already reflected in that snapshot.
    for (const payment of payments) {
      const paymentIndex = dateIndex(payment.payment_date);
      if (!openingAnchor && paymentIndex < openingIndex) {
        balance = maxZeroMoneyExact(subtractMoneyExact(balance, payment.amount));
        history.push(entry(payment, balance, 0, payment.amount));
      } else if (paymentIndex < openingIndex || (paymentIndex === openingIndex && openingAnchor)) {
        history.push(entry(payment, balance, 0, payment.amount));
      }
    }

    if (!openingAnchor) {
      if (autoStartSnapshot && rateChangeIndexes.has(startIndex)) rate = autoStartSnapshot.rate;
      const monthPayments = paymentsByIndex.get(startIndex) || [];
      const paid = sumMoneyExact(monthPayments.map(payment => payment.amount));
      const interest = rate != null ? calculateMonthlyInterest(balance, rate, data.rateType) : 0;
      const closing = maxZeroMoneyExact(subtractMoneyExact(sumMoneyExact([balance, interest]), paid));
      let running = sumMoneyExact([balance, interest]);
      let interestLeft = maxZeroMoneyExact(interest);
      monthPayments.forEach((payment, idx) => {
        const absorbed = minMoneyExact(interestLeft, payment.amount);
        interestLeft = maxZeroMoneyExact(subtractMoneyExact(interestLeft, absorbed));
        running = subtractMoneyExact(running, payment.amount);
        const after = idx === monthPayments.length - 1 ? closing : running;
        history.push(entry(payment, after, absorbed, subtractMoneyExact(payment.amount, absorbed)));
      });
      balance = closing;
    }

    const lastIndex = dateIndex(payments[payments.length - 1].payment_date);
    const firstWalkIndex = openingAnchor ? openingIndex + 1 : startIndex + 1;
    for (let i = firstWalkIndex; i <= lastIndex; i++) {
      const snap = snapshotByIndex.get(i);
      if (snap && rateChangeIndexes.has(i)) rate = snap.rate;
      const monthPayments = paymentsByIndex.get(i) || [];
      const paid = sumMoneyExact(monthPayments.map(payment => payment.amount));
      const manualSnapshot = snap && snap.source !== 'auto' ? snap : null;

      let closing;
      let interest;
      if (manualSnapshot) {
        closing = this._snapshotBalance(manualSnapshot);
        interest = subtractMoneyExact(sumMoneyExact([closing, paid]), balance);
      } else {
        interest = rate != null ? calculateMonthlyInterest(balance, rate, data.rateType) : 0;
        closing = maxZeroMoneyExact(subtractMoneyExact(sumMoneyExact([balance, interest]), paid));
      }

      let running = sumMoneyExact([balance, interest]);
      let interestLeft = maxZeroMoneyExact(interest);
      monthPayments.forEach((payment, idx) => {
        const absorbed = minMoneyExact(interestLeft, payment.amount);
        interestLeft = maxZeroMoneyExact(subtractMoneyExact(interestLeft, absorbed));
        running = subtractMoneyExact(running, payment.amount);
        const after = idx === monthPayments.length - 1 ? closing : running;
        history.push(entry(payment, after, absorbed, subtractMoneyExact(payment.amount, absorbed)));
      });

      balance = closing;
    }

    // Newest first for display
    return history.reverse();
  }
}

module.exports = new BalanceCalculationService();
