import { useState } from 'react';
import useSplitParts, { splitPartsPayload } from '../../../hooks/useSplitParts';
import SplitParts from '../../expenses/SplitParts';
import { formatCurrency } from '../../../utils/formatters';

/**
 * Add a bank charge as one new expense per category, for a receipt that covered several. The parts must add up to
 * the charge; the place and date are pre-filled from the bank.
 * @param {{txn: object, onSubmit: (fields: {place: string, date: string, parts: Array}) => void, onCancel: Function, busy: boolean}} props
 */
const AddSplitForm = ({ txn, onSubmit, onCancel, busy }) => {
  const [fields, setFields] = useState({ place: txn.place, date: txn.date });
  const split = useSplitParts(txn.suggestedCategory || 'Other', txn.amount);
  const set = (name) => (event) => setFields(prev => ({ ...prev, [name]: event.target.value }));

  return (
    <form
      className="inbox-match-picker"
      data-testid="add-split-form"
      onSubmit={(event) => { event.preventDefault(); onSubmit({ ...fields, parts: splitPartsPayload(split.parts) }); }}
    >
      <p className="bank-import-muted">
        The bank charged {formatCurrency(txn.amount)}. Give each category its share: every part becomes its own expense.
      </p>
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="inbox-split-place">Place</label>
          <input id="inbox-split-place" value={fields.place} onChange={set('place')} maxLength={200} />
        </div>
        <div className="form-group">
          <label htmlFor="inbox-split-date">Date</label>
          <input id="inbox-split-date" type="date" value={fields.date} onChange={set('date')} required />
        </div>
      </div>
      <SplitParts split={split} />
      <div className="inbox-form-actions">
        <button type="submit" className="bank-import-primary" disabled={busy || !split.isComplete || !fields.date}>
          Add {split.parts.length} expenses
        </button>
        <button type="button" className="bank-import-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
};

export default AddSplitForm;
