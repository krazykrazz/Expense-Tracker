import Icon from '../shared/Icon';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { toCents } from '../../utils/money';
import './BankImport.css';

/**
 * The lender's deposits (draws) that explain a line of credit's balance entry, in its balance history (spec 3.10):
 * a bank icon, what the draws add up to, and each draw with Unlink (it returns to the Import Inbox; the typed
 * balance is never touched). The icon is amber when the draws don't add up to the entry's increase (interest, a
 * repayment, or a draw not linked yet). Renders nothing for an entry with no linked deposit.
 * @param {{draws?: Array<{transactionId: number, date: string, amount: number, name: string}>, balanceChange?: (number|null),
 *   onUnlink: (draw: object) => void, disabled?: boolean}} props balanceChange: the entry's change from the one before it
 */
const LoanDrawsIndicator = ({ draws, balanceChange = null, onUnlink, disabled = false }) => {
  if (!draws || draws.length === 0) return null;

  const total = draws.reduce((sum, draw) => sum + toCents(draw.amount), 0);
  const differs = balanceChange !== null && balanceChange !== undefined && toCents(balanceChange) !== total;
  const lines = [
    `Draws from the bank: ${formatCurrency(total / 100)}`,
    ...draws.map(draw => `${draw.name || 'Bank deposit'} · ${formatDate(draw.date)} · ${formatCurrency(draw.amount)}`)
  ];
  if (differs) lines.push(`The balance changed by ${formatCurrency(Math.abs(balanceChange))}: interest, repayments or a draw not linked yet account for the rest`);
  const text = lines.join('\n');

  return (
    <span className="loan-draws" data-testid="loan-draws">
      <span
        className={`bank-confirmed-indicator ${differs ? 'differs' : 'confirmed'} bank-linked-badge`}
        title={text}
        role="img"
        aria-label={text.replace(/\n/g, '. ')}
      >
        <Icon name="bank" size={13} />
        {differs && <span className="bank-confirmed-warning" aria-hidden="true">!</span>}
      </span>
      <span className="loan-draws-total">Draws {formatCurrency(total / 100)}</span>
      {draws.map(draw => (
        <button
          key={draw.transactionId}
          type="button"
          className="bank-import-link loan-draw-unlink"
          onClick={() => onUnlink(draw)}
          disabled={disabled}
          title={`Unlink this draw: it returns to the Import Inbox and the balance stays as typed`}
          aria-label={`Unlink the ${formatCurrency(draw.amount)} draw of ${formatDate(draw.date)}`}
        >
          {formatDate(draw.date)} ✕
        </button>
      ))}
    </span>
  );
};

export default LoanDrawsIndicator;
