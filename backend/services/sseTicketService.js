/**
 * SSE tickets: short-lived, single-use credentials for opening the sync stream.
 *
 * `EventSource` cannot send an Authorization header, so the stream used to take the access token as `?token=`, which
 * ends up in proxy and access logs while the token is valid for 15 minutes. A client now asks for a ticket with its
 * normal Bearer token (POST /api/sync/ticket) and puts the ticket in the URL instead: it works once, for 30 seconds,
 * and means nothing afterwards. Tickets live in memory only; a restart drops them and clients simply ask again.
 */
const crypto = require('crypto');

const TICKET_TTL_MS = 30 * 1000;
// Every ticket needs an authenticated request, so this is a safety bound, not a limit anyone should reach
const MAX_TICKETS = 200;

// ticket -> expiry (epoch ms). A Map iterates in insertion order, so the oldest ticket is first.
const tickets = new Map();

function pruneExpired(now) {
  for (const [ticket, expiresAt] of tickets) {
    if (expiresAt <= now) tickets.delete(ticket);
  }
}

/**
 * Issue a ticket.
 * @returns {{ticket: string, expiresInSeconds: number}}
 */
function issue() {
  const now = Date.now();
  pruneExpired(now);
  while (tickets.size >= MAX_TICKETS) {
    tickets.delete(tickets.keys().next().value);
  }
  const ticket = crypto.randomBytes(32).toString('hex');
  tickets.set(ticket, now + TICKET_TTL_MS);
  return { ticket, expiresInSeconds: TICKET_TTL_MS / 1000 };
}

/**
 * Use up a ticket. A ticket is valid once: it is removed whether or not it had expired.
 * @param {*} ticket
 * @returns {boolean} True when the ticket was known and unexpired
 */
function consume(ticket) {
  if (typeof ticket !== 'string' || !tickets.has(ticket)) return false;
  const expiresAt = tickets.get(ticket);
  tickets.delete(ticket);
  return expiresAt > Date.now();
}

/** Test helper: forget every ticket. */
function _clear() {
  tickets.clear();
}

module.exports = { issue, consume, TICKET_TTL_MS, MAX_TICKETS, _clear };
