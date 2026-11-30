/**
 * Row anatomy shared by the Financial Overview's loan and investment rows (spec financial-overview-revamp, slice 2):
 * the row opens its detail view through one button, the primary action stays visible, and Edit / Delete sit in the
 * same ⋯ menu with the same labels everywhere. Replaces the old per-button class consistency suites.
 */
import { describe, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { testEach } from '../../test-utils/parameterized';
import LoanRow from '../loans/LoanRow';
import InvestmentRow from '../loans/InvestmentRow';

vi.mock('../bank-import/BankLinkedBadge', () => ({ default: () => null }));
vi.mock('../bank-import/BankBalance', () => ({ default: () => null }));

afterEach(cleanup);

const loan = { id: 1, name: 'Car Loan', loan_type: 'loan', currentBalance: 10000, currentRate: 5, payment_tracking_enabled: true };
const untracked = { ...loan, id: 2, name: 'HELOC', loan_type: 'line_of_credit', payment_tracking_enabled: false };
const investment = { id: 3, name: 'My TFSA', type: 'TFSA', currentValue: 25000 };

const renderRow = (kind, item, handlers) => (kind === 'loan'
  ? render(<LoanRow loan={item} onViewDetails={handlers.onView} onEdit={handlers.onEdit} onDelete={handlers.onDelete} onLogPayment={handlers.onPrimary} />)
  : render(<InvestmentRow investment={item} onViewDetails={handlers.onView} onEdit={handlers.onEdit} onDelete={handlers.onDelete} />));

const handlers = () => ({ onView: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onPrimary: vi.fn() });

describe('Financial Overview row anatomy', () => {
  testEach([
    { kind: 'loan', item: loan, primary: 'Log Payment', description: 'loan with payment tracking' },
    { kind: 'loan', item: untracked, primary: null, description: 'loan without payment tracking' },
    { kind: 'investment', item: investment, primary: null, description: 'investment' }
  ]).it('one target opens the detail view, then only the primary action and the ⋯ menu ($description)', ({ kind, item, primary }) => {
    const h = handlers();
    const { container } = renderRow(kind, item, h);

    const open = screen.getByTitle(`View details for ${item.name}`);
    expect(open.tagName).toBe('BUTTON');
    expect(open).toHaveClass('financial-row-open');
    expect(open.closest('.financial-row-stretch')).not.toBeNull();
    fireEvent.click(open);
    expect(h.onView).toHaveBeenCalledWith(item);

    const visible = Array.from(container.querySelectorAll('button')).filter(b => b !== open && !b.closest('[role="menu"]'));
    const labels = visible.map(b => b.getAttribute('aria-label') || b.textContent.trim());
    expect(labels).toEqual([...(primary ? [primary] : []), `More actions for ${item.name}`]);
    expect(screen.queryByText(/^(View|Edit|Delete)$/)).not.toBeInTheDocument();

    if (primary) {
      const primaryButton = screen.getByRole('button', { name: primary });
      expect(primaryButton).toHaveClass('financial-action-btn-primary');
      fireEvent.click(primaryButton);
      expect(h.onPrimary).toHaveBeenCalledWith(item);
    }
  });

  testEach([
    { kind: 'loan', item: loan },
    { kind: 'investment', item: investment }
  ]).it('the $kind menu holds Edit and Delete with the same labels and hover text', ({ kind, item }) => {
    const h = handlers();
    renderRow(kind, item, h);

    fireEvent.click(screen.getByRole('button', { name: `More actions for ${item.name}` }));
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map(i => i.textContent)).toEqual(['Edit', 'Delete']);
    expect(items.map(i => i.getAttribute('title'))).toEqual([`Edit ${item.name}`, `Delete ${item.name}`]);
    expect(items[1]).toHaveClass('danger');

    fireEvent.click(items[0]);
    expect(h.onEdit).toHaveBeenCalledWith(item);
    fireEvent.click(screen.getByRole('button', { name: `More actions for ${item.name}` }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(h.onDelete).toHaveBeenCalledWith(item);
    expect(h.onView).not.toHaveBeenCalled();
  });
  it('a mortgage with a property value shows its equity; other loans don\'t', () => {
    const mortgage = { ...loan, id: 7, name: 'House', loan_type: 'mortgage', currentBalance: 382203.25, estimated_property_value: 1050000 };
    const { unmount } = render(<LoanRow loan={mortgage} />);
    expect(screen.getByText(/Equity \$667,796\.75 \(64%\)/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Equity 64% of the property value' })).toBeInTheDocument();
    unmount();

    render(<LoanRow loan={{ ...mortgage, estimated_property_value: null }} />);
    expect(screen.queryByText(/Equity/)).not.toBeInTheDocument();
    cleanup();
    render(<LoanRow loan={loan} />);
    expect(screen.queryByText(/Equity/)).not.toBeInTheDocument();
  });});
