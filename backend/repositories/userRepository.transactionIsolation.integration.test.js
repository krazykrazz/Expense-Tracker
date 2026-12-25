const { AsyncLocalStorage } = require('async_hooks');
const { getDatabase, withTransaction } = require('../database/db');
const userRepository = require('./userRepository');

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (error) => (error ? reject(error) : resolve()));
  });
}

describe('user password writes and transaction isolation', () => {
  test('an unrelated password update survives another request rollback', async () => {
    const db = await getDatabase();
    const username = 'transaction_isolation_synthetic';
    await run(db, 'DELETE FROM users WHERE username = ?', [username]);
    const created = await userRepository.createUser(username, 'synthetic-initial-hash');
    const requestContext = new AsyncLocalStorage();
    const transactionStarted = deferred();
    const finishTransaction = deferred();

    try {
      const transaction = requestContext.run('transaction-request', () =>
        withTransaction(db, async (txDb) => {
          await run(txDb, 'UPDATE users SET password_hash = ? WHERE id = ?', [
            'synthetic-rolled-back-hash',
            created.id
          ]);
          transactionStarted.resolve();
          await finishTransaction.promise;
          throw new Error('forced transaction rollback');
        })
      );
      await transactionStarted.promise;

      let updateFinished = false;
      const outsideUpdate = requestContext.run('password-update-request', () =>
        userRepository.updatePasswordHash(created.id, 'synthetic-committed-hash')
      ).then(() => { updateFinished = true; });

      await new Promise(resolve => setTimeout(resolve, 15));
      expect(updateFinished).toBe(false);

      finishTransaction.resolve();
      await expect(transaction).rejects.toThrow('forced transaction rollback');
      await outsideUpdate;

      const user = await userRepository.findByUsername(username);
      expect(user.password_hash).toBe('synthetic-committed-hash');
    } finally {
      finishTransaction.resolve();
      await run(db, 'DELETE FROM users WHERE id = ?', [created.id]);
    }
  });
});
