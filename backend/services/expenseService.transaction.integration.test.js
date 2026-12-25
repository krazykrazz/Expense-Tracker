const expenseService = require('./expenseService');
const expenseRepository = require('../repositories/expenseRepository');
const expensePeopleRepository = require('../repositories/expensePeopleRepository');
const peopleRepository = require('../repositories/peopleRepository');
const activityLogService = require('./activityLogService');
const paymentMethodBalanceService = require('./paymentMethodBalanceService');
const { getDatabase, withTransaction } = require('../database/db');
const request = require('supertest');
const app = require('../server');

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

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows || []);
    });
  });
}

describe('ExpenseService transaction integration', () => {
  let db;

  async function cleanupTxExpenses() {
    const rows = await dbAll(db, "SELECT id FROM expenses WHERE place LIKE 'TX_ROLLBACK_%'");
    for (const row of rows) {
      try {
        await expenseService.deleteExpense(row.id);
      } catch (_) {
        // Fallback for partially-created rows in failed test paths.
        await new Promise((resolve, reject) => {
          db.run('DELETE FROM expenses WHERE id = ?', [row.id], (err) => {
            if (err) {
              reject(err);
              return;
            }
            resolve();
          });
        });
      }
    }
  }

  beforeAll(async () => {
    db = await getDatabase();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    activityLogService.setSseService(null);
    await cleanupTxExpenses();
  });

  test.each([0, 2])('creation with people preserves rows and events for %i future months', async (futureMonths) => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_PERSON' });
    const broadcast = jest.fn().mockResolvedValue(undefined);
    activityLogService.setSseService({ broadcast });
    try {
      const cardBefore = await dbGet(db, "SELECT id, current_balance FROM payment_methods WHERE display_name = 'Credit Card'");
      const projectedBefore = await paymentMethodBalanceService.calculateProjectedBalance(cardBefore.id);
      const result = await expenseService.createExpenseWithPeople({
        date: '2090-01-31',
        place: 'TX_ROLLBACK_CHARACTERIZATION',
        amount: 42.25,
        type: 'Tax - Medical',
        method: 'Credit Card'
      }, [{ personId: person.id, amount: 42.25 }], futureMonths, 'synthetic-tab');
      const expenses = futureMonths ? [result.expense, ...result.futureExpenses] : [result];
      expect(expenses.map(expense => expense.date)).toEqual(
        ['2090-01-31', '2090-02-28', '2090-03-31'].slice(0, futureMonths + 1)
      );
      for (const expense of expenses) {
        expect(expense.people).toEqual([expect.objectContaining({ id: person.id, amount: 42.25, originalAmount: 42.25 })]);
        const rows = await dbAll(db, 'SELECT event_type FROM activity_logs WHERE entity_type = ? AND entity_id = ?', ['expense', expense.id]);
        expect(rows).toEqual([{ event_type: 'expense_added' }]);
      }
      expect(broadcast).toHaveBeenCalledTimes(futureMonths + 1);
      expect(broadcast).toHaveBeenCalledWith('expense', 'synthetic-tab');
      const cardAfter = await dbGet(db, "SELECT current_balance FROM payment_methods WHERE display_name = 'Credit Card'");
      expect(cardAfter.current_balance).toBe(cardBefore.current_balance);
      expect(await paymentMethodBalanceService.calculateProjectedBalance(cardBefore.id)).toBe(projectedBefore + 42.25 * (futureMonths + 1));
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test.each([[1, 0], [1, 2], [2, 2]])('allocation failure on call %i with %i future months rolls back without events', async (failureCall, futureMonths) => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_FAILURE' });
    const broadcast = jest.fn().mockResolvedValue(undefined);
    activityLogService.setSseService({ broadcast });
    const logEvent = jest.spyOn(activityLogService, 'logEvent');
    const originalCreate = expensePeopleRepository.createAssociations.bind(expensePeopleRepository);
    let calls = 0;
    jest.spyOn(expensePeopleRepository, 'createAssociations').mockImplementation(async (...args) => {
      const associations = await originalCreate(...args);
      if (++calls === failureCall) throw new Error('Synthetic allocation failure');
      return associations;
    });
    try {
      const cardBefore = await dbGet(db, "SELECT id, current_balance FROM payment_methods WHERE display_name = 'Credit Card'");
      const projectedBefore = await paymentMethodBalanceService.calculateProjectedBalance(cardBefore.id);
      await expect(expenseService.createExpenseWithPeople({
        date: '2090-01-31', place: 'TX_ROLLBACK_PEOPLE_FAILURE',
        amount: 42.25, type: 'Tax - Medical', method: 'Credit Card'
      }, [{ personId: person.id, amount: 42.25 }], futureMonths)).rejects.toThrow(
        failureCall === 1 ? 'Synthetic allocation failure' : 'Failed to create future expenses. Please try again.'
      );
      expect(await dbAll(db, 'SELECT id FROM expenses WHERE place = ?', ['TX_ROLLBACK_PEOPLE_FAILURE'])).toEqual([]);
      expect(await dbAll(db, 'SELECT id FROM expense_people WHERE person_id = ?', [person.id])).toEqual([]);
      expect(logEvent).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
      const cardAfter = await dbGet(db, "SELECT current_balance FROM payment_methods WHERE display_name = 'Credit Card'");
      expect(cardAfter.current_balance).toBe(cardBefore.current_balance);
      expect(await paymentMethodBalanceService.calculateProjectedBalance(cardBefore.id)).toBe(projectedBefore);
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('a response lookup failure rolls back before emitting events', async () => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_LOOKUP' });
    const logEvent = jest.spyOn(activityLogService, 'logEvent');
    jest.spyOn(expensePeopleRepository, 'getPeopleForExpenses').mockRejectedValue(new Error('Synthetic lookup failure'));
    try {
      await expect(expenseService.createExpenseWithPeople({
        date: '2090-01-31', place: 'TX_ROLLBACK_PEOPLE_LOOKUP',
        amount: 42.25, type: 'Tax - Medical', method: 'Debit'
      }, [{ personId: person.id, amount: 42.25 }])).rejects.toThrow('Synthetic lookup failure');
      expect(await dbAll(db, 'SELECT id FROM expenses WHERE place = ?', ['TX_ROLLBACK_PEOPLE_LOOKUP'])).toEqual([]);
      expect(await dbAll(db, 'SELECT id FROM expense_people WHERE person_id = ?', [person.id])).toEqual([]);
      expect(logEvent).not.toHaveBeenCalled();
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('a database lookup failure for future months returns 500 and rolls back', async () => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_HTTP_FAILURE' });
    const failure = Object.assign(new Error('Synthetic database failure'), { code: 'SQLITE_IOERR' });
    jest.spyOn(expensePeopleRepository, 'getPeopleForExpenses').mockRejectedValue(failure);
    try {
      const response = await request(app).post('/api/expenses').send({
        date: '2090-01-31', place: 'TX_ROLLBACK_PEOPLE_HTTP',
        amount: 42.25, type: 'Tax - Medical', method: 'Debit',
        peopleAllocations: [{ personId: person.id, amount: 42.25 }], futureMonths: 1
      }).expect(500);
      expect(response.body).toEqual({ error: 'Failed to create future expenses. Please try again.' });
      expect(await dbAll(db, 'SELECT id FROM expenses WHERE place = ?', ['TX_ROLLBACK_PEOPLE_HTTP'])).toEqual([]);
      expect(await dbAll(db, 'SELECT id FROM expense_people WHERE person_id = ?', [person.id])).toEqual([]);
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('invalid future posted dates still return 400 and roll back', async () => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_HTTP_VALIDATION' });
    try {
      await request(app).post('/api/expenses').send({
        date: '2090-01-31', posted_date: '2090-01-31', place: 'TX_ROLLBACK_PEOPLE_VALIDATION',
        amount: 42.25, type: 'Tax - Medical', method: 'Credit Card',
        peopleAllocations: [{ personId: person.id, amount: 42.25 }], futureMonths: 1
      }).expect(400);
      expect(await dbAll(db, 'SELECT id FROM expenses WHERE place = ?', ['TX_ROLLBACK_PEOPLE_VALIDATION'])).toEqual([]);
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('a future expense insert failure rolls back the source and its allocations', async () => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_INSERT' });
    const logEvent = jest.spyOn(activityLogService, 'logEvent');
    const originalCreate = expenseRepository.create.bind(expenseRepository);
    let calls = 0;
    jest.spyOn(expenseRepository, 'create').mockImplementation(async (...args) => {
      if (++calls === 2) throw new Error('Synthetic insert failure');
      return originalCreate(...args);
    });
    try {
      await expect(expenseService.createExpenseWithPeople({
        date: '2090-01-31', place: 'TX_ROLLBACK_PEOPLE_INSERT',
        amount: 42.25, type: 'Tax - Medical', method: 'Credit Card'
      }, [{ personId: person.id, amount: 42.25 }], 2)).rejects.toThrow('Failed to create future expenses');
      expect(await dbAll(db, 'SELECT id FROM expenses WHERE place = ?', ['TX_ROLLBACK_PEOPLE_INSERT'])).toEqual([]);
      expect(await dbAll(db, 'SELECT id FROM expense_people WHERE person_id = ?', [person.id])).toEqual([]);
      expect(logEvent).not.toHaveBeenCalled();
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('a concurrent successful creation survives another creation rolling back', async () => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_CONCURRENT' });
    let signalEntered;
    let release;
    const entered = new Promise(resolve => { signalEntered = resolve; });
    const blocked = new Promise(resolve => { release = resolve; });
    const originalCreate = expensePeopleRepository.createAssociations.bind(expensePeopleRepository);
    let calls = 0;
    jest.spyOn(expensePeopleRepository, 'createAssociations').mockImplementation(async (...args) => {
      const associations = await originalCreate(...args);
      if (++calls === 1) {
        signalEntered();
        await blocked;
        throw new Error('Synthetic concurrent failure');
      }
      return associations;
    });
    const data = { date: '2090-02-01', amount: 42.25, type: 'Tax - Medical', method: 'Debit' };
    try {
      const failed = expenseService.createExpenseWithPeople(
        { ...data, place: 'TX_ROLLBACK_CONCURRENT_FAILED' }, [{ personId: person.id, amount: 42.25 }]
      );
      const failure = expect(failed).rejects.toThrow('Synthetic concurrent failure');
      await entered;
      jest.spyOn(peopleRepository, 'findById').mockResolvedValue(person);
      const successful = expenseService.createExpenseWithPeople(
        { ...data, place: 'TX_ROLLBACK_CONCURRENT_SUCCESS' }, [{ personId: person.id, amount: 42.25 }]
      );
      let successSettled = false;
      successful.then(() => { successSettled = true; }, () => { successSettled = true; });
      await new Promise(resolve => setImmediate(resolve));
      expect(peopleRepository.findById).toHaveBeenCalledWith(person.id);
      expect(successSettled).toBe(false);
      expect(calls).toBe(1);
      release();
      await failure;
      const result = await successful;
      expect(result.people).toEqual([expect.objectContaining({ id: person.id, amount: 42.25 })]);
      expect(await dbAll(db, 'SELECT place FROM expenses WHERE place LIKE ? ORDER BY place', ['TX_ROLLBACK_CONCURRENT_%']))
        .toEqual([{ place: 'TX_ROLLBACK_CONCURRENT_SUCCESS' }]);
    } finally {
      release();
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('nested creation is rejected before writes or broadcasts', async () => {
    const person = await peopleRepository.create({ name: 'TX_SYNTHETIC_NESTED' });
    const broadcast = jest.fn().mockResolvedValue(undefined);
    activityLogService.setSseService({ broadcast });
    const logEvent = jest.spyOn(activityLogService, 'logEvent');
    try {
      await withTransaction(db, async () => {
        await expect(expenseService.createExpenseWithPeople({
          date: '2090-02-01', place: 'TX_ROLLBACK_PEOPLE_NESTED',
          amount: 42.25, type: 'Tax - Medical', method: 'Debit'
        }, [{ personId: person.id, amount: 42.25 }])).rejects.toThrow(
          'Creating an expense with people requires its own transaction'
        );
      });
      expect(await dbAll(db, 'SELECT id FROM expenses WHERE place = ?', ['TX_ROLLBACK_PEOPLE_NESTED'])).toEqual([]);
      expect(await dbAll(db, 'SELECT id FROM expense_people WHERE person_id = ?', [person.id])).toEqual([]);
      expect(logEvent).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
    } finally {
      await new Promise((resolve, reject) => db.run('DELETE FROM people WHERE id = ?', [person.id], err => err ? reject(err) : resolve()));
    }
  });

  test('createExpense with future months rolls back inserted expenses and card balance on failure', async () => {
    const cardBefore = await dbGet(
      db,
      "SELECT id, current_balance FROM payment_methods WHERE display_name = 'Credit Card'"
    );
    expect(cardBefore).toBeTruthy();

    const originalCreate = expenseRepository.create.bind(expenseRepository);
    let createCalls = 0;

    jest.spyOn(expenseRepository, 'create').mockImplementation(async (expense, dbConnection = null) => {
      createCalls += 1;
      if (createCalls === 2) {
        throw new Error('Injected create failure');
      }
      return originalCreate(expense, dbConnection);
    });

    await expect(
      expenseService.createExpense(
        {
          date: '2026-05-10',
          place: 'TX_ROLLBACK_CARD_TEST',
          notes: 'transaction rollback verification',
          amount: 42.25,
          type: 'Groceries',
          method: 'Credit Card'
        },
        2
      )
    ).rejects.toThrow('Failed to create future expenses. Please try again.');

    const createdRows = await dbAll(
      db,
      "SELECT id FROM expenses WHERE place = 'TX_ROLLBACK_CARD_TEST'"
    );
    expect(createdRows).toHaveLength(0);

    const cardAfter = await dbGet(
      db,
      "SELECT current_balance FROM payment_methods WHERE id = ?",
      [cardBefore.id]
    );
    expect(cardAfter.current_balance).toBe(cardBefore.current_balance);
  });

  test('updateExpense with future months rolls back updated row and card balance on failure', async () => {
    const originalExpense = await expenseService.createExpense(
      {
        date: '2026-04-10',
        place: 'TX_ROLLBACK_UPDATE_ORIGINAL',
        notes: 'before update',
        amount: 20.0,
        type: 'Groceries',
        method: 'Credit Card'
      },
      0
    );

    const cardBefore = await dbGet(
      db,
      "SELECT id, current_balance FROM payment_methods WHERE display_name = 'Credit Card'"
    );
    expect(cardBefore).toBeTruthy();

    jest.spyOn(expenseRepository, 'create').mockImplementation(async (expense, dbConnection = null) => {
      throw new Error('Injected update-future create failure');
    });

    await expect(
      expenseService.updateExpense(
        originalExpense.id,
        {
          date: '2026-04-11',
          place: 'TX_ROLLBACK_UPDATE_CHANGED',
          notes: 'after update',
          amount: 55.0,
          type: 'Groceries',
          method: 'Credit Card'
        },
        2
      )
    ).rejects.toThrow('Failed to create future expenses. Please try again.');

    const reloaded = await expenseRepository.findById(originalExpense.id);
    expect(reloaded.place).toBe('TX_ROLLBACK_UPDATE_ORIGINAL');
    expect(reloaded.amount).toBe(20);
    expect(reloaded.date).toBe('2026-04-10');

    const changedRows = await dbAll(
      db,
      "SELECT id FROM expenses WHERE place = 'TX_ROLLBACK_UPDATE_CHANGED'"
    );
    expect(changedRows).toHaveLength(0);

    const cardAfter = await dbGet(
      db,
      "SELECT current_balance FROM payment_methods WHERE id = ?",
      [cardBefore.id]
    );
    expect(cardAfter.current_balance).toBe(cardBefore.current_balance);
  });
});
