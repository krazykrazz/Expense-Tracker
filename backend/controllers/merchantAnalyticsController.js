const merchantAnalyticsService = require('../services/merchantAnalyticsService');
const { asyncHandler } = require('../middleware/errorHandler');

/**
 * Get top merchants by total spending
 * GET /api/analytics/merchants?period=year&sortBy=total
 */
const getTopMerchants = asyncHandler(async (req, res) => {
  const { period = 'year', sortBy = 'total', includeFixedExpenses = 'false', year, month } = req.query;

  const filters = { period, includeFixedExpenses: includeFixedExpenses === 'true' };
  if (year) {
    filters.year = parseInt(year);
  }
  if (month) {
    filters.month = parseInt(month);
  }

  const merchants = await merchantAnalyticsService.getTopMerchants(filters, sortBy);
  res.json(merchants);
});

/**
 * Get detailed statistics for a specific merchant
 * GET /api/analytics/merchants/:name?period=year
 */
const getMerchantDetails = asyncHandler(async (req, res) => {
  const { name } = req.params;
  const { period = 'year', includeFixedExpenses = 'false', year, month } = req.query;

  const filters = { period, includeFixedExpenses: includeFixedExpenses === 'true' };
  if (year) {
    filters.year = parseInt(year);
  }
  if (month) {
    filters.month = parseInt(month);
  }

  const merchantDetails = await merchantAnalyticsService.getMerchantDetails(name, filters);
  res.json(merchantDetails);
});

/**
 * Get monthly spending trend for a merchant
 * GET /api/analytics/merchants/:name/trend?months=12
 */
const getMerchantTrend = asyncHandler(async (req, res) => {
  const { name } = req.params;
  const { months = 12, includeFixedExpenses = 'false' } = req.query;
  const monthsInt = parseInt(months);

  const trendData = await merchantAnalyticsService.getMerchantTrend(
    name,
    monthsInt,
    includeFixedExpenses === 'true'
  );
  res.json(trendData);
});

/**
 * Get all expenses for a specific merchant
 * GET /api/analytics/merchants/:name/expenses?period=year
 */
const getMerchantExpenses = asyncHandler(async (req, res) => {
  const { name } = req.params;
  const { period = 'year', includeFixedExpenses = 'false', year, month } = req.query;

  const filters = { period, includeFixedExpenses: includeFixedExpenses === 'true' };
  if (year) {
    filters.year = parseInt(year);
  }
  if (month) {
    filters.month = parseInt(month);
  }

  const expenses = await merchantAnalyticsService.getMerchantExpenses(name, filters);
  res.json(expenses);
});

module.exports = {
  getTopMerchants,
  getMerchantDetails,
  getMerchantTrend,
  getMerchantExpenses
};
