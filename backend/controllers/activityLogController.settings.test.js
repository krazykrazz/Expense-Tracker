const activityLogController = require('./activityLogController');
const settingsService = require('../services/settingsService');
const logger = require('../config/logger');

jest.mock('../services/settingsService');
jest.mock('../config/logger');

describe('Activity Log Controller settings handlers', () => {
  let req;
  let res;

  beforeEach(() => {
    req = { body: {} };
    res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };
    jest.clearAllMocks();
  });

  test('getSettings returns current settings', async () => {
    const settings = { maxAgeDays: 90, maxCount: 1000 };
    settingsService.getRetentionSettings.mockResolvedValue(settings);

    await activityLogController.getSettings(req, res);

    expect(settingsService.getRetentionSettings).toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(settings);
    expect(res.status).not.toHaveBeenCalled();
  });

  test('getSettings propagates unexpected service failures to the route wrapper', async () => {
    const error = new Error('synthetic service failure');
    settingsService.getRetentionSettings.mockRejectedValue(error);

    await expect(activityLogController.getSettings(req, res)).rejects.toBe(error);
    expect(res.json).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  test.each([
    [{ maxCount: 500 }, 'Missing required field: maxAgeDays'],
    [{ maxAgeDays: 60 }, 'Missing required field: maxCount'],
    [{ maxAgeDays: null, maxCount: 500 }, 'Missing required field: maxAgeDays'],
    [{ maxAgeDays: 60, maxCount: undefined }, 'Missing required field: maxCount'],
    [undefined, 'Missing required field: maxAgeDays']
  ])('updateSettings rejects missing request fields', async (body, message) => {
    req.body = body;

    await expect(activityLogController.updateSettings(req, res)).rejects.toMatchObject({
      message,
      statusCode: 400
    });

    expect(settingsService.updateRetentionSettings).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  test('updateSettings propagates service validation failures', async () => {
    req.body = { maxAgeDays: 5, maxCount: 500 };
    const error = new Error('maxAgeDays must be between 7 and 365');
    settingsService.updateRetentionSettings.mockRejectedValue(error);

    await expect(activityLogController.updateSettings(req, res)).rejects.toBe(error);
    expect(settingsService.updateRetentionSettings).toHaveBeenCalledWith(5, 500);
    expect(res.json).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  test('updateSettings returns the established success payload', async () => {
    req.body = { maxAgeDays: 60, maxCount: 500 };
    const updatedSettings = { maxAgeDays: 60, maxCount: 500 };
    settingsService.updateRetentionSettings.mockResolvedValue(updatedSettings);

    await activityLogController.updateSettings(req, res);

    expect(settingsService.updateRetentionSettings).toHaveBeenCalledWith(60, 500);
    expect(logger.info).toHaveBeenCalledWith('Retention settings updated via API:', updatedSettings);
    expect(res.json).toHaveBeenCalledWith({
      maxAgeDays: 60,
      maxCount: 500,
      message: 'Retention settings updated successfully'
    });
    expect(res.status).not.toHaveBeenCalled();
  });

  test('updateSettings propagates unexpected service failures to the route wrapper', async () => {
    req.body = { maxAgeDays: 60, maxCount: 500 };
    const error = new Error('synthetic service failure');
    settingsService.updateRetentionSettings.mockRejectedValue(error);

    await expect(activityLogController.updateSettings(req, res)).rejects.toBe(error);
    expect(res.json).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });
});
