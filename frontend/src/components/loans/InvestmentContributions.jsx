import { useState, useEffect, useCallback } from 'react';
import { getContributions, createContribution, deleteContribution } from '../../services/investmentContributionApi';
import { formatCurrency, formatDate, getTodayLocalDate } from '../../utils/formatters';
import { useReloadTracker } from '../../hooks/useReloadTracker';
import { useSyncReload } from '../../hooks/useSyncEvent';
import { createLogger } from '../../utils/logger';
import Icon from '../shared/Icon';

const logger = createLogger('InvestmentContributions');

const bankTitle = (bank) => [
  `From the bank: ${bank.name}`,
  bank.accountName ? `${bank.accountName}${bank.accountMask ? ` ••${bank.accountMask}` : ''}` : null,
  'Deleting it returns the transfer to the Import Inbox.'
].filter(Boolean).join('\n');

const emptyForm = () => ({ date: getTodayLocalDate(), amount: '', notes: '' });

/**
 * Contributions to one investment (spec 3.3): this year's and all-time totals, the list (newest first) with a bank
 * icon on those recorded from a transfer in the Import Inbox, and a form to add one by hand. They are never
 * spending and don't change the investment's value. Reloads on investment changes from any tab.
 * @param {{investmentId: number}} props
 */
const InvestmentContributions = ({ investmentId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const trackContributions = useReloadTracker();

  const load = useCallback(async (background) => {
    const request = trackContributions(background);
    try {
      const result = await getContributions(investmentId);
      if (!request.isLatest()) return;
      setData(result);
      setError(null);
      request.loaded();
    } catch (err) {
      if (!request.isLatest()) return;
      logger.error('Failed to load contributions:', err);
      if (!request.quiet) setError('Unable to load contributions.');
    }
  }, [investmentId, trackContributions]);

  useEffect(() => { load(); }, [load]);
  useSyncReload(['investment', 'plaid'], () => load(true));

  const handleAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      await createContribution({ investment_id: investmentId, date: form.date, amount: form.amount, notes: form.notes });
      setShowForm(false);
      setForm(emptyForm());
      await load();
    } catch (err) {
      setError(err.message || 'Unable to add the contribution.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (contribution) => {
    const message = contribution.bank
      ? 'Delete this contribution? The bank transfer goes back to the Import Inbox.'
      : 'Delete this contribution?';
    if (!window.confirm(message)) return;
    setBusy(true);
    setError(null);
    try {
      await deleteContribution(contribution.id);
      await load();
    } catch (err) {
      setError(err.message || 'Unable to delete the contribution.');
    } finally {
      setBusy(false);
    }
  };

  const contributions = data?.contributions || [];
  return (
    <div className="investment-value-history-section" data-testid="investment-contributions">
      <div className="investment-value-history-header">
        <h3>Contributions</h3>
        <button className="investment-add-value-button" onClick={() => setShowForm(true)} disabled={busy || showForm}>
          + Add Contribution
        </button>
      </div>

      {data && (
        <div className="investment-contribution-totals" data-testid="investment-contribution-totals">
          <span>{data.totals.year}: <strong>{formatCurrency(data.totals.thisYear)}</strong></span>
          <span>All time: <strong>{formatCurrency(data.totals.allTime)}</strong></span>
        </div>
      )}

      {error && <div className="investment-detail-error" role="alert">{error}</div>}

      {showForm && (
        <div className="investment-add-value-form">
          <h4>Add Contribution</h4>
          <div className="investment-form-row">
            <div className="investment-input-group">
              <label htmlFor="contribution-date">Date *</label>
              <input id="contribution-date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} disabled={busy} />
            </div>
            <div className="investment-input-group">
              <label htmlFor="contribution-amount">Amount *</label>
              <input
                id="contribution-amount"
                type="number"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                disabled={busy}
                step="0.01"
                min="0.01"
                placeholder="0.00"
              />
            </div>
            <div className="investment-input-group">
              <label htmlFor="contribution-notes">Notes</label>
              <input id="contribution-notes" type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} disabled={busy} maxLength={500} />
            </div>
          </div>
          <div className="investment-form-actions">
            <button className="investment-save-button" onClick={handleAdd} disabled={busy || !form.date || !form.amount}>
              {busy ? 'Adding...' : 'Add Contribution'}
            </button>
            <button className="investment-cancel-button" onClick={() => { setShowForm(false); setForm(emptyForm()); }} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {data === null && !error ? (
        <div className="investment-loading">Loading contributions...</div>
      ) : contributions.length === 0 ? (
        <div className="investment-empty-history">
          No contributions yet. Add one here, or record a transfer with Record contribution in the bank Import Inbox.
        </div>
      ) : (
        <div className="investment-value-table-container">
          <table className="investment-value-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Amount</th>
                <th>Notes</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {contributions.map(contribution => (
                <tr key={contribution.id} data-testid="investment-contribution-row">
                  <td className="investment-value-date">{formatDate(contribution.date)}</td>
                  <td className="investment-value-amount">
                    {formatCurrency(contribution.amount)}
                    {contribution.bank && (
                      <span
                        className="bank-confirmed-indicator confirmed bank-linked-badge investment-value-bank"
                        title={bankTitle(contribution.bank)}
                        role="img"
                        aria-label={bankTitle(contribution.bank).replace(/\n/g, ' ')}
                        data-testid="investment-contribution-bank"
                      >
                        <Icon name="bank" size={13} />
                      </span>
                    )}
                  </td>
                  <td>{contribution.notes || '—'}</td>
                  <td className="investment-value-actions">
                    <button
                      className="investment-delete-button"
                      onClick={() => handleDelete(contribution)}
                      disabled={busy}
                      title="Delete"
                      aria-label={`Delete the ${formatCurrency(contribution.amount)} contribution on ${formatDate(contribution.date)}`}
                    >
                      🗑️
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default InvestmentContributions;
