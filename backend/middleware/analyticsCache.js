/**
 * Simple in-memory cache for expensive analytics endpoints.
 * Caches responses with a configurable TTL and invalidates on expense mutations.
 */

const logger = require('../config/logger');

class AnalyticsCache {
  constructor() {
    this._cache = new Map();
    this._defaultTtl = 5 * 60 * 1000; // 5 minutes
    // Requests being computed right now, by key: a second identical request waits for the first instead of running
    // the same expensive query again
    this._inFlight = new Map();
    // Bumped by invalidate(); a response computed before an invalidation is stale and must not be cached
    this._generation = 0;
  }

  /**
   * Get a cached value if still valid
   * @param {string} key - Cache key
   * @returns {*|null} Cached value or null
   */
  get(key) {
    const entry = this._cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this._cache.delete(key);
      return null;
    }
    return entry.value;
  }

  /**
   * Set a cached value
   * @param {string} key - Cache key
   * @param {*} value - Value to cache
   * @param {number} [ttl] - TTL in milliseconds
   */
  set(key, value, ttl) {
    this._cache.set(key, {
      value,
      expiresAt: Date.now() + (ttl || this._defaultTtl)
    });
  }

  /**
   * Invalidate all cached analytics (called on expense create/update/delete)
   */
  invalidate() {
    this._generation++;
    if (this._cache.size > 0) {
      logger.debug(`Analytics cache invalidated (${this._cache.size} entries cleared)`);
      this._cache.clear();
    }
  }
}

const analyticsCache = new AnalyticsCache();

/**
 * Express middleware factory that caches endpoint responses.
 * Identical requests that arrive while one is being computed share its result.
 * @param {number} [ttl] - TTL in ms (default 5 min)
 * @returns {Function} Express middleware
 */
function cacheMiddleware(ttl) {
  return (req, res, next) => {
    const key = req.originalUrl || req.url;
    const cached = analyticsCache.get(key);
    if (cached) {
      return res.json(cached);
    }

    // Someone is already computing this response: wait for it. If that request fails, compute our own.
    const inFlight = analyticsCache._inFlight.get(key);
    if (inFlight) {
      inFlight.then(
        (body) => (body === undefined ? next() : res.json(body)),
        () => next()
      );
      return;
    }

    let settle;
    const pending = new Promise((resolve) => { settle = resolve; });
    analyticsCache._inFlight.set(key, pending);
    const generation = analyticsCache._generation;
    let settled = false;
    const finish = (body) => {
      if (settled) return;
      settled = true;
      if (analyticsCache._inFlight.get(key) === pending) analyticsCache._inFlight.delete(key);
      settle(body);
    };
    // A handler that errors never calls res.json: release the waiters when the response ends
    res.on('close', () => finish(undefined));

    // Intercept res.json to cache the response
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      // Only cache successful responses, and not ones computed before the latest invalidation
      if (res.statusCode >= 200 && res.statusCode < 300) {
        if (generation === analyticsCache._generation) analyticsCache.set(key, body, ttl);
        finish(generation === analyticsCache._generation ? body : undefined);
      } else {
        finish(undefined);
      }
      return originalJson(body);
    };
    next();
  };
}

module.exports = { analyticsCache, cacheMiddleware };
