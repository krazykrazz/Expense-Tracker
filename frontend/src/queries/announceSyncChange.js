import { refreshQueries } from './refreshQueries';

/**
 * Tell the app that another tab or device changed data of one type: queries under that key are refetched, and screens
 * that don't read through queries yet hear the window event (see useSyncEvent).
 *
 * @param {import('@tanstack/react-query').QueryClient} client
 * @param {string} entityType - routing key
 */
export function announceSyncChange(client, entityType) {
  refreshQueries(client, [entityType]);
  window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType } }));
}
