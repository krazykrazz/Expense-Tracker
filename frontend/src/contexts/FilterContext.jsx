import { createContext, useContext, useState, useMemo, useCallback } from 'react';
import { CATEGORIES } from '../utils/constants';
import { formatLocalDate } from '../utils/formatters';
import { createLogger } from '../utils/logger';
import { usePaymentMethodLabels } from '../queries/paymentMethods';

const logger = createLogger('FilterContext');

const FilterContext = createContext(null);

const NO_METHOD = { id: null, display_name: '' };

/**
 * FilterProvider - Manages all filter and view mode state
 * 
 * @param {Object} props
 * @param {React.ReactNode} props.children - Child components
 */
export function FilterProvider({ children }) {
  const paymentMethods = usePaymentMethodLabels();

  // Filter state
  const [searchText, setSearchText] = useState('');
  const [filterType, setFilterType] = useState('');
  const [chosenMethod, setChosenMethod] = useState(NO_METHOD);
  // Follows the method when it is renamed while chosen
  const filterMethod = paymentMethods.find(({ id }) => id === chosenMethod.id)?.display_name ?? chosenMethod.display_name;
  const [filterYear, setFilterYear] = useState('');
  const [filterInsurance, setFilterInsurance] = useState('');
  // Inclusive YYYY-MM-DD bounds; an empty end means "through today"
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');

  // View state
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().getMonth() + 1);

  // Derived state: isGlobalView
  const isGlobalView = useMemo(() => {
    return searchText.trim().length > 0 ||
           filterType !== '' ||
           filterMethod !== '' ||
           filterYear !== '' ||
           filterInsurance !== '' ||
           filterStartDate !== '' ||
           filterEndDate !== '';
  }, [searchText, filterType, filterMethod, filterYear, filterInsurance, filterStartDate, filterEndDate]);

  // Derived state: globalViewTriggers
  const globalViewTriggers = useMemo(() => {
    const triggers = [];
    if (searchText.trim().length > 0) triggers.push('Search');
    if (filterType) triggers.push('Category');
    if (filterMethod) triggers.push('Payment Method');
    if (filterYear) triggers.push('Year');
    if (filterInsurance) triggers.push('Insurance Status');
    if (filterStartDate || filterEndDate) {
      const from = filterStartDate ? formatLocalDate(filterStartDate) : 'earliest';
      const to = filterEndDate ? formatLocalDate(filterEndDate) : 'today';
      triggers.push(`Date Range (${from} – ${to})`);
    }
    return triggers;
  }, [searchText, filterType, filterMethod, filterYear, filterInsurance, filterStartDate, filterEndDate]);

  // Handler: searchText change
  const handleSearchChange = useCallback((text) => {
    setSearchText(text);
  }, []);

  // Handler: filterType change with validation
  const handleFilterTypeChange = useCallback((type) => {
    if (type && !CATEGORIES.includes(type)) {
      logger.warn(`Invalid category selected: ${type}. Resetting to empty.`);
      setFilterType('');
      return;
    }
    setFilterType(type);
  }, []);

  // Handler: filterMethod change with validation (any method is accepted until the methods have loaded)
  const handleFilterMethodChange = useCallback((name) => {
    const method = paymentMethods.find(({ display_name }) => display_name === name);
    if (name && paymentMethods.length > 0 && !method) {
      logger.warn(`Invalid payment method selected: ${name}. Resetting to empty.`);
      setChosenMethod(NO_METHOD);
      return;
    }
    setChosenMethod(method ?? { id: null, display_name: name });
  }, [paymentMethods]);

  // Handler: filterYear change
  const handleFilterYearChange = useCallback((year) => {
    setFilterYear(year);
  }, []);

  // Handler: date range change (either bound may be '')
  const handleDateRangeChange = useCallback((startDate, endDate) => {
    setFilterStartDate(startDate);
    setFilterEndDate(endDate);
  }, []);

  // Handler: month change
  const handleMonthChange = useCallback((year, month) => {
    setSelectedYear(year);
    setSelectedMonth(month);
  }, []);

  // Handler: clear all filters
  const handleClearFilters = useCallback(() => {
    setSearchText('');
    setFilterType('');
    setChosenMethod(NO_METHOD);
    setFilterYear('');
    setFilterInsurance('');
    setFilterStartDate('');
    setFilterEndDate('');
  }, []);

  // Handler: return to monthly view (clear only global-triggering filters)
  const handleReturnToMonthlyView = useCallback(() => {
    setSearchText('');
    setFilterType('');
    setChosenMethod(NO_METHOD);
    setFilterYear('');
    setFilterInsurance('');
    setFilterStartDate('');
    setFilterEndDate('');
  }, []);

  const value = useMemo(() => ({
    // Filter state
    searchText,
    filterType,
    filterMethod,
    filterYear,
    filterInsurance,
    filterStartDate,
    filterEndDate,

    // View state
    selectedYear,
    selectedMonth,

    // Derived state
    isGlobalView,
    globalViewTriggers,

    // Setters (for direct access when needed)
    setFilterInsurance,

    // Handlers
    handleSearchChange,
    handleFilterTypeChange,
    handleFilterMethodChange,
    handleFilterYearChange,
    handleDateRangeChange,
    handleMonthChange,
    handleClearFilters,
    handleReturnToMonthlyView,
  }), [
    searchText, filterType, filterMethod, filterYear, filterInsurance,
    filterStartDate, filterEndDate,
    selectedYear, selectedMonth,
    isGlobalView, globalViewTriggers,
    handleSearchChange, handleFilterTypeChange, handleFilterMethodChange,
    handleFilterYearChange, handleDateRangeChange, handleMonthChange, handleClearFilters,
    handleReturnToMonthlyView,
  ]);

  return (
    <FilterContext.Provider value={value}>
      {children}
    </FilterContext.Provider>
  );
}

/**
 * useFilterContext - Custom hook for consuming filter context
 * 
 * @returns {Object} Filter context value
 * @throws {Error} If used outside of FilterProvider
 */
export function useFilterContext() {
  const context = useContext(FilterContext);
  if (context === null) {
    throw new Error('useFilterContext must be used within a FilterProvider');
  }
  return context;
}

export default FilterContext;
