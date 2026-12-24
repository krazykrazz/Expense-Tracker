const {
  beginTransaction,
  commitTransaction,
  rollbackTransaction,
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

  test('beginTransaction + commitTransaction persists changes', async () => {
    await beginTransaction(db);
    await dbRun(db, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['committed']);
    await commitTransaction(db);

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(1);
  });

  test('beginTransaction + rollbackTransaction discards changes', async () => {
    await beginTransaction(db);
    await dbRun(db, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['rolled-back']);
    await rollbackTransaction(db);

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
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

  test('ordinary queries on the shared connection can see and join uncommitted work', async () => {
    await expect(withTransaction(db, async (txDb) => {
      await dbRun(txDb, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['transactional']);
      expect((await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test')).count).toBe(1);
      await dbRun(db, 'INSERT INTO tx_helper_test (value) VALUES (?)', ['ordinary']);
      throw new Error('forced rollback');
    })).rejects.toThrow('forced rollback');

    const row = await dbGet(db, 'SELECT COUNT(*) AS count FROM tx_helper_test');
    expect(row.count).toBe(0);
  });
});
