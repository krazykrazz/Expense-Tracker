const express = require('express');
const router = express.Router();
const { getDatabase } = require('../database/db');
const packageJson = require('../package.json');
const logger = require('../config/logger');
const sseService = require('../services/sseService');
const authService = require('../services/authService');

// Track server start time for uptime calculation
const serverStartTime = Date.now();

/**
 * Comprehensive health check endpoint
 * Tests database connectivity and returns service status
 *
 * Anyone (including Docker and the load balancer, which carry no token) gets `status` and `database`. With a password
 * set, the rest (version, uptime, image details, SSE connection count, failure reason) is returned only to a caller
 * with a valid access token; in open mode every caller is trusted, as for the rest of the API.
 * 
 * @route GET /api/health
 * @returns {Object} Health status with database connectivity (plus, when trusted, uptime, version and timestamp)
 * @returns {number} 200 - Service is healthy
 * @returns {number} 503 - Service is unhealthy (database connection failed)
 */
router.get('/health', async (req, res) => {
  const detailed = !authService.isPasswordGateActive() || Boolean(req.user);
  const healthStatus = {
    status: 'ok',
    database: 'unknown'
  };

  if (detailed) {
    Object.assign(healthStatus, {
      timestamp: new Date().toISOString(),
      uptime: Math.floor((Date.now() - serverStartTime) / 1000), // uptime in seconds
      version: packageJson.version,
      sseConnections: sseService.getConnectionCount()
    });

    // Add Docker info if available
    const imageTag = process.env.IMAGE_TAG;
    if (imageTag) {
      healthStatus.docker = {
        tag: imageTag,
        buildDate: process.env.BUILD_DATE,
        commit: process.env.GIT_COMMIT
      };
    }
  }

  try {
    // Test database connectivity with a simple query
    const db = await getDatabase();

    await new Promise((resolve, reject) => {
      db.get('SELECT 1 as test', (err, row) => {
        if (err) {
          reject(err);
        } else if (row && row.test === 1) {
          healthStatus.database = 'connected';
          resolve();
        } else {
          reject(new Error('Database query returned unexpected result'));
        }
      });

      // Do NOT close: getDatabase() returns a process-wide shared connection, so
      // closing here breaks every later query with SQLITE_MISUSE.
    });

    // Return HTTP 200 for healthy state
    res.status(200).json(healthStatus);
  } catch (error) {
    // Database connection failed - service is unhealthy
    healthStatus.status = 'unhealthy';
    healthStatus.database = 'disconnected';
    if (detailed) healthStatus.error = error.message;

    logger.error('Health check failed:', error.message);

    // Return HTTP 503 for unhealthy state
    res.status(503).json(healthStatus);
  }
});

/**
 * Version info endpoint
 * Returns application version and Docker image information
 * 
 * @route GET /api/version
 * @returns {Object} Version information including Docker tag if running in container
 */
router.get('/version', (req, res) => {
  const versionInfo = {
    version: packageJson.version,
    startupId: req.app.locals.startupId,
    environment: process.env.APP_ENV || process.env.NODE_ENV || 'development'
  };

  // Add Docker info if available
  const imageTag = process.env.IMAGE_TAG;
  if (imageTag) {
    versionInfo.docker = {
      tag: imageTag,
      buildDate: process.env.BUILD_DATE,
      commit: process.env.GIT_COMMIT
    };
  }

  res.json(versionInfo);
});

/**
 * Check for available updates from GitHub Releases
 * Returns update availability status with current and latest versions
 * 
 * @route GET /api/version/check-update
 * @returns {Object} Update check result with updateAvailable flag, versions, and timestamp
 * @returns {number} 200 - Always returns 200, even on errors (updateAvailable: false)
 */
router.get('/version/check-update', async (req, res) => {
  try {
    const updateCheckService = require('../services/updateCheckService');
    const result = await updateCheckService.checkForUpdate();
    res.status(200).json(result);
  } catch (error) {
    logger.error('Check-update route error:', error.message);
    res.status(200).json({ updateAvailable: false, error: 'Internal error' });
  }
});

module.exports = router;
