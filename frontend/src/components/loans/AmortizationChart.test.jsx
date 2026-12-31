import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../services/loanApi', () => ({
  getAmortizationSchedule: vi.fn()
}));

vi.mock('../../utils/logger', () => ({
  createLogger: () => ({ error: vi.fn() })
}));

import { getAmortizationSchedule } from '../../services/loanApi';
import AmortizationChart from './AmortizationChart';

afterEach(() => {
  vi.clearAllMocks();
});

describe('AmortizationChart', () => {
  it('shows an unavailable state instead of a zero payment when the schedule is empty', async () => {
    getAmortizationSchedule.mockResolvedValue({
      currentBalance: null,
      paymentAmount: null,
      schedule: [],
      summary: null
    });

    render(<AmortizationChart loanId={1} currentBalance={null} currentRate={5} />);

    expect(await screen.findByText(/Unable to generate amortization schedule/)).toBeInTheDocument();
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
  });
});
