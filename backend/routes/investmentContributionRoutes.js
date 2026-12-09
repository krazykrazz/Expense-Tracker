const express = require('express');
const router = express.Router();
const investmentContributionController = require('../controllers/investmentContributionController');

// GET /api/investment-contributions/:investmentId - Contributions to an investment, with this year's and all-time totals
router.get('/:investmentId', investmentContributionController.list);

// POST /api/investment-contributions - Add a contribution by hand
router.post('/', investmentContributionController.create);

// DELETE /api/investment-contributions/:id - Delete a contribution
router.delete('/:id', investmentContributionController.remove);

module.exports = router;
