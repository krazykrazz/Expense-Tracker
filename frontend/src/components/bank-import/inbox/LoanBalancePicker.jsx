import { useEffect, useState } from 'react';
import { getLoanBalanceCandidates } from '../../../services/plaidApi';
import { formatCurrency, formatMonthYear } from '../../../utils/formatters';

const REASON_LABELS = {
  exact: { text: 'Exact', title: 'The balance went up by exactly this deposit (less any draws already linked to it)' },
  room: { text: 'Fits', title: 'The balance went up by more than this deposit (less any draws already linked to it)' },
  next: { text: 'Next entry', title: 'The first balance entry after this deposit' }
};

/**
 * Link a lender's deposit (a line-of-credit draw) to the manual balance entry it explains (spec 3.10). The balance
 * you typed is never changed: the deposit only shows beside it in the loan's balance history. Several deposits may
 * explain one entry.
 * @param {{txn: object, busy: boolean, onCancel: Function, onSubmit: (loanBalanceId: number) => void}} props
 */
const LoanBalancePicker = ({ txn, busy, onCancel, onSubmit }) => {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [loanId, setLoanId] = useState(null);
  const [entryId, setEntryId] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    getLoanBalanceCandidates(txn.id, { signal: controller.signal })
      .then(result => {
        setData(result);
        const start = result.suggestion ? result.loans.find(loan => loan.id === result.suggestion.loanId) : result.loans[0];
        setLoanId(start ? start.id : null);
        setEntryId(result.suggestion ? result.suggestion.entryId : null);
      })
      .catch(err => { if (err.name !== 'AbortError') setLoadError(err.message); });
    return () => controller.abort();
  }, [txn.id]);

  const loans = data?.loans ?? [];
  const loan = loans.find(l => l.id === loanId) ?? null;
  const suggestion = data?.suggestion ?? null;
  const chosen = loan?.entries.find(entry => entry.id === entryId) ?? null;

  const chooseLoan = (event) => {
    const next = Number(event.target.value);
    setLoanId(next);
    setEntryId(suggestion && suggestion.loanId === next ? suggestion.entryId : null);
  };

  return (
    <div className="inbox-match-picker loan-balance-picker" data-testid="loan-balance-picker">
      <div className="bank-import-muted">
        A draw on a line of credit. The balance you typed is not changed: this deposit is shown beside the entry it explains
        in the loan&apos;s balance history. Several deposits can explain one entry.
      </div>
      {loadError && <div className="bank-import-error" role="alert">{loadError}</div>}
      {!data && !loadError && <div className="bank-import-muted">Loading balances…</div>}
      {data && loans.length === 0 && <div className="bank-import-muted">No line of credit to link to.</div>}
      {loans.length > 1 && (
        <label>
          Loan{' '}
          <select value={loanId ?? ''} onChange={chooseLoan} disabled={busy} aria-label="Line of credit">
            {loans.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      {loan && loan.entries.length === 0 && (
        <div className="bank-import-muted">{loan.name} has no balance entries yet: enter its balance first, then link the draw to it.</div>
      )}
      {loan && loan.entries.length > 0 && (
        <ul>
          {loan.entries.map(entry => {
            const reason = suggestion && suggestion.entryId === entry.id ? REASON_LABELS[suggestion.reason] : null;
            return (
              <li key={entry.id} data-testid="loan-balance-entry">
                <label className="inbox-inline-check">
                  <input
                    type="radio"
                    name={`loan-balance-${txn.id}`}
                    checked={entryId === entry.id}
                    onChange={() => setEntryId(entry.id)}
                    disabled={busy}
                  />
                  {' '}{formatMonthYear(entry.year, entry.month)} · balance {formatCurrency(entry.balance)}
                  {entry.increase !== null && (
                    <> · {entry.increase >= 0 ? 'up' : 'down'} {formatCurrency(Math.abs(entry.increase))}</>
                  )}
                  {entry.drawCount > 0 && <> · {entry.drawCount} draw{entry.drawCount === 1 ? '' : 's'} linked ({formatCurrency(entry.drawn)})</>}
                  {reason && <span className="inbox-badge match" title={reason.title}>{reason.text}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="inbox-form-actions">
        <button className="bank-import-primary" onClick={() => onSubmit(chosen.id)} disabled={busy || !chosen}>
          Link {formatCurrency(Math.abs(txn.amount))} to {chosen ? formatMonthYear(chosen.year, chosen.month) : 'a balance'}
        </button>
        <button className="bank-import-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
};

export default LoanBalancePicker;
