import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { apiGet, ApiError } from '../utils/apiClient';
import { usePlaidStatus } from '../hooks/usePlaidStatus';
import { createQueryWrapper } from '../test-utils/queryWrapper';
import { createQueryClient } from './queryClient';

// The transport is mocked rather than the service, so retries added by either layer are counted
vi.mock('../utils/apiClient', async (importOriginal) => ({ ...await importOriginal(), apiGet: vi.fn() }));

const loadedStatus = async (wrapper) => {
  const view = renderHook(() => usePlaidStatus(), { wrapper });
  await waitFor(() => expect(view.result.current[0]).not.toBeNull());
  return view;
};

describe('query cache', () => {
  beforeEach(() => {
    apiGet.mockReset();
  });

  it('serves a late subscriber from the cache, and starts empty for the next provider (sign-out and back in)', async () => {
    apiGet.mockResolvedValue({ enabled: true });
    const wrapper = createQueryWrapper(createQueryClient());

    const first = await loadedStatus(wrapper);
    await loadedStatus(wrapper);
    expect(apiGet).toHaveBeenCalledTimes(1);
    first.unmount();

    apiGet.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => usePlaidStatus(), { wrapper: createQueryWrapper(createQueryClient()) });

    expect(result.current[0]).toBeNull();
    expect(apiGet).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['transient', 503, 3],
    ['permanent', 403, 1]
  ])('sends a %s failure (%i) %i times in total', async (_kind, status, attempts) => {
    apiGet.mockRejectedValue(new ApiError('failed', status));
    const { result } = renderHook(() => usePlaidStatus()[0], {
      wrapper: createQueryWrapper(createQueryClient({ retryDelay: 0 }))
    });

    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(attempts));
    await act(() => new Promise(resolve => setTimeout(resolve, 30)));

    expect(apiGet).toHaveBeenCalledTimes(attempts);
    expect(result.current).toBeNull();
  });
});
