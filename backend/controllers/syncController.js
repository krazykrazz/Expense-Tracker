/**
 * Sync Controller — SSE connection handler
 * Manages the SSE handshake, keepalive, and client lifecycle.
 */

const crypto = require('crypto');
const sseService = require('../services/sseService');
const sseTicketService = require('../services/sseTicketService');
const { asyncHandler } = require('../middleware/errorHandler');

/**
 * Issue a single-use ticket for opening the SSE stream
 * POST /api/sync/ticket
 * Returns: { ticket, expiresInSeconds }
 */
const issueTicket = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(sseTicketService.issue());
});

/**
 * Handle a new SSE connection
 * GET /api/sync/events
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
const handleSSEConnection = asyncHandler(async (req, res) => {
  // Set SSE + proxy-compatibility headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  const clientId = crypto.randomUUID();
  let cleaned = false;

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    clearInterval(keepalive);
    sseService.removeClient(clientId);
  }

  sseService.addClient(clientId, res);

  // Send initial connected event
  res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() })}\n\n`);

  // Keepalive every 15s — detects dead connections faster after page refreshes
  // Also checks socket state proactively since res.write() may silently buffer
  const keepalive = setInterval(() => {
    if (req.destroyed || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    if (!sseService.writeKeepalive(clientId, res)) {
      cleanup();
    }
  }, 15000);

  // Safety net: catch connection errors that don't trigger req 'close'
  res.on('error', () => cleanup());

  req.on('close', () => cleanup());
});

module.exports = { handleSSEConnection, issueTicket };
