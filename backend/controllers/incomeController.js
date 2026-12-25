const incomeService = require('../services/incomeService');
const { fail } = require('../utils/httpError');

async function getMonthlyIncome(req, res) {
  const { year, month } = req.params;
  if (!year || !month) {
    throw fail('Year and month parameters are required', 400);
  }

  const yearNum = parseInt(year);
  const monthNum = parseInt(month);
  if (isNaN(yearNum) || isNaN(monthNum)) {
    throw fail('Year and month must be valid numbers', 400);
  }
  if (monthNum < 1 || monthNum > 12) {
    throw fail('Month must be between 1 and 12', 400);
  }

  const result = await incomeService.getMonthlyIncome(yearNum, monthNum);
  res.status(200).json(result);
}

async function createIncomeSource(req, res) {
  const incomeData = req.body ?? {};
  if (!incomeData.year || !incomeData.month || !incomeData.name || incomeData.amount === undefined) {
    throw fail('Year, month, name, and amount are required', 400);
  }

  const tabId = req.headers['x-tab-id'] ?? null;
  const createdIncome = await incomeService.createIncomeSource(incomeData, tabId);
  res.status(201).json(createdIncome);
}

async function updateIncomeSource(req, res) {
  const id = parseInt(req.params.id);
  if (isNaN(id)) {
    throw fail('Invalid income source ID', 400);
  }

  const incomeData = req.body ?? {};
  if (!incomeData.name || incomeData.amount === undefined) {
    throw fail('Name and amount are required', 400);
  }

  const tabId = req.headers['x-tab-id'] ?? null;
  const updatedIncome = await incomeService.updateIncomeSource(id, incomeData, tabId);
  if (!updatedIncome) {
    throw fail('Income source not found', 404);
  }
  res.status(200).json(updatedIncome);
}

async function deleteIncomeSource(req, res) {
  const id = parseInt(req.params.id);
  if (isNaN(id)) {
    throw fail('Invalid income source ID', 400);
  }

  const tabId = req.headers['x-tab-id'] ?? null;
  const deleted = await incomeService.deleteIncomeSource(id, tabId);
  if (!deleted) {
    throw fail('Income source not found', 404);
  }
  res.status(200).json({ message: 'Income source deleted successfully' });
}

async function copyFromPreviousMonth(req, res) {
  const { year, month } = req.params;
  if (!year || !month) {
    throw fail('Year and month parameters are required', 400);
  }

  const yearNum = parseInt(year);
  const monthNum = parseInt(month);
  if (isNaN(yearNum) || isNaN(monthNum)) {
    throw fail('Year and month must be valid numbers', 400);
  }
  if (monthNum < 1 || monthNum > 12) {
    throw fail('Month must be between 1 and 12', 400);
  }

  const copiedSources = await incomeService.copyFromPreviousMonth(yearNum, monthNum);
  if (copiedSources.length === 0) {
    throw fail('No income sources found in previous month to copy', 404);
  }
  res.status(201).json({
    message: `Copied ${copiedSources.length} income source(s) from previous month`,
    sources: copiedSources
  });
}

async function getAnnualIncomeByCategory(req, res) {
  const { year } = req.params;
  if (!year) {
    throw fail('Year parameter is required', 400);
  }

  const yearNum = parseInt(year);
  if (isNaN(yearNum)) {
    throw fail('Year must be a valid number', 400);
  }

  const byCategory = await incomeService.getAnnualIncomeByCategory(yearNum);
  res.status(200).json(byCategory);
}

module.exports = {
  getMonthlyIncome,
  createIncomeSource,
  updateIncomeSource,
  deleteIncomeSource,
  copyFromPreviousMonth,
  getAnnualIncomeByCategory
};
