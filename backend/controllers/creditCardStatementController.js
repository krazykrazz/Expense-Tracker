const creditCardStatementService = require('../services/creditCardStatementService');
const paymentMethodService = require('../services/paymentMethodService');
const logger = require('../config/logger');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');
const fs = require('fs');

/**
 * These routes answer errors as `{ success: false, error }`, with a fixed message per action for unexpected failures.
 * The central errorHandler produces neither, so the handlers answer their own errors here.
 */
function statementHandler(logMessage, unexpectedMessage, handler) {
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

async function requireCreditCard(paymentMethodId, notACardMessage) {
  const paymentMethod = await paymentMethodService.getPaymentMethodById(paymentMethodId);
  if (!paymentMethod) {
    throw fail('Payment method not found', 404);
  }
  if (paymentMethod.type !== 'credit_card') {
    throw fail(notACardMessage, 400);
  }
}

/**
 * Sends a statement file, closing it if the client leaves and cutting the connection if reading fails part way, so a
 * short file never looks complete.
 */
function streamStatement(req, res, filePath, logContext) {
  // Nothing would close the file: the connection's 'close' event is already past
  if (req.socket.destroyed) return;

  const fileStream = fs.createReadStream(filePath);
  // The socket, not the response: Node 22 never closes a response still waiting behind another on its connection
  const release = () => fileStream.destroy();
  req.socket.once('close', release);
  res.once('finish', () => req.socket.off('close', release));

  fileStream.on('error', (error) => {
    logger.error('Error streaming statement file:', { ...logContext, error });
    // Everything was read, so only closing failed; the connection may already be serving another request
    if (fileStream.readableEnded) return;
    if (res.headersSent) {
      req.socket.destroy();
      return;
    }
    res.removeHeader('Content-Disposition');
    res.removeHeader('Cache-Control');
    res.status(500).type('json').json({
      success: false,
      error: 'Error reading statement file'
    });
  });

  fileStream.pipe(res);
}

/**
 * Upload a credit card statement
 * POST /api/payment-methods/:id/statements
 * Body: FormData with statement file, statementDate, statementPeriodStart, statementPeriodEnd
 */
const uploadStatement = statementHandler(
  'Upload credit card statement API error:',
  'Internal server error during statement upload',
  async (req, res) => {
    // Support both snake_case (from frontend FormData) and camelCase field names
    const statementDate = req.body.statement_date || req.body.statementDate;
    const statementPeriodStart = req.body.statement_period_start || req.body.statementPeriodStart;
    const statementPeriodEnd = req.body.statement_period_end || req.body.statementPeriodEnd;
    const file = req.file;
    const paymentMethodId = parseId(req.params.id, 'payment method');

    if (!file) {
      throw fail('Statement file is required', 400);
    }
    if (!statementDate) {
      throw fail('Statement date is required', 400);
    }
    if (!statementPeriodStart || !statementPeriodEnd) {
      throw fail('Statement period start and end dates are required', 400);
    }
    // The lookup rejects 0 as a missing ID, which for an upload is the caller's mistake
    if (paymentMethodId === 0) {
      throw fail('Payment method ID is required', 400);
    }

    await requireCreditCard(paymentMethodId, 'Statements can only be uploaded for credit card payment methods');

    const statement = await creditCardStatementService.uploadStatement(
      paymentMethodId,
      file,
      statementDate,
      statementPeriodStart,
      statementPeriodEnd
    );

    logger.debug('Credit card statement uploaded via API:', {
      statementId: statement.id,
      paymentMethodId,
      filename: statement.original_filename
    });

    res.status(201).json({
      success: true,
      statement: {
        id: statement.id,
        paymentMethodId: statement.payment_method_id,
        statementDate: statement.statement_date,
        statementPeriodStart: statement.statement_period_start,
        statementPeriodEnd: statement.statement_period_end,
        filename: statement.filename,
        originalFilename: statement.original_filename,
        fileSize: statement.file_size,
        createdAt: statement.created_at
      }
    });
  }
);

/**
 * Get all statements for a credit card
 * GET /api/payment-methods/:id/statements
 */
const getStatements = statementHandler(
  'Get credit card statements API error:',
  'Internal server error while retrieving statements',
  async (req, res) => {
    const paymentMethodId = parseId(req.params.id, 'payment method');
    await requireCreditCard(paymentMethodId, 'Statements are only available for credit card payment methods');

    const statements = await creditCardStatementService.getStatements(paymentMethodId);

    res.status(200).json({
      success: true,
      statements: statements.map(s => ({
        id: s.id,
        paymentMethodId: s.paymentMethodId,
        statementDate: s.statementDate,
        statementPeriodStart: s.statementPeriodStart,
        statementPeriodEnd: s.statementPeriodEnd,
        filename: s.filename,
        originalFilename: s.originalFilename,
        fileSize: s.fileSize,
        createdAt: s.createdAt
      })),
      count: statements.length
    });
  }
);

/**
 * Download a credit card statement file
 * GET /api/payment-methods/:id/statements/:statementId
 */
const downloadStatement = statementHandler(
  'Download credit card statement API error:',
  'Internal server error while retrieving statement',
  async (req, res) => {
    const paymentMethodId = parseId(req.params.id, 'payment method');
    const statementId = parseId(req.params.statementId, 'statement');
    await requireCreditCard(paymentMethodId, 'Statements are only available for credit card payment methods');

    // Get statement with file path
    const statementData = await creditCardStatementService.downloadStatement(statementId);

    if (statementData.paymentMethodId !== paymentMethodId) {
      throw fail('Statement not found for this payment method', 404);
    }

    if (!fs.existsSync(statementData.fullFilePath)) {
      logger.error('Statement file not found on disk:', {
        statementId,
        paymentMethodId,
        filePath: statementData.fullFilePath
      });
      throw fail('Statement file not found', 404);
    }

    // Set appropriate headers for file download
    const contentType = statementData.mimeType || 'application/pdf';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${statementData.originalFilename}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    streamStatement(req, res, statementData.fullFilePath, { statementId, paymentMethodId });
  }
);

/**
 * Delete a credit card statement
 * DELETE /api/payment-methods/:id/statements/:statementId
 */
const deleteStatement = statementHandler(
  'Delete credit card statement API error:',
  'Internal server error while deleting statement',
  async (req, res) => {
    const paymentMethodId = parseId(req.params.id, 'payment method');
    const statementId = parseId(req.params.statementId, 'statement');
    await requireCreditCard(paymentMethodId, 'Statements can only be deleted for credit card payment methods');

    // Verify statement belongs to this payment method
    const statement = await creditCardStatementService.getStatementById(statementId);
    if (!statement) {
      throw fail('Statement not found', 404);
    }
    if (statement.paymentMethodId !== paymentMethodId) {
      throw fail('Statement not found for this payment method', 404);
    }

    const deleted = await creditCardStatementService.deleteStatement(statementId);
    if (!deleted) {
      throw fail('Statement not found', 404);
    }

    logger.debug('Credit card statement deleted via API:', {
      statementId,
      paymentMethodId
    });

    // Activity logging handled by service layer

    res.status(200).json({
      success: true,
      message: 'Statement deleted successfully'
    });
  }
);

module.exports = {
  uploadStatement,
  getStatements,
  downloadStatement,
  deleteStatement
};
