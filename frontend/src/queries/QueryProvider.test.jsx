import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import * as plaidApi from '../services/plaidApi';
import { usePlaidStatus } from '../hooks/usePlaidStatus';
import { createQueryWrapper } from '../test-utils/queryWrapper';
import { createQueryClient } from './queryClient';
import { ApiError } from '../utils/apiClient';

vi.mock('../services/plaidApi', async (importOriginal) => ({ ...await importOriginal(), getPlaidStatus: vi.fn() }));

const loadedStatus = async (wrapper) => {
  const view = renderHook(() => usePlaidStatus(), { wrapper });
  await waitFor(() => expect(view.result.current[0]).not.toBeNull());
  return view;
};

describe('query cache', () => {
  beforeEach(() => {
    plaidApi.getPlaidStatus.mockReset();
  });

  it('serves a late subscriber from the cache, and starts empty for the next provider (sign-out and back in)', async () => {
    plaidApi.getPlaidStatus.mockResolvedValue({ enabled: true });
    const wrapper = createQueryWrapper(createQueryClient());

    const first = await loadedStatus(wrapper);
    await loadedStatus(wrapper);
    expect(plaidApi.getPlaidStatus).toHaveBeenCalledTimes(1);
    first.unmount();

    plaidApi.getPlaidStatus.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => usePlaidStatus(), { wrapper: createQueryWrapper(createQueryClient()) });

    expect(result.current[0]).toBeNull();
    expect(plaidApi.getPlaidStatus).toHaveBeenCalledTimes(2);
  });

  it('retries a transient failure twice and any other failure not at all', () => {
    const retry = createQueryClient().getDefaultOptions().queries.retry;
    const unavailable = new ApiError('unavailable', 503);

    expect([0, 1, 2].map(count => retry(count, unavailable))).toEqual([true, true, false]);
    expect(retry(0, new ApiError('forbidden', 403))).toBe(false);
  });
});
