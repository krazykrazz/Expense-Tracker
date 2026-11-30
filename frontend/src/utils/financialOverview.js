import { countsTowardNetWorth } from './investmentGroups';

const LOAN_TYPE_LABELS = { line_of_credit: 'Line of credit', mortgage: 'Mortgage', loan: 'Loan' };

export const loanTypeLabel = (loanType) => LOAN_TYPE_LABELS[loanType] || 'Loan';

const sum = (items, key) => items.reduce((total, item) => total + (Number(item[key]) || 0), 0);

/**
 * The Financial Overview's Overview tab figures, from the lists the modal already loads.
 * @param {{paymentMethods?: Array<object>, loans?: Array<object>, investments?: Array<object>, topInvestments?: number}} data
 */
export function summarizeFinancialOverview({ paymentMethods = [], loans = [], investments = [], topInvestments = 4 } = {}) {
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
