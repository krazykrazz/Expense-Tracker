import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AutoLogPrompt from './AutoLogPrompt';

const suggestion = (id) => ({
  fixedExpenseId: id,
  fixedExpenseName: `Synthetic expense ${id}`,
  loanName: `Synthetic loan ${id}`,
  loanType: 'mortgage',
  amount: 100,
  suggestedPaymentDate: '2026-01-15'
});

/** Like SummaryPanel, drops a suggestion once it is logged or skipped */
const PromptHost = ({ ids, logPayment }) => {
  const [suggestions, setSuggestions] = useState(ids.map(suggestion));
  const remove = ({ fixedExpenseId }) =>
    setSuggestions(previous => previous.filter(s => s.fixedExpenseId !== fixedExpenseId));
  return (
    <AutoLogPrompt
      suggestions={suggestions}
      onLogPayment={async (current) => { await logPayment(current); remove(current); }}
      onSkip={remove}
      onDismissAll={() => setSuggestions([])}
    />
  );
};

const logButton = () => screen.getByRole('button', { name: /log payment/i });
const skipButton = () => screen.getByRole('button', { name: /skip/i });
const shownExpense = () => screen.getByTestId('expense-name').textContent;

describe('AutoLogPrompt', () => {
  it('shows why a payment was not logged, stays on it and clears the message when a retry works', async () => {
    const user = userEvent.setup();
    const logPayment = vi.fn().mockRejectedValueOnce(new Error('This change was not saved')).mockResolvedValue();
    render(<PromptHost ids={[1, 2]} logPayment={logPayment} />);

    await user.click(logButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('This change was not saved');
    expect(shownExpense()).toBe('Synthetic expense 1');

    await user.click(logButton());

    expect(shownExpense()).toBe('Synthetic expense 2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('gives keyboard focus back to the button after every failure', async () => {
    const user = userEvent.setup();
    let rejectPayment;
    render(<PromptHost ids={[1]} logPayment={() => new Promise((_, reject) => { rejectPayment = reject; })} />);
    logButton().focus();

    for (let attempt = 0; attempt < 2; attempt++) {
      await user.keyboard('{Enter}');
      // A browser takes focus off a disabled button; jsdom doesn't do it reliably
      document.activeElement.blur();
      expect(document.body).toHaveFocus();

      await act(async () => rejectPayment(new Error('This change was not saved')));

      expect(logButton()).toHaveFocus();
    }
  });

  it('does not carry a failure over to the next suggestion when it is skipped', async () => {
    const user = userEvent.setup();
    render(<PromptHost ids={[1, 2]} logPayment={vi.fn().mockRejectedValue(new Error('This change was not saved'))} />);

    await user.click(logButton());
    await screen.findByRole('alert');
    await user.click(skipButton());

    expect(shownExpense()).toBe('Synthetic expense 2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers every suggestion in turn', async () => {
    const user = userEvent.setup();
    const logPayment = vi.fn().mockResolvedValue();
    render(<PromptHost ids={[1, 2, 3]} logPayment={logPayment} />);

    await user.click(skipButton());
    expect(shownExpense()).toBe('Synthetic expense 2');
    await user.click(logButton());
    expect(shownExpense()).toBe('Synthetic expense 3');
    await user.click(logButton());

    expect(screen.queryByTestId('auto-log-prompt')).not.toBeInTheDocument();
    expect(logPayment.mock.calls.map(([{ fixedExpenseId }]) => fixedExpenseId)).toEqual([2, 3]);
  });
});
