const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('./logger');
const { getSecretsPath } = require('./paths');

/**
 * The key that signs login tokens. It lives in <CONFIG_DIR>/secrets, which backups leave out: whoever holds the key can
 * sign themselves in, so a copy of a backup must not contain it.
 */
const KEY_FILE_NAME = 'jwt.key';

let cached = null;

const keyFilePath = () => path.join(getSecretsPath(), KEY_FILE_NAME);

function readKeyFile() {
  try {
    return fs.readFileSync(keyFilePath(), 'utf8').trim() || null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Replace the key, which makes every token issued so far invalid.
 * @returns {string} The new key (128 hex characters)
 */
function rotateJwtSecret() {
  const filePath = keyFilePath();
  const secret = crypto.randomBytes(64).toString('hex');
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  // Renamed into place so a crash mid-write can't leave a truncated, guessable key
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, `${secret}\n`, { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
  cached = secret;
  logger.info('Auth: Generated new JWT signing secret');
  return secret;
}

/** @returns {string} The current key, generated on first use */
function getJwtSecret() {
  if (!cached) cached = readKeyFile() || rotateJwtSecret();
  return cached;
}

/** Read the key file again at the next use, after another process may have replaced it. */
function forgetCachedJwtSecret() {
  cached = null;
}

module.exports = { getJwtSecret, rotateJwtSecret, forgetCachedJwtSecret };
