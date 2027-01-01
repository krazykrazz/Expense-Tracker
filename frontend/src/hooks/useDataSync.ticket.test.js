/**
 * useDataSync with a password set: the stream is opened with a single-use ticket, never with the access token.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';
import { renderHook } from '../test-utils/queryWrapper';
import { useDataSync } from './useDataSync';

const authAwareFetch = vi.fn();

vi.mock('../utils/tabId.js', () => ({ getTabId: () => 'test-tab-id', TAB_ID: 'test-tab-id' }));
vi.mock('../utils/fetchProvider.js', () => ({ authAwareFetch: (...args) => authAwareFetch(...args) }));
// NOTE: vi.mock is hoisted — use string literals, not const references
vi.mock('../config.js', () => ({
  API_ENDPOINTS: {
    SYNC_EVENTS: 'http://localhost/api/sync/events',
    SYNC_TICKET: 'http://localhost/api/sync/ticket',
  },
}));

class MockEventSource {
  constructor(url) {
    this.url = url;
    this.closed = false;
    MockEventSource.instances.push(this);
  }
  close() { this.closed = true; }
  static instances = [];
}

const ticketResponse = (ticket = 'ticket-1') => ({ ok: true, status: 200, json: async () => ({ ticket, expiresInSeconds: 30 }) });
/** Let the ticket request and its promise chain settle. */
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

const callbacks = {
  refreshExpenses: vi.fn(),
  refreshBudgets: vi.fn(),
  refreshPeople: vi.fn(),
  refreshPaymentMethods: vi.fn(),
};
const gated = { ...callbacks, isPasswordRequired: true, getAccessToken: () => 'secret-access-token' };

function setHidden(hidden) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

beforeEach(() => {
  MockEventSource.instances = [];
  authAwareFetch.mockReset();
  vi.stubGlobal('EventSource', MockEventSource);
  vi.useFakeTimers();
});

afterEach(() => {
  setHidden(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useDataSync ticket flow', () => {
  test('without a password the stream opens at once, with no ticket request and no credentials in the URL', () => {
    renderHook(() => useDataSync({ ...callbacks, isPasswordRequired: false, getAccessToken: () => null }));

    expect(authAwareFetch).not.toHaveBeenCalled();
    expect(MockEventSource.instances.map(es => es.url)).toEqual(['http://localhost/api/sync/events']);
  });

  test('with a password it asks for a ticket (POST) and opens the stream with the ticket only', async () => {
    authAwareFetch.mockResolvedValue(ticketResponse('abc123'));

    renderHook(() => useDataSync(gated));
    expect(MockEventSource.instances).toHaveLength(0);
    await flush();

    expect(authAwareFetch).toHaveBeenCalledWith('http://localhost/api/sync/ticket', { method: 'POST' });
    expect(MockEventSource.instances.map(es => es.url)).toEqual(['http://localhost/api/sync/events?ticket=abc123']);
    expect(MockEventSource.instances[0].url).not.toContain('secret-access-token');
  });

  test('a failed ticket request reports disconnected and tries again after the backoff', async () => {
    authAwareFetch.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    authAwareFetch.mockResolvedValueOnce(ticketResponse('second'));

    const { result } = renderHook(() => useDataSync(gated));
    await flush();

    expect(result.current.connectionStatus).toBe('disconnected');
    expect(MockEventSource.instances).toHaveLength(0);

    await act(async () => { vi.advanceTimersByTime(3000); });
    await flush();

    expect(authAwareFetch).toHaveBeenCalledTimes(2);
    expect(MockEventSource.instances.map(es => es.url)).toEqual(['http://localhost/api/sync/events?ticket=second']);
  });

  test('a stream that drops asks for a fresh ticket (a ticket works once)', async () => {
    authAwareFetch.mockResolvedValueOnce(ticketResponse('one'));
    authAwareFetch.mockResolvedValueOnce(ticketResponse('two'));

    renderHook(() => useDataSync(gated));
    await flush();
    act(() => { MockEventSource.instances[0].onerror(); });
    await act(async () => { vi.advanceTimersByTime(3000); });
    await flush();

    expect(MockEventSource.instances.map(es => es.url)).toEqual([
      'http://localhost/api/sync/events?ticket=one',
      'http://localhost/api/sync/events?ticket=two',
    ]);
  });

  test('unmounting while the ticket is in flight opens nothing', async () => {
    let resolveTicket;
    authAwareFetch.mockReturnValue(new Promise((resolve) => { resolveTicket = resolve; }));

    const { unmount } = renderHook(() => useDataSync(gated));
    unmount();
    resolveTicket(ticketResponse());
    await flush();

    expect(MockEventSource.instances).toHaveLength(0);
  });

  test('hiding the tab while the ticket is in flight opens nothing', async () => {
    let resolveTicket;
    authAwareFetch.mockReturnValue(new Promise((resolve) => { resolveTicket = resolve; }));

    renderHook(() => useDataSync(gated));
    setHidden(true);
    resolveTicket(ticketResponse());
    await flush();

    expect(MockEventSource.instances).toHaveLength(0);
  });

  test('hide then show while the first ticket is in flight opens exactly one stream, with the newer ticket', async () => {
    const resolvers = [];
    authAwareFetch.mockImplementation(() => new Promise((resolve) => { resolvers.push(resolve); }));

    renderHook(() => useDataSync(gated));
    setHidden(true);
    setHidden(false);
    expect(resolvers).toHaveLength(2);

    resolvers[0](ticketResponse('stale'));
    resolvers[1](ticketResponse('fresh'));
    await flush();

    expect(MockEventSource.instances.map(es => es.url)).toEqual(['http://localhost/api/sync/events?ticket=fresh']);
  });
});
