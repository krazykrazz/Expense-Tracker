import Icon from '../shared/Icon';
import { connectionProblem, STALE_EXPLANATIONS } from './bankBalanceUtils';
import './BankImport.css';

/**
 * Small green bank badge on a payment method that is mapped to a connected bank account (Bank Import →
 * Connections), so its transactions arrive in the Import Inbox, or on an investment linked to one, so the bank's
 * balance shows next to it. Renders nothing for unlinked ones.
 * @param {{accounts?: Array<{institutionName: string, accountName: string, mask: string|null, bankStatus?: string}>,
 *   name?: string, balanceOnly?: boolean, attentionOnly?: boolean}} props balanceOnly: for an investment, no
 *   transactions are imported. attentionOnly: for a crowded list, where an icon on every linked row says nothing: shows
 *   only when the connection has a problem (a login is needed, the last sync failed, or the bank has sent nothing new),
 *   as an amber icon that says which
 */
const BankLinkedBadge = ({ accounts, name, balanceOnly = false, attentionOnly = false }) => {
  if (!accounts || accounts.length === 0) return null;
  const problem = connectionProblem(accounts);
  if (attentionOnly && !problem) return null;

  const lines = accounts.map(a => `${a.institutionName} · ${a.accountName}${a.mask ? ` ••${a.mask}` : ''}`);
  const text = `Linked to bank: ${lines.join(', ')}. ${balanceOnly ? 'Its balance is shown from the bank.' : 'Transactions are imported automatically.'}`;
  return (
    <span
      className={`bank-confirmed-indicator ${problem && attentionOnly ? 'differs' : 'confirmed'} bank-linked-badge`}
      title={problem && attentionOnly ? `${text}\n${STALE_EXPLANATIONS[problem]}` : text}
      role="img"
      aria-label={name ? `${name} linked to bank: ${lines.join(', ')}${problem && attentionOnly ? `. ${STALE_EXPLANATIONS[problem]}` : ''}` : text}
      data-testid="bank-linked-badge"
    >
      <Icon name="bank" size={13} />
    </span>
  );
};

export default BankLinkedBadge;
