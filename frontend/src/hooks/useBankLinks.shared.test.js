import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { waitFor, act } from '@testing-library/react';
import { renderHook } from '../test-utils/queryWrapper';

vi.mock('../utils/apiClient.js', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
  logApiError: vi.fn()
}));

import { apiGet } from '../utils/apiClient.js';
import { API_ENDPOINTS } from '../config';
import { useBankAccountLinks } from './useBankAccountLinks';
import { useInvestmentBankLinks } from './useInvestmentBankLinks';
import { useTrackedBankAccounts } from './useTrackedBankAccounts';

const items = [{
  id: 1, institutionName: 'Wealthsimple', status: 'ok', accounts: [
    { id: 3, name: 'Shared', type: 'depository', paymentMethodId: 8, currentBalance: 1288.4 },
    { id: 1, name: 'RRSP', type: 'investment', investmentId: 5, currentBalance: 187000 },
    { id: 9, name: 'Sample Savings', type: 'investment', showBalance: 1, currentBalance: 1000 }
  ]
}];

const calls = (url) => apiGet.mock.calls.filter(([called]) => called === url).length;

describe('the Financial page\'s bank hooks together', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockImplementation(async (url) => (url === API_ENDPOINTS.PLAID_STATUS ? { enabled: true } : { items }));
  });
  afterEach(() => vi.useRealTimers());

  it('send one status and one connections request when they mount together, and again once per sync event', async () => {
    const { result } = renderHook(() => ({
      links: useBankAccountLinks(),
      investments: useInvestmentBankLinks(),
      savings: useTrackedBankAccounts()
    }));

    await waitFor(() => expect(result.current.savings).toHaveLength(1));
    expect(result.current.links.get(8)).toHaveLength(1);
    expect(result.current.investments.get(5)).toHaveLength(1);
    expect(calls(API_ENDPOINTS.PLAID_STATUS)).toBe(1);
    expect(calls(API_ENDPOINTS.PLAID_ITEMS)).toBe(1);

    act(() => { window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'plaid' } })); });
    await waitFor(() => expect(calls(API_ENDPOINTS.PLAID_ITEMS)).toBe(2));
    // Give any straggler a chance to show up before checking there was exactly one more
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls(API_ENDPOINTS.PLAID_STATUS)).toBe(2);
    expect(calls(API_ENDPOINTS.PLAID_ITEMS)).toBe(2);
  });
});
