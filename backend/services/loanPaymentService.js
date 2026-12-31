/**
 * Loan Payment Service
 * 
 * Handles business logic for loan payment tracking.
 * Validates payment data and coordinates with the repository layer.
 * 
 * Requirements: 1.1, 1.3, 1.4, 1.5, 1.6, 5.1
 */

const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const loanRepository = require('../repositories/loanRepository');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const plaidLinkRepository = require('../repositories/plaidLinkRepository');
const activityLogService = require('./activityLogService');
const loanBalanceService = require('./loanBalanceService');
const balanceCalculationService = require('./balanceCalculationService');
const { hasCanonicalCents } = require('../utils/money');
const { fail } = require('../utils/httpError');
const logger = require('../config/logger');

class LoanPaymentService {
  /**
   * Validate payment data
   * @param {Object} paymentData - Payment data to validate
   * @throws {Error} If validation fails
   */
  validatePaymentAmount(amount, allowLegacySubCent = false) {
    // Validate amount - must be a positive number (Requirement 1.5)
    if (amount === undefined || amount === null) {
      throw fail('Payment amount is required', 400);
    }
    
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw fail('Payment amount must be a valid number', 400);
    }
    
    if (amount <= 0) {
      throw fail('Payment amount must be a positive number', 400);
    }

    if (!allowLegacySubCent && !hasCanonicalCents(amount)) {
      throw fail('Payment amount must have at most two decimal places', 400);
    }
  }

  validatePayment(paymentData, { allowLegacySubCent = false } = {}) {
    this.validatePaymentAmount(paymentData.amount, allowLegacySubCent);
    
    // Validate payment_date - must be in YYYY-MM-DD format and not in the future (Requirement 1.6)
    if (!paymentData.payment_date) {
      throw new Error('Payment date is required');
    }
    
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(paymentData.payment_date)) {
      throw new Error('Payment date must be in YYYY-MM-DD format');
    }
    
    // Validate that the date is a valid date
    const date = new Date(paymentData.payment_date + 'T00:00:00Z');
    if (isNaN(date.getTime())) {
      throw new Error('Payment date must be in YYYY-MM-DD format');
    }
    
    // Validate that the date is not in the future
    const today = new Date();
    const todayUTC = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const paymentDate = new Date(paymentData.payment_date + 'T00:00:00Z');
    
    if (paymentDate > todayUTC) {
      throw new Error('Payment date cannot be in the future');
    }
  }

  validateBalanceOverride(loan, balanceOverride) {
    if (balanceOverride === undefined || balanceOverride === null) return;
    if ((typeof balanceOverride !== 'number' && typeof balanceOverride !== 'string') ||
        String(balanceOverride).trim() === '' ||
        !Number.isFinite(Number(balanceOverride)) ||
        Number(balanceOverride) < 0) {
      throw fail('Balance override must be a non-negative number', 400);
    }
    // Other loan types ignore the override, so its precision doesn't matter there
    if (loan.loan_type === 'mortgage' && !hasCanonicalCents(balanceOverride)) {
      throw fail('Balance override must have at most two decimal places', 400);
    }
    return Number(balanceOverride);
  }

  /**
   * Verify loan exists and is eligible for payment tracking
   * @param {number} loanId - Loan ID
   * @returns {Promise<Object>} The loan object
   * @throws {Error} If loan not found
   */
  async verifyLoanEligibility(loanId) {
    const loan = await loanRepository.findById(loanId);
    
    if (!loan) {
      throw new Error('Loan not found');
    }
    
    return loan;
  }

  /**
   * Rebuild a mortgage's generated balance snapshots after its payments changed.
   * No-op for non-mortgages. Best-effort: failures are logged and swallowed so they
   * never block the payment change itself.
   *
   * Shared by payment create/update/delete and the auto-payment logger.
   * @param {Object} loan - Loan record
   * @param {string} fromDate - Earliest affected payment date (YYYY-MM-DD)
   * @returns {Promise<number|null>} Balance after the rebuild, or null when skipped/failed
   */
  async recomputeMortgageBalances(loan, fromDate) {
    if (!loan || loan.loan_type !== 'mortgage') {
      return null;
    }
    try {
      return await balanceCalculationService.recomputeMortgageSnapshots(loan, fromDate);
    } catch (err) {
      logger.warn('Failed to recompute mortgage balances after payment change', {
        loanId: loan.id,
        error: err.message
      });
      return null;
    }
  }

  /**
   * Record a user-entered balance (from a statement) for the month of a mortgage payment.
   * The snapshot becomes a manual anchor; later months are rebuilt from it.
   * @param {Object} loan - Loan record
   * @param {string} paymentDate - Payment date (YYYY-MM-DD)
   * @param {number} balanceOverride - Balance after the payment
   * @returns {Promise<void>}
   */
  async applyBalanceOverride(loan, paymentDate, balanceOverride) {
    const [year, month] = paymentDate.split('-').map(Number);

    // Balance the engine would have calculated, for the activity log
    let calculatedValue = null;
    if (await this.recomputeMortgageBalances(loan, paymentDate) !== null) {
      const computed = await loanBalanceRepository.findByLoanAndMonth(loan.id, year, month);
      calculatedValue = computed
        ? Number(computed.exact_remaining_balance ?? computed.remaining_balance)
        : null;
    }

    const snapshots = await loanBalanceRepository.getBalanceHistory(loan.id);
    let rate = balanceCalculationService.resolveRateAtDate(snapshots, year, month);
    if (rate == null && loan.fixed_interest_rate) {
      rate = loan.fixed_interest_rate;
    }
    if (rate == null) {
      rate = 0;
    }

    // createOrUpdateBalance stores it as 'manual' and rebuilds the following months
    await loanBalanceService.createOrUpdateBalance({
      loan_id: loan.id,
      year,
      month,
      remaining_balance: balanceOverride,
      rate
    }, { preserveUnchangedBalance: false });

    await activityLogService.logEvent(
      'balance_override_applied',
      'loan_balance',
      loan.id,
      `Balance override applied for ${loan.name}: ${balanceOverride.toFixed(2)}`,
      {
        overrideValue: balanceOverride,
        calculatedValue,
        mortgageName: loan.name,
        paymentDate,
        source: 'balance_override'
      }
    );
  }

  /**
   * Create a new payment entry (Requirement 1.1)
   * @param {number} loanId - Loan ID
   * @param {Object} paymentData - { amount, payment_date, notes }
   * @returns {Promise<Object>} Created payment entry
   */
  async createPayment(loanId, paymentData) {
    // Verify loan exists and is eligible
    const loan = await this.verifyLoanEligibility(loanId);
    
    // Validate payment data
    this.validatePayment(paymentData);

    const balanceOverride = this.validateBalanceOverride(loan, paymentData.balanceOverride);
    
    // Create the payment
    const payment = await loanPaymentRepository.create({
      loan_id: loanId,
      amount: paymentData.amount,
      payment_date: paymentData.payment_date,
      notes: paymentData.notes || null
    });

    if (loan.loan_type === 'mortgage' && balanceOverride != null) {
      await this.applyBalanceOverride(loan, paymentData.payment_date, balanceOverride);
    } else {
      await this.recomputeMortgageBalances(loan, paymentData.payment_date);
    }
    
    // Log the payment creation event
    await activityLogService.logEvent(
      'loan_payment_added',
      'loan_payment',
      payment.id,
      `Added loan payment: ${loan.name} - $${paymentData.amount.toFixed(2)}`,
      {
        loanName: loan.name,
        amount: paymentData.amount,
        paymentDate: paymentData.payment_date
      }
    );
    
    return payment;
  }

  /**
   * Get all payments for a loan in reverse chronological order (Requirement 1.2)
   * @param {number} loanId - Loan ID
   * @returns {Promise<Array>} Array of payment entries
   */
  async getPayments(loanId) {
    // Verify loan exists and is eligible
    await this.verifyLoanEligibility(loanId);
    
    // Get payments ordered by payment_date DESC, each with the bank payment that confirmed it (or null)
    const payments = await loanPaymentRepository.findByLoanOrdered(loanId);
    const confirmations = await plaidLinkRepository.findConfirmationsForLoanPayments(payments.map(payment => payment.id));
    return payments.map(payment => ({ ...payment, bankConfirmation: confirmations.get(payment.id) ?? null }));
  }

  /**
   * Update a payment entry (Requirement 1.3)
   * @param {number} paymentId - Payment ID
   * @param {Object} paymentData - Updated payment data { amount, payment_date, notes }
   * @returns {Promise<Object|null>} Updated payment or null if not found
   */
  async updatePayment(paymentId, paymentData) {
    // First, verify the payment exists
    const existingPayment = await loanPaymentRepository.findById(paymentId);
    
    if (!existingPayment) {
      return null;
    }
    
    // Verify the loan is eligible for payment tracking
    const loan = await this.verifyLoanEligibility(existingPayment.loan_id);
    
    // Validate the updated payment data
    this.validatePayment(paymentData, {
      allowLegacySubCent: paymentData.amount === existingPayment.amount
    });

    const balanceOverride = this.validateBalanceOverride(loan, paymentData.balanceOverride);
    
    // Update the payment
    const updatedPayment = await loanPaymentRepository.update(paymentId, {
      amount: paymentData.amount,
      payment_date: paymentData.payment_date,
      notes: paymentData.notes || null
    }, { preserveAmount: paymentData.amount === existingPayment.amount });

    // Rebuild from the earlier of the old and new dates: both months' balances change
    const earliestDate = existingPayment.payment_date < paymentData.payment_date
      ? existingPayment.payment_date
      : paymentData.payment_date;
    await this.recomputeMortgageBalances(loan, earliestDate);
    if (loan.loan_type === 'mortgage' && balanceOverride != null) {
      await this.applyBalanceOverride(loan, paymentData.payment_date, balanceOverride);
    }
    
    // Build change description
    const changes = [];
    if (existingPayment.amount !== paymentData.amount) {
      changes.push(`amount: $${existingPayment.amount.toFixed(2)} → $${paymentData.amount.toFixed(2)}`);
    }
    if (existingPayment.payment_date !== paymentData.payment_date) {
      changes.push(`date: ${existingPayment.payment_date} → ${paymentData.payment_date}`);
    }
    if ((existingPayment.notes || '') !== (paymentData.notes || '')) {
      changes.push('notes changed');
    }
    const changeSummary = changes.length > 0 ? ` (${changes.join(', ')})` : '';

    // Log the event
    await activityLogService.logEvent(
      'loan_payment_updated',
      'loan_payment',
      paymentId,
      `Updated loan payment: ${loan.name} - $${paymentData.amount.toFixed(2)}${changeSummary}`,
      {
        loanName: loan.name,
        amount: paymentData.amount,
        paymentDate: paymentData.payment_date,
        changes: changes
      }
    );
    
    return updatedPayment;
  }

  /**
   * Delete a payment entry (Requirement 1.4)
   * @param {number} paymentId - Payment ID
   * @returns {Promise<boolean>} True if deleted, false if not found
   */
  async deletePayment(paymentId) {
    // First, verify the payment exists
    const existingPayment = await loanPaymentRepository.findById(paymentId);
    
    if (!existingPayment) {
      return false;
    }
    
    // Verify the loan is eligible for payment tracking
    const loan = await this.verifyLoanEligibility(existingPayment.loan_id);
    
    // Log the event before deletion
    await activityLogService.logEvent(
      'loan_payment_deleted',
      'loan_payment',
      paymentId,
      `Deleted loan payment: ${loan.name} - $${existingPayment.amount.toFixed(2)}`,
      {
        loanName: loan.name,
        amount: existingPayment.amount,
        paymentDate: existingPayment.payment_date
      }
    );
    
    const deleted = await loanPaymentRepository.delete(paymentId);
    if (deleted) {
      await this.recomputeMortgageBalances(loan, existingPayment.payment_date);
    }
    return deleted;
  }

  /**
   * Get a single payment by ID
   * @param {number} paymentId - Payment ID
   * @returns {Promise<Object|null>} Payment entry or null if not found
   */
  async getPaymentById(paymentId) {
    return await loanPaymentRepository.findById(paymentId);
  }
}

module.exports = new LoanPaymentService();
