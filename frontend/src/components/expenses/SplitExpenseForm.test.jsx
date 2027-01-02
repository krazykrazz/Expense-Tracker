import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { createTestQueryClient, render } from '../../test-utils/queryWrapper';
import { queryKeys } from '../../queries/keys';

vi.mock('../../services/expenseApi', () => ({
  createSplitExpenses: vi.fn(),
  getPlaces: vi.fn().mockResolvedValue([])
}));
vi.mock('../../services/paymentMethodApi', () => ({
  getActivePaymentMethods: vi.fn().mockResolvedValue([
    { id: 1, display_name: 'Cash', type: 'cash' },
    { id: 4, display_name: 'CIBC MC', type: 'credit_card' }
  ]),
  getPaymentMethod: vi.fn()
}));
vi.mock('./ExpenseForm', () => ({
  default: ({ onSplit }) => (
    <button onClick={() => onSplit({ date: '2026-12-13', place: 'Costco', amount: '100.00', type: 'Groceries', payment_method_id: 4 })}>
      Split across categories
    </button>
  )
}));

import { createSplitExpenses } from '../../services/expenseApi';
import { getActivePaymentMethods, getPaymentMethod } from '../../services/paymentMethodApi';
import SplitExpenseForm from './SplitExpenseForm';
import NewExpense from './NewExpense';

const initial = { date: '2026-12-13', place: 'Costco', amount: '100.00', type: 'Groceries', payment_method_id: 4 };

const renderSplit = async (props = {}) => {
  const view = render(<SplitExpenseForm initial={initial} onBack={vi.fn()} onExpensesAdded={vi.fn()} {...props} />);
  await screen.findByRole('option', { name: 'Cash' });
  return view;
};

const fillPart = (index, amount) => {
  fireEvent.change(screen.getAllByLabelText(/^Amount/)[index], { target: { value: amount } });
};

beforeEach(() => vi.clearAllMocks());

describe('SplitExpenseForm', () => {
  it('starts from what was typed: the total, the place and the first category', async () => {
    await renderSplit();

    expect(screen.getByLabelText('Receipt total *')).toHaveValue(100);
    expect(screen.getByLabelText('Place')).toHaveValue('Costco');
    expect(screen.getByLabelText('Category 1 *')).toHaveValue('Groceries');
    await waitFor(() => expect(screen.getByLabelText('Payment Method *')).toHaveValue('4'));
  });

  it('keeps the method chosen in the expense form when it is no longer active', async () => {
    getPaymentMethod.mockResolvedValueOnce({ id: 8, display_name: 'Old Card', type: 'credit_card', is_active: 0 });
    await renderSplit({ initial: { ...initial, payment_method_id: 8 } });

    await screen.findByRole('option', { name: 'Old Card (inactive)' });
    expect(screen.getByLabelText('Payment Method *')).toHaveDisplayValue('Old Card (inactive)');
  });

  it('does not start with a method from an earlier form that could not be checked again', async () => {
    const client = createTestQueryClient();
    client.setQueryData(queryKeys.paymentMethods.active(), [{ id: 1, display_name: 'Cash', type: 'cash' }]);
    await client.invalidateQueries({ queryKey: queryKeys.paymentMethods.all });
    getActivePaymentMethods.mockRejectedValueOnce(new Error('offline'));
    render(
      <SplitExpenseForm initial={{ ...initial, payment_method_id: null }} onBack={vi.fn()} onExpensesAdded={vi.fn()} />,
      { client }
    );
    await waitFor(() => expect(client.getQueryState(queryKeys.paymentMethods.active()).status).toBe('error'));

    expect(screen.getByLabelText('Payment Method *')).toHaveValue('');
  });

  it('saves only when the parts add up to the receipt total, and says what is left', async () => {
    await renderSplit();
    const save = screen.getByRole('button', { name: 'Add 2 Expenses' });

    expect(screen.getByRole('status')).toHaveTextContent('$100.00 left to allocate');
    fillPart(0, '60.10');
    fillPart(1, '39.80');
    expect(screen.getByRole('status')).toHaveTextContent('$0.10 left to allocate');
    expect(save).toBeDisabled();

    fillPart(1, '40.00');
    expect(screen.getByRole('status')).toHaveTextContent('over the total');
    expect(save).toBeDisabled();

    fillPart(1, '39.90');
    expect(screen.getByRole('status')).toHaveTextContent('Fully allocated');
    expect(save).toBeEnabled();
  });

  it('sends the shared fields once with every part, then hands the created expenses back', async () => {
    const created = [{ id: 1 }, { id: 2 }, { id: 3 }];
    createSplitExpenses.mockResolvedValue({ expenses: created });
    const onExpensesAdded = vi.fn();
    await renderSplit({ onExpensesAdded });
    await waitFor(() => expect(screen.getByLabelText('Payment Method *')).toHaveValue('4'));

    fireEvent.click(screen.getByRole('button', { name: '+ Add another category' }));
    fillPart(0, '60.50');
    fireEvent.change(screen.getByLabelText('Category 2 *'), { target: { value: 'Pet Care' } });
    fillPart(1, '30');
    fireEvent.change(screen.getAllByLabelText('Notes')[1], { target: { value: ' Treats ' } });
    fillPart(2, '9.50');
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 Expenses' }));

    await waitFor(() => expect(onExpensesAdded).toHaveBeenCalledWith(created));
    expect(createSplitExpenses).toHaveBeenCalledWith(
      { date: '2026-12-13', place: 'Costco', payment_method_id: 4 },
      [
        { type: 'Groceries', amount: 60.5, notes: '' },
        { type: 'Pet Care', amount: 30, notes: 'Treats' },
        { type: 'Other', amount: 9.5, notes: '' }
      ]
    );
  });

  it('keeps the form and shows the reason when the server refuses the split', async () => {
    createSplitExpenses.mockRejectedValue(new Error('Type must be one of: Groceries'));
    const onExpensesAdded = vi.fn();
    await renderSplit({ onExpensesAdded });
    fillPart(0, '70');
    fillPart(1, '30');

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 Expenses' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Type must be one of: Groceries');
    expect(onExpensesAdded).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add 2 Expenses' })).toBeEnabled();
  });

  it('keeps at least two parts', async () => {
    await renderSplit();
    expect(screen.getByRole('button', { name: 'Remove category 1' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '+ Add another category' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove category 3' }));

    expect(screen.queryByLabelText('Category 3 *')).not.toBeInTheDocument();
  });
});

describe('NewExpense', () => {
  it('opens the split form from the expense form with what was typed, and goes back', async () => {
    render(<NewExpense onExpenseAdded={vi.fn()} onExpensesAdded={vi.fn()} people={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Split across categories' }));
    await screen.findByRole('option', { name: 'Cash' });
    expect(screen.getByRole('heading', { name: 'Split Expense' })).toBeInTheDocument();
    expect(screen.getByLabelText('Receipt total *')).toHaveValue(100);

    fireEvent.click(screen.getByRole('button', { name: 'Back to a single expense' }));
    expect(screen.getByRole('button', { name: 'Split across categories' })).toBeInTheDocument();
  });
});
