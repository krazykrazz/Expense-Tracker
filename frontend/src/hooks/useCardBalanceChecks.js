import { useState, useEffect, useCallback, useRef } from 'react';
import { getCardBalanceChecks, PLAID_SETTINGS_CHANGED_EVENT } from '../services/plaidApi';
import { useSyncEvent } from './useSyncEvent';
import { usePlaidStatus, useReloadIfPlaidOn } from './usePlaidStatus';

const EMPTY = new Map();

/**
 * Bank vs tracker balance check for each credit card linked to a bank account (Plaid), keyed by payment
 * method id. Empty without calling the bank endpoints while Plaid is not configured, and on failure, so
 * screens behave the same with or without Plaid.
 * Reloads after bank syncs and credit card changes in any tab, and whenever `refreshKey` changes (pass the
 * data the screen already reloads, e.g. its payment method list, so a new expense or payment re-checks). Only
 * the newest load may update the checks, so a slower earlier one can't overwrite them.
 * @param {*} [refreshKey]
 * @param {boolean} [enabled=true] false: no requests, empty Map (e.g. a view that is mounted but closed)
 * @returns {Map<number, object>}
 */
export function useCardBalanceChecks(refreshKey, enabled = true) {
  const [status] = usePlaidStatus({ enabled });
  const active = enabled && Boolean(status?.enabled);
  const [checks, setChecks] = useState(() => new Map());
  const requestRef = useRef(0);

  const load = useCallback(async (signal) => {
    const request = ++requestRef.current;
    const current = () => request === requestRef.current && !signal?.aborted;
    try {
      const { cards } = await getCardBalanceChecks({ signal });
      if (current()) setChecks(new Map((cards || []).map(card => [card.paymentMethodId, card])));
    } catch (err) {
      if (err.name !== 'AbortError' && current()) setChecks(new Map());
    }
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, refreshKey, active]);

  const reloadAfterBankChange = useReloadIfPlaidOn(load);

  useEffect(() => {
    if (!active) return undefined;
    window.addEventListener(PLAID_SETTINGS_CHANGED_EVENT, reloadAfterBankChange);
    return () => window.removeEventListener(PLAID_SETTINGS_CHANGED_EVENT, reloadAfterBankChange);
  }, [reloadAfterBankChange, active]);

  useSyncEvent('plaid', () => { if (active) reloadAfterBankChange(); });
  useSyncEvent('credit_card', () => { if (active) load(); });

  return active ? checks : EMPTY;
}

export default useCardBalanceChecks;
