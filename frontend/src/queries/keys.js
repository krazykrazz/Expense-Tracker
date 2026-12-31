/**
 * Every TanStack Query key in the app, so reads and invalidations can't drift apart. A key starts with the sync
 * routing type of its data (see useDataSync), which is how a change in another tab finds the queries to refresh.
 */
export const queryKeys = {
  plaid: {
    status: () => ['plaid', 'status']
  }
};
