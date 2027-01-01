import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { connectDataSync } from '../../test-utils/dataSync';
import InvestmentContributions from './InvestmentContributions';
import { getContributions, createContribution, deleteContribution } from '../../services/investmentContributionApi';

vi.mock('../../services/investmentContributionApi', () => ({
  getContributions: vi.fn(),
  createContribution: vi.fn(),
  deleteContribution: vi.fn()
}));

const bankRow = {
  id: 2, investmentId: 30, date: '2026-11-27', amount: 75, notes: 'Bank: Transfer out',
  bank: { transactionId: 9, name: 'Transfer out', date: '2026-11-27', accountName: 'Chequing', accountMask: '5070' }
};
const handRow = { id: 1, investmentId: 30, date: '2026-01-15', amount: 500, notes: null, bank: null };
const listed = (contributions, totals = { year: 2026, thisYear: 575, allTime: 1075 }) => ({ contributions, totals });

describe('InvestmentContributions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getContributions.mockResolvedValue(listed([bankRow, handRow]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows this year\'s and all-time totals and marks contributions recorded from the bank', async () => {
    render(<InvestmentContributions investmentId={30} />);

    const totals = await screen.findByTestId('investment-contribution-totals');
    expect(totals).toHaveTextContent('2026: $575.00');
    expect(totals).toHaveTextContent('All time: $1,075.00');
    const rows = screen.getAllByTestId('investment-contribution-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId('investment-contribution-bank')).toHaveAttribute('aria-label', expect.stringContaining('From the bank: Transfer out'));
    expect(within(rows[1]).queryByTestId('investment-contribution-bank')).not.toBeInTheDocument();
    expect(getContributions).toHaveBeenCalledWith(30);
  });

  it('ignores the response of the first load when a change elsewhere was answered before it', async () => {
    let answerFirstRequest;
    getContributions.mockReturnValueOnce(new Promise((resolve) => { answerFirstRequest = resolve; }));
    const remoteChange = connectDataSync();
    render(<InvestmentContributions investmentId={30} />);

    await remoteChange('investment');
    expect(await screen.findAllByTestId('investment-contribution-row')).toHaveLength(2);
    await act(async () => { answerFirstRequest(listed([handRow])); });

    expect(screen.getAllByTestId('investment-contribution-row')).toHaveLength(2);
  });

  it('says how to add one when there are none', async () => {
    getContributions.mockResolvedValue(listed([], { year: 2026, thisYear: 0, allTime: 0 }));
    render(<InvestmentContributions investmentId={30} />);

    expect(await screen.findByText(/No contributions yet/)).toBeInTheDocument();
  });

  it('adds a contribution by hand and reloads', async () => {
    createContribution.mockResolvedValue({ id: 3 });
    render(<InvestmentContributions investmentId={30} />);

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Contribution' }));
    fireEvent.change(screen.getByLabelText('Date *'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Year-end top-up' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Contribution' }));

    await waitFor(() => expect(createContribution).toHaveBeenCalledWith({ investment_id: 30, date: '2026-12-01', amount: '250', notes: 'Year-end top-up' }));
    await waitFor(() => expect(getContributions).toHaveBeenCalledTimes(2));
  });

  it('shows the server\'s reason when adding fails', async () => {
    createContribution.mockRejectedValue(new Error('Amount must have at most 2 decimal places'));
    render(<InvestmentContributions investmentId={30} />);

    fireEvent.click(await screen.findByRole('button', { name: '+ Add Contribution' }));
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '1.234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Contribution' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('at most 2 decimal places');
  });

  it('warns that deleting a bank contribution returns the transfer to the Inbox, and deletes only when confirmed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    deleteContribution.mockResolvedValue(bankRow);
    render(<InvestmentContributions investmentId={30} />);

    const deleteButton = await screen.findByRole('button', { name: /Delete the \$75\.00 contribution/ });
    fireEvent.click(deleteButton);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('back to the Import Inbox'));
    expect(deleteContribution).not.toHaveBeenCalled();

    fireEvent.click(deleteButton);
    await waitFor(() => expect(deleteContribution).toHaveBeenCalledWith(2));
  });
});
