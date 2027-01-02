const budgetService = require('../services/budgetService');
const logger = require('../config/logger');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

// How each route answers a failure nobody expected. Writes that take a body have always answered 400.
const AS_SERVER_ERROR = { status: 500, code: 'INTERNAL_ERROR' };
const AS_BAD_REQUEST = { status: 400, code: 'INVALID_REQUEST' };

/**
 * Budget routes answer errors as `{ error: { code, message, details? } }`, which the central errorHandler does not
 * produce, so the handlers answer their own errors here. Expected failures carry `statusCode` and `code`.
 */
function budgetRouteHandler(unexpected, handler) {
  const run = asyncHandler(handler);
  return (req, res) => run(req, res, (error) => {
    if (!error.statusCode) {
      logger.error('Budget request failed:', error);
    }
    const { status, code } = error.statusCode ? { status: error.statusCode, code: error.code } : unexpected;
    res.status(status).json({
      error: { code, message: error.message, ...(error.details && { details: error.details }) }
    });
  });
}

const invalidRequest = (message) => fail(message, 400, { code: 'INVALID_REQUEST' });

function requireYearAndMonth({ year, month }) {
  if (!year || !month) {
    throw fail('Year and month query parameters are required', 400, { code: 'INVALID_DATE' });
  }
}

function parseBudgetId(value) {
  const id = parseInt(value);
  if (isNaN(id)) {
    throw invalidRequest('Invalid budget ID');
  }
  return id;
}

/**
 * Get budgets for a specific month
 * GET /api/budgets?year=2025&month=11
 */
const getBudgets = budgetRouteHandler(AS_SERVER_ERROR, async (req, res) => {
  requireYearAndMonth(req.query);
  const { year, month } = req.query;

  const budgets = await budgetService.getBudgets(year, month);
  const budgetsWithSpent = await Promise.all(
    budgets.map(async (budget) => {
      const spent = await budgetService.getSpentAmount(budget.year, budget.month, budget.category);
      return { ...budget, spent };
    })
  );

  res.status(200).json({ budgets: budgetsWithSpent });
});

/**
 * Create a new budget
 * POST /api/budgets
 * Body: { year, month, category, limit }
 */
const createBudget = budgetRouteHandler(AS_BAD_REQUEST, async (req, res) => {
  const { year, month, category, limit } = req.body;

  if (!year || !month || !category || limit === undefined || limit === null) {
    throw invalidRequest('Year, month, category, and limit are required');
  }

  const createdBudget = await budgetService.createBudget(year, month, category, limit, req.headers['x-tab-id'] ?? null);
  res.status(201).json(createdBudget);
});

/**
 * Update a budget limit
 * PUT /api/budgets/:id
 * Body: { limit }
 */
const updateBudget = budgetRouteHandler(AS_BAD_REQUEST, async (req, res) => {
  const id = parseBudgetId(req.params.id);
  const { limit } = req.body;

  if (limit === undefined || limit === null) {
    throw invalidRequest('Limit is required');
  }

  const updatedBudget = await budgetService.updateBudget(id, limit, req.headers['x-tab-id'] ?? null);
  res.status(200).json(updatedBudget);
});

/**
 * Delete a budget
 * DELETE /api/budgets/:id
 */
const deleteBudget = budgetRouteHandler(AS_SERVER_ERROR, async (req, res) => {
  const id = parseBudgetId(req.params.id);

  await budgetService.deleteBudget(id, req.headers['x-tab-id'] ?? null);
  res.status(204).send();
});

/**
 * Get budget summary for a specific month
 * GET /api/budgets/summary?year=2025&month=11
 */
const getBudgetSummary = budgetRouteHandler(AS_SERVER_ERROR, async (req, res) => {
  requireYearAndMonth(req.query);
  const { year, month } = req.query;

  const summary = await budgetService.getBudgetSummary(year, month);
  res.status(200).json(summary);
});

/**
 * Get budget history for a time period
 * GET /api/budgets/history?year=2025&month=11&months=6
 */
const getBudgetHistory = budgetRouteHandler(AS_SERVER_ERROR, async (req, res) => {
  requireYearAndMonth(req.query);
  const { year, month, months } = req.query;
  const periodMonths = months ? parseInt(months) : 6;

  const history = await budgetService.getBudgetHistory(year, month, periodMonths);
  res.status(200).json(history);
});

/**
 * Copy budgets from one month to another
 * POST /api/budgets/copy
 * Body: { sourceYear, sourceMonth, targetYear, targetMonth, overwrite }
 */
const copyBudgets = budgetRouteHandler(AS_BAD_REQUEST, async (req, res) => {
  const { sourceYear, sourceMonth, targetYear, targetMonth, overwrite } = req.body;

  if (!sourceYear || !sourceMonth || !targetYear || !targetMonth) {
    throw invalidRequest('sourceYear, sourceMonth, targetYear, and targetMonth are required');
  }

  const result = await budgetService.copyBudgets(
    sourceYear,
    sourceMonth,
    targetYear,
    targetMonth,
    overwrite || false,
    req.headers['x-tab-id'] ?? null
  );

  res.status(200).json(result);
});

/**
 * Get budget suggestion based on historical spending
 * GET /api/budgets/suggest?year=2025&month=11&category=Groceries
 */
const suggestBudget = budgetRouteHandler(AS_SERVER_ERROR, async (req, res) => {
  const { year, month, category } = req.query;

  if (!year || !month || !category) {
    throw invalidRequest('Year, month, and category query parameters are required');
  }

  const suggestion = await budgetService.suggestBudgetAmount(year, month, category);
  res.status(200).json(suggestion);
});

module.exports = {
  getBudgets,
  createBudget,
  updateBudget,
  deleteBudget,
  getBudgetSummary,
  getBudgetHistory,
  copyBudgets,
  suggestBudget
};
