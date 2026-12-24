/**
 * Value for Express's `trust proxy` setting, from TRUST_PROXY. Off by default: a client that reaches the app directly
 * can send any X-Forwarded-For, and trusting it would give every password guess a fresh rate-limit allowance.
 * @param {string|undefined} raw - Number of proxies in front of the app, `true` for one, or a comma-separated list of
 *   proxy addresses/subnets
 * @returns {boolean|number|string}
 */
function parseTrustProxy(raw) {
  const value = (raw || '').trim();
  if (!value || value.toLowerCase() === 'false') return false;
  if (value.toLowerCase() === 'true') return 1;
  return /^\d+$/.test(value) ? Number(value) : value;
}

/**
 * `validate` option for every rate limiter. Without TRUST_PROXY a forwarded address is ignored on purpose, which
 * express-rate-limit would otherwise log as a misconfiguration when the app is opened through a proxy or tunnel.
 */
const RATE_LIMIT_VALIDATION = { xForwardedForHeader: false, forwardedHeader: false };

module.exports = { parseTrustProxy, RATE_LIMIT_VALIDATION };
