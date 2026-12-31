const creditCardPaymentService = require('../services/creditCardPaymentService');
const activityLogService = require('../services/activityLogService');
const logger = require('../config/logger');
const plaidCardPaymentService = require('../services/plaidCardPaymentService');
const { runWithTabId } = require('../utils/requestContext');
const { fail } = require('../utils/httpError');
const { cardRouteHandler, parseId, refuseZeroPaymentMethodId, requireCreditCard } = require('./creditCardRouteSupport');

/**
 * Record a credit card payment
 * POST /api/payment-methods/:id/payments
 */
const recordPayment = cardRouteHandler(
  'Record credit card payment API error:',
  'Internal server error while recording payment',
  async (req, res) => {
    // Read before the ID is checked: a request without a body answers 500 whatever the ID
    const { amount, payment_date, notes } = req.body;
    const paymentMethodId = parseId(req.params.id, 'payment method');
    refuseZeroPaymentMethodId(paymentMethodId);
    const paymentMethod = await requireCreditCard(paymentMethodId, 'Payments can only be recorded for credit card payment methods');

    const payment = await creditCardPaymentService.recordPayment({
      payment_method_id: paymentMethodId,
      amount,
      payment_date,
      notes
    });

    // Bank rows of this payment already in the Import Inbox link to it now; later ones link when they arrive.
    // Outside the request's tab so this tab's Inbox refreshes too; never throws, no-op without Plaid
    await runWithTabId(null, () => plaidCardPaymentService.autoLink());

    logger.debug('Credit card payment recorded via API:', {
      paymentId: payment.id,
      paymentMethodId,
      amount
    });

    const cardName = paymentMethod.display_name || paymentMethod.full_name || `Card ${paymentMethodId}`;
    await activityLogService.logEvent(
      'credit_card_payment_recorded',
      'credit_card_payment',
      payment.id,
      `Recorded payment of $${amount.toFixed(2)} on ${cardName} (${payment_date})`,
      { paymentMethodName: cardName, amount, paymentDate: payment_date }
    );

    res.status(201).json({ success: true, payment });
  }
);

/**
 * Get payment history for a credit card
 * GET /api/payment-methods/:id/payments
 * Query params: startDate, endDate (optional for date range filtering)
 */
const getPayments = cardRouteHandler(
  'Get credit card payments API error:',
  'Internal server error while retrieving payments',
  async (req, res) => {
    const paymentMethodId = parseId(req.params.id, 'payment method');
    const { startDate, endDate } = req.query;
    refuseZeroPaymentMethodId(paymentMethodId);
    await requireCreditCard(paymentMethodId, 'Payment history is only available for credit card payment methods');

    let payments;
    let total = null;

    if (startDate && endDate) {
      payments = await creditCardPaymentService.getPaymentsInRange(paymentMethodId, startDate, endDate);
      total = await creditCardPaymentService.getTotalPaymentsInRange(paymentMethodId, startDate, endDate);
    } else {
      payments = await creditCardPaymentService.getPaymentHistory(paymentMethodId);
    }

    res.status(200).json({ success: true, payments, count: payments.length, total });
  }
);

/**
 * Delete a credit card payment
 * DELETE /api/payment-methods/:id/payments/:paymentId
 */
const deletePayment = cardRouteHandler(
  'Delete credit card payment API error:',
  'Internal server error while deleting payment',
  async (req, res) => {
    const paymentMethodId = parseId(req.params.id, 'payment method');
    const paymentId = parseId(req.params.paymentId, 'payment');
    await requireCreditCard(paymentMethodId, 'Payments can only be deleted for credit card payment methods');

    const payment = await creditCardPaymentService.getPaymentById(paymentId);
    if (!payment) {
      throw fail('Payment record not found', 404);
    }
    if (payment.payment_method_id !== paymentMethodId) {
      throw fail('Payment record not found for this payment method', 404);
    }

    const deleted = await creditCardPaymentService.deletePayment(paymentId);
    if (!deleted) {
      throw fail('Payment record not found', 404);
    }

    logger.debug('Credit card payment deleted via API:', { paymentId, paymentMethodId });

    res.status(200).json({ success: true, message: 'Payment deleted successfully' });
  }
);

/**
 * Get total payments for a credit card in a date range
 * GET /api/payment-methods/:id/payments/total
 * Query params: startDate, endDate (required)
 */
const getTotalPayments = cardRouteHandler(
  'Get total payments API error:',
  'Internal server error while calculating total payments',
  async (req, res) => {
    const paymentMethodId = parseId(req.params.id, 'payment method');
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      throw fail('Start date and end date are required', 400);
    }
    refuseZeroPaymentMethodId(paymentMethodId);
    await requireCreditCard(paymentMethodId, 'Payment totals are only available for credit card payment methods');

    const total = await creditCardPaymentService.getTotalPaymentsInRange(paymentMethodId, startDate, endDate);

    res.status(200).json({ success: true, total, startDate, endDate });
  }
);

module.exports = {
  recordPayment,
  getPayments,
  deletePayment,
  getTotalPayments
};
