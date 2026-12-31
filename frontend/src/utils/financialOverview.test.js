// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loanDebtTotal, mortgageEquity, summarizeFinancialOverview } from './financialOverview';

describe('financial overview loan balances', () => {
  it('keeps debt totals unavailable when an active loan balance is unknown', () => {
    const loans = [
      { id: 1, currentBalance: 125 },
      { id: 2, currentBalance: null }
    ];

    expect(loanDebtTotal(loans)).toBeNull();
    expect(summarizeFinancialOverview({ loans }).loansTotal).toBeNull();
  });

  it('does not infer mortgage equity from a missing or non-finite balance', () => {
    expect(mortgageEquity(null, 200)).toBeNull();
    expect(mortgageEquity(Infinity, 200)).toBeNull();
    const equity = mortgageEquity(199.995, 200);
    expect(equity.amount).toBeCloseTo(0.005, 10);
    expect(equity.fraction).toBeCloseTo(0.000025, 10);
  });
});
