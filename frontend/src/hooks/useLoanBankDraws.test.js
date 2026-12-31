import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, act } from '@testing-library/react';
import { renderHook } from '../test-utils/queryWrapper';
import { useLoanBankDraws, groupDraws } from './useLoanBankDraws';
import { getPlaidStatus, getLoanDraws } from '../services/plaidApi';

vi.mock('../services/plaidApi', () => ({
  getPlaidStatus: vi.fn(),
  getLoanDraws: vi.fn(),
  PLAID_SETTINGS_CHANGED_EVENT: 'plaidSettingsChanged'
}));

const draws = [
  { loanBalanceId: 3, transactionId: 318, date: '2026-10-06', amount: 4000, name: 'Poplar Canada Len' },
  { loanBalanceId: 3, transactionId: 320, date: '2026-10-20', amount: 100, name: 'Poplar Canada Len' },
  { loanBalanceId: 4, transactionId: 179, date: '2026-11-20', amount: 650, name: 'Poplar Canada Len' }
];

describe('groupDraws', () => {
  it('groups the draws by the balance entry they explain, keeping their order', () => {
    const grouped = groupDraws(draws);

    expect([...grouped.keys()]).toEqual([3, 4]);
    expect(grouped.get(3).map(d => d.transactionId)).toEqual([318, 320]);
    expect(groupDraws(undefined).size).toBe(0);
  });
});

describe('useLoanBankDraws', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads a line of credit\'s draws by balance entry', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getLoanDraws.mockResolvedValue({ draws });

    const { result } = renderHook(() => useLoanBankDraws(33, true));

    await waitFor(() => expect(result.current.draws.size).toBe(2));
    expect(getLoanDraws).toHaveBeenCalledWith(33, expect.any(Object));
    expect(result.current.draws.get(4)).toEqual([draws[2]]);
  });

  it('makes no bank calls for anything but a line of credit', async () => {
    const { result } = renderHook(() => useLoanBankDraws(33, false));

    await act(async () => {});
    expect(getPlaidStatus).not.toHaveBeenCalled();
    expect(getLoanDraws).not.toHaveBeenCalled();
    expect(result.current.draws.size).toBe(0);
  });

  it('never asks for draws while Plaid is not configured', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: false });

    const { result } = renderHook(() => useLoanBankDraws(33, true));

    await waitFor(() => expect(getPlaidStatus).toHaveBeenCalled());
    expect(getLoanDraws).not.toHaveBeenCalled();
    expect(result.current.draws.size).toBe(0);
  });

  it('is empty when loading fails, and reloads on a sync event and on request', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getLoanDraws.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useLoanBankDraws(33, true));
    await waitFor(() => expect(getLoanDraws).toHaveBeenCalledTimes(1));
    expect(result.current.draws.size).toBe(0);

    getLoanDraws.mockResolvedValue({ draws });
    act(() => { window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'plaid' } })); });
    await waitFor(() => expect(result.current.draws.size).toBe(2));

    getLoanDraws.mockResolvedValue({ draws: [] });
    await act(() => result.current.reload());
    await waitFor(() => expect(result.current.draws.size).toBe(0));
  });
});
