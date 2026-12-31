import React from 'react';
import { formatCurrency } from '../../utils/formatters';
import RowMenu from '../shared/RowMenu';
import { MeterBar } from '../financial/FinancialBars';
import { mortgageEquity, formatShare } from '../../utils/financialOverview';
import './LoanRow.css';

/**
 * LoanRow — one loan in the Financial Overview's Loans tab. The row opens the loan's detail view; Log Payment stays
 * visible when payment tracking is on, and Edit / Delete are in the ⋯ menu.
 */
const LoanRow = ({ loan, needsUpdate = false, fixedExpenseCount = 0, onLogPayment, onViewDetails, onEdit, onDelete }) => {
  const {
    id,
    name,
    loan_type,
    currentBalance,
    currentRate,
    payment_tracking_enabled
  } = loan;

  const getTypeBadge = () => {
    switch (loan_type) {
      case 'line_of_credit': return { label: 'LOC', className: 'loc' };
      case 'mortgage': return { label: 'Mortgage', className: 'mortgage' };
      default: return { label: 'Loan', className: 'loan' };
    }
  };

  const typeBadge = getTypeBadge();
  const equity = loan_type === 'mortgage'
    ? mortgageEquity(currentBalance, loan.estimated_property_value, loan.currentEquity)
    : null;
  const balanceDisplay = currentBalance != null && Number.isFinite(Number(currentBalance))
    ? formatCurrency(currentBalance)
    : '—';

  return (
    <div className={`loan-row financial-row-stretch ${needsUpdate ? 'needs-update' : ''}`} data-testid={`loan-row-${id}`}>
      <div className="loan-row-content">
        <button
          type="button"
          className="loan-row-info financial-row-open"
          onClick={() => onViewDetails && onViewDetails(loan)}
          title={`View details for ${name}`}
        >
          <span className="loan-row-name">
            {name}
            <span className={`loan-row-type-badge ${typeBadge.className}`} data-testid="type-badge">
              {typeBadge.label}
            </span>
            {fixedExpenseCount > 0 && (
              <span className="loan-row-fixed-expense-badge" data-testid="fixed-expense-badge" title={`${fixedExpenseCount} linked fixed expense(s)`}>
                📋 {fixedExpenseCount}
              </span>
            )}
            {needsUpdate && (
              <span className="loan-row-needs-update-badge" data-testid="needs-update-badge">
                ⚠️ Update Needed
              </span>
            )}
          </span>
          <span className="loan-row-details">
            Rate: {currentRate != null && currentRate > 0 ? `${currentRate}%` : 'N/A'} | Balance: <span className="loan-row-balance-badge">{balanceDisplay}</span>
            {equity && (
              <span className="loan-row-equity">
                <MeterBar fraction={equity.fraction} tone="good" label={`Equity ${formatShare(equity.fraction)} of the property value`} />
                Equity {formatCurrency(equity.amount)} ({formatShare(equity.fraction)})
              </span>
            )}
          </span>
        </button>
        <div className="loan-row-actions">
          {payment_tracking_enabled && (
            <button
              type="button"
              className="financial-action-btn-primary"
              onClick={() => onLogPayment && onLogPayment(loan)}
              title={`Log payment for ${name}`}
              data-testid="log-payment-button"
            >
              Log Payment
            </button>
          )}
          <RowMenu
            label={`More actions for ${name}`}
            items={[
              { label: 'Edit', title: `Edit ${name}`, onSelect: () => onEdit && onEdit(loan) },
              { label: 'Delete', title: `Delete ${name}`, danger: true, onSelect: () => onDelete && onDelete(loan) }
            ]}
          />
        </div>
      </div>
    </div>
  );
};

export default LoanRow;
