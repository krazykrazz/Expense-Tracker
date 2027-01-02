import { useQueries } from '@tanstack/react-query';
import { queryKeys } from '../queries/keys';
import { paymentMethodQuery } from '../queries/paymentMethods';
import { getCurrentCycleStatus } from '../services/creditCardApi';
import { statementDueNote } from '../utils/statementDueNote';

const cycleStatusQuery = (id) => ({
  queryKey: queryKeys.creditCards.cycleStatus(id),
  queryFn: ({ signal }) => getCurrentCycleStatus(id, { signal }),
  // The service already retries, and its error no longer says whether trying again would help
  retry: false
});

const statementBalanceOf = (cycleStatus) => (
  (cycleStatus?.hasActualBalance ? cycleStatus.actualBalance : cycleStatus?.calculatedBalance) ?? null
);

// A failed refresh keeps the old data; the row must show that as unknown rather than as today's figure
const loadedData = (query) => (query.isError ? undefined : query.data);

/**
 * What each card's row shows beyond the payment method list: the last statement and what this cycle adds.
 * A value that can't be loaded is null, so one failing card doesn't hide the others.
 *
 * @param {Array<object>} cards the cards on screen, since each one costs two requests on every change
 * @returns {{isLoading: boolean, summaries: Map<number, {statementBalance: number|null, statementNote: object|null,
 *   cycleBalance: number|null}>}} isLoading only covers each card's first load
 */
export function useCardSummaries(cards) {
  // Expenses added on this page change balances without invalidating queries yet, so showing the rows checks again
  const always = { refetchOnMount: 'always' };
  const methods = useQueries({ queries: cards.map(({ id }) => ({ ...paymentMethodQuery(id), ...always })) });
  const cycles = useQueries({ queries: cards.map(({ id }) => ({ ...cycleStatusQuery(id), ...always })) });

  return {
    isLoading: [...methods, ...cycles].some((query) => !query.isFetched),
    summaries: new Map(cards.map(({ id }, index) => {
      const method = loadedData(methods[index]);
      const statementBalance = statementBalanceOf(loadedData(cycles[index]));
      return [id, {
        statementBalance,
        statementNote: statementDueNote({
          statementAmount: statementBalance,
          remaining: method?.statement_balance,
          cycleStartDate: method?.current_cycle?.start_date,
          paymentDueDay: method?.payment_due_day
        }),
        // What this cycle will add to what is owed (the backend works it out from the projected balance at the cycle
        // end less what is still due on the last statement)
        cycleBalance: method?.current_cycle?.cycle_balance ?? null
      }];
    }))
  };
}
