/**
 * Routes that post a whole bank CSV export as JSON (Plaid account import and payment method import, spec 2.7 / 2.9):
 * they get a larger body limit than the 100 kB default, and only these do. A new import route must match the pattern.
 */
const BANK_FILE_IMPORT_PATH = /^\/api\/plaid\/(accounts|payment-methods)\/\d+\/import-file$/;
const BANK_FILE_IMPORT_LIMIT = '2mb';

module.exports = { BANK_FILE_IMPORT_PATH, BANK_FILE_IMPORT_LIMIT };
