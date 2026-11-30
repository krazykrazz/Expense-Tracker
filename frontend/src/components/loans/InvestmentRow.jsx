import React from 'react';
import { formatCurrency } from '../../utils/formatters';
import BankLinkedBadge from '../bank-import/BankLinkedBadge';
import BankBalance from '../bank-import/BankBalance';
import RowMenu from '../shared/RowMenu';
import './InvestmentRow.css';

/**
 * One investment in the Financial Overview's Investments tab. The row opens its detail view (values, chart, history);
 * Edit / Delete are in the ⋯ menu.
 * @param {{investment: object, bankAccounts?: Array<object>}} props bankAccounts: the bank accounts linked to this
 *   investment (useInvestmentBankLinks); the bank's balance is shown next to the entered value, which it never replaces
 */
const InvestmentRow = ({ investment, bankAccounts, needsUpdate = false, onViewDetails, onEdit, onDelete }) => {
  const { id, name, type, currentValue } = investment;

  return (
    <div className={`investment-row financial-row-stretch ${needsUpdate ? 'needs-update' : ''}`} data-testid={`investment-row-${id}`}>
      <div className="investment-row-main">
        <button
          type="button"
          className="investment-row-info financial-row-open"
          onClick={() => onViewDetails && onViewDetails(investment)}
          title={`View details for ${name}`}
        >
          <span className="investment-row-name">
            {name}
            <span className="investment-row-type-badge" data-testid="type-badge">
              {type}
            </span>
            <BankLinkedBadge accounts={bankAccounts} name={name} balanceOnly />
            {needsUpdate && (
              <span className="investment-row-needs-update-badge" data-testid="needs-update-badge">
                ⚠️ Update Needed
              </span>
            )}
          </span>
          <span className="investment-row-details">
            <span className="investment-row-current-value">
              Current Value: {formatCurrency(currentValue)}
            </span>
          </span>
        </button>
        <BankBalance accounts={bankAccounts} />
        <div className="investment-row-actions">
          <RowMenu
            label={`More actions for ${name}`}
            items={[
              { label: 'Edit', title: `Edit ${name}`, onSelect: () => onEdit && onEdit(investment) },
              { label: 'Delete', title: `Delete ${name}`, danger: true, onSelect: () => onDelete && onDelete(investment) }
            ]}
          />
        </div>
      </div>
    </div>
  );
};

export default InvestmentRow;
