const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const userRepository = require('../repositories/userRepository');
const settingsRepository = require('../repositories/settingsRepository');
const logger = require('../config/logger');
const jwtSecret = require('../config/jwtSecret');
const { runInTransaction } = require('../utils/dbHelper');

// Lazy require to avoid circular dependency
let _activityLogService = null;
function getActivityLogService() {
  if (!_activityLogService) {
    _activityLogService = require('./activityLogService');
  }
  return _activityLogService;
}

// ─── Constants ───

const BCRYPT_COST_FACTOR = 10;
const MIN_PASSWORD_LENGTH = 8;
const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// A refresh keeps a session alive, but no chain of refreshes outlives the login that started it by more than this
const MAX_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const JWT_ALGORITHM = 'HS256';
// Signing key of versions before it moved to a file; deleted at startup so backups stop carrying it
const LEGACY_JWT_SECRET_KEY = 'jwt_secret';
// Bumped whenever the password is set or removed; tokens carry the value they were issued under (`ver`), so every
// token issued before a password change stops working
const TOKEN_VERSION_KEY = 'auth_token_version';
// Refresh tokens that were logged out: JSON object of jti -> expiry (seconds), pruned once expired
const REVOKED_REFRESH_KEY = 'auth_revoked_refresh_tokens';

// Dummy hash for constant-time comparison when no user found
const DUMMY_HASH = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012';

// ─── In-memory auth state cache ───

let _authStateCache = {
  passwordGateActive: false,
  tokenVersion: 0,
  initialized: false
};

// ─── JWT Secret Management ───

/**
 * The JWT signing secret (see config/jwtSecret.js), generated on first use.
 * @returns {Promise<string>} 128-char hex string
 */
async function getJwtSecret() {
  return jwtSecret.getJwtSecret();
}

// ─── Auth State Cache ───

/**
 * Check if Password_Gate is active (synchronous, cached).
 * @returns {boolean}
 */
function isPasswordGateActive() {
  return _authStateCache.passwordGateActive;
}

/**
 * Invalidate the in-memory auth state cache.
 * Forces next middleware check to re-read from DB.
 */
function invalidateAuthCache() {
  _authStateCache.initialized = false;
}

/**
 * Refresh the auth state cache from the database.
 * Called by middleware on first request and after cache invalidation.
 * @returns {Promise<void>}
 */
async function refreshAuthCache() {
  const state = await userRepository.getAuthState();
  const tokenVersion = Number.parseInt(await settingsRepository.getSetting(TOKEN_VERSION_KEY), 10) || 0;
  // A version this process didn't set means scripts/resetPassword.js ran, which replaced the signing key too
  if (_authStateCache.initialized && tokenVersion !== _authStateCache.tokenVersion) jwtSecret.forgetCachedJwtSecret();
  _authStateCache.passwordGateActive = state.hasPassword;
  _authStateCache.tokenVersion = tokenVersion;
  _authStateCache.initialized = true;
}

/**
 * Ensure the auth cache is initialized. Called by middleware.
 * @returns {Promise<void>}
 */
async function ensureCacheInitialized() {
  if (!_authStateCache.initialized) {
    await refreshAuthCache();
  }
}

// ─── Token lifecycle helpers ───

/**
 * Whether a verified token was issued under the current token version. Tokens without a version predate it and count
 * as version 0, so they stay valid until the first password change.
 * @param {object} payload - Decoded JWT payload
 * @returns {boolean}
 */
function isCurrentTokenVersion(payload) {
  return (payload.ver ?? 0) === _authStateCache.tokenVersion;
}

/**
 * Invalidate every token issued so far, including any signed with a leaked key. Call it before the change that calls for
 * it (new password, restored database): if the key can't be written, this throws while nothing has changed yet.
 */
function endAllSessions() {
  jwtSecret.rotateJwtSecret();
}

/**
 * Store a new password hash ('' for none) and end every session. The hash and the token version, which outdates a login
 * with the old password during the change itself, are saved together: a failure leaves the old password working.
 * @param {number} userId
 * @param {string} hash
 */
async function storePassword(userId, hash) {
  endAllSessions();
  await runInTransaction(async () => {
    await userRepository.updatePasswordHash(userId, hash);
    const version = Number.parseInt(await settingsRepository.getSetting(TOKEN_VERSION_KEY), 10) || 0;
    await settingsRepository.setSetting(TOKEN_VERSION_KEY, String(version + 1));
  });
}

/**
 * Sign an access/refresh pair for a user.
 * @param {{id: number, username: string}} user
 * @param {number} authAt - Epoch ms of the login that started this session; carried over by refreshes
 */
async function issueTokenPair(user, authAt) {
  const secret = await getJwtSecret();
  const ver = _authStateCache.tokenVersion;
  const base = { sub: user.id, username: user.username, ver };

  const accessToken = jwt.sign(base, secret, { expiresIn: ACCESS_TOKEN_EXPIRY, algorithm: JWT_ALGORITHM });
  const refreshToken = jwt.sign(
    { ...base, type: 'refresh', authAt, jti: crypto.randomUUID() },
    secret,
    { expiresIn: REFRESH_TOKEN_MAX_AGE_MS / 1000, algorithm: JWT_ALGORITHM }
  );
  return { accessToken, refreshToken };
}

async function readRevokedRefreshTokens() {
  try {
    return JSON.parse((await settingsRepository.getSetting(REVOKED_REFRESH_KEY)) || '{}');
  } catch {
    return {};
  }
}

/**
 * Stop a refresh token from being used again (logout). Best effort: a token that does not verify is already unusable.
 * Access tokens already issued stay valid until they expire (15 minutes).
 * @param {string|undefined} refreshToken
 */
async function revokeRefreshToken(refreshToken) {
  if (!refreshToken) return;
  let payload;
  try {
    payload = jwt.verify(refreshToken, await getJwtSecret(), { algorithms: [JWT_ALGORITHM] });
  } catch {
    return;
  }
  if (payload.type !== 'refresh' || !payload.jti) return;

  const nowSeconds = Math.floor(Date.now() / 1000);
  const revoked = await readRevokedRefreshTokens();
  for (const [jti, exp] of Object.entries(revoked)) {
    if (exp <= nowSeconds) delete revoked[jti];
  }
  revoked[payload.jti] = payload.exp;
  await settingsRepository.setSetting(REVOKED_REFRESH_KEY, JSON.stringify(revoked));
}

// ─── User Initialization ───

/**
 * Initialize the default admin user on startup.
 * Creates the user if not exists, preserves existing records.
 * @returns {Promise<void>}
 */
async function initializeDefaultUser() {
  try {
    const existing = await userRepository.findByUsername('admin');
    if (!existing) {
      await userRepository.createUser('admin', '');
      logger.info('Auth: Default admin user created');
      try {
        getActivityLogService().logEvent(
          'auth_user_initialized',
          'auth',
          null,
          "Default admin user created during startup",
          { username: 'admin' }
        );
      } catch (logError) {
        logger.error('Auth: Failed to log user initialization event', logError);
      }
    } else {
      logger.debug('Auth: Default admin user already exists');
    }
    await settingsRepository.deleteSetting(LEGACY_JWT_SECRET_KEY);
    // Initialize the cache
    await refreshAuthCache();
  } catch (error) {
    logger.error('Auth: Failed to initialize default user', error);
    throw error;
  }
}

// ─── Auth Status ───

/**
 * Get the current authentication status.
 * @returns {Promise<{passwordRequired: boolean, username: string}>}
 */
async function getAuthStatus() {
  await refreshAuthCache();
  return {
    passwordRequired: _authStateCache.passwordGateActive,
    username: 'admin'
  };
}

// ─── Password Management ───

/**
 * Set or change the admin password.
 * @param {string|null} currentPassword - Current password (required when Password_Gate active)
 * @param {string} newPassword - New password (min 4 chars)
 * @returns {Promise<void>}
 */
async function setPassword(currentPassword, newPassword) {
  // Validate new password length
  if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
    const err = new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    err.statusCode = 400;
    throw err;
  }

  const user = await userRepository.findByUsername('admin');
  if (!user) {
    const err = new Error('Admin user not found');
    err.statusCode = 500;
    throw err;
  }

  const wasPasswordGateActive = user.password_hash && user.password_hash.length > 0;

  // If Password_Gate is active, verify current password
  if (wasPasswordGateActive) {
    if (!currentPassword) {
      const err = new Error('Current password is required');
      err.statusCode = 401;
      throw err;
    }
    const valid = await bcrypt.compare(currentPassword, user.password_hash);
    if (!valid) {
      const err = new Error('Current password is incorrect');
      err.statusCode = 401;
      throw err;
    }
  }

  // Hash and store new password
  const hash = await bcrypt.hash(newPassword, BCRYPT_COST_FACTOR);
  await storePassword(user.id, hash);
  invalidateAuthCache();
  await refreshAuthCache();

  logger.info('Auth: Password updated for admin user');

  // Log activity event (single event per action to avoid duplicate broadcasts)
  try {
    if (!wasPasswordGateActive) {
      // Transitioning Open_Mode → Password_Gate
      getActivityLogService().logEvent(
        'auth_password_gate_enabled',
        'auth',
        null,
        "Authentication enabled for user 'admin'",
        { username: 'admin' }
      );
    } else {
      // Password_Gate already active — just a password change
      getActivityLogService().logEvent(
        'auth_password_changed',
        'auth',
        null,
        "Password changed for user 'admin'",
        { username: 'admin' }
      );
    }
  } catch (logError) {
    logger.error('Auth: Failed to log password change event', logError);
  }
}

/**
 * Remove the admin password, returning to Open_Mode.
 * @param {string} currentPassword - Current password (required)
 * @returns {Promise<void>}
 */
async function removePassword(currentPassword) {
  const user = await userRepository.findByUsername('admin');
  if (!user) {
    const err = new Error('Admin user not found');
    err.statusCode = 500;
    throw err;
  }

  if (!user.password_hash || user.password_hash.length === 0) {
    const err = new Error('No password is currently set');
    err.statusCode = 400;
    throw err;
  }

  if (!currentPassword) {
    const err = new Error('Current password is required');
    err.statusCode = 401;
    throw err;
  }

  const valid = await bcrypt.compare(currentPassword, user.password_hash);
  if (!valid) {
    const err = new Error('Current password is incorrect');
    err.statusCode = 401;
    throw err;
  }

  // Clear password hash
  await storePassword(user.id, '');
  invalidateAuthCache();
  await refreshAuthCache();

  logger.info('Auth: Password removed for admin user, returning to Open_Mode');

  // Log Password_Gate disabled event
  try {
    getActivityLogService().logEvent(
      'auth_password_gate_disabled',
      'auth',
      null,
      "Authentication disabled for user 'admin'",
      { username: 'admin' }
    );
  } catch (logError) {
    logger.error('Auth: Failed to log password gate disabled event', logError);
  }
}

/**
 * Replace a forgotten password with a random temporary one. Only for scripts/resetPassword.js: it asks for no current
 * password, so it must never be reachable through the API.
 * @returns {Promise<string>} The temporary password
 */
async function resetPassword() {
  const user = await userRepository.findByUsername('admin');
  if (!user) throw new Error('no user found; start the app once first');
  if (!user.password_hash) throw new Error('no password is set, so there is nothing to reset. Set one in the app, in Settings');

  const temporaryPassword = crypto.randomBytes(12).toString('base64url');
  const hash = await bcrypt.hash(temporaryPassword, BCRYPT_COST_FACTOR);
  await storePassword(user.id, hash);
  // Nothing after this may fail: the operator still has to be told the password. logEvent never throws.
  await getActivityLogService().logEvent(
    'auth_password_changed',
    'auth',
    null,
    "Password reset from the server for user 'admin'",
    { username: 'admin' }
  );
  return temporaryPassword;
}

// ─── Login & Token Lifecycle ───

/**
 * Authenticate with password and issue token pair.
 * @param {string} password
 * @returns {Promise<{accessToken: string, refreshToken: string}>}
 */
async function login(password) {
  // Read again rather than trusting the cache: scripts/resetPassword.js changes the password from another process
  await refreshAuthCache();
  const user = await userRepository.findByUsername('admin');

  // Constant-time comparison even when no user found
  const hashToCompare = user && user.password_hash ? user.password_hash : DUMMY_HASH;
  const valid = await bcrypt.compare(password || '', hashToCompare);

  if (!user || !valid || !user.password_hash) {
    // Log failed login attempt
    try {
      getActivityLogService().logEvent(
        'auth_login_failed',
        'auth',
        null,
        "Failed login attempt for user 'admin'",
        { username: 'admin' }
      );
    } catch (logError) {
      logger.error('Auth: Failed to log login failure event', logError);
    }

    const err = new Error('Invalid credentials');
    err.statusCode = 401;
    throw err;
  }

  const { accessToken, refreshToken } = await issueTokenPair(user, Date.now());

  // Log successful login
  try {
    getActivityLogService().logEvent(
      'auth_login',
      'auth',
      null,
      "User 'admin' logged in",
      { username: 'admin' }
    );
  } catch (logError) {
    logger.error('Auth: Failed to log login event', logError);
  }

  return { accessToken, refreshToken };
}

/**
 * Refresh an access token using a valid refresh token. The token must be of the current token version (no password
 * change since), not logged out, and within the session cap; the password gate must still be on and the user must exist.
 * @param {string} refreshToken
 * @returns {Promise<{accessToken: string, refreshToken: string}>}
 */
async function refreshAccessToken(refreshToken) {
  const invalid = () => Object.assign(new Error('Invalid refresh token'), { statusCode: 401 });
  if (!refreshToken) throw invalid();

  await ensureCacheInitialized();
  if (!_authStateCache.passwordGateActive) throw invalid();

  let payload;
  try {
    payload = jwt.verify(refreshToken, await getJwtSecret(), { algorithms: [JWT_ALGORITHM] });
  } catch (jwtError) {
    throw invalid();
  }

  if (payload.type !== 'refresh' || !isCurrentTokenVersion(payload)) throw invalid();

  // Tokens issued before authAt existed are capped from their own issue time
  const authAt = payload.authAt ?? payload.iat * 1000;
  if (Date.now() - authAt > MAX_SESSION_MS) throw invalid();

  if (payload.jti && (await readRevokedRefreshTokens())[payload.jti]) throw invalid();

  const user = await userRepository.findByUsername(payload.username);
  if (!user) throw invalid();

  return issueTokenPair(user, authAt);
}

// ─── Exports ───

module.exports = {
  REFRESH_TOKEN_MAX_AGE_MS,
  initializeDefaultUser,
  login,
  refreshAccessToken,
  revokeRefreshToken,
  isCurrentTokenVersion,
  endAllSessions,
  setPassword,
  removePassword,
  resetPassword,
  getAuthStatus,
  getJwtSecret,
  isPasswordGateActive,
  invalidateAuthCache,
  ensureCacheInitialized,
  refreshAuthCache,
  // Exposed for testing
  _getAuthStateCache: () => _authStateCache,
  _resetAuthStateCache: () => {
    _authStateCache = { passwordGateActive: false, tokenVersion: 0, initialized: false };
  }
};
