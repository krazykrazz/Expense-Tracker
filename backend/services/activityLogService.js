const activityLogRepository = require('../repositories/activityLogRepository');
const settingsService = require('./settingsService');
const logger = require('../config/logger');
const { fail } = require('../utils/httpError');
const { getTabId } = require('../utils/requestContext');

// Track last cleanup run
let lastCleanupRun = null;
let lastCleanupDeletedCount = 0;

// SSE service injection (avoids circular dependency)
let _sseService = null;

/**
 * Inject the SSE service to enable broadcast on activity log events.
 * Called from server.js after both modules are loaded.
 * @param {object} svc - sseService instance
 */
function setSseService(svc) {
  _sseService = svc;
}

/**
 * Log an activity event (fire-and-forget pattern)
 * @param {string} eventType - Machine-readable event type
 * @param {string} entityType - Type of entity (expense, loan, etc.)
 * @param {number|null} entityId - ID of the entity (null for system events)
 * @param {string} userAction - Human-readable description
 * @param {object} metadata - Additional context data
 * @returns {Promise<void>} - Resolves immediately, errors are logged
 */
async function logEvent(eventType, entityType, entityId, userAction, metadata) {
  try {
    // Validate required fields
    if (!eventType || !entityType || !userAction) {
      logger.warn('Activity log: Missing required fields', { eventType, entityType, userAction });
      return;
    }

    // Validate that required fields are non-empty strings
    if (typeof eventType !== 'string' || eventType.trim() === '') {
      logger.warn('Activity log: event_type must be a non-empty string', { eventType });
      return;
    }

    if (typeof entityType !== 'string' || entityType.trim() === '') {
      logger.warn('Activity log: entity_type must be a non-empty string', { entityType });
      return;
    }

    if (typeof userAction !== 'string' || userAction.trim() === '') {
      logger.warn('Activity log: user_action must be a non-empty string', { userAction });
      return;
    }

    // Prepare event data
    const event = {
      event_type: eventType,
      entity_type: entityType,
      entity_id: entityId,
      user_action: userAction,
      metadata: metadata ? JSON.stringify(metadata) : null,
      timestamp: new Date().toISOString()
    };

    // Insert event
    await activityLogRepository.insert(event);

    // Broadcast SSE sync event after successful insert (fire-and-forget).
    // Falls back to the request's X-Tab-ID so callers need not pass tabId explicitly.
    // `auth` events (logins, failed logins, password changes) change no data any tab shows (useDataSync ignores the
    // type), and a failed-login flood would otherwise wake every open tab.
    if (_sseService && entityType !== 'auth') {
      try {
        await _sseService.broadcast(entityType, metadata?.tabId ?? getTabId());
      } catch (err) {
        logger.error('Activity log: SSE broadcast failed', { err, entityType });
      }
    }
  } catch (error) {
    logger.error('Activity log: Failed to log event', { error, eventType, entityType });
    // Do not throw - fail silently
  }
}

/**
 * Retrieve recent activity events
 * @param {number} limit - Maximum number of events (default: 50)
 * @param {number} offset - Number of events to skip (default: 0)
 * @returns {Promise<{events: Array, total: number, limit: number, offset: number}>}
 */
async function getRecentEvents(limit = 50, offset = 0) {
  if (limit < 1 || limit > 200) {
    throw fail('Invalid limit parameter. Must be between 1 and 200.', 400);
  }
  if (offset < 0) {
    throw fail('Invalid offset parameter. Must be non-negative.', 400);
  }

  try {
    // Fetch events and total count
    const [events, total] = await Promise.all([
      activityLogRepository.findRecent(limit, offset),
      activityLogRepository.count()
    ]);

    // Parse metadata for each event
    const eventsWithParsedMetadata = events.map(event => ({
      ...event,
      metadata: event.metadata ? JSON.parse(event.metadata) : null
    }));

    return {
      events: eventsWithParsedMetadata,
      total,
      limit,
      offset
    };
  } catch (error) {
    logger.error('Activity log: Failed to retrieve events', { error, limit, offset });
    throw fail('Failed to fetch activity log events', 500, { cause: error });
  }
}

/**
 * Clean up old events based on retention policy from settings
 * @returns {Promise<{deletedCount: number, oldestRemaining: string|null}>}
 */
async function cleanupOldEvents() {
  try {
    // Read retention settings from settingsService
    const settings = await settingsService.getRetentionSettings();
    
    let totalDeleted = 0;

    // Age-based cleanup: delete events older than maxAgeDays
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - settings.maxAgeDays);
    const deletedByAge = await activityLogRepository.deleteOlderThan(cutoffDate);
    totalDeleted += deletedByAge;

    if (deletedByAge > 0) {
      logger.info('Activity log cleanup: Deleted events by age', { 
        deletedCount: deletedByAge, 
        cutoffDate: cutoffDate.toISOString(),
        maxAgeDays: settings.maxAgeDays
      });
    } else {
      logger.debug('Activity log cleanup: No events to delete by age', { 
        cutoffDate: cutoffDate.toISOString(),
        maxAgeDays: settings.maxAgeDays
      });
    }

    // Count-based cleanup: delete excess events beyond maxCount
    const currentCount = await activityLogRepository.count();
    if (currentCount > settings.maxCount) {
      const deletedByCount = await activityLogRepository.deleteExcessEvents(settings.maxCount);
      totalDeleted += deletedByCount;

      logger.info('Activity log cleanup: Deleted excess events', { 
        deletedCount: deletedByCount, 
        maxCount: settings.maxCount
      });
    }

    // Get oldest remaining event timestamp
    const oldestRemaining = await activityLogRepository.getOldestEventTimestamp();

    // Update cleanup tracking
    lastCleanupRun = new Date().toISOString();
    lastCleanupDeletedCount = totalDeleted;

    if (totalDeleted > 0) {
      logger.info('Activity log cleanup: Completed', { 
        deletedCount: totalDeleted, 
        oldestRemaining 
      });
    } else {
      logger.debug('Activity log cleanup: Completed (no-op)', { 
        oldestRemaining 
      });
    }

    return {
      deletedCount: totalDeleted,
      oldestRemaining
    };
  } catch (error) {
    logger.error('Activity log cleanup: Failed', { error });
    throw error;
  }
}

/**
 * Get cleanup statistics including current settings
 * @returns {Promise<object>} - Stats object
 */
async function getCleanupStats() {
  try {
    // Read current settings
    const settings = await settingsService.getRetentionSettings();
    
    const [currentCount, oldestEventTimestamp] = await Promise.all([
      activityLogRepository.count(),
      activityLogRepository.getOldestEventTimestamp()
    ]);

    return {
      retentionDays: settings.maxAgeDays,
      maxEntries: settings.maxCount,
      currentCount,
      oldestEventTimestamp,
      lastCleanupRun,
      lastCleanupDeletedCount
    };
  } catch (error) {
    logger.error('Activity log: Failed to get cleanup stats', { error });
    throw fail('Failed to fetch cleanup statistics', 500, { cause: error });
  }
}

module.exports = {
  logEvent,
  getRecentEvents,
  cleanupOldEvents,
  getCleanupStats,
  setSseService
};
