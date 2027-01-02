import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createPaymentMethod,
  getActivePaymentMethods,
  getDisplayNames,
  getPaymentMethod,
  getPaymentMethods,
  setPaymentMethodActive,
  updatePaymentMethod
} from '../services/paymentMethodApi';
import { queryKeys } from './keys';
import { refreshChangedData } from './refreshChangedData';

/**
 * Stands in for a list that hasn't loaded. Always the same array, so an effect or memo that depends on the list
 * doesn't run on every render.
 */
export const NONE_LOADED = [];

const toNames = (methods) => methods.map((method) => method.display_name);

/**
 * Every payment method, inactive ones included, with balances and expense counts. Use it to label existing records;
 * to let the user choose a method, useActivePaymentMethods is lighter.
 * @param {Partial<import('@tanstack/react-query').UseQueryOptions>} [options]
 */
export const usePaymentMethodList = (options) => useQuery({
  queryKey: queryKeys.paymentMethods.list(),
  queryFn: ({ signal }) => getPaymentMethods({ signal }),
  ...options
});

const toLabels = (methods) => methods.map(({ id, display_name }) => ({ id, display_name }));

/** @returns {{id: number, display_name: string}[]} every method's id and name; a balance change doesn't re-render its users */
export const usePaymentMethodLabels = () => usePaymentMethodList({ select: toLabels }).data ?? NONE_LOADED;

/** @returns {string[]} every method's name, inactive ones included; empty until loaded */
export const usePaymentMethodNames = () => usePaymentMethodList({ select: toNames }).data ?? NONE_LOADED;

/**
 * The methods a new record can use.
 * @param {Partial<import('@tanstack/react-query').UseQueryOptions>} [options]
 */
export const useActivePaymentMethods = (options) => useQuery({
  queryKey: queryKeys.paymentMethods.active(),
  queryFn: ({ signal }) => getActivePaymentMethods({ signal }),
  ...options
});

/** Names already taken, for checking a new one. */
export const usePaymentMethodDisplayNames = (options) => useQuery({
  queryKey: queryKeys.paymentMethods.displayNames(),
  queryFn: ({ signal }) => getDisplayNames({ signal }),
  ...options
});

/** Query options for one method by id, active or not; its data is null when the method no longer exists. */
export const paymentMethodQuery = (id) => ({
  queryKey: queryKeys.paymentMethods.detail(id),
  queryFn: ({ signal }) => getPaymentMethod(id, { signal })
});

function usePaymentMethodMutation(mutationFn) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => { refreshChangedData(client, 'payment_method'); }
  });
}

/** Create a method, or update the one whose `id` is given. Variables: `{ id?: number, values: object }`. */
export const useSavePaymentMethod = () => usePaymentMethodMutation(
  ({ id, values }) => (id ? updatePaymentMethod(id, values) : createPaymentMethod(values))
);

/** Activate or deactivate a method. Variables: `{ id: number, isActive: boolean }`. */
export const useSetPaymentMethodActive = () => usePaymentMethodMutation(
  ({ id, isActive }) => setPaymentMethodActive(id, isActive)
);
