/**
 * Centralized error handling middleware
 * Should be added as the last middleware in the Express app
 */
const logger = require('../config/logger');

const GENERIC_MESSAGE = 'Internal server error';

/**
 * Status and client message for a SQLite constraint violation that no service translated, so controllers don't each
 * map them. The sqlite3 driver reports every kind as code SQLITE_CONSTRAINT and names the kind only in the message
 * ("UNIQUE constraint failed: people.name"), which also carries table and column names, so the client gets a fixed
 * message instead. Schema triggers that refuse a duplicate link raise "UNIQUE constraint failed: ..." on purpose.
 * A FOREIGN KEY failure looks the same on insert and delete; the method tells them apart.
 * @returns {{ statusCode: number, message: string } | null} null when the error is not a constraint violation
 */
function constraintViolation(err, req) {
  if (err.code !== 'SQLITE_CONSTRAINT') return null;
  const kind = /\b(UNIQUE|FOREIGN KEY|CHECK|NOT NULL) constraint failed/.exec(err.message || '')?.[1];
  switch (kind) {
    case 'UNIQUE':
      return { statusCode: 409, message: 'A matching record already exists.' };
    case 'FOREIGN KEY':
      return req.method === 'DELETE'
        ? { statusCode: 409, message: 'This is still used by other records, so it cannot be deleted.' }
        : { statusCode: 400, message: 'This refers to a record that does not exist.' };
    case 'CHECK':
    case 'NOT NULL':
      return { statusCode: 400, message: 'A required value is missing or out of range.' };
    default:
      return null;
  }
}

/**
 * The message a client may see. 4xx messages are user-actionable and always shown. A 5xx message is shown only in
 * development or when the error says it is meant for the user (`expose`, set by `fail()` in utils/httpError, e.g.
 * Plaid's "log in again" 502 or a missing encryption key); anything else could be an internal exception text.
 */
function clientMessage(err, statusCode) {
  const visible = statusCode < 500 || err.expose === true || process.env.NODE_ENV === 'development';
  return visible ? (err.message || GENERIC_MESSAGE) : GENERIC_MESSAGE;
}

// Express treats a middleware as an error handler only when it declares four parameters, so `_next` stays
const errorHandler = (err, req, res, _next) => {
  const explicitStatus = err.statusCode || err.status;
  const constraint = explicitStatus ? null : constraintViolation(err, req);

  respond(err, req, res, constraint?.statusCode || explicitStatus || 500, constraint?.message);
};

/**
 * The catch-all of a controller that handles its own errors: answers 500, logs the real error, and shows the client the
 * same message the errorHandler would (never an internal exception text). Use instead of `res.status(500).json({ error:
 * error.message })`, which ESLint forbids in `backend/`.
 */
const sendServerError = (req, res, err) => respond(err, req, res, 500);

function respond(err, req, res, statusCode, message = clientMessage(err, statusCode)) {
  // The full error is always logged, whatever the client is told
  logger.error('Error occurred:', {
    message: err.message,
    stack: err.stack,
    statusCode,
    path: req.path,
    method: req.method
  });

  // Too late for an error response: cut the connection, so the client sees a failure and not a complete, short body
  if (res.headersSent) {
    res.destroy();
    return;
  }

  res.status(statusCode).json({
    error: message,
    ...(process.env.NODE_ENV === 'development' && { 
      stack: err.stack,
      details: err.details 
    })
  });
}

/**
 * Async handler wrapper to catch errors in async route handlers
 * Usage: router.get('/path', asyncHandler(async (req, res) => { ... }))
 * Returns the promise so a caller (a test) can await the handler; Express ignores it.
 */
const asyncHandler = (fn) => {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { errorHandler, asyncHandler, sendServerError };
