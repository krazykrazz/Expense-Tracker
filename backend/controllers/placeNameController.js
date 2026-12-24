const placeNameService = require('../services/placeNameService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

/** GET /api/expenses/place-names/analyze — groups of similar place names */
const analyzePlaceNames = asyncHandler(async (req, res) => {
  res.json(await placeNameService.analyzePlaceNames());
});

/** POST /api/expenses/place-names/standardize — body { updates: [{ from: string[], to: string }] } */
const standardizePlaceNames = asyncHandler(async (req, res) => {
  const updates = req.body?.updates;
  if (!updates) throw fail('updates array is required', 400);
  res.json(await placeNameService.standardizePlaceNames(updates, req.headers['x-tab-id'] ?? null));
});

module.exports = {
  analyzePlaceNames,
  standardizePlaceNames
};
