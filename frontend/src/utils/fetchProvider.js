/**
 * Fetch Provider
 * 
 * Holds a module-level reference to the fetch implementation used across the app.
 * Defaults to native fetch. When Password_Gate is active, AuthContext replaces
 * this with an authFetch wrapper that attaches Bearer tokens and handles
 * TOKEN_EXPIRED with silent refresh + retry.
 * 
 * Separated into its own module to avoid circular dependencies between
 * apiClient.js and tabId.js.
 */

// Capture the original native fetch before anything can override it.
// authFetch.js must use this to avoid infinite recursion.
const _windowFetch = window.fetch.bind(window);

/**
 * Native fetch, or `options.transport` instead: a fetch-compatible function for what fetch can't do (upload progress,
 * see fileTransfer.js). The auth wrapper is built on this, so such a request is signed in and refreshed like any other.
 */
const _nativeFetch = (url, options) => {
  if (!options?.transport) return _windowFetch(url, options);
  const { transport, ...rest } = options;
  return transport(url, rest);
};

let _fetch = _nativeFetch;

/**
 * Replace the fetch implementation used by apiClient and fetchWithRetry.
 * @param {Function} fn - A fetch-compatible function (e.g. authFetch)
 */
export function setFetchFn(fn) {
  _fetch = fn;
}

/**
 * Get the current fetch implementation.
 * @returns {Function}
 */
export function getFetchFn() {
  return _fetch;
}

/**
 * Get the original native fetch (for use by authFetch.js to avoid recursion).
 * @returns {Function}
 */
export function getNativeFetch() {
  return _nativeFetch;
}

/**
 * Auth-aware fetch — intentional thin convenience wrapper around `getFetchFn()()`.
 *
 * Functionally equivalent to calling `getFetchFn()()` directly. It exists for
 * readability in consumer code (components, hooks) so callers can write
 * `authAwareFetch(url, opts)` instead of `getFetchFn()(url, opts)`.
 *
 * Do not remove — this is a deliberate API surface, not dead code.
 *
 * @param  {...any} args - Same arguments as native fetch (url, options)
 * @returns {Promise<Response>}
 */
export function authAwareFetch(...args) {
  return _fetch(...args);
}
