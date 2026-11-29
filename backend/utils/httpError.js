/**
 * An Error carrying the HTTP status the central errorHandler responds with (and any extra fields, e.g. a Plaid
 * error code for the client). Throw it from services for expected failures: bad input (400), not found (404),
 * conflicts (409). The message is meant for the user, so the errorHandler shows it even for a 5xx (`expose`);
 * a bare Error or an unexpected throw gets a generic 500 message there and is only logged.
 * @param {string} message
 * @param {number} statusCode
 * @param {object} [extra]
 * @returns {Error}
 */
const fail = (message, statusCode, extra = {}) => Object.assign(new Error(message), { statusCode, expose: true, ...extra });

module.exports = { fail };
