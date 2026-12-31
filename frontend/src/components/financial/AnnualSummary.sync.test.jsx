import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { connectDataSync } from '../../test-utils/dataSync';

const mockFetch = vi.fn();
vi.mock('../../utils/fetchProvider', () => ({
  authAwareFetch: (...args) => mockFetch(...args),
  getFetchFn: () => mockFetch,
  getNativeFetch: () => mockFetch,
  setFetchFn: vi.fn()
}));

import AnnualSummary from './AnnualSummary';

const respondWithIncome = (totalIncome) => mockFetch.mockImplementation(async () => ({
  ok: true,
  json: async () => ({
    totalExpenses: 100, totalFixedExpenses: 0, totalVariableExpenses: 100, totalIncome, netIncome: totalIncome - 100,
    averageMonthly: 100, monthlyTotals: [], byCategory: {}, byMethod: {}
  })
}));

describe('AnnualSummary live refresh', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reloads when income changes elsewhere', async () => {
    respondWithIncome(15000);
    const remoteChange = connectDataSync();
    const { container } = render(<AnnualSummary year={2024} />);
    await waitFor(() => expect(container.querySelector('.income-card')).toHaveTextContent('15,000.00'));

    respondWithIncome(16000);
    await remoteChange('income');

    await waitFor(() => expect(container.querySelector('.income-card')).toHaveTextContent('16,000.00'));
  });

  it('keeps last year on screen when a background reload cannot fetch it', async () => {
    respondWithIncome(15000);
    const remoteChange = connectDataSync();
    const { container } = render(<AnnualSummary year={2024} />);
    await waitFor(() => expect(container.querySelector('.income-card')).toHaveTextContent('15,000.00'));
    const before = container.textContent;

    const respond = mockFetch.getMockImplementation();
    mockFetch.mockImplementation(async (url) => (String(url).includes('year=2023') ? { ok: false } : respond(url)));
    await remoteChange('income');

    expect(container.textContent).toBe(before);
  });
});
