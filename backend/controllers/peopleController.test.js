/**
 * peopleController through its routes and the central error handler (the controller uses asyncHandler and throws
 * typed errors, R9): the service is mocked, the HTTP status and body are what the client sees.
 */
const request = require('supertest');
const express = require('express');

jest.mock('../services/peopleService');
jest.mock('../config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const peopleService = require('../services/peopleService');
const peopleRoutes = require('../routes/peopleRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

const app = express();
app.use(express.json());
app.use('/api/people', peopleRoutes);
app.use(errorHandler);

const GENERIC = { error: 'Internal server error' };

describe('PeopleController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/people', () => {
    test('should return all people successfully', async () => {
      const mockPeople = [
        { id: 1, name: 'John Doe', dateOfBirth: '1990-01-15', createdAt: '2025-01-01', updatedAt: '2025-01-01' },
        { id: 2, name: 'Jane Smith', dateOfBirth: null, createdAt: '2025-01-01', updatedAt: '2025-01-01' }
      ];
      peopleService.getAllPeople.mockResolvedValue(mockPeople);

      const res = await request(app).get('/api/people');

      expect(peopleService.getAllPeople).toHaveBeenCalled();
      expect(res.status).toBe(200);
      expect(res.body).toEqual(mockPeople);
    });

    test('should return empty array when no people exist', async () => {
      peopleService.getAllPeople.mockResolvedValue([]);

      const res = await request(app).get('/api/people');

      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    test('an unexpected service error is a 500 that does not echo the internal message', async () => {
      peopleService.getAllPeople.mockRejectedValue(new Error('Database connection failed'));

      const res = await request(app).get('/api/people');

      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERIC);
    });
  });

  describe('POST /api/people', () => {
    test('should create person with name and date of birth', async () => {
      const mockPerson = { id: 1, name: 'John Doe', dateOfBirth: '1990-01-15', createdAt: '2025-01-01', updatedAt: '2025-01-01' };
      peopleService.createPerson.mockResolvedValue(mockPerson);

      const res = await request(app).post('/api/people').send({ name: 'John Doe', dateOfBirth: '1990-01-15' });

      expect(peopleService.createPerson).toHaveBeenCalledWith('John Doe', '1990-01-15', null);
      expect(res.status).toBe(201);
      expect(res.body).toEqual(mockPerson);
    });

    test('should create person with name only (no date of birth)', async () => {
      const mockPerson = { id: 2, name: 'Jane Smith', dateOfBirth: null, createdAt: '2025-01-01', updatedAt: '2025-01-01' };
      peopleService.createPerson.mockResolvedValue(mockPerson);

      const res = await request(app).post('/api/people').send({ name: 'Jane Smith' });

      expect(peopleService.createPerson).toHaveBeenCalledWith('Jane Smith', null, null);
      expect(res.status).toBe(201);
      expect(res.body).toEqual(mockPerson);
    });

    test('should create person with empty date of birth', async () => {
      const mockPerson = { id: 3, name: 'Bob Johnson', dateOfBirth: null, createdAt: '2025-01-01', updatedAt: '2025-01-01' };
      peopleService.createPerson.mockResolvedValue(mockPerson);

      const res = await request(app).post('/api/people').send({ name: 'Bob Johnson', dateOfBirth: '' });

      expect(peopleService.createPerson).toHaveBeenCalledWith('Bob Johnson', null, null);
      expect(res.status).toBe(201);
    });

    test('passes the originating tab to the service', async () => {
      peopleService.createPerson.mockResolvedValue({ id: 4, name: 'Tab Person' });

      await request(app).post('/api/people').set('X-Tab-ID', 'tab-7').send({ name: 'Tab Person' });

      expect(peopleService.createPerson).toHaveBeenCalledWith('Tab Person', null, 'tab-7');
    });

    test.each([
      ['name is missing', { dateOfBirth: '1990-01-15' }, 'Name is required and cannot be empty'],
      ['name is an empty string', { name: '', dateOfBirth: '1990-01-15' }, 'Name is required and cannot be empty'],
      ['name is only whitespace', { name: '   ', dateOfBirth: '1990-01-15' }, 'Name is required and cannot be empty'],
      ['the date format is wrong', { name: 'John Doe', dateOfBirth: '01/15/1990' }, 'Date of birth must be in YYYY-MM-DD format'],
      ['the date is not a real date', { name: 'John Doe', dateOfBirth: '1990-13-45' }, 'Invalid date of birth']
    ])('should return 400 when %s', async (_, body, message) => {
      const res = await request(app).post('/api/people').send(body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: message });
      expect(peopleService.createPerson).not.toHaveBeenCalled();
    });

    test('a typed validation error from the service is a 400 with its message', async () => {
      peopleService.createPerson.mockRejectedValue(fail('Name must not exceed 100 characters', 400));

      const res = await request(app).post('/api/people').send({ name: 'John Doe' });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Name must not exceed 100 characters' });
    });

    test('a duplicate name (the service maps the UNIQUE error) is a 409 with a readable message', async () => {
      peopleService.createPerson.mockRejectedValue(fail('A person named "John Doe" already exists', 409));

      const res = await request(app).post('/api/people').send({ name: 'John Doe' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'A person named "John Doe" already exists' });
    });

    test('an unexpected error is a 500, no longer reported as a 400 with the internal message', async () => {
      peopleService.createPerson.mockRejectedValue(new Error('SQLITE_ERROR: disk I/O error'));

      const res = await request(app).post('/api/people').send({ name: 'John Doe' });

      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERIC);
    });
  });

  describe('PUT /api/people/:id', () => {
    test('should update person successfully', async () => {
      const mockPerson = { id: 1, name: 'John Updated', dateOfBirth: '1990-01-15', createdAt: '2025-01-01', updatedAt: '2025-01-02' };
      peopleService.updatePerson.mockResolvedValue(mockPerson);

      const res = await request(app).put('/api/people/1').send({ name: 'John Updated', dateOfBirth: '1990-01-15' });

      expect(peopleService.updatePerson).toHaveBeenCalledWith(1, 'John Updated', '1990-01-15', null);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(mockPerson);
    });

    test('should update person with null date of birth', async () => {
      peopleService.updatePerson.mockResolvedValue({ id: 1, name: 'John Updated', dateOfBirth: null });

      const res = await request(app).put('/api/people/1').send({ name: 'John Updated', dateOfBirth: '' });

      expect(peopleService.updatePerson).toHaveBeenCalledWith(1, 'John Updated', null, null);
      expect(res.status).toBe(200);
    });

    test.each([
      ['the person id is not a number', '/api/people/invalid', { name: 'John Updated' }, 'Invalid person ID'],
      ['name is missing', '/api/people/1', { dateOfBirth: '1990-01-15' }, 'Name is required and cannot be empty'],
      ['the date format is wrong', '/api/people/1', { name: 'John Updated', dateOfBirth: '01/15/1990' }, 'Date of birth must be in YYYY-MM-DD format']
    ])('should return 400 when %s', async (_, url, body, message) => {
      const res = await request(app).put(url).send(body);

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: message });
      expect(peopleService.updatePerson).not.toHaveBeenCalled();
    });

    test('should return 404 when person not found', async () => {
      peopleService.updatePerson.mockResolvedValue(null);

      const res = await request(app).put('/api/people/999').send({ name: 'John Updated' });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Person not found' });
    });

    test('renaming to a name that exists is a 409', async () => {
      peopleService.updatePerson.mockRejectedValue(fail('A person named "Jane" already exists', 409));

      const res = await request(app).put('/api/people/1').send({ name: 'Jane' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'A person named "Jane" already exists' });
    });

    test('an unexpected error is a 500 with a generic message', async () => {
      peopleService.updatePerson.mockRejectedValue(new Error('SQLITE_ERROR: disk I/O error'));

      const res = await request(app).put('/api/people/1').send({ name: 'John Updated' });

      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERIC);
    });
  });

  describe('DELETE /api/people/:id', () => {
    test('should delete person successfully', async () => {
      peopleService.deletePerson.mockResolvedValue({ success: true, message: 'Person deleted successfully.' });

      const res = await request(app).delete('/api/people/1');

      expect(peopleService.deletePerson).toHaveBeenCalledWith(1, null);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        message: 'Person deleted successfully',
        warning: 'All associated medical expense assignments have been removed'
      });
    });

    test('should return 400 for invalid person ID', async () => {
      const res = await request(app).delete('/api/people/invalid');

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid person ID' });
    });

    // The service answers { success: false } (an object, always truthy) rather than null, so the old
    // `if (!deleted)` never fired and deleting a person that doesn't exist reported success
    test('should return 404 when the person does not exist', async () => {
      peopleService.deletePerson.mockResolvedValue({ success: false, message: 'Person not found' });

      const res = await request(app).delete('/api/people/999');

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Person not found' });
    });

    test('a delete the repository reports as failed is a 500, not a success', async () => {
      peopleService.deletePerson.mockResolvedValue({ success: false, message: 'Failed to delete person' });

      const res = await request(app).delete('/api/people/1');

      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERIC);
    });

    test('an unexpected service error is a 500 with a generic message', async () => {
      peopleService.deletePerson.mockRejectedValue(new Error('Database error'));

      const res = await request(app).delete('/api/people/1');

      expect(res.status).toBe(500);
      expect(res.body).toEqual(GENERIC);
    });
  });
});
