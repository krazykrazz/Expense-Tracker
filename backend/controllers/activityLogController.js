const activityLogService = require('../services/activityLogService');
const settingsService = require('../services/settingsService');
const logger = require('../config/logger');
const { fail } = require('../utils/httpError');

/**
 * Get recent activity log events with pagination
 * Query parameters:
 *   - limit: number of events to return (default: 50, max: 200)
 *   - offset: number of events to skip (default: 0)
 */
async function getRecentEvents(req, res) {
  const rawLimit = req.query.limit !== undefined ? parseInt(req.query.limit) : 50;
  const limit = isNaN(rawLimit) ? 50 : rawLimit;
  const rawOffset = req.query.offset !== undefined ? parseInt(req.query.offset) : 0;
  const offset = isNaN(rawOffset) ? 0 : rawOffset;

  const events = await activityLogService.getRecentEvents(limit, offset);
  res.json(events);
}

/**
 * Get cleanup statistics
 * Returns information about retention policy and current event count
 */
async function getCleanupStats(req, res) {
  const stats = await activityLogService.getCleanupStats();
  res.json(stats);
}

/**
 * Get current retention policy settings
 * GET /api/activity-logs/settings
 */
async function getSettings(req, res) {
  const settings = await settingsService.getRetentionSettings();
  res.json(settings);
}

/**
 * Update retention policy settings
 * PUT /api/activity-logs/settings
 * Body: { maxAgeDays: number, maxCount: number }
 */
async function updateSettings(req, res) {
  const maxAgeDays = req.body?.maxAgeDays;
  const maxCount = req.body?.maxCount;

  if (maxAgeDays === undefined || maxAgeDays === null) {
    throw fail('Missing required field: maxAgeDays', 400);
  }
  if (maxCount === undefined || maxCount === null) {
    throw fail('Missing required field: maxCount', 400);
  }

  const updatedSettings = await settingsService.updateRetentionSettings(maxAgeDays, maxCount);
  logger.info('Retention settings updated via API:', updatedSettings);

  res.json({
    ...updatedSettings,
    message: 'Retention settings updated successfully'
  });
}

module.exports = {
  getRecentEvents,
  getCleanupStats,
  getSettings,
  updateSettings
};
