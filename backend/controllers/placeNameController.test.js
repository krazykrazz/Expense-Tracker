/**
 * placeNameController through its routes, the real placeNameService and the central errorHandler: the repository is
 * mocked; the HTTP status and body are what the client sees.
 */
const request = require('supertest');
const express = require('express');

jest.mock('../repositories/placeNameRepository');
jest.mock('../services/activityLogService');
jest.mock('../config/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const placeNameRepository = require('../repositories/placeNameRepository');
const placeNameRoutes = require('../routes/placeNameRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api/expenses/place-names', placeNameRoutes);
app.use(errorHandler);

const standardize = (body) => request(app).post('/api/expenses/place-names/standardize').send(body);

describe('place name routes', () => {
  beforeEach(() => jest.clearAllMocks());

  test('GET /analyze returns the similarity groups', async () => {
    placeNameRepository.getAllPlaceNames.mockResolvedValue([
      { place: 'Costco', count: 5 },
      { place: 'costco', count: 2 },
      { place: 'Walmart', count: 1 },
    ]);

    const res = await request(app).get('/api/expenses/place-names/analyze');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      groups: [{
        id: 'group-1',
        suggestedCanonical: 'Costco',
        totalCount: 7,
        variations: [{ name: 'Costco', count: 5 }, { name: 'costco', count: 2 }],
      }],
      totalGroups: 1,
      totalExpenses: 8,
    });
  });

  test('POST /standardize applies the updates and returns the count', async () => {
    placeNameRepository.updatePlaceNamesTransaction.mockResolvedValue(2);
    const updates = [{ from: ['costco'], to: 'Costco' }];

    const res = await standardize({ updates });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      updatedCount: 2,
      message: 'Successfully standardized 2 expense records',
    });
    expect(placeNameRepository.updatePlaceNamesTransaction).toHaveBeenCalledWith(updates);
  });

  test('POST /standardize without updates is a 400', async () => {
    const res = await standardize({});

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'updates array is required' });
    expect(placeNameRepository.updatePlaceNamesTransaction).not.toHaveBeenCalled();
  });

  test.each([
    ['not an array', 'costco', 'Updates must be an array'],
    ['empty', [], 'Updates array cannot be empty'],
    ['a non-object update', ['costco'], 'Update at index 0 must be an object'],
    ['an empty from', [{ from: [], to: 'Costco' }], "Update at index 0: 'from' array cannot be empty"],
    ['a blank to', [{ from: ['costco'], to: '  ' }], "Update at index 0: 'to' cannot be empty or whitespace"],
    ['a non-string from entry', [{ from: [1], to: 'Costco' }], "Update at index 0: 'from[0]' must be a string"],
  ])('POST /standardize with %s updates is a 400 naming the problem', async (_, updates, message) => {
    const res = await standardize({ updates });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: message });
    expect(placeNameRepository.updatePlaceNamesTransaction).not.toHaveBeenCalled();
  });

  test('POST /standardize without a JSON body is a 400', async () => {
    const res = await request(app).post('/api/expenses/place-names/standardize');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'updates array is required' });
  });

  // The old controller turned any error whose text contained "must be" or "cannot be" into a 400 showing that text
  test.each([
    ['SQLITE_BUSY: database is locked'],
    ['Transaction failed: CHECK constraint failed: place must be set'],
  ])('a database failure while standardizing (%s) is a generic 500', async (message) => {
    placeNameRepository.updatePlaceNamesTransaction.mockRejectedValue(new Error(message));

    const res = await standardize({ updates: [{ from: ['costco'], to: 'Costco' }] });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  test('a database failure while analyzing is a generic 500', async () => {
    placeNameRepository.getAllPlaceNames.mockRejectedValue(new Error('SQLITE_ERROR: no such table: expenses'));

    const res = await request(app).get('/api/expenses/place-names/analyze');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });
});