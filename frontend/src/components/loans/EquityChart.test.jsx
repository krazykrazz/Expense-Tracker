import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import EquityChart from './EquityChart';
import { getEquityHistory } from '../../services/loanApi';

vi.mock('../../services/loanApi', () => ({
  getEquityHistory: vi.fn()
}));

describe('EquityChart', () => {
  beforeEach(() => getEquityHistory.mockReset());

  it('does not present unavailable balances as zero equity', async () => {
    getEquityHistory.mockResolvedValue({ history: [{ balance: null }], currentEquity: null });
    render(
      <EquityChart
        loanId={1}
        estimatedPropertyValue={500000}
        currentBalance={null}
      />
    );

    expect(await screen.findByText('Current balance is unavailable, so equity cannot be calculated.'))
      .toBeInTheDocument();
    expect(screen.queryByText('Current Equity')).not.toBeInTheDocument();
    await waitFor(() => expect(getEquityHistory).toHaveBeenCalledWith(1));
  });

  it('does not chart historical equity when the API marks any point unavailable', async () => {
    getEquityHistory.mockResolvedValue({
      currentEquity: { equityAmount: 10, equityPercentage: 5 },
      history: [
        { year: 2024, month: 1, equityAmount: 10, equityPercentage: 5 },
        { year: 2024, month: 2, equityAmount: null, equityPercentage: null }
      ]
    });

    const { container } = render(
      <EquityChart loanId={1} estimatedPropertyValue={200} currentBalance={190} />
    );

    expect(await screen.findByText('Some equity history is unavailable, so the chart cannot be shown.'))
      .toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeInTheDocument();
  });

  it('uses the API equity amounts instead of recomputing from rounded balances', async () => {
    getEquityHistory.mockResolvedValue({
      currentEquity: { equityAmount: 0.01, equityPercentage: 0.005 },
      history: [
        { year: 2024, month: 1, balance: 200, equityAmount: 0.01, equityPercentage: 0.005 },
        { year: 2024, month: 2, balance: 200, equityAmount: 0.02, equityPercentage: 0.01 }
      ]
    });

    const { container } = render(
      <EquityChart loanId={1} estimatedPropertyValue={200} currentBalance={200} />
    );

    expect(await screen.findByText('Equity Buildup Over Time')).toBeInTheDocument();
    expect(screen.getByText('$0.01')).toBeInTheDocument();
    expect(container.querySelector('circle title').textContent).toContain('$0.01');
    expect(container.querySelectorAll('circle title')[1].textContent).toContain('$0.02');
  });
});
