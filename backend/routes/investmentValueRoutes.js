const express = require('express');
const router = express.Router();
const investmentValueController = require('../controllers/investmentValueController');
const { asyncHandler } = require('../middleware/errorHandler');

// GET /api/investment-values/:investmentId - Get all value entries for an investment
router.get('/:investmentId', asyncHandler(investmentValueController.getValueHistory));

// GET /api/investment-values/:investmentId/:year/:month - Get specific value entry
router.get('/:investmentId/:year/:month', asyncHandler(investmentValueController.getValueForMonth));

// POST /api/investment-values - Create or update a value entry
router.post('/', asyncHandler(investmentValueController.createOrUpdateValue));

// PUT /api/investment-values/:id - Update a value entry by ID
router.put('/:id', asyncHandler(investmentValueController.updateValue));

// DELETE /api/investment-values/:id - Delete a value entry by ID
router.delete('/:id', asyncHandler(investmentValueController.deleteValue));

module.exports = router;
