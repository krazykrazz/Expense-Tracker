const express = require('express');
const router = express.Router();
const syncController = require('../controllers/syncController');
const { authMiddleware, sseAuthMiddleware } = require('../middleware/authMiddleware');
const crossSiteGuard = require('../middleware/crossSiteGuard');

// POST /api/sync/ticket — a single-use ticket for opening the stream (Bearer token required when a password is set).
// This router is mounted ahead of the global guards in server.js (so a long-lived stream is not rate limited),
// so the guards that matter here are applied explicitly.
router.post('/ticket', crossSiteGuard, authMiddleware, syncController.issueTicket);

// GET /api/sync/events — SSE connection endpoint (ticket required when a password is set)
router.get('/events', sseAuthMiddleware, syncController.handleSSEConnection);

module.exports = router;
