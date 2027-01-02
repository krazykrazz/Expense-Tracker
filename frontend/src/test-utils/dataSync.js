import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { createTestQueryClient, renderHook } from './queryWrapper';
import { useDataSync } from '../hooks/useDataSync';

/**
 * Runs the real useDataSync against a fake event stream, so a test can show that a change made elsewhere reaches a
 * mounted screen. Call `vi.unstubAllGlobals()` afterwards.
 *
 * A screen that reads through queries must share its cache: `render(ui, { client: remoteChange.client })`.
 *
 * @returns {((entityType: string) => Promise<void>) & {client: import('@tanstack/react-query').QueryClient}} deliver one
 *   change as another tab would send it
 */
export function connectDataSync() {
  let stream;
  const client = createTestQueryClient();
  vi.stubGlobal('EventSource', class {
    constructor() { stream = this; }
    close() {}
  });
  renderHook(() => useDataSync({}), { client });
  act(() => { stream.onopen(); });

  const remoteChange = async (entityType) => {
    await act(async () => {
      stream.onmessage({ data: JSON.stringify({ entityType, tabId: 'another-tab' }) });
      // useDataSync debounces bursts of the same type for 500ms
      await new Promise((resolve) => setTimeout(resolve, 550));
    });
  };
  return Object.assign(remoteChange, { client });
}
