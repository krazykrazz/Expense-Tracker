/**
 * SSE Service — client registry and broadcast
 * Manages in-memory registry of active SSE connections and broadcasts sync events.
 */

const logger = require('../config/logger');

// In-memory registry: clientId (string) → res (Express Response)
const clients = new Map();

/**
 * Register a new SSE client
 * @param {string} clientId - Unique client identifier
 * @param {object} res - Express response object
 */
function addClient(clientId, res) {
  clients.set(clientId, res);
  logger.debug('SSE: Client connected', { clientId, total: clients.size });
}

/**
 * Remove a client from the registry
 * @param {string} clientId - Unique client identifier
 */
function removeClient(clientId) {
  clients.delete(clientId);
  logger.debug('SSE: Client disconnected', { clientId, total: clients.size });
}

/**
 * Write a keepalive frame and report whether the connection remains usable.
 * @param {string} clientId - Unique client identifier
 * @param {object} res - Express response object
 * @returns {boolean}
 */
function writeKeepalive(clientId, res) {
  try {
    if (res.write(': keepalive\n\n') !== false) return true;
    logger.warn('SSE: Keepalive write backpressure, removing likely stale client', { clientId });
  } catch (err) {
    logger.warn('SSE: Keepalive write failed, removing stale client', { clientId, err: err.message });
  }
  return false;
}

/**
 * Write the initial "connected" frame and report whether the connection is usable.
 * @param {string} clientId - Unique client identifier
 * @param {object} res - Express response object
 * @returns {boolean}
 */
function writeConnected(clientId, res) {
  try {
    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() })}\n\n`);
    return true;
  } catch (err) {
    logger.warn('SSE: Initial write failed, closing stream', { clientId, err: err.message });
    return false;
  }
}

/**
 * Broadcast a sync event to all connected clients
 * @param {string} entityType - The entity type that changed
 * @param {string|null} tabId - Originating tab ID (may be null)
 */
async function broadcast(entityType, tabId) {
  if (clients.size === 0) {
    return;
  }

  const payload = JSON.stringify({
    entityType,
    tabId,
    timestamp: new Date().toISOString()
  });
  const frame = `data: ${payload}\n\n`;

  const deadClients = [];

  for (const [clientId, res] of clients) {
    try {
      res.write(frame);
    } catch (err) {
      logger.warn('SSE: Failed to write to client, removing', { clientId, err: err.message });
      deadClients.push(clientId);
    }
  }

  // Count who actually received the frame, then drop clients whose write failed
  for (const clientId of deadClients) {
    endStream(clientId, clients.get(clientId));
    clients.delete(clientId);
  }
  logger.debug('SSE: Broadcast sync event', { entityType, tabId, delivered: clients.size });
}

/**
 * Get the number of currently active client connections.
 * Prunes any entries whose underlying socket is already destroyed,
 * so the reported count is accurate at query time.
 * @returns {number}
 */
function getConnectionCount() {
  // Prune stale entries whose socket closed without triggering cleanup
  for (const [clientId, res] of clients) {
    if (res.writableEnded || res.destroyed) {
      clients.delete(clientId);
      logger.debug('SSE: Pruned stale client during count', { clientId, total: clients.size });
    }
  }
  return clients.size;
}

/**
 * End every open SSE stream.
 *
 * Required before server.close() during shutdown: SSE responses never finish on
 * their own, so an open stream would keep the HTTP server alive indefinitely.
 *
 * @returns {number} How many clients were closed
 */
function closeAll() {
  const count = clients.size;

  for (const [clientId, res] of clients) {
    endStream(clientId, res);
  }

  clients.clear();
  return count;
}

/** End a client's stream so its browser reconnects; a stream that cannot be ended is already gone. */
function endStream(clientId, res) {
  try {
    res.end();
  } catch (error) {
    logger.debug('SSE: Error closing client stream', { clientId, error: error.message });
  }
}

module.exports = {
  addClient,
  removeClient,
  writeConnected,
  writeKeepalive,
  broadcast,
  getConnectionCount,
  closeAll
};
