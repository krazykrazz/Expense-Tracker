import { useState } from 'react';
import { formatCurrency, formatDate } from '../../../utils/formatters';

/**
 * Record a transfer out of a bank account as a contribution to an investment (spec 3.3): the bank's amount and
 * date, to the investment chosen here. The server suggests one from earlier transfers with the same description
 * (`txn.contribution.suggestedInvestmentId`); two identical transfers in a month suggest two different investments.
 * @param {{txn: object, investments: Array<{id: number, name: string, type: string}>, onSubmit: Function,
 *   onCancel: Function, busy: boolean}} props
 */
const ContributionPicker = ({ txn, investments, onSubmit, onCancel, busy }) => {
  const suggested = txn.contribution?.suggestedInvestmentId ?? (investments.length === 1 ? investments[0].id : null);
  const [investmentId, setInvestmentId] = useState(suggested === null ? '' : String(suggested));
  const investment = investments.find(i => String(i.id) === investmentId);
  return (
    <div className="inbox-match-picker" data-testid="contribution-panel">
      <label className="inbox-card-payment-select">
        Investment
        <select value={investmentId} onChange={(event) => setInvestmentId(event.target.value)}>
          <option value="" disabled>Choose…</option>
          {investments.map(i => <option key={i.id} value={i.id}>{i.name} ({i.type})</option>)}
        </select>
      </label>
      <div>
        Records a {formatCurrency(Math.abs(txn.amount))} contribution{investment ? <> to <strong>{investment.name}</strong></> : ''} dated {formatDate(txn.postedDate)}.
        {' '}It isn&apos;t spending, and it doesn&apos;t change the investment&apos;s value.
      </div>
      <div className="inbox-form-actions">
        <button className="bank-import-primary" onClick={() => onSubmit(Number(investmentId))} disabled={busy || !investmentId}>
          Record contribution
        </button>
        <button className="bank-import-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
};

export default ContributionPicker;
