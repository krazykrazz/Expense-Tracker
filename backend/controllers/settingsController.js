const settingsService = require('../services/settingsService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

/** GET /api/settings/timezone — the business timezone (the default when none is saved) */
const getTimezone = asyncHandler(async (req, res) => {
  res.json({ timezone: await settingsService.getBusinessTimezone() });
});

/** PUT /api/settings/timezone — body { timezone } (an IANA identifier, e.g. America/Toronto) */
const updateTimezone = asyncHandler(async (req, res) => {
  const { timezone } = req.body;
  if (!timezone) throw fail('timezone is required', 400);
  res.json({ timezone: await settingsService.updateBusinessTimezone(timezone) });
});

module.exports = { getTimezone, updateTimezone };
