import React from 'react';
import { formatCurrency } from '../../utils/formatters';
import { countsTowardNetWorth, groupInvestmentsByType } from '../../utils/investmentGroups';
import './InvestmentGroups.css';

/**
 * The Investments section's list: a total with each type's amount, then one block per type (RRSP, TFSA, RESP) with its
 * subtotal and an Add button that starts a new investment of that type. Values are the entered current values, so it
 * looks the same with or without a bank connection; a row shows the bank's balance when one is linked. The total is
 * what counts toward net worth, so a type that doesn't (RESP) is left out of it and marked.
 *
 * @param {{investments: Array<object>, renderRow: (investment: object) => React.ReactNode,
 *   onAdd: (type: string) => void, addDisabled?: boolean}} props
 */
const InvestmentGroups = ({ investments, renderRow, onAdd, addDisabled = false }) => {
  const groups = groupInvestmentsByType(investments);
  const total = groups.filter(group => countsTowardNetWorth(group.type)).reduce((sum, group) => sum + group.total, 0);
  const someExcluded = groups.some(group => !countsTowardNetWorth(group.type));

  return (
    <div className="investment-groups">
      <div className="investment-summary" data-testid="investment-summary">
        <div className="investment-summary-total">
          <span className="investment-summary-label">
            {someExcluded ? 'Total (RESPs not included)' : 'Total investments'}
          </span>
          <span className="investment-summary-amount">{formatCurrency(total)}</span>
        </div>
        {groups.map(group => (
          <div className="investment-summary-type" key={group.type} data-testid={`investment-summary-${group.type}`}>
            <span className="investment-summary-label">{group.type}</span>
            <span className="investment-summary-amount">{formatCurrency(group.total)}</span>
          </div>
        ))}
      </div>
      {groups.map(group => (
        <section className="investment-group" key={group.type} data-testid={`investment-group-${group.type}`} aria-label={`${group.type} accounts`}>
          <div className="investment-group-header">
            <h4 className="investment-group-title">
              {group.type} <span className="investment-group-count">({group.items.length})</span>
            </h4>
            {!countsTowardNetWorth(group.type) && (
              <span className="investment-group-note" title="Not included in the investments total or net worth">
                Not in net worth
              </span>
            )}
            <span className="investment-group-total">{formatCurrency(group.total)}</span>
            <button
              type="button"
              className="investment-group-add"
              onClick={() => onAdd(group.type)}
              disabled={addDisabled}
              title={`Add a ${group.type} account`}
            >
              + Add {group.type}
            </button>
          </div>
          <div className="financial-section-list">
            {group.items.map(investment => renderRow(investment))}
          </div>
        </section>
      ))}
    </div>
  );
};

export default InvestmentGroups;
