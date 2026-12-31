import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import LoanDetailView from './LoanDetailView';
import * as loanBalanceApi from '../../services/loanBalanceApi';
import * as loanPaymentApi from '../../services/loanPaymentApi';
import * as fixedExpenseApi from '../../services/fixedExpenseApi';
import * as plaidApi from '../../services/plaidApi';

vi.mock('../../services/loanApi', () => ({ updateLoan: vi.fn(), markPaidOff: vi.fn() }));
vi.mock('../../services/loanBalanceApi', () => ({
  getBalanceHistory: vi.fn(),
  createOrUpdateBalance: vi.fn(),
  deleteBalance: vi.fn()
}));
vi.mock('../../services/loanPaymentApi', () => ({
  getPayments: vi.fn(),
  deletePayment: vi.fn(),
  getCalculatedBalance: vi.fn(),
  getBalanceHistory: vi.fn().mockResolvedValue([])
}));
vi.mock('../../services/fixedExpenseApi', () => ({ getFixedExpensesByLoan: vi.fn() }));
vi.mock('../../services/plaidApi', () => ({
  getPlaidStatus: vi.fn(),
  getLoanDraws: vi.fn(),
  unlinkLoanBalance: vi.fn(),
  PLAID_SETTINGS_CHANGED_EVENT: 'plaidSettingsChanged'
}));

// Poplar HELOC, production 2026-12-11: typed balances, and the Oct 6 draw that explains the November entry's jump
const heloc = { id: 33, name: 'Poplar HELOC', initial_balance: 0, start_date: '2026-01-01', loan_type: 'line_of_credit', is_paid_off: false, currentBalance: 9225, currentRate: 5.2, fixed_interest_rate: null, notes: null };
const history = [
  { id: 4, loan_id: 33, year: 2026, month: 12, remaining_balance: 9225, rate: 5.2, balanceChange: 650, rateChange: 0 },
  { id: 3, loan_id: 33, year: 2026, month: 11, remaining_balance: 8575, rate: 5.2, balanceChange: 4000, rateChange: 0 },
  { id: 2, loan_id: 33, year: 2026, month: 10, remaining_balance: 4575, rate: 4.95, balanceChange: 275, rateChange: null }
];
const draw = { loanBalanceId: 3, transactionId: 318, date: '2026-10-06', amount: 4000, name: 'Poplar Canada Len - Direct deposit' };

const renderLoan = (loan = heloc) => render(<LoanDetailView loan={loan} isOpen={true} onClose={vi.fn()} onUpdate={vi.fn()} />);

describe('LoanDetailView: a line of credit\'s draws from the bank (spec 3.10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loanBalanceApi.getBalanceHistory.mockResolvedValue(history);
    loanPaymentApi.getPayments.mockResolvedValue([]);
    loanPaymentApi.getCalculatedBalance.mockResolvedValue({ currentBalance: 9225 });
    fixedExpenseApi.getFixedExpensesByLoan.mockResolvedValue([]);
    plaidApi.getPlaidStatus.mockResolvedValue({ enabled: true });
    plaidApi.getLoanDraws.mockResolvedValue({ draws: [draw] });
  });

  it('shows the draw beside the entry it explains, and nowhere else', async () => {
    renderLoan();

    const indicator = await screen.findByTestId('loan-draws');
    expect(plaidApi.getLoanDraws).toHaveBeenCalledWith(33, expect.any(Object));
    expect(indicator).toHaveTextContent('Draws $4,000.00');
    // November's row (the entry whose balance change the draw explains) is the only one that has it
    expect(screen.getAllByTestId('loan-draws')).toHaveLength(1);
    expect(indicator.closest('tr')).toHaveTextContent('November 2026');
    expect(within(indicator).getByRole('img')).toHaveClass('confirmed');
  });

  it('Unlink returns the deposit to the Inbox, reloads the draws and leaves the typed balances alone', async () => {
    plaidApi.unlinkLoanBalance.mockResolvedValue({});
    // The first load has the draw; the reload after unlinking finds none
    plaidApi.getLoanDraws.mockReset();
    plaidApi.getLoanDraws.mockResolvedValueOnce({ draws: [draw] }).mockResolvedValue({ draws: [] });
    renderLoan();
    fireEvent.click(await screen.findByRole('button', { name: /Unlink the \$4,000\.00 draw of/ }));

    await waitFor(() => expect(plaidApi.unlinkLoanBalance).toHaveBeenCalledWith(318));
    await waitFor(() => expect(screen.queryByTestId('loan-draws')).not.toBeInTheDocument());
    expect(plaidApi.getLoanDraws).toHaveBeenCalledTimes(2);
    expect(loanBalanceApi.deleteBalance).not.toHaveBeenCalled();
    expect(loanBalanceApi.createOrUpdateBalance).not.toHaveBeenCalled();
  });

  it('shows the error and keeps the draw when unlinking fails', async () => {
    plaidApi.unlinkLoanBalance.mockRejectedValue(new Error('This bank transaction is not linked to a loan balance'));
    renderLoan();
    fireEvent.click(await screen.findByRole('button', { name: /Unlink the \$4,000\.00 draw of/ }));

    expect(await screen.findByText(/not linked to a loan balance/)).toBeInTheDocument();
    expect(screen.getByTestId('loan-draws')).toBeInTheDocument();
  });

  it('asks Plaid for nothing on a loan that is not a line of credit', async () => {
    renderLoan({ ...heloc, id: 14, name: 'Grove Homes', loan_type: 'loan' });

    await waitFor(() => expect(loanPaymentApi.getPayments).toHaveBeenCalled());
    expect(plaidApi.getPlaidStatus).not.toHaveBeenCalled();
    expect(plaidApi.getLoanDraws).not.toHaveBeenCalled();
    expect(screen.queryByTestId('loan-draws')).not.toBeInTheDocument();
  });
});
