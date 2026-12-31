import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import TotalDebtView from './TotalDebtView';

vi.mock('../../services/loanBalanceApi', () => ({
  getTotalDebtOverTime: vi.fn().mockResolvedValue([
    { year: 2024, month: 1, total_debt: null, loan_count: null }
  ])
}));

describe('TotalDebtView', () => {
  it('shows unavailable totals rather than formatting them as zero', async () => {
    render(<TotalDebtView isOpen onClose={() => {}} />);

    await waitFor(() => {
      expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4);
    });
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
  });
});
