import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, act } from '@testing-library/react';
import { renderHook } from '../test-utils/queryWrapper';

vi.mock('../utils/apiClient.js', async (importOriginal) => ({
  ...await importOriginal(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
  logApiError: vi.fn()
}));

import { apiGet, ApiError } from '../utils/apiClient.js';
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

    // What a tab gets when it reconnects: every entity type, then the settings event
    act(() => { sync('credit_card'); sync('plaid'); settingsChanged(); });
    await settle();

    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([API_ENDPOINTS.PLAID_STATUS]);
  });

  it('loads no bank data for a status request that a later change superseded', async () => {
    renderAll();
    await settle();
    const answers = [];
    apiGet.mockClear();
    apiGet.mockImplementation((url) => new Promise(resolve => answers.push({ url, resolve })));

    act(() => sync('plaid'));
    await settle();
    act(() => sync('plaid'));
    await settle();

    expect(answers.map(({ url }) => url)).toEqual([API_ENDPOINTS.PLAID_STATUS, API_ENDPOINTS.PLAID_STATUS]);
    await act(async () => { answers[0].resolve({ enabled: true }); });
    await settle();
    expect(apiGet).toHaveBeenCalledTimes(2);
  });

  it('loads no bank data when another input changes while the status is being checked again', async () => {
    const { rerender } = renderHook(({ refreshKey, loanId }) => {
      useCardBalanceChecks(refreshKey);
      useLoanBankDraws(loanId);
    }, { initialProps: { refreshKey: 0, loanId: 4 } });
    await settle();
    let answer;
    apiGet.mockClear();
    apiGet.mockImplementation(() => new Promise(resolve => { answer = resolve; }));

    act(() => { sync('plaid'); });
    await settle();
    rerender({ refreshKey: 1, loanId: 5 });
    await act(async () => { answer({ enabled: false }); });
    await settle();

    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([API_ENDPOINTS.PLAID_STATUS]);
  });

  it('keeps the last status, and loads nothing, when a refresh fails', async () => {
    const { result } = renderHook(() => usePlaidStatus()[0]);
    await settle();
    apiGet.mockClear();
    apiGet.mockRejectedValue(new ApiError('forbidden', 403));

    act(() => { sync('plaid'); });
    await settle();

    expect(result.current).toEqual({ enabled: true });
    expect(apiGet).toHaveBeenCalledTimes(1);
  });

  it('hides bank data when the status check fails, until a later one succeeds', async () => {
    let statusFails = false;
    apiGet.mockImplementation(async (url) => {
      if (url !== API_ENDPOINTS.PLAID_STATUS) return { cards: [{ paymentMethodId: 1, status: 'match' }], draws: [] };
      if (statusFails) throw new ApiError('forbidden', 403);
      return { enabled: true };
    });
    const { result } = renderHook(() => useCardBalanceChecks(0));
    await settle();
    expect(result.current.size).toBe(1);

    statusFails = true;
    act(() => { sync('plaid'); });
    await settle();
    expect(result.current.size).toBe(0);

    statusFails = false;
    act(() => { sync('credit_card'); });
    await settle();
    expect(result.current.size).toBe(1);
  });

  it('does not reload draws on request while the status is being checked again', async () => {
    const { result } = renderHook(() => useLoanBankDraws(4));
    await settle();
    let answer;
    apiGet.mockClear();
    apiGet.mockImplementation(() => new Promise(resolve => { answer = resolve; }));

    act(() => { sync('plaid'); });
    await settle();
    const heldReload = result.current.reload;
    await act(async () => { heldReload(); });
    expect(apiGet.mock.calls.map(([url]) => url)).toEqual([API_ENDPOINTS.PLAID_STATUS]);

    // An action that started during the check finishes after it, still holding that render's reload
    apiGet.mockImplementation(async () => ({ draws: [] }));
    await act(async () => { answer({ enabled: true }); });
    await settle();
    apiGet.mockClear();
    await act(async () => { await heldReload(); });
    expect(apiGet).toHaveBeenCalledTimes(1);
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
