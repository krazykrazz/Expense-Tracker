import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import LoanDetailView from './LoanDetailView';
import * as loanPaymentApi from '../../services/loanPaymentApi';

vi.mock('../../services/loanApi', () => ({ updateLoan: vi.fn(), markPaidOff: vi.fn() }));
vi.mock('../../services/loanBalanceApi', () => ({ getBalanceHistory: vi.fn().mockResolvedValue([]) }));
vi.mock('../../services/loanPaymentApi', () => ({
  getPayments: vi.fn(),
  getCalculatedBalance: vi.fn(),
  getBalanceHistory: vi.fn().mockResolvedValue([])
}));
vi.mock('../../services/fixedExpenseApi', () => ({ getFixedExpensesByLoan: vi.fn().mockResolvedValue([]) }));

const loan = {
  id: 1, name: 'Car Loan', loan_type: 'loan', initial_balance: 20000, start_date: '2023-01-15',
  currentBalance: 15000, currentRate: 5.5, is_paid_off: false
};

describe('LoanDetailView live refresh', () => {
  it('keeps payments and totals together when a background reload only partly succeeds', async () => {
    loanPaymentApi.getPayments.mockResolvedValue([]);
    loanPaymentApi.getCalculatedBalance.mockResolvedValue({ currentBalance: 15000, totalPayments: 0, paymentCount: 0 });
    const { rerender } = render(<LoanDetailView loan={loan} isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(loanPaymentApi.getBalanceHistory).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(/Loading payment/i)).not.toBeInTheDocument());

    loanPaymentApi.getPayments.mockResolvedValue([{ id: 7, amount: 123.45, payment_date: '2024-02-01' }]);
    loanPaymentApi.getCalculatedBalance.mockRejectedValueOnce(new Error('offline'));
    rerender(<LoanDetailView loan={{ ...loan }} isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(loanPaymentApi.getBalanceHistory).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/123\.45/)).not.toBeInTheDocument();

    rerender(<LoanDetailView loan={{ ...loan }} isOpen onClose={vi.fn()} />);
    expect((await screen.findAllByText(/123\.45/)).length).toBeGreaterThan(0);
  });
});
