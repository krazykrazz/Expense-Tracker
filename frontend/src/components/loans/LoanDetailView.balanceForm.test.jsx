import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import LoanDetailView from './LoanDetailView';
import * as loanApi from '../../services/loanApi';
import * as loanBalanceApi from '../../services/loanBalanceApi';
import * as loanPaymentApi from '../../services/loanPaymentApi';
import * as fixedExpenseApi from '../../services/fixedExpenseApi';

// Mock the APIs
vi.mock('../../services/loanApi', () => ({
  updateLoan: vi.fn(),
  markPaidOff: vi.fn()
}));

vi.mock('../../services/loanBalanceApi', () => ({
  getBalanceHistory: vi.fn(),
  createOrUpdateBalance: vi.fn(),
  updateBalance: vi.fn(),
  deleteBalance: vi.fn()
}));

vi.mock('../../services/loanPaymentApi', () => ({
  getPayments: vi.fn(),
  deletePayment: vi.fn(),
  getCalculatedBalance: vi.fn(),
  getBalanceHistory: vi.fn().mockResolvedValue([])
}));

vi.mock('../../services/fixedExpenseApi', () => ({
  getFixedExpensesByLoan: vi.fn()
}));

describe('LoanDetailView Balance Entry Form - Fixed Interest Rate', () => {
  const mockOnClose = vi.fn();
  const mockOnUpdate = vi.fn();

  // Loan with fixed interest rate - use line_of_credit to test balance history
  // (Balance history is only shown for lines of credit after payment tracking was added)
  const fixedRateLoan = {
    id: 1,
    name: 'Car Loan',
    initial_balance: 20000,
    start_date: '2023-01-15',
    loan_type: 'line_of_credit',
    is_paid_off: false,
    currentBalance: 15000,
    currentRate: 5.5,
    fixed_interest_rate: 5.5,
    notes: 'Test note'
  };

  // Loan without fixed interest rate (variable rate) - use line_of_credit
  const variableRateLoan = {
    id: 2,
    name: 'Personal Loan',
    initial_balance: 10000,
    start_date: '2023-06-01',
    loan_type: 'line_of_credit',
    is_paid_off: false,
    currentBalance: 8000,
    currentRate: 6.0,
    fixed_interest_rate: null,
    notes: null
  };

  const mockBalanceHistory = [
    {
      id: 1,
      loan_id: 1,
      year: 2024,
      month: 1,
      remaining_balance: 15000,
      rate: 5.5,
      balanceChange: -500,
      rateChange: 0
    }
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    loanBalanceApi.getBalanceHistory.mockResolvedValue(mockBalanceHistory);
    loanBalanceApi.createOrUpdateBalance.mockResolvedValue({ id: 2 });
    loanBalanceApi.updateBalance.mockResolvedValue({ id: 1 });
    loanPaymentApi.getPayments.mockResolvedValue([]);
    loanPaymentApi.getCalculatedBalance.mockResolvedValue({ currentBalance: 15000 });
    fixedExpenseApi.getFixedExpensesByLoan.mockResolvedValue([]);
  });

  // Helper to find input by label text within the form
  const findInputByLabel = (container, labelText) => {
    const labels = container.querySelectorAll('label');
    for (const label of labels) {
      if (label.textContent.includes(labelText)) {
        const inputGroup = label.closest('.balance-input-group');
        if (inputGroup) {
          return inputGroup.querySelector('input');
        }
      }
    }
    return null;
  };

  describe('Conditional Rendering of Rate Input', () => {
    it('hides rate input when loan has fixed_interest_rate', async () => {
      render(
        <LoanDetailView
          loan={fixedRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Rate input should NOT be visible
      expect(screen.queryByText('Interest Rate (%) *')).not.toBeInTheDocument();
      
      // Balance input should still be visible
      expect(screen.getByText('Remaining Balance *')).toBeInTheDocument();
    });

    it('shows rate input when loan does not have fixed_interest_rate', async () => {
      render(
        <LoanDetailView
          loan={variableRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Rate input should be visible
      expect(screen.getByText('Interest Rate (%) *')).toBeInTheDocument();
      
      // Balance input should also be visible
      expect(screen.getByText('Remaining Balance *')).toBeInTheDocument();
    });
  });

  it('keeps raw payments available when a derived balance request fails', async () => {
    loanPaymentApi.getPayments.mockResolvedValue([{
      id: 88,
      payment_date: '2024-02-01',
      amount: null,
      hasNonFinitePaymentAmount: true,
      notes: 'Synthetic legacy payment'
    }]);
    loanPaymentApi.getCalculatedBalance.mockRejectedValue(new Error('Invalid legacy payment amount'));

    render(
      <LoanDetailView
        loan={{ ...fixedRateLoan, loan_type: 'loan' }}
        isOpen={true}
        onClose={mockOnClose}
        onUpdate={mockOnUpdate}
      />
    );

    expect(await screen.findByText('Synthetic legacy payment')).toBeInTheDocument();
    expect(screen.getByText('Invalid amount')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete payment from/ })).toBeEnabled();
    expect(await screen.findByText('Invalid legacy payment amount')).toBeInTheDocument();
  });

  it('keeps payment totals and marks balances unavailable when calculation fails', async () => {
    loanPaymentApi.getPayments.mockResolvedValue([{
      id: 89,
      payment_date: '2024-02-01',
      amount: 250,
      notes: 'Synthetic valid payment'
    }]);
    loanPaymentApi.getCalculatedBalance.mockRejectedValue(new Error('Balance calculation unavailable'));

    const { container } = render(
      <LoanDetailView
        loan={{ ...fixedRateLoan, loan_type: 'loan' }}
        isOpen={true}
        onClose={mockOnClose}
        onUpdate={mockOnUpdate}
      />
    );

    expect(await screen.findByText('Synthetic valid payment')).toBeInTheDocument();
    expect(await screen.findByText('Balance calculation unavailable')).toBeInTheDocument();
    expect(container.querySelector('.loan-payment-summary')).toHaveTextContent('$250.00');
    expect(container.querySelector('.loan-payment-summary')).toHaveTextContent('—');
    expect(container.querySelector('.loan-payment-history-summary')).toHaveTextContent('$250.00');
    expect(container.querySelector('.loan-payment-history-summary')).toHaveTextContent('—');
    expect(container.querySelector('.loan-balance-chart')).not.toBeInTheDocument();
    expect(container.querySelector('.loan-progress-section')).toHaveTextContent('Paydown Progress: 1.3%');
  });

  it('clears the previous loan totals before a switched loan fails derived requests', async () => {
    loanPaymentApi.getPayments
      .mockResolvedValueOnce([{
        id: 90,
        payment_date: '2024-02-01',
        amount: 250,
        notes: 'Synthetic previous loan payment'
      }])
      .mockResolvedValueOnce([{
        id: 91,
        payment_date: '2024-03-01',
        amount: null,
        hasNonFinitePaymentAmount: true,
        notes: 'Synthetic invalid current loan payment'
      }]);
    loanPaymentApi.getCalculatedBalance
      .mockResolvedValueOnce({ currentBalance: 19750, totalPayments: 250, paymentCount: 1 })
      .mockRejectedValueOnce(new Error('Invalid legacy payment amount'));
    const firstLoan = { ...fixedRateLoan, loan_type: 'loan' };
    const secondLoan = { ...variableRateLoan, loan_type: 'loan' };
    const { container, rerender } = render(
      <LoanDetailView loan={firstLoan} isOpen={true} onClose={mockOnClose} onUpdate={mockOnUpdate} />
    );

    expect(await screen.findByText('Synthetic previous loan payment')).toBeInTheDocument();
    expect(container.querySelector('.loan-payment-history-summary')).toHaveTextContent('$250.00');

    rerender(
      <LoanDetailView loan={secondLoan} isOpen={true} onClose={mockOnClose} onUpdate={mockOnUpdate} />
    );

    expect(await screen.findByText('Synthetic invalid current loan payment')).toBeInTheDocument();
    await waitFor(() => {
      const summary = container.querySelector('.loan-payment-history-summary');
      expect(summary).toHaveTextContent('—');
      expect(summary).not.toHaveTextContent('$250.00');
    });
    expect(screen.queryByText('Synthetic previous loan payment')).not.toBeInTheDocument();
  });

  describe('Fixed Rate Indicator Display', () => {
    it('displays fixed rate indicator when loan has fixed_interest_rate', async () => {
      const { container } = render(
        <LoanDetailView
          loan={fixedRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fixed rate indicator should be visible - check for the badge specifically
      const fixedRateBadge = container.querySelector('.fixed-rate-badge');
      expect(fixedRateBadge).toBeInTheDocument();
      expect(fixedRateBadge.textContent).toContain('Fixed Rate:');
      expect(fixedRateBadge.textContent).toContain('5.5');
      expect(screen.getByText(/Interest rate will be automatically applied/)).toBeInTheDocument();
    });

    it('does not display fixed rate indicator when loan has no fixed_interest_rate', async () => {
      const { container } = render(
        <LoanDetailView
          loan={variableRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fixed rate indicator should NOT be visible
      const fixedRateBadge = container.querySelector('.fixed-rate-badge');
      expect(fixedRateBadge).not.toBeInTheDocument();
      expect(screen.queryByText(/Interest rate will be automatically applied/)).not.toBeInTheDocument();
    });
  });

  describe('Balance Entry Submission', () => {
    it('updates an existing balance entry through its ID', async () => {
      const { container } = render(
        <LoanDetailView
          loan={fixedRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      fireEvent.click(container.querySelector('.balance-edit-button'));
      const [balanceInput, rateInput] = container.querySelectorAll('tbody input');
      fireEvent.change(balanceInput, { target: { value: '15000' } });
      fireEvent.change(rateInput, { target: { value: '5.5' } });
      fireEvent.click(container.querySelector('.balance-save-button'));

      await waitFor(() => {
        expect(loanBalanceApi.updateBalance).toHaveBeenCalledWith(1, expect.objectContaining({
          loan_id: 1,
          remaining_balance: 15000,
          rate: 5.5
        }));
      });
      expect(loanBalanceApi.createOrUpdateBalance).not.toHaveBeenCalled();
    });

    it('submits balance entry without rate for fixed rate loan', async () => {
      const { container } = render(
        <LoanDetailView
          loan={fixedRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fill in balance (rate should not be required)
      const balanceInput = findInputByLabel(container, 'Remaining Balance');
      fireEvent.change(balanceInput, { target: { value: '14500' } });

      // Submit the form - use the button specifically
      const submitButton = container.querySelector('.balance-form-submit-button');
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(loanBalanceApi.createOrUpdateBalance).toHaveBeenCalledWith(
          expect.objectContaining({
            loan_id: 1,
            remaining_balance: 14500
          })
        );
      });

      // Verify rate was NOT included in the call
      const callArgs = loanBalanceApi.createOrUpdateBalance.mock.calls[0][0];
      expect(callArgs).not.toHaveProperty('rate');
    });

    it('uses the configured fixed rate when overwriting an existing month entry', async () => {
      const now = new Date();
      const existingEntry = {
        ...mockBalanceHistory[0],
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        rate: 5.5
      };
      loanBalanceApi.getBalanceHistory.mockResolvedValue([existingEntry]);
      const loanWithUpdatedRate = { ...fixedRateLoan, fixed_interest_rate: 6.25 };
      const { container } = render(
        <LoanDetailView
          loan={loanWithUpdatedRate}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('+ Add Balance Entry'));
      fireEvent.change(findInputByLabel(container, 'Remaining Balance'), { target: { value: '14500' } });
      fireEvent.click(container.querySelector('.balance-form-submit-button'));

      await waitFor(() => {
        expect(loanBalanceApi.updateBalance).toHaveBeenCalledWith(
          existingEntry.id,
          expect.objectContaining({
            loan_id: fixedRateLoan.id,
            remaining_balance: 14500,
            rate: 6.25
          })
        );
      });
      expect(loanBalanceApi.createOrUpdateBalance).not.toHaveBeenCalled();
    });

    it('submits balance entry with rate for variable rate loan', async () => {
      const { container } = render(
        <LoanDetailView
          loan={variableRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fill in balance and rate
      const balanceInput = findInputByLabel(container, 'Remaining Balance');
      fireEvent.change(balanceInput, { target: { value: '7500' } });

      const rateInput = findInputByLabel(container, 'Interest Rate');
      fireEvent.change(rateInput, { target: { value: '6.25' } });

      // Submit the form - use the button specifically
      const submitButton = container.querySelector('.balance-form-submit-button');
      fireEvent.click(submitButton);

      await waitFor(() => {
        expect(loanBalanceApi.createOrUpdateBalance).toHaveBeenCalledWith(
          expect.objectContaining({
            loan_id: 2,
            remaining_balance: 7500,
            rate: 6.25
          })
        );
      });
    });

    it('shows validation error for missing rate on variable rate loan', async () => {
      const { container } = render(
        <LoanDetailView
          loan={variableRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fill in balance only (no rate)
      const balanceInput = findInputByLabel(container, 'Remaining Balance');
      fireEvent.change(balanceInput, { target: { value: '7500' } });

      // Submit the form without rate - use the button specifically
      const submitButton = container.querySelector('.balance-form-submit-button');
      fireEvent.click(submitButton);

      // Should show validation error
      await waitFor(() => {
        expect(screen.getByText(/Please fix the validation errors/)).toBeInTheDocument();
      });

      // API should not have been called
      expect(loanBalanceApi.createOrUpdateBalance).not.toHaveBeenCalled();
    });

    it('does not require rate validation for fixed rate loan', async () => {
      const { container } = render(
        <LoanDetailView
          loan={fixedRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fill in balance only (rate field is hidden for fixed rate loans)
      const balanceInput = findInputByLabel(container, 'Remaining Balance');
      fireEvent.change(balanceInput, { target: { value: '14500' } });

      // Submit the form - use the button specifically
      const submitButton = container.querySelector('.balance-form-submit-button');
      fireEvent.click(submitButton);

      // Should succeed without validation error for rate
      await waitFor(() => {
        expect(loanBalanceApi.createOrUpdateBalance).toHaveBeenCalled();
      });
    });
  });

  describe('Edge Cases', () => {
    it('handles loan with fixed_interest_rate of 0', async () => {
      const zeroRateLoan = {
        ...fixedRateLoan,
        fixed_interest_rate: 0,
        currentRate: 0,
        loan_type: 'line_of_credit'
      };

      render(
        <LoanDetailView
          loan={zeroRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Fixed rate indicator should show 0%
      expect(screen.getByText(/Fixed Rate:/)).toBeInTheDocument();
      
      // Rate input should be hidden
      expect(screen.queryByText('Interest Rate (%) *')).not.toBeInTheDocument();
    });

    it('handles loan with undefined fixed_interest_rate as variable rate', async () => {
      const undefinedRateLoan = {
        ...variableRateLoan,
        fixed_interest_rate: undefined,
        loan_type: 'line_of_credit'
      };

      render(
        <LoanDetailView
          loan={undefinedRateLoan}
          isOpen={true}
          onClose={mockOnClose}
          onUpdate={mockOnUpdate}
        />
      );

      await waitFor(() => {
        expect(screen.getByText('Balance History')).toBeInTheDocument();
      });

      // Click Add Balance Entry button
      fireEvent.click(screen.getByText('+ Add Balance Entry'));

      // Rate input should be visible (treated as variable rate)
      expect(screen.getByText('Interest Rate (%) *')).toBeInTheDocument();
      
      // Fixed rate indicator should NOT be visible
      expect(screen.queryByText(/Fixed Rate:/)).not.toBeInTheDocument();
    });
  });

  it('shows corrupt legacy balances as invalid and allows editing the row', async () => {
    loanBalanceApi.getBalanceHistory.mockResolvedValue([{
      ...mockBalanceHistory[0],
      remaining_balance: null,
      balanceChange: null,
      hasNonFiniteBalance: true
    }]);

    render(
      <LoanDetailView
        loan={fixedRateLoan}
        isOpen={true}
        onClose={mockOnClose}
        onUpdate={mockOnUpdate}
      />
    );

    expect(await screen.findByText('Invalid amount')).toBeInTheDocument();
    expect(screen.getByTitle('Delete')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Edit'));
    await waitFor(() => {
      const inputs = screen.getByText('January 2024').closest('tr').querySelectorAll('input');
      expect(inputs[0].value).toBe('');
    });
  });
});
