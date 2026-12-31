import { useState } from 'react';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { createLogger } from '../../utils/logger';
import LoanPaymentBankIndicator from '../bank-import/LoanPaymentBankIndicator';
import './LoanPaymentHistory.css';

const logger = createLogger('LoanPaymentHistory');

/**
 * LoanPaymentHistory Component
 * 
 * Displays payment history for loans and mortgages in reverse chronological order.
 * Shows payment date, amount, and running balance after each payment.
 * Includes edit and delete buttons for each payment entry.
 * 
 * Requirements: 1.2, 6.2
 */
const LoanPaymentHistory = ({
  payments = [],
  initialBalance = 0,
  loading = false,
  onEdit = () => {},
  onDelete = () => {},
  disabled = false,
  hideRunningBalance = false,
  hideRunningBalanceRows = false,
  serverHistory = null,
  totalPayments: totalPaymentsOverride = null,
  currentBalance: currentBalanceOverride
}) => {
  const [deletingId, setDeletingId] = useState(null);

  /**
   * Calculate running balance for each payment
   * Payments are expected in reverse chronological order (newest first)
   * Running balance = initial_balance - cumulative sum of payments up to that point
   * 
   * Property 14: Running Balance in Payment History
   * Validates: Requirements 6.2
   */
  const calculateRunningBalances = () => {
    if (!payments || payments.length === 0) {
      return [];
    }

    // Mortgages: balances come from the server's interest-aware history
    if (serverHistory?.length) {
      const byId = new Map(serverHistory.map(entry => [entry.id, entry]));
      return payments.map(payment => {
        const entry = byId.get(payment.id);
        return {
          ...payment,
          runningBalance: !payment.hasNonFinitePaymentAmount && entry ? entry.runningBalance : null,
          interestAccrued: !payment.hasNonFinitePaymentAmount && entry ? entry.interestAccrued : null,
          principalPaid: !payment.hasNonFinitePaymentAmount && entry ? entry.principalPaid : null
        };
      });
    }

    if (payments.some(payment =>
      payment.hasNonFinitePaymentAmount ||
      payment.amount == null ||
      !Number.isFinite(Number(payment.amount))
    )) {
      return payments.map(payment => ({ ...payment, runningBalance: null }));
    }

    if (hideRunningBalanceRows) {
      return payments.map(payment => ({ ...payment, runningBalance: null }));
    }

    // Reverse to chronological order for calculation
    const chronological = [...payments].reverse();
    
    let cumulativePayments = 0;
    const withBalances = chronological.map(payment => {
      cumulativePayments += payment.amount;
      const runningBalance = Math.max(0, initialBalance - cumulativePayments);
      return {
        ...payment,
        runningBalance
      };
    });

    // Return in reverse chronological order (newest first) for display
    return withBalances.reverse();
  };

  const paymentsWithBalances = calculateRunningBalances();

  // Handle delete with confirmation
  const handleDelete = async (paymentId) => {
    if (disabled || deletingId) return;

    const fromBank = payments.find(payment => payment.id === paymentId)?.bankConfirmation;
    const confirmed = window.confirm(
      `Are you sure you want to delete this payment? This will recalculate the loan balance.${
        fromBank ? '\n\nThe bank payment stays confirmed on its fixed expense.' : ''}`
    );

    if (!confirmed) return;

    setDeletingId(paymentId);
    try {
      await onDelete(paymentId);
    } catch (err) {
      logger.error('Failed to delete payment:', err);
    } finally {
      setDeletingId(null);
    }
  };

  // Handle edit
  const handleEdit = (payment) => {
    if (disabled) return;
    onEdit(payment);
  };

  // Calculate totals
  const hasInvalidPaymentAmount = payments.some(payment =>
    payment.hasNonFinitePaymentAmount ||
    payment.amount == null ||
    !Number.isFinite(Number(payment.amount))
  );
  const totalPayments = totalPaymentsOverride ??
    (hasInvalidPaymentAmount ? null : payments.reduce((sum, p) => sum + Number(p.amount), 0));
  const currentBalance = currentBalanceOverride !== undefined
    ? currentBalanceOverride
    : hasInvalidPaymentAmount ? null : Math.max(0, initialBalance - totalPayments);
  const showSplit = !!serverHistory?.some(entry =>
    entry.interestAccrued != null && entry.principalPaid != null
  ) && !hideRunningBalance && !hideRunningBalanceRows;
  const showRunningBalanceColumn = !hideRunningBalance && !hideRunningBalanceRows;
  const formatOptional = (value) => (value == null ? '—' : formatCurrency(value));

  if (loading && payments.length === 0) {
    return (
      <div className="loan-payment-history-container">
        <div className="loan-payment-history-loading">
          Loading payment history...
        </div>
      </div>
    );
  }

  return (
    <div className="loan-payment-history-container">
      <div className="loan-payment-history-header">
        <h3>Payment History</h3>
        <div className="loan-payment-history-summary">
          <span className="summary-item">
            <span className="summary-label">Total Payments:</span>
            <span className="summary-value positive">{formatOptional(totalPayments)}</span>
          </span>
          {!hideRunningBalance && (
          <span className="summary-item">
            <span className="summary-label">Current Balance:</span>
            <span className="summary-value">{formatOptional(currentBalance)}</span>
          </span>
          )}
        </div>
      </div>

      {payments.length === 0 ? (
        <div className="loan-payment-history-empty">
          <p>No payments recorded yet.</p>
          <p className="empty-hint">Use the form above to log your first payment.</p>
        </div>
      ) : (
        <div className="loan-payment-history-table-container">
          <table className="loan-payment-history-table">
            <thead>
              <tr>
                <th>Date</th>
                <th className="amount-col">Amount</th>
                {showSplit && <th className="amount-col">Interest</th>}
                {showSplit && <th className="amount-col">Principal</th>}
                {showRunningBalanceColumn && <th className="balance-col">Balance After</th>}
                <th className="notes-col">Notes</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paymentsWithBalances.map((payment) => {
                const isDeleting = deletingId === payment.id;
                
                return (
                  <tr 
                    key={payment.id} 
                    className={isDeleting ? 'deleting' : ''}
                  >
                    <td className="date-cell">
                      {formatDate(payment.payment_date)}
                      <LoanPaymentBankIndicator payment={payment} />
                    </td>
                    <td className="amount-cell">
                      <span className="payment-amount">
                        {payment.hasNonFinitePaymentAmount
                          ? 'Invalid amount'
                          : `-${formatCurrency(payment.amount)}`}
                      </span>
                    </td>
                    {showSplit && (
                    <td className="amount-cell">{formatOptional(payment.interestAccrued)}</td>
                    )}
                    {showSplit && (
                    <td className="amount-cell">{formatOptional(payment.principalPaid)}</td>
                    )}
                    {showRunningBalanceColumn && (
                    <td className="balance-cell">
                      <span className="running-balance">
                        {formatOptional(payment.runningBalance)}
                      </span>
                    </td>
                    )}
                    <td className="notes-cell">
                      {payment.notes ? (
                        <span className="payment-notes" title={payment.notes}>
                          {payment.notes}
                        </span>
                      ) : (
                        <span className="no-notes">—</span>
                      )}
                    </td>
                    <td className="actions-cell">
                      <div className="payment-actions">
                        <button
                          className="payment-edit-btn"
                          onClick={() => handleEdit(payment)}
                          disabled={disabled || isDeleting}
                          title="Edit payment"
                          aria-label={`Edit payment from ${formatDate(payment.payment_date)}`}
                        >
                          ✏️
                        </button>
                        <button
                          className="payment-delete-btn"
                          onClick={() => handleDelete(payment.id)}
                          disabled={disabled || isDeleting}
                          title="Delete payment"
                          aria-label={`Delete payment from ${formatDate(payment.payment_date)}`}
                        >
                          {isDeleting ? '...' : '🗑️'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {payments.length > 0 && (
        <div className="loan-payment-history-footer">
          <span className="payment-count">
            {payments.length} payment{payments.length !== 1 ? 's' : ''} recorded
          </span>
        </div>
      )}
    </div>
  );
};

export default LoanPaymentHistory;
