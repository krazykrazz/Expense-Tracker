import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getPlaidStatus } from '../services/plaidApi';
import { queryKeys } from '../queries/keys';
import { refreshPlaidStatus } from '../queries/plaidStatusRefresh';

/**
 * Plaid status for UI that reacts to bank connections: `null` until first loaded, `{ enabled: false }` when Plaid isn't
 * configured. A failed refresh keeps the last answer, so an open screen doesn't vanish. All callers share one cached
 * copy, which QueryProvider refreshes when Plaid settings change and on any `plaid` sync event (sync results, sync
 * failures, reconnects), so a bank that needs the user shows up without a reload.
 * @param {{enabled?: boolean}} [options] enabled false: don't request it (the caller has no use for it)
 * @returns {[object|null, () => void, number]} status; a reload for changes made in this tab (the server doesn't send
 *   a tab its own sync events); and the time of the last successful answer. Hooks that load bank data reload when
 *   that time changes, so they never ask a bank endpoint before knowing Plaid is still on (it answers 503 when off).
 */
export function usePlaidStatus({ enabled = true } = {}) {
  const client = useQueryClient();
  const { data, dataUpdatedAt } = useQuery({
    queryKey: queryKeys.plaid.status(),
    queryFn: ({ signal }) => getPlaidStatus({ signal }),
    enabled
  });

  const reload = useCallback(() => { refreshPlaidStatus(client); }, [client]);

  return [data ?? null, reload, dataUpdatedAt];
}

/** Rows waiting in the Inbox (To review); also without Plaid keys when cards are imported from files only. */
export const inboxToReviewCount = (status) => (status && status.toReview > 0 ? status.toReview : 0);

/** True when the Bank Import entry should show without Plaid keys: some card is imported from files only (spec 2.9). */
export const hasFileOnlyAccounts = (status) => Boolean(status && !status.enabled && status.fileAccounts > 0);

/** Banks the user has to act on (log in again, or removed at the bank); empty without Plaid. */
export const banksNeedingAttention = (status) => (status && status.enabled && status.needsAttention) || [];

/** Banks Plaid has had no new data from for hours (nothing for the user to do); empty without Plaid. */
export const banksWithStaleData = (status) => (status && status.enabled && status.staleData) || [];

export default usePlaidStatus;
