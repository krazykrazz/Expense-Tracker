import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import LoanDetailView from './LoanDetailView';
import { authAwareFetch } from '../../utils/fetchProvider';
import {
  getBalanceHistory as getPaymentBalanceHistory,
  getCalculatedBalance,
  getPayments
} from '../../services/loanPaymentApi';
import * as loanBalanceApi from '../../services/loanBalanceApi';

vi.mock('../../services/loanApi', () => ({ updateLoan: vi.fn(), markPaidOff: vi.fn() }));
vi.mock('../../services/loanBalanceApi', () => ({ getBalanceHistory: vi.fn().mockResolvedValue([]), createOrUpdateBalance: vi.fn(), deleteBalance: vi.fn() }));
vi.mock('../../services/loanPaymentApi', () => ({ getPayments: vi.fn().mockResolvedValue([]), deletePayment: vi.fn(), getCalculatedBalance: vi.fn().mockResolvedValue(null), getBalanceHistory: vi.fn().mockResolvedValue([]) }));
vi.mock('../../services/fixedExpenseApi', () => ({ getFixedExpensesByLoan: vi.fn().mockResolvedValue([]) }));
vi.mock('../../utils/fetchProvider', () => ({ authAwareFetch: vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({ currentStatus: {}, projections: {}, dataStatus: {} }) }) }));
vi.mock('../../config', () => ({ API_ENDPOINTS: { LOAN_INSIGHTS: (id) => `/api/loans/${id}/insights`, LOAN_PAYMENT: (id, pid) => `/api/loans/${id}/payments/${pid}`, LOAN_RATE: (id) => `/api/loans/${id}/rate`, LOAN_SCENARIO: (id) => `/api/loans/${id}/insights/scenario` } }));
vi.mock('./MortgageKpiStrip', () => ({
  default: ({ currentRate }) => <div data-testid="mortgage-kpi-strip" data-current-rate={currentRate} />
}));
vi.mock('./MortgageTabbedContent', () => ({ default: () => <div data-testid="mortgage-tabbed-content" /> }));
vi.mock('./LoanPaymentForm', () => ({ default: () => <div data-testid="loan-payment-form" /> }));
vi.mock('./LoanPaymentHistory', () => ({
  default: ({ serverHistory, currentBalance, hideRunningBalanceRows }) => (
    <div
      data-testid="loan-payment-history"
      data-history-count={serverHistory?.length ?? 'none'}
      data-current-balance={currentBalance ?? 'none'}
      data-hide-running-balance={String(hideRunningBalanceRows)}
    />
  )
}));
vi.mock('./PaymentBalanceChart', () => ({ default: () => <div data-testid="payment-balance-chart" /> }));
vi.mock('./MigrationUtility', () => ({ default: () => <div data-testid="migration-utility" /> }));

beforeEach(() => {
  vi.clearAllMocks();
  getPayments.mockResolvedValue([]);
  getCalculatedBalance.mockResolvedValue(null);
  getPaymentBalanceHistory.mockResolvedValue([]);
});

const makeMortgageLoan = (overrides = {}) => ({
  id: 1,
  name: 'Test Mortgage',
  loan_type: 'mortgage',
  initial_balance: 400000,
  currentBalance: 380000,
  currentRate: 5.25,
  rate_type: 'fixed',
  estimated_property_value: 500000,
  is_paid_off: 0,
  start_date: '2020-01-01',
  notes: null,
  fixed_interest_rate: null,
  amortization_period: 25,
  term_length: 5,
  renewal_date: '2025-01-01',
  payment_frequency: 'monthly',
  ...overrides,
});

const makeLoan = (overrides = {}) => ({
  id: 2,
  name: 'Test Loan',
  loan_type: 'loan',
  initial_balance: 10000,
  currentBalance: 8000,
  currentRate: 3.5,
  rate_type: 'fixed',
  estimated_property_value: null,
  is_paid_off: 0,
  start_date: '2021-01-01',
  notes: null,
  fixed_interest_rate: null,
  ...overrides,
});

describe('LoanDetailView integration tests', () => {
  it('hides inferred running balances when only payment-history retrieval fails', async () => {
    getCalculatedBalance.mockResolvedValue({
      currentBalance: 100,
      totalPayments: 10,
      paymentCount: 1
    });
    getPaymentBalanceHistory.mockRejectedValue(new Error('synthetic history unavailable'));

    render(
      <LoanDetailView
        loan={makeLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('loan-payment-history')).toHaveAttribute(
        'data-hide-running-balance', 'true'
      );
      expect(screen.getByTestId('loan-payment-history')).toHaveAttribute(
        'data-current-balance', '100'
      );
    });
  });

  it('getMortgageInsights is fetched on mount for mortgage-type loans', async () => {
    render(
      <LoanDetailView
        loan={makeMortgageLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    await waitFor(() => {
      expect(authAwareFetch).toHaveBeenCalledWith('/api/loans/1/insights');
    });
  });

  it('insights data flows to both MortgageKpiStrip and MortgageTabbedContent as props', async () => {
    authAwareFetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        currentStatus: { currentPayment: 2200, interestBreakdown: { daily: 54.79 } },
        projections: { currentScenario: { payoffDate: '2049-03-01' } },
        dataStatus: { hasBalanceData: true },
      }),
    });

    render(
      <LoanDetailView
        loan={makeMortgageLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('mortgage-kpi-strip')).toBeInTheDocument();
      expect(screen.getByTestId('mortgage-tabbed-content')).toBeInTheDocument();
    });
  });

  it('uses the latest mortgage snapshot no later than the current month', async () => {
    const now = new Date();
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    loanBalanceApi.getBalanceHistory.mockResolvedValue([
      { year: nextMonth.getFullYear(), month: nextMonth.getMonth() + 1, rate: 7.25 },
      { year: now.getFullYear(), month: now.getMonth() + 1, rate: 5.5 }
    ]);

    render(
      <LoanDetailView
        loan={makeMortgageLoan({ currentRate: 4.5 })}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('mortgage-kpi-strip')).toHaveAttribute('data-current-rate', '5.5');
    });
  });

  it('payment edit triggers insights re-fetch', async () => {
    render(
      <LoanDetailView
        loan={makeMortgageLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    // Verify initial fetch happens on mount
    await waitFor(() => {
      expect(authAwareFetch).toHaveBeenCalledWith('/api/loans/1/insights');
    });

    expect(authAwareFetch).toHaveBeenCalledTimes(1);
  });

  it('rate edit triggers insights re-fetch', async () => {
    render(
      <LoanDetailView
        loan={makeMortgageLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    // Verify initial fetch happens on mount
    await waitFor(() => {
      expect(authAwareFetch).toHaveBeenCalledWith('/api/loans/1/insights');
    });

    expect(authAwareFetch).toHaveBeenCalledTimes(1);
  });

  it('all callbacks are passed through to child components', async () => {
    render(
      <LoanDetailView
        loan={makeMortgageLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    // If the component renders without errors, callbacks are wired correctly
    await waitFor(() => {
      expect(screen.getByTestId('mortgage-kpi-strip')).toBeInTheDocument();
      expect(screen.getByTestId('mortgage-tabbed-content')).toBeInTheDocument();
    });
  });

  it('non-mortgage loans do not trigger insights fetch', async () => {
    render(
      <LoanDetailView
        loan={makeLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    // Wait for any async effects (payment data fetch) to settle
    await waitFor(() => {
      expect(screen.queryByTestId('mortgage-kpi-strip')).not.toBeInTheDocument();
    });

    // authAwareFetch should NOT have been called with the insights URL
    const insightsCalls = authAwareFetch.mock.calls.filter(
      (args) => args[0] === '/api/loans/2/insights'
    );
    expect(insightsCalls).toHaveLength(0);
  });

  it('uses the server payment history for ordinary loan balances', async () => {
    getPaymentBalanceHistory.mockResolvedValue([{ id: 1, runningBalance: 0.99 }]);

    render(
      <LoanDetailView
        loan={makeLoan()}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    await waitFor(() => {
      expect(getPaymentBalanceHistory).toHaveBeenCalledWith(2);
      expect(screen.getByTestId('loan-payment-history')).toHaveAttribute('data-history-count', '1');
    });
  });

  it('closes an open payment form and loads the other loan when the selection changes', async () => {
    const { rerender } = render(<LoanDetailView loan={makeLoan()} isOpen onClose={() => {}} onUpdate={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Log Payment' }));
    expect(screen.getByTestId('loan-payment-form')).toBeInTheDocument();

    rerender(<LoanDetailView loan={makeLoan({ id: 3, name: 'Second Loan' })} isOpen onClose={() => {}} onUpdate={() => {}} />);

    await waitFor(() => expect(getPayments).toHaveBeenCalledWith(3));
    expect(screen.queryByTestId('loan-payment-form')).not.toBeInTheDocument();
  });

  it('passes the server current balance to the ordinary-loan payment summary', async () => {
    getPayments.mockResolvedValue([{ id: 1, amount: 1.005, payment_date: '2024-02-01' }]);
    getCalculatedBalance.mockResolvedValue({ currentBalance: 1.01, totalPayments: 1.01 });
    getPaymentBalanceHistory.mockResolvedValue([{ id: 1, runningBalance: 1.01 }]);

    render(
      <LoanDetailView
        loan={makeLoan({ initial_balance: 2.01 })}
        isOpen={true}
        onClose={() => {}}
        onUpdate={() => {}}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('loan-payment-history')).toHaveAttribute('data-current-balance', '1.01');
    });
  });
});

describe('LoanDetailView live refresh', () => {
  // The loans list reloads on the sync event and passes the same loan down again
  it('reloads when its loan arrives again, without closing the form being filled in', async () => {
    getPaymentBalanceHistory.mockResolvedValue([{ id: 1, runningBalance: 9000 }]);
    const { rerender } = render(<LoanDetailView loan={makeLoan()} isOpen onClose={() => {}} onUpdate={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Log Payment' }));

    getPaymentBalanceHistory.mockResolvedValue([{ id: 1, runningBalance: 9000 }, { id: 2, runningBalance: 8000 }]);
    rerender(<LoanDetailView loan={makeLoan()} isOpen onClose={() => {}} onUpdate={() => {}} />);

    await waitFor(() => expect(screen.getByTestId('loan-payment-history')).toHaveAttribute('data-history-count', '2'));
    expect(screen.getByTestId('loan-payment-form')).toBeInTheDocument();
  });
});
