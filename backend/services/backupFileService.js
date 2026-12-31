const fs = require('fs');
const os = require('os');
const path = require('path');
const { DB_PATH } = require('../database/db');
const { getBackupPath } = require('../config/paths');
const requestLimits = require('../config/requestLimits');
const logger = require('../config/logger');
const archiveUtils = require('../utils/archiveUtils');
const { readFileHeader } = require('../utils/databaseFile');
const { fail } = require('../utils/httpError');
const backupService = require('./backupService');

/**
 * Backup files on their way to or from the browser: the archive built for a download, and the file or file name a
 * restore starts from. Making the backup and restoring it are backupService's work.
 */

const DOWNLOAD_DIR_PREFIX = 'expense-tracker-download';

/** A leftover temporary file is worth a warning, but must not turn a finished download or restore into an error. */
const removeTemporary = (target) =>
  fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3 }).catch((error) => {
    logger.warn('Could not remove temporary backup files:', error.message);
  });

/**
 * Create a backup in a directory of its own, so simultaneous downloads can't collide on the file name, and remove it
 * once `use` is done with it.
 * @template T
 * @param {(backup: { directory: string, filename: string }) => Promise<T>} use
 * @returns {Promise<T>}
 */
async function withTemporaryBackup(use) {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), `${DOWNLOAD_DIR_PREFIX}-`));
  try {
    const { filename } = await backupService.performBackup(directory);
    return await use({ directory, filename });
  } finally {
    await removeTemporary(directory);
  }
}

/**
 * Remove downloads the previous run was stopped in the middle of: each is a full copy of the user's data. Call it at
 * startup only, because it would remove a download in progress too.
 */
async function removeAbandonedDownloads() {
  const names = await fs.promises.readdir(os.tmpdir());
  const abandoned = names.filter((name) => name.startsWith(DOWNLOAD_DIR_PREFIX));
  await Promise.all(abandoned.map((name) => removeTemporary(path.join(os.tmpdir(), name))));
}

async function restoreUploadedArchive(uploadedPath) {
  const contents = await archiveUtils.listArchiveContents(uploadedPath).catch((error) => {
    logger.warn('Refused an unreadable backup archive:', error.message);
    throw fail('Invalid or corrupted backup archive.', 400);
  });

  // A small gzip can inflate to far more than the disk holds: refuse before anything is extracted
  const extractedBytes = contents.reduce((sum, entry) => sum + (entry.size || 0), 0);
  const maxBytes = requestLimits.RESTORE_EXTRACTED_MAX_BYTES;
  if (extractedBytes > maxBytes) {
    throw fail(`Backup archive unpacks to more than ${Math.round(maxBytes / (1024 * 1024 * 1024))} GB`, 413);
  }

  // The upload is stored under a generated name without an extension
  const { filesRestored } = await backupService.restoreBackup(uploadedPath, { skipExtensionCheck: true });
  return {
    success: true,
    message: `Backup restored successfully. ${filesRestored} files restored.`,
    filesRestored
  };
}

async function restoreUploadedDatabase(uploadedPath, originalName) {
  if (!fs.existsSync(DB_PATH)) {
    throw fail('Database file not found', 404);
  }
  if (!(await readFileHeader(uploadedPath, 16)).startsWith('SQLite format 3')) {
    throw fail('Invalid backup file. Must be a SQLite database.', 400);
  }

  const { preRestoreBackup } = await backupService.restoreLegacyDatabase(uploadedPath, originalName);
  return {
    success: true,
    message: 'Database restored successfully. Schema updated to current version.',
    preRestoreBackup,
    note: 'Note: This was a database-only restore. Invoice files were not included.'
  };
}

/**
 * Restore from an uploaded archive, or a bare .db file from before archives existed. The upload is always removed.
 * @param {{ path: string, originalname: string }} upload - The file as multer stored it
 * @returns {Promise<object>} The result to show the user
 * @throws {Error} 400, 404 or 413 when the file can't be restored
 */
async function restoreUploadedBackup({ path: uploadedPath, originalname }) {
  try {
    logger.info('Restoring from an uploaded backup:', originalname);
    if (/\.(tar\.gz|tgz)$/.test(originalname)) return await restoreUploadedArchive(uploadedPath);
    if (originalname.endsWith('.db')) return await restoreUploadedDatabase(uploadedPath, originalname);
    throw fail('Invalid backup file format. Must be .tar.gz archive or .db database file.', 400);
  } finally {
    await removeTemporary(uploadedPath);
  }
}

/**
 * Restore an archive from the backup folder.
 * @param {string} filename - A bare file name, as listed by getBackupList
 * @returns {Promise<{ success: boolean, filesRestored: number, message: string }>}
 * @throws {Error} 400 for anything but an archive's file name, 404 when there is no such file
 */
async function restoreStoredBackup(filename) {
  if (!filename || typeof filename !== 'string') {
    throw fail('Backup filename is required', 400);
  }
  // An allowlist, because a check for `..` can be passed with encodings or platform-specific separators
  if (!/^[A-Za-z0-9._-]+$/.test(filename)) {
    throw fail('Invalid backup filename', 400);
  }
  if (!filename.endsWith('.tar.gz')) {
    throw fail('Invalid backup file format. Expected .tar.gz archive', 400);
  }

  const backupFolder = path.resolve(backupService.getConfig().targetPath || getBackupPath());
  const archivePath = path.resolve(backupFolder, filename);
  if (!archivePath.startsWith(backupFolder + path.sep)) {
    throw fail('Invalid backup filename', 400);
  }
  if (!fs.existsSync(archivePath)) {
    throw fail('Backup file not found', 404);
  }

  return backupService.restoreBackup(archivePath);
}

module.exports = { withTemporaryBackup, removeAbandonedDownloads, restoreUploadedBackup, restoreStoredBackup };