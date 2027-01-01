import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { renderHook } from './queryWrapper';
import { useDataSync } from '../hooks/useDataSync';

/**
 * Runs the real useDataSync against a fake event stream, so a test can show that a change made elsewhere reaches a
 * mounted screen. Call `vi.unstubAllGlobals()` afterwards.
 *
 * @returns {(entityType: string) => Promise<void>} deliver one change as another tab would send it
 */
export function connectDataSync() {
  let stream;
  vi.stubGlobal('EventSource', class {
    constructor() { stream = this; }
    close() {}
  });
  renderHook(() => useDataSync({}));
  act(() => { stream.onopen(); });

  return async (entityType) => {
    await act(async () => {
      stream.onmessage({ data: JSON.stringify({ entityType, tabId: 'another-tab' }) });
      // useDataSync debounces bursts of the same type for 500ms
      await new Promise((resolve) => setTimeout(resolve, 550));
    });
  };
}
