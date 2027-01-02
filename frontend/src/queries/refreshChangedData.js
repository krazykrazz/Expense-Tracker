import { queryKeys } from './keys';
import { refreshQueries } from './refreshQueries';

/** Queries stored under one type whose result the server works out from another: card balances come from expenses. */
const DERIVED_QUERIES = {
  expense: [
    queryKeys.paymentMethods.list(),
    queryKeys.paymentMethods.detail(),
    queryKeys.creditCards.cycleStatus()
  ],
  credit_card: [queryKeys.paymentMethods.list(), queryKeys.paymentMethods.detail()],
  payment_method: [queryKeys.creditCards.cycleStatus()]
};

/**
 * Refresh every query that data of one type feeds. Mutations call this after a successful write, and a change from
 * another tab arrives here through announceSyncChange, so both refresh the same things.
 * @param {import('@tanstack/react-query').QueryClient} client
 * @param {string} entityType - sync routing type of the data that changed
 */
export function refreshChangedData(client, entityType) {
  [[entityType], ...(DERIVED_QUERIES[entityType] ?? [])].forEach((queryKey) => refreshQueries(client, queryKey));
}
