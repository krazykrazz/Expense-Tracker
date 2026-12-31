import { useEffect, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from './queryClient';
import { subscribePlaidStatusRefresh } from './plaidStatusRefresh';

/**
 * Owns one query cache for as long as it is mounted. The app mounts it inside the auth gate, so logging out discards
 * everything the session cached.
 * @param {{children: React.ReactNode, client?: import('@tanstack/react-query').QueryClient}} props client: tests only
 */
export function QueryProvider({ children, client }) {
  const [queryClient] = useState(() => client ?? createQueryClient());

  useEffect(() => subscribePlaidStatusRefresh(queryClient), [queryClient]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

export default QueryProvider;
