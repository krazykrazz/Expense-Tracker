const express = require('express');
const router = express.Router();
const incomeController = require('../controllers/incomeController');
const { asyncHandler } = require('../middleware/errorHandler');

// GET /api/income/annual/:year/by-category - Get annual income breakdown by category
router.get('/annual/:year/by-category', asyncHandler(incomeController.getAnnualIncomeByCategory));

// GET /api/income/:year/:month - Get all income sources for a specific month
router.get('/:year/:month', asyncHandler(incomeController.getMonthlyIncome));

// POST /api/income/:year/:month/copy-previous - Copy income sources from previous month
router.post('/:year/:month/copy-previous', asyncHandler(incomeController.copyFromPreviousMonth));

// POST /api/income - Create a new income source
router.post('/', asyncHandler(incomeController.createIncomeSource));

// PUT /api/income/:id - Update an income source by ID
router.put('/:id', asyncHandler(incomeController.updateIncomeSource));

// DELETE /api/income/:id - Delete an income source by ID
router.delete('/:id', asyncHandler(incomeController.deleteIncomeSource));

module.exports = router;
