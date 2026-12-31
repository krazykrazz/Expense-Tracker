import { describe, it, expect, vi, beforeEach } from 'vitest';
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
import { PLAID_SETTINGS_CHANGED_EVENT } from '../services/plaidApi';
import { usePlaidStatus } from './usePlaidStatus';
import { useBankAccountLinks } from './useBankAccountLinks';
import { useCardBalanceChecks } from './useCardBalanceChecks';
import { useLoanBankDraws } from './useLoanBankDraws';

const statusCalls = () => apiGet.mock.calls.filter(([url]) => url === API_ENDPOINTS.PLAID_STATUS).length;
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)));
const sync = (entityType) => window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType } }));
const settingsChanged = () => window.dispatchEvent(new CustomEvent(PLAID_SETTINGS_CHANGED_EVENT));

describe('Plaid status requests with all four status hooks mounted', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockImplementation(async (url) => {
      if (url === API_ENDPOINTS.PLAID_STATUS) return { enabled: true };
      return { items: [], cards: [], draws: [] };
    });
  });

  const renderAll = () => renderHook(() => {
    usePlaidStatus();
    usePlaidStatus();
    useBankAccountLinks();
    useCardBalanceChecks(0);
    useLoanBankDraws(4);
  });

  it('sends one on mount and one per change event', async () => {
    renderAll();
    await settle();
    expect(statusCalls()).toBe(1);

    act(() => { sync('plaid'); });
    await settle();
    expect(statusCalls()).toBe(2);

    act(() => { settingsChanged(); });
    await settle();
    expect(statusCalls()).toBe(3);

    // What a returning tab dispatches: every entity type, then the settings event
    act(() => { sync('plaid'); sync('credit_card'); settingsChanged(); });
    await settle();
    expect(statusCalls()).toBe(4);
  });

  it('loads no bank data when the change turned Plaid off', async () => {
    renderAll();
    await settle();
    apiGet.mockClear();
    apiGet.mockImplementation(async (url) => (url === API_ENDPOINTS.PLAID_STATUS ? { enabled: false } : { items: [], cards: [], draws: [] }));

    act(() => { sync('plaid'); settingsChanged(); });
    await settle();

    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([API_ENDPOINTS.PLAID_STATUS]);
  });

  it('asks again for a change that arrives while the first status request is in flight', async () => {
    const answers = [];
    apiGet.mockImplementation((url) => (url === API_ENDPOINTS.PLAID_STATUS
      ? new Promise(resolve => answers.push(resolve))
      : Promise.resolve({ items: [], cards: [], draws: [] })));
    const { result } = renderHook(() => usePlaidStatus()[0]);
    await settle();

    act(() => { sync('plaid'); });
    await settle();
    expect(statusCalls()).toBe(2);

    await act(async () => { answers[1]({ enabled: true, toReview: 2 }); });
    await act(async () => { answers[0]({ enabled: true, toReview: 1 }); });
    await waitFor(() => expect(result.current).toEqual({ enabled: true, toReview: 2 }));
  });
});
