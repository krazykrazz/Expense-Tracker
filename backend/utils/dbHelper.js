const { getDatabase, withSharedDatabaseTransaction } = require('../database/db');
const logger = require('../config/logger');

/**
 * Database Helper Utility
 * Provides consistent database query patterns and error handling
 */

/**
 * Execute a query that returns multiple rows
 * @param {string} sql - SQL query string
 * @param {Array} params - Query parameters
 * @returns {Promise<Array>} Array of rows
 */
async function queryAll(sql, params = []) {
  const db = await getDatabase();
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        logger.error('Database query failed:', { sql, params, error: err.message });
        reject(err);
      } else {
        resolve(rows || []);
      }
    });
  });
}

/**
 * Execute a query that returns a single row
 * @param {string} sql - SQL query string
 * @param {Array} params - Query parameters
 * @returns {Promise<Object|null>} Single row or null
 */
async function queryOne(sql, params = []) {
  const db = await getDatabase();
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        logger.error('Database query failed:', { sql, params, error: err.message });
        reject(err);
      } else {
        resolve(row || null);
      }
    });
  });
}

/**
 * Execute a query that modifies data (INSERT, UPDATE, DELETE)
 * @param {string} sql - SQL query string
 * @param {Array} params - Query parameters
 * @returns {Promise<Object>} Result with lastID and changes
 */
async function execute(sql, params = []) {
  const db = await getDatabase();
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) {
        logger.error('Database execution failed:', { sql, params, error: err.message });
        reject(err);
      } else {
        resolve({ 
          lastID: this.lastID, 
          changes: this.changes 
        });
      }
    });
  });
}

/**
 * Execute multiple queries in a transaction
 * @param {Array} queries - Array of {sql, params} objects
 * @returns {Promise<Array>} Array of results
 */
function transaction(queries) {
  return withSharedDatabaseTransaction(async (txDb) => {
    const results = [];
    for (const [index, query] of queries.entries()) {
      try {
        results.push(await new Promise((resolve, reject) => {
          txDb.run(query.sql, query.params || [], function (err) {
            if (err) reject(err);
            else resolve({ lastID: this.lastID, changes: this.changes });
          });
        }));
      } catch (error) {
        logger.error('Transaction query failed:', {
          index,
          sql: query.sql,
          params: query.params,
          error: error.message
        });
        throw error;
      }
    }

    return results;
  }, getDatabase);
}

/**
 * Get count of rows matching a condition
 * @param {string} table - Table name
 * @param {string} whereClause - WHERE clause (without WHERE keyword)
 * @param {Array} params - Query parameters
 * @returns {Promise<number>} Count of rows
 */
async function count(table, whereClause = '', params = []) {
  const sql = whereClause 
    ? `SELECT COUNT(*) as count FROM ${table} WHERE ${whereClause}`
    : `SELECT COUNT(*) as count FROM ${table}`;
  
  const result = await queryOne(sql, params);
  return result ? result.count : 0;
}

/**
 * Check if a record exists
 * @param {string} table - Table name
 * @param {string} whereClause - WHERE clause (without WHERE keyword)
 * @param {Array} params - Query parameters
 * @returns {Promise<boolean>} True if record exists
 */
async function exists(table, whereClause, params = []) {
  const sql = `SELECT 1 FROM ${table} WHERE ${whereClause} LIMIT 1`;
  const result = await queryOne(sql, params);
  return !!result;
}

/**
 * Run an async callback inside a database transaction.
 * The callback receives promise-based query methods for compatibility with existing callers.
 *
 * @param {Function} fn
 *   Receives `{ run, get, all }`; use them for every statement that belongs to the transaction.
 * @returns {Promise<*>} The return value of fn
 */
function runInTransaction(fn) {
  return withSharedDatabaseTransaction((txDb) => fn({
    run: (sql, params = []) => new Promise((resolve, reject) => {
      txDb.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve({ lastID: this.lastID, changes: this.changes });
      });
    }),
    get: (sql, params = []) => new Promise((resolve, reject) => {
      txDb.get(sql, params, (err, row) => {
        if (err) reject(err);
        else resolve(row || null);
      });
    }),
    all: (sql, params = []) => new Promise((resolve, reject) => {
      txDb.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    })
  }), getDatabase);
}

module.exports = {
  queryAll,
  queryOne,
  execute,
  transaction,
  runInTransaction,
  count,
  exists
};