import { countsTowardNetWorth } from './investmentGroups';

const LOAN_TYPE_LABELS = { line_of_credit: 'Line of credit', mortgage: 'Mortgage', loan: 'Loan' };

export const loanTypeLabel = (loanType) => LOAN_TYPE_LABELS[loanType] || 'Loan';

const sum = (items, key) => items.reduce((total, item) => total + (Number(item[key]) || 0), 0);

/** A share as the label shows it: whole percent, "<1%" for a small non-zero share. */
export const formatShare = (fraction) => {
  if (!(fraction > 0)) return '0%';
  const percent = fraction * 100;
  return percent < 1 ? '<1%' : `${Math.round(percent)}%`;
};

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

/** Equity in a mortgaged property: value − balance, and its share of the value; null without a property value. */
export const mortgageEquity = (balance, propertyValue) => {
  const value = Number(propertyValue);
  if (!(value > 0)) return null;
  const amount = value - (Number(balance) || 0);
  return { amount, fraction: Math.max(0, Math.min(1, amount / value)) };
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
    loansTotal: sum(activeLoans, 'currentBalance'),
    paidOffLoanCount: (loans || []).length - activeLoans.length,
    topInvestments: counted.slice(0, topInvestments),
    moreInvestmentCount: Math.max(0, counted.length - topInvestments),
    investmentsTotal: sum(counted, 'currentValue'),
    kidsSavings,
    kidsSavingsTotal: sum(kidsSavings, 'currentValue'),
    investmentCount: (investments || []).length
  };
}
