const billingCycleHistoryService = require('../services/billingCycleHistoryService');
const activityLogService = require('../services/activityLogService');
const paymentMethodRepository = require('../repositories/paymentMethodRepository');
const billingCycleRepository = require('../repositories/billingCycleRepository');
const logger = require('../config/logger');
const path = require('path');
const fs = require('fs');
const { getStatementsPath } = require('../config/paths');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');
const { resolveStoredPath } = require('../utils/storedPath');

/**
 * HTTP handlers for credit card billing cycle history. Errors are thrown (`fail()` here and in the services) and
 * answered by the central errorHandler.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A route id as an integer, or a 400 naming which id was invalid. */
function parseId(value, label) {
  const id = parseInt(value, 10);
  if (isNaN(id)) throw fail(`Invalid ${label} ID`, 400);
  return id;
}

/** Multipart form data sends numbers as strings, JSON as numbers. An empty string is kept so validation rejects it. */
const toNumber = (value) => (typeof value === 'string' && value !== '' ? parseFloat(value) : value);

/** An optional amount: absent (undefined/null) is allowed, anything else must be a finite number >= 0. */
function assertOptionalAmount(value, message) {
  if (value !== undefined && value !== null && !(Number.isFinite(value) && value >= 0)) throw fail(message, 400);
}

function parseLimit(limit) {
  const parsed = parseInt(limit, 10);
  if (isNaN(parsed) || parsed < 1) throw fail('Limit must be a positive integer', 400);
  return parsed;
}

/**
 * Deletes a statement PDF by its stored name, logging instead of failing: the request it belongs to has already
 * succeeded or failed.
 */
function removeStatementQuietly(storedPath, reason) {
  try {
    const filePath = resolveStoredPath(getStatementsPath(), storedPath);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (error) {
    logger.error(`Failed to delete statement PDF (${reason}):`, error);
  }
}

/** Writes an uploaded statement PDF under a unique name and returns that name. */
function saveStatementPdf(file, paymentMethodId, cycleEndDate) {
  try {
    const statementsDir = getStatementsPath();
    if (!fs.existsSync(statementsDir)) fs.mkdirSync(statementsDir, { recursive: true });

    const ext = path.extname(file.originalname).toLowerCase() || '.pdf';
    const filename = `billing-cycle-${paymentMethodId}-${cycleEndDate.replace(/-/g, '')}-${Date.now()}${ext}`;
    const filePath = path.join(statementsDir, filename);
    fs.writeFileSync(filePath, file.buffer);
    logger.info('Saved billing cycle statement PDF:', { filename, paymentMethodId });
    return filename;
  } catch (error) {
    logger.error('Failed to save statement PDF:', error);
    throw fail('Failed to save statement PDF', 500);
  }
}

/**
 * Saves the uploaded statement (if any), then runs `write` with its filename (undefined without a file). If `write`
 * fails, the new file is deleted again so a rejected create or update leaves no orphan PDF.
 */
async function withStatementFile(file, paymentMethodId, cycleEndDate, write) {
  if (!file) return write(undefined);
  const filename = saveStatementPdf(file, paymentMethodId, cycleEndDate);
  try {
    return await write(filename);
  } catch (error) {
    removeStatementQuietly(filename, 'the write it belonged to failed');
    throw error;
  }
}

/**
 * POST /api/payment-methods/:id/billing-cycles (JSON, or multipart/form-data with a `statement` PDF)
 * Body: actual_statement_balance (required, >= 0), minimum_payment (optional, >= 0), notes (optional)
 */
const createBillingCycle = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');

  if (req.body.actual_statement_balance === undefined) {
    throw fail('Missing required field: actual_statement_balance', 400);
  }
  const actual_statement_balance = toNumber(req.body.actual_statement_balance);
  if (!(Number.isFinite(actual_statement_balance) && actual_statement_balance >= 0)) {
    throw fail('Actual statement balance must be a non-negative number', 400);
  }
  // An empty minimum payment from a form means "not given"
  const minimum_payment = req.body.minimum_payment === '' ? undefined : toNumber(req.body.minimum_payment);
  assertOptionalAmount(minimum_payment, 'Minimum payment must be a non-negative number');
  const notes = req.body.notes || undefined;

  // The PDF's name carries the end date of the cycle the service will record
  const cycleEndDate = req.file
    ? (await billingCycleHistoryService.getCurrentCycleStatus(paymentMethodId)).cycleEndDate
    : undefined;

  const billingCycle = await withStatementFile(req.file, paymentMethodId, cycleEndDate, (statement_pdf_path) =>
    billingCycleHistoryService.createBillingCycle(paymentMethodId, {
      actual_statement_balance,
      minimum_payment,
      notes,
      statement_pdf_path: statement_pdf_path ?? null
    })
  );

  logger.info('Billing cycle created via API:', {
    id: billingCycle.id,
    paymentMethodId,
    cycleEndDate: billingCycle.cycle_end_date,
    hasPdf: Boolean(billingCycle.statement_pdf_path)
  });

  // The record is saved: a failure to look up the card name for the activity log must not fail the request
  try {
    const paymentMethod = await paymentMethodRepository.findById(paymentMethodId);
    const cardName = paymentMethod ? (paymentMethod.display_name || paymentMethod.full_name) : `Card ${paymentMethodId}`;
    const discrepancyAmount = billingCycle.discrepancy ? billingCycle.discrepancy.amount : 0;
    const userAction = `Credit card ${cardName}, billing cycle ${billingCycle.cycle_start_date} to ${billingCycle.cycle_end_date} - statement balance of $${actual_statement_balance.toFixed(2)} logged - discrepancy = $${Math.abs(discrepancyAmount).toFixed(2)}`;
    await activityLogService.logEvent('billing_cycle_created', 'billing_cycle', billingCycle.id, userAction, {
      paymentMethodName: cardName,
      cycleStartDate: billingCycle.cycle_start_date,
      cycleEndDate: billingCycle.cycle_end_date,
      actualStatementBalance: actual_statement_balance,
      calculatedStatementBalance: billingCycle.calculated_statement_balance,
      discrepancyAmount
    });
  } catch (logError) {
    logger.error('Failed to log billing cycle creation event:', logError);
  }

  res.status(201).json({ success: true, billingCycle });
});

/**
 * GET /api/payment-methods/:id/billing-cycles/history
 * Query: limit (positive integer), startDate / endDate (YYYY-MM-DD, filter on cycle_end_date)
 */
const getBillingCycleHistory = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const { limit, startDate, endDate } = req.query;

  const options = {};
  if (limit !== undefined) options.limit = parseLimit(limit);
  if (startDate !== undefined) {
    if (!DATE_RE.test(startDate)) throw fail('Invalid startDate format. Use YYYY-MM-DD', 400);
    options.startDate = startDate;
  }
  if (endDate !== undefined) {
    if (!DATE_RE.test(endDate)) throw fail('Invalid endDate format. Use YYYY-MM-DD', 400);
    options.endDate = endDate;
  }

  const cycles = await billingCycleHistoryService.getBillingCycleHistory(paymentMethodId, options);
  res.status(200).json({ success: true, billingCycles: cycles, count: cycles.length });
});

/**
 * PUT /api/payment-methods/:id/billing-cycles/:cycleId (JSON, or multipart/form-data with a `statement` PDF)
 * Body (all optional): actual_statement_balance (>= 0), minimum_payment (>= 0 or null), notes (string or null)
 */
const updateBillingCycle = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const cycleId = parseId(req.params.cycleId, 'billing cycle');

  const actual_statement_balance = toNumber(req.body.actual_statement_balance);
  const minimum_payment = toNumber(req.body.minimum_payment);
  const { notes } = req.body;
  assertOptionalAmount(actual_statement_balance, 'Actual statement balance must be a non-negative number');
  assertOptionalAmount(minimum_payment, 'Minimum payment must be a non-negative number');

  const existingCycle = req.file ? await billingCycleRepository.findById(cycleId) : null;
  const cycleEndDate = existingCycle ? existingCycle.cycle_end_date : new Date().toISOString().split('T')[0];

  const billingCycle = await withStatementFile(req.file, paymentMethodId, cycleEndDate, (statement_pdf_path) => {
    const updateData = { actual_statement_balance, minimum_payment, notes };
    if (statement_pdf_path !== undefined) updateData.statement_pdf_path = statement_pdf_path;
    return billingCycleHistoryService.updateBillingCycle(paymentMethodId, cycleId, updateData);
  });

  // Only once the update succeeded (the service has checked the cycle belongs to this card): a rejected update must
  // keep the PDF its record still points to
  if (req.file && existingCycle?.statement_pdf_path) {
    removeStatementQuietly(existingCycle.statement_pdf_path, 'replaced by a new statement');
  }

  logger.info('Billing cycle updated via API:', { id: cycleId, paymentMethodId });
  res.status(200).json({ success: true, billingCycle });
});

/** DELETE /api/payment-methods/:id/billing-cycles/:cycleId — also deletes the cycle's statement PDF, if any */
const deleteBillingCycle = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const cycleId = parseId(req.params.cycleId, 'billing cycle');

  const cycles = await billingCycleHistoryService.getBillingCycleHistory(paymentMethodId, {});
  const cycleToDelete = cycles.find((c) => c.id === cycleId);

  await billingCycleHistoryService.deleteBillingCycle(paymentMethodId, cycleId);

  if (cycleToDelete?.statement_pdf_path) {
    removeStatementQuietly(cycleToDelete.statement_pdf_path, 'its billing cycle was deleted');
  }

  logger.info('Billing cycle deleted via API:', { id: cycleId, paymentMethodId });
  res.status(200).json({ success: true, message: 'Billing cycle record deleted successfully' });
});

/** GET /api/payment-methods/:id/billing-cycles/:cycleId/pdf — streams the cycle's statement PDF */
const getBillingCyclePdf = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const cycleId = parseId(req.params.cycleId, 'billing cycle');

  const cycles = await billingCycleHistoryService.getBillingCycleHistory(paymentMethodId, {});
  const cycle = cycles.find((c) => c.id === cycleId);
  if (!cycle) throw fail('Billing cycle not found', 404);
  if (!cycle.statement_pdf_path) throw fail('No PDF attached to this billing cycle', 404);

  const pdfPath = resolveStoredPath(getStatementsPath(), cycle.statement_pdf_path);
  if (!fs.existsSync(pdfPath)) {
    logger.error('Billing cycle PDF file not found:', { pdfPath });
    throw fail('PDF file not found', 404);
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${cycle.statement_pdf_path}"`);
  fs.createReadStream(pdfPath).pipe(res);
});

/**
 * GET /api/payment-methods/:id/billing-cycles/current
 * Returns hasActualBalance, cycleStartDate, cycleEndDate, actualBalance, calculatedBalance, daysUntilCycleEnd, needsEntry
 */
const getCurrentCycleStatus = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const status = await billingCycleHistoryService.getCurrentCycleStatus(paymentMethodId);
  res.status(200).json({ success: true, ...status });
});

/**
 * GET /api/payment-methods/:id/billing-cycles/unified — cycles with auto-generation, transaction counts and trends
 * Query: limit (default 12), include_auto_generate (true/false/1/0, default true)
 */
const getUnifiedBillingCycles = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const { limit, include_auto_generate } = req.query;

  const options = {};
  if (limit !== undefined) options.limit = parseLimit(limit);
  if (include_auto_generate !== undefined) {
    const value = include_auto_generate.toLowerCase();
    if (!['true', 'false', '1', '0'].includes(value)) {
      throw fail('include_auto_generate must be a boolean (true/false)', 400);
    }
    options.includeAutoGenerate = value === 'true' || value === '1';
  }

  const result = await billingCycleHistoryService.getUnifiedBillingCycles(paymentMethodId, options);
  res.status(200).json({
    success: true,
    billingCycles: result.billingCycles,
    autoGeneratedCount: result.autoGeneratedCount,
    totalCount: result.totalCount
  });
});

/**
 * GET /api/payment-methods/:id/credit-card-detail — everything the credit card detail view needs in one response
 * Query: billingCycleLimit (default 12)
 * Returns cardDetails, payments, statementBalanceInfo, currentCycleStatus, billingCycles, and an `errors` array naming
 * the sections whose query failed (the rest are still returned).
 */
const getCreditCardDetail = asyncHandler(async (req, res) => {
  // Payments recorded from the Import Inbox carry the bank transactions they came from (`bankLinks`); one a bank
  // refund recorded also says which purchase it refunded (`refund`). A failed lookup only leaves the badge off
  const withBankLinks = async (payments) => {
    if (payments.length === 0) return payments;
    try {
      const plaidCardPaymentRepository = require('../repositories/plaidCardPaymentRepository');
      const plaidReimbursementRepository = require('../repositories/plaidReimbursementRepository');
      const ids = payments.map(payment => payment.id);
      const [links, refunds] = await Promise.all([
        plaidCardPaymentRepository.findLinksForPayments(ids),
        plaidReimbursementRepository.findRefundsForPayments(ids)
      ]);
      return payments.map(payment => {
        const refund = refunds.get(payment.id);
        return {
          ...payment,
          ...(links.has(payment.id) ? { bankLinks: links.get(payment.id) } : {}),
          ...(refund ? { refund: { expenseId: refund.expenseId, place: refund.place, date: refund.date } } : {})
        };
      });
    } catch (err) {
      logger.warn('Could not load bank links for credit card payments:', err.message);
      return payments;
    }
  };

  const paymentMethodId = parseId(req.params.id, 'payment method');

  const paymentMethodService = require('../services/paymentMethodService');
  const cardDetails = await paymentMethodService.getCreditCardWithComputedFields(paymentMethodId);
  if (!cardDetails) {
    const pm = await paymentMethodRepository.findById(paymentMethodId);
    if (!pm) throw fail('Payment method not found', 404);
    throw fail('Payment method is not a credit card', 400);
  }

  const billingCycleLimit = parseInt(req.query.billingCycleLimit) || 12;
  const hasBillingCycleDay = !!cardDetails.billing_cycle_day;
  const errors = [];

  const creditCardPaymentRepository = require('../repositories/creditCardPaymentRepository');
  const statementBalanceService = require('../services/statementBalanceService');

  const promises = [creditCardPaymentRepository.findByPaymentMethodId(paymentMethodId)];
  if (hasBillingCycleDay) {
    promises.push(
      statementBalanceService.calculateStatementBalance(paymentMethodId),
      billingCycleHistoryService.getCurrentCycleStatus(paymentMethodId),
      billingCycleHistoryService.getUnifiedBillingCycles(paymentMethodId, { limit: billingCycleLimit })
    );
  }

  const results = await Promise.allSettled(promises);

  const mapResult = (settled, section) => {
    if (settled.status === 'fulfilled') return settled.value;
    logger.error(`Unified endpoint: ${section} query failed:`, settled.reason);
    errors.push({ section, message: settled.reason?.message || 'Unknown error' });
    return null;
  };

  const payments = await withBankLinks(mapResult(results[0], 'payments') || []);

  let statementBalanceInfo = null;
  let currentCycleStatus = null;
  let billingCycles = [];

  if (hasBillingCycleDay) {
    statementBalanceInfo = mapResult(results[1], 'statementBalance');
    currentCycleStatus = mapResult(results[2], 'currentCycleStatus');
    const unifiedResult = mapResult(results[3], 'billingCycles');
    billingCycles = unifiedResult ? unifiedResult.billingCycles || [] : [];
  }

  res.status(200).json({ cardDetails, payments, statementBalanceInfo, currentCycleStatus, billingCycles, errors });
});

/**
 * GET /api/payment-methods/:id/billing-cycles/recalculate — the calculated balance for a cycle period
 * Query: startDate, endDate (required, YYYY-MM-DD)
 */
const recalculateBalance = asyncHandler(async (req, res) => {
  const paymentMethodId = parseId(req.params.id, 'payment method');
  const { startDate, endDate } = req.query;
  if (!startDate || !DATE_RE.test(startDate)) throw fail('startDate is required in YYYY-MM-DD format', 400);
  if (!endDate || !DATE_RE.test(endDate)) throw fail('endDate is required in YYYY-MM-DD format', 400);

  const calculatedBalance = await billingCycleHistoryService.recalculateBalance(paymentMethodId, startDate, endDate);
  res.status(200).json({ success: true, calculatedBalance });
});

/**
 * POST /api/payment-methods/billing-cycles/dismiss-auto-generated — marks every unreviewed auto-generated cycle as
 * reviewed (the user dismissed the auto-generated cycle notification)
 */
const dismissAutoGeneratedNotifications = asyncHandler(async (req, res) => {
  const count = await billingCycleRepository.markAllAutoGeneratedAsReviewed();
  logger.info('Dismissed auto-generated cycle notifications:', { reviewedCount: count });
  res.status(200).json({ reviewedCount: count });
});

module.exports = {
  createBillingCycle,
  getBillingCycleHistory,
  updateBillingCycle,
  deleteBillingCycle,
  getCurrentCycleStatus,
  getBillingCyclePdf,
  getUnifiedBillingCycles,
  getCreditCardDetail,
  recalculateBalance,
  dismissAutoGeneratedNotifications
};
