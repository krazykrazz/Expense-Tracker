const fs = require('fs');
const path = require('path');
const logger = require('../config/logger');
const { fail } = require('./httpError');

const isInside = (base, target) => target.startsWith(base + path.sep);

/** The real location behind any symlinks, or null when nothing exists there. */
function realPathOrNull(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Path of a stored file (invoice, statement) from the relative path saved in the database. The database can come from
 * an uploaded backup, so that value is untrusted: `../secrets/plaid.key` would otherwise serve or delete the key.
 * @param {string} baseDir - Directory the file must be in
 * @param {string} storedPath - Path relative to it, as stored
 * @returns {string} Absolute path inside `baseDir`; the file itself may not exist
 * @throws {Error} 404 if the path (or the symlink it points to) leaves `baseDir`
 */
function resolveStoredPath(baseDir, storedPath) {
  const base = path.resolve(baseDir);
  const target = path.join(base, String(storedPath));
  const realTarget = isInside(base, target) ? realPathOrNull(target) : null;
  const escapes = !isInside(base, target) || (realTarget !== null && !isInside(fs.realpathSync(base), realTarget));

  if (escapes) {
    logger.warn('Refused a stored file path outside its directory', { baseDir: base, storedPath });
    throw fail('Stored file not found', 404);
  }
  return target;
}

module.exports = { resolveStoredPath };
