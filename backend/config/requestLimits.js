/**
 * Routes that post a whole bank CSV export as JSON (Plaid account import and payment method import, spec 2.7 / 2.9):
 * they get a larger body limit than the 100 kB default, and only these do. A new import route must match the pattern.
 */
const BANK_FILE_IMPORT_PATH = /^\/api\/plaid\/(accounts|payment-methods)\/\d+\/import-file$/;
const BANK_FILE_IMPORT_LIMIT = '2mb';

/**
 * Backup restore upload (POST /api/backup/restore): the archive as uploaded, and the total size of what it would
 * unpack to (a small gzip can inflate enormously). Generous for a household's database plus invoices and statements.
 */
const RESTORE_UPLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const RESTORE_EXTRACTED_MAX_BYTES = 8 * 1024 * 1024 * 1024;

module.exports = {
  BANK_FILE_IMPORT_PATH,
  BANK_FILE_IMPORT_LIMIT,
  RESTORE_UPLOAD_MAX_BYTES,
  RESTORE_EXTRACTED_MAX_BYTES
};
