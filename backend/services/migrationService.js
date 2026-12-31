/**
 * Migration Service
 * 
 * Handles migration of existing balance entries to payment entries.
 * Converts balance differences to payments for loans and mortgages.
 * 
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5
 */

const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const loanRepository = require('../repositories/loanRepository');
const activityLogService = require('./activityLogService');
const { getDatabase, withTransaction } = require('../database/db');
const { fail } = require('../utils/httpError');
const { round2, subtractMoneyExact } = require('../utils/money');

class MigrationService {
  /**
   * Verify loan exists and is eligible for migration
   * Migration is only available for loans and mortgages, not lines of credit
   * @param {number} loanId - Loan ID
   * @returns {Promise<Object>} The loan object
   * @throws {Error} If loan not found or is a line of credit
   */
  async verifyLoanEligibility(loanId) {
    const loan = await loanRepository.findById(loanId);
    
    if (!loan) {
      throw new Error('Loan not found');
    }
    
    if (loan.loan_type === 'line_of_credit') {
      throw new Error('Migration is only available for loans and mortgages');
    }
    
    return loan;
  }

  async _getBalanceEntriesForMigration(loan) {
    const balanceEntries = await loanBalanceRepository.getBalanceHistory(loan.id);
    return loan.loan_type === 'mortgage'
      ? balanceEntries.filter(entry => entry.source !== 'auto')
      : balanceEntries;
  }

  /**
   * Calculate payment amounts from consecutive balance differences
   * @param {Array} balanceEntries - Balance entries sorted chronologically (oldest first)
   * @returns {Object} { payments: Array, skipped: Array }
   */
  calculatePaymentsFromBalances(balanceEntries) {
    const payments = [];
    const skipped = [];
    
    if (balanceEntries.length < 2) {
      // Need at least 2 entries to calculate differences
      return { payments, skipped };
    }
    
    for (let i = 1; i < balanceEntries.length; i++) {
      const previousEntry = balanceEntries[i - 1];
      const currentEntry = balanceEntries[i];
      
      const previousBalance = previousEntry.exact_remaining_balance ?? previousEntry.remaining_balance;
      const currentBalance = currentEntry.exact_remaining_balance ?? currentEntry.remaining_balance;
      const balanceDifference = round2(subtractMoneyExact(previousBalance, currentBalance));
      
      if (balanceDifference > 0) {
        // Balance decreased - this represents a payment (Requirement 4.1)
        // Create payment date as the first day of the current entry's month (Requirement 4.2)
        const paymentDate = `${currentEntry.year}-${String(currentEntry.month).padStart(2, '0')}-01`;
        
        payments.push({
          balanceEntryId: currentEntry.id,
          previousBalanceEntryId: previousEntry.id,
          paymentAmount: balanceDifference,
          paymentDate: paymentDate,
          previousBalance,
          currentBalance
        });
      } else if (balanceDifference < 0) {
        // Balance increased - skip this entry (Requirement 4.4)
        skipped.push({
          balanceEntryId: currentEntry.id,
          reason: 'Balance increased (additional borrowing)',
          previousBalance,
          currentBalance,
          increase: Math.abs(balanceDifference)
        });
      }
      // If balanceDifference === 0, no payment was made, skip silently
    }
    
    return { payments, skipped };
  }

  /**
   * Preview migration without executing (dry-run)
   * @param {number} loanId - Loan ID
   * @returns {Promise<Object>} Preview of what would be migrated
   */
  async previewMigration(loanId) {
    // Verify loan exists and is eligible
    const loan = await this.verifyLoanEligibility(loanId);

    if ((await loanPaymentRepository.findByLoan(loanId)).length > 0) {
      return {
        loanId,
        loanName: loan.name,
        canMigrate: false,
        message: 'Migration is unavailable because payment entries already exist',
        converted: [],
        skipped: [],
        summary: {
          totalConverted: 0,
          totalSkipped: 0,
          totalPaymentAmount: 0
        }
      };
    }
    
    // Get balance entries in chronological order (oldest first)
    const balanceEntries = await this._getBalanceEntriesForMigration(loan);
    
    if (balanceEntries.length === 0) {
      return {
        loanId,
        loanName: loan.name,
        canMigrate: false,
        message: 'No balance entries to migrate',
        converted: [],
        skipped: [],
        summary: {
          totalConverted: 0,
          totalSkipped: 0,
          totalPaymentAmount: 0
        }
      };
    }
    
    if (balanceEntries.length === 1) {
      return {
        loanId,
        loanName: loan.name,
        canMigrate: false,
        message: 'Need at least 2 balance entries to calculate payments',
        converted: [],
        skipped: [],
        summary: {
          totalConverted: 0,
          totalSkipped: 0,
          totalPaymentAmount: 0
        }
      };
    }
    
    // Calculate what would be migrated
    const { payments, skipped } = this.calculatePaymentsFromBalances(balanceEntries);
    
    const totalPaymentAmount = round2(payments.reduce((sum, p) => sum + p.paymentAmount, 0));
    
    // Build a more helpful message when no payments can be created
    let message;
    if (payments.length > 0) {
      message = `Ready to convert ${payments.length} balance difference(s) to payment(s)`;
    } else if (skipped.length > 0) {
      message = `No payments to create. ${skipped.length} balance change(s) were skipped because the balance increased (additional borrowing).`;
    } else {
      message = 'No payments to create. The balance remained the same between all entries.';
    }
    
    return {
      loanId,
      loanName: loan.name,
      canMigrate: payments.length > 0,
      message,
      converted: payments.map(p => ({
        balanceEntryId: p.balanceEntryId,
        paymentAmount: p.paymentAmount,
        paymentDate: p.paymentDate,
        previousBalance: round2(p.previousBalance),
        currentBalance: round2(p.currentBalance)
      })),
      skipped: skipped.map(s => ({
        balanceEntryId: s.balanceEntryId,
        reason: s.reason,
        previousBalance: round2(s.previousBalance),
        currentBalance: round2(s.currentBalance),
        increase: round2(s.increase)
      })),
      summary: {
        totalConverted: payments.length,
        totalSkipped: skipped.length,
        totalPaymentAmount
      }
    };
  }

  /**
   * Migrate balance entries to payment entries (Requirement 4.1, 4.2, 4.3, 4.4, 4.5)
   * @param {number} loanId - Loan ID
   * @param {string|null} tabId - Tab ID for SSE filtering
   * @returns {Promise<Object>} { converted, skipped, errors, summary }
   */
  async migrateBalanceEntries(loanId, tabId = null) {
    const db = await getDatabase();
    const result = await withTransaction(db, async () => {
      const loan = await this.verifyLoanEligibility(loanId);
      if ((await loanPaymentRepository.findByLoan(loanId)).length > 0) {
        throw fail('Migration is unavailable because payment entries already exist', 409);
      }

      const balanceEntries = await this._getBalanceEntriesForMigration(loan);
      if (balanceEntries.length < 2) {
        return {
          loanId,
          loanName: loan.name,
          converted: [],
          skipped: [],
          errors: [],
          summary: {
            totalConverted: 0,
            totalSkipped: 0,
            totalPaymentAmount: 0,
            totalErrors: 0
          },
          message: balanceEntries.length === 0
            ? 'No balance entries to migrate'
            : 'Need at least 2 balance entries to calculate payments'
        };
      }

      const { payments, skipped } = this.calculatePaymentsFromBalances(balanceEntries);
      const converted = [];
      for (const payment of payments) {
        const createdPayment = await loanPaymentRepository.create({
          loan_id: loanId,
          amount: payment.paymentAmount,
          payment_date: payment.paymentDate,
          notes: `Migrated from balance entry (${round2(payment.previousBalance)} → ${round2(payment.currentBalance)})`
        });
        converted.push({
          balanceEntryId: payment.balanceEntryId,
          paymentId: createdPayment.id,
          paymentAmount: payment.paymentAmount,
          paymentDate: payment.paymentDate
        });
      }

      const totalPaymentAmount = round2(converted.reduce((sum, entry) => sum + entry.paymentAmount, 0));
      return {
        loanId,
        loanName: loan.name,
        converted,
        skipped: skipped.map(entry => ({
          balanceEntryId: entry.balanceEntryId,
          reason: entry.reason
        })),
        errors: [],
        summary: {
          totalConverted: converted.length,
          totalSkipped: skipped.length,
          totalPaymentAmount,
          totalErrors: 0
        },
        message: `Migration complete: ${converted.length} payment(s) created, ${skipped.length} skipped`
      };
    });

    if (result.converted.length > 0) {
      await activityLogService.logEvent(
        'loan_balances_migrated',
        'loan_payment',
        loanId,
        `Migrated ${result.converted.length} balance entr${result.converted.length === 1 ? 'y' : 'ies'} to payments for ${result.loanName} ($${result.summary.totalPaymentAmount.toFixed(2)})`,
        {
          loanName: result.loanName,
          converted: result.converted.length,
          skipped: result.summary.totalSkipped,
          errors: result.summary.totalErrors,
          totalPaymentAmount: result.summary.totalPaymentAmount,
          tabId
        }
      );
    }
    
    return result;
  }
}

module.exports = new MigrationService();
