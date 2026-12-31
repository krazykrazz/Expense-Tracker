import { QueryClient } from '@tanstack/react-query';
import { isRetryableError, RETRY_CONFIG } from '../utils/fetchWithRetry';

const STALE_TIME_MS = 30_000;

/**
 * The app's QueryClient. Queries retry transient failures only; mutations never retry, since repeating a write can
 * duplicate it.
 * @param {import('@tanstack/react-query').QueryObserverOptions} [queryOverrides] tests turn retries off
 */
export function createQueryClient(queryOverrides = {}) {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        retry: (failureCount, error) => failureCount < RETRY_CONFIG.maxRetries && isRetryableError(error),
        // A returning tab is already covered: useDataSync reconnects and announces every entity type
        refetchOnWindowFocus: false,
        // The server is often on the LAN: the browser reporting "offline" doesn't mean it is unreachable
        networkMode: 'always',
        ...queryOverrides
      },
      mutations: { retry: false, networkMode: 'always' }
    }
  });
}
