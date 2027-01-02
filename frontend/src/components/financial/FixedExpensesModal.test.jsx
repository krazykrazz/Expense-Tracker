import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, act } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import { connectDataSync } from '../../test-utils/dataSync';
import FixedExpensesModal from './FixedExpensesModal';
import * as fixedExpenseApi from '../../services/fixedExpenseApi';
import * as paymentMethodApi from '../../services/paymentMethodApi';
import * as loanApi from '../../services/loanApi';
import { savePlannedSavingsFromPreviousMonth } from '../../services/budgetApi';

vi.mock('../../services/budgetApi', () => ({
  savePlannedSavingsFromPreviousMonth: vi.fn()
}));

// Mock the fixed expense API
vi.mock('../../services/fixedExpenseApi', () => ({
  getMonthlyFixedExpenses: vi.fn(),
  createFixedExpense: vi.fn(),
  updateFixedExpense: vi.fn(),
  deleteFixedExpense: vi.fn(),
  carryForwardFixedExpenses: vi.fn()
}));

// Mock the payment method API
vi.mock('../../services/paymentMethodApi', () => ({
  getActivePaymentMethods: vi.fn(),
  getPaymentMethod: vi.fn()
}));

// Mock the loan API
vi.mock('../../services/loanApi', () => ({
  getAllLoans: vi.fn()
}));

// Mock payment methods data
const mockPaymentMethods = [
  { id: 1, type: 'cash', display_name: 'Cash', is_active: true },
  { id: 2, type: 'debit', display_name: 'Debit', is_active: true },
  { id: 3, type: 'cheque', display_name: 'Cheque', is_active: true },
  { id: 4, type: 'credit_card', display_name: 'CIBC MC', full_name: 'CIBC Mastercard', is_active: true },
  { id: 5, type: 'credit_card', display_name: 'RBC VISA', full_name: 'RBC VISA', is_active: true }
];

// Mock loans data
const mockLoans = [
  { id: 1, name: 'Car Loan', loan_type: 'loan', is_paid_off: false },
  { id: 2, name: 'Home Mortgage', loan_type: 'mortgage', is_paid_off: false },
  { id: 3, name: 'Line of Credit', loan_type: 'line_of_credit', is_paid_off: false },
  { id: 4, name: 'Old Loan', loan_type: 'loan', is_paid_off: true }
];

describe('FixedExpensesModal', () => {
  const mockOnClose = vi.fn();
  const mockOnUpdate = vi.fn();
  
  const defaultProps = {
    isOpen: true,
    onClose: mockOnClose,
    year: 2024,
    month: 12,
    onUpdate: mockOnUpdate
  };

  const mockFixedExpenses = {
    items: [
      { id: 1, name: 'Rent', amount: 1500, category: 'Housing', payment_type: 'Debit' },
      { id: 2, name: 'Internet', amount: 80, category: 'Utilities', payment_type: 'VISA' }
    ],
    total: 1580
  };

  beforeEach(() => {
    vi.clearAllMocks();
    fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue(mockFixedExpenses);
    paymentMethodApi.getActivePaymentMethods.mockResolvedValue(mockPaymentMethods);
    paymentMethodApi.getPaymentMethod.mockResolvedValue(null);
    loanApi.getAllLoans.mockResolvedValue(mockLoans);
    savePlannedSavingsFromPreviousMonth.mockResolvedValue(null);
  });

  describe('Live refresh', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('shows a fixed expense added elsewhere', async () => {
      const remoteChange = connectDataSync();
      render(<FixedExpensesModal {...defaultProps} />);
      await screen.findByText('Rent');

      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue({
        items: [...mockFixedExpenses.items, { id: 3, name: 'Water', amount: 40, category: 'Utilities', payment_type: 'Debit' }],
        total: 1620
      });
      await remoteChange('fixed_expense');

      expect(await screen.findByText('Water')).toBeInTheDocument();
    });

    describe('of payment methods', () => {
      const openEditForm = async (client) => {
        render(<FixedExpensesModal {...defaultProps} />, { client });
        await screen.findByText('Rent');
        fireEvent.click(screen.getAllByTitle('Edit')[0]);
        return screen.findByDisplayValue('Debit');
      };

      it('offers a method added elsewhere without touching an edit in progress', async () => {
        const remoteChange = connectDataSync();
        const select = await openEditForm(remoteChange.client);
        fireEvent.change(screen.getByDisplayValue('Rent'), { target: { value: 'Rent and parking' } });
        fireEvent.change(select, { target: { value: 'Cheque' } });
        expect(paymentMethodApi.getActivePaymentMethods).toHaveBeenCalledTimes(1);

        paymentMethodApi.getActivePaymentMethods.mockResolvedValue([...mockPaymentMethods, { id: 6, type: 'debit', display_name: 'Joint Debit', is_active: true }]);
        await remoteChange('payment_method');

        expect(await screen.findByRole('option', { name: 'Joint Debit' })).toBeInTheDocument();
        expect(select).toHaveValue('Cheque');
        expect(screen.getByDisplayValue('Rent and parking')).toBeInTheDocument();
        expect(paymentMethodApi.getActivePaymentMethods).toHaveBeenCalledTimes(2);
      });

      it('still shows the method chosen for a new expense after it is deactivated elsewhere', async () => {
        const remoteChange = connectDataSync();
        const { container } = render(<FixedExpensesModal {...defaultProps} />, { client: remoteChange.client });
        await screen.findByText('Rent');
        fireEvent.click(screen.getByRole('button', { name: /add .*expense/i }));
        const select = await waitFor(() => {
          const option = screen.getByRole('option', { name: 'Cheque' });
          return option.closest('select');
        });
        fireEvent.change(select, { target: { value: 'Cheque' } });

        paymentMethodApi.getActivePaymentMethods.mockResolvedValue(mockPaymentMethods.filter((m) => m.display_name !== 'Cheque'));
        await remoteChange('payment_method');

        expect(container.ownerDocument.body).toContainElement(select);
        await waitFor(() => expect(select).toHaveDisplayValue('Cheque (inactive)'));
      });

      it('keeps the loaded methods when a background reload fails', async () => {
        const remoteChange = connectDataSync();
        const select = await openEditForm(remoteChange.client);

        paymentMethodApi.getActivePaymentMethods.mockRejectedValue(new Error('offline'));
        await remoteChange('payment_method');

        expect(select).toHaveValue('Debit');
        expect(screen.getByRole('option', { name: 'Cheque' })).toBeInTheDocument();
      });
    });

    it('looks up a method used by an expense that is no longer active', async () => {
      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue({
        items: [{ ...mockFixedExpenses.items[0], payment_method_id: 9, payment_type: 'Old Debit' }], total: 1500
      });
      paymentMethodApi.getPaymentMethod.mockResolvedValue({ id: 9, type: 'debit', display_name: 'Old Debit', is_active: false });
      render(<FixedExpensesModal {...defaultProps} />);

      expect(await screen.findByTitle(/inactive/i)).toBeInTheDocument();
      expect(paymentMethodApi.getPaymentMethod).toHaveBeenCalledTimes(1);
      expect(paymentMethodApi.getPaymentMethod).toHaveBeenCalledWith(9, expect.anything());
    });
    it('does not let a background reload started before a delete bring the expense back', async () => {
      const remoteChange = connectDataSync();
      fixedExpenseApi.deleteFixedExpense.mockResolvedValue(undefined);
      render(<FixedExpensesModal {...defaultProps} />);
      await screen.findByText('Internet');

      let answerStaleRequest;
      fixedExpenseApi.getMonthlyFixedExpenses.mockReturnValueOnce(new Promise((resolve) => { answerStaleRequest = resolve; }));
      await remoteChange('fixed_expense');
      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue({ items: [mockFixedExpenses.items[0]], total: 1500 });

      fireEvent.click(screen.getAllByTitle('Delete')[1]);
      fireEvent.click(await screen.findByRole('button', { name: /^(delete|confirm)$/i }));
      await waitFor(() => expect(screen.queryByText('Internet')).not.toBeInTheDocument());
      await act(async () => { answerStaleRequest(mockFixedExpenses); });

      expect(screen.queryByText('Internet')).not.toBeInTheDocument();
    });

    it('keeps an expense added elsewhere when a delete is confirmed and the reload after it fails', async () => {
      const remoteChange = connectDataSync();
      fixedExpenseApi.deleteFixedExpense.mockResolvedValue(undefined);
      render(<FixedExpensesModal {...defaultProps} />);
      await screen.findByText('Internet');

      // The confirmation is already open when the other tab's expense arrives
      fireEvent.click(screen.getAllByTitle('Delete')[1]);
      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValueOnce({
        items: [...mockFixedExpenses.items, { id: 3, name: 'Water', amount: 40, category: 'Utilities', payment_type: 'Debit' }],
        total: 1620
      });
      await remoteChange('fixed_expense');
      await screen.findByText('Water');

      fixedExpenseApi.getMonthlyFixedExpenses.mockRejectedValue(new Error('offline'));
      fireEvent.click(screen.getByRole('button', { name: /^(delete|confirm)$/i }));
      await waitFor(() => expect(screen.queryByText('Internet')).not.toBeInTheDocument());

      expect(screen.getByText('Water')).toBeInTheDocument();
    });
  });

  describe('Rendering', () => {
    it('renders nothing when isOpen is false', () => {
      const { container } = render(
        <FixedExpensesModal {...defaultProps} isOpen={false} />
      );
      expect(container.firstChild).toBeNull();
    });

    it('renders modal with correct title', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText(/Manage Fixed Expenses - December 2024/)).toBeInTheDocument();
      });
    });

    it('displays loading state initially', () => {
      render(<FixedExpensesModal {...defaultProps} />);
      expect(screen.getByText('Loading fixed expenses...')).toBeInTheDocument();
    });

    it('displays fixed expenses after loading', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
        expect(screen.getByText('Internet')).toBeInTheDocument();
      });
    });

    it('displays total fixed expenses', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('$1580.00')).toBeInTheDocument();
      });
    });

    it('colours the payment pill of fixed expenses confirmed by a bank transaction, and keeps it after editing', async () => {
      const bankConfirmation = { landedDate: '2024-12-03', amount: 1500, plannedAmount: 1500, name: 'RENT PMT', expectedDate: '2024-12-01', daysFromDue: 2 };
      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue({
        items: [{ ...mockFixedExpenses.items[0], payment_due_day: 1, bankConfirmation }, { ...mockFixedExpenses.items[1], bankConfirmation: null }],
        total: 1580
      });
      fixedExpenseApi.updateFixedExpense.mockResolvedValue({ ...mockFixedExpenses.items[0], name: 'Rent (apt)', payment_due_day: 1 });

      render(<FixedExpensesModal {...defaultProps} />);

      const pill = await screen.findByTestId('bank-method-pill');
      expect(pill).toHaveClass('fixed-expense-payment', 'bank-pill-confirmed');
      expect(pill.getAttribute('title')).toContain('landed Dec 3, 2024 (2 days after the due date)');
      expect(pill).toHaveTextContent('(confirmed by bank)');
      expect(screen.getAllByTestId('bank-method-pill')).toHaveLength(1);

      fireEvent.click(screen.getAllByTitle('Edit')[0]);
      fireEvent.change(screen.getByDisplayValue('Rent'), { target: { value: 'Rent (apt)' } });
      // The list reloads after a save, so the server now answers with the new name
      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue({
        items: [{ ...mockFixedExpenses.items[0], name: 'Rent (apt)', payment_due_day: 1, bankConfirmation }, { ...mockFixedExpenses.items[1], bankConfirmation: null }],
        total: 1580
      });
      fireEvent.click(screen.getByRole('button', { name: '✓' }));

      await waitFor(() => expect(screen.getByText('Rent (apt)')).toBeInTheDocument());
      expect(screen.getByTestId('bank-method-pill')).toHaveClass('bank-pill-confirmed');
    });
  });

  describe('Add Fixed Expense', () => {
    it('shows add form when button is clicked', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('+ Add Fixed Expense')).toBeInTheDocument();
      });
      
      fireEvent.click(screen.getByText('+ Add Fixed Expense'));
      
      expect(screen.getByPlaceholderText('Fixed expense name (e.g., Rent)')).toBeInTheDocument();
    });

    it('creates fixed expense when form is submitted', async () => {
      fixedExpenseApi.createFixedExpense.mockResolvedValue({
        id: 3, name: 'Phone', amount: 50, category: 'Utilities', payment_type: 'Debit'
      });
      
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        fireEvent.click(screen.getByText('+ Add Fixed Expense'));
      });
      
      fireEvent.change(screen.getByPlaceholderText('Fixed expense name (e.g., Rent)'), {
        target: { value: 'Phone' }
      });
      
      // Select category
      const categorySelect = screen.getAllByRole('combobox')[0];
      fireEvent.change(categorySelect, { target: { value: 'Utilities' } });
      
      // Select payment type
      const paymentSelect = screen.getAllByRole('combobox')[1];
      fireEvent.change(paymentSelect, { target: { value: 'Debit' } });
      
      fireEvent.change(screen.getByPlaceholderText('0.00'), {
        target: { value: '50' }
      });
      
      fireEvent.click(screen.getByText('Add'));
      
      await waitFor(() => {
        expect(fixedExpenseApi.createFixedExpense).toHaveBeenCalled();
      });
    });

    it('shows validation error for empty name', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        fireEvent.click(screen.getByText('+ Add Fixed Expense'));
      });
      
      fireEvent.click(screen.getByText('Add'));
      
      await waitFor(() => {
        expect(screen.getByText(/Please fix the validation errors/)).toBeInTheDocument();
      });
    });
  });

  describe('Edit Fixed Expense', () => {
    it('shows edit form when edit button is clicked', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
      });
      
      const editButtons = screen.getAllByTitle('Edit');
      fireEvent.click(editButtons[0]);
      
      expect(screen.getByDisplayValue('Rent')).toBeInTheDocument();
      expect(screen.getByDisplayValue('1500')).toBeInTheDocument();
    });

    it('updates fixed expense when save is clicked', async () => {
      fixedExpenseApi.updateFixedExpense.mockResolvedValue({
        id: 1, name: 'Rent Updated', amount: 1600, category: 'Housing', payment_type: 'Debit'
      });
      
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
      });
      
      const editButtons = screen.getAllByTitle('Edit');
      fireEvent.click(editButtons[0]);
      
      fireEvent.change(screen.getByDisplayValue('Rent'), {
        target: { value: 'Rent Updated' }
      });
      
      fireEvent.click(screen.getByText('✓'));
      
      await waitFor(() => {
        expect(fixedExpenseApi.updateFixedExpense).toHaveBeenCalled();
      });
    });

    it('cancels edit when cancel button is clicked', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
      });
      
      const editButtons = screen.getAllByTitle('Edit');
      fireEvent.click(editButtons[0]);
      
      // Find the cancel button in the edit form (not the modal close button)
      const cancelButtons = screen.getAllByText('✕');
      // The last one should be the edit cancel button
      fireEvent.click(cancelButtons[cancelButtons.length - 1]);
      
      // Should show the display view again
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
      });
    });
  });

  describe('Delete Fixed Expense', () => {
    it('deletes fixed expense when confirmed', async () => {
      fixedExpenseApi.deleteFixedExpense.mockResolvedValue({});
      
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
      });
      
      const deleteButtons = screen.getAllByTitle('Delete');
      fireEvent.click(deleteButtons[0]);

      // Confirm via styled dialog
      await waitFor(() => {
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Delete'));
      
      await waitFor(() => {
        expect(fixedExpenseApi.deleteFixedExpense).toHaveBeenCalledWith(1);
      });
    });

    it('does not delete when cancelled', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText('Rent')).toBeInTheDocument();
      });
      
      const deleteButtons = screen.getAllByTitle('Delete');
      fireEvent.click(deleteButtons[0]);

      // Cancel via styled dialog
      await waitFor(() => {
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Cancel'));
      
      expect(fixedExpenseApi.deleteFixedExpense).not.toHaveBeenCalled();
    });
  });

  describe('Carry Forward', () => {
    it('shows carry forward button', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText(/Carry Forward from Previous Month/)).toBeInTheDocument();
      });
    });

    it('calls carryForward API when button is clicked', async () => {
      fixedExpenseApi.carryForwardFixedExpenses.mockResolvedValue({ count: 2 });
      
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText(/Carry Forward from Previous Month/)).toBeInTheDocument();
      });
      
      fireEvent.click(screen.getByText(/Carry Forward from Previous Month/));

      // Confirm via styled dialog (has existing items)
      await waitFor(() => {
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByText('Continue'));
      
      await waitFor(() => {
        expect(fixedExpenseApi.carryForwardFixedExpenses).toHaveBeenCalled();
      });
      await waitFor(() => {
        expect(savePlannedSavingsFromPreviousMonth).toHaveBeenCalledWith(2024, 12);
      });
    });
  });

  describe('Empty state', () => {
    it('shows empty message when no fixed expenses', async () => {
      fixedExpenseApi.getMonthlyFixedExpenses.mockResolvedValue({ items: [], total: 0 });
      
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText(/No fixed expenses for this month/)).toBeInTheDocument();
      });
    });
  });

  describe('Error handling', () => {
    it('displays error message when API fails', async () => {
      fixedExpenseApi.getMonthlyFixedExpenses.mockRejectedValue(new Error('Network error'));
      
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText(/Network error/)).toBeInTheDocument();
      });
    });
  });

  describe('Close modal', () => {
    it('calls onClose and onUpdate when closed', async () => {
      render(<FixedExpensesModal {...defaultProps} />);
      
      await waitFor(() => {
        expect(screen.getByText(/Manage Fixed Expenses/)).toBeInTheDocument();
      });
      
      fireEvent.click(screen.getByText('✕'));
      
      expect(mockOnClose).toHaveBeenCalled();
      expect(mockOnUpdate).toHaveBeenCalled();
    });
  });
});
