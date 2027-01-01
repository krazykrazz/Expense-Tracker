import { useState, useEffect } from 'react';
import useTabState from '../../hooks/useTabState';
import useCarryForward from '../../hooks/useCarryForward';
import {
  getBudgets,
  getBudgetSummary,
  createBudget,
  updateBudget,
  deleteBudget,
  copyBudgets,
  getBudgetSuggestion,
  getBudgetHistory
} from '../../services/budgetApi';
import { getCategories } from '../../services/categoriesApi';
import { validateAmount } from '../../utils/validation';
import { getMonthNameLong, getMonthNameShort, formatCAD } from '../../utils/formatters';
import { createLogger } from '../../utils/logger';
import BudgetCard from './BudgetCard';
import BudgetProgressBar from './BudgetProgressBar';
import BudgetPlanTab from './BudgetPlanTab';
import ConfirmDialog from '../shared/ConfirmDialog';
import './BudgetsModal.css';
import Icon from '../shared/Icon';
import { useReloadTracker } from '../../hooks/useReloadTracker';
import { useSyncReload } from '../../hooks/useSyncEvent';

const logger = createLogger('BudgetsModal');

// ─── Manage Tab Content ───────────────────────────────────────────────────────

const ManageTabContent = ({ year, month, onBudgetUpdated, focusedCategory }) => {
  const [budgets, setBudgets] = useState([]);
  const [summary, setSummary] = useState(null);
  const [categories, setCategories] = useState([]);
  const [editingCategory, setEditingCategory] = useState(null);
  const [editAmount, setEditAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [validationErrors, setValidationErrors] = useState({});
  const [isCopying, setIsCopying] = useState(false);
  const [suggestion, setSuggestion] = useState(null);
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [confirmState, setConfirmState] = useState({ open: false, title: '', message: '', onConfirm: null, variant: 'danger' });

  useEffect(() => {
    const fetchCategoriesData = async () => {
      try {
        const categoriesData = await getCategories();
        const budgetableCategories = (categoriesData || [])
          .filter(cat => typeof cat === 'string' && !cat.startsWith('Tax -'));
        setCategories(budgetableCategories);
      } catch (err) {
        logger.error('Error fetching categories:', err);
        setCategories([]);
      }
    };
    fetchCategoriesData();
  }, []);

  useEffect(() => {
    fetchBudgets();
    if (focusedCategory && typeof focusedCategory === 'string') {
      setTimeout(() => {
        handleEditBudget(focusedCategory);
      }, 100);
    }
  }, [year, month, focusedCategory]);

  const trackBudgets = useReloadTracker();

  const loadBudgets = async (load = trackBudgets(true)) => {
    const data = await getBudgets(year, month);
    const loaded = data.budgets || [];
    const nextSummary = await getBudgetSummary(year, month);
    if (load.isLatest()) {
      setBudgets(loaded);
      setSummary(nextSummary);
      load.loaded();
    }
    return loaded;
  };

  const fetchBudgets = async (background) => {
    const load = trackBudgets(background);
    if (!load.quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      await loadBudgets(load);
    } catch (err) {
      logger.error('Error fetching budgets:', err);
      if (!load.quiet && load.isLatest()) setError(err.message || 'Network error. Unable to load budgets.');
    } finally {
      if (!load.quiet) setLoading(false);
    }
  };

  useSyncReload(['budget', 'expense'], () => fetchBudgets(true));

  const { previousMonth, ensurePersisted } = useCarryForward({
    year,
    month,
    rows: budgets,
    copyFn: copyBudgets,
    reload: () => loadBudgets()
  });

  const clearValidationErrors = () => setValidationErrors({});

  const getBudgetForCategory = (category) => budgets.find(b => b.category === category);

  const handleEditBudget = async (category) => {
    if (!category || typeof category !== 'string') {
      logger.warn('handleEditBudget called with invalid category:', category);
      return;
    }
    const budget = getBudgetForCategory(category);
    setEditingCategory(category);
    setEditAmount(budget ? budget.limit.toString() : '');
    clearValidationErrors();
    setSuggestion(null);
    setLoadingSuggestion(true);
    try {
      const suggestionData = await getBudgetSuggestion(year, month, category);
      setSuggestion(suggestionData);
      if (!budget && suggestionData.suggestedAmount > 0) {
        setEditAmount(suggestionData.suggestedAmount.toString());
      }
    } catch (err) {
      logger.error('Error fetching budget suggestion:', err);
      setSuggestion(null);
    } finally {
      setLoadingSuggestion(false);
    }
  };

  const handleSaveBudget = async () => {
    setError(null);
    let amountError = validateAmount(editAmount);
    if (!amountError) {
      const amount = parseFloat(editAmount);
      if (amount <= 0) amountError = 'Budget limit must be greater than zero';
    }
    if (amountError) {
      setValidationErrors({ [editingCategory]: amountError });
      setError('Please fix the validation errors before saving.');
      return;
    }
    const amount = parseFloat(editAmount);
    setLoading(true);
    try {
      const stored = await ensurePersisted();
      const existingBudget = stored.find(b => b.category === editingCategory);
      if (existingBudget) {
        await updateBudget(existingBudget.id, amount);
      } else {
        await createBudget(year, month, editingCategory, amount);
      }
      await fetchBudgets();
      setEditingCategory(null);
      setEditAmount('');
      clearValidationErrors();
      if (onBudgetUpdated) onBudgetUpdated();
    } catch (err) {
      setError(err.message || 'Network error. Unable to save budget.');
      logger.error('Error saving budget:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelEdit = () => {
    setEditingCategory(null);
    setEditAmount('');
    setError(null);
    clearValidationErrors();
    setSuggestion(null);
  };

  const handleAcceptSuggestion = () => {
    if (suggestion && suggestion.suggestedAmount > 0) {
      setEditAmount(suggestion.suggestedAmount.toString());
    }
  };

  const handleDeleteBudget = async (category) => {
    const budget = getBudgetForCategory(category);
    if (!budget) return;
    setConfirmState({
      open: true,
      title: 'Remove Budget',
      message: `Are you sure you want to remove the budget for ${category}?`,
      variant: 'danger',
      onConfirm: async () => {
        setConfirmState(prev => ({ ...prev, open: false }));
        setLoading(true);
        setError(null);
        try {
          const stored = await ensurePersisted();
          const target = stored.find(b => b.category === category);
          if (target) {
            await deleteBudget(target.id);
            await loadBudgets();
            if (onBudgetUpdated) onBudgetUpdated();
          }
        } catch (err) {
          setError(err.message || 'Network error. Unable to delete budget.');
          logger.error('Error deleting budget:', err);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  const handleCopyFromPreviousMonth = async () => {
    const { year: prevYear, month: prevMonth } = previousMonth;

    const doCopy = async () => {
      setIsCopying(true);
      setError(null);
      try {
        const result = await copyBudgets(prevYear, prevMonth, year, month, true);
        if (result.copied === 0 && result.overwritten === 0) {
          setConfirmState({
            open: true,
            title: 'No Budgets Found',
            message: `No budgets found in ${getMonthNameLong(prevMonth)} ${prevYear} to copy.`,
            variant: 'info',
            alertOnly: true,
            onConfirm: () => setConfirmState(prev => ({ ...prev, open: false })),
          });
        } else {
          await fetchBudgets();
          if (onBudgetUpdated) onBudgetUpdated();
        }
      } catch (err) {
        setError(err.message || 'Network error. Unable to copy budgets.');
        logger.error('Error copying budgets:', err);
      } finally {
        setIsCopying(false);
      }
    };

    if (budgets.some(b => !b.carriedForward)) {
      setConfirmState({
        open: true,
        title: 'Overwrite Budgets',
        message: 'This month already has budgets. Copy from previous month will overwrite them. Continue?',
        variant: 'warning',
        onConfirm: () => {
          setConfirmState(prev => ({ ...prev, open: false }));
          doCopy();
        },
      });
    } else {
      doCopy();
    }
  };

  const formatCurrency = (amount) => formatCAD(amount);

  return (
    <div className="budgets-tab-panel">
      <div className="budget-copy-section">
        <button
          className="budget-copy-button"
          onClick={handleCopyFromPreviousMonth}
          disabled={loading || isCopying}
        >
          {isCopying ? 'Copying...' : <><Icon name="copy" size={16} />Copy from Previous Month</>}
        </button>
      </div>

      {error && (
        <div className="budget-modal-error">
          <div>{error}</div>
          {budgets.length === 0 && !loading && (
            <button className="budget-error-retry-button" onClick={fetchBudgets}>Retry</button>
          )}
        </div>
      )}

      <div className="budget-modal-content">
        {budgets.some(b => b.carriedForward) && (
          <p className="plan-note">Showing last month&apos;s budgets. They are saved to this month when you change one.</p>
        )}
        {loading && budgets.length === 0 ? (
          <div className="budget-modal-loading">Loading budgets...</div>
        ) : (
          <>
            {budgets.length > 0 && summary && (
              <div className="budget-overview-section">
                <h3 className="budget-section-title">Budget Overview</h3>
                <div className="budget-summary-stats">
                  <div className="budget-summary-stat">
                    <span className="stat-label">Total Budgeted</span>
                    <span className="stat-value">{formatCurrency(summary.totalBudgeted || 0)}</span>
                  </div>
                  <div className="budget-summary-stat">
                    <span className="stat-label">Total Spent</span>
                    <span className="stat-value spent">{formatCurrency(summary.totalSpent || 0)}</span>
                  </div>
                  <div className="budget-summary-stat">
                    <span className="stat-label">{(summary.remaining || 0) >= 0 ? 'Remaining' : 'Over Budget'}</span>
                    <span className={`stat-value ${(summary.remaining || 0) >= 0 ? 'positive' : 'negative'}`}>
                      {formatCurrency(summary.remaining || 0)}
                    </span>
                  </div>
                  <div className="budget-summary-stat">
                    <span className="stat-label">On Track</span>
                    <span className="stat-value">{summary.budgetsOnTrack || 0} / {summary.totalBudgets || budgets.length}</span>
                  </div>
                </div>
                <div className="budget-overall-progress">
                  <h4 className="progress-subtitle">Overall Budget Progress</h4>
                  <BudgetProgressBar
                    category="Overall"
                    budgetLimit={summary.totalBudgeted || 0}
                    spent={summary.totalSpent || 0}
                    showAlert={true}
                  />
                </div>
                <div className="budget-category-cards">
                  <h4 className="progress-subtitle">Category Budgets</h4>
                  <div className="budget-cards-grid">
                    {budgets.map((budget) => (
                      <BudgetCard
                        key={budget.category}
                        category={budget.category}
                        budgetLimit={budget.limit}
                        spent={budget.spent}
                        previousMonthSpent={budget.previousMonthSpent || null}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="budget-management-section">
              <h3 className="budget-section-title">Manage Budget Limits</h3>
              <div className="budget-categories-list">
                <div className="budget-list-header">
                  <span className="budget-header-category">Category</span>
                  <span className="budget-header-limit">Budget Limit</span>
                  <span className="budget-header-actions">Actions</span>
                </div>
                {categories.map((category) => {
                  const budget = getBudgetForCategory(category);
                  const isEditing = editingCategory === category;
                  return (
                    <div key={category} className="budget-category-item">
                      <div className="budget-category-name">{category}</div>
                      {isEditing ? (
                        <div className="budget-edit-section">
                          <div className="budget-input-group">
                            <input
                              type="number"
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                              placeholder="0.00"
                              step="0.01"
                              min="0"
                              className={`budget-edit-amount ${validationErrors[category] ? 'input-error' : ''}`}
                              disabled={loading}
                              autoFocus
                            />
                            {validationErrors[category] && (
                              <span className="validation-error">{validationErrors[category]}</span>
                            )}
                            {loadingSuggestion && (
                              <div className="budget-suggestion loading">
                                <span className="suggestion-icon">💡</span>
                                <span className="suggestion-text">Loading suggestion...</span>
                              </div>
                            )}
                            {!loadingSuggestion && suggestion && suggestion.suggestedAmount > 0 && (
                              <div className="budget-suggestion">
                                <span className="suggestion-icon">💡</span>
                                <span className="suggestion-text">
                                  Suggested: {formatCurrency(suggestion.suggestedAmount)}
                                  {suggestion.basedOnMonths > 0 && (
                                    <span className="suggestion-detail">
                                      {' '}(Based on {suggestion.basedOnMonths} month{suggestion.basedOnMonths > 1 ? 's' : ''} average: {formatCurrency(suggestion.averageSpending)})
                                    </span>
                                  )}
                                </span>
                                {editAmount !== suggestion.suggestedAmount.toString() && (
                                  <button
                                    className="suggestion-accept-button"
                                    onClick={handleAcceptSuggestion}
                                    disabled={loading}
                                    title="Use suggested amount"
                                  >
                                    Use
                                  </button>
                                )}
                              </div>
                            )}
                            {!loadingSuggestion && suggestion && suggestion.suggestedAmount === 0 && (
                              <div className="budget-suggestion no-data">
                                <span className="suggestion-icon">ℹ️</span>
                                <span className="suggestion-text">No historical data available for this category</span>
                              </div>
                            )}
                          </div>
                          <div className="budget-edit-actions">
                            <button className="budget-save-button" onClick={handleSaveBudget} disabled={loading} title="Save">
                              {loading ? '...' : '✓'}
                            </button>
                            <button className="budget-cancel-button" onClick={handleCancelEdit} disabled={loading} title="Cancel">
                              ✕
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="budget-category-limit">
                            {budget ? formatCurrency(budget.limit) : <span className="budget-not-set">Not set</span>}
                          </div>
                          <div className="budget-category-actions">
                            <button
                              className="budget-edit-button"
                              onClick={() => handleEditBudget(category)}
                              disabled={loading}
                              title={budget ? 'Edit budget' : 'Set budget'}
                            >
                              {budget ? '✏️' : '➕'}
                            </button>
                            {budget && (
                              <button
                                className="budget-delete-button"
                                onClick={() => handleDeleteBudget(category)}
                                disabled={loading}
                                title="Remove budget"
                              >
                                🗑️
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="budget-info-section">
                <p className="budget-info-text">
                  💡 <strong>Tip:</strong> Budgets apply to all categories except tax-deductible expenses (Tax - Medical, Tax - Donation), which are tracked separately.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        variant={confirmState.variant}
        alertOnly={confirmState.alertOnly}
        confirmLabel={confirmState.variant === 'danger' ? 'Delete' : 'Continue'}
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState(prev => ({ ...prev, open: false }))}
      />
    </div>
  );
};

// ─── History Tab Content ──────────────────────────────────────────────────────

const HistoryTabContent = ({ year, month }) => {
  const [historyData, setHistoryData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [periodMonths, setPeriodMonths] = useState(6);

  const trackHistory = useReloadTracker();

  useEffect(() => {
    fetchHistoryData();
  }, [year, month, periodMonths]);

  const fetchHistoryData = async (background) => {
    const load = trackHistory(background);
    if (!load.quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await getBudgetHistory(year, month, periodMonths);
      if (!load.isLatest()) return;
      setHistoryData(data);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching budget history:', err);
      if (!load.quiet) setError(err.message || 'Failed to load budget history');
    } finally {
      if (!load.quiet && load.isLatest()) setLoading(false);
    }
  };

  useSyncReload(['budget', 'expense', 'income', 'fixed_expense'], () => fetchHistoryData(true));

  const handleExportCSV = () => {
    if (!historyData || !historyData.categories) return;
    const money = (value) => (value === null || value === undefined ? '' : value.toFixed(2));
    const headers = ['Category', 'Month', 'Year', 'Budgeted', 'Spent', 'Variance', 'Met Budget'];
    const rows = [];
    Object.entries(historyData.categories).forEach(([category, categoryData]) => {
      categoryData.history.forEach((monthData) => {
        const hasBudget = monthData.budgeted !== null && monthData.budgeted !== undefined;
        rows.push([
          category,
          monthData.month,
          monthData.year,
          money(monthData.budgeted),
          money(monthData.spent),
          hasBudget ? money(monthData.budgeted - monthData.spent) : '',
          hasBudget ? (monthData.met ? 'Yes' : 'No') : ''
        ]);
      });
    });
    // Savings rows: Spent holds the amount actually saved, Variance is saved - planned
    (historyData.plannedSavings?.history || [])
      .filter((monthData) => monthData.planned > 0)
      .forEach((monthData) => {
        rows.push([
          'Planned savings',
          monthData.month,
          monthData.year,
          money(monthData.planned),
          money(monthData.saved),
          money(monthData.saved - monthData.planned),
          monthData.met ? 'Yes' : 'No'
        ]);
      });
    const csvContent = [headers.join(','), ...rows.map(row => row.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `budget-history-${year}-${month}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const formatCurrency = (amount) => formatCAD(amount);

  const formatPercentage = (value) => `${value.toFixed(1)}%`;

  if (loading) {
    return <div className="budget-modal-loading">Loading budget history...</div>;
  }

  if (error) {
    return <div className="budget-history-error">Error: {error}</div>;
  }

  const hasData = historyData && historyData.categories && Object.keys(historyData.categories).length > 0;
  const plannedSavings = historyData?.plannedSavings;
  const hasPlannedSavings = (plannedSavings?.totalPlanned || 0) > 0;

  return (
    <div className="budgets-tab-panel">
      <div className="period-selector">
        <label>Time Period:</label>
        <div className="period-buttons">
          {[3, 6, 12].map((n) => (
            <button
              key={n}
              className={`period-btn ${periodMonths === n ? 'active' : ''}`}
              onClick={() => setPeriodMonths(n)}
            >
              {n} Months
            </button>
          ))}
        </div>
      </div>

      {!hasData ? (
        <div className="empty-state">
          <p>No budget history available for the selected period.</p>
          <p className="empty-state-hint">Set up budgets and track expenses to see historical data.</p>
        </div>
      ) : (
        <>
          <div className="export-section">
            <button className="export-btn" onClick={handleExportCSV}>📥 Export to CSV</button>
          </div>

          <div className="history-table-container">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Success Rate</th>
                  <th>Avg Budgeted</th>
                  <th>Avg Spent</th>
                  <th>Avg Variance</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(historyData.categories).map(([category, categoryData]) => {
                  const avgBudgeted = categoryData.averageBudgeted || 0;
                  const avgSpent = categoryData.averageSpent || 0;
                  const avgVariance = avgBudgeted - avgSpent;
                  const successRate = categoryData.successRate || 0;
                  return (
                    <tr key={category}>
                      <td className="category-cell"><strong>{category}</strong></td>
                      <td className="success-rate-cell">
                        <span className={`success-rate ${successRate >= 80 ? 'good' : successRate >= 50 ? 'moderate' : 'poor'}`}>
                          {formatPercentage(successRate)}
                        </span>
                      </td>
                      <td className="amount-cell">{formatCurrency(avgBudgeted)}</td>
                      <td className="amount-cell">{formatCurrency(avgSpent)}</td>
                      <td className={`amount-cell ${avgVariance >= 0 ? 'positive' : 'negative'}`}>{formatCurrency(avgVariance)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="monthly-breakdown">
            <h3>Monthly Details</h3>
            {hasPlannedSavings && (
              <div className="category-section" data-testid="history-planned-savings">
                <h4 className="category-title">Planned savings</h4>
                <p className="plan-note">
                  Saved is income minus all expenses (the main-screen Balance).
                  {plannedSavings.successRate !== null && ` Plan met in ${formatPercentage(plannedSavings.successRate)} of planned months.`}
                </p>
                <div className="monthly-table-container">
                  <table className="monthly-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th>Planned</th>
                        <th>Saved</th>
                        <th>Difference</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plannedSavings.history.map((monthData) => {
                        const difference = monthData.saved - monthData.planned;
                        const hasPlan = monthData.planned > 0;
                        return (
                          <tr key={`${monthData.year}-${monthData.month}`}>
                            <td>{`${getMonthNameShort(monthData.month)} ${monthData.year}`}</td>
                            <td className="amount-cell">{hasPlan ? formatCurrency(monthData.planned) : 'No plan'}</td>
                            <td className={`amount-cell ${monthData.saved >= 0 ? '' : 'negative'}`}>{formatCurrency(monthData.saved)}</td>
                            <td className={`amount-cell ${difference >= 0 ? 'positive' : 'negative'}`}>
                              {hasPlan ? formatCurrency(difference) : '-'}
                            </td>
                            <td className="status-cell">
                              {hasPlan ? (
                                <span className={`status-badge ${monthData.met ? 'met' : 'exceeded'}`}>
                                  {monthData.met ? '✓ Met' : '✗ Short'}
                                </span>
                              ) : (
                                <span className="status-badge no-budget">No plan</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {Object.entries(historyData.categories).map(([category, categoryData]) => (
              <div key={category} className="category-section">
                <h4 className="category-title">{category}</h4>
                <div className="monthly-table-container">
                  <table className="monthly-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th>Budgeted</th>
                        <th>Spent</th>
                        <th>Variance</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {categoryData.history.map((monthData, index) => {
                        const variance = monthData.budgeted - monthData.spent;
                        const monthLabel = `${getMonthNameShort(monthData.month)} ${monthData.year}`;
                        return (
                          <tr key={index}>
                            <td>{monthLabel}</td>
                            <td className="amount-cell">{monthData.budgeted > 0 ? formatCurrency(monthData.budgeted) : 'No budget'}</td>
                            <td className="amount-cell">{formatCurrency(monthData.spent)}</td>
                            <td className={`amount-cell ${variance >= 0 ? 'positive' : 'negative'}`}>
                              {monthData.budgeted > 0 ? formatCurrency(variance) : '-'}
                            </td>
                            <td className="status-cell">
                              {monthData.budgeted > 0 ? (
                                <span className={`status-badge ${monthData.met ? 'met' : 'exceeded'}`}>
                                  {monthData.met ? '✓ Met' : '✗ Exceeded'}
                                </span>
                              ) : (
                                <span className="status-badge no-budget">No budget</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

// ─── BudgetsModal ─────────────────────────────────────────────────────────────

const BudgetsModal = ({ isOpen, onClose, year, month, onBudgetUpdated, focusedCategory = null, initialTab = null }) => {
  const [activeTab, setActiveTab] = useTabState('budgets-modal-tab', 'manage');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // focusCategory overrides persisted tab — always force manage tab when non-null
  useEffect(() => {
    if (focusedCategory !== null && focusedCategory !== undefined) {
      setActiveTab('manage');
    }
  }, [focusedCategory]);

  const handleClose = () => {
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="budgets-modal-container" onClick={(e) => e.stopPropagation()}>
        <div className="budgets-modal-header">
          <h2><Icon name="wallet" size={22} className="modal-title-icon" />Budgets — {getMonthNameLong(month)} {year}</h2>
          <button className="budgets-modal-close" onClick={handleClose} aria-label="Close">✕</button>
        </div>

        <div className="budgets-tabs">
          <button
            className={`tab-button ${activeTab === 'manage' ? 'active' : ''}`}
            onClick={() => setActiveTab('manage')}
          >
            <Icon name="list" size={16} />Manage
          </button>
          <button
            className={`tab-button ${activeTab === 'plan' ? 'active' : ''}`}
            onClick={() => setActiveTab('plan')}
          >
            <Icon name="compass" size={16} />Plan
          </button>
          <button
            className={`tab-button ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <Icon name="barChart" size={16} />History
          </button>
        </div>

        <div className="budgets-tab-content">
          {activeTab === 'manage' && (
            <ManageTabContent
              year={year}
              month={month}
              onBudgetUpdated={onBudgetUpdated}
              focusedCategory={focusedCategory}
            />
          )}
          {activeTab === 'plan' && (
            <BudgetPlanTab
              year={year}
              month={month}
              onBudgetUpdated={onBudgetUpdated}
              onManageBudgets={() => setActiveTab('manage')}
            />
          )}
          {activeTab === 'history' && (
            <HistoryTabContent year={year} month={month} />
          )}
        </div>
      </div>
    </div>
  );
};

export default BudgetsModal;
