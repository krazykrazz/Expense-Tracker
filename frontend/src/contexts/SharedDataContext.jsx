import { createContext, useContext, useState, useCallback, useMemo, useEffect } from 'react';
import { getPeople } from '../services/peopleApi';
import { getBudgets } from '../services/budgetApi';
import { createLogger } from '../utils/logger';
import { useFilterContext } from './FilterContext';

const logger = createLogger('SharedDataContext');

const SharedDataContext = createContext(null);

/**
 * SharedDataProvider - Manages shared data fetching state
 * (people, budgets)
 *
 * Needs a FilterProvider above it: budgets are fetched for the selected month.
 */
export function SharedDataProvider({ children }) {
  const { selectedYear, selectedMonth } = useFilterContext();

  // People state
  const [people, setPeople] = useState([]);
  const [peopleRefreshTrigger, setPeopleRefreshTrigger] = useState(0);

  // Budgets state
  const [budgets, setBudgets] = useState([]);
  const [budgetRefreshTrigger, setBudgetRefreshTrigger] = useState(0);

  // --- People Fetching ---
  useEffect(() => {
    let isMounted = true;

    const fetchPeopleData = async () => {
      try {
        const peopleData = await getPeople();
        if (isMounted) {
          setPeople(peopleData || []);
        }
      } catch (err) {
        if (isMounted) {
          logger.error('Error fetching people:', err);
        }
      }
    };

    fetchPeopleData();

    return () => { isMounted = false; };
  }, [peopleRefreshTrigger]);

  // --- Budgets Fetching ---
  useEffect(() => {
    const controller = new AbortController();

    const fetchBudgetsData = async () => {
      try {
        const budgetResponse = await getBudgets(selectedYear, selectedMonth, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setBudgets(budgetResponse?.budgets || []);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          logger.error('Error fetching budgets:', err);
        }
      }
    };

    fetchBudgetsData();

    return () => { controller.abort(); };
  }, [selectedYear, selectedMonth, budgetRefreshTrigger]);

  // --- Window Event Listeners ---
  useEffect(() => {
    const handlePeopleUpdated = () => {
      setPeopleRefreshTrigger(prev => prev + 1);
    };

    window.addEventListener('peopleUpdated', handlePeopleUpdated);
    return () => window.removeEventListener('peopleUpdated', handlePeopleUpdated);
  }, []);

  // --- Callbacks ---
  const refreshPeople = useCallback(() => setPeopleRefreshTrigger(prev => prev + 1), []);
  const refreshBudgets = useCallback(() => setBudgetRefreshTrigger(prev => prev + 1), []);

  // --- Context Value ---
  const value = useMemo(() => ({
    // People
    people,
    refreshPeople,

    // Budgets
    budgets,
    refreshBudgets,
  }), [
    people,
    refreshPeople,
    budgets,
    refreshBudgets,
  ]);

  return (
    <SharedDataContext.Provider value={value}>
      {children}
    </SharedDataContext.Provider>
  );
}

/**
 * useSharedDataContext - Custom hook for consuming shared data context
 *
 * @returns {Object} Shared data context value
 * @throws {Error} If used outside of SharedDataProvider
 */
export function useSharedDataContext() {
  const context = useContext(SharedDataContext);
  if (context === null) {
    throw new Error('useSharedDataContext must be used within a SharedDataProvider');
  }
  return context;
}

export default SharedDataContext;
