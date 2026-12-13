import { CATEGORIES } from '../../utils/constants';
import { formatCurrency } from '../../utils/formatters';
import Icon from '../shared/Icon';
import './ExpenseForm.css';
import './SplitExpenseForm.css';

/**
 * The category rows of a split receipt, the "add another category" link and what is left to allocate.
 * @param {{split: ReturnType<typeof import('../../hooks/useSplitParts').default>}} props
 */
const SplitParts = ({ split: { parts, totalCents, leftCents, updatePart, addPart, removePart } }) => {
  let balanceText = 'Fully allocated';
  if (leftCents > 0) balanceText = `${formatCurrency(leftCents / 100)} left to allocate`;
  if (leftCents < 0) balanceText = `${formatCurrency(-leftCents / 100)} over the total`;

  return (
    <>
      <div className="split-parts" role="group" aria-label="Parts of the split">
        {parts.map((part, index) => (
          <div className="split-part" key={part.key}>
            <div className="form-group">
              <label htmlFor={`split-type-${part.key}`}>Category {index + 1} *</label>
              <select id={`split-type-${part.key}`} value={part.type} onChange={(e) => updatePart(part.key, 'type', e.target.value)} required>
                {CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor={`split-amount-${part.key}`}>Amount *</label>
              <input
                type="number"
                id={`split-amount-${part.key}`}
                value={part.amount}
                onChange={(e) => updatePart(part.key, 'amount', e.target.value)}
                step="0.01"
                min="0.01"
                placeholder="0.00"
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor={`split-notes-${part.key}`}>Notes</label>
              <input
                type="text"
                id={`split-notes-${part.key}`}
                value={part.notes}
                onChange={(e) => updatePart(part.key, 'notes', e.target.value)}
                maxLength="200"
              />
            </div>
            <button
              type="button"
              className="split-part-remove"
              onClick={() => removePart(part.key)}
              disabled={parts.length <= 2}
              aria-label={`Remove category ${index + 1}`}
              title="Remove this part"
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        ))}
      </div>

      <div className="split-footer">
        <button type="button" className="split-expense-link" onClick={addPart}>+ Add another category</button>
        <span className={`split-balance${leftCents === 0 && totalCents > 0 ? ' balanced' : ''}`} role="status">{balanceText}</span>
      </div>
    </>
  );
};

export default SplitParts;
