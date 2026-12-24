const express = require('express');
const router = express.Router();
const activityLogController = require('../controllers/activityLogController');
const { asyncHandler } = require('../middleware/errorHandler');

// GET /api/activity-logs - Get recent activity log events with pagination
router.get('/', asyncHandler(activityLogController.getRecentEvents));

// GET /api/activity-logs/stats - Get cleanup statistics
router.get('/stats', asyncHandler(activityLogController.getCleanupStats));

// GET /api/activity-logs/settings - Get retention policy settings
router.get('/settings', asyncHandler(activityLogController.getSettings));

// PUT /api/activity-logs/settings - Update retention policy settings
router.put('/settings', asyncHandler(activityLogController.updateSettings));

module.exports = router;
