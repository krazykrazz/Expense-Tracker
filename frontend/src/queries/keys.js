/** Every TanStack Query key in the app, so reads and invalidations can't drift apart. */
export const queryKeys = {
  plaid: {
    status: () => ['plaid', 'status']
  }
};
