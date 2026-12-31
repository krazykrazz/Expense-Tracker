// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/apiClient.js', () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
  logApiError: vi.fn()
}));

import { apiGet } from '../utils/apiClient.js';
import { getBankConnections } from './plaidApi';

describe('getBankConnections', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiGet.mockReset();
  });
  // Each test ends its task, so the next one never joins a request from a previous test
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('the Financial page\'s bank hooks share one request per task, each getting its own copy', async () => {
    apiGet.mockResolvedValue({ items: [{ id: 1, accounts: [{ id: 7, showBalance: 0 }] }] });

    const [links, investments, savings] = await Promise.all([
      getBankConnections({ signal: new AbortController().signal }),
      getBankConnections({ signal: new AbortController().signal }),
      getBankConnections()
    ]);

    expect(apiGet).toHaveBeenCalledTimes(1);
    expect(investments).toEqual(links);
    links.items[0].accounts[0].showBalance = 1;
    expect(savings.items[0].accounts[0].showBalance).toBe(0);
  });

  it("aborting one caller's signal rejects only that caller", async () => {
    let resolve;
    apiGet.mockReturnValue(new Promise(r => { resolve = r; }));
    const controller = new AbortController();

    const aborted = getBankConnections({ signal: controller.signal });
    const other = getBankConnections();
    controller.abort();
    resolve({ items: [] });

    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    await expect(other).resolves.toEqual({ items: [] });
  });

  it('rejects at once for a signal already aborted, without a request', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(getBankConnections({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('a failed request is not reused by the next task', async () => {
    apiGet.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [] });

    await expect(getBankConnections()).rejects.toThrow('offline');
    vi.runAllTimers();
    await expect(getBankConnections()).resolves.toEqual({ items: [] });
  });

  it('asks again after a sync event in a later task', async () => {
    apiGet.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({ items: [{ id: 1, accounts: [] }] });

    await getBankConnections();
    vi.runAllTimers();

    expect(await getBankConnections()).toEqual({ items: [{ id: 1, accounts: [] }] });
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
});
