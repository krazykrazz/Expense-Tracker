import { formatCurrency, formatDate } from '../../utils/formatters';

/**
 * The small line under a card's last statement in the Financial page grid: paid, or what is still due and when.
 * @param {{note: (ReturnType<typeof import('../../utils/statementDueNote').statementDueNote>)}} props
 */
const StatementNote = ({ note }) => {
  if (!note) return null;
  if (note.paid) return <span className="financial-cc-statement-note">✓ Paid</span>;

  const parts = [];
  if (note.partial) parts.push(`${formatCurrency(note.remaining)} left`);
  if (note.dueDate) parts.push(`${note.overdue ? 'Overdue' : 'Due'} ${formatDate(note.dueDate)}`);
  if (parts.length === 0) return null;

  return (
    <span className={`financial-cc-statement-note${note.overdue ? ' overdue' : ''}`}>{parts.join(' · ')}</span>
  );
};

export default StatementNote;
