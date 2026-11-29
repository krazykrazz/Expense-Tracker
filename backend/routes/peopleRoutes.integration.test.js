/**
 * Integration: people routes -> controller -> peopleService -> real SQLite, for the errors the client sees (R9).
 * people.name is UNIQUE, so a duplicate surfaces as SQLite's constraint error: it must reach the user as a readable
 * 409, not as a generic 500 or a raw database message.
 */
const request = require('supertest');
const express = require('express');
const { getDatabase } = require('../database/db');
const peopleRoutes = require('../routes/peopleRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { runSql } = require('../test/activityLogTestHelpers');

const app = express();
app.use(express.json());
app.use('/api/people', peopleRoutes);
app.use(errorHandler);

describe('people endpoints: errors against the real database', () => {
  let db;

  const cleanup = () => runSql(db, "DELETE FROM people WHERE name LIKE 'Test_%'");

  beforeAll(async () => { db = await getDatabase(); });
  beforeEach(cleanup);
  afterEach(cleanup);

  test('creating a second person with the same name is a 409 naming the person', async () => {
    await request(app).post('/api/people').send({ name: 'Test_Dup' }).expect(201);

    const res = await request(app).post('/api/people').send({ name: 'Test_Dup' });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'A person named "Test_Dup" already exists' });
  });

  test('renaming a person to a name that exists is a 409', async () => {
    await request(app).post('/api/people').send({ name: 'Test_First' }).expect(201);
    const second = await request(app).post('/api/people').send({ name: 'Test_Second' }).expect(201);

    const res = await request(app).put(`/api/people/${second.body.id}`).send({ name: 'Test_First' });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'A person named "Test_First" already exists' });
  });

  test('the service validation (length, future date) is a 400 with its message', async () => {
    const tooLong = await request(app).post('/api/people').send({ name: `Test_${'x'.repeat(100)}` });
    const future = await request(app).post('/api/people').send({ name: 'Test_Future', dateOfBirth: '2999-01-01' });

    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toEqual({ error: 'Name must not exceed 100 characters' });
    expect(future.status).toBe(400);
    expect(future.body).toEqual({ error: 'Date of birth cannot be in the future' });
  });

  test('deleting a person who does not exist is a 404, and deleting an existing one succeeds once', async () => {
    const created = await request(app).post('/api/people').send({ name: 'Test_Gone' }).expect(201);

    await request(app).delete(`/api/people/${created.body.id}`).expect(200);
    const again = await request(app).delete(`/api/people/${created.body.id}`);

    expect(again.status).toBe(404);
    expect(again.body).toEqual({ error: 'Person not found' });
  });
});
