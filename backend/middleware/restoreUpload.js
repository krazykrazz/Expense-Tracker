const multer = require('multer');
const os = require('os');
const path = require('path');
const { RESTORE_UPLOAD_MAX_BYTES } = require('../config/requestLimits');

/**
 * Multer middleware for the backup restore upload (`backup` field, one file) with size, file and field limits.
 * A file over the limit answers 413 instead of filling the temp directory; other upload errors go to the error handler.
 * @param {number} [maxBytes] - Largest upload accepted
 * @returns {Function} Express middleware
 */
function createRestoreUpload(maxBytes = RESTORE_UPLOAD_MAX_BYTES) {
  // System temp directory: exists and is writable in every environment
  const upload = multer({
    dest: path.join(os.tmpdir(), 'expense-tracker-restore'),
    limits: { fileSize: maxBytes, files: 1, fields: 5 }
  });

  return (req, res, next) => {
    upload.single('backup')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: `Backup file is too large (the limit is ${Math.round(maxBytes / (1024 * 1024))} MB)`
        });
      }
      if (err.name === 'MulterError') {
        return res.status(400).json({ error: 'Invalid backup upload' });
      }
      return next(err);
    });
  };
}

module.exports = { createRestoreUpload };
