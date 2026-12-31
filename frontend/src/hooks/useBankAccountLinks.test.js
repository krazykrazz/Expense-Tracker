import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitFor, act } from '@testing-library/react';
import { renderHook } from '../test-utils/queryWrapper';
import { useBankAccountLinks } from './useBankAccountLinks';
import { useInvestmentBankLinks } from './useInvestmentBankLinks';
import { useTrackedBankAccounts } from './useTrackedBankAccounts';
import { getPlaidStatus, getBankConnections } from '../services/plaidApi';

vi.mock('../services/plaidApi', () => ({
  getPlaidStatus: vi.fn(),
  getBankConnections: vi.fn(),
  PLAID_SETTINGS_CHANGED_EVENT: 'plaid-settings-changed',
}));

const items = [
  {
    id: 1, institutionName: 'Wealthsimple', status: 'stale', bankUpdatedAt: '2026-11-03T21:11:14Z', accounts: [
      { id: 10, name: 'Chequing', mask: '5070', type: 'depository', paymentMethodId: 2, currentBalance: 700.52, availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: '2026-11-08T17:10:00.993Z' },
      { id: 11, name: 'Savings', mask: '9999', paymentMethodId: null, currentBalance: 5 }
    ]
  },
  { id: 2, institutionName: 'RBC', accounts: [{ id: 20, name: 'Visa', mask: '1111', paymentMethodId: 2 }] }
];

describe('useBankAccountLinks', () => {
  beforeEach(() => vi.clearAllMocks());

  it('never calls the bank endpoints while Plaid is not configured', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: false });

    const { result } = renderHook(() => useBankAccountLinks());

    await waitFor(() => expect(getPlaidStatus).toHaveBeenCalled());
    expect(getBankConnections).not.toHaveBeenCalled();
    expect(result.current.size).toBe(0);
  });

  it('groups mapped accounts by payment method and skips unmapped ones, carrying the stored balance', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getBankConnections.mockResolvedValue({ items });

    const { result } = renderHook(() => useBankAccountLinks());

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.get(2)).toEqual([
      {
        institutionName: 'Wealthsimple', accountName: 'Chequing', mask: '5070', accountType: 'depository',
        currentBalance: 700.52, availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: '2026-11-08T17:10:00.993Z',
        bankStatus: 'stale', bankUpdatedAt: '2026-11-03T21:11:14Z'
      },
      {
        institutionName: 'RBC', accountName: 'Visa', mask: '1111', accountType: null,
        currentBalance: null, availableBalance: null, balanceCurrency: null, balanceAsOf: null,
        bankStatus: 'ok', bankUpdatedAt: null
      }
    ]);
  });

  it('yields no links when loading fails, and reloads when Plaid settings change', async () => {
    getPlaidStatus.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useBankAccountLinks());
    await waitFor(() => expect(getPlaidStatus).toHaveBeenCalledTimes(1));
    expect(result.current.size).toBe(0);

    getPlaidStatus.mockResolvedValue({ enabled: true });
    getBankConnections.mockResolvedValue({ items });
    act(() => { window.dispatchEvent(new CustomEvent('plaid-settings-changed')); });

    await waitFor(() => expect(result.current.size).toBe(1));
  });

  it('keeps the newest links when an earlier, slower load fails last', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    let failFirst;
    getBankConnections
      .mockReturnValueOnce(new Promise((resolve, reject) => { failFirst = reject; }))
      .mockResolvedValueOnce({ items });
    const { result } = renderHook(() => useBankAccountLinks());
    await waitFor(() => expect(getBankConnections).toHaveBeenCalledTimes(1));

    act(() => { window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'plaid' } })); });
    await waitFor(() => expect(result.current.size).toBe(1));
    await act(async () => { failFirst(new Error('offline')); });

    expect(result.current.size).toBe(1);
  });
});

describe('useInvestmentBankLinks (spec 4.1a)', () => {
  beforeEach(() => vi.clearAllMocks());

  const investmentItems = [
    {
      id: 1, institutionName: 'Wealthsimple', status: 'ok', bankUpdatedAt: '2026-11-20T10:31:09Z', accounts: [
        { id: 1, name: 'RRSP', mask: '3B49', type: 'investment', subtype: 'rrsp', investmentId: 5, paymentMethodId: null, currentBalance: 186331.54567054, balanceCurrency: 'CAD', balanceAsOf: '2026-11-20T11:14:43.695Z' },
        { id: 2, name: 'RRSP', mask: 'C649', type: 'investment', subtype: 'rrsp', investmentId: 5, paymentMethodId: null, currentBalance: 0, balanceCurrency: 'CAD', balanceAsOf: '2026-11-20T11:14:43.714Z' },
        { id: 3, name: 'Spousal RRSP', mask: 'X140', type: 'investment', investmentId: 6, currentBalance: 92280.32 },
        { id: 4, name: 'RESP', mask: 'FCQ3', type: 'investment', investmentId: null, paymentMethodId: null, currentBalance: 8117.07 },
        { id: 5, name: 'Shared', mask: '5070', type: 'depository', paymentMethodId: 8, investmentId: null, currentBalance: 725.87 }
      ]
    }
  ];

  it('groups the accounts by the investment they are linked to, leaving out unlinked and payment-method accounts', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getBankConnections.mockResolvedValue({ items: investmentItems });

    const { result } = renderHook(() => useInvestmentBankLinks());

    await waitFor(() => expect(result.current.size).toBe(2));
    expect([...result.current.keys()]).toEqual([5, 6]);
    expect(result.current.get(5).map(link => link.mask)).toEqual(['3B49', 'C649']);
    expect(result.current.get(5)[0]).toEqual({
      institutionName: 'Wealthsimple', accountName: 'RRSP', mask: '3B49', accountType: 'investment',
      currentBalance: 186331.54567054, availableBalance: null, balanceCurrency: 'CAD', balanceAsOf: '2026-11-20T11:14:43.695Z',
      bankStatus: 'ok', bankUpdatedAt: '2026-11-20T10:31:09Z'
    });
  });

  it('never calls the bank endpoints while Plaid is not configured', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: false });

    const { result } = renderHook(() => useInvestmentBankLinks());

    await waitFor(() => expect(getPlaidStatus).toHaveBeenCalled());
    expect(getBankConnections).not.toHaveBeenCalled();
    expect(result.current.size).toBe(0);
  });

  it('reloads on a sync event so a linked balance stays current', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getBankConnections.mockResolvedValueOnce({ items: [] });
    const { result } = renderHook(() => useInvestmentBankLinks());
    await waitFor(() => expect(getBankConnections).toHaveBeenCalledTimes(1));
    expect(result.current.size).toBe(0);

    getBankConnections.mockResolvedValue({ items: investmentItems });
    act(() => { window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'plaid' } })); });

    await waitFor(() => expect(result.current.size).toBe(2));
  });
});

describe('useTrackedBankAccounts', () => {
  beforeEach(() => vi.clearAllMocks());

  const savingsItems = [{
    id: 1, institutionName: 'Wealthsimple', status: 'ok', bankUpdatedAt: '2026-12-11T10:00:00Z', accounts: [
      { id: 1, name: 'Savings', mask: '4421', type: 'depository', showBalance: 1, paymentMethodId: null, currentBalance: 5000, balanceCurrency: 'CAD', balanceAsOf: '2026-12-11T11:00:00Z' },
      { id: 2, name: 'Property Tax', mask: '7943', type: 'depository', showBalance: 0, paymentMethodId: null, currentBalance: 0 },
      { id: 3, name: 'Shared', mask: '5070', type: 'depository', showBalance: 1, paymentMethodId: 8, currentBalance: 725.87 },
      { id: 4, name: 'Credit Card', mask: 'KL54', type: 'credit', showBalance: 1, paymentMethodId: null, currentBalance: 10 }
    ]
  }];

  it('lists only the deposit accounts set to show their balance that no payment method uses', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getBankConnections.mockResolvedValue({ items: savingsItems });

    const { result } = renderHook(() => useTrackedBankAccounts());

    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(result.current[0]).toMatchObject({ accountId: 1, accountName: 'Savings', mask: '4421', currentBalance: 5000, institutionName: 'Wealthsimple' });
  });

  it('lists the deposit and investment accounts set to show their balance that nothing else uses', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: true });
    getBankConnections.mockResolvedValue({
      items: [{
        ...savingsItems[0],
        accounts: [
          ...savingsItems[0].accounts,
          { id: 5, name: 'Sample Savings', mask: 'S602', type: 'investment', subtype: 'brokerage', showBalance: 1, investmentId: null, paymentMethodId: null, currentBalance: 1000 },
          { id: 6, name: 'RRSP', mask: '3B49', type: 'investment', subtype: 'rrsp', showBalance: 1, investmentId: 5, paymentMethodId: null, currentBalance: 187000 }
        ]
      }]
    });

    const { result } = renderHook(() => useTrackedBankAccounts());

    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(result.current.map(account => account.mask)).toEqual(['4421', 'S602']);
  });

  it('is empty, without calling the bank endpoints, while Plaid is not configured', async () => {
    getPlaidStatus.mockResolvedValue({ enabled: false });

    const { result } = renderHook(() => useTrackedBankAccounts());

    await waitFor(() => expect(getPlaidStatus).toHaveBeenCalled());
    expect(getBankConnections).not.toHaveBeenCalled();
    expect(result.current).toEqual([]);
  });
});
