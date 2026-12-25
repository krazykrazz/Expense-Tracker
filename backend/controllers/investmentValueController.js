const investmentValueService = require('../services/investmentValueService');
const { fail } = require('../utils/httpError');

async function getValueHistory(req, res) {
  const investmentId = parseInt(req.params.investmentId);
  if (isNaN(investmentId)) {
    throw fail('Invalid investment ID', 400);
  }

  const valueHistory = await investmentValueService.getValueHistory(investmentId);
  res.status(200).json(valueHistory);
}

async function getValueForMonth(req, res) {
  const investmentId = parseInt(req.params.investmentId);
  const year = parseInt(req.params.year);
  const month = parseInt(req.params.month);

  if (isNaN(investmentId)) {
    throw fail('Invalid investment ID', 400);
  }
  if (isNaN(year) || isNaN(month)) {
    throw fail('Year and month must be valid numbers', 400);
  }
  if (month < 1 || month > 12) {
    throw fail('Month must be between 1 and 12', 400);
  }

  const investmentValueRepository = require('../repositories/investmentValueRepository');
  const valueEntry = await investmentValueRepository.findByInvestmentAndMonth(investmentId, year, month);
  if (!valueEntry) {
    throw fail('Value entry not found for the specified month', 404);
  }

  res.status(200).json(valueEntry);
}

async function createOrUpdateValue(req, res) {
  const valueData = req.body ?? {};
  if (valueData.investment_id === undefined || valueData.year === undefined ||
      valueData.month === undefined || valueData.value === undefined) {
    throw fail('Investment ID, year, month, and value are required', 400);
  }

  const valueEntry = await investmentValueService.createOrUpdateValue(valueData);
  res.status(201).json(valueEntry);
}

async function updateValue(req, res) {
  const id = parseInt(req.params.id);
  if (isNaN(id)) {
    throw fail('Invalid value entry ID', 400);
  }

  const valueData = req.body ?? {};
  if (valueData.value === undefined) {
    throw fail('Value is required', 400);
  }

  const updatedValue = await investmentValueService.updateValue(id, valueData);
  if (!updatedValue) {
    throw fail('Value entry not found', 404);
  }
  res.status(200).json(updatedValue);
}

async function deleteValue(req, res) {
  const id = parseInt(req.params.id);
  if (isNaN(id)) {
    throw fail('Invalid value entry ID', 400);
  }

  const deleted = await investmentValueService.deleteValue(id);
  if (!deleted) {
    throw fail('Value entry not found', 404);
  }
  res.status(200).json({ message: 'Value entry deleted successfully' });
}

module.exports = {
  getValueHistory,
  getValueForMonth,
  createOrUpdateValue,
  updateValue,
  deleteValue
};
