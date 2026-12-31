import { useState, useEffect, useLayoutEffect, useCallback, lazy, Suspense } from 'react';
import { flushSync } from 'react-dom';
import './App.css';
import NewExpense from './components/expenses/NewExpense';
import MonthSelector from './components/shared/MonthSelector';
import ExpenseList from './components/expenses/ExpenseList';
import SearchBar from './components/expenses/SearchBar';
import SummaryPanel from './components/financial/SummaryPanel';
import FloatingAddButton from './components/shared/FloatingAddButton';
import EnvironmentBanner from './components/shared/EnvironmentBanner';
import UpdateBanner from './components/system/UpdateBanner';
import SyncToast from './components/shared/SyncToast';
import ErrorBoundary from './components/shared/ErrorBoundary';
import VersionUpgradeModal from './components/system/VersionUpgradeModal';

// Lazy-loaded modals — only fetched when opened
const loadAnnualSummary = () => import('./components/financial/AnnualSummary');
const loadFinancialOverviewModal = () => import('./components/financial/FinancialOverviewModal');
const SettingsModal = lazy(() => import('./components/system/SettingsModal'));
const SystemModal = lazy(() => import('./components/system/SystemModal'));
const AnnualSummary = lazy(loadAnnualSummary);
const TaxDeductible = lazy(() => import('./components/tax/TaxDeductible'));
const BudgetsModal = lazy(() => import('./components/financial/BudgetsModal'));
const PeopleManagementModal = lazy(() => import('./components/tax/PeopleManagementModal'));
const AnalyticsHubModal = lazy(() => import('./components/analytics/AnalyticsHubModal'));
const FinancialOverviewModal = lazy(loadFinancialOverviewModal);
const CreditCardDetailView = lazy(() => import('./components/credit-cards/CreditCardDetailView'));
import { useDataSync } from './hooks/useDataSync';
import { useContainerUpdateCheck } from './hooks/useContainerUpdateCheck';
import useVersionUpgradeCheck from './hooks/useVersionUpgradeCheck';
import { API_ENDPOINTS } from './config';
import { authAwareFetch } from './utils/fetchProvider';
import { changelogEntries } from './utils/changelog';
import { CATEGORIES } from './utils/constants';
import { getPaymentMethods } from './services/paymentMethodApi';
import { FilterProvider, useFilterContext } from './contexts/FilterContext';
import { ExpenseProvider, useExpenseContext } from './contexts/ExpenseContext';
import { ModalProvider, useModalContext } from './contexts/ModalContext';
import { SharedDataProvider, useSharedDataContext } from './contexts/SharedDataContext';
import { AuthProvider, useAuthContext } from './contexts/AuthContext';
import { QueryProvider } from './queries/QueryProvider';
import LoginScreen from './components/system/LoginScreen';
import UserMenu from './components/system/UserMenu';
import BankImportButton from './components/bank-import/BankImportButton';
import Icon from './components/shared/Icon';
import logo from './assets/logo-mark.svg';
import { createLogger } from './utils/logger';

const logger = createLogger('App');

// Keep in sync with --header-bg (opaque equivalent) so the mobile browser chrome matches the header
const THEME_COLORS = { light: '#ffffff', dark: '#020617' };

function App() {
  // Payment methods state - needed as prop for FilterProvider
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [paymentMethodsRefreshTrigger, setPaymentMethodsRefreshTrigger] = useState(0);

  // Fetch payment methods for global filtering (includes inactive for historical data)
  useEffect(() => {
    let isMounted = true;

    const fetchPaymentMethodsData = async () => {
      try {
        const methods = await getPaymentMethods();
        if (isMounted) {
          setPaymentMethods(methods.map(m => m.display_name) || []);
        }
      } catch (err) {
        if (isMounted) {
          logger.error('Error fetching payment methods:', err);
        }
      }
    };

    fetchPaymentMethodsData();

    return () => {
      isMounted = false;
    };
  }, [paymentMethodsRefreshTrigger]);

  return (
    <ErrorBoundary name="AppShell">
      <AuthProvider>
        <AuthGate>
          {/* Inside the gate, so logging out discards everything the session cached */}
          <QueryProvider>
            <FilterProvider paymentMethods={paymentMethods}>
              <ExpenseProvider>
                <ModalProvider>
                  <SharedDataBridge
                    onPaymentMethodsUpdate={() => {
                      setPaymentMethodsRefreshTrigger(prev => prev + 1);
                    }}
                  />
                </ModalProvider>
              </ExpenseProvider>
            </FilterProvider>
          </QueryProvider>
        </AuthGate>
      </AuthProvider>
    </ErrorBoundary>
  );
}

/**
 * AuthGate - Conditionally renders LoginScreen or children based on auth state.
 * Shows a loading state while checking auth status, then either the login screen
 * (when Password_Gate is active and no token) or the main app.
 * 
 * Requirements: 8.1, 8.2
 */
function AuthGate({ children }) {
  const { isAuthenticated, isLoading } = useAuthContext();

  if (isLoading) {
    return <div className="auth-loading">Loading...</div>;
  }

  if (!isAuthenticated) {
    return <LoginScreen />;
  }

  return children;
}

/**
 * SharedDataBridge - Bridge component that reads selectedYear/selectedMonth
 * from FilterContext and passes them as props to SharedDataProvider.
 * 
 * This is needed because SharedDataProvider needs year/month for budget fetching,
 * but those values come from FilterContext which is above SharedDataProvider
 * in the component tree.
 */
function SharedDataBridge({ onPaymentMethodsUpdate }) {
  const { selectedYear, selectedMonth } = useFilterContext();

  return (
    <SharedDataProvider selectedYear={selectedYear} selectedMonth={selectedMonth}>
      <AppContent
        onPaymentMethodsUpdate={onPaymentMethodsUpdate}
      />
    </SharedDataProvider>
  );
}

function AppContent({ onPaymentMethodsUpdate }) {
  // Warm the two heaviest modals once the page is idle so the first open doesn't wait on a chunk download
  useEffect(() => {
    const prefetch = () => { loadFinancialOverviewModal().catch(() => {}); loadAnnualSummary().catch(() => {}); };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 5000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(prefetch, 2000);
    return () => clearTimeout(id);
  }, []);

  // Consume filter state from context (Requirements 4.2, 4.3, 4.4)
  const {
    searchText,
    filterType,
    filterMethod,
    filterYear,
    filterInsurance,
    filterStartDate,
    filterEndDate,
    selectedYear,
    selectedMonth,
    isGlobalView,
    globalViewTriggers,
    setFilterInsurance,
    handleSearchChange,
    handleFilterTypeChange,
    handleFilterMethodChange,
    handleFilterYearChange,
    handleDateRangeChange,
    handleMonthChange,
    handleClearFilters,
    handleReturnToMonthlyView,
  } = useFilterContext();

  // Consume expense state from context (Phase 2 - ExpenseContext)
  const {
    filteredExpenses,
    loading,
    hasLoaded,
    error,
    refreshTrigger,
    currentMonthExpenseCount,
    handleExpenseAdded: contextHandleExpenseAdded,
    handleExpenseDeleted,
    handleExpenseUpdated,
    triggerRefresh,
    refreshExpenses,
    clearError,
  } = useExpenseContext();

  // Consume modal state from context (Phase 3 - ModalContext)
  const {
    showExpenseForm,
    showAnnualSummary,
    showTaxDeductible,
    showBudgets,
    budgetManagementFocusCategory,
    budgetsInitialTab,
    showPeopleManagement,
    showAnalyticsHub,
    showSettingsModal,
    showSystemModal,
    showFinancialOverview,
    financialOverviewInitialTab,
    openExpenseForm,
    closeExpenseForm,
    openSettingsModal,
    openSystemModal,
    openAnnualSummary,
    closeAnnualSummary,
    openTaxDeductible,
    closeTaxDeductible,
    openBudgets,
    closeBudgets,
    closePeopleManagement,
    openAnalyticsHub,
    closeAnalyticsHub,
    openFinancialOverview,
    closeFinancialOverview,
    creditCardDetailState,
    closeCreditCardDetail,
    closeAllOverlays,
  } = useModalContext();

  // Consume shared data from context (Phase 4 - SharedDataContext)
  const {
    paymentMethods,
    people,
    refreshBudgets,
    refreshPeople,
    refreshPaymentMethods,
  } = useSharedDataContext();

  // Container update detection — captures baseline version on init, checks on SSE reconnect
  const { showBanner, newVersion, dismissBanner, onSseReconnect } = useContainerUpdateCheck();

  // Auth context — needed for SSE token auth (Requirement 7.1, 7.2)
  const { getAccessToken, isPasswordRequired } = useAuthContext();

  // Real-time sync — subscribes to SSE and refreshes data on remote changes.
  // Budget and allocation changes also move the summary (planned savings) and budget alerts,
  // which key off the expense refresh trigger rather than the SharedData budget list.
  const refreshBudgetsAndSummary = useCallback(() => {
    refreshBudgets();
    triggerRefresh();
  }, [refreshBudgets, triggerRefresh]);

  const { subscribeToasts, getToastSnapshot } = useDataSync({
    refreshExpenses,
    refreshBudgets: refreshBudgetsAndSummary,
    refreshPeople,
    refreshPaymentMethods,
    onReconnect: onSseReconnect,
    getAccessToken,
    isPasswordRequired,
  });

  // Version upgrade modal
  const { showModal: showUpgradeModal, newVersion: upgradeVersion, changelogEntries: upgradeChangelog, handleClose: handleUpgradeClose } = useVersionUpgradeCheck({ changelogEntries });

  const [versionInfo, setVersionInfo] = useState(null);
  const [mobileTab, setMobileTab] = useState('expenses'); // 'expenses' | 'summary'
  const [theme, setTheme] = useState(() => {
    if (typeof window === 'undefined') {
      return 'light';
    }

    const savedTheme = window.localStorage.getItem('theme-preference');
    if (savedTheme === 'light' || savedTheme === 'dark') {
      return savedTheme;
    }

    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }

    return 'light';
  });

  // Fetch version info on mount
  useEffect(() => {
    let isMounted = true;

    const fetchVersionInfo = async () => {
      try {
        const response = await authAwareFetch(API_ENDPOINTS.VERSION);
        if (response.ok && isMounted) {
          const data = await response.json();
          setVersionInfo(data);
        }
      } catch (err) {
        if (isMounted) {
          logger.error('Error fetching version info:', err);
        }
      }
    };

    fetchVersionInfo();

    return () => {
      isMounted = false;
    };
  }, []);

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme] ?? THEME_COLORS.light);
    window.localStorage.setItem('theme-preference', theme);
  }, [theme]);

  // Listen for navigateToExpenseList event (e.g., from BudgetReminderBanner)
  // Only closes overlays — the category filter is applied as a local (monthly) filter
  // by ExpenseList directly, so the user stays in monthly view for budget context.
  useEffect(() => {
    const handleNavigateToExpenseList = () => {
      closeAllOverlays();
    };

    window.addEventListener('navigateToExpenseList', handleNavigateToExpenseList);
    
    return () => {
      window.removeEventListener('navigateToExpenseList', handleNavigateToExpenseList);
    };
  }, [closeAllOverlays]);

  // Listen for filterByInsuranceStatus event
  useEffect(() => {
    const handleFilterByInsuranceStatus = (event) => {
      closeAllOverlays();
      
      // Trigger global view with ONLY insurance filter to show ALL pending claims across all time
      if (event.detail?.insuranceFilter) {
        setFilterInsurance(event.detail.insuranceFilter);
      }
    };

    window.addEventListener('filterByInsuranceStatus', handleFilterByInsuranceStatus);
    
    return () => {
      window.removeEventListener('filterByInsuranceStatus', handleFilterByInsuranceStatus);
    };
  }, [setFilterInsurance, closeAllOverlays]);

  // Wrap context handleExpenseAdded to also close expense form modal (UI concern)
  const handleExpenseAdded = useCallback((newExpense) => {
    contextHandleExpenseAdded(newExpense);
    closeExpenseForm();
  }, [contextHandleExpenseAdded, closeExpenseForm]);

  const handleExpensesAdded = useCallback((newExpenses) => {
    newExpenses.forEach(contextHandleExpenseAdded);
    closeExpenseForm();
  }, [contextHandleExpenseAdded, closeExpenseForm]);

  const handleBudgetUpdated = () => {
    triggerRefresh();
  };

  // Wrapper for closeBudgets that also triggers refresh
  const handleCloseBudgets = useCallback(() => {
    closeBudgets();
    triggerRefresh();
  }, [closeBudgets, triggerRefresh]);

  const handlePeopleUpdated = useCallback(() => {
    triggerRefresh();
    window.dispatchEvent(new CustomEvent('peopleUpdated'));
  }, [triggerRefresh]);

  const handleViewExpensesFromAnalytics = useCallback((merchantName) => {
    handleSearchChange(merchantName);
    closeAnalyticsHub();
  }, [handleSearchChange, closeAnalyticsHub]);

  const handleViewCategoryFromAnalytics = useCallback((category, startDate, endDate) => {
    handleClearFilters();
    handleFilterTypeChange(category);
    handleDateRangeChange(startDate, endDate);
    closeAnalyticsHub();
  }, [handleClearFilters, handleFilterTypeChange, handleDateRangeChange, closeAnalyticsHub]);

  const handleToggleTheme = useCallback(() => {
    const toggle = () => setTheme(prevTheme => (prevTheme === 'dark' ? 'light' : 'dark'));
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof document.startViewTransition !== 'function' || reduceMotion) {
      toggle();
      return;
    }
    document.startViewTransition(() => flushSync(toggle));
  }, []);

  return (
    <div className="App">
      <UpdateBanner
        show={showBanner}
        version={newVersion}
        onRefresh={() => window.location.reload()}
        onDismiss={dismissBanner}
      />
      <EnvironmentBanner />
      <header className="App-header">
        <div className="header-title">
          <img src={logo} alt="Expense Tracker Logo" className="app-logo" width="32" height="32" />
          <h1>Expense Tracker</h1>
        </div>
        <div className="header-buttons">
          <button
            className="header-icon-button"
            onClick={handleToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <BankImportButton />
          <button
            className="header-icon-button"
            onClick={openSystemModal}
            aria-label="System"
            title="System information, activity log, and tools"
          >
            <Icon name="monitor" />
          </button>
          <button
            className="header-icon-button"
            onClick={openSettingsModal}
            aria-label="Settings"
            title="Backup configuration and people management"
          >
            <Icon name="sliders" />
          </button>
          <span className="header-divider" aria-hidden="true" />
          <UserMenu />
        </div>
      </header>
      <main className="App-main">
        {/* Global view banner (the month itself is the title in the toolbar below) */}
        {isGlobalView && (
          <div className="view-mode-indicator">
            <div className="view-mode-banner global">
              <div className="view-mode-content">
                <div className="view-mode-badge global">
                  <Icon name="search" size={16} />
                  <span>Global View</span>
                </div>
                <div className="view-mode-triggers">
                  <span className="trigger-label">Triggered by:</span>
                  <span className="trigger-list">{globalViewTriggers.join(', ')}</span>
                </div>
              </div>
              <button 
                className="return-to-monthly-button"
                onClick={handleReturnToMonthlyView}
                aria-label="Return to monthly view"
              >
                <Icon name="calendar" size={16} /> Return to Monthly View
              </button>
            </div>
          </div>
        )}

        {/* Month Selector - dimmed when in global view */}
        <div className={`month-selector-wrapper ${isGlobalView ? 'dimmed' : ''}`}>
          <MonthSelector 
            selectedYear={selectedYear}
            selectedMonth={selectedMonth}
            onMonthChange={handleMonthChange}
            onViewAnnualSummary={openAnnualSummary}
            onViewTaxDeductible={openTaxDeductible}
            onOpenBudgets={openBudgets}
            onOpenAnalyticsHub={openAnalyticsHub}
            onOpenFinancialOverview={openFinancialOverview}
          />
        </div>
        
        {/* Content stays mounted through reloads (dimmed) so inputs keep focus and the page doesn't flash */}
        {!hasLoaded && !error && <div className="sr-only" role="status">Loading expenses...</div>}
        {error && (
          <div className="error-message">
            <div className="error-text">Error: {error}</div>
            <button 
              className="retry-button"
              onClick={() => {
                clearError();
                triggerRefresh();
              }}
            >
              Retry
            </button>
          </div>
        )}
        {!error && (
          <div className="content-layout" data-mobile-tab={mobileTab}>
            <div className={`content-left ${loading ? 'is-refreshing' : ''}`} aria-busy={loading}>
              <SearchBar 
                onSearchChange={handleSearchChange}
                onFilterTypeChange={handleFilterTypeChange}
                onFilterMethodChange={handleFilterMethodChange}
                onFilterYearChange={handleFilterYearChange}
                onClearFilters={handleClearFilters}
                searchText={searchText}
                filterType={filterType}
                filterMethod={filterMethod}
                filterYear={filterYear}
                categories={CATEGORIES}
                paymentMethods={paymentMethods}
                loading={loading}
                showOnlySearch={true}
                isGlobalView={isGlobalView}
              />
              <ExpenseList 
                expenses={filteredExpenses}
                onExpenseDeleted={handleExpenseDeleted}
                onExpenseUpdated={handleExpenseUpdated}
                onAddExpense={openExpenseForm}
                initialInsuranceFilter={filterInsurance}
                onInsuranceFilterChange={setFilterInsurance}
                dateRange={filterStartDate || filterEndDate ? { start: filterStartDate, end: filterEndDate } : null}
                awaitingFirstLoad={!hasLoaded}
              />
            </div>
            <div 
              className="content-right"
              tabIndex="0"
              role="region"
              aria-label="Monthly summary panel - scrollable"
            >
              <SearchBar 
                onSearchChange={handleSearchChange}
                onFilterTypeChange={handleFilterTypeChange}
                onFilterMethodChange={handleFilterMethodChange}
                onFilterYearChange={handleFilterYearChange}
                onDateRangeChange={handleDateRangeChange}
                onClearFilters={handleClearFilters}
                searchText={searchText}
                filterType={filterType}
                filterMethod={filterMethod}
                filterYear={filterYear}
                filterStartDate={filterStartDate}
                filterEndDate={filterEndDate}
                categories={CATEGORIES}
                paymentMethods={paymentMethods}
                loading={loading}
                showOnlyFilters={true}
                isGlobalView={isGlobalView}
              />
              <SummaryPanel 
                selectedYear={selectedYear}
                selectedMonth={selectedMonth}
                refreshTrigger={refreshTrigger}
              />
            </div>
          </div>
        )}
      </main>

      {showExpenseForm && (
        <div className="modal-overlay" onClick={closeExpenseForm}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <button 
              className="modal-close-button" 
              onClick={closeExpenseForm}
              aria-label="Close"
            >
              ×
            </button>
            <NewExpense onExpenseAdded={handleExpenseAdded} onExpensesAdded={handleExpensesAdded} people={people} />
          </div>
        </div>
      )}

      {showSettingsModal && <Suspense fallback={null}><ErrorBoundary name="SettingsModal"><SettingsModal /></ErrorBoundary></Suspense>}

      {showSystemModal && <Suspense fallback={null}><ErrorBoundary name="SystemModal"><SystemModal /></ErrorBoundary></Suspense>}

      {showAnnualSummary && (
        <Suspense fallback={null}>
        <div className="modal-overlay" onClick={closeAnnualSummary}>
          <div className="modal-content modal-content-large" onClick={(e) => e.stopPropagation()}>
            <button 
              className="modal-close-button" 
              onClick={closeAnnualSummary}
              aria-label="Close"
            >
              ×
            </button>
            <ErrorBoundary name="AnnualSummary">
              <AnnualSummary year={selectedYear} />
            </ErrorBoundary>
          </div>
        </div>
        </Suspense>
      )}

      {showTaxDeductible && (
        <Suspense fallback={null}>
        <div className="modal-overlay" onClick={closeTaxDeductible}>
          <div className="modal-content modal-content-large" onClick={(e) => e.stopPropagation()}>
            <button 
              className="modal-close-button" 
              onClick={closeTaxDeductible}
              aria-label="Close"
            >
              ×
            </button>
            <ErrorBoundary name="TaxDeductible">
              <TaxDeductible year={selectedYear} refreshTrigger={refreshTrigger} />
            </ErrorBoundary>
          </div>
        </div>
        </Suspense>
      )}

      {showBudgets && (
        <Suspense fallback={null}>
        <ErrorBoundary name="BudgetsModal">
        <BudgetsModal
          isOpen={showBudgets}
          year={selectedYear}
          month={selectedMonth}
          onClose={handleCloseBudgets}
          onBudgetUpdated={handleBudgetUpdated}
          focusedCategory={budgetManagementFocusCategory}
          initialTab={budgetsInitialTab}
        />
        </ErrorBoundary>
        </Suspense>
      )}

      {showPeopleManagement && (
        <Suspense fallback={null}>
        <ErrorBoundary name="PeopleManagementModal">
        <PeopleManagementModal
          isOpen={showPeopleManagement}
          onClose={closePeopleManagement}
          onPeopleUpdated={handlePeopleUpdated}
        />
        </ErrorBoundary>
        </Suspense>
      )}

      {showAnalyticsHub && (
        <Suspense fallback={null}>
        <ErrorBoundary name="AnalyticsHubModal">
        <AnalyticsHubModal
          isOpen={showAnalyticsHub}
          onClose={closeAnalyticsHub}
          currentYear={selectedYear}
          currentMonth={selectedMonth}
          onViewExpenses={handleViewExpensesFromAnalytics}
          onViewCategory={handleViewCategoryFromAnalytics}
        />
        </ErrorBoundary>
        </Suspense>
      )}

      {showFinancialOverview && (
        <Suspense fallback={null}>
        <ErrorBoundary name="FinancialOverviewModal">
        <FinancialOverviewModal
          isOpen={showFinancialOverview}
          onClose={() => {
            closeFinancialOverview();
          }}
          year={selectedYear}
          month={selectedMonth}
          onUpdate={triggerRefresh}
          onPaymentMethodsUpdate={onPaymentMethodsUpdate}
          initialTab={financialOverviewInitialTab}
        />
        </ErrorBoundary>
        </Suspense>
      )}

      {/* Standalone CreditCardDetailView - opened from notification banners */}
      {creditCardDetailState.show && (
        <Suspense fallback={null}>
        <ErrorBoundary name="CreditCardDetailView">
        <CreditCardDetailView
          paymentMethodId={creditCardDetailState.paymentMethodId}
          isOpen={creditCardDetailState.show}
          onClose={closeCreditCardDetail}
          initialTab={creditCardDetailState.initialTab}
          initialAction={creditCardDetailState.initialAction}
          reminderData={creditCardDetailState.reminderData}
        />
        </ErrorBoundary>
        </Suspense>
      )}

      {/* Floating Add Button */}
      <FloatingAddButton
        onAddExpense={openExpenseForm}
        expenseCount={currentMonthExpenseCount}
      />

      {/* Sync toast notifications for remote data changes */}
      <SyncToast subscribe={subscribeToasts} getSnapshot={getToastSnapshot} />

      {/* Version upgrade notification modal */}
      <VersionUpgradeModal
        isOpen={showUpgradeModal}
        onClose={handleUpgradeClose}
        newVersion={upgradeVersion}
        changelogEntries={upgradeChangelog}
      />

      {/* Mobile bottom tab bar — hidden on desktop via CSS */}
      <nav className="mobile-tab-bar" aria-label="Mobile navigation">
        <button
          className={mobileTab === 'expenses' ? 'active' : ''}
          onClick={() => setMobileTab('expenses')}
          aria-pressed={mobileTab === 'expenses'}
        >
          <Icon name="list" size={20} className="tab-icon" />
          <span>Expenses</span>
        </button>
        <button
          className={mobileTab === 'summary' ? 'active' : ''}
          onClick={() => setMobileTab('summary')}
          aria-pressed={mobileTab === 'summary'}
        >
          <Icon name="pieChart" size={20} className="tab-icon" />
          <span>Summary</span>
        </button>
      </nav>

      <footer className="App-footer">
        <span className="version">
          v{versionInfo?.version || '1.0.0'}
          {versionInfo?.docker && (
            <span className="docker-tag"> (Docker: {versionInfo.docker.tag})</span>
          )}
        </span>
      </footer>
    </div>
  );
}

export default App;
