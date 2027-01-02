const express = require('express');
const router = express.Router();
const loanBalanceController = require('../controllers/loanBalanceController');
const { asyncHandler } = require('../middleware/errorHandler');

// These four routes previously used sendServerError, which forced even typed and constraint
// failures to 500. Keep that contract; the central handler still logs and formats the error.
function preserveServerErrorStatus(error, req, res, next) {
  error.statusCode = 500;
  next(error);
}

// GET /api/loan-balances/total/history - Get total debt over time (must be before /:loanId)
router.get('/total/history', asyncHandler(loanBalanceController.getTotalDebtOverTime), preserveServerErrorStatus);

// GET /api/loan-balances/:loanId - Get balance history for a loan
router.get('/:loanId', asyncHandler(loanBalanceController.getBalanceHistory), preserveServerErrorStatus);

// GET /api/loan-balances/:loanId/:year/:month - Get balance entry for a specific month
router.get('/:loanId/:year/:month', asyncHandler(loanBalanceController.getBalanceForMonth), preserveServerErrorStatus);

// POST /api/loan-balances - Create or update a balance entry
router.post('/', asyncHandler(loanBalanceController.createOrUpdateBalance));

// PUT /api/loan-balances/:id - Update a balance entry by ID
router.put('/:id', asyncHandler(loanBalanceController.updateBalance));

// DELETE /api/loan-balances/:id - Delete a balance entry by ID
router.delete('/:id', asyncHandler(loanBalanceController.deleteBalance), preserveServerErrorStatus);

module.exports = router;
