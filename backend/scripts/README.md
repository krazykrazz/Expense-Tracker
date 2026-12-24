# Backend scripts

Maintenance and development scripts. None of them runs as part of the app or CI; run them from the repository root
with `node backend/scripts/<script>.js` unless noted. Scripts that write to a database act on the database the app
uses (`backend/config/database/expenses.db` locally, or `$CONFIG_DIR/database/expenses.db`), so stop the backend and
take a backup first.

| Script | What it does | Usage |
|--------|--------------|-------|
| `resetPassword.js` | Replaces a forgotten password with a temporary one and signs out every device. The app can keep running. | `docker exec expense-tracker node scripts/resetPassword.js`, or `cd backend && node scripts/resetPassword.js` |
| `seedTestData.js` | Fills a development database with sample expenses, income sources, fixed expenses and payment methods. | `node backend/scripts/seedTestData.js` |
| `cleanDatabase.js` | **Deletes every record** from every table, keeping the schema. Development only. | `node backend/scripts/cleanDatabase.js` |
| `cleanupOrphanedInvoices.js` | Removes invoice PDFs on disk that no expense refers to (see [Invoice Maintenance](../../docs/guides/MAINTENANCE_GUIDE_INVOICES.md)). | `node backend/scripts/cleanupOrphanedInvoices.js [--dry-run] [--backup]` |
| `initializeInvoiceStorage.js` | Creates the invoice directories with restricted permissions. The backend also calls it at startup (`database/db.js`), so it rarely needs running by hand. | `node backend/scripts/initializeInvoiceStorage.js` |
| `standardizePlaceNames.js` | Merges spelling variants of place names in older expenses using conservative rules, dry run unless `--commit`. The in-app tool is described in [Place Name Standardization](../../docs/features/PLACE_NAME_STANDARDIZATION.md). | `cd backend && npm run standardize:places -- --api-url http://localhost:2626 --db-path <path> [--commit]` |
| `notifiarr-poc.js` | Posts one sample of every Discord notification through Notifiarr, built with the app's own message builders, to check how they look. All values are made up; the key is never printed. | `NOTIFIARR_API_KEY=... NOTIFIARR_CHANNEL_ID=... node backend/scripts/notifiarr-poc.js` |

Schema changes are not made with scripts: they go in `backend/database/schema.js` and `backend/database/migrations.js`
(see [Database Migrations](../../docs/DATABASE_MIGRATIONS.md)).
