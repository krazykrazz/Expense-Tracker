const logger = require('../config/logger');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Whether an Origin header names the host this request was sent to. `null` (sandboxed page) never does. */
function isOwnOrigin(origin, host) {
  try {
    const { protocol, host: originHost } = new URL(origin);
    return new URL(`${protocol}//${host}`).host === originHost;
  } catch {
    return false;
  }
}

/** Whether the browser's headers say the request came from a page that is not this app. */
function isFromAnotherSite(req) {
  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite) return fetchSite === 'cross-site' || fetchSite === 'same-site';
  const origin = req.get('origin');
  return Boolean(origin) && !isOwnOrigin(origin, req.host);
}

/**
 * Refuse state-changing API requests that a browser sent from another site (cross-site request forgery).
 * In open mode (no password) every endpoint accepts requests without credentials, and CORS does not stop a
 * page elsewhere from submitting a plain form to this app: it could restore a crafted backup, disconnect banks or
 * change data.
 *
 * `Sec-Fetch-Site` answers this whatever the host or reverse proxy, but browsers only send it over HTTPS or to
 * localhost. On a plain-HTTP LAN address the Origin header, sent with every such request, is compared with the host.
 * `same-site` is refused too: it includes other apps on the same machine or parent domain. The origin configured in
 * CORS_ORIGIN is allowed. Requests with neither header (curl, scripts) pass.
 */
function crossSiteGuard(req, res, next) {
  if (SAFE_METHODS.has(req.method) || !isFromAnotherSite(req)) return next();
  const allowedOrigin = process.env.CORS_ORIGIN;
  if (allowedOrigin && req.get('origin') === allowedOrigin) return next();
  logger.warn('Refused a cross-site request', { method: req.method, path: req.originalUrl, origin: req.get('origin') || null });
  return res.status(403).json({ error: 'Cross-site requests are not allowed' });
}

module.exports = crossSiteGuard;
