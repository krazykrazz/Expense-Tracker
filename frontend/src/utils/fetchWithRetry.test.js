import { describe, expect, test, vi } from 'vitest';
import { apiGetWithRetry } from './fetchWithRetry';

describe('apiGetWithRetry', () => {
  test('does not repeat a cancelled request', async () => {
    const aborted = new DOMException('The operation was aborted', 'AbortError');
    const get = vi.fn().mockRejectedValue(aborted);

    await expect(apiGetWithRetry(get, '/api/example', 'load example')).rejects.toBe(aborted);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
