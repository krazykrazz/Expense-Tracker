import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { getBankConnections, PLAID_SETTINGS_CHANGED_EVENT } from '../services/plaidApi';
import { groupBankLinks } from '../utils/bankAccountLink';
import { useSyncEvent } from './useSyncEvent';
import { usePlaidStatus, useReloadIfPlaidOn } from './usePlaidStatus';

/**
 * Bank accounts (Plaid) linked to something in the app, grouped by the id of what they link to: `paymentMethodId`
 * or `investmentId`. Returns an empty Map, without calling the bank endpoints, while Plaid is not configured, so
 * screens behave the same with or without Plaid. Failures also yield an empty Map (the badge is informational).
 * Reloads when settings change and on every `plaid` sync event (mappings can change in another tab); only the
 * newest load may update the links, so a slower earlier one can't overwrite them.
 * @param {'paymentMethodId'|'investmentId'} key
 * @param {(items: Array<object>, key: string) => *} [group] how the connections become the result (default: grouped by `key`)
 * @returns {Map<number, Array<object>>} see toBankLink
 */
export function useBankLinks(key, group = groupBankLinks) {
  const [status] = usePlaidStatus();
  const plaidOn = Boolean(status?.enabled);
  const empty = useMemo(() => group([], key), [key, group]);
  const [links, setLinks] = useState(empty);
  const requestRef = useRef(0);

  const load = useCallback(async (signal) => {
    if (!plaidOn) return;
    const request = ++requestRef.current;
    const current = () => request === requestRef.current && !signal?.aborted;
    try {
      const { items } = await getBankConnections({ signal });
      if (current()) setLinks(group(items, key));
    } catch (err) {
      if (err.name !== 'AbortError' && current()) setLinks(empty);
    }
  }, [plaidOn, key, group, empty]);

  const reload = useReloadIfPlaidOn(load);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    window.addEventListener(PLAID_SETTINGS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(PLAID_SETTINGS_CHANGED_EVENT, reload);
  }, [reload]);

  useSyncEvent('plaid', () => { reload(); });

  return plaidOn ? links : empty;
}

export default useBankLinks;
