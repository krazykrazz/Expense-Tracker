const investmentService = require('../services/investmentService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

function parseInvestmentId(value) {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Get all investments with current values
 * GET /api/investments
 */
const getAllInvestments = asyncHandler(async (_req, res) => {
  res.status(200).json(await investmentService.getAllInvestments());
});

/**
 * Create a new investment
 * POST /api/investments
 * Body: { name, type, initial_value }
 */
const createInvestment = asyncHandler(async (req, res) => {
  const investmentData = req.body || {};

  if (!investmentData.name || !investmentData.type || investmentData.initial_value === undefined) {
    throw fail('Name, type, and initial_value are required', 400);
  }

  const createdInvestment = await investmentService.createInvestment(
    investmentData,
    req.headers['x-tab-id'] ?? null
  );
  res.status(201).json(createdInvestment);
});

/**
 * Update an investment by ID
 * PUT /api/investments/:id
 * Body: { name, type, initial_value }
 */
const updateInvestment = asyncHandler(async (req, res) => {
  const id = parseInvestmentId(req.params.id);

  if (id === null) {
    throw fail('Invalid investment ID', 400);
  }

  const investmentData = req.body || {};

  if (!investmentData.name || !investmentData.type || investmentData.initial_value === undefined) {
    throw fail('Name, type, and initial_value are required', 400);
  }

  const updatedInvestment = await investmentService.updateInvestment(
    id,
    investmentData,
    req.headers['x-tab-id'] ?? null
  );

  if (!updatedInvestment) {
    throw fail('Investment not found', 404);
  }

  res.status(200).json(updatedInvestment);
});

/**
 * Delete an investment by ID
 * DELETE /api/investments/:id
 */
const deleteInvestment = asyncHandler(async (req, res) => {
  const id = parseInvestmentId(req.params.id);

  if (id === null) {
    throw fail('Invalid investment ID', 400);
  }

  const deleted = await investmentService.deleteInvestment(id, req.headers['x-tab-id'] ?? null);

  if (!deleted) {
    throw fail('Investment not found', 404);
  }

  res.status(200).json({ message: 'Investment deleted successfully' });
});

module.exports = {
  getAllInvestments,
  createInvestment,
  updateInvestment,
  deleteInvestment
};
