import { deriveDueDate } from './billingCycleDueDate';

const dayBefore = (dateStr) => {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
};

const localToday = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/**
 * What the credit card grid says about the last statement besides its amount: paid, or what is still due and when.
 * The statement closed the day before the current cycle opened; its payment is due `paymentDueDay` of the month after.
 *
 * @param {{statementAmount: (number|null), remaining: (number|null|undefined), cycleStartDate?: string, paymentDueDay?: number}} statement
 *   `statementAmount` is the statement's amount whether or not it has been paid; `remaining` what is still unpaid on it
 * @param {string} [today] YYYY-MM-DD
 * @returns {null | {paid: true} | {paid: false, remaining: number, partial: boolean, dueDate: (string|null), overdue: boolean}}
 *   null when there is no statement amount to talk about
 */
export function statementDueNote({ statementAmount, remaining, cycleStartDate, paymentDueDay }, today = localToday()) {
  if (!(statementAmount > 0) || remaining == null) return null;
  if (remaining <= 0) return { paid: true };

  const dueDate = cycleStartDate && paymentDueDay ? deriveDueDate(dayBefore(cycleStartDate), paymentDueDay) : null;
  return {
    paid: false,
    remaining,
    partial: Math.round(remaining * 100) < Math.round(statementAmount * 100),
    dueDate,
    overdue: dueDate !== null && dueDate < today
  };
}
