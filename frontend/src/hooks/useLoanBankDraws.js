import { useState, useEffect, useCallback, useRef } from 'react';
import { getLoanDraws } from '../services/plaidApi';
import { useSyncEvent } from './useSyncEvent';
import { usePlaidStatus, useReloadIfPlaidOn } from './usePlaidStatus';

const EMPTY = new Map();

/** The draws grouped by the balance entry they explain. */
export const groupDraws = (draws) => {
  const grouped = new Map();
  for (const draw of draws || []) {
    const list = grouped.get(draw.loanBalanceId) || [];
    list.push(draw);
    grouped.set(draw.loanBalanceId, list);
  }
  return grouped;
};

/**
 * The lender's deposits (draws) linked to a line of credit's balance entries (spec 3.10), by balance entry id.
 * Empty, without calling the bank endpoints, while Plaid is not configured or when `enabled` is false (anything but
 * a line of credit). Reloads on every `plaid` sync event (a deposit linked or unlinked in another tab); only the
 * newest load may update the draws.
 * @param {number|null|undefined} loanId
 * @param {boolean} [enabled]
 * @returns {{draws: Map<number, Array<{loanBalanceId: number, transactionId: number, date: string, amount: number, name: string}>>,
 *   reload: () => Promise<void>}}
 */
export function useLoanBankDraws(loanId, enabled = true) {
  const wanted = enabled && Boolean(loanId);
  const [status] = usePlaidStatus({ enabled: wanted });
  const active = wanted && Boolean(status?.enabled);
  const [draws, setDraws] = useState(() => new Map());
  const requestRef = useRef(0);

  const load = useCallback(async (signal) => {
    if (!active) return;
    const request = ++requestRef.current;
    const current = () => request === requestRef.current && !signal?.aborted;
    try {
      const result = await getLoanDraws(loanId, { signal });
      if (current()) setDraws(groupDraws(result.draws));
    } catch (err) {
      if (err.name !== 'AbortError' && current()) setDraws(new Map());
    }
  }, [loanId, active]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const reloadAfterBankChange = useReloadIfPlaidOn(load);
  useSyncEvent('plaid', () => { if (active) reloadAfterBankChange(); });

  const reload = useCallback(() => load(), [load]);
  return { draws: active ? draws : EMPTY, reload };
}

export default useLoanBankDraws;
