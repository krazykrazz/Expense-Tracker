const { errorHandler, asyncHandler, sendServerError } = require('./errorHandler');
const { fail } = require('../utils/httpError');
const logger = require('../config/logger');

// Mock the logger
jest.mock('../config/logger', () => ({
  error: jest.fn()
}));

describe('errorHandler', () => {
  let req, res, next;

  beforeEach(() => {
    req = {
      path: '/api/test',
      method: 'GET'
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    next = jest.fn();
    logger.error.mockClear();
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    delete process.env.NODE_ENV;
  });

  describe('errorHandler middleware', () => {
    it('should log error with message, stack, status, path, and method', () => {
      const error = new Error('Test error');
      errorHandler(error, req, res, next);

      expect(logger.error).toHaveBeenCalledWith('Error occurred:', {
        message: 'Test error',
        stack: expect.stringContaining('Test error'),
        statusCode: 500,
        path: '/api/test',
        method: 'GET'
      });
    });

    it('should use error statusCode if provided', () => {
      const error = new Error('Not found');
      error.statusCode = 404;
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Not found'
      });
    });

    it('should use error status if statusCode not provided', () => {
      const error = new Error('Bad request');
      error.status = 400;
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Bad request'
      });
    });

    it('should default to 500 with a generic message if no status provided', () => {
      const error = new Error('SQLITE_ERROR: no such table: secrets');
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Internal server error'
      });
    });

    it.each([400, 404, 409, 413])('should show the specific message of a %i', (status) => {
      const error = Object.assign(new Error('Something the user can fix'), { statusCode: status });
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json).toHaveBeenCalledWith({ error: 'Something the user can fix' });
    });

    it.each([
      ['a 500', 500],
      ['a 502', 502],
      ['a 503', 503]
    ])('should hide the message of %s that is not meant for the user, and still log it', (_, status) => {
      process.env.NODE_ENV = 'production';
      const error = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), { statusCode: status });
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' });
      expect(logger.error).toHaveBeenCalledWith('Error occurred:', expect.objectContaining({ message: 'connect ECONNREFUSED 10.0.0.5:5432', statusCode: status }));
    });

    it('should show a 5xx message the service marked as meant for the user (fail() / expose)', () => {
      process.env.NODE_ENV = 'production';
      errorHandler(fail('The bank needs you to log in again. Use Reconnect.', 502, { plaidErrorCode: 'ITEM_LOGIN_REQUIRED' }), req, res, next);

      expect(res.status).toHaveBeenCalledWith(502);
      expect(res.json).toHaveBeenCalledWith({ error: 'The bank needs you to log in again. Use Reconnect.' });
    });

    it('should show the message of a 5xx in development, with its stack', () => {
      process.env.NODE_ENV = 'development';
      const error = Object.assign(new Error('Real cause'), { statusCode: 500 });
      errorHandler(error, req, res, next);

      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Real cause', stack: expect.any(String) }));
    });

    it('should include stack trace in development mode', () => {
      process.env.NODE_ENV = 'development';
      const error = new Error('Dev error');
      error.stack = 'Error: Dev error\n    at test.js:1:1';
      errorHandler(error, req, res, next);

      expect(logger.error).toHaveBeenCalledWith('Error occurred:', {
        message: 'Dev error',
        stack: 'Error: Dev error\n    at test.js:1:1',
        statusCode: 500,
        path: '/api/test',
        method: 'GET'
      });
      expect(res.json).toHaveBeenCalledWith({
        error: 'Dev error',
        stack: 'Error: Dev error\n    at test.js:1:1',
        details: undefined
      });
    });

    it('should log the stack but not send it to the client in production mode', () => {
      process.env.NODE_ENV = 'production';
      const error = new Error('Prod error');
      error.stack = 'Error: Prod error\n    at test.js:1:1';
      errorHandler(error, req, res, next);

      expect(logger.error).toHaveBeenCalledWith('Error occurred:', {
        message: 'Prod error',
        stack: 'Error: Prod error\n    at test.js:1:1',
        statusCode: 500,
        path: '/api/test',
        method: 'GET'
      });
      expect(res.json).toHaveBeenCalledWith({
        error: 'Internal server error'
      });
    });

    it('should include error details in development mode', () => {
      process.env.NODE_ENV = 'development';
      const error = new Error('Validation error');
      error.details = { field: 'email', issue: 'invalid format' };
      errorHandler(error, req, res, next);

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Validation error',
          details: { field: 'email', issue: 'invalid format' }
        })
      );
      // Stack should be present in development
      expect(res.json.mock.calls[0][0]).toHaveProperty('stack');
    });

    it('should handle errors without message', () => {
      const error = new Error();
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Internal server error'
      });
    });

    it('should handle non-Error objects', () => {
      const error = { message: 'String error', statusCode: 400 };
      errorHandler(error, req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'String error'
      });
    });
  });

  describe('sendServerError', () => {
    it('answers 500 with a generic message, logs the cause, and does not echo the exception text', () => {
      sendServerError(req, res, new Error('SQLITE_ERROR: no such table: expenses at C:\\data\\db.sqlite'));

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' });
      expect(logger.error).toHaveBeenCalledWith('Error occurred:', expect.objectContaining({
        message: expect.stringContaining('no such table'),
        statusCode: 500,
        path: '/api/test'
      }));
    });

    it('stays 500 even when the error carries another status, and shows an exposed message', () => {
      sendServerError(req, res, fail('Plaid needs you to log in again', 502));

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Plaid needs you to log in again' });
    });
  });

  describe('asyncHandler wrapper', () => {
    it('should call the wrapped function', async () => {
      const mockFn = jest.fn().mockResolvedValue('success');
      const wrappedFn = asyncHandler(mockFn);

      await wrappedFn(req, res, next);

      expect(mockFn).toHaveBeenCalledWith(req, res, next);
    });

    it('should pass through successful results', async () => {
      const mockFn = jest.fn(async (req, res) => {
        res.json({ success: true });
      });
      const wrappedFn = asyncHandler(mockFn);

      await wrappedFn(req, res, next);

      expect(mockFn).toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it('should catch async errors and pass to next', async () => {
      const error = new Error('Async error');
      const mockFn = jest.fn().mockRejectedValue(error);
      const wrappedFn = asyncHandler(mockFn);

      await wrappedFn(req, res, next);

      expect(mockFn).toHaveBeenCalledWith(req, res, next);
      expect(next).toHaveBeenCalledWith(error);
    });

    it('should handle Promise rejection', async () => {
      const error = new Error('Promise rejection');
      const mockFn = jest.fn(() => Promise.reject(error));
      const wrappedFn = asyncHandler(mockFn);

      await wrappedFn(req, res, next);

      expect(next).toHaveBeenCalledWith(error);
    });

    it('should work with multiple async handlers', async () => {
      const mockFn1 = jest.fn().mockResolvedValue('first');
      const mockFn2 = jest.fn().mockResolvedValue('second');
      
      const wrappedFn1 = asyncHandler(mockFn1);
      const wrappedFn2 = asyncHandler(mockFn2);

      await wrappedFn1(req, res, next);
      await wrappedFn2(req, res, next);

      expect(mockFn1).toHaveBeenCalled();
      expect(mockFn2).toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });
  });
});
