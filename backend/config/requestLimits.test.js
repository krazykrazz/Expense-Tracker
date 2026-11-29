const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');
const { BANK_FILE_IMPORT_PATH, BANK_FILE_IMPORT_LIMIT } = require('./requestLimits');

describe('bank file import body limit', () => {
  // Same order as server.js: the import routes' larger parser first, then the default one
  const app = express();
  app.use(BANK_FILE_IMPORT_PATH, bodyParser.json({ limit: BANK_FILE_IMPORT_LIMIT }));
  app.use(bodyParser.json());
  app.use((req, res) => res.json({ bytes: req.body.csv.length }));

  const csv = 'x'.repeat(500 * 1024);

  test.each([
    '/api/plaid/accounts/7/import-file',
    '/api/plaid/payment-methods/9/import-file'
  ])('accepts a 500 kB CSV on %s', async (url) => {
    const res = await request(app).post(url).send({ csv });

    expect(res.status).toBe(200);
    expect(res.body.bytes).toBe(csv.length);
  });

  test('every other route keeps the 100 kB default', async () => {
    const res = await request(app).post('/api/plaid/inbox/1/add').send({ csv });

    expect(res.status).toBe(413);
  });
});
