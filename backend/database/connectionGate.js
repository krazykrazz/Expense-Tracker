const { AsyncLocalStorage, AsyncResource } = require('async_hooks');
const logger = require('../config/logger');

const connectionGates = new WeakMap();
const transactionContext = new AsyncLocalStorage();
/** Keep the queue's existing wait bound without letting timed-out callers overtake active work. */
const TRANSACTION_WAIT_MS = 30000;
const GATED_DATABASE_METHODS = ['run', 'get', 'all', 'each', 'map', 'exec'];
const GATED_STATEMENT_METHODS = ['run', 'get', 'all', 'each', 'bind', 'reset', 'finalize'];
const TRANSACTION_CONTROL_KEYWORDS = new Set(['BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE']);
const STATEMENT_EXECUTION_METHODS = new Set(['run', 'get', 'all', 'each']);

// SQLite transactions belong to a connection, so unrelated work must wait while one owns it.
function installConnectionGate(db, { enforceTransactionHelper = false } = {}) {
  const existing = connectionGates.get(db);
  if (existing) {
    existing.enforceTransactionHelper ||= enforceTransactionHelper;
    return existing;
  }

  const gate = {
    methods: {},
    pending: [],
    inFlight: 0,
    activeTransaction: null,
    closing: false,
    closed: false,
    enforceTransactionHelper,
    closePromise: null
  };
  connectionGates.set(db, gate);

  for (const method of GATED_DATABASE_METHODS) {
    const native = db[method].bind(db);
    gate.methods[method] = native;
    db[method] = (...args) => {
      args = bindDatabaseCallbacks(args);
      const context = findActiveTransactionContext(db);
      if (context && isTransactionControlStatement(args)) {
        const error = new Error('Use withTransaction() for request transactions.');
        recordTransactionFailure(context, error, 'statement');
        reportDatabaseCallFailure(method, args, error);
        return db;
      }
      if (context) return runTransactionDatabaseCall(context, method, native, args);
      if (gate.enforceTransactionHelper && isTransactionControlStatement(args)) {
        reportDatabaseCallFailure(method, args, new Error('Use withTransaction() for request transactions.'));
        return db;
      }

      queueDatabaseOperation(
        gate,
        (done) => native(...wrapDatabaseCallbacks(method, args, done)),
        (error) => reportDatabaseCallFailure(method, args, error),
        args.some(argument => typeof argument === 'function')
      );
      return db;
    };
  }

  gate.methods.prepare = db.prepare.bind(db);
  db.prepare = (...args) => {
    args = bindDatabaseCallbacks(args);
    const context = findActiveTransactionContext(db);
    if (!context && (gate.closing || gate.closed)) {
      const error = databaseClosedError();
      reportDatabaseCallFailure('prepare', args, error);
      // sqlite3 callers can chain calls before the prepare callback fires.
      const rejected = {};
      for (const method of [...GATED_STATEMENT_METHODS, 'map']) {
        rejected[method] = (...params) => {
          reportDatabaseCallFailure(method, params, error);
          return rejected;
        };
      }
      return rejected;
    }
    const statement = context && args.some(argument => typeof argument === 'function')
      ? trackTransactionDatabaseCall(context, 'prepare', gate.methods.prepare, args)
      : gate.methods.prepare(...args);
    installStatementGate(statement, db, gate, args);
    return statement;
  };
  gate.methods.close = db.close.bind(db);
  return gate;
}

function isTransactionControlStatement(args) {
  const sql = args.find(argument => typeof argument === 'string');
  if (!sql) return false;
  return containsTransactionControlStatement(sql);
}

function containsTransactionControlStatement(sql) {
  let atStatementStart = true;
  let triggerCandidate = false;
  let triggerBody = false;
  let triggerEnded = false;
  let caseDepth = 0;
  let statementTokens = [];

  for (let index = 0; index < sql.length;) {
    const character = sql[index];
    if (/\s/.test(character)) {
      index++;
      continue;
    }
    if (character === '-' && sql[index + 1] === '-') {
      const newline = sql.indexOf('\n', index + 2);
      index = newline === -1 ? sql.length : newline + 1;
      continue;
    }
    if (character === '/' && sql[index + 1] === '*') {
      const close = sql.indexOf('*/', index + 2);
      index = close === -1 ? sql.length : close + 2;
      continue;
    }
    if (character === ';') {
      if (!triggerBody) {
        atStatementStart = true;
        statementTokens = [];
        triggerCandidate = false;
        triggerEnded = false;
      }
      index++;
      continue;
    }
    if (character === '\'' || character === '"' || character === '`' || character === '[') {
      if (atStatementStart) {
        atStatementStart = false;
        statementTokens.push('');
        updateTriggerCandidate();
      }
      index = skipQuotedSqlToken(sql, index, character === '[' ? ']' : character);
      continue;
    }

    const token = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(index))?.[0];
    if (token) {
      const keyword = token.toUpperCase();
      if (atStatementStart) {
        if (TRANSACTION_CONTROL_KEYWORDS.has(keyword)) return true;
        atStatementStart = false;
        statementTokens.push(keyword);
        updateTriggerCandidate();
      } else {
        if (!triggerBody && !triggerEnded && statementTokens.length < 3) {
          statementTokens.push(keyword);
          updateTriggerCandidate();
        }
        if (triggerBody) {
          if (keyword === 'CASE') caseDepth++;
          if (keyword === 'END') {
            if (caseDepth > 0) caseDepth--;
            else {
              triggerBody = false;
              triggerEnded = true;
            }
          }
        } else if (triggerCandidate && keyword === 'BEGIN') {
          triggerBody = true;
        }
      }
      index += token.length;
      continue;
    }

    if (!atStatementStart && !triggerBody && !triggerEnded && statementTokens.length < 3) {
      statementTokens.push('');
      updateTriggerCandidate();
    }
    index++;
  }
  return false;

  function updateTriggerCandidate() {
    if (statementTokens[0] !== 'CREATE') return;
    const second = statementTokens[1];
    const third = statementTokens[2];
    triggerCandidate = second === 'TRIGGER'
      || (['TEMP', 'TEMPORARY'].includes(second) && third === 'TRIGGER');
  }
}

function skipQuotedSqlToken(sql, start, closingQuote) {
  for (let index = start + 1; index < sql.length; index++) {
    if (sql[index] !== closingQuote) continue;
    if (sql[index + 1] === closingQuote) {
      index++;
      continue;
    }
    return index + 1;
  }
  return sql.length;
}

function installStatementGate(statement, db, gate, prepareArgs) {
  const sql = prepareArgs.find(argument => typeof argument === 'string');
  const transactionControl = isTransactionControlStatement([sql]);
  let finalizeRequested = false;

  for (const method of GATED_STATEMENT_METHODS) {
    const native = statement[method].bind(statement);
    statement[method] = (...args) => {
      args = bindDatabaseCallbacks(args);
      const context = findActiveTransactionContext(db);
      if (transactionControl && STATEMENT_EXECUTION_METHODS.has(method)
        && (context || gate.enforceTransactionHelper)) {
        const error = new Error('Use withTransaction() for request transactions.');
        if (context) recordTransactionFailure(context, error, 'statement');
        reportDatabaseCallFailure(method, args, error);
        return statement;
      }
      if (finalizeRequested && method !== 'finalize') {
        const error = Object.assign(new Error('The prepared statement is finalized.'), { code: 'SQLITE_MISUSE' });
        if (context) recordTransactionFailure(context, error, 'statement');
        reportDatabaseCallFailure(method, args, error);
        return statement;
      }
      if (method === 'finalize') finalizeRequested = true;

      if (context) {
        return runTransactionDatabaseCall(context, method, native, args, statement);
      }
      if (method === 'finalize' && gate.closing && !gate.closed) {
        // Preserve earlier queued uses of this statement, but release it before close.
        const closeIndex = gate.pending.findIndex(item => item.type === 'close');
        if (closeIndex === -1) {
          native(...args);
        } else {
          gate.pending.splice(closeIndex, 0, {
            type: 'operation',
            operation: done => native(...wrapDatabaseCallbacks(method, args, done)),
            onReject: error => reportDatabaseCallFailure(method, args, error)
          });
        }
        return statement;
      }
      queueDatabaseOperation(
        gate,
        (done) => native(...wrapDatabaseCallbacks(method, args, done)),
        (error) => reportDatabaseCallFailure(method, args, error),
        method !== 'finalize' && args.some(argument => typeof argument === 'function')
      );
      return statement;
    };
  }
}

function bindDatabaseCallbacks(args) {
  return args.map(argument => typeof argument === 'function' ? AsyncResource.bind(argument) : argument);
}

function wrapDatabaseCallbacks(method, args, done) {
  const wrapped = [...args];
  const callbackIndexes = wrapped
    .map((argument, index) => (typeof argument === 'function' ? index : -1))
    .filter(index => index !== -1);

  if (method === 'each') {
    if (callbackIndexes.length >= 2) {
      const completionIndex = callbackIndexes[callbackIndexes.length - 1];
      wrapped[completionIndex] = callbackWithCompletion(wrapped[completionIndex], done);
    } else {
      if (callbackIndexes.length === 0) wrapped.push(() => {});
      wrapped.push((error) => done(error));
    }
    return wrapped;
  }

  const callbackIndex = callbackIndexes[callbackIndexes.length - 1];
  if (callbackIndex === undefined) {
    wrapped.push((error) => {
      if (error) logger.error('Database operation failed:', error);
      done(error);
    });
  } else {
    wrapped[callbackIndex] = callbackWithCompletion(wrapped[callbackIndex], done);
  }
  return wrapped;
}

function callbackWithCompletion(callback, done) {
  return function (...args) {
    try {
      return callback.apply(this, args);
    } finally {
      done(args[0]);
    }
  };
}

function runTransactionDatabaseCall(context, method, native, args, returnValue = context.db) {
  trackTransactionDatabaseCall(context, method, native, args);
  return returnValue;
}

function trackTransactionDatabaseCall(context, method, native, args) {
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  context.pending.add(pending);
  let finished = false;
  const finish = (error) => {
    if (finished) return;
    finished = true;
    if (error) recordTransactionFailure(context, error, 'statement');
    context.pending.delete(pending);
    resolve();
  };

  try {
    return native(...wrapDatabaseCallbacks(method, args, finish));
  } catch (error) {
    finish(error);
    throw error;
  }
}

function recordTransactionFailure(context, error, source) {
  context.failure ??= { error, source };
}

function reportDatabaseCallFailure(method, args, error) {
  const callbacks = args.filter(argument => typeof argument === 'function');
  const callback = method === 'each' && callbacks.length === 1
    ? callbacks[0]
    : callbacks[callbacks.length - 1];

  if (callback) {
    queueMicrotask(() => callback.call(null, error));
  } else {
    logger.error('Database operation could not be scheduled:', error);
  }
}

function queueDatabaseOperation(gate, operation, onReject, canReportFailure) {
  if (gate.closed || gate.closing) {
    onReject(databaseClosedError());
    return;
  }

  const item = { type: 'operation', operation, onReject };
  if (!gate.activeTransaction && gate.pending.length === 0) {
    startDatabaseOperation(gate, item);
    return;
  }
  enqueueGateItem(gate, item, canReportFailure ? TRANSACTION_WAIT_MS : null);
}

function startDatabaseOperation(gate, item) {
  gate.inFlight++;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    gate.inFlight--;
    drainConnectionGate(gate);
  };

  try {
    item.operation(finish);
  } catch (error) {
    finish();
    item.onReject(error);
  }
}

function enqueueGateItem(gate, item, timeoutMs = TRANSACTION_WAIT_MS) {
  if (timeoutMs !== null) {
    item.timer = setTimeout(() => {
      const index = gate.pending.indexOf(item);
      if (index === -1) return;
      gate.pending.splice(index, 1);
      const error = databaseBusyError();
      item.onReject?.(error);
      item.reject?.(error);
      drainConnectionGate(gate);
    }, timeoutMs);
  }
  gate.pending.push(item);
  drainConnectionGate(gate);
}

function drainConnectionGate(gate) {
  if (gate.activeTransaction || gate.inFlight > 0) return;

  if (gate.pending[0]?.type === 'operation') {
    const item = gate.pending.shift();
    clearTimeout(item.timer);
    startDatabaseOperation(gate, item);
    return;
  }

  const next = gate.pending.shift();
  if (!next) return;
  clearTimeout(next.timer);
  if (next.type === 'transaction') {
    gate.activeTransaction = next.token;
    next.resolve(() => {
      if (gate.activeTransaction !== next.token) return;
      gate.activeTransaction = null;
      drainConnectionGate(gate);
    });
  } else if (next.type === 'close') {
    next.close();
  }
}

function acquireConnectionTransaction(gate) {
  if (gate.closing || gate.closed) return Promise.reject(databaseClosedError());

  return new Promise((resolve, reject) => {
    enqueueGateItem(gate, { type: 'transaction', token: {}, resolve, reject });
  });
}

function closeGatedConnection(db, { checkpoint = false } = {}) {
  const gate = installConnectionGate(db, { enforceTransactionHelper: true });
  if (gate.closed) return Promise.resolve();
  if (gate.closePromise) return gate.closePromise;

  gate.closing = true;
  gate.closePromise = new Promise((resolve, reject) => {
    gate.pending.push({
      type: 'close',
      close: () => {
        const close = () => {
          try {
            gate.methods.close((closeError) => {
              if (closeError) return reject(closeError);
              gate.closed = true;
              resolve();
            });
          } catch (error) {
            reject(error);
          }
        };

        if (!checkpoint) {
          close();
          return;
        }
        try {
          gate.methods.run('PRAGMA wal_checkpoint(TRUNCATE)', (checkpointError) => {
            if (checkpointError) {
              logger.warn('WAL checkpoint failed during closeDatabase:', checkpointError.message);
            }
            close();
          });
        } catch (error) {
          logger.warn('WAL checkpoint failed during closeDatabase:', error.message);
          close();
        }
      }
    });
    drainConnectionGate(gate);
  });
  return gate.closePromise.catch(error => {
    gate.closing = false;
    gate.closePromise = null;
    throw error;
  });
}

function databaseBusyError() {
  return Object.assign(
    new Error('The database is busy with another transaction. Try again.'),
    { code: 'SQLITE_BUSY' }
  );
}

function databaseClosedError() {
  return Object.assign(new Error('The database connection is closing.'), { code: 'SQLITE_MISUSE' });
}

/**
 * Promisified database run helper used by transaction primitives.
 * @param {sqlite3.Database} db
 * @param {string} sql
 * @returns {Promise<void>}
 */
function runDbCommand(db, sql) {
  return new Promise((resolve, reject) => {
    connectionGates.get(db).methods.run(sql, (err) => {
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

  return runQueuedTransaction(
    db,
    operation,
    installConnectionGate(db),
    transactionContext.getStore()
  );
}

function findActiveTransactionContext(db) {
  for (let context = transactionContext.getStore(); context; context = context.parent) {
    if (context.active && (db === undefined || context.db === db)) {
      return context;
    }
  }
  return null;
}

async function runQueuedTransaction(db, operation, gate, parent) {
  const release = await acquireConnectionTransaction(gate);
  const context = {
    db,
    active: true,
    parent,
    pending: new Set(),
    failure: null
  };
  try {
    await beginTransaction(db);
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
      if (context.failure?.source === 'nested') {
        throw context.failure.error;
      }
      if (callbackFailed && context.failure?.source === 'statement' && callbackError?.statusCode) {
        // Keep application error translations visible while still rolling back the failed statement.
        throw callbackError;
      }
      if (context.failure) throw context.failure.error;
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
    }
  } finally {
    context.active = false;
    release();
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
      recordTransactionFailure(context, error, 'nested');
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
  // Seal membership before yielding: detached callbacks must queue during COMMIT or ROLLBACK.
  context.active = false;
}

module.exports = { installConnectionGate, closeGatedConnection, findActiveTransactionContext, withTransaction };
