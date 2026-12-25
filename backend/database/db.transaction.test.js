const { AsyncLocalStorage } = require('async_hooks');
const {
  withTransaction
} = require('./db');
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) {
        reject(err);
        return;
      }
      resolve(this);
    });
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(row);
    });
  });
}

const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

describe('Database transaction helpers', () => {
  let db;

  beforeAll(async () => {
    db = await createIsolatedTestDb();
    await dbRun(db, `
      CREATE TABLE IF NOT EXISTS tx_helper_test (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        value TEXT NOT NULL
      )
    `);
  });

  afterAll(() => {
    cleanupIsolatedTestDb(db);
  });

  beforeEach(async () => {
    await dbRun(db, 'DELETE FROM tx_helper_test');
  });

  test('withTransaction commits on success', async () => {
    const result = await withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['ok']);
      return 'done';
    });

    expect(result).toBe('done');
    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(1);
  });

  test('withTransaction rolls back when callback throws', async () => {
    await expect(
      withTransaction(db, async (txDb) => {
        await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['should-not-persist']);
        throw new Error('forced failure');
      })
    ).rejects.toThrow('forced failure');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test.each(['run', 'get', 'all', 'each', 'map', 'exec'])('transaction callbacks cannot commit through raw %s SQL', async (method) => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['raw-commit']);
      const error = await new Promise((resolve) => txDb[method]('COMMIT', resolve));
      expect(error.message).toMatch(/withTransaction/);
    })).rejects.toThrow(/withTransaction/);

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('transaction control after empty SQL statements is rejected', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['raw-commit']);
      const error = await new Promise((resolve) => txDb.get('; /* comment */ COMMIT', resolve));
      expect(error.message).toMatch(/withTransaction/);
    })).rejects.toThrow(/withTransaction/);
    expect(await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).toEqual({ count: 0 });
  });

  test('transaction callbacks cannot commit through a prepared statement', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['prepared-raw-commit']);
      const statement = txDb.prepare('COMMIT');
      const error = await new Promise((resolve) => statement.run(resolve));
      await new Promise((resolve) => statement.finalize(resolve));
      expect(error.message).toMatch(/withTransaction/);
    })).rejects.toThrow(/withTransaction/);

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('withTransaction serializes overlapping calls on the same connection', async () => {
    const order = [];
    const first = withTransaction(db, async (txDb) => {
      expect(txDb).toBe(db);
      order.push('first start');
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['first']);
      await pause(30);
      order.push('first end');
    });
    const second = withTransaction(db, async (txDb) => {
      expect(txDb).toBe(db);
      order.push('second start');
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['second']);
      order.push('second end');
    });

    await Promise.all([first, second]);

    expect(order).toEqual(['first start', 'first end', 'second start', 'second end']);
    const rows = await new Promise((resolve, reject) => {
      db.all('SELECT value FROM tx_helper_test ORDER BY id', (err, result) => (err ? reject(err) : resolve(result)));
    });
    expect(rows.map(row => row.value)).toEqual(['first', 'second']);
  });

  test('nested withTransaction calls join the same handle and roll back with the outer call', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['outer']);
      await withTransaction(txDb, async (nestedDb) => {
        expect(nestedDb).toBe(txDb);
        await dbRun(nestedDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['nested']);
      });
      throw new Error('forced outer failure');
    })).rejects.toThrow('forced outer failure');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('unawaited nested work finishes before the outer transaction rolls back', async () => {
    await expect(withTransaction(db, async (txDb) => {
      withTransaction(txDb, async (nestedDb) => {
        await pause(30);
        await dbRun(nestedDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['nested']);
      });
      throw new Error('forced outer failure');
    })).rejects.toThrow('forced outer failure');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('unawaited statements on the transaction handle settle before commit', async () => {
    await withTransaction(db, async (txDb) => {
      txDb.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['detached-statement']);
    });

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test WHERE value = ?', ['detached-statement']);
    expect(row.count).toBe(1);
  });

  test('callback-chained statements remain in the transaction and roll back', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await new Promise((resolve, reject) => {
        txDb.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['first'], (error) => {
          if (error) return reject(error);
          txDb.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['second'], (nextError) => {
            if (nextError) reject(nextError);
            else resolve();
          });
        });
      });
      throw new Error('forced callback rollback');
    })).rejects.toThrow('forced callback rollback');

    expect(await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).toEqual({ count: 0 });
  });

  test('detached callback-chained statements finish before rollback', async () => {
    await expect(withTransaction(db, async (txDb) => {
      txDb.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['first'], (error) => {
        if (!error) txDb.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['second']);
      });
      throw new Error('forced callback rollback');
    })).rejects.toThrow('forced callback rollback');

    expect(await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).toEqual({ count: 0 });
  });

  test('prepared statement callbacks keep chained writes in the transaction', async () => {
    const statement = db.prepare('INSERT INTO tx_helper_test (value) VALUES (?)');
    await expect(withTransaction(db, async () => {
      await new Promise((resolve, reject) => {
        statement.run(['prepared'], (error) => {
          if (error) return reject(error);
          db.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['chained'], (nextError) => {
            if (nextError) reject(nextError);
            else resolve();
          });
        });
      });
      throw new Error('forced prepared callback rollback');
    })).rejects.toThrow('forced prepared callback rollback');
    await new Promise((resolve, reject) => statement.finalize(error => (error ? reject(error) : resolve())));
    expect(await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).toEqual({ count: 0 });
  });

  test('unawaited prepare callbacks finish their writes before rollback', async () => {
    let statement;
    await expect(withTransaction(db, async (txDb) => {
      statement = txDb.prepare('INSERT INTO tx_helper_test (value) VALUES (?)', function (error) {
        if (!error) this.run(['prepare callback']);
      });
      throw new Error('forced prepare callback rollback');
    })).rejects.toThrow('forced prepare callback rollback');
    await new Promise((resolve, reject) => statement.finalize(error => (error ? reject(error) : resolve())));
    expect(await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).toEqual({ count: 0 });
  });

  test('each row callbacks retain transaction context for chained statements', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await new Promise((resolve, reject) => {
        txDb.each('SELECT 1 AS value', (error) => {
          if (error) return reject(error);
          txDb.run('INSERT INTO tx_helper_test (value) VALUES (?)', ['each callback']);
        }, (error) => (error ? reject(error) : resolve()));
      });
      throw new Error('forced each callback rollback');
    })).rejects.toThrow('forced each callback rollback');
    expect(await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).toEqual({ count: 0 });
  });

  test('queued database callbacks retain their originating request context', async () => {
    const requestContext = new AsyncLocalStorage();
    const started = deferred();
    const finish = deferred();
    const transaction = requestContext.run('transaction', () => withTransaction(db, async () => {
      started.resolve();
      await finish.promise;
    }));
    await started.promise;
    const read = requestContext.run('independent', () => new Promise((resolve, reject) => {
      db.get('SELECT 1 AS value', (error, row) => {
        if (error) reject(error);
        else resolve({ row, context: requestContext.getStore() });
      });
    }));
    finish.resolve();
    await transaction;
    expect(await read).toEqual({ row: { value: 1 }, context: 'independent' });
  });

  test('serialize preserves dependent statement order while queued behind a transaction', async () => {
    const started = deferred();
    const finish = deferred();
    const transaction = withTransaction(db, async () => {
      started.resolve();
      await finish.promise;
    });
    await started.promise;
    const commands = [];
    db.serialize(() => {
      commands.push(dbRun(db, 'CREATE TEMP TABLE tx_serialized_queue (value TEXT)'));
      commands.push(dbRun(db, 'INSERT INTO tx_serialized_queue (value) VALUES (?)', ['queued']));
      commands.push(dbGet(db, 'SELECT value FROM tx_serialized_queue'));
      commands.push(dbRun(db, 'DROP TABLE tx_serialized_queue'));
    });
    finish.resolve();
    await transaction;
    const results = await Promise.all(commands);
    expect(results[2]).toEqual({ value: 'queued' });
  });

  test('an unawaited transaction statement error forces rollback', async () => {
    await expect(withTransaction(db, async (txDb) => {
      txDb.run('INSERT INTO missing_transaction_table (value) VALUES (?)', ['invalid']);
    })).rejects.toMatchObject({ code: 'SQLITE_ERROR' });

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('a caught statement error may be translated without weakening rollback', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['translated-error']);
      try {
        await dbRun(txDb, 'INSERT INTO missing_transaction_table (value) VALUES (?)', ['invalid']);
      } catch {
        throw Object.assign(new Error('translated conflict'), { statusCode: 409 });
      }
    })).rejects.toMatchObject({ message: 'translated conflict', statusCode: 409 });

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('an unawaited nested failure rejects the outer transaction and rolls back', async () => {
    await expect(withTransaction(db, async (txDb) => {
      withTransaction(txDb, async (nestedDb) => {
        await pause(10);
        await dbRun(nestedDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['nested']);
        throw new Error('forced nested failure');
      });
    })).rejects.toThrow('forced nested failure');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('a caught nested failure still rolls back the joined transaction', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['outer']);
      try {
        await withTransaction(txDb, async (nestedDb) => {
          await dbRun(nestedDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['nested']);
          throw new Error('forced nested failure');
        });
      } catch {
        await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['caught']);
      }
    })).rejects.toThrow('forced nested failure');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('a later outer error does not mask an earlier nested failure', async () => {
    await expect(withTransaction(db, async (txDb) => {
      try {
        await withTransaction(txDb, async (nestedDb) => {
          await dbRun(nestedDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['nested']);
          throw new Error('forced nested failure');
        });
      } catch {
        throw new Error('later outer failure');
      }
    })).rejects.toThrow('forced nested failure');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });

  test('independent request reads and writes wait for commit on the shared connection', async () => {
    const requestContext = new AsyncLocalStorage();
    const transactionStarted = deferred();
    const finishTransaction = deferred();
    const transaction = requestContext.run('transaction-request', () => withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['transactional']);
      transactionStarted.resolve();
      await finishTransaction.promise;
    }));
    await transactionStarted.promise;

    let writeFinished = false;
    let readFinished = false;
    const outsideWrite = requestContext.run('write-request', () =>
      dbRun(db, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['ordinary'])
    ).then(() => { writeFinished = true; });
    const outsideRead = requestContext.run('read-request', () =>
      dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')
    ).then((row) => {
      readFinished = true;
      return row;
    });

    await pause(15);
    expect(writeFinished).toBe(false);
    expect(readFinished).toBe(false);

    finishTransaction.resolve();
    await transaction;
    await outsideWrite;
    expect(await outsideRead).toEqual({ count: 2 });
  });

  test('prepared writes from an independent request wait for transaction completion', async () => {
    const statement = db.prepare('INSERT INTO tx_helper_test (value) VALUES (?)');
    const transactionStarted = deferred();
    const finishTransaction = deferred();
    const transaction = withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['rolled-back-prepared']);
      transactionStarted.resolve();
      await finishTransaction.promise;
      throw new Error('forced prepared rollback');
    });
    await transactionStarted.promise;

    let writeFinished = false;
    const outsideWrite = new Promise((resolve, reject) => {
      statement.run(['committed-prepared'], (error) => {
        if (error) reject(error);
        else {
          writeFinished = true;
          resolve();
        }
      });
    });
    await pause(15);
    expect(writeFinished).toBe(false);

    finishTransaction.resolve();
    await expect(transaction).rejects.toThrow('forced prepared rollback');
    await outsideWrite;
    await new Promise((resolve, reject) => statement.finalize(error => (error ? reject(error) : resolve())));

    const rows = await new Promise((resolve, reject) => {
      db.all('SELECT value FROM tx_helper_test ORDER BY id', (err, result) => (err ? reject(err) : resolve(result)));
    });
    expect(rows.map(row => row.value)).toEqual(['committed-prepared']);
  });

  test.each(['database', 'prepared'])('independent %s map writes survive another transaction rollback', async (kind) => {
    const started = deferred();
    const finish = deferred();
    const sql = 'INSERT INTO tx_helper_test (value) VALUES (?) RETURNING id, value';
    const statement = kind === 'prepared' ? db.prepare(sql) : null;
    const transaction = withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['rolled-back']);
      started.resolve();
      await finish.promise;
      throw new Error('forced map rollback');
    });
    await started.promise;
    let completed = false;
    const outsideWrite = new Promise((resolve, reject) => {
      const callback = error => {
        if (error) reject(error);
        else { completed = true; resolve(); }
      };
      if (statement) statement.map(['committed-map'], callback);
      else db.map(sql, ['committed-map'], callback);
    });
    await pause(15);
    expect(completed).toBe(false);
    finish.resolve();
    await expect(transaction).rejects.toThrow('forced map rollback');
    await outsideWrite;
    if (statement) await new Promise((resolve, reject) => statement.finalize(error => (error ? reject(error) : resolve())));
    const rows = await new Promise((resolve, reject) => {
      db.all('SELECT value FROM tx_helper_test ORDER BY id', (error, result) => (error ? reject(error) : resolve(result)));
    });
    expect(rows.map(row => row.value)).toEqual(['committed-map']);
  });

  test('an independent request write survives another request rollback', async () => {
    const requestContext = new AsyncLocalStorage();
    const transactionStarted = deferred();
    const finishTransaction = deferred();
    const transaction = requestContext.run('transaction-request', () =>
      withTransaction(db, async (txDb) => {
        await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['rolled-back']);
        transactionStarted.resolve();
        await finishTransaction.promise;
        throw new Error('forced rollback');
      })
    );
    await transactionStarted.promise;

    let writeFinished = false;
    const outsideWrite = requestContext.run('write-request', () =>
      dbRun(db, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['committed'])
    ).then(() => { writeFinished = true; });
    await pause(15);
    expect(writeFinished).toBe(false);

    finishTransaction.resolve();
    await expect(transaction).rejects.toThrow('forced rollback');
    await outsideWrite;

    const rows = await new Promise((resolve, reject) => {
      db.all('SELECT value FROM tx_helper_test ORDER BY id', (err, result) => (err ? reject(err) : resolve(result)));
    });
    expect(rows.map(row => row.value)).toEqual(['committed']);
  });

  test('a failed queued query does not block later writes', async () => {
    const transactionStarted = deferred();
    const finishTransaction = deferred();
    const transaction = withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['transactional']);
      transactionStarted.resolve();
      await finishTransaction.promise;
    });
    await transactionStarted.promise;

    const failedQuery = dbRun(db, 'INSERT INTO missing_transaction_table (value) VALUES (?)')
      .then(() => null, error => error);
    const laterWrite = dbRun(db, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['after-error']);
    finishTransaction.resolve();

    await transaction;
    expect((await failedQuery).code).toBe('SQLITE_ERROR');
    await laterWrite;
    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test WHERE value = ?', ['after-error']);
    expect(row.count).toBe(1);
  });
});
