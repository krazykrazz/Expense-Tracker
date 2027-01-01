import { useState, useEffect, useRef, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
// Note: SyncToast uses useSyncExternalStore to subscribe to toast changes
import { API_ENDPOINTS } from '../config.js';
import { getTabId } from '../utils/tabId.js';
import { notifyInvoicesChanged } from '../utils/invoiceEvents.js';
import { PLAID_SETTINGS_CHANGED_EVENT } from '../services/plaidApi.js';
import { authAwareFetch } from '../utils/fetchProvider.js';
import { announceSyncChange } from '../queries/announceSyncChange.js';

/**
 * Ask the server for a single-use ticket to open the SSE stream (see connect()).
 * @returns {Promise<string>}
 */
async function fetchSyncTicket() {
  const response = await authAwareFetch(API_ENDPOINTS.SYNC_TICKET, { method: 'POST' });
  if (!response.ok) throw new Error(`Sync ticket request failed (${response.status})`);
  const body = await response.json();
  if (!body || typeof body.ticket !== 'string') throw new Error('Sync ticket response had no ticket');
  return body.ticket;
}

/**
 * Computes the exponential backoff delay for reconnect attempts.
 * Formula: min(3000 * 2^(attempt - 1), 30000)
 * - attempt 1 → 3000ms
 * - attempt 2 → 6000ms
 * - attempt 3 → 12000ms
 * - ...capped at 30000ms
 *
 * @param {number} attempt - Reconnect attempt number (1-based)
 * @returns {number} Delay in milliseconds
 */
export function computeBackoff(attempt) {
  return Math.min(3000 * Math.pow(2, attempt - 1), 30000);
}

/** Toast label mapping by entity type */
const TOAST_LABELS = {
  expense: '↻ Expenses updated',
  budget: '↻ Budget updated',
  people: '↻ People updated',
  payment_method: '↻ Payment methods updated',
  loan: '↻ Loans updated',
  income: '↻ Income updated',
  investment: '↻ Investments updated',
  fixed_expense: '↻ Fixed expenses updated',
  credit_card: '↻ Credit cards updated',
  invoice: '↻ Receipts updated',
  plaid: '↻ Bank import updated',
};

/**
 * Activity-log entity types the backend emits that differ from the keys routed below.
 * Without this, events for people, income sources, loan/investment/credit card detail
 * records never reached any refresh.
 */
export const ENTITY_TYPE_ALIASES = {
  person: 'people',
  income_source: 'income',
  loan_payment: 'loan',
  loan_balance: 'loan',
  mortgage_payment: 'loan',
  investment_value: 'investment',
  investment_contribution: 'investment',
  credit_card_payment: 'credit_card',
  credit_card_statement: 'credit_card',
  billing_cycle: 'credit_card',
  plaid_transaction: 'plaid',
  plaid_account: 'plaid',
  plaid_item: 'plaid',
};

/** @returns {string} the routing key for a backend entity type */
export function normalizeEntityType(entityType) {
  return ENTITY_TYPE_ALIASES[entityType] ?? entityType;
}

/** Entity types that call context refresh callbacks */
const CONTEXT_ENTITY_TYPES = new Set(['expense', 'budget', 'people', 'payment_method', 'invoice']);

/** Entity types with no shared context: each screen that shows them reloads them itself */
const SCREEN_ENTITY_TYPES = new Set(['loan', 'income', 'investment', 'fixed_expense', 'credit_card', 'plaid']);

/** Every routing key that stands for data; all of them are refreshed when a hidden tab returns */
const DATA_ENTITY_TYPES = [...CONTEXT_ENTITY_TYPES, ...SCREEN_ENTITY_TYPES];

/**
 * `settings_updated` events (Bank Import keys and auto sync) reach other tabs as the same window event the
 * saving tab fires itself, so the bank icon and balance hooks re-check Plaid's status (spec 2.5.3).
 */
const SETTINGS_ENTITY_TYPE = 'settings';

/**
 * useDataSync — subscribes to the SSE sync endpoint and, when remote data changes arrive, refreshes what holds that
 * data: context callbacks, the TanStack queries keyed by the entity type, and (for screens whose reads aren't
 * queries yet) a window `syncEvent` for useSyncEvent. Needs a QueryProvider above it.
 *
 * @param {Object} props
 * @param {Function} props.refreshExpenses
 * @param {Function} props.refreshBudgets
 * @param {Function} props.refreshPeople
 * @param {Function} props.refreshPaymentMethods
 * @param {Function} [props.onReconnect] - Optional callback fired on SSE reconnection (not initial connect)
 * @param {Function} [props.getAccessToken] - Optional function returning current JWT access token
 * @param {boolean} [props.isPasswordRequired] - Whether Password_Gate is active
 * @returns {{ connectionStatus: string, subscribeToasts: Function, getToastSnapshot: Function }}
 */
export function useDataSync({
  refreshExpenses,
  refreshBudgets,
  refreshPeople,
  refreshPaymentMethods,
  onReconnect,
  getAccessToken,
  isPasswordRequired,
} = {}) {
  const queryClient = useQueryClient();
  const [connectionStatus, setConnectionStatus] = useState('connecting');

  // Toast state — ref-based to avoid triggering parent re-renders
  const toastMessagesRef = useRef([]);
  const toastListenersRef = useRef(new Set());

  // Refs to hold mutable state without triggering re-renders
  const eventSourceRef = useRef(null);
  const debounceTimersRef = useRef({}); // entityType → timer id
  const reconnectTimerRef = useRef(null);
  const attemptRef = useRef(0);
  const unmountedRef = useRef(false);
  const intentionalCloseRef = useRef(false);
  const visibilityReconnectRef = useRef(false);
  // Bumped by every connect(); a ticket request that finishes after a newer connect() started is dropped
  const connectSeqRef = useRef(0);

  // Refs for refresh callbacks — keeps routeEntityType stable across renders
  const refreshExpensesRef = useRef(refreshExpenses);
  const refreshBudgetsRef = useRef(refreshBudgets);
  const refreshPeopleRef = useRef(refreshPeople);
  const refreshPaymentMethodsRef = useRef(refreshPaymentMethods);
  const onReconnectRef = useRef(onReconnect);

  // Auth refs — avoid reconnecting SSE when auth callbacks change identity
  const getAccessTokenRef = useRef(getAccessToken);
  const isPasswordRequiredRef = useRef(isPasswordRequired);

  // Update refs on every render so the SSE handler always calls the latest version
  refreshExpensesRef.current = refreshExpenses;
  refreshBudgetsRef.current = refreshBudgets;
  refreshPeopleRef.current = refreshPeople;
  refreshPaymentMethodsRef.current = refreshPaymentMethods;
  onReconnectRef.current = onReconnect;
  getAccessTokenRef.current = getAccessToken;
  isPasswordRequiredRef.current = isPasswordRequired;

  const notifyToastListeners = useCallback(() => {
    toastListenersRef.current.forEach(listener => listener());
  }, []);

  const subscribeToasts = useCallback((listener) => {
    toastListenersRef.current.add(listener);
    return () => toastListenersRef.current.delete(listener);
  }, []);

  const getToastSnapshot = useCallback(() => toastMessagesRef.current, []);

  /** Add a toast and auto-remove it after 2000ms */
  const addToast = useCallback((entityType) => {
    const text = TOAST_LABELS[entityType];
    if (!text) return;
    const id = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
    toastMessagesRef.current = [...toastMessagesRef.current, { id, text }];
    notifyToastListeners();
    setTimeout(() => {
      toastMessagesRef.current = toastMessagesRef.current.filter((m) => m.id !== id);
      notifyToastListeners();
    }, 2000);
  }, [notifyToastListeners]);

  /** Tell everything that reads an entity type outside the contexts that it changed */
  const announceChange = useCallback(
    (entityType) => announceSyncChange(queryClient, entityType),
    [queryClient]
  );

  /** Route an entity type to the correct refresh action (reads from refs for stability) */
  const routeEntityType = useCallback(
    (entityType) => {
      switch (entityType) {
        case 'expense':
          refreshExpensesRef.current?.();
          break;
        case 'invoice': // invoice changes affect expense list (receipt badges)
          refreshExpensesRef.current?.();
          notifyInvoicesChanged();
          break;
        case 'budget':
          refreshBudgetsRef.current?.();
          break;
        case 'people':
          refreshPeopleRef.current?.();
          break;
        case 'payment_method':
          refreshPaymentMethodsRef.current?.();
          break;
      }
      if (entityType === SETTINGS_ENTITY_TYPE) {
        window.dispatchEvent(new CustomEvent(PLAID_SETTINGS_CHANGED_EVENT));
      } else {
        announceChange(entityType);
      }
      addToast(entityType);
    },
    [addToast, announceChange]
  );

  /** Schedule a debounced refresh for the given entity type (500ms window) */
  const scheduleDebounced = useCallback(
    (entityType) => {
      // Clear any existing timer for this entity type
      if (debounceTimersRef.current[entityType]) {
        clearTimeout(debounceTimersRef.current[entityType]);
      }
      debounceTimersRef.current[entityType] = setTimeout(() => {
        delete debounceTimersRef.current[entityType];
        if (!unmountedRef.current) {
          routeEntityType(entityType);
        }
      }, 500);
    },
    [routeEntityType]
  );

  /**
   * Connect to the SSE endpoint. With a password set, EventSource cannot send the Authorization header, so a
   * single-use ticket is requested first (POST /api/sync/ticket, with the normal Bearer token) and put in the URL
   * instead of the access token, which would otherwise end up in proxy and access logs. Without a password the
   * stream opens immediately.
   */
  const connect = useCallback(() => {
    if (unmountedRef.current) return;

    intentionalCloseRef.current = false;
    setConnectionStatus('connecting');
    const seq = ++connectSeqRef.current;

    const scheduleReconnect = () => {
      setConnectionStatus('disconnected');
      // Exponential backoff reconnect
      attemptRef.current += 1;
      const delay = computeBackoff(attemptRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        if (!unmountedRef.current) {
          connect();
        }
      }, delay);
    };

    const openStream = (sseUrl) => {
      const es = new EventSource(sseUrl);
      eventSourceRef.current = es;

      es.onopen = () => {
        if (unmountedRef.current) return;
        // Determine if this is a reconnection before resetting state
        const isReconnection = attemptRef.current > 0 || visibilityReconnectRef.current;
        attemptRef.current = 0; // reset backoff on successful connection
        setConnectionStatus('connected');

        // Nothing is replayed, so after any gap (hidden tab or dropped stream) refresh all data to catch up
        if (isReconnection) {
          visibilityReconnectRef.current = false;
          // Refresh context-based entity types
          refreshExpensesRef.current?.();
          refreshBudgetsRef.current?.();
          refreshPeopleRef.current?.();
          refreshPaymentMethodsRef.current?.();
          DATA_ENTITY_TYPES.forEach(announceChange);
          window.dispatchEvent(new CustomEvent(PLAID_SETTINGS_CHANGED_EVENT));
          onReconnectRef.current?.();
        }
      };

      es.onmessage = (event) => {
        if (unmountedRef.current) return;
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return; // malformed JSON — skip
        }

        const { entityType: rawEntityType, tabId } = data;
        const entityType = normalizeEntityType(rawEntityType);

        // Self-update suppression: ignore events from our own tab
        if (tabId === getTabId()) return;

        // Only route known entity types
        if (
          CONTEXT_ENTITY_TYPES.has(entityType) ||
          SCREEN_ENTITY_TYPES.has(entityType) ||
          entityType === SETTINGS_ENTITY_TYPE
        ) {
          scheduleDebounced(entityType);
        }
      };

      es.onerror = () => {
        if (unmountedRef.current) return;
        // If the close was intentional (visibility hide or unmount), don't reconnect —
        // the visibility handler or cleanup will manage reconnection.
        if (intentionalCloseRef.current) return;

        es.close();
        eventSourceRef.current = null;
        scheduleReconnect();
      };
    };

    const hasToken = isPasswordRequiredRef.current && getAccessTokenRef.current && getAccessTokenRef.current();
    if (!hasToken) {
      openStream(API_ENDPOINTS.SYNC_EVENTS);
      return;
    }

    // The ticket request is asynchronous: drop its result if anything else happened meanwhile (the tab was hidden,
    // the hook unmounted, or a newer connect() started)
    const superseded = () =>
      unmountedRef.current || intentionalCloseRef.current || seq !== connectSeqRef.current || eventSourceRef.current;

    fetchSyncTicket()
      .then((ticket) => {
        if (superseded()) return;
        openStream(`${API_ENDPOINTS.SYNC_EVENTS}?ticket=${encodeURIComponent(ticket)}`);
      })
      .catch(() => {
        if (superseded()) return;
        scheduleReconnect();
      });
  }, [scheduleDebounced, announceChange]);

  const handleVisibilityChange = useCallback(() => {
    if (unmountedRef.current) return;

    if (document.hidden) {
      // Mark as intentional so onerror doesn't schedule a rogue reconnect
      intentionalCloseRef.current = true;
      // Disconnect: close EventSource, clear timers, set status
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      Object.values(debounceTimersRef.current).forEach(clearTimeout);
      debounceTimersRef.current = {};
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setConnectionStatus('disconnected');
    } else {
      // Reconnect: reset backoff, set flag, connect (only if no active connection)
      if (!eventSourceRef.current) {
        attemptRef.current = 0;
        visibilityReconnectRef.current = true;
        connect();
      }
    }
  }, [connect]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      unmountedRef.current = true;
      intentionalCloseRef.current = true;

      // Remove visibility listener
      document.removeEventListener('visibilitychange', handleVisibilityChange);

      // Close EventSource
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }

      // Clear all debounce timers
      Object.values(debounceTimersRef.current).forEach(clearTimeout);
      debounceTimersRef.current = {};

      // Clear reconnect timer
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return { connectionStatus, subscribeToasts, getToastSnapshot };
}

export default useDataSync;
