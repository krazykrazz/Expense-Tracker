import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NONE_LOADED, paymentMethodQuery, useActivePaymentMethods } from '../queries/paymentMethods';
import { queryKeys } from '../queries/keys';
import { createLogger } from '../utils/logger';

const logger = createLogger('usePaymentMethods');

// localStorage key for payment method persistence
// Stores payment_method_id (number as string)
const LAST_PAYMENT_METHOD_KEY = 'expense-tracker-last-payment-method-id';

// Legacy localStorage key for migration (string-based method name)
const LEGACY_PAYMENT_METHOD_KEY = 'expense-tracker-last-payment-method';

// Default payment method ID when no saved value exists
// ID 1 corresponds to "Cash" in the migrated payment_methods table
const DEFAULT_PAYMENT_METHOD_ID = 1;

/**
 * Get the last used payment method ID from localStorage.
 * Includes migration logic for legacy string-based localStorage values.
 *
 * @param {Array} paymentMethods - Available payment methods for validation/migration
 * @returns {number|null} The last used payment method ID or null
 */
const getLastPaymentMethodId = (paymentMethods = []) => {
  try {
    // First try the new ID-based key
    const savedId = localStorage.getItem(LAST_PAYMENT_METHOD_KEY);
    if (savedId) {
      const id = parseInt(savedId, 10);
      // Validate that the ID exists in available payment methods
      if (paymentMethods.some(pm => pm.id === id)) {
        return id;
      }
    }

    // Migration: Check for legacy string-based value
    const legacyMethod = localStorage.getItem(LEGACY_PAYMENT_METHOD_KEY);
    if (legacyMethod && paymentMethods.length > 0) {
      // Find the payment method by display_name
      const matchingMethod = paymentMethods.find(pm => pm.display_name === legacyMethod);
      if (matchingMethod) {
        // Migrate to new format
        localStorage.setItem(LAST_PAYMENT_METHOD_KEY, matchingMethod.id.toString());
        localStorage.removeItem(LEGACY_PAYMENT_METHOD_KEY);
        return matchingMethod.id;
      }
    }
  } catch (error) {
    logger.error('Failed to read payment method from localStorage:', error);
  }
  return null;
};

/**
 * Save the payment method ID to localStorage.
 *
 * @param {number} paymentMethodId - The payment method ID to save
 */
const saveLastPaymentMethodId = (paymentMethodId) => {
  try {
    localStorage.setItem(LAST_PAYMENT_METHOD_KEY, paymentMethodId.toString());
  } catch (error) {
    logger.error('Failed to save payment method to localStorage:', error);
  }
};

/**
 * The payment methods a form offers, plus the last-used method remembered in localStorage.
 *
 * A method the form already holds stays available when it isn't active: the one saved on the expense being edited, or
 * the chosen one when it is deactivated elsewhere while the form is open.
 *
 * @param {Object} [options]
 * @param {number|null} [options.expensePaymentMethodId=null] - Method saved on the expense being edited
 * @param {number|null} [options.selectedPaymentMethodId=null] - Method chosen in the form
 * @returns {Object}
 */
function usePaymentMethods({ expensePaymentMethodId = null, selectedPaymentMethodId = null } = {}) {
  const client = useQueryClient();
  const { data, isPending, isFetching, isError, isLoadingError } = useActivePaymentMethods();
  const paymentMethods = data ?? NONE_LOADED;

  const isInactive = (id) => Boolean(data && id) && !data.some(method => method.id === id);
  const inactiveId = [selectedPaymentMethodId, expensePaymentMethodId].find(isInactive) ?? null;
  const inactive = useQuery({ ...paymentMethodQuery(inactiveId), enabled: inactiveId !== null });
  // The full list usually knows the method already, so the form isn't left without its type while the lookup runs or fails
  const inactivePaymentMethod = inactive.data === undefined
    ? client.getQueryData(queryKeys.paymentMethods.list())?.find(method => method.id === inactiveId) ?? null
    : inactive.data;

  /**
   * Get the last used payment method ID from localStorage.
   * Wraps the module-level getLastPaymentMethodId with optional methods override.
   *
   * @param {Array} [methods] - Payment methods to validate against (defaults to hook's paymentMethods)
   * @returns {number|null}
   */
  const getLastUsedId = useCallback((methods) => {
    return getLastPaymentMethodId(methods || paymentMethods);
  }, [paymentMethods]);

  /**
   * Save a payment method ID to localStorage.
   *
   * @param {number} id - Payment method ID to save
   */
  const saveLastUsed = useCallback((id) => {
    saveLastPaymentMethodId(id);
  }, []);

  return {
    paymentMethods,
    // Looking up a method deactivated while the form is open must not take the field away from the user
    loading: isPending || (inactiveId !== null && inactiveId === expensePaymentMethodId && inactive.isPending && !inactivePaymentMethod),
    // The methods of an earlier form can be out of date: a default may only come from a list that was just confirmed
    canPickDefault: Boolean(data) && !isFetching && !isError,
    // A failed background refresh keeps the methods already offered
    error: isLoadingError ? 'Failed to load payment methods' : null,
    inactivePaymentMethod,
    getLastUsedId,
    saveLastUsed,
    defaultPaymentMethodId: DEFAULT_PAYMENT_METHOD_ID,
  };
}

export default usePaymentMethods;
