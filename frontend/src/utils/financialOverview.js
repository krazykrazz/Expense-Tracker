import { countsTowardNetWorth } from './investmentGroups';

const LOAN_TYPE_LABELS = { line_of_credit: 'Line of credit', mortgage: 'Mortgage', loan: 'Loan' };

export const loanTypeLabel = (loanType) => LOAN_TYPE_LABELS[loanType] || 'Loan';

/**
 * The type tag worth showing on an investment row: its type, unless the name already says it ("Kelly Managed RRSP" needs
 * no "RRSP" pill beside it). Null when the tag would add nothing.
 */
export const investmentTag = (investment) => {
  const type = investment?.type;
  if (!type) return null;
  return String(investment.name || '').toLowerCase().includes(String(type).toLowerCase()) ? null : type;
};

const sum = (items, key) => items.reduce((total, item) => total + (Number(item[key]) || 0), 0);

/** A share as the label shows it: whole percent, "<1%" for a small non-zero share. */
export const formatShare = (fraction) => {
  if (!(fraction > 0)) return '0%';
  const percent = fraction * 100;
  return percent < 1 ? '<1%' : `${Math.round(percent)}%`;
};

/**
 * The labels for the parts of one whole, rounded so the whole percents add up to 100 (largest remainder): rounding each
 * on its own can show 94% + 3% + 2% = 99%. A part under 1% still reads "<1%" and is left out of the sharing out.
 * @param {number[]} fractions shares of one total, in 0..1
 * @returns {string[]} one label per fraction, in order
 */
export function formatShares(fractions) {
  const percents = fractions.map(fraction => (fraction > 0 ? fraction * 100 : 0));
  const sharing = percents.map((percent, i) => (percent >= 1 ? i : -1)).filter(i => i >= 0);
  const target = Math.round(sharing.reduce((total, i) => total + percents[i], 0));
  const shown = new Map(sharing.map(i => [i, Math.floor(percents[i])]));
  let left = target - [...shown.values()].reduce((total, whole) => total + whole, 0);
  const byRemainder = [...sharing].sort((a, b) => (percents[b] - Math.floor(percents[b])) - (percents[a] - Math.floor(percents[a])));
  for (const i of byRemainder) {
    if (left <= 0) break;
    shown.set(i, shown.get(i) + 1);
    left -= 1;
  }
  return percents.map((percent, i) => (shown.has(i) ? `${shown.get(i)}%` : formatShare(fractions[i])));
}

/**
 * Segments of a total for a composition bar: each part's value and fraction, zero parts dropped. With `maxParts`,
 * the largest parts are kept and the rest merge into "Other".
 * @param {Array<{key: string, label: string, value: number}>} parts
 */
export function composition(parts, maxParts = Infinity) {
  const positive = parts.filter(p => Number(p.value) > 0).sort((a, b) => b.value - a.value);
  const total = positive.reduce((t, p) => t + Number(p.value), 0);
  if (total <= 0) return { total: 0, segments: [] };
  let kept = positive;
  if (positive.length > maxParts) {
    const rest = positive.slice(maxParts - 1);
    kept = [...positive.slice(0, maxParts - 1), { key: 'other', label: 'Other', value: rest.reduce((t, p) => t + Number(p.value), 0) }];
  }
  return { total, segments: kept.map(p => ({ ...p, fraction: Number(p.value) / total })) };
}

/** Balance ÷ limit, or null without a limit. Can exceed 1 when over the limit. */
export const cardUtilization = (balance, limit) => (Number(limit) > 0 ? Math.max(0, Number(balance) || 0) / Number(limit) : null);

/** Equity in a mortgaged property: value − balance, or null when either input is unavailable. */
export const mortgageEquity = (balance, propertyValue, exactEquity) => {
  const value = Number(propertyValue);
  if (exactEquity !== undefined) {
    const amount = Number(exactEquity?.equityAmount);
    const percentage = Number(exactEquity?.equityPercentage);
    if (!(value > 0) || !Number.isFinite(value) ||
        !Number.isFinite(amount) || !Number.isFinite(percentage)) return null;
    return { amount, fraction: Math.max(0, Math.min(1, percentage / 100)) };
  }

  const numericBalance = Number(balance);
  if (!(value > 0) || !Number.isFinite(value) ||
      balance == null || !Number.isFinite(numericBalance)) return null;
  const amount = value - numericBalance;
  return { amount, fraction: Math.max(0, Math.min(1, amount / value)) };
};

/** Total active-loan debt, or null when any active balance is unavailable. */
export const loanDebtTotal = (loans = []) => {
  const activeLoans = (loans || []).filter(loan => !loan.is_paid_off);
  if (activeLoans.some(loan =>
    loan.currentBalance == null || !Number.isFinite(Number(loan.currentBalance))
  )) return null;
  return activeLoans.reduce((total, loan) => total + Number(loan.currentBalance), 0);
};

/**
 * The Financial Overview's Overview tab figures, from the lists the modal already loads.
 * @param {{paymentMethods?: Array<object>, loans?: Array<object>, investments?: Array<object>, topInvestments?: number}} data
 */
export function summarizeFinancialOverview({ paymentMethods = [], loans = [], investments = [], topInvestments = 10 } = {}) {
  const activeMethods = (paymentMethods || []).filter(method => method.is_active);
  const cards = activeMethods.filter(method => method.type === 'credit_card');
  const otherMethods = activeMethods.filter(method => method.type !== 'credit_card');

  const activeLoans = (loans || [])
    .filter(loan => !loan.is_paid_off)
    .sort((a, b) => (b.currentBalance || 0) - (a.currentBalance || 0));

  const byValue = (a, b) => (b.currentValue || 0) - (a.currentValue || 0);
  const counted = (investments || []).filter(investment => countsTowardNetWorth(investment.type)).sort(byValue);
  const kidsSavings = (investments || []).filter(investment => !countsTowardNetWorth(investment.type)).sort(byValue);

  return {
    cards,
    cardsOwed: sum(cards, 'current_balance'),
    otherMethodCount: otherMethods.length,
    activeMethodCount: activeMethods.length,
    activeLoans,
    loansTotal: loanDebtTotal(activeLoans),
    paidOffLoanCount: (loans || []).length - activeLoans.length,
    topInvestments: counted.slice(0, topInvestments),
    moreInvestmentCount: Math.max(0, counted.length - topInvestments),
    investmentsTotal: sum(counted, 'currentValue'),
    kidsSavings,
    kidsSavingsTotal: sum(kidsSavings, 'currentValue'),
    investmentCount: (investments || []).length
  };
}
