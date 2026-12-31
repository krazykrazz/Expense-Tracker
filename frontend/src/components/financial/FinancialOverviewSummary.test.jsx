import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import FinancialOverviewSummary from './FinancialOverviewSummary';
import { CompositionBar } from './FinancialBars';
import { summarizeFinancialOverview, composition, formatShare, formatShares, cardUtilization, mortgageEquity, investmentTag } from '../../utils/financialOverview';
import { testEach } from '../../test-utils/parameterized';
import { useBankAccountLinks } from '../../hooks/useBankAccountLinks';
import { useInvestmentBankLinks } from '../../hooks/useInvestmentBankLinks';
import { useCardBalanceChecks } from '../../hooks/useCardBalanceChecks';
import { OPEN_BANK_IMPORT_EVENT } from '../../services/plaidApi';

vi.mock('../../hooks/useBankAccountLinks', () => ({ useBankAccountLinks: vi.fn() }));
vi.mock('../../hooks/useInvestmentBankLinks', () => ({ useInvestmentBankLinks: vi.fn() }));
vi.mock('../../hooks/useCardBalanceChecks', () => ({ useCardBalanceChecks: vi.fn() }));

// Without Plaid every hook returns an empty Map
beforeEach(() => {
  useBankAccountLinks.mockReturnValue(new Map());
  useInvestmentBankLinks.mockReturnValue(new Map());
  useCardBalanceChecks.mockReturnValue(new Map());
});

const paymentMethods = [
  { id: 1, type: 'credit_card', display_name: 'CIBC MC', is_active: true, current_balance: 2662.17, credit_limit: 12000 },
  { id: 2, type: 'credit_card', display_name: 'WS VISA', is_active: true, current_balance: 3452.53, credit_limit: null },
  { id: 3, type: 'credit_card', display_name: 'Old AMEX', is_active: false, current_balance: 50 },
  { id: 4, type: 'debit', display_name: 'Debit - WS', is_active: true },
  { id: 5, type: 'cash', display_name: 'Cash', is_active: true }
];
const loans = [
  { id: 10, name: 'Poplar HELOC', loan_type: 'line_of_credit', currentBalance: 8575, currentRate: 5.2, is_paid_off: false },
  { id: 11, name: 'Poplar Mortgage', loan_type: 'mortgage', currentBalance: 312345.25, currentRate: 3.8, is_paid_off: false, estimated_property_value: 1050000 },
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
    expect(s.topInvestments.map(i => i.id)).toEqual([21, 22, 23, 24, 20]);
    expect(s.moreInvestmentCount).toBe(0);
    expect(summarizeFinancialOverview({ investments, topInvestments: 2 }).moreInvestmentCount).toBe(3);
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

describe('bar helpers', () => {
  it('splits a total into parts largest first, merging the rest into Other past the limit', () => {
    const { total, segments } = composition([
      { key: 'a', label: 'HELOC', value: 8575 },
      { key: 'b', label: 'Mortgage', value: 312345.25 },
      { key: 'c', label: 'Car', value: 0 },
      { key: 'd', label: 'Grove Homes', value: 12345.53 },
      { key: 'e', label: 'Student', value: 1000 },
      { key: 'f', label: 'Phone', value: 500 }
    ], 4);

    expect(total).toBeCloseTo(334765.78, 2);
    expect(segments.map(s => s.label)).toEqual(['Mortgage', 'Grove Homes', 'HELOC', 'Other']);
    expect(segments[3].value).toBe(1500);
    expect(segments.reduce((t, s) => t + s.fraction, 0)).toBeCloseTo(1, 10);
    expect(composition([{ key: 'x', label: 'X', value: 0 }])).toEqual({ total: 0, segments: [] });
  });

  testEach([
    { fraction: 0, label: '0%' },
    { fraction: 0.004, label: '<1%' },
    { fraction: 0.2218, label: '22%' },
    { fraction: 1.25, label: '125%' }
  ]).it('formats a share of $fraction as $label', ({ fraction, label }) => {
    expect(formatShare(fraction)).toBe(label);
  });

  it('shows an investment\'s type only when its name doesn\'t already say it', () => {
    expect(investmentTag({ name: 'Kelly Managed RRSP', type: 'RRSP' })).toBeNull();
    expect(investmentTag({ name: 'morgan tfsa', type: 'TFSA' })).toBeNull();
    expect(investmentTag({ name: 'Kelly iA', type: 'RRSP' })).toBe('RRSP');
    expect(investmentTag({ name: 'Logan RESP WS', type: 'RESP' })).toBeNull();
    expect(investmentTag({ name: 'Brokerage', type: undefined })).toBeNull();
    expect(investmentTag(undefined)).toBeNull();
  });

  it('rounds the shares of one total so they add up to 100% (94 + 3 + 2 showed 99)', () => {
    // Poplar Mortgage, Grove Homes, Poplar HELOC from the production liabilities bar
    const fractions = [380566.43, 14070.24, 9225].map(value => value / 403861.67);
    const labels = formatShares(fractions);

    expect(labels).toEqual(['94%', '4%', '2%']);
    expect(labels.reduce((total, label) => total + parseInt(label, 10), 0)).toBe(100);
    // Where plain rounding already adds up, nothing changes
    expect(formatShares([0.76, 0.24])).toEqual(['76%', '24%']);
    expect(formatShares([1])).toEqual(['100%']);
  });

  it('keeps "<1%" for a tiny part and shares the rest out around it', () => {
    // 60 + 39.5 is 99.5, which rounds to 100: the larger remainder takes the extra point
    expect(formatShares([0.6, 0.395, 0.005])).toEqual(['60%', '40%', '<1%']);
    expect(formatShares([0.5, 0.5, 0])).toEqual(['50%', '50%', '0%']);
    expect(formatShares([])).toEqual([]);
  });

  it('shows the same adjusted shares in the legend and the screen reader label', () => {
    const { segments } = composition([
      { key: 'a', label: 'Poplar Mortgage', value: 380566.43 },
      { key: 'b', label: 'Grove Homes', value: 14070.24 },
      { key: 'c', label: 'Poplar HELOC', value: 9225 }
    ]);
    render(<CompositionBar segments={segments} label="Liabilities" palette="liabilities" />);

    const bar = screen.getByTestId('composition-liabilities');
    expect(bar).toHaveTextContent('Poplar Mortgage 94%');
    expect(bar).toHaveTextContent('Grove Homes 4%');
    expect(bar).toHaveTextContent('Poplar HELOC 2%');
    expect(within(bar).getByRole('img')).toHaveAccessibleName('Liabilities: Poplar Mortgage 94%, Grove Homes 4%, Poplar HELOC 2%');
  });

  it('measures card use against the limit and mortgage equity against the property value', () => {
    expect(cardUtilization(2662.17, 12000)).toBeCloseTo(0.2218, 4);
    expect(cardUtilization(-20, 1000)).toBe(0);
    expect(cardUtilization(500, null)).toBeNull();
    expect(mortgageEquity(312345.25, 1050000)).toEqual({ amount: 737654.75, fraction: expect.closeTo(0.703, 3) });
    expect(mortgageEquity(89.88, 150, {
      equityAmount: 60.13,
      equityPercentage: 40.083333333333336
    })).toEqual({ amount: 60.13, fraction: expect.closeTo(0.4008, 4) });
    expect(mortgageEquity(600000, 500000).fraction).toBe(0);
    expect(mortgageEquity(300000, null)).toBeNull();
  });
});

describe('FinancialOverviewSummary', () => {
  const handlers = () => ({ onOpenTab: vi.fn(), onOpenCard: vi.fn(), onOpenLoan: vi.fn(), onOpenInvestment: vi.fn() });

  it('shows every area at once with its total and main items', () => {
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={loans} investments={investments} {...handlers()} />);

    const cards = screen.getByTestId('overview-cards');
    expect(within(cards).getByText('$6,114.70 owed')).toBeInTheDocument();
    // One visible encoding of the limit: the bar, with the figure on hover and for screen readers, not repeated as text
    expect(within(cards).queryByText(/of \$12,000\.00 limit/)).not.toBeInTheDocument();
    const meter = within(cards).getByRole('img', { name: '22% of the $12,000.00 limit used' });
    expect(meter).toHaveAttribute('title', '22% of the $12,000.00 limit used');
    expect(within(within(cards).getByRole('button', { name: /WS VISA/ })).queryByRole('img')).not.toBeInTheDocument();
    expect(within(cards).queryByText('Old AMEX')).not.toBeInTheDocument();

    const loanBlock = screen.getByTestId('overview-loans');
    expect(within(loanBlock).getByText('$320,920.25')).toBeInTheDocument();
    expect(within(loanBlock).getByText('Mortgage · 3.8%')).toBeInTheDocument();
    expect(within(loanBlock).getByText('Equity $737,654.75')).toBeInTheDocument();
    expect(within(loanBlock).getByRole('img', { name: 'Equity 70% of the property value' })).toBeInTheDocument();
    expect(within(loanBlock).queryByText('Old Car')).not.toBeInTheDocument();

    const inv = screen.getByTestId('overview-investments');
    expect(within(inv).getByText('$329,069.99')).toBeInTheDocument();
    expect(within(inv).queryByRole('button', { name: /more$/ })).not.toBeInTheDocument();
    // The type pill appears only when the name doesn't already say it: "Morgan TFSA" needs none, "Kelly iA" does
    expect(within(within(inv).getByRole('button', { name: /Kelly iA/ })).getByText('RRSP')).toBeInTheDocument();
    expect(within(within(inv).getByRole('button', { name: /Morgan TFSA/ })).queryByText('TFSA')).not.toBeInTheDocument();
    expect(within(within(inv).getByRole('button', { name: /Kelly Managed RRSP/ })).queryByText('RRSP')).not.toBeInTheDocument();
  });

  it('uses exact mortgage equity when its displayed balance is rounded', () => {
    const mortgage = {
      ...loans[1],
      currentBalance: 89.88,
      estimated_property_value: 150,
      currentEquity: { equityAmount: 60.13, equityPercentage: 40.083333333333336 }
    };
    render(
      <FinancialOverviewSummary
        paymentMethods={[]}
        loans={[mortgage]}
        investments={[]}
        {...handlers()}
      />
    );

    const loanBlock = screen.getByTestId('overview-loans');
    expect(within(loanBlock).getByText('Equity $60.13')).toBeInTheDocument();
    expect(within(loanBlock).getByRole('img', {
      name: 'Equity 40% of the property value'
    })).toBeInTheDocument();
  });

  it('keeps kids\' savings to one collapsed line until it is opened', () => {
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={loans} investments={investments} {...handlers()} />);

    const kids = within(screen.getByTestId('overview-investments')).getByTestId('overview-kids-savings');
    const toggle = within(kids).getByRole('button', { name: /Kids' savings \(1 RESP\)/ });
    expect(toggle).toHaveTextContent(/Not in net worth · \$8,117\.07/);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(kids).queryByText('Kids RESP')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(kids).getByText('Kids RESP')).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(within(kids).queryByText('Kids RESP')).not.toBeInTheDocument();
  });

  it('opens an item\'s detail from its row and a section from View all', () => {
    const h = handlers();
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={loans} investments={investments} {...h} />);

    fireEvent.click(screen.getByRole('button', { name: /CIBC MC/ }));
    expect(h.onOpenCard).toHaveBeenCalledWith(paymentMethods[0]);
    fireEvent.click(screen.getByRole('button', { name: /Poplar Mortgage/ }));
    expect(h.onOpenLoan).toHaveBeenCalledWith(11);
    fireEvent.click(screen.getByRole('button', { name: /Kids' savings/ }));
    fireEvent.click(screen.getByRole('button', { name: /Kids RESP/ }));
    expect(h.onOpenInvestment).toHaveBeenCalledWith(25);

    fireEvent.click(within(screen.getByTestId('overview-loans')).getByRole('button', { name: /View all/ }));
    expect(h.onOpenTab).toHaveBeenCalledWith('loans');
  });

  it('lists what needs this month\'s update once, at the top, and opens it from there', () => {
    const h = handlers();
    render(<FinancialOverviewSummary paymentMethods={[]} loans={loans} investments={investments} highlightLoanIds={[10, 12]} highlightInvestmentIds={[25]} monthLabel="November 2026" {...h} />);

    const strip = screen.getByTestId('overview-update-strip');
    expect(strip).toHaveTextContent('2 to update for November 2026:');
    expect(within(strip).getAllByRole('button').map(b => b.textContent)).toEqual(['Poplar HELOC balance', 'Kids RESP value']);
    expect(screen.queryByText('Update needed')).not.toBeInTheDocument();

    fireEvent.click(within(strip).getByRole('button', { name: 'Poplar HELOC balance' }));
    expect(h.onOpenLoan).toHaveBeenCalledWith(10);
    fireEvent.click(within(strip).getByRole('button', { name: 'Kids RESP value' }));
    expect(h.onOpenInvestment).toHaveBeenCalledWith(25);
  });

  it('shows no update strip when nothing is waiting', () => {
    render(<FinancialOverviewSummary paymentMethods={[]} loans={loans} investments={investments} {...handlers()} />);
    expect(screen.queryByTestId('overview-update-strip')).not.toBeInTheDocument();
  });

  it('with a bank connected, checks card balances, lists bank accounts and shows investment bank balances', () => {
    const now = new Date().toISOString();
    const link = (extra) => ({ institutionName: 'Wealthsimple', accountName: 'Account', mask: '5070', bankStatus: 'ok', balanceCurrency: 'CAD', balanceAsOf: now, ...extra });
    useBankAccountLinks.mockReturnValue(new Map([
      [1, [link({ accountType: 'credit', currentBalance: 2662.17 })]],
      [4, [link({ accountType: 'depository', currentBalance: 700.52, availableBalance: null })]]
    ]));
    useInvestmentBankLinks.mockReturnValue(new Map([
      [21, [link({ accountType: 'investment', currentBalance: 186331.55 })]],
      [25, [link({ accountType: 'investment', currentBalance: 8120.40 })]]
    ]));
    useCardBalanceChecks.mockReturnValue(new Map([
      [1, { paymentMethodId: 1, status: 'match', tracker: 2662.17, difference: 0, bank: { owed: 2662.17, includesPending: true, asOf: now }, causes: [], unexplained: 0, futureDated: { amount: 0, count: 0 } }]
    ]));
    const h = handlers();
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={[]} investments={investments} {...h} />);

    const cards = screen.getByTestId('overview-cards');
    expect(within(cards).getByRole('heading')).toHaveTextContent('Cards & accounts');
    // The bank check, as everywhere else: green when the balance matches the bank, with the details on hover
    const cibc = within(cards).getByRole('button', { name: /CIBC MC/ });
    const pill = within(cibc).getByTestId('card-balance-check');
    expect(pill).toHaveClass('bank-pill-confirmed');
    expect(pill).toHaveAttribute('data-bank-state', 'confirmed');
    expect(pill).toHaveTextContent('$2,662.17 (matches the bank)');
    expect(pill.getAttribute('title')).toMatch(/^Matches the bank/);
    expect(within(cards).getAllByTestId('card-balance-check')).toHaveLength(1);
    // With the connection fine, there is no bank icon on linked rows
    expect(screen.queryAllByTestId('bank-linked-badge')).toHaveLength(0);

    const accounts = within(cards).getByTestId('overview-bank-accounts');
    expect(accounts).toHaveTextContent('In the bank · $700.52');
    const debit = within(accounts).getByRole('button', { name: /Debit - WS/ });
    expect(debit).toHaveTextContent(/as of/);
    fireEvent.click(debit);
    expect(h.onOpenTab).toHaveBeenCalledWith('payment-methods');
    // Cash isn't linked, so it stays in the count
    expect(within(cards).getByRole('button', { name: /Other payment methods \(1\)/ })).toBeInTheDocument();

    const rrsp = within(screen.getByTestId('overview-investments')).getByRole('button', { name: /Kelly Managed RRSP/ });
    // Both investment balances are from the same minute: said once for the block, not on each row
    expect(screen.getByTestId('overview-investments-note')).toHaveTextContent(/^Bank balances as of \d/);
    expect(rrsp).toHaveTextContent('Bank $186,331.55');
    expect(rrsp).not.toHaveTextContent(/as of/);
    fireEvent.click(screen.getByRole('button', { name: /Kids' savings/ }));
    expect(within(screen.getByTestId('overview-kids-savings')).getByRole('button', { name: /Kids RESP/ })).toHaveTextContent(/Bank \$8,120\.40/);
    expect(within(screen.getByTestId('overview-investments')).getAllByText(/^Bank \$/)).toHaveLength(2);
  });

  it('lists a savings account set to show its balance with no payment method, and opens Connections from it', () => {
    const asOf = new Date().toISOString();
    const savings = {
      accountId: 9, institutionName: 'Wealthsimple', accountName: 'Savings', mask: '4421', accountType: 'depository',
      currentBalance: 5000, availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: asOf, bankStatus: 'ok', bankUpdatedAt: null
    };
    const opened = vi.fn();
    window.addEventListener(OPEN_BANK_IMPORT_EVENT, opened);
    render(<FinancialOverviewSummary paymentMethods={[]} loans={[]} investments={[]} trackedAccounts={[savings]} {...handlers()} />);

    const cards = screen.getByTestId('overview-cards');
    expect(within(cards).getByRole('heading')).toHaveTextContent('Cards & accounts');
    const accounts = within(cards).getByTestId('overview-bank-accounts');
    expect(accounts).toHaveTextContent('In the bank · $5,000.00');
    const row = within(accounts).getByRole('button', { name: /Savings ••4421/ });
    expect(row).toHaveTextContent('Wealthsimple');
    expect(row).toHaveTextContent('$5,000.00');
    fireEvent.click(row);
    expect(opened.mock.calls[0][0].detail.tab).toBe('connections');
    window.removeEventListener(OPEN_BANK_IMPORT_EVENT, opened);
  });

  it('keeps each balance\'s own time when the times differ, with no block note', () => {
    const now = Date.now();
    const link = (asOf, currentBalance) => ({ institutionName: 'Wealthsimple', accountName: 'Account', mask: '5070', bankStatus: 'ok', balanceCurrency: 'CAD', accountType: 'investment', currentBalance, balanceAsOf: new Date(asOf).toISOString() });
    useInvestmentBankLinks.mockReturnValue(new Map([
      [21, [link(now, 186331.55)]],
      [22, [link(now - 3 * 3600 * 1000, 91000)]]
    ]));
    render(<FinancialOverviewSummary paymentMethods={[]} loans={[]} investments={investments} {...handlers()} />);

    expect(screen.queryByTestId('overview-investments-note')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('overview-investments')).getByRole('button', { name: /Kelly Managed RRSP/ })).toHaveTextContent(/Bank \$186,331\.55 · as of/);
    expect(within(screen.getByTestId('overview-investments')).getByRole('button', { name: /Spousal RRSP/ })).toHaveTextContent(/Bank \$91,000\.00 · as of/);
  });

  describe('the card bank check on the Overview', () => {
    const cardCheck = (extra) => ({
      paymentMethodId: 1, status: 'differs', tracker: 2662.17, difference: -12.17,
      bank: { owed: 2650, includesPending: false, asOf: new Date().toISOString() }, causes: [], unexplained: 0, futureDated: { amount: 0, count: 0 }, ...extra
    });
    const renderWith = (check) => {
      useCardBalanceChecks.mockReturnValue(check ? new Map([[1, check]]) : new Map());
      render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={[]} investments={[]} {...handlers()} />);
      return within(screen.getByTestId('overview-cards')).getByRole('button', { name: /CIBC MC/ });
    };

    it('is orange when the balance differs from the bank, with the details on hover', () => {
      const row = renderWith(cardCheck({ unexplained: -12.17 }));

      const pill = within(row).getByTestId('card-balance-check');
      expect(pill).toHaveClass('bank-pill-differs');
      expect(pill.getAttribute('title')).toContain('Tracker is $12.17 higher than the bank');
    });

    it('is orange for any difference, even one explained by an entry from today the bank has not posted yet', () => {
      const today = new Date();
      const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const row = renderWith(cardCheck({ causes: [{ type: 'tracker_only', kind: 'expense', name: 'Amazon.ca', amount: 12.17, date }] }));

      const pill = within(row).getByTestId('card-balance-check');
      expect(pill).toHaveClass('bank-pill-differs');
      expect(pill.getAttribute('title')).toContain('Amazon.ca');
    });

    it('has no colour for a card with no bank check', () => {
      const row = renderWith(null);

      expect(within(row).queryByTestId('card-balance-check')).not.toBeInTheDocument();
      expect(row.querySelector('[data-bank-state]')).toBeNull();
    });

    it('adds no line of text under the card: how far it is from the bank is on the hover', () => {
      const row = renderWith(cardCheck());

      expect(row).not.toHaveTextContent('than bank');
    });
  });

  it('shows the bank icon only on a row whose connection has a problem, as an amber icon that says which', () => {
    const now = new Date().toISOString();
    const link = (extra) => ({ institutionName: 'CIBC', accountName: 'MC', mask: '1', bankStatus: 'ok', accountType: 'credit', currentBalance: 100, balanceCurrency: 'CAD', balanceAsOf: now, ...extra });
    useBankAccountLinks.mockReturnValue(new Map([[1, [link({ bankStatus: 'needs_login' })]], [2, [link({ institutionName: 'WS' })]]]));
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={[]} investments={[]} {...handlers()} />);

    const cards = screen.getByTestId('overview-cards');
    const badge = within(within(cards).getByRole('button', { name: /CIBC MC/ })).getByTestId('bank-linked-badge');
    expect(badge).toHaveClass('differs');
    expect(badge.getAttribute('title')).toContain('log in again');
    expect(within(within(cards).getByRole('button', { name: /WS VISA/ })).queryByTestId('bank-linked-badge')).not.toBeInTheDocument();
  });

  it('without a bank connection debit accounts are still listed, with no bank figures', () => {
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={[]} investments={investments} {...handlers()} />);

    const cards = screen.getByTestId('overview-cards');
    expect(within(cards).getByRole('heading')).toHaveTextContent('Cards & accounts');
    expect(screen.queryByTestId('card-balance-check')).not.toBeInTheDocument();
    const accounts = within(cards).getByTestId('overview-bank-accounts');
    expect(accounts).not.toHaveTextContent('In the bank');
    expect(within(accounts).getByRole('button', { name: /Debit - WS/ })).toHaveTextContent('Not linked');
    expect(within(accounts).getByRole('button', { name: /Debit - WS/ })).not.toHaveTextContent('No balance');
    expect(screen.queryByText(/^Bank \$/)).not.toBeInTheDocument();
    // Cash isn't a bank account: it stays in the count
    expect(within(cards).getByRole('button', { name: /Other payment methods \(1\)/ })).toBeInTheDocument();
  });

  it('tells a debit account linked to a bank that has sent no balance from one that is not linked at all', () => {
    useBankAccountLinks.mockReturnValue(new Map([
      [4, [{ institutionName: 'Wealthsimple', accountName: 'Cash', mask: '1', bankStatus: 'ok', accountType: 'depository', currentBalance: null, balanceCurrency: 'CAD' }]]
    ]));
    render(<FinancialOverviewSummary paymentMethods={paymentMethods} loans={[]} investments={[]} {...handlers()} />);

    const debit = within(screen.getByTestId('overview-bank-accounts')).getByRole('button', { name: /Debit - WS/ });
    expect(debit).toHaveTextContent('No balance yet');
    expect(debit).not.toHaveTextContent('Not linked');
    expect(debit.querySelector('.fo-summary-row-amount').getAttribute('title')).toMatch(/hasn't sent a balance/);
    // Linked and healthy: no icon (it is shown only when the connection has a problem)
    expect(within(debit).queryByTestId('bank-linked-badge')).not.toBeInTheDocument();
  });

  it('stays "Credit cards" when there are no debit or linked accounts', () => {
    const cardsAndCash = paymentMethods.filter(m => m.type !== 'debit');
    render(<FinancialOverviewSummary paymentMethods={cardsAndCash} loans={[]} investments={investments} {...handlers()} />);

    const cards = screen.getByTestId('overview-cards');
    expect(within(cards).getByRole('heading')).toHaveTextContent('Credit cards');
    expect(screen.queryByTestId('overview-bank-accounts')).not.toBeInTheDocument();
    expect(within(cards).getByRole('button', { name: /Other payment methods \(1\)/ })).toBeInTheDocument();
  });

  it('shows an empty state per area and no kids\' savings group without RESPs', () => {
    render(<FinancialOverviewSummary paymentMethods={[]} loans={[]} investments={[]} {...handlers()} />);

    expect(screen.getByText('No credit cards')).toBeInTheDocument();
    expect(screen.getByText('No active loans')).toBeInTheDocument();
    expect(screen.getByText('No investments yet')).toBeInTheDocument();
    expect(screen.queryByTestId('overview-kids-savings')).not.toBeInTheDocument();
  });
});
