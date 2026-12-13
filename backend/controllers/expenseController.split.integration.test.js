/**
 * POST /api/expenses/split: one receipt entered as several expenses, one per category
 */

const { describe, test, expect, beforeAll, afterAll, beforeEach } = require('@jest/globals');
const express = require('express');
const request = require('supertest');
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');

let db;
let app;

beforeAll(async () => {
  db = await createIsolatedTestDb();
  const dbModule = require('../database/db');
  dbModule.getDatabase = () => Promise.resolve(db);

  app = express();
  app.use(express.json());
  app.use('/api', require('../routes/expenseRoutes'));
  app.use(require('../middleware/errorHandler').errorHandler);
});

afterAll(() => {
  cleanupIsolatedTestDb(db);
});

const countExpenses = () => new Promise((resolve, reject) => {
  db.get('SELECT COUNT(*) AS n FROM expenses', (err, row) => (err ? reject(err) : resolve(row.n)));
});

const receipt = {
  date: '2026-12-13',
  place: 'Costco',
  method: 'Cash',
  parts: [
    { type: 'Groceries', amount: 80.25, notes: 'Food' },
    { type: 'Housing', amount: 19.75 }
  ]
};

describe('POST /api/expenses/split', () => {
  beforeEach(() => new Promise((resolve, reject) => db.run('DELETE FROM expenses', err => (err ? reject(err) : resolve()))));

  test('creates an expense per part and answers 201 with them', async () => {
    const res = await request(app).post('/api/expenses/split').send(receipt).expect(201);

    expect(res.body.expenses.map(e => [e.place, e.type, e.amount])).toEqual([['Costco', 'Groceries', 80.25], ['Costco', 'Housing', 19.75]]);
    expect(await countExpenses()).toBe(2);
  });

  test('answers 400 with the reason and creates nothing when a part is invalid', async () => {
    const res = await request(app)
      .post('/api/expenses/split')
      .send({ ...receipt, parts: [receipt.parts[0], { type: 'Housing', amount: -5 }] })
      .expect(400);

    expect(res.body.error).toMatch(/positive number/);
    expect(await countExpenses()).toBe(0);
  });

  test('answers 400 for a split with fewer than two parts', async () => {
    const res = await request(app).post('/api/expenses/split').send({ ...receipt, parts: [receipt.parts[0]] }).expect(400);

    expect(res.body.error).toBe('A split needs at least two parts');
  });
});
