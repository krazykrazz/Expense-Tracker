/**
 * GET /api/expenses/tax-deductible: what the Tax Deductible screen needs to edit an expense
 */

const { describe, test, expect, beforeAll, afterAll } = require('@jest/globals');
const express = require('express');
const request = require('supertest');
const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');

let db;
let app;

const runSql = (sql, params) => new Promise((resolve, reject) => {
  db.run(sql, params, function (err) {
    if (err) reject(err);
    else resolve(this);
  });
});

beforeAll(async () => {
  db = await createIsolatedTestDb();
  require('../database/db').getDatabase = () => Promise.resolve(db);

  app = express();
  app.use(express.json());
  app.use('/api', require('../routes/expenseRoutes'));
});

afterAll(() => cleanupIsolatedTestDb(db));

describe('GET /api/expenses/tax-deductible', () => {
  test('returns the payment method ID and posted date of an unassigned medical expense', async () => {
    const card = await runSql(
      'INSERT INTO payment_methods (type, display_name, full_name, is_active) VALUES (?, ?, ?, ?)',
      ['credit_card', 'Old Card', 'Old Rewards Card', 0]
    );
    await runSql(
      `INSERT INTO expenses (date, posted_date, place, type, amount, method, payment_method_id, week)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['2026-03-05', '2026-03-07', 'Clinic', 'Tax - Medical', 40, 'Old Card', card.lastID, 1]
    );

    const res = await request(app).get('/api/expenses/tax-deductible?year=2026&groupByPerson=true').expect(200);

    expect(res.body.unassignedExpenses.providers[0].expenses).toEqual([
      expect.objectContaining({ posted_date: '2026-03-07', payment_method_id: card.lastID })
    ]);
  });
});
