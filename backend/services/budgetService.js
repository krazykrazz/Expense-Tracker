const budgetRepository = require('../repositories/budgetRepository');
const { getDatabase } = require('../database/db');
const { BUDGETABLE_CATEGORIES, normalizeCategory } = require('../utils/categories');
const activityLogService = require('./activityLogService');
const periodSummaryService = require('./periodSummaryService');
const { parseYearMonth } = require('../utils/validators');
const { loadWithCarryForward, copyRows, previousMonth, logMonthCopy } = require('../utils/monthlyRows');
const { fail } = require('../utils/httpError');

const budgetNotFound = () => fail('Budget not found', 404, { code: 'BUDGET_NOT_FOUND' });

class BudgetService {
  // Budgetable categories (excludes tax-deductible categories)
  static BUDGETABLE_CATEGORIES = BUDGETABLE_CATEGORIES;

  /**
   * Validate that a category is budgetable
   * @param {string} category - Category to validate
   * @throws {Error} If category is not budgetable
   */
  validateCategory(category) {
    const normalized = normalizeCategory(category);
    if (!BudgetService.BUDGETABLE_CATEGORIES.includes(normalized)) {
      throw fail(`Budget can only be set for ${BudgetService.BUDGETABLE_CATEGORIES.join(', ')} categories`, 400,
        { code: 'INVALID_CATEGORY' });
    }
    return normalized;
  }

  /**
   * Validate budget amount
   * @param {number} limit - Budget limit to validate
   * @throws {Error} If limit is not valid
   */
  validateAmount(limit) {
    const amount = parseFloat(limit);
    if (isNaN(amount) || amount <= 0) {
      throw fail('Budget limit must be a positive number greater than zero', 400, {
        code: 'INVALID_BUDGET_AMOUNT',
        details: { field: 'limit', constraint: 'must be > 0' }
      });
    }
  }

  /**
   * Validate year and month
   * @param {number} year - Year to validate
   * @param {number} month - Month to validate (1-12)
   * @throws {Error} If year or month is invalid
   */
  validateYearMonth(year, month) {
    parseYearMonth(year, month);
  }

  /**
   * Create a new budget
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @param {string} category - Expense category
   * @param {number} limit - Budget limit amount
   * @returns {Promise<Object>} Created budget
   */
  async createBudget(year, month, category, limit, tabId = null) {
    // Validate inputs
    this.validateYearMonth(year, month);
    category = this.validateCategory(category);
    this.validateAmount(limit);

    const budget = {
      year: parseInt(year),
      month: parseInt(month),
      category,
      limit: parseFloat(limit)
    };

    try {
      const created = await budgetRepository.create(budget);
      
      // Log activity event
      await activityLogService.logEvent(
        'budget_added',
        'budget',
        created.id,
        `Added budget: ${category} - $${limit.toFixed(2)}`,
        {
          category,
          limit: parseFloat(limit),
          year: parseInt(year),
          month: parseInt(month),
          tabId
        }
      );
      
      return created;
    } catch (err) {
      // Handle duplicate budget error
      if (err.message && err.message.includes('UNIQUE constraint failed')) {
        throw fail('A budget already exists for this category and month', 409, { code: 'DUPLICATE_BUDGET' });
      }
      throw err;
    }
  }

  /**
   * Update a budget limit
   * @param {number} id - Budget ID
   * @param {number} limit - New budget limit amount
   * @returns {Promise<Object|null>} Updated budget or null if not found
   */
  async updateBudget(id, limit, tabId = null) {
    // Validate amount
    this.validateAmount(limit);

    // Fetch old budget for change tracking
    const oldBudget = await budgetRepository.findById(id);

    const updated = await budgetRepository.updateLimit(id, parseFloat(limit));
    
    if (!updated) {
      throw budgetNotFound();
    }

    // Build change description
    const changes = [];
    if (oldBudget && parseFloat(oldBudget.limit) !== parseFloat(limit)) {
      changes.push(`limit: $${parseFloat(oldBudget.limit).toFixed(2)} → $${parseFloat(limit).toFixed(2)}`);
    }
    const changeSummary = changes.length > 0 ? ` (${changes.join(', ')})` : '';

    // Log activity event
    await activityLogService.logEvent(
      'budget_updated',
      'budget',
      updated.id,
      `Updated budget: ${updated.category} - $${parseFloat(limit).toFixed(2)}${changeSummary}`,
      {
        category: updated.category,
        limit: parseFloat(limit),
        changes: changes,
        tabId
      }
    );

    return updated;
  }

  /**
   * Delete a budget
   * @param {number} id - Budget ID
   * @returns {Promise<boolean>} True if deleted
   */
  async deleteBudget(id, tabId = null) {
    // Get budget details before deletion for logging
    const budget = await budgetRepository.findById(id);
    
    if (!budget) {
      throw budgetNotFound();
    }
    
    const deleted = await budgetRepository.delete(id);
    
    if (!deleted) {
      throw budgetNotFound();
    }

    // Log activity event
    await activityLogService.logEvent(
      'budget_deleted',
      'budget',
      id,
      `Deleted budget: ${budget.category} - $${budget.limit.toFixed(2)}`,
      {
        category: budget.category,
        limit: budget.limit,
        tabId
      }
    );

    return true;
  }

  /**
   * Get budgets for a specific month with automatic carry-forward
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<Array>} Array of budgets
   */
  async getBudgets(year, month) {
    // Validate inputs
    this.validateYearMonth(year, month);

    const yearNum = parseInt(year);
    const monthNum = parseInt(month);

    // Read-only carry-forward: an empty month shows the previous month's budgets without persisting them
    return loadWithCarryForward(
      (y, m) => budgetRepository.findByYearMonth(y, m),
      yearNum,
      monthNum,
      ({ category, limit }) => ({ category, limit })
    );
  }

  /**
   * Calculate progress percentage
   * @param {number} spent - Amount spent
   * @param {number} limit - Budget limit
   * @returns {number} Progress percentage (spent / limit * 100)
   */
  calculateProgress(spent, limit) {
    if (limit <= 0) {
      return 0;
    }
    return (spent / limit) * 100;
  }

  /**
   * Calculate budget status based on progress percentage
   * @param {number} progress - Progress percentage
   * @returns {string} Status: 'safe', 'warning', 'danger', or 'critical'
   */
  calculateBudgetStatus(progress) {
    if (progress >= 100) {
      return 'critical';
    }
    if (progress >= 90) {
      return 'danger';
    }
    if (progress >= 80) {
      return 'warning';
    }
    return 'safe';
  }

  /**
   * Get spent amount for a category in a specific month
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @param {string} category - Expense category
   * @returns {Promise<number>} Total spent amount
   */
  async getSpentAmount(year, month, category) {
    const db = await getDatabase();

    return new Promise((resolve, reject) => {
      // A date range rather than strftime() on the column, so the date indexes can be used
      const sql = `
        SELECT SUM(amount) as total
        FROM expenses
        WHERE date >= ? AND date < ?
          AND type = ?
      `;

      const y = parseInt(year);
      const m = parseInt(month);
      const start = `${y}-${String(m).padStart(2, '0')}-01`;
      const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

      db.get(sql, [start, end, category], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row && row.total !== null ? parseFloat(row.total) : 0);
      });
    });
  }

  /**
   * Spent amount per category in a month, in one query (getSpentAmount for every category at once).
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<Map<string, number>>} category → total; categories with no spending are absent
   */
  async getSpentByCategory(year, month) {
    const db = await getDatabase();
    const y = parseInt(year);
    const m = parseInt(month);
    const start = `${y}-${String(m).padStart(2, '0')}-01`;
    const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;

    return new Promise((resolve, reject) => {
      db.all(
        'SELECT type, SUM(amount) as total FROM expenses WHERE date >= ? AND date < ? GROUP BY type',
        [start, end],
        (err, rows) => {
          if (err) {
            reject(err);
            return;
          }
          resolve(new Map((rows || []).filter(row => row.total !== null).map(row => [row.type, parseFloat(row.total)])));
        }
      );
    });
  }

  /**
   * Get budget progress for a specific budget
   * @param {number} budgetId - Budget ID
   * @returns {Promise<Object>} Budget progress object with spent, progress, remaining, and status
   */
  async getBudgetProgress(budgetId) {
    // Get the budget
    const budget = await budgetRepository.findById(budgetId);
    
    if (!budget) {
      throw budgetNotFound();
    }

    // Get spent amount for this category and month
    const spent = await this.getSpentAmount(budget.year, budget.month, budget.category);

    // Calculate progress and remaining
    const progress = this.calculateProgress(spent, budget.limit);
    const remaining = budget.limit - spent;
    const status = this.calculateBudgetStatus(progress);

    return {
      budget,
      spent,
      progress,
      remaining,
      status
    };
  }

  /**
   * Get budget summary for a specific month
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<Object>} Budget summary with totals and category details
   */
  async getBudgetSummary(year, month) {
    // Validate inputs
    this.validateYearMonth(year, month);

    const yearNum = parseInt(year);
    const monthNum = parseInt(month);

    // Get all budgets for this month (with automatic carry-forward)
    const budgets = await this.getBudgets(yearNum, monthNum);

    // If no budgets exist, return empty summary
    if (budgets.length === 0) {
      return {
        totalBudgeted: 0,
        totalSpent: 0,
        remaining: 0,
        progress: 0,
        budgetsOnTrack: 0,
        totalBudgets: 0,
        categories: []
      };
    }

    // Calculate spent amount for each budget and build category details
    const categories = [];
    let totalBudgeted = 0;
    let totalSpent = 0;
    let budgetsOnTrack = 0;

    for (const budget of budgets) {
      const spent = await this.getSpentAmount(yearNum, monthNum, budget.category);
      const progress = this.calculateProgress(spent, budget.limit);
      const remaining = budget.limit - spent;
      const status = this.calculateBudgetStatus(progress);

      // Count budgets that are on track (under 100%)
      if (progress < 100) {
        budgetsOnTrack++;
      }

      // Add to totals
      totalBudgeted += budget.limit;
      totalSpent += spent;

      // Add category details
      categories.push({
        budget,
        spent,
        progress,
        remaining,
        status
      });
    }

    // Calculate overall progress and remaining
    const overallProgress = this.calculateProgress(totalSpent, totalBudgeted);
    const overallRemaining = totalBudgeted - totalSpent;

    return {
      totalBudgeted,
      totalSpent,
      remaining: overallRemaining,
      progress: overallProgress,
      budgetsOnTrack,
      totalBudgets: budgets.length,
      categories
    };
  }

  /**
   * Suggest a budget amount based on historical spending
   * @param {number} year - Target year
   * @param {number} month - Target month (1-12)
   * @param {string} category - Expense category
   * @returns {Promise<Object>} Suggestion object with suggestedAmount, averageSpending, and basedOnMonths
   */
  async suggestBudgetAmount(year, month, category) {
    // Validate inputs
    this.validateYearMonth(year, month);
    category = this.validateCategory(category);

    const targetYear = parseInt(year);
    const targetMonth = parseInt(month);

    // Spending for the 6 months before the target month (including zero-spending months)
    const spendingData = [];
    let monthInfo = { year: targetYear, month: targetMonth };
    for (let i = 0; i < 6; i++) {
      monthInfo = previousMonth(monthInfo.year, monthInfo.month);
      spendingData.push(await this.getSpentAmount(monthInfo.year, monthInfo.month, category));
    }

    // Calculate average spending across all 6 months
    const totalSpending = spendingData.reduce((sum, amount) => sum + amount, 0);
    const averageSpending = totalSpending / spendingData.length;

    // If no spending at all in any month, return 0
    if (totalSpending === 0) {
      return {
        category,
        suggestedAmount: 0,
        averageSpending: 0,
        basedOnMonths: spendingData.length
      };
    }

    // Round to nearest $50
    const suggestedAmount = Math.round(averageSpending / 50) * 50;

    return {
      category,
      suggestedAmount,
      averageSpending,
      basedOnMonths: spendingData.length
    };
  }

  /**
   * Manually copy budgets from one month to another
   * @param {number} sourceYear - Source year
   * @param {number} sourceMonth - Source month (1-12)
   * @param {number} targetYear - Target year
   * @param {number} targetMonth - Target month (1-12)
   * @param {boolean} overwrite - Whether to overwrite existing budgets in target month
   * @returns {Promise<Object>} Copy statistics { copied, skipped, overwritten }
   */
  async copyBudgets(sourceYear, sourceMonth, targetYear, targetMonth, overwrite = false, tabId = null) {
    // Validate all inputs
    this.validateYearMonth(sourceYear, sourceMonth);
    this.validateYearMonth(targetYear, targetMonth);

    const srcYear = parseInt(sourceYear);
    const srcMonth = parseInt(sourceMonth);
    const tgtYear = parseInt(targetYear);
    const tgtMonth = parseInt(targetMonth);

    // Get budgets from source month - use getBudgets() to trigger auto-carry-forward if needed
    // This ensures we copy the budgets the user actually sees in the source month
    const sourceBudgets = await this.getBudgets(srcYear, srcMonth);

    // Validate source month has budgets
    if (sourceBudgets.length === 0) {
      throw fail('No budgets found in source month', 400, { code: 'NO_BUDGETS_TO_COPY' });
    }

    // Check for existing budgets in target month
    const existingBudgets = await budgetRepository.findByYearMonth(tgtYear, tgtMonth);

    // If target has budgets and overwrite is false, throw conflict error
    if (existingBudgets.length > 0 && !overwrite) {
      throw fail('Target month already has budgets. Set overwrite=true to replace.', 409, { code: 'COPY_CONFLICT' });
    }

    const result = await copyRows({
      sourceRows: sourceBudgets,
      existingRows: existingBudgets,
      keyOf: budget => budget.category,
      create: source => budgetRepository.create({
        year: tgtYear,
        month: tgtMonth,
        category: source.category,
        limit: source.limit
      }),
      update: (existing, source) => budgetRepository.updateLimit(existing.id, source.limit),
      overwrite
    });

    await logMonthCopy('budgets_copied', 'budget', 'budget', result,
      { year: srcYear, month: srcMonth }, { year: tgtYear, month: tgtMonth }, tabId);

    return result;
  }

  /**
   * Get budget history for a specific time period
   * @param {number} year - End year
   * @param {number} month - End month (1-12)
   * @param {number} periodMonths - Number of months to look back (3, 6, or 12)
   * @returns {Promise<Object>} Historical budget data with success rates and averages
   */
  async getBudgetHistory(year, month, periodMonths = 6) {
    // Validate inputs
    this.validateYearMonth(year, month);

    const endYear = parseInt(year);
    const endMonth = parseInt(month);
    const period = parseInt(periodMonths);

    // Validate period
    if (![3, 6, 12].includes(period)) {
      throw fail('Period must be 3, 6, or 12 months', 400, { code: 'INVALID_REQUEST' });
    }

    // Calculate start date
    const startDate = this._calculateStartDate(endYear, endMonth, period);

    // Get all months in the period
    const months = this._generateMonthRange(startDate.year, startDate.month, endYear, endMonth);

    // Collect all budgets and spending for each month
    const monthlyData = [];

    for (const monthInfo of months) {
      // Get budgets for this month (without auto-carry-forward to get actual data)
      const budgets = await budgetRepository.findByYearMonth(monthInfo.year, monthInfo.month);

      // Get spending for each budgetable category (one query for the month)
      const spentByCategory = await this.getSpentByCategory(monthInfo.year, monthInfo.month);
      const spending = {};
      for (const category of BudgetService.BUDGETABLE_CATEGORIES) {
        spending[category] = spentByCategory.get(category) || 0;
      }

      monthlyData.push({
        year: monthInfo.year,
        month: monthInfo.month,
        budgets,
        spending
      });
    }

    // Aggregate data by category
    const categories = {};

    for (const category of BudgetService.BUDGETABLE_CATEGORIES) {
      const history = [];
      let totalSpent = 0;
      let totalBudgeted = 0;
      let monthsWithBudget = 0;
      let monthsBudgetMet = 0;

      for (const monthData of monthlyData) {
        const budget = monthData.budgets.find(b => b.category === category);
        const spent = monthData.spending[category];

        // Add to history
        history.push({
          year: monthData.year,
          month: monthData.month,
          budgeted: budget ? budget.limit : null,
          spent: spent,
          met: budget ? spent <= budget.limit : null
        });

        // Track totals for averages and success rate
        totalSpent += spent;

        if (budget) {
          monthsWithBudget++;
          totalBudgeted += budget.limit;
          if (spent <= budget.limit) {
            monthsBudgetMet++;
          }
        }
      }

      // Calculate success rate (percentage of months where budget was met)
      const successRate = monthsWithBudget > 0 
        ? (monthsBudgetMet / monthsWithBudget) * 100 
        : null;

      // Calculate average spending
      const averageSpent = monthlyData.length > 0 
        ? totalSpent / monthlyData.length 
        : 0;

      // Calculate average budgeted (only across months that have a budget)
      const averageBudgeted = monthsWithBudget > 0 
        ? totalBudgeted / monthsWithBudget 
        : 0;

      categories[category] = {
        history,
        successRate,
        averageSpent,
        averageBudgeted
      };
    }

    return {
      period: {
        start: `${startDate.year}-${String(startDate.month).padStart(2, '0')}-01`,
        end: `${endYear}-${String(endMonth).padStart(2, '0')}-01`,
        months: period
      },
      categories,
      plannedSavings: await this._getPlannedSavingsHistory(months)
    };
  }

  /**
   * Planned vs actual savings per month. Actual saved is the Cash Flow net
   * (income - fixed - variable), so it matches the main-screen Balance.
   * @private
   * @param {Array<{year: number, month: number}>} months
   * @returns {Promise<Object>} { history, totalPlanned, totalSaved, successRate }; totals and
   *   success rate only cover months that have planned savings
   */
  async _getPlannedSavingsHistory(months) {
    const history = [];
    for (const monthInfo of months) {
      const { totals } = await periodSummaryService.getPeriodSummary(monthInfo, monthInfo);
      const planned = totals.plannedSavings;
      history.push({
        year: monthInfo.year,
        month: monthInfo.month,
        planned,
        saved: totals.net,
        met: planned > 0 ? totals.net >= planned : null
      });
    }

    const plannedMonths = history.filter(h => h.planned > 0);
    const sum = (field) => Math.round(plannedMonths.reduce((total, h) => total + h[field], 0) * 100) / 100;

    return {
      history,
      totalPlanned: sum('planned'),
      totalSaved: sum('saved'),
      successRate: plannedMonths.length > 0
        ? (plannedMonths.filter(h => h.met).length / plannedMonths.length) * 100
        : null
    };
  }

  /**
   * Calculate start date for a period
   * @private
   * @param {number} endYear - End year
   * @param {number} endMonth - End month
   * @param {number} periodMonths - Number of months to look back
   * @returns {Object} Start date { year, month }
   */
  _calculateStartDate(endYear, endMonth, periodMonths) {
    let year = endYear;
    let month = endMonth - periodMonths + 1;

    while (month < 1) {
      month += 12;
      year -= 1;
    }

    return { year, month };
  }

  /**
   * Generate array of months in a range
   * @private
   * @param {number} startYear - Start year
   * @param {number} startMonth - Start month
   * @param {number} endYear - End year
   * @param {number} endMonth - End month
   * @returns {Array<Object>} Array of { year, month } objects
   */
  _generateMonthRange(startYear, startMonth, endYear, endMonth) {
    const months = [];
    let currentYear = startYear;
    let currentMonth = startMonth;

    while (currentYear < endYear || (currentYear === endYear && currentMonth <= endMonth)) {
      months.push({ year: currentYear, month: currentMonth });

      currentMonth++;
      if (currentMonth > 12) {
        currentMonth = 1;
        currentYear++;
      }
    }

    return months;
  }
}

module.exports = new BudgetService();
