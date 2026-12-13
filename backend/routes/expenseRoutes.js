const express = require('express');
const router = express.Router();
const expenseController = require('../controllers/expenseController');
const { asyncHandler } = require('../middleware/errorHandler');

// POST /api/expenses - Create a new expense
router.post('/expenses', expenseController.createExpense);

// POST /api/expenses/split - Create one expense per category from a single receipt
router.post('/expenses/split', asyncHandler(expenseController.createSplitExpense));

// GET /api/expenses - Get all expenses with optional filtering
router.get('/expenses', expenseController.getExpenses);

// GET /api/expenses/places - Get distinct place names (must be before /:id route)
router.get('/expenses/places', expenseController.getDistinctPlaces);

// GET /api/expenses/count - Get expense count (lightweight, must be before /:id route)
router.get('/expenses/count', expenseController.getExpenseCount);

// GET /api/expenses/suggest-category - Get suggested category for a place (must be before /:id route)
router.get('/expenses/suggest-category', expenseController.getSuggestedCategory);

// GET /api/expenses/summary - Get summary data (must be before /:id route)
router.get('/expenses/summary', expenseController.getSummary);

// GET /api/expenses/annual-summary - Get annual summary data
router.get('/expenses/annual-summary', expenseController.getAnnualSummary);

// GET /api/expenses/tax-deductible/summary - Get lightweight tax-deductible summary (for YoY comparison)
router.get('/expenses/tax-deductible/summary', expenseController.getTaxDeductibleYoYSummary);

// GET /api/expenses/tax-deductible - Get tax-deductible expenses summary
router.get('/expenses/tax-deductible', expenseController.getTaxDeductibleSummary);

// GET /api/expenses/:id - Get an expense by ID with people data
router.get('/expenses/:id', expenseController.getExpenseWithPeople);

// PUT /api/expenses/:id - Update an expense by ID
router.put('/expenses/:id', expenseController.updateExpense);

// PATCH /api/expenses/:id/insurance-status - Quick insurance status update
router.patch('/expenses/:id/insurance-status', expenseController.updateInsuranceStatus);

// DELETE /api/expenses/:id - Delete an expense by ID
router.delete('/expenses/:id', expenseController.deleteExpense);

// GET /api/monthly-gross - Get monthly gross income
router.get('/monthly-gross', expenseController.getMonthlyGross);

// POST /api/monthly-gross - Set monthly gross income
router.post('/monthly-gross', expenseController.setMonthlyGross);

// NOTE: /api/backup route moved to backupRoutes.js - now returns .tar.gz archive

module.exports = router;
