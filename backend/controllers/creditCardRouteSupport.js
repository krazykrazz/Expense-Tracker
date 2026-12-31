/**
 * Shared by the handlers of the routes under /api/payment-methods/:id that only apply to credit cards
 * (statements and payments).
 */

const paymentMethodService = require('../services/paymentMethodService');
const logger = require('../config/logger');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

/**
 * These routes answer errors as `{ success: false, error }`, with a fixed message per action for unexpected failures.
 * The central errorHandler produces neither, so the handlers answer their own errors here.
 */
function cardRouteHandler(logMessage, unexpectedMessage, handler) {
  const run = asyncHandler(handler);
  return (req, res) => run(req, res, (error) => {
    logger.error(logMessage, error);
    res.status(error.expose ? error.statusCode : 500).json({
      success: false,
      error: error.expose ? error.message : unexpectedMessage
    });
  });
}

function parseId(value, name) {
  const id = parseInt(value);
  if (isNaN(id)) {
    throw fail(`Invalid ${name} ID`, 400);
  }
  return id;
}

/** The payment method lookup rejects 0 as a missing ID; routes where that is the caller's mistake refuse it first. */
function refuseZeroPaymentMethodId(paymentMethodId) {
  if (paymentMethodId === 0) {
    throw fail('Payment method ID is required', 400);
  }
}

async function requireCreditCard(paymentMethodId, notACardMessage) {
  const paymentMethod = await paymentMethodService.getPaymentMethodById(paymentMethodId);
  if (!paymentMethod) {
    throw fail('Payment method not found', 404);
  }
  if (paymentMethod.type !== 'credit_card') {
    throw fail(notACardMessage, 400);
  }
  return paymentMethod;
}

module.exports = { cardRouteHandler, parseId, refuseZeroPaymentMethodId, requireCreditCard };
