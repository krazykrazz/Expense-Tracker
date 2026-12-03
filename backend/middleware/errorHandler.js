/**
 * Centralized error handling middleware
 * Should be added as the last middleware in the Express app
 */
const logger = require('../config/logger');

const GENERIC_MESSAGE = 'Internal server error';

/**
 * The message a client may see. 4xx messages are user-actionable and always shown. A 5xx message is shown only in
 * development or when the error says it is meant for the user (`expose`, set by `fail()` in utils/httpError, e.g.
 * Plaid's "log in again" 502 or a missing encryption key); anything else could be an internal exception text.
 */
function clientMessage(err, statusCode) {
  const visible = statusCode < 500 || err.expose === true || process.env.NODE_ENV === 'development';
  return visible ? (err.message || GENERIC_MESSAGE) : GENERIC_MESSAGE;
}

const errorHandler = (err, req, res, next) => {
  // Determine status code
  const statusCode = err.statusCode || err.status || 500;

  respond(err, req, res, statusCode);
};

/**
 * The catch-all of a controller that handles its own errors: answers 500, logs the real error, and shows the client the
 * same message the errorHandler would (never an internal exception text). Use instead of `res.status(500).json({ error:
 * error.message })`, which ESLint forbids in `backend/`.
 */
const sendServerError = (req, res, err) => respond(err, req, res, 500);

function respond(err, req, res, statusCode) {
  // The full error is always logged, whatever the client is told
  logger.error('Error occurred:', {
    message: err.message,
    stack: err.stack,
    statusCode,
    path: req.path,
    method: req.method
  });

  res.status(statusCode).json({
    error: clientMessage(err, statusCode),
    ...(process.env.NODE_ENV === 'development' && { 
      stack: err.stack,
      details: err.details 
    })
  });
}

/**
 * Async handler wrapper to catch errors in async route handlers
 * Usage: router.get('/path', asyncHandler(async (req, res) => { ... }))
 */
const asyncHandler = (fn) => {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

module.exports = { errorHandler, asyncHandler, sendServerError };
