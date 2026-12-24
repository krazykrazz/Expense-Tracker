const net = require('net');
const authService = require('../services/authService');
const logger = require('../config/logger');

/** Suffixes that public DNS never serves, so a site on the internet cannot use them. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.lan', '.home', '.internal', '.home.arpa'];

/** Host name without port or IPv6 brackets, or null when the header is not a valid host. */
function hostnameOf(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  } catch {
    return null;
  }
}

const allowedHosts = () =>
  (process.env.ALLOWED_HOSTS || '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);

function isLocalName(hostname) {
  return net.isIP(hostname) !== 0 || !hostname.includes('.') || LOCAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

/**
 * Refuse API requests for an unknown public host name while no password is set (DNS rebinding). A malicious site can
 * point its own domain at this server's address; the browser then treats the two as one site and lets the page read
 * everything. Only the Host header gives it away. With a password set the page has no token, so any name is accepted.
 */
async function hostGuard(req, res, next) {
  try {
    if (!req.headers.host) return next();
    await authService.ensureCacheInitialized();
    if (authService.isPasswordGateActive()) return next();

    const hostname = hostnameOf(req.headers.host);
    if (hostname && (isLocalName(hostname) || allowedHosts().includes(hostname))) return next();

    logger.warn('Refused a request for an unknown host name', { host: req.headers.host, path: req.originalUrl });
    return res.status(403).json({
      error: 'This address is not allowed while no password is set. Open the app by its local address and set a password, or add this host name to ALLOWED_HOSTS.'
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = hostGuard;
