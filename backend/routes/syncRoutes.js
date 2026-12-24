const express = require('express');
const rateLimit = require('express-rate-limit');
const { RATE_LIMIT_VALIDATION } = require('../config/trustProxy');
const router = express.Router();
const syncController = require('../controllers/syncController');
const { authMiddleware, sseAuthMiddleware } = require('../middleware/authMiddleware');
const crossSiteGuard = require('../middleware/crossSiteGuard');

// A tab asks for one ticket per (re)connect, which the client already spaces out with a backoff; this only caps a runaway loop.
const ticketLimiter = rateLimit({
  validate: RATE_LIMIT_VALIDATION,
  windowMs: 60 * 1000,
  max: 60,
  message: { error: 'Too many requests, please try again later' },
  standardHeaders: true,
  legacyHeaders: false
});

// POST /api/sync/ticket — a single-use ticket for opening the stream (Bearer token required when a password is set).
// This router is mounted ahead of the global guards in server.js (so a long-lived stream is not rate limited),
// so the guards that matter here are applied explicitly.
router.post('/ticket', ticketLimiter, crossSiteGuard, authMiddleware, syncController.issueTicket);

// GET /api/sync/events — SSE connection endpoint (ticket required when a password is set)
router.get('/events', sseAuthMiddleware, syncController.handleSSEConnection);

module.exports = router;
