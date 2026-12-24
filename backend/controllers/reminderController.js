const reminderService = require('../services/reminderService');
const autoPaymentLoggerService = require('../services/autoPaymentLoggerService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

/** The route's year and month as integers, or a 400 when either isn't a number or the month is outside 1–12. */
function parseYearMonth(params) {
  const year = parseInt(params.year, 10);
  const month = parseInt(params.month, 10);
  if (isNaN(year) || isNaN(month)) throw fail('Invalid year or month', 400);
  if (month < 1 || month > 12) throw fail('Month must be between 1 and 12', 400);
  return { year, month };
}

/** GET /api/reminders/status/:year/:month — every reminder type for the month */
const getReminderStatus = asyncHandler(async (req, res) => {
  const { year, month } = parseYearMonth(req.params);
  res.json(await reminderService.getReminderStatus(year, month));
});

/**
 * GET /api/reminders/auto-log-suggestions/:year/:month — fixed expenses linked to a loan whose due day has passed
 * and that have no loan payment logged this month yet
 */
const getAutoLogSuggestions = asyncHandler(async (req, res) => {
  const { year, month } = parseYearMonth(req.params);
  res.json(await autoPaymentLoggerService.getPendingAutoLogSuggestions(year, month));
});

module.exports = { getReminderStatus, getAutoLogSuggestions };
