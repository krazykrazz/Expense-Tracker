const { pipeline } = require('stream');
const backupService = require('../services/backupService');
const backupFileService = require('../services/backupFileService');
const logger = require('../config/logger');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

const withNextBackup = (config) => ({
  ...config,
  nextBackup: backupService.getNextBackupTime()?.toISOString() ?? null
});

/**
 * Get backup configuration
 * GET /api/backup/config
 */
const getBackupConfig = asyncHandler(async (req, res) => {
  res.status(200).json(withNextBackup(backupService.getConfig()));
});

/**
 * Update backup configuration
 * PUT /api/backup/config
 */
const updateBackupConfig = asyncHandler(async (req, res) => {
  const config = backupService.updateConfig(req.body);
  res.status(200).json({ ...withNextBackup(config), message: 'Backup configuration updated successfully' });
});

/**
 * Perform manual backup
 * POST /api/backup/manual
 */
const performManualBackup = asyncHandler(async (req, res) => {
  res.status(200).json(await backupService.performBackup(null, { trigger: 'manual' }));
});

/** Settles once the archive no longer needs to exist: it was sent, or the client went away. */
const sendArchive = async (req, res, { archive, filename, size }) => {
  // pipeline would throw
  if (res.destroyed) {
    logger.info('Backup download was cancelled before it started');
    return;
  }

  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', size);
  // Not res.sendFile: it answers conditional requests with 304 or 412, and never settles for a pipelined request
  // cancelled before its turn, which would leave the archive behind
  await new Promise((resolve, reject) => {
    pipeline(archive, res, (error) => {
      if (!error) return resolve();
      if (error.code === 'ERR_STREAM_PREMATURE_CLOSE') {
        logger.info('Backup download was cancelled');
        return resolve();
      }
      // Destroying a response that waits behind another one on the connection does not close the connection
      req.socket.destroy();
      return reject(error);
    });
  });
};

/**
 * Download comprehensive backup archive (tar.gz with database, invoices, config)
 * GET /api/backup
 */
const downloadBackup = asyncHandler(async (req, res) => {
  await backupFileService.withTemporaryBackup((backup) => sendArchive(req, res, backup));
});

/**
 * Get list of backups
 * GET /api/backup/list
 */
const getBackupList = asyncHandler(async (req, res) => {
  res.status(200).json(backupService.getBackupList());
});

/**
 * Get storage statistics
 * GET /api/backup/stats
 */
const getStorageStats = asyncHandler(async (req, res) => {
  res.status(200).json(await backupService.getStorageStats());
});

/**
 * Restore from existing backup archive by filename
 * POST /api/backup/restore-archive
 * Body: { filename: "expense-tracker-backup-2025-01-15_14-30-00.tar.gz" }
 */
const restoreFromArchive = asyncHandler(async (req, res) => {
  const { success, filesRestored, message } = await backupFileService.restoreStoredBackup(req.body?.filename);
  res.status(200).json({ success, filesRestored, message });
});

/**
 * Restore from backup file (supports both .tar.gz archives and legacy .db files)
 * POST /api/backup/restore
 */
const restoreBackup = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw fail('No backup file uploaded', 400);
  }
  res.status(200).json(await backupFileService.restoreUploadedBackup(req.file));
});

module.exports = {
  getBackupConfig,
  updateBackupConfig,
  performManualBackup,
  downloadBackup,
  getBackupList,
  getStorageStats,
  restoreBackup,
  restoreFromArchive
};