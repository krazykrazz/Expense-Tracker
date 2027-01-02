jest.mock('../repositories/expenseRepository');

const expenseRepository = require('../repositories/expenseRepository');
const spendingPatternsService = require('./spendingPatternsService');

describe('getSeasonalAnalysis on month-end dates', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
  });

  test.each([
    // today, months requested, first month of the window, last month of the window, day after today
    ['2027-03-29', 2, '2027-02', '2027-03', '2027-03-30'],
    ['2027-03-31', 2, '2027-02', '2027-03', '2027-04-01'],
    ['2027-07-30', 6, '2027-02', '2027-07', '2027-07-31'],
    ['2027-12-31', 4, '2027-09', '2027-12', '2028-01-01'],
    ['2027-01-31', 12, '2026-02', '2027-01', '2027-02-01'],
    ['2028-03-30', 2, '2028-02', '2028-03', '2028-03-31']
  ])('on %s, %i months run from %s to %s', async (today, months, first, last, tomorrow) => {
    jest.useFakeTimers().setSystemTime(new Date(`${today}T12:00:00Z`));
    expenseRepository.findByDateRange.mockResolvedValue([
      { date: `${first}-15`, amount: 40, type: 'Groceries' }
    ]);

    const { monthlyData } = await spendingPatternsService.getSeasonalAnalysis(months);

    // The end bound is exclusive, so today's expenses need the day after
    expect(expenseRepository.findByDateRange).toHaveBeenCalledWith(`${first}-01`, tomorrow);
    const keys = monthlyData.map(m => `${m.year}-${String(m.month).padStart(2, '0')}`);
    expect(keys).toHaveLength(months);
    expect(keys[0]).toBe(first);
    expect(keys[keys.length - 1]).toBe(last);
    expect(monthlyData[0].totalSpent).toBe(40);
  });
});
