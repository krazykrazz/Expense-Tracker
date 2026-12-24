const { AsyncLocalStorage } = require('async_hooks');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const { getDatabasePath, getConfigDir, ensureDirectories } = require('../config/paths');
const logger = require('../config/logger');
const { initializeInvoiceStorage } = require('../scripts/initializeInvoiceStorage');
const { ALL_STATEMENTS, FRESH_SCHEMA_STATEMENTS } = require('./schema');

const transactionQueues = new WeakMap();
const transactionContext = new AsyncLocalStorage();
/** Keep the queue's existing wait bound without letting timed-out callers overtake active work. */
const TRANSACTION_WAIT_MS = 30000;

// Database file path - use dynamic path from config
const DB_PATH = getDatabasePath();
const OLD_DB_PATH = path.join(__dirname, 'expenses.db');

/**
 * Automatically migrate database from old location to new /config structure
 * Only runs if old database exists and new location doesn't have a database
 */
async function migrateOldDatabase() {
  const oldExists = fs.existsSync(OLD_DB_PATH);
  const newExists = fs.existsSync(DB_PATH);
  
  // Only migrate if old exists and new doesn't (or is empty/small)
  if (oldExists && (!newExists || fs.statSync(DB_PATH).size < 100000)) {
    try {
      const oldStats = fs.statSync(OLD_DB_PATH);
      logger.info('Migrating database from old location...', {
        oldPath: OLD_DB_PATH,
        newPath: DB_PATH,
        size: oldStats.size
      });
      
      await fs.promises.copyFile(OLD_DB_PATH, DB_PATH);
      
      const newStats = fs.statSync(DB_PATH);
      if (oldStats.size === newStats.size) {
        logger.info('Database migration successful');
      } else {
        logger.warn('Database copy size mismatch', {
          oldSize: oldStats.size,
          newSize: newStats.size
        });
      }
    } catch (error) {
      logger.error('Error migrating database:', error);
      // Don't throw - allow initialization to continue
    }
  }
}

/**
 * Settings every production connection gets, in one awaited place (they used to be split between two open paths and a
 * fire-and-forget statement in server.js):
 * - foreign_keys: enforce references (failing to set it is fatal)
 * - busy_timeout: wait up to 5 s for a lock held by another connection (a restore or checkpoint) instead of failing
 *   with SQLITE_BUSY at once
 * - journal_mode = WAL: readers do not block the writer. The mode is stored in the file, so it also survives
 *   reopening; a filesystem that cannot support it (some network shares) keeps the default mode, with a warning
 * @param {sqlite3.Database} db
 * @returns {Promise<void>}
 */
async function applyConnectionPragmas(db) {
  const run = (sql) => new Promise((resolve, reject) => {
    db.run(sql, (err) => (err ? reject(err) : resolve()));
  });

  try {
    await run('PRAGMA foreign_keys = ON');
  } catch (err) {
    logger.error('Error enabling foreign keys:', err);
    throw err;
  }
  await run('PRAGMA busy_timeout = 5000');
  try {
    await run('PRAGMA journal_mode = WAL');
  } catch (err) {
    logger.warn('Could not enable WAL mode:', err.message);
  }
}

/**
 * Hand the connection opened by initializeDatabase() to the process-wide singleton, or release it when a
 * singleton already exists (or is opening). Without this every call leaked a handle: the server kept its own
 * forever and each backup restore (which re-runs initializeDatabase) added another that closeDatabase() could
 * never reach.
 * @param {sqlite3.Database} db
 * @returns {Promise<sqlite3.Database>} the connection callers should use
 */
async function adoptAsSingleton(db) {
  if (dbInstance || dbPromise) {
    await new Promise((resolve) => {
      db.close((closeErr) => {
        if (closeErr) {
          logger.warn('Error closing initialization connection:', closeErr.message);
        }
        resolve();
      });
    });
    return dbInstance || dbPromise;
  }
  dbInstance = db;
  return db;
}

// Create and initialize database. Resolves to the process-wide connection (see adoptAsSingleton).
function initializeDatabase() {
  return new Promise(async (resolve, reject) => {
    try {
      // Ensure /config directory structure exists before initializing database
      await ensureDirectories();
      
      // Initialize invoice storage infrastructure
      try {
        await initializeInvoiceStorage();
        logger.info('Invoice storage initialized successfully');
      } catch (invoiceError) {
        logger.warn('Invoice storage initialization failed (non-critical):', invoiceError);
      }
      
      // Auto-migrate old database if it exists and new location is empty
      await migrateOldDatabase();
    } catch (err) {
      logger.error('Error creating config directories:', err);
      reject(err);
      return;
    }

    const db = new sqlite3.Database(DB_PATH, (err) => {
      if (err) {
        logger.error('Error opening database:', err);
        reject(err);
        return;
      }
      logger.info('Connected to SQLite database', { path: DB_PATH });
      
      applyConnectionPragmas(db).then(() => {
        // Execute all schema statements sequentially
        let i = 0;
        const executeNext = () => {
          if (i >= ALL_STATEMENTS.length) {
            logger.info('All schema statements executed successfully');
            applyPendingMigrations(db)
              .then(() => adoptAsSingleton(db))
              .then(resolve)
              .catch(reject);
            return;
          }
          db.run(ALL_STATEMENTS[i], (err) => {
            if (err) {
              logger.error('Error executing schema statement:', err);
              closeFailedConnection(db).then(() => reject(err));
              return;
            }
            i++;
            executeNext();
          });
        };
        executeNext();
      }).catch((err) => closeFailedConnection(db).then(() => reject(err)));
    });
  });
}

/**
 * Close a connection whose initialization failed. Left open, it would keep its WAL while a failed restore puts the
 * previous database file back, and corrupt it.
 */
function closeFailedConnection(db) {
  return new Promise((resolve) => {
    db.close((closeError) => {
      if (closeError) {
        logger.error('Failed to close database after an initialization error:', closeError);
      }
      resolve();
    });
  });
}

async function applyPendingMigrations(db) {
  const { runMigrations } = require('./migrations');

  try {
    await runMigrations(db);
  } catch (error) {
    logger.error('Migration error:', error);
    await closeFailedConnection(db);
    throw error;
  }
}

// Get database connection
// In test mode (NODE_ENV=test), returns the in-memory test database
// Unless SKIP_TEST_DB is set, which forces use of the production database
function getDatabase() {
  const nodeEnv = process.env.NODE_ENV;
  const skipTestDb = process.env.SKIP_TEST_DB;
  
  // If running tests and SKIP_TEST_DB is not set, use the in-memory test database
  // Use trim() to handle any whitespace issues from Windows cmd
  if (nodeEnv && nodeEnv.trim() === 'test' && skipTestDb !== 'true') {
    return getTestDatabase();
  }

  // Memoised so the process holds ONE connection. Previously every call opened a
  // new handle that was never closed, which meant closeDatabase() could not
  // release the file before a backup restore overwrote it.
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = openProductionDatabase()
    .then((db) => {
      dbInstance = db;
      dbPromise = null;
      return db;
    })
    .catch((err) => {
      dbPromise = null;
      throw err;
    });

  return dbPromise;
}

function openProductionDatabase() {
  return new Promise((resolve, reject) => {
    // Use dynamic path from config (supports /config directory)
    const db = new sqlite3.Database(DB_PATH, (err) => {
      if (err) {
        logger.error('Error connecting to database:', err);
        reject(err);
        return;
      }
      
      applyConnectionPragmas(db).then(() => resolve(db), reject);
    });
  });
}

/**
 * Get the test database path for the current worker.
 * Each Jest worker gets its own isolated database file to enable parallel execution.
 * Falls back to a default path when JEST_WORKER_ID is not set.
 */
function getTestDbPath() {
  const workerId = process.env.JEST_WORKER_ID || '1';
  return path.join(getConfigDir(), 'database', `test-expenses-worker-${workerId}.db`);
}

/**
 * Create a SQLite database for testing.
 * Uses the consolidated schema module for all table, index, trigger,
 * and seed statements — same source as production.
 */
function createTestDatabase() {
  return new Promise((resolve, reject) => {
    const testDbPath = getTestDbPath();
    
    // Only remove existing test database if we don't have an active connection
    if (!testDbInstance && fs.existsSync(testDbPath)) {
      try {
        fs.unlinkSync(testDbPath);
      } catch (err) {
        logger.debug('Could not delete test database file:', err.message);
      }
    }
    
    const db = new sqlite3.Database(testDbPath, (err) => {
      if (err) {
        reject(err);
        return;
      }
      
      // Enable foreign keys
      db.run('PRAGMA foreign_keys = ON', (err) => {
        if (err) {
          reject(err);
          return;
        }
        
        // Execute all schema statements sequentially
        let i = 0;
        const executeNext = () => {
          if (i >= FRESH_SCHEMA_STATEMENTS.length) {
            resolve(db);
            return;
          }
          db.run(FRESH_SCHEMA_STATEMENTS[i], (err) => {
            if (err) {
              reject(err);
              return;
            }
            i++;
            executeNext();
          });
        };
        executeNext();
      });
    });
  });
}

// Singleton for test database (reused across test files)
let testDbInstance = null;
let testDbPromise = null;

// Single production connection for this process. Must be released before any
// code overwrites the database file (backup restore) — see closeDatabase().
let dbInstance = null;
let dbPromise = null;

/**
 * Get or create the test database instance
 * Uses a singleton pattern per worker so all tests in the same worker share the same database
 * Returns a Promise that resolves to the database instance
 */
async function getTestDatabase() {
  const testDbPath = getTestDbPath();
  
  // If we have an instance but the file was deleted, recreate it
  if (testDbInstance && !fs.existsSync(testDbPath)) {
    logger.debug('Test database file was deleted, recreating...');
    testDbInstance = null;
    testDbPromise = null;
  }
  
  // If we already have an instance, return it
  if (testDbInstance) {
    return testDbInstance;
  }
  
  // If creation is in progress, wait for it
  if (testDbPromise) {
    return testDbPromise;
  }
  
  // Create new instance
  testDbPromise = createTestDatabase().then(db => {
    testDbInstance = db;
    testDbPromise = null;
    return db;
  });
  
  return testDbPromise;
}

/**
 * Reset the test database (clear all data but keep schema)
 * This clears all data from tables but preserves the schema
 */
async function resetTestDatabase() {
  const db = await getTestDatabase();
  
  const tables = [
    'plaid_fixed_expense_links',
    'plaid_income_links',
    'plaid_card_payment_links',
    'plaid_insurance_links',
    'plaid_reimbursement_links',
    'plaid_split_links',
    'plaid_contribution_links',
    'plaid_loan_balance_links',
    'plaid_transactions',
    'plaid_accounts',
    'plaid_items',
    'credit_card_statements',
    'credit_card_payments',
    'credit_card_billing_cycles',
    'expense_invoices',
    'expense_people',
    'expenses',
    'people',
    'fixed_expenses',
    'income_sources',
    'budgets',
    'budget_allocations',
    'loan_payments',
    'loan_balances',
    'loans',
    'investment_contributions',
    'investment_values',
    'investments',
    'place_names',
    'reminders',
    'dismissed_anomalies',
    'monthly_gross',
    'payment_methods',
    'activity_logs',
    'settings',
    'schema_migrations'
  ];
  
  // Use serialize to ensure operations complete in order
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // Disable foreign keys temporarily for clean deletion
      db.run('PRAGMA foreign_keys = OFF');
      
      for (const table of tables) {
        db.run(`DELETE FROM ${table}`, (err) => {
          if (err && !err.message.includes('no such table')) {
            logger.debug(`Error clearing table ${table}:`, err.message);
          }
        });
      }
      
      // Reset auto-increment sequences
      db.run('DELETE FROM sqlite_sequence', (err) => {
        // Ignore errors - table might not exist
      });
      
      // Re-enable foreign keys
      db.run('PRAGMA foreign_keys = ON', (err) => {
        if (err) {
          reject(err);
        } else {
          resolve(db);
        }
      });
    });
  });
}

/**
 * Close the test database connection and clear the singleton
 * Also removes the per-worker database file to avoid stale files
 */
async function closeTestDatabase() {
  const db = testDbInstance;

  // sqlite3's close() is asynchronous. The file must not be unlinked until it
  // resolves, or in-flight writes can land on a same-named database that the
  // next test file has already recreated (SQLITE_READONLY / CANTOPEN /
  // "no such table" under parallel workers).
  if (db) {
    await new Promise((resolve) => {
      try {
        db.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  testDbInstance = null;
  testDbPromise = null;

  // Clean up the per-worker database file, plus its WAL and SHM sidecars
  const testDbPath = getTestDbPath();
  for (const file of [testDbPath, `${testDbPath}-wal`, `${testDbPath}-shm`]) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Promisified database run helper used by transaction primitives.
 * @param {sqlite3.Database} db
 * @param {string} sql
 * @returns {Promise<void>}
 */
function runDbCommand(db, sql) {
  return new Promise((resolve, reject) => {
    db.run(sql, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

/**
 * Begin a transaction on an existing database connection.
 * Uses IMMEDIATE to acquire a write lock up front and fail fast under contention.
 * @param {sqlite3.Database} db
 */
async function beginTransaction(db) {
  await runDbCommand(db, 'BEGIN IMMEDIATE TRANSACTION');
}

/**
 * Commit an open transaction.
 * @param {sqlite3.Database} db
 */
async function commitTransaction(db) {
  await runDbCommand(db, 'COMMIT');
}

/**
 * Roll back an open transaction.
 * @param {sqlite3.Database} db
 */
async function rollbackTransaction(db) {
  await runDbCommand(db, 'ROLLBACK');
}

/**
 * Execute a callback in a serialized transaction on the given connection.
 * Nested calls on that connection join the active transaction and receive the same handle.
 * Rolls back on callback or commit errors, then rethrows the original error.
 * @template T
 * @param {sqlite3.Database} db
 * @param {(db: sqlite3.Database) => Promise<T>} operation
 * @returns {Promise<T>}
 */
function withTransaction(db, operation) {
  const context = findActiveTransactionContext(db);
  if (context) return joinTransaction(context, operation);

  const previous = transactionQueues.get(db) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  transactionQueues.set(db, current);

  return runQueuedTransaction(db, operation, previous, current, release, transactionContext.getStore());
}

/**
 * Run a transaction against the process-wide database connection, joining the active
 * transaction context before any asynchronous connection lookup can let it finish.
 * @param {(db: sqlite3.Database) => Promise<T>} operation
 * @param {() => Promise<sqlite3.Database>} databaseProvider
 * @returns {Promise<T>}
 */
function withSharedDatabaseTransaction(operation, databaseProvider = getDatabase) {
  const context = findActiveTransactionContext();
  if (context) {
    return joinTransaction(context, async (db) => {
      if (await databaseProvider() !== db) {
        throw new Error('The active transaction uses a different database connection.');
      }
      return operation(db);
    });
  }
  return databaseProvider().then((db) => withTransaction(db, operation));
}

function findActiveTransactionContext(db) {
  for (let context = transactionContext.getStore(); context; context = context.parent) {
    if (context.active && (db === undefined || context.db === db)) {
      return context;
    }
  }
  return null;
}

async function runQueuedTransaction(db, operation, previous, current, release, parent) {
  let acquiredTurn = false;
  try {
    await waitForTransactionTurn(previous);
    acquiredTurn = true;
    await beginTransaction(db);

    const context = {
      db,
      active: true,
      parent,
      pending: new Set(),
      failure: null
    };
    try {
      let result;
      let callbackError;
      let callbackFailed = false;
      try {
        result = await transactionContext.run(context, () => operation(db));
      } catch (error) {
        callbackError = error;
        callbackFailed = true;
      }

      await waitForJoinedTransactions(context);
      if (context.failure) {
        throw context.failure.error;
      }
      if (callbackFailed) {
        throw callbackError;
      }

      await commitTransaction(db);
      return result;
    } catch (error) {
      try {
        await rollbackTransaction(db);
      } catch (rollbackError) {
        logger.error('Transaction rollback failed:', rollbackError);
      }
      throw error;
    } finally {
      context.active = false;
    }
  } finally {
    const releaseTurn = () => {
      release();
      if (transactionQueues.get(db) === current) {
        transactionQueues.delete(db);
      }
    };
    if (acquiredTurn) {
      releaseTurn();
    } else {
      previous.then(releaseTurn);
    }
  }
}

async function waitForTransactionTurn(previous) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The database is busy with another transaction. Try again.')), TRANSACTION_WAIT_MS);
  });
  try {
    await Promise.race([previous, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function joinTransaction(context, operation) {
  const result = Promise.resolve().then(() => operation(context.db));
  // Detached nested calls still fail the outer transaction through context.failure.
  result.catch(() => {});
  let joined;
  joined = result.then(
    () => context.pending.delete(joined),
    (error) => {
      context.failure ??= { error };
      context.pending.delete(joined);
    }
  );
  context.pending.add(joined);
  return result;
}

async function waitForJoinedTransactions(context) {
  while (context.pending.size > 0) {
    await Promise.all([...context.pending]);
  }
}

/**
 * Force recreation of the test database
 * Useful when the database gets corrupted
 */
async function recreateTestDatabase() {
  await closeTestDatabase();
  return getTestDatabase();
}

/**
 * Close the production database connection after checkpointing the WAL.
 * This flushes all WAL contents into the main DB file and releases file locks,
 * which is critical before overwriting the DB file during backup restore.
 * Without this, stale WAL data can replay on the next connection and undo the restore.
 *
 * Clears the singleton, so the next getDatabase() opens a fresh connection
 * against whatever file is on disk by then.
 */
function closeDatabase() {
  const live = dbInstance;
  dbInstance = null;
  dbPromise = null;

  if (live) {
    return new Promise((resolve) => {
      live.run('PRAGMA wal_checkpoint(TRUNCATE)', (checkpointErr) => {
        if (checkpointErr) {
          logger.warn('WAL checkpoint failed during closeDatabase:', checkpointErr.message);
        }
        live.close((closeErr) => {
          if (closeErr) {
            logger.warn('Error closing database:', closeErr.message);
          }
          resolve();
        });
      });
    });
  }

  // No live connection in this process (e.g. fresh worker). Still checkpoint, so
  // a WAL left behind by a previous process is flushed before the file is replaced.
  return new Promise((resolve) => {
    const db = new sqlite3.Database(DB_PATH, (err) => {
      if (err) {
        logger.warn('Could not open database for WAL checkpoint:', err.message);
        resolve(); // Non-fatal: proceed with restore anyway
        return;
      }

      db.run('PRAGMA wal_checkpoint(TRUNCATE)', (checkpointErr) => {
        if (checkpointErr) {
          logger.warn('WAL checkpoint failed during closeDatabase:', checkpointErr.message);
        } else {
          logger.debug('WAL checkpoint completed before database close');
        }

        db.close((closeErr) => {
          if (closeErr) {
            logger.warn('Error closing database:', closeErr.message);
          }
          resolve();
        });
      });
    });
  });
}

/**
 * Check if we're in test mode
 */
function isTestMode() {
  return process.env.NODE_ENV === 'test';
}


module.exports = {
  initializeDatabase,
  applyPendingMigrations,
  getDatabase,
  beginTransaction,
  commitTransaction,
  rollbackTransaction,
  withTransaction,
  withSharedDatabaseTransaction,
  closeDatabase,
  createTestDatabase,
  getTestDatabase,
  getTestDbPath,
  resetTestDatabase,
  closeTestDatabase,
  recreateTestDatabase,
  isTestMode,
  DB_PATH
};