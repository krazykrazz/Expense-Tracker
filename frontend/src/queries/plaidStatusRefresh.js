import { PLAID_SETTINGS_CHANGED_EVENT } from '../services/plaidApi';
import { queryKeys } from './keys';
import { refreshQueries } from './refreshQueries';

/** @param {import('@tanstack/react-query').QueryClient} client */
export function refreshPlaidStatus(client) {
  refreshQueries(client, queryKeys.plaid.status());
}

/**
 * Refresh the status when Plaid settings are changed (a sync event from another tab is handled by useDataSync).
 * Subscribed once per client: a listener in each consumer would send a request per consumer.
 * @param {import('@tanstack/react-query').QueryClient} client
 * @returns {() => void} unsubscribe
 */
export function subscribePlaidStatusRefresh(client) {
  const onSettingsChanged = () => refreshPlaidStatus(client);

  window.addEventListener(PLAID_SETTINGS_CHANGED_EVENT, onSettingsChanged);
  return () => window.removeEventListener(PLAID_SETTINGS_CHANGED_EVENT, onSettingsChanged);
}
