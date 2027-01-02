import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../utils/fetchProvider', async () => {
  const actual = await vi.importActual('../../utils/fetchProvider');
  return {
    ...actual,
    getFetchFn: () => (...args) => globalThis.fetch(...args),
    authAwareFetch: (...args) => globalThis.fetch(...args),
  };
});

import { screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';

// Mock config
vi.mock('../../config', () => ({
  API_ENDPOINTS: {
    REMINDER_STATUS: (year, month) => `/api/reminders/status/${year}/${month}`,
  },
  default: 'http://expense-tracker.test.invalid'
}));

// Mock logger
vi.mock('../../utils/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn()
  })
}));

// Mock APIs
vi.mock('../../services/loanApi', () => ({
  getAllLoans: vi.fn(),
  getCurrentLoanDebtTotal: vi.fn(),
  createLoan: vi.fn(),
  updateLoan: vi.fn(),
  deleteLoan: vi.fn()
}));

vi.mock('../../services/fixedExpenseApi', () => ({
  getFixedExpensesByLoan: vi.fn()
}));

vi.mock('../../services/investmentApi', () => ({
  getAllInvestments: vi.fn(),
  createInvestment: vi.fn(),
  updateInvestment: vi.fn(),
  deleteInvestment: vi.fn()
}));

vi.mock('../../services/paymentMethodApi', () => ({
  getPaymentMethods: vi.fn(),
  getPaymentMethod: vi.fn(),
  deletePaymentMethod: vi.fn(),
  setPaymentMethodActive: vi.fn()
}));

vi.mock('../../services/creditCardApi', () => ({
  getCurrentCycleStatus: vi.fn()
}));

vi.mock('../../utils/validation', () => ({
  validateName: vi.fn(() => null),
  validateAmount: vi.fn(() => null)
}));

vi.mock('../../utils/formatters', () => ({
  formatCurrency: (v) => `$${Number(v || 0).toFixed(2)}`,
  formatDate: (d) => d || '',
  formatCAD: (v) => `$${Number(v || 0).toFixed(2)}`,
  formatMonthYear: (y, m) => `${y}-${m}`
}));

// Mock child components
vi.mock('../loans/LoanDetailView', () => ({
  default: ({ loan, isOpen, onClose }) => isOpen ? (
    <div data-testid="loan-detail-view" data-balance={loan.currentBalance}><button onClick={onClose}>Close</button></div>
  ) : null
}));

vi.mock('../loans/TotalDebtView', () => ({
  default: ({ isOpen, onClose }) => isOpen ? <div data-testid="total-debt-view"><button onClick={onClose}>Close</button></div> : null
}));

vi.mock('../loans/InvestmentDetailView', () => ({
  default: ({ investment, isOpen, onClose }) => isOpen ? (
    <div data-testid="investment-detail-view" data-value={investment.currentValue}><button onClick={onClose}>Close</button></div>
  ) : null
}));

vi.mock('../credit-cards/PaymentMethodForm', () => ({
  default: ({ isOpen, onSave, onCancel }) => isOpen ? (
    <div data-testid="payment-method-form">
      <button onClick={onSave}>Save</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  ) : null
}));

vi.mock('../credit-cards/CreditCardDetailView', () => ({
  default: ({ isOpen, onClose, onEdit }) => isOpen ? (
    <div data-testid="credit-card-detail-view">
      <button onClick={onClose}>Close</button>
      {onEdit && <button onClick={() => onEdit({ id: 1, display_name: 'Test Card', type: 'credit_card' })}>Edit</button>}
    </div>
  ) : null
}));

vi.mock('../credit-cards/CreditCardPaymentForm', () => ({
  default: ({ onPaymentRecorded, onCancel }) => (
    <div data-testid="credit-card-payment-form">
      <button onClick={onPaymentRecorded}>Record Payment</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  )
}));

vi.mock('../loans/LoanPaymentForm', () => ({
  default: ({ onPaymentRecorded, onCancel }) => (
    <div data-testid="loan-payment-form">
      <button onClick={onPaymentRecorded}>Record Payment</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  )
}));

vi.mock('../../hooks/useBankAccountLinks', () => ({ useBankAccountLinks: vi.fn() }));
vi.mock('../../hooks/useInvestmentBankLinks', () => ({ useInvestmentBankLinks: vi.fn() }));
vi.mock('../../hooks/useTrackedBankAccounts', () => ({ useTrackedBankAccounts: vi.fn() }));
vi.mock('../../hooks/useCardBalanceChecks', () => ({ useCardBalanceChecks: vi.fn() }));

// Row components are real — they render simple markup
// No need to mock them since they're lightweight

import * as loanApi from '../../services/loanApi';
import * as fixedExpenseApi from '../../services/fixedExpenseApi';
import * as investmentApi from '../../services/investmentApi';
import * as paymentMethodApi from '../../services/paymentMethodApi';
import * as creditCardApi from '../../services/creditCardApi';
import { useBankAccountLinks } from '../../hooks/useBankAccountLinks';
import { useInvestmentBankLinks } from '../../hooks/useInvestmentBankLinks';
import { useTrackedBankAccounts } from '../../hooks/useTrackedBankAccounts';
import { useCardBalanceChecks } from '../../hooks/useCardBalanceChecks';
import FinancialOverviewModal from './FinancialOverviewModal';
import { connectDataSync } from '../../test-utils/dataSync';

const mockLoans = [
  { id: 1, name: 'Car Loan', loan_type: 'loan', currentBalance: 10000, currentRate: 5, start_date: '2022-01-01', is_paid_off: false, initial_balance: 15000 }
];
const mockInvestments = [
  { id: 1, name: 'My TFSA', type: 'TFSA', currentValue: 25000, initial_value: 10000 }
];
const mockPaymentMethods = [
  { id: 1, type: 'cash', display_name: 'Cash', is_active: true, expense_count: 2, total_expense_count: 5 }
];

const defaultProps = {
  isOpen: true,
  onClose: vi.fn(),
  year: 2026,
  month: 2,
  onUpdate: vi.fn(),
  initialTab: null
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();

  loanApi.getAllLoans.mockResolvedValue(mockLoans);
  loanApi.getCurrentLoanDebtTotal.mockResolvedValue({ totalOutstandingDebt: 10000 });
  fixedExpenseApi.getFixedExpensesByLoan.mockResolvedValue([]);
  investmentApi.getAllInvestments.mockResolvedValue(mockInvestments);
  paymentMethodApi.getPaymentMethods.mockResolvedValue(mockPaymentMethods);
  paymentMethodApi.getPaymentMethod.mockResolvedValue({ current_cycle: null });
  creditCardApi.getCurrentCycleStatus.mockResolvedValue(null);
  useBankAccountLinks.mockReturnValue(new Map());
  useInvestmentBankLinks.mockReturnValue(new Map());
  useTrackedBankAccounts.mockReturnValue([]);
  useCardBalanceChecks.mockReturnValue(new Map());

  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ loans: [], investments: [] })
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FinancialOverviewModal', () => {
  describe('live refresh of an open detail view', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('passes the loan detail view the loan as changed elsewhere', async () => {
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} />);
      fireEvent.click(screen.getByRole('tab', { name: /Loans/ }));
      fireEvent.click(await screen.findByText('Car Loan'));
      expect(screen.getByTestId('loan-detail-view')).toHaveAttribute('data-balance', '10000');

      loanApi.getAllLoans.mockResolvedValue([{ ...mockLoans[0], currentBalance: 9000 }]);
      await remoteChange('loan');

      await waitFor(() => expect(screen.getByTestId('loan-detail-view')).toHaveAttribute('data-balance', '9000'));
    });

    it('passes the investment detail view the investment as changed elsewhere', async () => {
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} />);
      fireEvent.click(screen.getByRole('tab', { name: /Investments/ }));
      fireEvent.click(await screen.findByText('My TFSA'));
      expect(screen.getByTestId('investment-detail-view')).toHaveAttribute('data-value', '25000');

      investmentApi.getAllInvestments.mockResolvedValue([{ ...mockInvestments[0], currentValue: 26000 }]);
      await remoteChange('investment');

      await waitFor(() => expect(screen.getByTestId('investment-detail-view')).toHaveAttribute('data-value', '26000'));
    });

    it('keeps the linked expense count when a background reload of it fails', async () => {
      fixedExpenseApi.getFixedExpensesByLoan.mockResolvedValue([{ name: 'Car payment' }]);
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} />);
      fireEvent.click(screen.getByRole('tab', { name: /Loans/ }));
      expect(await screen.findByTestId('fixed-expense-badge')).toHaveTextContent('1');

      fixedExpenseApi.getFixedExpensesByLoan.mockClear().mockRejectedValue(new Error('offline'));
      await remoteChange('fixed_expense');

      await waitFor(() => expect(fixedExpenseApi.getFixedExpensesByLoan).toHaveBeenCalled());
      expect(screen.getByTestId('fixed-expense-badge')).toHaveTextContent('1');
    });

    it('keeps the add form disabled when a background reload finishes before the create does', async () => {
      let finishCreate;
      investmentApi.createInvestment.mockReturnValue(new Promise((resolve) => { finishCreate = resolve; }));
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      const section = await screen.findByTestId('investments-section');
      await within(section).findByTitle('View details for My TFSA');
      fireEvent.click(section.querySelector('.financial-section-add-button'));
      fireEvent.change(screen.getByPlaceholderText('e.g., My TFSA'), { target: { value: 'Kids RESP' } });
      fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '0' } });
      fireEvent.click(screen.getByText('Create Investment'));

      await remoteChange('investment');

      expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();
      await act(async () => { finishCreate({ id: 2 }); });
    });
  });

  it('keeps the server debt total when the Loans tab reloads individually rounded balances', async () => {
    loanApi.getAllLoans.mockResolvedValue([
      { ...mockLoans[0], id: 1, currentBalance: 0.01 },
      { ...mockLoans[0], id: 2, name: 'Synthetic second loan', currentBalance: 0.01 }
    ]);
    loanApi.getCurrentLoanDebtTotal.mockResolvedValue({ totalOutstandingDebt: 0.01 });
    investmentApi.getAllInvestments.mockResolvedValue([]);

    render(<FinancialOverviewModal {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('overview-loans')
        .querySelector('.fo-summary-block-total').textContent).toBe('$0.01');
    });

    fireEvent.click(screen.getByRole('tab', { name: /Loans/ }));
    await screen.findByTestId('loans-section');
    await waitFor(() => expect(loanApi.getCurrentLoanDebtTotal).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Liabilities').nextElementSibling).toHaveTextContent('$0.01');
  });

  describe('Rendering', () => {
    it('should not render when isOpen is false', () => {
      render(<FinancialOverviewModal {...defaultProps} isOpen={false} />);
      expect(screen.queryByText('Financial Overview')).not.toBeInTheDocument();
    });

    it('should render when isOpen is true', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await waitFor(() => {
        expect(screen.getByText('Financial Overview')).toBeInTheDocument();
      });
    });

    it('opens on the Overview with every area at once, and shows one section per tab', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      const overviewTab = await screen.findByRole('tab', { name: 'Overview' });
      expect(overviewTab).toHaveAttribute('aria-selected', 'true');
      expect(await screen.findByTestId('financial-overview-summary')).toBeInTheDocument();
      expect(screen.queryByTestId('loans-section')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('tab', { name: /Loans/ }));
      expect(await screen.findByTestId('loans-section')).toBeInTheDocument();
      expect(screen.queryByTestId('financial-overview-summary')).not.toBeInTheDocument();
      expect(screen.queryByTestId('investments-section')).not.toBeInTheDocument();
    });

    it('should render the net worth summary header', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await waitFor(() => {
        expect(screen.getByText('Assets')).toBeInTheDocument();
        expect(screen.getByText('Liabilities')).toBeInTheDocument();
        expect(screen.getByText('Net Worth')).toBeInTheDocument();
      });
    });

    it('shows every area\'s items on the Overview without switching tabs', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await waitFor(() => {
        expect(screen.getByText('Car Loan')).toBeInTheDocument();
        expect(screen.getByText('My TFSA')).toBeInTheDocument();
      });
    });

    it('shows unavailable loan balances instead of zero in rows and liabilities', async () => {
      loanApi.getAllLoans.mockResolvedValue([
        { ...mockLoans[0], currentBalance: null, loan_type: 'mortgage', estimated_property_value: 200 }
      ]);
      loanApi.getCurrentLoanDebtTotal.mockResolvedValue({ totalOutstandingDebt: null });

      render(<FinancialOverviewModal {...defaultProps} />);

      const loansSection = await screen.findByTestId('overview-loans');
      expect(loansSection).toHaveTextContent('—');
      expect(loansSection).not.toHaveTextContent('$0.00');
      expect(screen.getByText('Liabilities').nextElementSibling).toHaveTextContent('—');
    });
  });

  describe('onClose callback', () => {
    it('should call onClose when close button is clicked', async () => {
      const onClose = vi.fn();
      render(<FinancialOverviewModal {...defaultProps} onClose={onClose} />);
      await waitFor(() => expect(screen.getByLabelText('Close')).toBeInTheDocument());

      fireEvent.click(screen.getByLabelText('Close'));
      expect(onClose).toHaveBeenCalled();
    });

    it('should call onClose when overlay is clicked', async () => {
      const onClose = vi.fn();
      render(<FinancialOverviewModal {...defaultProps} onClose={onClose} />);
      await waitFor(() => expect(screen.getByText('Financial Overview')).toBeInTheDocument());

      const overlay = document.querySelector('.modal-overlay');
      fireEvent.click(overlay);
      expect(onClose).toHaveBeenCalled();
    });

    it('should call onUpdate when closing', async () => {
      const onUpdate = vi.fn();
      render(<FinancialOverviewModal {...defaultProps} onUpdate={onUpdate} />);
      await waitFor(() => expect(screen.getByLabelText('Close')).toBeInTheDocument());

      fireEvent.click(screen.getByLabelText('Close'));
      expect(onUpdate).toHaveBeenCalled();
    });
  });

  describe('Net worth header', () => {
    it('should display net worth values from loans and investments data', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await waitFor(() => {
        expect(screen.getByText('Assets')).toBeInTheDocument();
        expect(screen.getByText('Liabilities')).toBeInTheDocument();
      });
    });

    it('should apply positive CSS class when investments exceed debt', async () => {
      render(<FinancialOverviewModal {...defaultProps} _testNetWorth={{ totalInvestments: 25000, totalDebt: 10000 }} />);
      await waitFor(() => {
        const netWorthEl = screen.getByTestId('net-worth-value');
        expect(netWorthEl.classList.contains('positive')).toBe(true);
      });
    });

    it('should apply negative CSS class when debt exceeds investments', async () => {
      render(<FinancialOverviewModal {...defaultProps} _testNetWorth={{ totalInvestments: 5000, totalDebt: 50000 }} />);
      await waitFor(() => {
        const netWorthEl = screen.getByTestId('net-worth-value');
        expect(netWorthEl.classList.contains('negative')).toBe(true);
      });
    });

    it('does not present net worth when any active loan balance is unavailable', async () => {
      render(
        <FinancialOverviewModal
          {...defaultProps}
          _testNetWorth={{ totalInvestments: 25000, totalDebt: null }}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('net-worth-value')).toHaveTextContent('—');
      });
      expect(document.querySelector('.financial-net-worth-value.negative')).toHaveTextContent('—');
    });
  });

  describe('Reminder status fetch', () => {
    it('should fetch reminder status on open', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith('/api/reminders/status/2026/2');
      });
    });
  });

  describe('Section headers', () => {
    it('should show loan count in section header', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        const loansSection = screen.getByTestId('loans-section');
        expect(loansSection).toHaveTextContent('Loans (1)');
      });
    });

    it('should show investment count in section header', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      await waitFor(() => {
        const investmentsSection = screen.getByTestId('investments-section');
        expect(investmentsSection).toHaveTextContent('Investments (1)');
      });
    });

    it('should show payment methods count in section header', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        const pmSection = screen.getByTestId('payment-methods-section');
        expect(pmSection).toHaveTextContent('Payment Methods (1)');
      });
    });
  });

  describe('Payment Methods Tabs', () => {
    it('should render Active and Inactive tabs', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        const activeTab = screen.getByTestId('active-tab');
        const inactiveTab = screen.getByTestId('inactive-tab');
        expect(activeTab).toBeInTheDocument();
        expect(inactiveTab).toBeInTheDocument();
      });
    });

    it('should have Active tab selected by default', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        const activeTab = screen.getByTestId('active-tab');
        expect(activeTab).toHaveClass('active');
      });
    });

    it('should switch to Inactive tab when clicked', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
        expect(inactiveTab).toHaveClass('active');
      });
    });

    it('should switch back to Active tab when clicked', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        const activeTab = screen.getByTestId('active-tab');
        const inactiveTab = screen.getByTestId('inactive-tab');
        
        // Click inactive tab
        fireEvent.click(inactiveTab);
        expect(inactiveTab).toHaveClass('active');
        
        // Click active tab again
        fireEvent.click(activeTab);
        expect(activeTab).toHaveClass('active');
      });
    });

    it('marks payment methods linked to a bank account, cards and others alike', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 1, type: 'cash', display_name: 'My Cash Wallet', is_active: true },
        { id: 2, type: 'debit', display_name: 'Debit - WS', is_active: true },
        { id: 3, type: 'credit_card', display_name: 'WS VISA', is_active: true, current_balance: 0 }
      ]);
      useBankAccountLinks.mockReturnValue(new Map([
        [2, [{ institutionName: 'Wealthsimple', accountName: 'Chequing', mask: '5070' }]],
        [3, [{ institutionName: 'Wealthsimple', accountName: 'Visa', mask: null }]]
      ]));

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      await waitFor(() => expect(screen.getAllByTestId('bank-linked-badge')).toHaveLength(2));
      expect(screen.getByRole('img', { name: 'Debit - WS linked to bank: Wealthsimple · Chequing ••5070' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'WS VISA linked to bank: Wealthsimple · Visa' })).toBeInTheDocument();
    });

    it('shows the bank balance on a linked debit or cheque account, and nothing on cash, cards or an account without a balance yet', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 1, type: 'cash', display_name: 'My Cash Wallet', is_active: true },
        { id: 2, type: 'debit', display_name: 'Debit - WS', is_active: true },
        { id: 3, type: 'credit_card', display_name: 'WS VISA', is_active: true, current_balance: 0 },
        { id: 4, type: 'cheque', display_name: 'Cheque - RBC', is_active: true }
      ]);
      const link = (extra) => ({ institutionName: 'Bank', accountName: 'Chequing', mask: '5070', accountType: 'depository', bankStatus: 'ok', ...extra });
      useBankAccountLinks.mockReturnValue(new Map([
        [2, [link({ currentBalance: 700.52, availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: new Date().toISOString() })]],
        [3, [link({ currentBalance: 2333.38, balanceAsOf: new Date().toISOString() })]],
        [4, [link({ currentBalance: null })]]
      ]));

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      const balance = await screen.findByTestId('bank-balance');
      expect(balance).toHaveTextContent('Bank $700.52');
      expect(balance.closest('.other-payment-method-row')).toHaveTextContent('Debit - WS');
      expect(screen.getAllByTestId('bank-balance')).toHaveLength(1);
    });

    it('shows the bank balance and the linked icon on a linked investment, next to its entered value, and nothing on others', async () => {
      investmentApi.getAllInvestments.mockResolvedValue([
        { id: 1, name: 'Kelly Managed RRSP', type: 'RRSP', currentValue: 192304.85, initial_value: 210277.16 },
        { id: 2, name: 'Morgan TFSA', type: 'TFSA', currentValue: 123.68, initial_value: 122.37 }
      ]);
      useInvestmentBankLinks.mockReturnValue(new Map([
        [1, [{
          institutionName: 'Wealthsimple', accountName: 'RRSP', mask: '3B49', accountType: 'investment', currentBalance: 186331.54567054,
          availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: new Date().toISOString(), bankStatus: 'ok', bankUpdatedAt: null
        }]]
      ]));

      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);

      const linked = await screen.findByTestId('investment-row-1');
      expect(within(linked).getByTestId('bank-balance')).toHaveTextContent(/Bank \$186,?331\.55/);
      expect(within(linked).getByRole('img', { name: 'Kelly Managed RRSP linked to bank: Wealthsimple · RRSP ••3B49' })).toBeInTheDocument();
      expect(within(linked).getByText(/Current Value: \$192,?304\.85/)).toBeInTheDocument();
      const other = screen.getByTestId('investment-row-2');
      expect(within(other).queryByTestId('bank-balance')).not.toBeInTheDocument();
      expect(within(other).queryByTestId('bank-linked-badge')).not.toBeInTheDocument();
    });

    it('colours each linked card balance by whether it matches the bank, like the expense list pill', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 3, type: 'credit_card', display_name: 'WS VISA', is_active: true, current_balance: 2129.92 },
        { id: 4, type: 'credit_card', display_name: 'CIBC MC', is_active: true, current_balance: 2210.4 },
        { id: 5, type: 'credit_card', display_name: 'PCF MC', is_active: true, current_balance: 165.02 }
      ]);
      const base = { bank: { owed: 0, includesPending: true, asOf: null }, causes: [], unexplained: 0, futureDated: { amount: 0, count: 0 } };
      useCardBalanceChecks.mockReturnValue(new Map([
        [3, { ...base, paymentMethodId: 3, status: 'match', tracker: 2129.92, difference: 0 }],
        [4, {
          ...base, paymentMethodId: 4, status: 'differs', tracker: 2210.4, difference: -50,
          causes: [{ type: 'tracker_only', kind: 'expense', id: 9, date: '2026-11-02', name: 'Typo', amount: 50, effect: -50 }]
        }]
      ]));

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      await waitFor(() => expect(screen.getAllByTestId('card-balance-check')).toHaveLength(2));
      const [matches, differs] = screen.getAllByTestId('card-balance-check');
      expect(matches).toHaveClass('bank-pill-confirmed');
      expect(matches).toHaveTextContent('2129.92 (matches the bank)');
      expect(differs).toHaveClass('bank-pill-differs');
      expect(differs).toHaveTextContent('2210.40 (tracker is $50.00 higher than the bank)');
      expect(differs.getAttribute('title')).toContain('In the tracker, not at the bank: Typo $50.00 (2026-11-02)');
      expect(screen.getAllByText(/165\.02/, { selector: '.financial-cc-amount' })[0]).not.toHaveAttribute('data-bank-state');
    });

    it('should display only active payment methods when Active tab is selected', async () => {
      const mixedPaymentMethods = [
        { id: 1, type: 'cash', display_name: 'My Cash Wallet', is_active: true },
        { id: 2, type: 'debit', display_name: 'Debit Card', is_active: true },
        { id: 3, type: 'credit_card', display_name: 'Old Visa', is_active: false, current_balance: 0 },
        { id: 4, type: 'cheque', display_name: 'Old Cheque Account', is_active: false }
      ];
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mixedPaymentMethods);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      await waitFor(() => {
        const activeTab = screen.getByTestId('active-tab');
        expect(activeTab).toHaveClass('active');
      });

      // Should show active payment methods
      await waitFor(() => {
        expect(screen.getByText('My Cash Wallet')).toBeInTheDocument();
        expect(screen.getByText('Debit Card')).toBeInTheDocument();
      });

      // Should not show inactive payment methods
      expect(screen.queryByText('Old Visa')).not.toBeInTheDocument();
      expect(screen.queryByText('Old Cheque Account')).not.toBeInTheDocument();
    });

    it('should display only inactive payment methods when Inactive tab is selected', async () => {
      const mixedPaymentMethods = [
        { id: 1, type: 'cash', display_name: 'Cash', is_active: true },
        { id: 2, type: 'debit', display_name: 'Debit Card', is_active: true },
        { id: 3, type: 'credit_card', display_name: 'Old Visa', is_active: false, current_balance: 0 },
        { id: 4, type: 'cheque', display_name: 'Old Cheque Account', is_active: false }
      ];
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mixedPaymentMethods);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
        expect(inactiveTab).toHaveClass('active');
      });

      // Should show inactive payment methods
      await waitFor(() => {
        expect(screen.getByText('Old Visa')).toBeInTheDocument();
        expect(screen.getByText('Old Cheque Account')).toBeInTheDocument();
      });

      // Should not show active payment methods
      expect(screen.queryByText('Cash')).not.toBeInTheDocument();
      expect(screen.queryByText('Debit Card')).not.toBeInTheDocument();
    });

    it('should update count when switching between Active and Inactive tabs', async () => {
      const mixedPaymentMethods = [
        { id: 1, type: 'cash', display_name: 'Cash', is_active: true },
        { id: 2, type: 'debit', display_name: 'Debit Card', is_active: true },
        { id: 3, type: 'credit_card', display_name: 'Old Visa', is_active: false, current_balance: 0 },
        { id: 4, type: 'cheque', display_name: 'Old Cheque Account', is_active: false }
      ];
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mixedPaymentMethods);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      // Active tab should show count of 2
      await waitFor(() => {
        const pmSection = screen.getByTestId('payment-methods-section');
        expect(pmSection).toHaveTextContent('Payment Methods (2)');
      });

      // Switch to Inactive tab
      const inactiveTab = screen.getByTestId('inactive-tab');
      fireEvent.click(inactiveTab);

      // Inactive tab should show count of 2
      await waitFor(() => {
        const pmSection = screen.getByTestId('payment-methods-section');
        expect(pmSection).toHaveTextContent('Payment Methods (2)');
      });
    });

    it('shows Current, Last statement and Cycle: Cycle is what this cycle adds, not the balance owed or its gross charges', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 4, type: 'credit_card', display_name: 'CIBC MC', is_active: true, current_balance: 6188.07 }
      ]);
      creditCardApi.getCurrentCycleStatus.mockResolvedValue({ hasActualBalance: true, actualBalance: 5260.23 });
      paymentMethodApi.getPaymentMethod.mockResolvedValue({
        current_cycle: { total_amount: 900, projected_balance: 6188.07, cycle_balance: 927.84 }
      });

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      const grid = (await screen.findByText('Last statement')).closest('.financial-cc-summary-grid');
      await waitFor(() => expect(within(grid).getByText('$927.84')).toBeInTheDocument());
      expect(within(grid).getByText('$5260.23')).toBeInTheDocument();
      expect(within(grid).getAllByText('$6188.07')).toHaveLength(1);
    });

    it('mutes a paid last statement and says when an unpaid one is due', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 4, type: 'credit_card', display_name: 'Paid Card', is_active: true, current_balance: 100 },
        { id: 5, type: 'credit_card', display_name: 'Open Card', is_active: true, current_balance: 5000 },
        { id: 6, type: 'credit_card', display_name: 'Late Card', is_active: true, current_balance: 800 }
      ]);
      creditCardApi.getCurrentCycleStatus.mockResolvedValue({ hasActualBalance: true, actualBalance: 1000 });
      // Cycles that open in 2099 and 2020, so "due" and "overdue" do not depend on the day the test runs
      paymentMethodApi.getPaymentMethod.mockImplementation(async (id) => ({
        4: { statement_balance: 0, payment_due_day: 3, current_cycle: { start_date: '2099-12-14', cycle_balance: 0 } },
        5: { statement_balance: 400, payment_due_day: 3, current_cycle: { start_date: '2099-12-14', cycle_balance: 0 } },
        6: { statement_balance: 1000, payment_due_day: 3, current_cycle: { start_date: '2020-02-14', cycle_balance: 0 } }
      }[id]));

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      expect(await screen.findByText('✓ Paid')).toBeInTheDocument();
      expect(screen.getByText('$1000.00', { selector: '.financial-cc-amount-paid' })).toBeInTheDocument();
      expect(screen.getByText('$400.00 left · Due 2100-01-03')).toBeInTheDocument();
      const late = screen.getByText('Overdue 2020-03-03');
      expect(late).toHaveClass('overdue');
      expect(screen.getAllByText('$1000.00', { selector: '.financial-cc-amount' })).toHaveLength(3);
    });

    it('should display Reactivate button for inactive credit cards', async () => {
      const mixedPaymentMethods = [
        { id: 1, type: 'credit_card', display_name: 'Active Visa', is_active: true, current_balance: 100 },
        { id: 2, type: 'credit_card', display_name: 'Old Mastercard', is_active: false, current_balance: 0 }
      ];
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mixedPaymentMethods);
      creditCardApi.getCurrentCycleStatus.mockResolvedValue(null);
      paymentMethodApi.getPaymentMethod.mockResolvedValue({ current_cycle: null });

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      // Switch to Inactive tab
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
      });

      // Should show Reactivate button for inactive credit card
      await waitFor(() => {
        const reactivateButton = screen.getByTitle('Reactivate Old Mastercard');
        expect(reactivateButton).toBeInTheDocument();
        expect(reactivateButton).toHaveTextContent('Reactivate');
      });

      // Should not show View or Pay buttons
      expect(screen.queryByTitle('View details for Old Mastercard')).not.toBeInTheDocument();
      expect(screen.queryByTitle('Log payment for Old Mastercard')).not.toBeInTheDocument();
    });

    it('should display Reactivate button for inactive other payment methods', async () => {
      const mixedPaymentMethods = [
        { id: 1, type: 'cash', display_name: 'Active Cash', is_active: true },
        { id: 2, type: 'debit', display_name: 'Old Debit', is_active: false }
      ];
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mixedPaymentMethods);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      // Switch to Inactive tab
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
      });

      // Should show Reactivate button for inactive payment method
      await waitFor(() => {
        const reactivateButton = screen.getByTitle('Reactivate Old Debit');
        expect(reactivateButton).toBeInTheDocument();
        expect(reactivateButton).toHaveTextContent('Reactivate');
      });

      // Should not show View button
      expect(screen.queryByTitle('View details for Old Debit')).not.toBeInTheDocument();
    });

    it('should call API and refresh when Reactivate button is clicked', async () => {
      const inactiveMethod = { id: 3, type: 'debit', display_name: 'Old Debit', is_active: false };
      const activeMethod = { id: 3, type: 'debit', display_name: 'Old Debit', is_active: true };
      
      paymentMethodApi.getPaymentMethods
        .mockResolvedValueOnce([inactiveMethod])
        .mockResolvedValueOnce([activeMethod]);
      paymentMethodApi.setPaymentMethodActive.mockResolvedValue(activeMethod);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      // Switch to Inactive tab
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
      });

      // Click Reactivate button
      await waitFor(() => {
        const reactivateButton = screen.getByTitle('Reactivate Old Debit');
        fireEvent.click(reactivateButton);
      });

      // Should call setPaymentMethodActive with correct parameters
      await waitFor(() => {
        expect(paymentMethodApi.setPaymentMethodActive).toHaveBeenCalledWith(3, true);
      });

      // Should refresh payment methods list
      await waitFor(() => {
        expect(paymentMethodApi.getPaymentMethods).toHaveBeenCalledTimes(2);
      });
    });

    it('should show error alert when reactivation fails', async () => {
      const inactiveMethod = { id: 3, type: 'debit', display_name: 'Old Debit', is_active: false };
      
      paymentMethodApi.getPaymentMethods.mockResolvedValue([inactiveMethod]);
      paymentMethodApi.setPaymentMethodActive.mockRejectedValue(new Error('Network error'));

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      // Switch to Inactive tab
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
      });

      // Click Reactivate button
      await waitFor(() => {
        const reactivateButton = screen.getByTitle('Reactivate Old Debit');
        fireEvent.click(reactivateButton);
      });

      // Should show inline error message
      await waitFor(() => {
        expect(screen.getByText('Failed to reactivate payment method. Please try again.')).toBeInTheDocument();
      });
    });

    it('reads each active card once, and again after a payment or a card change elsewhere', async () => {
      const card = { id: 4, type: 'credit_card', display_name: 'Maple Card', is_active: true, current_balance: 120, credit_limit: 2000 };
      const oldCard = { ...card, id: 5, display_name: 'Closed Card', is_active: false };
      paymentMethodApi.getPaymentMethods.mockResolvedValue([...mockPaymentMethods, card, oldCard]);
      const requests = () => [paymentMethodApi.getPaymentMethods, paymentMethodApi.getPaymentMethod, creditCardApi.getCurrentCycleStatus]
        .map((request) => request.mock.calls.length);
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />, { client: remoteChange.client });

      fireEvent.click(await screen.findByTitle('Log payment for Maple Card'));
      expect(requests()).toEqual([1, 1, 1]);

      paymentMethodApi.getPaymentMethods.mockResolvedValue([...mockPaymentMethods, { ...card, current_balance: 20 }, oldCard]);
      fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));
      await screen.findByTitle('Log payment for Maple Card');
      await waitFor(() => expect(requests()).toEqual([2, 2, 2]));

      await remoteChange('credit_card');
      expect(requests()).toEqual([3, 3, 3]);
      vi.unstubAllGlobals();
    });

    it('shows the rest of the Overview when the payment methods cannot be loaded', async () => {
      paymentMethodApi.getPaymentMethods.mockRejectedValue(new Error('offline'));
      render(<FinancialOverviewModal {...defaultProps} />);

      const overview = await screen.findByTestId('financial-overview-summary');
      expect(overview).toHaveTextContent('Car Loan');
      expect(screen.getByRole('tab', { name: 'Payment Methods 0' })).toBeInTheDocument();
    });
    it('allows one reactivation at a time, so a failure is not replaced by the next one', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 7, type: 'debit', display_name: 'Old Debit', is_active: false },
        { id: 8, type: 'cheque', display_name: 'Old Cheque', is_active: false }
      ]);
      paymentMethodApi.setPaymentMethodActive.mockReturnValue(new Promise(() => {}));
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      fireEvent.click(await screen.findByTestId('inactive-tab'));

      fireEvent.click(await screen.findByTitle('Reactivate Old Debit'));

      await waitFor(() => expect(screen.getByTitle('Reactivate Old Cheque')).toBeDisabled());
    });

    it('keeps a payment being entered open when its card is deactivated elsewhere', async () => {
      const card = { id: 5, type: 'credit_card', display_name: 'Maple Card', is_active: true, current_balance: 120 };
      paymentMethodApi.getPaymentMethods.mockResolvedValue([card]);
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />, { client: remoteChange.client });
      fireEvent.click(await screen.findByTitle('Log payment for Maple Card'));

      paymentMethodApi.getPaymentMethods.mockResolvedValue([{ ...mockPaymentMethods[0], display_name: 'Coins' }, { ...card, is_active: false }]);
      await remoteChange('payment_method');

      await waitFor(() => expect(screen.queryByTitle('Log payment for Maple Card')).not.toBeInTheDocument());
      expect(screen.getByTestId('credit-card-payment-form')).toBeInTheDocument();
    });

    it('says so, and offers a retry, when the methods already shown could not be refreshed', async () => {
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />, { client: remoteChange.client });
      await screen.findByTitle('View details for Cash');

      paymentMethodApi.getPaymentMethods.mockRejectedValue(new Error('offline'));
      await remoteChange('payment_method');

      expect(await screen.findByText(/may be out of date/)).toBeInTheDocument();
      expect(screen.getByTitle('View details for Cash')).toBeInTheDocument();
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mockPaymentMethods);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(/may be out of date/)).not.toBeInTheDocument());
    });

    it('says so on the Overview when neither the totals nor the methods could be refreshed', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await screen.findByRole('tab', { name: /Payment Methods [1-9]/ });
      await screen.findByText('Net Worth');

      fireEvent.click(screen.getByRole('tab', { name: /^Loans/ }));
      loanApi.getAllLoans.mockRejectedValue(new Error('offline'));
      paymentMethodApi.getPaymentMethods.mockRejectedValue(new Error('offline'));
      fireEvent.click(screen.getByRole('tab', { name: /^Overview/ }));

      expect(await screen.findByText(/may be out of date/)).toBeInTheDocument();
    });

    it('cancels card requests still running when a change makes them out of date', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([{ id: 5, type: 'credit_card', display_name: 'Maple Card', is_active: true, current_balance: 120 }]);
      const signals = [];
      const neverAnswers = (id, { signal }) => { signals.push(signal); return new Promise(() => {}); };
      paymentMethodApi.getPaymentMethod.mockImplementation(neverAnswers);
      creditCardApi.getCurrentCycleStatus.mockImplementation(neverAnswers);
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />, { client: remoteChange.client });
      await waitFor(() => expect(signals).toHaveLength(2));

      await remoteChange('expense');

      await waitFor(() => expect(signals).toHaveLength(4));
      expect(signals.map((signal) => signal.aborted)).toEqual([true, true, false, false]);
    });

    it('requests no card balances for the Inactive tab, which shows none', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 5, type: 'credit_card', display_name: 'Maple Card', is_active: true, current_balance: 120 },
        { id: 6, type: 'credit_card', display_name: 'Birch Card', is_active: false, current_balance: 0 }
      ]);
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />, { client: remoteChange.client });
      await screen.findByTitle('View details for Maple Card');
      fireEvent.click(screen.getByTestId('inactive-tab'));
      await screen.findByTitle('Reactivate Birch Card');
      const listReads = paymentMethodApi.getPaymentMethods.mock.calls.length;
      paymentMethodApi.getPaymentMethod.mockClear();
      creditCardApi.getCurrentCycleStatus.mockClear();

      await remoteChange('expense');

      await waitFor(() => expect(paymentMethodApi.getPaymentMethods.mock.calls.length).toBe(listReads + 1));
      expect(paymentMethodApi.getPaymentMethod).not.toHaveBeenCalled();
      expect(creditCardApi.getCurrentCycleStatus).not.toHaveBeenCalled();
    });

    it('shows no statement balance, rather than an old one, when it could not be refreshed', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([{ id: 5, type: 'credit_card', display_name: 'Maple Card', is_active: true, current_balance: 120 }]);
      creditCardApi.getCurrentCycleStatus.mockResolvedValue({ hasActualBalance: true, actualBalance: 87.65 });
      const remoteChange = connectDataSync();
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />, { client: remoteChange.client });
      await screen.findByText(/87\.65/);

      creditCardApi.getCurrentCycleStatus.mockRejectedValue(new Error('offline'));
      await remoteChange('payment_method');

      await waitFor(() => expect(screen.queryByText(/87\.65/)).not.toBeInTheDocument());
      expect(screen.getByTitle('View details for Maple Card')).toBeInTheDocument();
    });

    it('should disable Reactivate button while reactivation is in progress', async () => {
      const inactiveMethod = { id: 3, type: 'debit', display_name: 'Old Debit', is_active: false };
      
      paymentMethodApi.getPaymentMethods.mockResolvedValue([inactiveMethod]);
      
      // Make the API call hang to test loading state
      let resolveReactivate;
      const reactivatePromise = new Promise((resolve) => {
        resolveReactivate = resolve;
      });
      paymentMethodApi.setPaymentMethodActive.mockReturnValue(reactivatePromise);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      
      // Switch to Inactive tab
      await waitFor(() => {
        const inactiveTab = screen.getByTestId('inactive-tab');
        fireEvent.click(inactiveTab);
      });

      // Click Reactivate button
      await waitFor(() => {
        const reactivateButton = screen.getByTitle('Reactivate Old Debit');
        fireEvent.click(reactivateButton);
      });

      // Button should be disabled and show loading text
      await waitFor(() => {
        const reactivateButton = screen.getByTitle('Reactivate Old Debit');
        expect(reactivateButton).toBeDisabled();
        expect(reactivateButton).toHaveTextContent('Reactivating...');
      });

      // Resolve the promise
      resolveReactivate({ id: 3, type: 'debit', display_name: 'Old Debit', is_active: true });
    });
  });

  describe('Add buttons', () => {
    it('should show Add button in loans section header', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        const loansSection = screen.getByTestId('loans-section');
        const addBtn = loansSection.querySelector('.financial-section-add-button');
        expect(addBtn).toBeInTheDocument();
      });
    });

    it('should show Add button in investments section header', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      await waitFor(() => {
        const investmentsSection = screen.getByTestId('investments-section');
        const addBtn = investmentsSection.querySelector('.financial-section-add-button');
        expect(addBtn).toBeInTheDocument();
      });
    });

    it('should show View Total Debt Trend button in loans section', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        expect(screen.getByText('📊 View Total Debt Trend')).toBeInTheDocument();
      });
    });
  });

  describe('Active/Paid-off loans toggle', () => {
    it('should show active and paid-off loan tabs within loans section', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        expect(screen.getByText(/Active Loans/)).toBeInTheDocument();
        expect(screen.getByText(/Paid Off/)).toBeInTheDocument();
      });
    });
  });

  describe('Independent loading states (Req 3.6)', () => {
    it('should show loading indicator per section while data is being fetched', async () => {
      // Make loans slow, investments fast
      loanApi.getAllLoans.mockImplementation(() => new Promise(() => {})); // never resolves
      investmentApi.getAllInvestments.mockResolvedValue(mockInvestments);
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mockPaymentMethods);

      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);

      // Loans section should show loading
      await waitFor(() => {
        const loansSection = screen.getByTestId('loans-section');
        expect(loansSection).toHaveTextContent('Loading loans...');
      });

      // Investments load on their own
      fireEvent.click(screen.getByRole('tab', { name: /Investments/ }));
      await waitFor(() => {
        expect(screen.getByText('My TFSA')).toBeInTheDocument();
      });
    });
  });

  describe('Empty states', () => {
    it('should show empty state for payment methods when none exist', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([]);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        const pmSection = screen.getByTestId('payment-methods-section');
        expect(pmSection).toHaveTextContent(/No payment methods/i);
      });
    });

    it('should show empty state for investments when none exist', async () => {
      investmentApi.getAllInvestments.mockResolvedValue([]);

      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      await waitFor(() => {
        const investmentsSection = screen.getByTestId('investments-section');
        expect(investmentsSection).toHaveTextContent(/No investments yet/i);
      });
    });

    it('should show empty state for active loans when none are active', async () => {
      loanApi.getAllLoans.mockResolvedValue([
        { ...mockLoans[0], is_paid_off: true }
      ]);

      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        expect(screen.getByText(/No active loans/i)).toBeInTheDocument();
      });
    });
  });

  describe('Add buttons open correct forms (Req 10.2, 10.3, 10.4)', () => {
    it('should open loan creation form when Add button in loans section is clicked', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        expect(screen.getByTestId('loans-section')).toBeInTheDocument();
      });

      const loansSection = screen.getByTestId('loans-section');
      const addBtn = loansSection.querySelector('.financial-section-add-button');
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(screen.getByText('Add New Loan')).toBeInTheDocument();
        expect(screen.getByText('Loan Name *')).toBeInTheDocument();
      });
    });

    it('should open investment creation form when Add button in investments section is clicked', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      await waitFor(() => {
        expect(screen.getByTestId('investments-section')).toBeInTheDocument();
      });

      const investmentsSection = screen.getByTestId('investments-section');
      const addBtn = investmentsSection.querySelector('.financial-section-add-button');
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(screen.getByText('Add New Investment')).toBeInTheDocument();
        expect(screen.getByText('Investment Name *')).toBeInTheDocument();
      });
    });

    it('should open PaymentMethodForm when Add button in payment methods section is clicked', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      await waitFor(() => {
        expect(screen.getByTestId('payment-methods-section')).toBeInTheDocument();
      });

      const pmSection = screen.getByTestId('payment-methods-section');
      const addBtn = pmSection.querySelector('.financial-section-add-button');
      fireEvent.click(addBtn);

      await waitFor(() => {
        expect(screen.getByTestId('payment-method-form')).toBeInTheDocument();
      });
    });
  });

  describe('Total Debt Trend (Req 10.5)', () => {
    it('should open TotalDebtView when View Total Debt Trend button is clicked', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => {
        expect(screen.getByText('📊 View Total Debt Trend')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('📊 View Total Debt Trend'));

      await waitFor(() => {
        expect(screen.getByTestId('total-debt-view')).toBeInTheDocument();
      });
    });
  });

  describe('Standalone CreditCardDetailView close (Req 8.3)', () => {
    it('should close CreditCardDetailView and return to unified view when close is clicked', async () => {
      const mockCreditCards = [
        {
          id: 10, type: 'credit_card', display_name: 'Visa', is_active: true,
          current_balance: 500, credit_limit: 5000, utilization_percentage: 10,
          days_until_due: 15, expense_count: 3, total_expense_count: 10
        }
      ];
      paymentMethodApi.getPaymentMethods.mockResolvedValue(mockCreditCards);
      paymentMethodApi.getPaymentMethod.mockResolvedValue({ current_cycle: null });
      creditCardApi.getCurrentCycleStatus.mockResolvedValue(null);

      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      // Wait for credit card row to appear and click View Details
      await waitFor(() => {
        expect(screen.getByText('Visa')).toBeInTheDocument();
      });

      const viewDetailsBtn = screen.getByTitle('View details for Visa');
      fireEvent.click(viewDetailsBtn);

      // CreditCardDetailView should be open
      await waitFor(() => {
        expect(screen.getByTestId('credit-card-detail-view')).toBeInTheDocument();
      });

      // Close it
      fireEvent.click(screen.getByText('Close'));

      // Should return to the section it was opened from
      await waitFor(() => {
        expect(screen.queryByTestId('credit-card-detail-view')).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('payment-methods-section')).toBeInTheDocument();
    });
  });

  describe('Section tabs', () => {
    it('opens on the tab a reminder or the expense form asks for', async () => {
      const { rerender } = render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      expect(await screen.findByTestId('investments-section')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /Investments/ })).toHaveAttribute('aria-selected', 'true');

      rerender(<FinancialOverviewModal {...defaultProps} isOpen={false} initialTab={null} />);
      rerender(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);
      expect(await screen.findByTestId('payment-methods-section')).toBeInTheDocument();

      rerender(<FinancialOverviewModal {...defaultProps} isOpen={false} initialTab={null} />);
      rerender(<FinancialOverviewModal {...defaultProps} initialTab="unknown" />);
      expect(await screen.findByTestId('financial-overview-summary')).toBeInTheDocument();
    });

    it('shows counts on the tabs and moves between tabs with the arrow keys', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      const loansTab = await screen.findByRole('tab', { name: 'Loans 1' });
      expect(screen.getByRole('tab', { name: 'Investments 1' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Payment Methods 1' })).toBeInTheDocument();

      const overviewTab = screen.getByRole('tab', { name: 'Overview' });
      overviewTab.focus();
      fireEvent.keyDown(overviewTab, { key: 'ArrowRight' });
      expect(screen.getByRole('tab', { name: 'Payment Methods 1' })).toHaveAttribute('aria-selected', 'true');
      fireEvent.keyDown(document.activeElement, { key: 'End' });
      expect(screen.getByRole('tab', { name: 'Investments 1' })).toHaveAttribute('aria-selected', 'true');
      fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
      expect(overviewTab).toHaveAttribute('aria-selected', 'true');
      fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
      expect(screen.getByRole('tab', { name: 'Investments 1' })).toHaveAttribute('aria-selected', 'true');
      expect(loansTab).toHaveAttribute('aria-selected', 'false');
    });

    it('opens a loan or an investment from the Overview in its tab, with its detail view', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);

      fireEvent.click(await screen.findByRole('button', { name: /Car Loan/ }));
      expect(await screen.findByTestId('loan-detail-view')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /Loans/ })).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(screen.getByText('Close'));
      expect(await screen.findByTestId('loans-section')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
      fireEvent.click(await screen.findByRole('button', { name: /My TFSA/ }));
      expect(await screen.findByTestId('investment-detail-view')).toBeInTheDocument();
    });

    it('reloads the Overview when coming back to it, so changes made in a tab show', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await screen.findByTestId('financial-overview-summary');
      fireEvent.click(screen.getByRole('tab', { name: /Investments/ }));
      await screen.findByTestId('investments-section');

      investmentApi.getAllInvestments.mockResolvedValue([...mockInvestments, { id: 2, name: 'New RRSP', type: 'RRSP', currentValue: 5000 }]);
      fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));

      expect(await screen.findByRole('button', { name: /New RRSP/ })).toBeInTheDocument();
    });

    it('keeps the Investments tab count current when an investment is added in that tab', async () => {
      investmentApi.createInvestment.mockResolvedValue({ id: 2 });
      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      await screen.findByRole('tab', { name: 'Investments 1' });

      investmentApi.getAllInvestments.mockResolvedValue([...mockInvestments, { id: 2, name: 'Kids RESP', type: 'RESP', currentValue: 0, initial_value: 0 }]);
      const section = await screen.findByTestId('investments-section');
      fireEvent.click(section.querySelector('.financial-section-add-button'));
      fireEvent.change(screen.getByPlaceholderText('e.g., My TFSA'), { target: { value: 'Kids RESP' } });
      fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '0' } });
      fireEvent.click(screen.getByText('Create Investment'));

      expect(await screen.findByRole('tab', { name: 'Investments 2' })).toBeInTheDocument();
    });

    it('closes the open investment when it is deleted elsewhere', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="investments" />);
      const section = await screen.findByTestId('investments-section');
      fireEvent.click(await within(section).findByTitle('View details for My TFSA'));
      await waitFor(() => expect(screen.queryByTestId('investments-section')).not.toBeInTheDocument());

      investmentApi.getAllInvestments.mockResolvedValue([]);
      window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'investment' } }));

      expect(await screen.findByTestId('investments-section')).toBeInTheDocument();
    });

    it('updates the net worth header from another browser tab whichever tab is showing', async () => {
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);
      await waitFor(() => expect(screen.getByTestId('assets-value')).toHaveTextContent('$25000.00'));

      investmentApi.getAllInvestments.mockResolvedValue([{ ...mockInvestments[0], currentValue: 30000 }]);
      window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'investment' } }));

      await waitFor(() => expect(screen.getByTestId('assets-value')).toHaveTextContent('$30000.00'));
      expect(screen.getByTestId('loans-section')).toBeInTheDocument();
    });

    it('counts the savings accounts set to show their balance in assets and net worth, and lists them', async () => {
      useTrackedBankAccounts.mockReturnValue([{
        accountId: 9, institutionName: 'Wealthsimple', accountName: 'Savings', mask: '4421', accountType: 'depository',
        currentBalance: 5000, availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: new Date().toISOString(),
        bankStatus: 'ok', bankUpdatedAt: null
      }]);
      render(<FinancialOverviewModal {...defaultProps} />);

      // Assets: 25000 investments + 5000 savings; liabilities: 10000
      await waitFor(() => {
        expect(screen.getByTestId('assets-value')).toHaveTextContent('$30000.00');
        expect(screen.getByTestId('net-worth-value')).toHaveTextContent('$20000.00');
      });
      expect(within(await screen.findByTestId('overview-bank-accounts')).getByRole('button', { name: /Savings ••4421/ })).toBeInTheDocument();
    });

    it('says so and offers a retry when the Overview can\'t load', async () => {
      loanApi.getAllLoans.mockRejectedValue(new Error('offline'));
      render(<FinancialOverviewModal {...defaultProps} />);

      expect(await screen.findByText('Unable to load the overview.')).toBeInTheDocument();
      loanApi.getAllLoans.mockResolvedValue(mockLoans);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByTestId('financial-overview-summary')).toBeInTheDocument();
    });

    it('keeps the Overview loading until the payment methods arrive (no "No credit cards" flash)', async () => {
      let resolveMethods;
      paymentMethodApi.getPaymentMethods.mockReturnValue(new Promise(resolve => { resolveMethods = resolve; }));
      render(<FinancialOverviewModal {...defaultProps} />);

      expect(await screen.findByRole('tab', { name: 'Loans 1' })).toBeInTheDocument();
      expect(screen.getByText('Loading...')).toBeInTheDocument();
      expect(screen.queryByText('No credit cards')).not.toBeInTheDocument();

      resolveMethods([]);
      expect(await screen.findByTestId('financial-overview-summary')).toBeInTheDocument();
    });
  });

  describe('Mortgages', () => {
    const mortgage = {
      id: 7, name: 'House', loan_type: 'mortgage', currentBalance: 300000, currentRate: 4.5,
      start_date: '2020-01-01', is_paid_off: false, initial_balance: 400000,
      amortization_period: 25, term_length: 5, renewal_date: '2025-01-01',
      rate_type: 'fixed', payment_frequency: 'monthly', estimated_property_value: 500000
    };

    it('edits the property value and omits an unchanged renewal date', async () => {
      loanApi.getAllLoans.mockResolvedValue([mortgage]);
      loanApi.updateLoan.mockResolvedValue({});
      render(<FinancialOverviewModal {...defaultProps} initialTab="loans" />);

      fireEvent.click(await screen.findByRole('button', { name: 'More actions for House' }));
      fireEvent.click(screen.getByTitle('Edit House'));

      const propertyInput = screen.getByLabelText('Estimated Property Value');
      expect(propertyInput).toHaveValue(500000);
      expect(screen.getByLabelText(/Amortization Period/)).toBeDisabled();
      expect(screen.getByLabelText(/Renewal Date/)).not.toBeDisabled();

      fireEvent.change(propertyInput, { target: { value: '650000' } });
      fireEvent.click(screen.getByText('Update Loan'));

      await waitFor(() => expect(loanApi.updateLoan).toHaveBeenCalledTimes(1));
      const [id, data] = loanApi.updateLoan.mock.calls[0];
      expect(id).toBe(7);
      expect(data.estimated_property_value).toBe(650000);
      expect(data).not.toHaveProperty('renewal_date');
    });

    it('includes active mortgage property value in assets and net worth', async () => {
      loanApi.getAllLoans.mockResolvedValue([
        mortgage,
        { ...mortgage, id: 8, name: 'Old House', is_paid_off: true, currentBalance: 0, estimated_property_value: 999999 }
      ]);
      loanApi.getCurrentLoanDebtTotal.mockResolvedValue({ totalOutstandingDebt: 300000 });
      render(<FinancialOverviewModal {...defaultProps} />);

      // Assets: 25000 investments + 500000 property; liabilities: 300000
      await waitFor(() => {
        expect(screen.getByTestId('assets-value')).toHaveTextContent('$525000.00');
        expect(screen.getByTestId('net-worth-value')).toHaveTextContent('$225000.00');
      });
    });

    it('shows what assets and liabilities are made of under the header figures', async () => {
      loanApi.getAllLoans.mockResolvedValue([
        mortgage,
        { ...mockLoans[0], id: 9, name: 'Car Loan', currentBalance: 100000 },
        { ...mortgage, id: 8, name: 'Old House', is_paid_off: true, currentBalance: 0 }
      ]);
      render(<FinancialOverviewModal {...defaultProps} />);

      expect(await screen.findByRole('img', { name: 'Assets: Property 95%, Investments 5%' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Liabilities: House 75%, Car Loan 25%' })).toBeInTheDocument();
      expect(screen.getByTestId('composition-liabilities')).toHaveTextContent('House 75%Car Loan 25%');
    });

    it('shows no bar for a total made of a single part', async () => {
      render(<FinancialOverviewModal {...defaultProps} />);
      await screen.findByTestId('financial-overview-summary');
      expect(screen.queryByTestId('composition-assets')).not.toBeInTheDocument();
      expect(screen.queryByTestId('composition-liabilities')).not.toBeInTheDocument();
    });
  });

  describe('Card utilization', () => {
    it('shows how much of each active card\'s limit is used in the Payment Methods tab', async () => {
      paymentMethodApi.getPaymentMethods.mockResolvedValue([
        { id: 10, type: 'credit_card', display_name: 'Visa', is_active: true, current_balance: 4000, credit_limit: 5000 },
        { id: 11, type: 'credit_card', display_name: 'No Limit', is_active: true, current_balance: 100, credit_limit: null }
      ]);
      render(<FinancialOverviewModal {...defaultProps} initialTab="payment-methods" />);

      const meter = await screen.findByRole('img', { name: '80% of $5000.00 limit used' });
      expect(meter).toHaveClass('fo-meter-high');
      expect(screen.getAllByTestId('fo-meter')).toHaveLength(1);
    });
  });

  // Note: Credit Card Edit Flow (Req 1.4) is thoroughly tested in CreditCardDetailView.test.jsx
  // The unit tests verify that:
  // - Edit button calls onEdit with credit card data
  // - Edit button is disabled when onEdit prop is not provided
  // - The integration with PaymentMethodForm works correctly
});


