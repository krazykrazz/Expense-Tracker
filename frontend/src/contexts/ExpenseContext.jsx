import { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { API_ENDPOINTS } from '../config';
import { useFilterContext } from './FilterContext';
import { authAwareFetch } from '../utils/fetchProvider';
import { getTodayLocalDate } from '../utils/formatters';
import { useSyncEvent } from '../hooks/useSyncEvent';
import { usePaymentMethodLabels } from '../queries/paymentMethods';
import { createLogger } from '../utils/logger';

const logger = createLogger('ExpenseContext');

const ExpenseContext = createContext(null);

/**
 * Loaded expenses carry their payment method's name. Renaming a method changes it on the server without an expense
 * event, so show the current name: otherwise the list keeps the old one and filtering by the new one finds nothing.
 */
function useCurrentMethodNames(expenses) {
  const methods = usePaymentMethodLabels();
  return useMemo(() => {
    const names = new Map(methods.map(({ id, display_name }) => [id, display_name]));
    const currentName = (expense) => names.get(expense.payment_method_id) ?? expense.method;
    return expenses.some((expense) => currentName(expense) !== expense.method)
      ? expenses.map((expense) => (currentName(expense) === expense.method ? expense : { ...expense, method: currentName(expense) }))
      : expenses;
  }, [expenses, methods]);
}

/**
 * ExpenseProvider - Manages expense data, fetching, CRUD, and filtering
 * 
 * Must be nested inside FilterProvider (consumes FilterContext internally).
 */
export function ExpenseProvider({ children }) {
  const {
    searchText, filterType, filterMethod, filterYear, filterStartDate, filterEndDate,
    selectedYear, selectedMonth, isGlobalView,
  } = useFilterContext();

  // Core expense state
  const [loadedExpenses, setExpenses] = useState([]);
  const expenses = useCurrentMethodNames(loadedExpenses);
  const [loading, setLoading] = useState(false);
  // True once the first fetch has settled (success or error)
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState(null);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [currentMonthExpenseCount, setCurrentMonthExpenseCount] = useState(0);

  // Budget alert refresh trigger (exposed for AppContent to use)
  const [budgetAlertRefreshTrigger, setBudgetAlertRefreshTrigger] = useState(0);

  // Track previous view parameters so the fetch effect can detect
  // view-parameter changes vs background refreshes (triggerRefresh).
  // View-parameter changes show a loading spinner; background refreshes don't.
  const prevViewParamsRef = useRef(null);

  // Build the expenses endpoint URL for the current view parameters.
  const buildExpensesUrl = useCallback(() => {
    if (isGlobalView) {
      const params = new URLSearchParams();
      if (filterYear) params.set('year', filterYear);
      if (filterStartDate) params.set('startDate', filterStartDate);
      // Open end means "through today" (unless the start itself is in the future)
      const today = getTodayLocalDate();
      const endDate = filterEndDate || (filterStartDate && filterStartDate <= today ? today : '');
      if (endDate) params.set('endDate', endDate);
      const query = params.toString();
      return query ? `${API_ENDPOINTS.EXPENSES}?${query}` : API_ENDPOINTS.EXPENSES;
    }
    return `${API_ENDPOINTS.EXPENSES}?year=${selectedYear}&month=${selectedMonth}`;
  }, [isGlobalView, filterYear, filterStartDate, filterEndDate, selectedYear, selectedMonth]);

  // --- Expense Fetching ---
  useEffect(() => {
    const currentViewParams = `${selectedYear}-${selectedMonth}-${isGlobalView}-${filterYear}-${filterStartDate}-${filterEndDate}`;
    const isViewChange = prevViewParamsRef.current !== currentViewParams;
    prevViewParamsRef.current = currentViewParams;

    // Cancel any in-flight request when params change or the component unmounts,
    // preventing out-of-order responses from clobbering newer state.
    const controller = new AbortController();

    const fetchExpenses = async () => {
      // Only show loading spinner on initial load or view-parameter changes,
      // not on background refreshes (triggerRefresh). This prevents the
      // content layout from unmounting/remounting and causing a visual flash.
      if (isViewChange) {
        setLoading(true);
      }
      setError(null);
      try {
        const response = await authAwareFetch(buildExpensesUrl(), { signal: controller.signal });
        if (!response.ok) {
          const errorText = await response.text();
          let errorMessage = 'Unable to load expenses. Please try again.';
          try {
            const errorData = JSON.parse(errorText);
            errorMessage = errorData.error || errorMessage;
          } catch { /* use default */ }
          throw new Error(errorMessage);
        }
        const data = await response.json();
        setExpenses(data);
      } catch (err) {
        if (err.name === 'AbortError') return; // superseded request — ignore
        let userMessage = err.message;
        if (err.message.includes('fetch') || err.message.includes('NetworkError') || err.message.includes('Failed to fetch')) {
          userMessage = 'Unable to connect to the server. Please check your connection and try again.';
        }
        setError(userMessage);
        logger.error('Error fetching expenses:', err);
        // Keep existing expenses if we have them
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setHasLoaded(true);
        }
      }
    };
    fetchExpenses();
    return () => controller.abort();
  }, [buildExpensesUrl, selectedYear, selectedMonth, isGlobalView, filterYear, filterStartDate, filterEndDate, refreshTrigger]);

  // --- expensesUpdated Event Listener ---
  // Bump the refresh triggers; the fetch effect above re-runs off refreshTrigger
  // and performs the (spinner-less) background refresh. Keeping the fetch in one
  // place avoids the duplicated request the previous inline refetch caused.
  useEffect(() => {
    const handleExpensesUpdated = () => {
      setRefreshTrigger(prev => prev + 1);
      setBudgetAlertRefreshTrigger(prev => prev + 1);
    };
    window.addEventListener('expensesUpdated', handleExpensesUpdated);
    return () => window.removeEventListener('expensesUpdated', handleExpensesUpdated);
  }, []);

  // --- Current Month Expense Count ---
  useEffect(() => {
    let isMounted = true;
    const fetchCount = async () => {
      try {
        const now = new Date();
        const url = `${API_ENDPOINTS.EXPENSES}/count?year=${now.getFullYear()}&month=${now.getMonth() + 1}`;
        const response = await authAwareFetch(url);
        if (response.ok && isMounted) {
          const data = await response.json();
          setCurrentMonthExpenseCount(typeof data.count === 'number' ? data.count : (Array.isArray(data) ? data.length : 0));
        }
      } catch (err) {
        if (isMounted) logger.error('Error fetching current month expense count:', err);
      }
    };
    fetchCount();
    return () => { isMounted = false; };
  }, [refreshTrigger]);

  // --- CRUD Handlers ---
  const handleExpenseAdded = useCallback((newExpense) => {
    const dateParts = newExpense.date.split('-');
    const expenseYear = parseInt(dateParts[0], 10);
    const expenseMonth = parseInt(dateParts[1], 10);
    if (isGlobalView || (expenseYear === selectedYear && expenseMonth === selectedMonth)) {
      setExpenses(prev => {
        const newList = [...prev, newExpense];
        newList.sort((a, b) => new Date(a.date) - new Date(b.date));
        return newList;
      });
    }
    setRefreshTrigger(prev => prev + 1);
    setBudgetAlertRefreshTrigger(prev => prev + 1);
  }, [isGlobalView, selectedYear, selectedMonth]);

  const handleExpenseDeleted = useCallback((deletedId) => {
    setExpenses(prev => prev.filter(e => e.id !== deletedId));
    setRefreshTrigger(prev => prev + 1);
    setBudgetAlertRefreshTrigger(prev => prev + 1);
  }, []);

  const handleExpenseUpdated = useCallback((updatedExpense) => {
    // Update responses don't carry the bank link or insurer deposits (an edit never changes them); keep them so the
    // bank-confirmed indicator, including "amount differs", and the claim's reimbursements stay visible after an edit
    setExpenses(prev => prev.map(e => (e.id === updatedExpense.id
      ? {
        ...updatedExpense,
        bankLink: updatedExpense.bankLink ?? e.bankLink ?? null,
        ...(e.insuranceReimbursements && !updatedExpense.insuranceReimbursements ? { insuranceReimbursements: e.insuranceReimbursements } : {}),
        ...(e.bankReimbursements && !updatedExpense.bankReimbursements ? { bankReimbursements: e.bankReimbursements } : {})
      }
      : e)));
    setRefreshTrigger(prev => prev + 1);
    setBudgetAlertRefreshTrigger(prev => prev + 1);
  }, []);

  const triggerRefresh = useCallback(() => {
    setRefreshTrigger(prev => prev + 1);
  }, []);

  /** Called by useDataSync on remote SSE expense events — re-fetches from server */
  const refreshExpenses = useCallback(() => {
    setRefreshTrigger(prev => prev + 1);
    setBudgetAlertRefreshTrigger(prev => prev + 1);
  }, []);

  // A bank sync can change an expense's bank state (pending, settled, probably pending), so reload the rows
  useSyncEvent('plaid', () => setRefreshTrigger(prev => prev + 1));

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // --- Client-Side Filtering ---
  const filteredExpenses = useMemo(() => {
    return expenses.filter(expense => {
      if (searchText) {
        const searchLower = searchText.toLowerCase();
        const placeMatch = expense.place && expense.place.toLowerCase().includes(searchLower);
        const notesMatch = expense.notes && expense.notes.toLowerCase().includes(searchLower);
        if (!placeMatch && !notesMatch) return false;
      }
      if (filterType && expense.type !== filterType) return false;
      if (filterMethod && expense.method !== filterMethod) return false;
      return true;
    });
  }, [expenses, searchText, filterType, filterMethod]);

  // --- Context Value ---
  const value = useMemo(() => ({
    expenses,
    filteredExpenses,
    loading,
    hasLoaded,
    error,
    refreshTrigger,
    budgetAlertRefreshTrigger,
    currentMonthExpenseCount,
    handleExpenseAdded,
    handleExpenseDeleted,
    handleExpenseUpdated,
    triggerRefresh,
    refreshExpenses,
    clearError,
  }), [
    expenses, filteredExpenses, loading, hasLoaded, error,
    refreshTrigger, budgetAlertRefreshTrigger, currentMonthExpenseCount,
    handleExpenseAdded, handleExpenseDeleted, handleExpenseUpdated,
    triggerRefresh, refreshExpenses, clearError,
  ]);

  return (
    <ExpenseContext.Provider value={value}>
      {children}
    </ExpenseContext.Provider>
  );
}

/**
 * useExpenseContext - Custom hook for consuming expense context
 */
export function useExpenseContext() {
  const context = useContext(ExpenseContext);
  if (context === null) {
    throw new Error('useExpenseContext must be used within an ExpenseProvider');
  }
  return context;
}

export default ExpenseContext;
