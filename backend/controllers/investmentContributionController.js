const investmentContributionService = require('../services/investmentContributionService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

const idParam = (value) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw fail('Invalid id', 400);
  return id;
};

/** GET /api/investment-contributions/:investmentId — the investment's contributions and totals */
const list = asyncHandler(async (req, res) => {
  res.json(await investmentContributionService.list(idParam(req.params.investmentId)));
});

/** POST /api/investment-contributions — Body: { investment_id, date, amount, notes? } */
const create = asyncHandler(async (req, res) => {
  res.status(201).json(await investmentContributionService.create(req.body || {}));
});

/** DELETE /api/investment-contributions/:id — one recorded from a bank transfer sends that transfer back to the Inbox */
const remove = asyncHandler(async (req, res) => {
  res.json(await investmentContributionService.delete(idParam(req.params.id)));
});

module.exports = { list, create, remove };
