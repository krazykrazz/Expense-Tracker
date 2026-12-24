/**
 * Authentication middleware for Express
 *
 * Enforces JWT-based authentication when Password_Gate is active.
 * In Open_Mode (no password set), all requests pass through.
 */

const jwt = require('jsonwebtoken');
const authService = require('../services/authService');
const sseTicketService = require('../services/sseTicketService');
const logger = require('../config/logger');

// ─── Public endpoints (exempt from auth) ───

const PUBLIC_ENDPOINTS = [
  { method: 'GET', path: '/api/health' },
  { method: 'GET', path: '/api/auth/status' },
  { method: 'POST', path: '/api/auth/login' },
  { method: 'POST', path: '/api/auth/refresh' }
];

/**
 * Check if a request matches a public endpoint.
 * @param {string} method - HTTP method
 * @param {string} path - Request path
 * @returns {boolean}
 */
function isPublicEndpoint(method, path) {
  // HEAD is GET without the body, and Express answers it with the GET route. Docker's health check (wget --spider) sends it
  const requested = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  return PUBLIC_ENDPOINTS.some(
    ep => ep.method === requested && ep.path === path
  );
}

/**
 * Extract Bearer token from Authorization header.
 * @param {string|undefined} authHeader
 * @returns {string|null}
 */
function extractBearerToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice(7);
}

/**
 * Verify a JWT token and return the decoded payload.
 * @param {string} token
 * @returns {Promise<Object>} decoded payload
 * @throws {Error} with statusCode and code properties
 */
async function verifyToken(token) {
  const secret = await authService.getJwtSecret();
  const authRequired = () => Object.assign(new Error('Authentication required'), { statusCode: 401, code: 'AUTH_REQUIRED' });
  let decoded;
  try {
    decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      const error = new Error('Token expired');
      error.statusCode = 401;
      error.code = 'TOKEN_EXPIRED';
      throw error;
    }
    throw authRequired();
  }
  // A refresh token is only for /api/auth/refresh, and a token from before a password change is revoked
  if (decoded.type === 'refresh' || !authService.isCurrentTokenVersion(decoded)) {
    throw authRequired();
  }
  return decoded;
}

// ─── Main auth middleware ───

/**
 * Express middleware that enforces authentication when Password_Gate is active.
 * - Open_Mode: all requests pass through
 * - Password_Gate: validates Bearer token from Authorization header
 * - Public endpoints always pass through
 */
async function authMiddleware(req, res, next) {
  try {
    // Ensure auth cache is initialized
    await authService.ensureCacheInitialized();

    // Open_Mode — no auth required
    if (!authService.isPasswordGateActive()) {
      return next();
    }

    // Public endpoints — always accessible. Inside `app.use('/api', ...)` req.path has the mount point stripped,
    // so compare against baseUrl + path (the full path), which is also correct when mounted at the root.
    if (isPublicEndpoint(req.method, (req.baseUrl || '') + req.path)) {
      // Optional authentication: a public route may return more to a caller who is signed in (e.g. /api/health)
      const optionalToken = extractBearerToken(req.headers.authorization);
      if (optionalToken) {
        try {
          req.user = await verifyToken(optionalToken);
        } catch {
          // An invalid or expired token on a public route is treated as anonymous
        }
      }
      return next();
    }

    // Password_Gate active — validate Bearer token
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      logger.debug('Auth middleware: missing token for', req.path);
      return res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }

    const decoded = await verifyToken(token);
    req.user = decoded;
    return next();
  } catch (err) {
    if (err.code === 'TOKEN_EXPIRED') {
      return res.status(401).json({
        error: 'Token expired',
        code: 'TOKEN_EXPIRED'
      });
    }
    if (err.code === 'AUTH_REQUIRED') {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }
    logger.error('Auth middleware error:', err);
    return next(err);
  }
}

// ─── SSE auth middleware ───

/**
 * SSE-specific middleware. EventSource cannot send an Authorization header, so when the password gate is on the
 * stream takes a single-use ticket (`?ticket=`), obtained from POST /api/sync/ticket with the normal Bearer token.
 * A ticket is checked at connection time only. The access token itself is no longer accepted in the URL, where it
 * would end up in proxy and access logs.
 */
async function sseAuthMiddleware(req, res, next) {
  try {
    await authService.ensureCacheInitialized();

    // Open_Mode — no auth required
    if (!authService.isPasswordGateActive()) {
      return next();
    }

    if (!sseTicketService.consume(req.query.ticket)) {
      logger.debug('SSE auth: missing, used or expired ticket');
      return res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }
    return next();
  } catch (err) {
    logger.error('SSE auth middleware error:', err);
    return next(err);
  }
}

module.exports = { authMiddleware, sseAuthMiddleware };
