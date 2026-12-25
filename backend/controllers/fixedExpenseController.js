const fixedExpenseService = require('../services/fixedExpenseService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

function validateYear(year) {
  if (year < 1900) throw fail('Year must be at least 1900', 400);
  if (year > 2100) throw fail('Year must be at most 2100', 400);
}

/**
 * Get all fixed expense items for a specific month
 * GET /api/fixed-expenses/:year/:month
 * 
 * Returns fixed expenses with loan details when linked.
 * _Requirements: 1.4, 2.3, 6.4_
 */
const getMonthlyFixedExpenses = asyncHandler(async (req, res) => {
  const { year, month } = req.params;

  if (!year || !month) {
    throw fail('Year and month parameters are required', 400);
  }

  const yearNum = parseInt(year, 10);
  const monthNum = parseInt(month, 10);

  if (!Number.isInteger(yearNum) || !Number.isInteger(monthNum)) {
    throw fail('Year and month must be valid numbers', 400);
  }

  if (monthNum < 1 || monthNum > 12) {
    throw fail('Month must be between 1 and 12', 400);
  }

  validateYear(yearNum);
  const result = await fixedExpenseService.getMonthlyFixedExpensesWithLoans(yearNum, monthNum);
  res.status(200).json(result);
});

/**
 * Create a new fixed expense item
 * POST /api/fixed-expenses
 * Body: { year, month, name, amount, category, payment_type, payment_due_day?, linked_loan_id? }
 * 
 * Supports optional payment_due_day (1-31) and linked_loan_id for loan linkage.
 * _Requirements: 1.4, 2.3, 6.4_
 */
const createFixedExpense = asyncHandler(async (req, res) => {
  const fixedExpenseData = req.body ?? {};

  if (!fixedExpenseData.year || !fixedExpenseData.month || !fixedExpenseData.name || fixedExpenseData.amount === undefined) {
    throw fail('Year, month, name, and amount are required', 400);
  }

  const createdFixedExpense = await fixedExpenseService.createFixedExpense(fixedExpenseData, req.headers['x-tab-id'] ?? null);
  res.status(201).json(createdFixedExpense);
});

/**
 * Update a fixed expense item by ID
 * PUT /api/fixed-expenses/:id
 * Body: { name, amount, category, payment_type, payment_due_day?, linked_loan_id? }
 * 
 * Supports optional payment_due_day (1-31) and linked_loan_id for loan linkage.
 * _Requirements: 1.4, 2.3, 6.4_
 */
const updateFixedExpense = asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);

  if (!Number.isInteger(id)) {
    throw fail('Invalid fixed expense ID', 400);
  }

  const fixedExpenseData = req.body ?? {};

  if (!fixedExpenseData.name || fixedExpenseData.amount === undefined) {
    throw fail('Name and amount are required', 400);
  }

  const updatedFixedExpense = await fixedExpenseService.updateFixedExpense(id, fixedExpenseData, req.headers['x-tab-id'] ?? null);

  if (!updatedFixedExpense) {
    throw fail('Fixed expense not found', 404);
  }

  res.status(200).json(updatedFixedExpense);
});

/**
 * Delete a fixed expense item by ID
 * DELETE /api/fixed-expenses/:id
 */
const deleteFixedExpense = asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id, 10);

  if (!Number.isInteger(id)) {
    throw fail('Invalid fixed expense ID', 400);
  }

  const deleted = await fixedExpenseService.deleteFixedExpense(id, req.headers['x-tab-id'] ?? null);

  if (!deleted) {
    throw fail('Fixed expense not found', 404);
  }

  res.status(200).json({ message: 'Fixed expense deleted successfully' });
});

/**
 * Carry forward fixed expenses from previous month
 * POST /api/fixed-expenses/carry-forward
 * Body: { year, month }
 */
const carryForwardFixedExpenses = asyncHandler(async (req, res) => {
  const { year, month } = req.body ?? {};

  if (!year || !month) {
    throw fail('Year and month are required', 400);
  }

  if (!['string', 'number'].includes(typeof year) || !['string', 'number'].includes(typeof month)) {
    throw fail('Year and month must be valid numbers', 400);
  }

  const yearNum = parseInt(year, 10);
  const monthNum = parseInt(month, 10);

  if (!Number.isInteger(yearNum) || !Number.isInteger(monthNum)) {
    throw fail('Year and month must be valid numbers', 400);
  }

  if (monthNum < 1 || monthNum > 12) {
    throw fail('Month must be between 1 and 12', 400);
  }

  validateYear(yearNum);
  const result = await fixedExpenseService.carryForwardFixedExpenses(yearNum, monthNum, req.headers['x-tab-id'] ?? null);

  res.status(200).json({
    message: result.count === 0
      ? 'No fixed expenses found in previous month to carry forward'
      : `Carried forward ${result.count} fixed expense(s) from previous month`,
    items: result.items,
    count: result.count
  });
});

/**
 * Get fixed expenses linked to a specific loan
 * GET /api/fixed-expenses/by-loan/:loanId
 * 
 * Returns the most recent fixed expense entries linked to the specified loan.
 */
const getFixedExpensesByLoan = asyncHandler(async (req, res) => {
  const loanId = parseInt(req.params.loanId, 10);

  if (!Number.isInteger(loanId)) {
    throw fail('Invalid loan ID', 400);
  }

  const fixedExpenses = await fixedExpenseService.getFixedExpensesByLoanId(loanId);
  res.status(200).json(fixedExpenses);
});

module.exports = {
  getMonthlyFixedExpenses,
  createFixedExpense,
  updateFixedExpense,
  deleteFixedExpense,
  carryForwardFixedExpenses,
  getFixedExpensesByLoan
};
