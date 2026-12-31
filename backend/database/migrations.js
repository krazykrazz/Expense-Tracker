const logger = require('../config/logger');
const { bucketFor } = require('../utils/plaidClassification');
const { UNLINK_ON_EXPENSE_DELETE_TRIGGER } = require('./schema');

/**
 * Minimal migration module (post-consolidation)
 *
 * All ~50 incremental migration functions have been replaced by the
 * declarative schema in `backend/database/schema.js`.  This module
 * retains only the utilities needed to track migration state and a
 * single `runMigrations` entry-point that marks the consolidated
 * schema as applied.
 *
 * @module database/migrations
 */

/**
 * Check if a migration has been applied
 * @param {object} db - SQLite database instance
 * @param {string} migrationName - Name of the migration to check
 * @returns {Promise<boolean>} True if the migration has been applied
 */
function checkMigrationApplied(db, migrationName) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT 1 FROM schema_migrations WHERE migration_name = ?',
      [migrationName],
      (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(!!row);
      }
    );
  });
}

/**
 * Mark a migration as applied
 * @param {object} db - SQLite database instance
 * @param {string} migrationName - Name of the migration to record
 * @returns {Promise<void>}
 */
function markMigrationApplied(db, migrationName) {
  return new Promise((resolve, reject) => {
    db.run(
      'INSERT OR IGNORE INTO schema_migrations (migration_name) VALUES (?)',
      [migrationName],
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      }
    );
  });
}

/**
 * Run a SQL statement against the database.
 * @param {object} db - SQLite database instance
 * @param {string} sql - SQL statement to execute
 * @param {Array} params - Query parameters
 * @returns {Promise<void>}
 */
function runSql(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

/**
 * Read rows from the database.
 * @param {object} db - SQLite database instance
 * @param {string} sql - SQL query
 * @param {Array} params - Query parameters
 * @returns {Promise<Array<object>>}
 */
function allSql(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

/**
 * Individual migration definitions.
 * Each entry has a unique name and an async apply function. `runMigrations` runs `apply` and records the name in one
 * transaction, so a migration that fails leaves nothing behind. A migration that must switch `PRAGMA foreign_keys`
 * (a no-op inside a transaction) sets `manageTransaction: true` and owns its own BEGIN/COMMIT, as the table-rebuild
 * migrations below do; its name is recorded after `apply` resolves.
 */
const MIGRATIONS = [
  {
    name: 'auth_infrastructure_v1',
    async apply(db) {
      await runSql(db, "INSERT OR IGNORE INTO users (username, password_hash) VALUES ('admin', '')");
      logger.info('Seeded default admin user');
    }
  },
  {
    name: 'dismissed_anomalies_nullable_expense_id_v1',
    async apply(db) {
      // Recreate dismissed_anomalies with nullable expense_id and composite unique constraint
      // to support category-level anomalies (e.g. Category_Spending_Spike) that have no expenseId.
      //
      // The old table may or may not have anomaly_type/action columns depending on whether
      // analytics_hub_revamp_v1 ran first. Detect existing columns and adapt the INSERT.
      await runSql(db, `CREATE TABLE IF NOT EXISTS dismissed_anomalies_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        expense_id INTEGER,
        anomaly_type TEXT,
        action TEXT DEFAULT 'dismiss' CHECK(action IN ('dismiss', 'mark_as_expected')),
        dismissed_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(expense_id, anomaly_type),
        FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
      )`);

      // Detect which columns exist in the old table
      const columns = await new Promise((resolve, reject) => {
        db.all('PRAGMA table_info(dismissed_anomalies)', (err, rows) => {
          if (err) reject(err);
          else resolve(rows.map(r => r.name));
        });
      });

      const hasAnomalyType = columns.includes('anomaly_type');
      const hasAction = columns.includes('action');

      const selectCols = [
        'id',
        'expense_id',
        hasAnomalyType ? 'anomaly_type' : "NULL AS anomaly_type",
        hasAction ? 'action' : "'dismiss' AS action",
        'dismissed_at'
      ].join(', ');

      await runSql(db, `INSERT OR IGNORE INTO dismissed_anomalies_new (id, expense_id, anomaly_type, action, dismissed_at)
        SELECT ${selectCols} FROM dismissed_anomalies`);
      await runSql(db, 'DROP TABLE dismissed_anomalies');
      await runSql(db, 'ALTER TABLE dismissed_anomalies_new RENAME TO dismissed_anomalies');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_dismissed_anomalies_expense_id ON dismissed_anomalies(expense_id)');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_dismissed_anomalies_anomaly_type ON dismissed_anomalies(anomaly_type)');
      logger.info('Migrated dismissed_anomalies to support nullable expense_id', {
        hadAnomalyType: hasAnomalyType,
        hadAction: hasAction
      });
    }
  },
  {
    name: 'performance_compound_indexes_v1',
    async apply(db) {
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_expenses_date_type ON expenses(date, type)');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_expenses_date_method ON expenses(date, method)');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_expenses_week ON expenses(week)');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_expenses_place_type ON expenses(place, type)');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_expenses_date_place ON expenses(date, place)');
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_activity_logs_timestamp ON activity_logs(timestamp)');
      logger.info('Performance compound indexes created');
    }
  },
  {
    name: 'analytics_hub_revamp_v1',
    async apply(db) {
      // Add columns to dismissed_anomalies (idempotent — columns may already exist from schema.js on fresh DBs)
      try {
        await runSql(db, "ALTER TABLE dismissed_anomalies ADD COLUMN anomaly_type TEXT");
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
      try {
        await runSql(db, "ALTER TABLE dismissed_anomalies ADD COLUMN action TEXT DEFAULT 'dismiss'");
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }

      // Create anomaly_suppression_rules table
      await runSql(db, `CREATE TABLE IF NOT EXISTS anomaly_suppression_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rule_type TEXT NOT NULL CHECK(rule_type IN ('merchant_amount', 'merchant_category', 'specific_date')),
        merchant_name TEXT,
        category TEXT,
        amount_min REAL,
        amount_max REAL,
        specific_date TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )`);

      // Create indexes
      await runSql(db, "CREATE INDEX IF NOT EXISTS idx_suppression_rules_type ON anomaly_suppression_rules(rule_type)");
      await runSql(db, "CREATE INDEX IF NOT EXISTS idx_suppression_rules_merchant ON anomaly_suppression_rules(merchant_name)");

      logger.info('Analytics hub revamp migration applied');
    }
  },
  {
    // Fixed expenses only stored the payment method's display name; link them by id (as expenses are)
    // so renaming a payment method no longer orphans them. Also corrects ids left stale by edits (the
    // update query never touched payment_method_id): the name is what the user chose and what the UI shows.
    // Legacy names ('Fixed') match no payment method and stay as they are.
    name: 'fixed_expenses_payment_method_id_backfill_v1',
    async apply(db) {
      await runSql(db, `
        UPDATE fixed_expenses
        SET payment_method_id = (SELECT pm.id FROM payment_methods pm WHERE pm.display_name = fixed_expenses.payment_type)
        WHERE payment_type IN (SELECT display_name FROM payment_methods)
          AND (payment_method_id IS NULL
               OR payment_method_id <> (SELECT pm.id FROM payment_methods pm WHERE pm.display_name = fixed_expenses.payment_type))
      `);
      logger.info('Backfilled fixed_expenses.payment_method_id from payment_type');
    }
  },
  {
    // Pending bank transactions: staged (and addable as expenses) before they settle. On settlement Plaid
    // sends the posted transaction with pending_transaction_id; the row is updated in place so links survive.
    // removed_at marks a linked pending charge the bank dropped (cancelled hold) for review.
    name: 'plaid_transactions_pending_v1',
    async apply(db) {
      for (const column of [
        'pending INTEGER NOT NULL DEFAULT 0',
        'pending_transaction_id TEXT',
        'removed_at TEXT'
      ]) {
        try {
          await runSql(db, `ALTER TABLE plaid_transactions ADD COLUMN ${column}`);
        } catch (err) {
          if (!err.message.includes('duplicate column name')) throw err;
        }
      }
      logger.info('Added pending columns to plaid_transactions');
    }
  },
  {
    // Account balances as received on every sync (card balance check). Plaid sends them with every
    // /transactions/sync page; they were discarded before.
    name: 'plaid_account_balances_v1',
    async apply(db) {
      for (const column of [
        'current_balance REAL',
        'available_balance REAL',
        'credit_limit REAL',
        'balance_currency TEXT',
        'balance_as_of TEXT'
      ]) {
        try {
          await runSql(db, `ALTER TABLE plaid_accounts ADD COLUMN ${column}`);
        } catch (err) {
          if (!err.message.includes('duplicate column name')) throw err;
        }
      }
      logger.info('Added balance columns to plaid_accounts');
    }
  },
  {
    // Data freshness per bank, from Plaid (/item/get, /institutions/get_by_id): when Plaid last fetched from
    // the bank, and Plaid's status for the institution. A bank with no new data for hours shows as stale.
    name: 'plaid_item_freshness_v1',
    async apply(db) {
      for (const column of [
        'bank_updated_at TEXT',
        'bank_update_failed_at TEXT',
        'institution_status TEXT',
        'institution_status_since TEXT'
      ]) {
        try {
          await runSql(db, `ALTER TABLE plaid_items ADD COLUMN ${column}`);
        } catch (err) {
          if (!err.message.includes('duplicate column name')) throw err;
        }
      }
      logger.info('Added data freshness columns to plaid_items');
    }
  },
  {
    // Plaid's personal finance category (primary, detailed, confidence level) for each staged transaction,
    // used to recognise credit card payments. Rows staged before this stay NULL.
    name: 'plaid_transactions_pfc_v1',
    async apply(db) {
      for (const column of ['pfc_primary TEXT', 'pfc_detailed TEXT', 'pfc_confidence TEXT']) {
        try {
          await runSql(db, `ALTER TABLE plaid_transactions ADD COLUMN ${column}`);
        } catch (err) {
          if (!err.message.includes('duplicate column name')) throw err;
        }
      }
      logger.info('Added personal finance category columns to plaid_transactions');
    }
  },
  {
    // Distinguish user-entered balance snapshots (authoritative anchors) from ones the mortgage
    // balance engine generated after a payment. Existing mortgage snapshots written in the same
    // second as a payment in that month were generated, so they are marked 'auto'.
    name: 'loan_balances_source_v1',
    async apply(db) {
      try {
        await runSql(db, "ALTER TABLE loan_balances ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual', 'auto'))");
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
      await runSql(db, `
        UPDATE loan_balances SET source = 'auto'
        WHERE loan_id IN (SELECT id FROM loans WHERE loan_type = 'mortgage')
          AND EXISTS (
            SELECT 1 FROM loan_payments lp
            WHERE lp.loan_id = loan_balances.loan_id
              AND CAST(substr(lp.payment_date, 1, 4) AS INTEGER) = loan_balances.year
              AND CAST(substr(lp.payment_date, 6, 2) AS INTEGER) = loan_balances.month
              AND (loan_balances.created_at IN (lp.created_at, lp.updated_at)
                OR loan_balances.updated_at IN (lp.created_at, lp.updated_at))
          )
      `);
      logger.info('Added source column to loan_balances');
    }
  },
  {
    // The configured-payment table was only reachable from an unused UI; the linked fixed
    // expense is the mortgage's payment amount.
    name: 'drop_mortgage_payments_v1',
    async apply(db) {
      await runSql(db, 'DROP INDEX IF EXISTS idx_mortgage_payments_loan_id');
      await runSql(db, 'DROP INDEX IF EXISTS idx_mortgage_payments_loan_effective_date');
      await runSql(db, 'DROP TABLE IF EXISTS mortgage_payments');
      logger.info('Dropped mortgage_payments table');
    }
  },
  {
    // What a claim marked Paid by hand had been reimbursed outside the bank, decided when its first deposit is
    // applied (0 when that deposit is the insurer's payout). NULL on older links: derived from the snapshot.
    name: 'plaid_insurance_links_outside_bank_v1',
    async apply(db) {
      try {
        await runSql(db, 'ALTER TABLE plaid_insurance_links ADD COLUMN outside_bank REAL');
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
    }
  },
  {
    // Spec 2.1 + 3.1: keep the other fields Plaid sends for each staged transaction, and the Inbox tab of each
    // row (To review = 'spending', Not expenses = 'not_expense'; bucket_overridden = moved by hand). Rows already
    // staged with a category (to review or ignored) are classified here; rows without one stay in To review.
    name: 'plaid_capture_v1',
    async apply(db) {
      for (const column of [
        'merchant_entity_id TEXT',
        'logo_url TEXT',
        'website TEXT',
        'original_description TEXT',
        'payment_channel TEXT',
        "review_bucket TEXT NOT NULL DEFAULT 'spending' CHECK(review_bucket IN ('spending', 'not_expense'))",
        'bucket_overridden INTEGER NOT NULL DEFAULT 0'
      ]) {
        try {
          await runSql(db, `ALTER TABLE plaid_transactions ADD COLUMN ${column}`);
        } catch (err) {
          if (!err.message.includes('duplicate column name')) throw err;
        }
      }
      await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_plaid_transactions_merchant_entity ON plaid_transactions(merchant_entity_id)');

      const rows = await allSql(db, `
        SELECT pt.id, pt.amount, pt.name, pt.merchant_name AS merchantName, pt.pfc_primary AS pfcPrimary,
               pt.pfc_detailed AS pfcDetailed, pt.review_bucket AS bucket, pm.type AS paymentMethodType
        FROM plaid_transactions pt
        LEFT JOIN plaid_accounts pa ON pa.id = pt.plaid_account_id
        LEFT JOIN payment_methods pm ON pm.id = pa.payment_method_id
        WHERE pt.pfc_primary IS NOT NULL AND pt.status IN ('new', 'ignored') AND pt.bucket_overridden = 0
      `);
      let notExpenses = 0;
      for (const row of rows) {
        const bucket = bucketFor({ ...row, isCard: row.paymentMethodType === 'credit_card' });
        if (bucket === 'not_expense') notExpenses++;
        if (bucket !== row.bucket) await runSql(db, 'UPDATE plaid_transactions SET review_bucket = ? WHERE id = ?', [bucket, row.id]);
      }
      logger.info('Added capture and review bucket columns to plaid_transactions', { classified: rows.length, notExpenses });
    }
  },
  {
    // Spec 4.1a: a bank account of type investment can be linked to an investment (RRSP, TFSA) so its balance shows
    // next to it. At most one target per account (payment method or investment); deleting the investment unlinks it.
    name: 'plaid_accounts_investment_v1',
    async apply(db) {
      try {
        await runSql(db, 'ALTER TABLE plaid_accounts ADD COLUMN investment_id INTEGER REFERENCES investments(id) ON DELETE SET NULL');
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
    }
  },
  {
    // Spec 3.9: a bank charge split across several expenses keeps the row linked while it has other parts, so the
    // trigger that returned the row to the Inbox when its (primary) expense was deleted is replaced. The table
    // plaid_split_links and the exclusivity triggers come from schema.js.
    name: 'plaid_transactions_split_links_v1',
    async apply(db) {
      await runSql(db, 'DROP TRIGGER IF EXISTS plaid_transactions_unlink_on_expense_delete');
      await runSql(db, UNLINK_ON_EXPENSE_DELETE_TRIGGER);
    }
  },
  {
    // Spec 3.5: a fixed expense linked to a loan, confirmed by a bank payment, can name the loan payment that
    // payment is (`loan_payment_id`, cleared when the payment is deleted). Confirmations made before this are
    // matched to their loan payment when the fixed expense's month holds exactly one payment of that loan that no
    // other confirmation claims; anything less certain stays unlinked.
    name: 'plaid_fixed_expense_links_loan_payment_v1',
    async apply(db) {
      try {
        await runSql(db, 'ALTER TABLE plaid_fixed_expense_links ADD COLUMN loan_payment_id INTEGER REFERENCES loan_payments(id) ON DELETE SET NULL');
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
      await runSql(db, 'CREATE UNIQUE INDEX IF NOT EXISTS idx_plaid_fixed_expense_links_loan_payment ON plaid_fixed_expense_links(loan_payment_id) WHERE loan_payment_id IS NOT NULL');

      const links = await allSql(
        db,
        `SELECT l.id, fe.linked_loan_id AS loanId, fe.year, fe.month
         FROM plaid_fixed_expense_links l
         JOIN fixed_expenses fe ON fe.id = l.fixed_expense_id
         WHERE l.loan_payment_id IS NULL AND fe.linked_loan_id IS NOT NULL
         ORDER BY l.id`
      );
      let linked = 0;
      for (const link of links) {
        const prefix = `${link.year}-${String(link.month).padStart(2, '0')}-%`;
        const payments = await allSql(
          db,
          `SELECT p.id FROM loan_payments p
           WHERE p.loan_id = ? AND p.payment_date LIKE ?
             AND NOT EXISTS (SELECT 1 FROM plaid_fixed_expense_links o WHERE o.loan_payment_id = p.id)`,
          [link.loanId, prefix]
        );
        if (payments.length !== 1) continue;
        await runSql(db, 'UPDATE plaid_fixed_expense_links SET loan_payment_id = ? WHERE id = ?', [payments[0].id, link.id]);
        linked += 1;
      }
      logger.info('Added loan_payment_id to plaid_fixed_expense_links', { linked, candidates: links.length });
    }
  },
  {
    // Spec 4.1b: where a month's investment value came from. 'bank' rows are written from a linked bank account's
    // balance and kept up to date until the month ends; anything entered or edited by hand is 'manual' and the bank
    // never overwrites it. Every existing row was entered by hand.
    name: 'investment_values_source_v1',
    async apply(db) {
      try {
        await runSql(db, "ALTER TABLE investment_values ADD COLUMN source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual', 'bank'))");
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
    }
  },
  {
    // Spec 2.9: plaid_accounts may stand in for a payment method imported from bank files only (source 'file'): no
    // Plaid item, so plaid_item_id becomes nullable, which SQLite only allows by rebuilding the table. Staged rows
    // keep pointing at their account (foreign keys are off while the table is swapped, so nothing is nulled).
    name: 'plaid_accounts_file_source_v1',
    manageTransaction: true,
    async apply(db) {
      const columns = (await allSql(db, 'PRAGMA table_info(plaid_accounts)')).map(column => column.name);
      if (columns.length === 0 || columns.includes('source')) return;

      await runSql(db, 'PRAGMA foreign_keys = OFF');
      try {
        await runSql(db, 'BEGIN TRANSACTION');
        try {
          await runSql(db, `CREATE TABLE plaid_accounts_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            plaid_item_id INTEGER,
            account_id TEXT NOT NULL UNIQUE,
            name TEXT,
            mask TEXT,
            type TEXT,
            subtype TEXT,
            payment_method_id INTEGER,
            current_balance REAL,
            available_balance REAL,
            credit_limit REAL,
            balance_currency TEXT,
            balance_as_of TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            investment_id INTEGER,
            source TEXT NOT NULL DEFAULT 'plaid' CHECK(source IN ('plaid', 'file')),
            CHECK(source = 'file' OR plaid_item_id IS NOT NULL),
            FOREIGN KEY (plaid_item_id) REFERENCES plaid_items(id) ON DELETE CASCADE,
            FOREIGN KEY (payment_method_id) REFERENCES payment_methods(id) ON DELETE SET NULL,
            FOREIGN KEY (investment_id) REFERENCES investments(id) ON DELETE SET NULL
          )`);
          await runSql(db, `INSERT INTO plaid_accounts_new
            (id, plaid_item_id, account_id, name, mask, type, subtype, payment_method_id, current_balance, available_balance,
             credit_limit, balance_currency, balance_as_of, created_at, updated_at, investment_id)
            SELECT id, plaid_item_id, account_id, name, mask, type, subtype, payment_method_id, current_balance, available_balance,
             credit_limit, balance_currency, balance_as_of, created_at, updated_at, investment_id
            FROM plaid_accounts`);
          await runSql(db, 'DROP TABLE plaid_accounts');
          await runSql(db, 'ALTER TABLE plaid_accounts_new RENAME TO plaid_accounts');
          await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_plaid_accounts_item ON plaid_accounts(plaid_item_id)');
          await runSql(db, `CREATE TRIGGER IF NOT EXISTS update_plaid_accounts_timestamp
            AFTER UPDATE ON plaid_accounts
            BEGIN
              UPDATE plaid_accounts SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
            END`);
          await runSql(db, 'COMMIT');
        } catch (err) {
          await runSql(db, 'ROLLBACK').catch(() => {});
          throw err;
        }
      } finally {
        await runSql(db, 'PRAGMA foreign_keys = ON');
      }
    }
  },
  {
    // Spec 4.1c (Q13): RESP joins TFSA and RRSP as an investment type. SQLite can't alter a CHECK, so the table is
    // rebuilt. Foreign keys are off while it is swapped: otherwise dropping it would delete every investment_values
    // row (CASCADE) and unlink every budget allocation and bank account (SET NULL).
    name: 'investments_resp_type_v1',
    manageTransaction: true,
    async apply(db) {
      const [table] = await allSql(db, "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'investments'");
      if (!table || table.sql.includes("'RESP'")) return;

      await runSql(db, 'PRAGMA foreign_keys = OFF');
      try {
        await runSql(db, 'BEGIN TRANSACTION');
        try {
          await runSql(db, `CREATE TABLE investments_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK(type IN ('TFSA', 'RRSP', 'RESP')),
            initial_value REAL NOT NULL CHECK(initial_value >= 0),
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
          )`);
          await runSql(db, `INSERT INTO investments_new (id, name, type, initial_value, created_at, updated_at)
            SELECT id, name, type, initial_value, created_at, updated_at FROM investments`);
          await runSql(db, 'DROP TABLE investments');
          await runSql(db, 'ALTER TABLE investments_new RENAME TO investments');
          await runSql(db, 'CREATE INDEX IF NOT EXISTS idx_investments_type ON investments(type)');
          await runSql(db, 'COMMIT');
        } catch (err) {
          await runSql(db, 'ROLLBACK').catch(() => {});
          throw err;
        }
      } finally {
        await runSql(db, 'PRAGMA foreign_keys = ON');
      }
    }
  },
  {
    // Broadcasts are no longer written to the activity log; the rows already there only crowd real events out of the
    // retention window (default 1000 events)
    name: 'purge_sync_broadcast_logs_v1',
    async apply(db) {
      await runSql(db, "DELETE FROM activity_logs WHERE event_type = 'sync_broadcast'");
    }
  },
  {
    // A deposit account with no payment method (a savings account) can show its balance on the Financial Overview and
    // count toward net worth, without importing anything from it
    name: 'plaid_accounts_show_balance_v1',
    async apply(db) {
      try {
        await runSql(db, 'ALTER TABLE plaid_accounts ADD COLUMN show_balance INTEGER NOT NULL DEFAULT 0 CHECK(show_balance IN (0, 1))');
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
    }
  },
  {
    // Preserve the exact decimal balance when a user confirms a generated mortgage snapshot as a manual anchor.
    name: 'loan_balances_exact_remaining_balance_v1',
    async apply(db) {
      try {
        await runSql(db, 'ALTER TABLE loan_balances ADD COLUMN exact_remaining_balance TEXT');
      } catch (err) {
        if (!err.message.includes('duplicate column name')) throw err;
      }
    }
  }
];

/**
 * Run all pending migrations.
 *
 * After the schema consolidation every table is created declaratively
 * by `schema.js`.  This function records the `consolidated_schema_v1`
 * marker and then runs any incremental migrations that haven't been
 * applied yet.
 *
 * @param {object} db - SQLite database instance
 * @param {Array<{name: string, apply: Function, manageTransaction?: boolean}>} [migrations] - Defaults to MIGRATIONS
 * @returns {Promise<void>}
 */
async function runMigrations(db, migrations = MIGRATIONS) {
  const CONSOLIDATED_NAME = 'consolidated_schema_v1';

  const isConsolidatedApplied = await checkMigrationApplied(db, CONSOLIDATED_NAME);
  if (!isConsolidatedApplied) {
    await markMigrationApplied(db, CONSOLIDATED_NAME);
    logger.info('Marked consolidated_schema_v1 as applied');
  }

  // Run incremental migrations
  for (const migration of migrations) {
    const applied = await checkMigrationApplied(db, migration.name);
    if (applied) continue;

    logger.info(`Running migration: ${migration.name}`);
    if (migration.manageTransaction) {
      await migration.apply(db);
      await markMigrationApplied(db, migration.name);
    } else {
      await applyInTransaction(db, migration);
    }
    logger.info(`Migration ${migration.name} applied`);
  }
}

/** Apply a migration and record it in one transaction: a failure rolls both back. */
async function applyInTransaction(db, migration) {
  await runSql(db, 'BEGIN TRANSACTION');
  try {
    await migration.apply(db);
    await markMigrationApplied(db, migration.name);
    await runSql(db, 'COMMIT');
  } catch (err) {
    await runSql(db, 'ROLLBACK').catch(() => {});
    throw err;
  }
}

module.exports = {
  runMigrations,
  checkMigrationApplied,
  markMigrationApplied
};
