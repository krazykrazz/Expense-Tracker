/**
 * Auth Routes
 * 
 * Defines API routes for authentication operations.
 * All routes are nested under /api/auth
 * 
 * Routes:
 * - POST   /api/auth/login     - Login with password
 * - POST   /api/auth/refresh   - Refresh access token
 * - POST   /api/auth/logout    - Logout (clear refresh cookie)
 * - GET    /api/auth/status    - Get auth status
 * - PUT    /api/auth/password  - Set or change password
 * - DELETE /api/auth/password  - Remove password
 * 
 * Requirements: 11.3, 11.5
 */

const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { asyncHandler } = require('../middleware/errorHandler');
const logger = require('../config/logger');

// Auth historically has its own response and logging contract, including generic unexpected errors in development.
function authErrorHandler(operation, honorStatus = true) {
  return (error, _req, res, _next) => {
    if (honorStatus && error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    logger.error(`Auth: ${operation} error`, { error: error.message });
    res.status(500).json({ error: 'Internal server error' });
  };
}

// POST /api/auth/login - Login with password
router.post('/login', asyncHandler(authController.login), authErrorHandler('Login'));

// POST /api/auth/refresh - Refresh access token via cookie
router.post('/refresh', asyncHandler(authController.refresh), authErrorHandler('Refresh'));

// POST /api/auth/logout - Logout and clear refresh token cookie
router.post('/logout', asyncHandler(authController.logout), authErrorHandler('Logout', false));

// GET /api/auth/status - Get current auth status
router.get('/status', asyncHandler(authController.getStatus), authErrorHandler('Status', false));

// PUT /api/auth/password - Set or change password
router.put('/password', asyncHandler(authController.setPassword), authErrorHandler('Set password'));

// DELETE /api/auth/password - Remove password (return to Open_Mode)
router.delete('/password', asyncHandler(authController.removePassword), authErrorHandler('Remove password'));

module.exports = router;
