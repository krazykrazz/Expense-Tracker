/** The key for one id, or the prefix shared by every id when none is given. */
const byId = (prefix, id) => (id === undefined ? prefix : [...prefix, id]);

/**
 * Every TanStack Query key in the app, so reads and invalidations can't drift apart. A key starts with the sync
 * routing type of its data (see useDataSync), which is how a change in another tab finds the queries to refresh.
 */
export const queryKeys = {
  plaid: {
    status: () => ['plaid', 'status']
  },
  paymentMethods: {
    list: () => ['payment_method', 'list'],
    active: () => ['payment_method', 'active'],
    displayNames: () => ['payment_method', 'displayNames'],
    detail: (id) => byId(['payment_method', 'detail'], id)
  },
  creditCards: {
    cycleStatus: (id) => byId(['credit_card', 'cycleStatus'], id)
  }
};
