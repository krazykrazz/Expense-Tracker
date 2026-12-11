import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import LoanDrawsIndicator from './LoanDrawsIndicator';

const draw = (overrides = {}) => ({ transactionId: 318, date: '2026-10-06', amount: 4000, name: 'Poplar Canada Len - Direct deposit', ...overrides });

describe('LoanDrawsIndicator', () => {
  it('renders nothing for an entry with no linked deposit', () => {
    const { container } = render(<LoanDrawsIndicator draws={undefined} balanceChange={4000} onUnlink={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    const empty = render(<LoanDrawsIndicator draws={[]} onUnlink={vi.fn()} />);
    expect(empty.container).toBeEmptyDOMElement();
  });

  it('shows what the draws add up to, green when they equal the balance change', () => {
    render(<LoanDrawsIndicator draws={[draw()]} balanceChange={4000} onUnlink={vi.fn()} />);

    const indicator = screen.getByTestId('loan-draws');
    expect(indicator).toHaveTextContent('Draws $4,000.00');
    const icon = within(indicator).getByRole('img');
    expect(icon).toHaveClass('confirmed');
    expect(icon.getAttribute('title')).toContain('Poplar Canada Len - Direct deposit');
  });

  it('is amber, and says what accounts for the rest, when the draws are not the whole change (interest, repayments)', () => {
    render(<LoanDrawsIndicator draws={[draw({ amount: 3000 })]} balanceChange={4012.5} onUnlink={vi.fn()} />);

    const icon = within(screen.getByTestId('loan-draws')).getByRole('img');
    expect(icon).toHaveClass('differs');
    expect(icon.getAttribute('title')).toMatch(/balance changed by \$4,012\.50/);
  });

  it('several draws add up, and each can be unlinked on its own', () => {
    const onUnlink = vi.fn();
    const draws = [draw({ transactionId: 1, amount: 3000 }), draw({ transactionId: 2, amount: 1000, date: '2026-10-20' })];
    render(<LoanDrawsIndicator draws={draws} balanceChange={4000} onUnlink={onUnlink} />);

    expect(screen.getByTestId('loan-draws')).toHaveTextContent('Draws $4,000.00');
    fireEvent.click(screen.getByRole('button', { name: /Unlink the \$1,000\.00 draw of/ }));
    expect(onUnlink).toHaveBeenCalledWith(draws[1]);
  });

  it('the first entry has no change to compare with, so it is never flagged', () => {
    render(<LoanDrawsIndicator draws={[draw()]} balanceChange={null} onUnlink={vi.fn()} />);

    expect(within(screen.getByTestId('loan-draws')).getByRole('img')).toHaveClass('confirmed');
  });

  it('cannot unlink while disabled', () => {
    render(<LoanDrawsIndicator draws={[draw()]} balanceChange={4000} onUnlink={vi.fn()} disabled />);

    expect(screen.getByRole('button', { name: /Unlink the/ })).toBeDisabled();
  });
});
