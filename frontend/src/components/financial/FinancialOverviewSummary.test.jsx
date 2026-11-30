import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import FinancialOverviewSummary from './FinancialOverviewSummary';
import { summarizeFinancialOverview } from '../../utils/financialOverview';

const paymentMethods = [
  { id: 1, type: 'credit_card', display_name: 'CIBC MC', is_active: true, current_balance: 2662.17, credit_limit: 12000 },
  { id: 2, type: 'credit_card', display_name: 'WS VISA', is_active: true, current_balance: 3452.53, credit_limit: null },
  { id: 3, type: 'credit_card', display_name: 'Old AMEX', is_active: false, current_balance: 50 },
  { id: 4, type: 'debit', display_name: 'Debit - WS', is_active: true },
  { id: 5, type: 'cash', display_name: 'Cash', is_active: true }
];
const loans = [
  { id: 10, name: 'Poplar HELOC', loan_type: 'line_of_credit', currentBalance: 8575, currentRate: 5.2, is_paid_off: false },
  { id: 11, name: 'Poplar Mortgage', loan_type: 'mortgage', currentBalance: 312345.25, currentRate: 3.8, is_paid_off: false },
  { id: 12, name: 'Old Car', loan_type: 'loan', currentBalance: 0, currentRate: 0, is_paid_off: true }
];
const investments = [
  { id: 20, name: 'Morgan TFSA', type: 'TFSA', currentValue: 123.68 },
  { id: 21, name: 'Kelly Managed RRSP', type: 'RRSP', currentValue: 192304.85 },
  { id: 22, name: 'Spousal RRSP', type: 'RRSP', currentValue: 91596.76 },
  { id: 23, name: 'Kelly Self Directed RRSP', type: 'RRSP', currentValue: 41562.95 },
  { id: 24, name: 'Kelly iA', type: 'RRSP', currentValue: 3481.75 },
  { id: 25, name: 'Kids RESP', type: 'RESP', currentValue: 8117.07 }
];

describe('summarizeFinancialOverview', () => {
  it('totals the active cards, sorts active loans by balance and keeps RESPs out of the investments total', () => {
    const s = summarizeFinancialOverview({ paymentMethods, loans, investments });

    expect(s.cards.map(c => c.id)).toEqual([1, 2]);
    expect(s.cardsOwed).toBeCloseTo(6114.70, 2);
    expect(s.otherMethodCount).toBe(2);
    expect(s.activeLoans.map(l => l.id)).toEqual([11, 10]);
    expect(s.loansTotal).toBeCloseTo(320920.25, 2);
    expect(s.paidOffLoanCount).toBe(1);
    expect(s.topInvestments.map(i => i.id)).toEqual([21, 22, 23, 24]);
    expect(s.moreInvestmentCount).toBe(1);
    expect(s.investmentsTotal).toBeCloseTo(329069.99, 2);
    expect(s.kidsSavings.map(i => i.id)).toEqual([25]);
    expect(s.kidsSavingsTotal).toBeCloseTo(8117.07, 2);
  });

  it('copes with empty or missing lists', () => {
    const s = summarizeFinancialOverview({ paymentMethods: null, loans: undefined, investments: [] });

    expect(s.cards).toEqual([]);
    expect(s.cardsOwed).toBe(0);
    expect(s.activeLoans).toEqual([]);
    expect(s.topInvestments).toEqual([]);
    expect(s.investmentCount).toBe(0);
  });
});

describe('FinancialOverviewSummary', () => {
  const handlers = () => ({ onOpenTab: vi.fn(), onOpenCard: vi.fn(), onOpenLoan: vi.fn(), onOpenInvestment: vi.fn() });

  it('shows every area at once with its total and main items', () => {
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={loans} investments={investments} {...handlers()} />);

    const cards = screen.getByTestId('overview-cards');
    expect(within(cards).getByText('$6,114.70 owed')).toBeInTheDocument();
    expect(within(cards).getByText('of $12,000.00 limit')).toBeInTheDocument();
    expect(within(cards).queryByText('Old AMEX')).not.toBeInTheDocument();

    const loanBlock = screen.getByTestId('overview-loans');
    expect(within(loanBlock).getByText('$320,920.25')).toBeInTheDocument();
    expect(within(loanBlock).getByText('Mortgage · 3.8%')).toBeInTheDocument();
    expect(within(loanBlock).queryByText('Old Car')).not.toBeInTheDocument();

    const inv = screen.getByTestId('overview-investments');
    expect(within(inv).getByText('$329,069.99')).toBeInTheDocument();
    expect(within(inv).queryByText('Morgan TFSA')).not.toBeInTheDocument();
    expect(within(inv).getByRole('button', { name: '+1 more' })).toBeInTheDocument();
    const kids = within(inv).getByTestId('overview-kids-savings');
    expect(within(kids).getByText(/Not in net worth · \$8,117\.07/)).toBeInTheDocument();
    expect(within(kids).getByText('Kids RESP')).toBeInTheDocument();
  });

  it('opens an item\'s detail from its row and a section from View all', () => {
    const h = handlers();
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={loans} investments={investments} {...h} />);

    fireEvent.click(screen.getByRole('button', { name: /CIBC MC/ }));
    expect(h.onOpenCard).toHaveBeenCalledWith(paymentMethods[0]);
    fireEvent.click(screen.getByRole('button', { name: /Poplar Mortgage/ }));
    expect(h.onOpenLoan).toHaveBeenCalledWith(11);
    fireEvent.click(screen.getByRole('button', { name: /Kids RESP/ }));
    expect(h.onOpenInvestment).toHaveBeenCalledWith(25);

    fireEvent.click(within(screen.getByTestId('overview-loans')).getByRole('button', { name: /View all/ }));
    expect(h.onOpenTab).toHaveBeenCalledWith('loans');
  });

  it('marks items that need this month\'s update', () => {
    render(<FinancialOverviewSummary paymentMethods={[]} loans={loans} investments={investments} highlightLoanIds={[10]} highlightInvestmentIds={[25]} {...handlers()} />);

    expect(within(screen.getByRole('button', { name: /Poplar HELOC/ })).getByText('Update needed')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /Kids RESP/ })).getByText('Update needed')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /Poplar Mortgage/ })).queryByText('Update needed')).not.toBeInTheDocument();
  });

  it('shows an empty state per area and no kids\' savings group without RESPs', () => {
    render(<FinancialOverviewSummary paymentMethods={[]} loans={[]} investments={[]} {...handlers()} />);

    expect(screen.getByText('No credit cards')).toBeInTheDocument();
    expect(screen.getByText('No active loans')).toBeInTheDocument();
    expect(screen.getByText('No investments yet')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-kids-savings')).not.toBeInTheDocument();
  });
});
