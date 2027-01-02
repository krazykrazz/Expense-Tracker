jest.mock('../repositories/expenseRepository');

const expenseRepository = require('../repositories/expenseRepository');
const spendingPatternsService = require('./spendingPatternsService');
const anomalyDetectionService = require('./anomalyDetectionService');
const merchantAnalyticsService = require('./merchantAnalyticsService');

// 9 pm in the default business time zone on January 31, already February 1 in UTC
const LAST_EVENING_OF_JANUARY = new Date('2027-02-01T02:00:00Z');

describe('analytics date windows at a month end', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(LAST_EVENING_OF_JANUARY);
    expenseRepository.findByDateRange.mockResolvedValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.resetAllMocks();
  });

  test('recurring pattern detection reads through the business day', async () => {
    jest.spyOn(spendingPatternsService, 'checkDataSufficiency')
      .mockResolvedValue({ availableFeatures: { recurringPatterns: true } });

    await spendingPatternsService.getRecurringPatterns();

    expect(expenseRepository.findByDateRange).toHaveBeenCalledWith('2024-01-31', '2027-02-01');
  });

  test('anomaly detection reads through the business day', async () => {
    await anomalyDetectionService.detectAnomalies();

    expect(expenseRepository.findByDateRange).toHaveBeenCalledWith('2026-01-31', '2027-02-01');
  });

  test('day-of-week analysis reads through the business day', async () => {
    await spendingPatternsService.getDayOfWeekPatterns();

    expect(expenseRepository.findByDateRange).toHaveBeenCalledWith('2024-01-31', '2027-02-01');
  });

  test('seasonal analysis stays in the business month', async () => {
    await spendingPatternsService.getSeasonalAnalysis(2);

    expect(expenseRepository.findByDateRange).toHaveBeenCalledWith('2026-12-01', '2027-02-01');
  });

  test.each([
    ['2027-05-31', '2027-02-28'],
    ['2027-12-31', '2027-09-30'],
    ['2028-05-30', '2028-02-29']
  ])('on %s the last 3 months of merchant spending start on %s', (today, start) => {
    jest.setSystemTime(new Date(`${today}T12:00:00Z`));

    expect(merchantAnalyticsService.calculateDateFilter('3months')).toEqual({ startDate: start, endDate: today });
  });

  test.each([
    ['2027-01-31', 'monthly', '2027-02-28'],
    ['2028-01-31', 'monthly', '2028-02-29'],
    ['2027-03-31', 'monthly', '2027-04-30'],
    ['2027-12-31', 'monthly', '2028-01-31'],
    ['2027-01-31', 'weekly', '2027-02-07'],
    ['2027-01-31', 'bi-weekly', '2027-02-14']
  ])('a pattern last seen %s, %s, is next expected %s', (lastDate, frequency, expected) => {
    expect(spendingPatternsService._calculateNextExpected(lastDate, frequency)).toBe(expected);
  });
});
