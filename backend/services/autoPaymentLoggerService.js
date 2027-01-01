/**
 * Auto Payment Logger Service
 * 
 * Handles automatic logging of loan payments from linked fixed expenses.
 * When a fixed expense is linked to a loan and has a due date, this service
 * can automatically create loan payment entries.
 * 
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.6
 */

const { withSharedDatabaseTransaction } = require('../database/db');
const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const fixedExpenseRepository = require('../repositories/fixedExpenseRepository');
const loanRepository = require('../repositories/loanRepository');
const activityLogService = require('./activityLogService');
const loanPaymentService = require('./loanPaymentService');
const balanceCalculationService = require('./balanceCalculationService');
const logger = require('../config/logger');
const plaidConfig = require('../config/plaid');
const plaidRepository = require('../repositories/plaidRepository');
const { fail } = require('../utils/httpError');

/**
 * Note prefix for auto-logged payments
 */
const AUTO_LOG_NOTE_PREFIX = 'Auto-logged from fixed expense';

/**
 * Days after the due date to wait for the bank before asking, when the fixed expense is paid from an account
 * imported from the bank: confirming that payment in the Import Inbox records the loan payment (spec 3.4).
 */
const BANK_WAIT_DAYS = 5;

const localDateString = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const addDays = (dateStr, days) => {
  const date = new Date(`${dateStr}T00:00:00`);
  date.setDate(date.getDate() + days);
  return localDateString(date);
};

/** The day the prompt (and the unconfirmed-payment notification) stops waiting for the bank. */
const bankWaitEnds = (dueDate) => addDays(dueDate, BANK_WAIT_DAYS);

/** Call once the payment is committed */
const announceAutoPayment = async (payment, event) => {
  logger.info('Auto-logged loan payment from fixed expense:', {
    paymentId: payment.id,
    loanId: payment.loan_id,
    amount: payment.amount,
    paymentDate: payment.payment_date
  });
  await activityLogService.logEvent(...event);
};

class AutoPaymentLoggerService {
  /**
   * Save the loan payment of a linked fixed expense and rebuild a mortgage's balances. Call inside a
   * transaction and log the returned event after it commits.
   * @param {Object} fixedExpense - Fixed expense object with linked_loan_id and amount
   * @param {string} paymentDate - Payment date in YYYY-MM-DD format
   * @param {number|null} [expectedLoanId] - Refuse a fixed expense linked to any other loan
   * @returns {Promise<{payment: Object, event: Array}>} The saved payment and its activityLogService.logEvent arguments
   * _Requirements: 4.2, 4.3, 4.4, 4.6_
   */
  async recordPaymentFromFixedExpense(fixedExpense, paymentDate, expectedLoanId = null) {
    // Validate fixed expense has required fields
    if (!fixedExpense) {
      throw new Error('Fixed expense is required');
    }
    
    if (!fixedExpense.linked_loan_id) {
      throw new Error('Fixed expense must be linked to a loan');
    }
    if (expectedLoanId != null &&
        Number(fixedExpense.linked_loan_id) !== Number(expectedLoanId)) {
      throw fail('Fixed expense is not linked to this loan', 400);
    }
    
    if (fixedExpense.amount === undefined || fixedExpense.amount === null) {
      throw new Error('Fixed expense must have an amount');
    }
    loanPaymentService.validatePaymentAmount(fixedExpense.amount);
    
    if (!paymentDate) {
      throw new Error('Payment date is required');
    }
    
    // Validate payment date format
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(paymentDate)) {
      throw new Error('Payment date must be in YYYY-MM-DD format');
    }
    
    // Create the note indicating auto-logged source
    // _Requirements: 4.6_
    const fixedExpenseName = fixedExpense.name || fixedExpense.fixed_expense_name || 'Unknown';
    const note = `${AUTO_LOG_NOTE_PREFIX}: ${fixedExpenseName}`;
    
    const loan = await loanRepository.findById(fixedExpense.linked_loan_id);
    if (!loan) {
      throw new Error('Linked loan not found');
    }
    const payment = await loanPaymentRepository.create({
      loan_id: fixedExpense.linked_loan_id,
      amount: fixedExpense.amount,
      payment_date: paymentDate,
      notes: note
    });
    if (loan.loan_type === 'mortgage') {
      await balanceCalculationService.recomputeMortgageSnapshots(loan, paymentDate);
    }

    // Include fixedExpenseId only when the caller supplies it (e.g. the
    // suggestion flow) so the metadata identifies the source fixed expense.
    const eventMetadata = { loanId: fixedExpense.linked_loan_id, amount: fixedExpense.amount, fixedExpenseName, paymentDate };
    if (fixedExpense.fixed_expense_id !== undefined && fixedExpense.fixed_expense_id !== null) {
      eventMetadata.fixedExpenseId = fixedExpense.fixed_expense_id;
    }
    return {
      payment,
      event: [
        'auto_payment_logged',
        'loan_payment',
        payment.id,
        `Auto-logged payment of $${fixedExpense.amount.toFixed(2)} for ${fixedExpenseName}`,
        eventMetadata
      ]
    };
  }

  /**
   * Create a loan payment entry from a linked fixed expense
   * @param {Object} fixedExpense - Fixed expense object with linked_loan_id and amount
   * @param {string} paymentDate - Payment date in YYYY-MM-DD format
   * @param {number|null} [expectedLoanId] - Refuse a fixed expense linked to any other loan
   * @returns {Promise<Object>} Created loan payment entry
   */
  async createPaymentFromFixedExpense(fixedExpense, paymentDate, expectedLoanId = null) {
    const { payment, event } = await withSharedDatabaseTransaction(
      () => this.recordPaymentFromFixedExpense(fixedExpense, paymentDate, expectedLoanId)
    );
    await announceAutoPayment(payment, event);
    return payment;
  }

  /**
   * Get pending auto-log suggestions for a specific month
   * Returns linked fixed expenses that are eligible for auto-logging:
   * - Have a linked_loan_id
   * - Have a payment_due_day
   * - Due day has passed (or is today)
   * - No loan payment exists for the current month
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @param {Date} [referenceDate] - Reference date (defaults to today)
   * @returns {Promise<Array>} Array of eligible fixed expenses for auto-logging
   * _Requirements: 4.1_
   */
  async getPendingAutoLogSuggestions(year, month, referenceDate = new Date()) {
    // Validate inputs
    if (!year || !month || month < 1 || month > 12) {
      throw new Error('Invalid year or month');
    }
    
    const today = new Date(referenceDate);
    today.setHours(0, 0, 0, 0);
    const currentDayOfMonth = today.getDate();
    
    // Get linked fixed expenses with due dates for the specified month
    const linkedExpenses = await fixedExpenseRepository.getLinkedFixedExpensesForMonth(year, month);
    
    if (linkedExpenses.length === 0) {
      return [];
    }
    
    // Get loan IDs to check for existing payments
    const loanIds = [...new Set(linkedExpenses.map(e => e.loan_id))];
    
    // Check which loans have payments this month
    const paymentStatusMap = await loanPaymentRepository.getPaymentStatusForMonth(
      loanIds,
      year,
      month
    );
    
    // Filter to expenses eligible for auto-logging
    // _Requirements: 4.1_
    const eligibleExpenses = linkedExpenses.filter(expense => {
      // Skip if loan is paid off
      if (expense.is_paid_off === 1) {
        return false;
      }
      
      // Skip if payment already exists for this month
      if (paymentStatusMap.get(expense.loan_id)) {
        return false;
      }
      
      // Only include if due day has passed or is today
      // _Requirements: 4.1_
      if (expense.payment_due_day > currentDayOfMonth) {
        return false;
      }
      
      return true;
    });
    
    const bankPaid = await this.bankImportedPaymentMethodIds();
    const todayStr = localDateString(today);

    // Build suggestion objects with payment date
    const suggestions = eligibleExpenses.map(expense => {
      // Calculate the payment date (year-month-due_day), clamped to last day of month
      // _Requirements: 4.3_
      const monthStr = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const clampedDay = Math.min(expense.payment_due_day, lastDay);
      const dayStr = String(clampedDay).padStart(2, '0');
      const paymentDate = `${year}-${monthStr}-${dayStr}`;
      
      return {
        fixedExpenseId: expense.fixed_expense_id,
        fixedExpenseName: expense.fixed_expense_name,
        amount: expense.amount,
        paymentDueDay: expense.payment_due_day,
        loanId: expense.loan_id,
        loanName: expense.loan_name,
        loanType: expense.loan_type,
        suggestedPaymentDate: paymentDate,
        paymentMethodId: expense.payment_method_id ?? null
      };
    });

    // Paid from a bank-imported account: give the bank payment a few days to arrive and be confirmed in the Inbox
    return suggestions
      .filter(s => !(bankPaid.has(s.paymentMethodId) && todayStr < bankWaitEnds(s.suggestedPaymentDate)))
      .map(({ paymentMethodId: _paymentMethodId, ...suggestion }) => suggestion);
  }

  /**
   * Payment methods whose transactions come from the bank. Empty without Plaid (it is optional) or when the lookup
   * fails, so the prompt then behaves as it always has.
   * @returns {Promise<Set<number>>}
   */
  async bankImportedPaymentMethodIds() {
    const { enabled, environment } = plaidConfig.getPlaidConfig();
    if (!enabled) return new Set();
    try {
      return new Set(await plaidRepository.findImportingPaymentMethodIds(environment));
    } catch (err) {
      logger.warn('Could not read bank-imported payment methods for the loan payment prompt', { error: err.message });
      return new Set();
    }
  }

  /**
   * Auto-log a payment from a suggestion
   * Convenience method that combines getting the fixed expense and creating the payment
   * @param {number} fixedExpenseId - Fixed expense ID
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<Object>} Created loan payment entry
   */
  async autoLogFromSuggestion(fixedExpenseId, year, month, expectedLoanId = null) {
    // One transaction with the check for an existing payment, so two requests can't both log this month's
    const { payment, event } = await withSharedDatabaseTransaction(async () => {
      // Get the linked fixed expenses for the month
      const linkedExpenses = await fixedExpenseRepository.getLinkedFixedExpensesForMonth(year, month);

      // Find the specific expense
      const expense = linkedExpenses.find(e => e.fixed_expense_id === fixedExpenseId);

      if (!expense) {
        throw new Error('Fixed expense not found or not linked to a loan');
      }
      if (expectedLoanId != null && Number(expense.loan_id) !== Number(expectedLoanId)) {
        throw fail('Fixed expense is not linked to this loan', 400);
      }

      if (expense.is_paid_off === 1) {
        throw new Error('Cannot auto-log payment for a paid-off loan');
      }

      // Check if payment already exists
      const hasPayment = await loanPaymentRepository.hasPaymentForMonth(
        expense.loan_id,
        year,
        month
      );

      if (hasPayment) {
        throw new Error('A payment already exists for this loan this month');
      }

      // Calculate the payment date, clamped to last day of month
      const monthStr = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const clampedDay = Math.min(expense.payment_due_day, lastDay);
      const dayStr = String(clampedDay).padStart(2, '0');
      const paymentDate = `${year}-${monthStr}-${dayStr}`;

      return this.recordPaymentFromFixedExpense({
        linked_loan_id: expense.loan_id,
        amount: expense.amount,
        name: expense.fixed_expense_name,
        fixed_expense_id: fixedExpenseId
      }, paymentDate, expectedLoanId);
    });
    await announceAutoPayment(payment, event);
    return payment;
  }
}

module.exports = new AutoPaymentLoggerService();
module.exports.BANK_WAIT_DAYS = BANK_WAIT_DAYS;
module.exports.bankWaitEnds = bankWaitEnds;
