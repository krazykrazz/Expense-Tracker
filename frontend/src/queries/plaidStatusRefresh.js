import { PLAID_SETTINGS_CHANGED_EVENT } from '../services/plaidApi';
import { queryKeys } from './keys';

/**
 * Fetch the Plaid status again after a change. A request already in flight may predate the change, so it is cancelled
 * rather than reused; several calls in the same task still end in one request.
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {Promise<void>} settles once the new status (or its failure) is in the cache
 */
export function refreshPlaidStatus(client) {
  const filters = { queryKey: queryKeys.plaid.status() };
  // invalidateQueries alone would join a first load that is still in flight, hence the explicit cancel
  return client.cancelQueries(filters).then(() => client.invalidateQueries(filters, { cancelRefetch: false }));
}

/**
 * Refresh the status on the two window events that announce a bank import change. Subscribed once per client: a
 * listener in each consumer would send a request per consumer.
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {() => void} unsubscribe
 */
export function subscribePlaidStatusRefresh(client) {
  const onSync = (event) => {
    if (event.detail?.entityType === 'plaid') refreshPlaidStatus(client);
  };
  const onSettingsChanged = () => refreshPlaidStatus(client);

  window.addEventListener('syncEvent', onSync);
  window.addEventListener(PLAID_SETTINGS_CHANGED_EVENT, onSettingsChanged);
  return () => {
    window.removeEventListener('syncEvent', onSync);
    window.removeEventListener(PLAID_SETTINGS_CHANGED_EVENT, onSettingsChanged);
  };
}
