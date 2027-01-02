import { useState } from 'react';
import { createSplitExpenses } from '../../services/expenseApi';
import usePaymentMethods from '../../hooks/usePaymentMethods';
import usePlaceAutocomplete from '../../hooks/usePlaceAutocomplete';
import useSplitParts, { splitPartsPayload } from '../../hooks/useSplitParts';
import SplitParts from './SplitParts';
import './ExpenseForm.css';
import './SplitExpenseForm.css';

/**
 * One receipt entered as several expenses, one per category. The parts share the date, place and payment method and
 * are independent expenses once saved. It saves only when the parts add up to the receipt total.
 *
 * @param {{initial: {date: string, place: string, amount: string, type: string, payment_method_id: number|null},
 *   onBack: Function, onExpensesAdded: (expenses: object[]) => void}} props
 */
const SplitExpenseForm = ({ initial, onBack, onExpensesAdded }) => {
  const { places } = usePlaceAutocomplete();

  const [shared, setShared] = useState({ date: initial.date, place: initial.place, payment_method_id: initial.payment_method_id });
  const {
    paymentMethods, loading: methodsLoading, error: methodsError, inactivePaymentMethod, getLastUsedId, saveLastUsed,
    canPickDefault, defaultPaymentMethodId
  } = usePaymentMethods({ selectedPaymentMethodId: Number(shared.payment_method_id) || null });
  const [total, setTotal] = useState(initial.amount);
  const split = useSplitParts(initial.type, total);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const paymentMethodId = Number(shared.payment_method_id) || null;
  // Start from the method used last (or Cash, else the first), kept in state so a later refresh can't change it
  if (!paymentMethodId && canPickDefault && paymentMethods.length > 0) {
    const fallback = paymentMethods.find(method => method.id === defaultPaymentMethodId) || paymentMethods[0];
    const startingId = getLastUsedId(paymentMethods) || fallback.id;
    setShared(prev => ({ ...prev, payment_method_id: startingId }));
  }

  const canSave = Boolean(shared.date && paymentMethodId) && split.isComplete;

  const updateShared = (field) => (e) => setShared(prev => ({ ...prev, [field]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const { expenses } = await createSplitExpenses(
        { date: shared.date, place: shared.place.trim(), payment_method_id: paymentMethodId },
        splitPartsPayload(split.parts)
      );
      saveLastUsed(paymentMethodId);
      onExpensesAdded(expenses);
    } catch (err) {
      setError(err.message);
      setIsSubmitting(false);
    }
  };

  return (
    <div className="expense-form-container">
      <h2>Split Expense</h2>
      <p className="split-expense-intro">
        Enter one receipt across several categories. Each part is saved as its own expense.
      </p>
      <form onSubmit={handleSubmit} className="expense-form">
        <fieldset disabled={isSubmitting} className="expense-form-fieldset">
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="split-date">Date *</label>
              <input type="date" id="split-date" value={shared.date} onChange={updateShared('date')} required />
            </div>
            <div className="form-group">
              <label htmlFor="split-place">Place</label>
              <input
                type="text"
                id="split-place"
                value={shared.place}
                onChange={updateShared('place')}
                list="split-place-options"
                maxLength="200"
                placeholder="Where was this expense?"
                autoComplete="off"
              />
              <datalist id="split-place-options">
                {places.map(place => <option key={place} value={place} />)}
              </datalist>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="split-method">Payment Method *</label>
              {methodsError ? (
                <div className="payment-methods-error">{methodsError}</div>
              ) : (
                <select id="split-method" value={paymentMethodId || ''} onChange={updateShared('payment_method_id')} required disabled={methodsLoading}>
                  <option value="">Select payment method...</option>
                  {paymentMethods.map(method => (
                    <option key={method.id} value={method.id}>{method.display_name}</option>
                  ))}
                  {inactivePaymentMethod && (
                    <option value={inactivePaymentMethod.id}>{inactivePaymentMethod.display_name} (inactive)</option>
                  )}
                </select>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="split-total">Receipt total *</label>
              <input
                type="number"
                id="split-total"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
                step="0.01"
                min="0.01"
                placeholder="0.00"
                required
              />
            </div>
          </div>

          <SplitParts split={split} />

          {error && <div className="message error" role="alert">{error}</div>}

          <button type="submit" className="submit-button" disabled={!canSave || isSubmitting}>
            {isSubmitting ? 'Adding...' : `Add ${split.parts.length} Expenses`}
          </button>
          <button type="button" className="split-expense-link" onClick={onBack}>Back to a single expense</button>
        </fieldset>
      </form>
    </div>
  );
};

export default SplitExpenseForm;
