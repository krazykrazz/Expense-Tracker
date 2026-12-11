import { useState, useEffect, useCallback, useRef } from 'react';
import { getPlaidStatus, getLoanDraws } from '../services/plaidApi';
import { useSyncEvent } from './useSyncEvent';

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
  const [draws, setDraws] = useState(() => new Map());
  const requestRef = useRef(0);

  const load = useCallback(async (signal) => {
    const request = ++requestRef.current;
    const current = () => request === requestRef.current && !signal?.aborted;
    if (!enabled || !loanId) {
      if (current()) setDraws(new Map());
      return;
    }
    try {
      const status = await getPlaidStatus({ signal });
      if (!status || !status.enabled) {
        if (current()) setDraws(new Map());
        return;
      }
      const result = await getLoanDraws(loanId, { signal });
      if (current()) setDraws(groupDraws(result.draws));
    } catch (err) {
      if (err.name !== 'AbortError' && current()) setDraws(new Map());
    }
  }, [loanId, enabled]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useSyncEvent('plaid', () => { load(); });

  const reload = useCallback(() => load(), [load]);
  return { draws, reload };
}

export default useLoanBankDraws;
