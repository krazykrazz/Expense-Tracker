const mortgageInsightsService = require('./mortgageInsightsService');
const mortgageService = require('./mortgageService');

describe('mortgage dates at a month end', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('projected payoff', () => {
    // 9 pm in the default business time zone on January 31, already February 1 in UTC
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2027-02-01T02:00:00Z'));
    });

    test.each([
      ['without interest', 0],
      ['with interest', 5]
    ])('lands at the end of a short month %s', (_, rate) => {
      const paymentAmount = rate ? 1010 : 1000;

      const result = mortgageInsightsService.projectPayoff({ balance: 1000, rate, paymentAmount });

      expect(result).toMatchObject({ totalMonths: 1, payoffDate: '2027-02-28' });
    });

    test('a paid off balance is dated the business day', () => {
      expect(mortgageInsightsService.projectPayoff({ balance: 0 }).payoffDate).toBe('2027-01-31');
    });

    test('difference between payoff dates is counted from the clamped dates', () => {
      const { comparison } = mortgageInsightsService.comparePaymentScenarios({
        balance: 2000,
        rate: 0,
        currentPayment: 2000,
        minimumPayment: 1000
      });

      // February 28 to March 31
      expect(comparison.payoffDateDifference).toBe(31);
    });
  });

  describe('default amortization schedule dates', () => {
    test('starts next month and keeps the day of month', () => {
      jest.useFakeTimers().setSystemTime(new Date(2027, 9, 31, 12));

      const schedule = mortgageService.generateAmortizationSchedule({
        balance: 1000,
        rate: 0,
        amortizationYears: 1,
        paymentFrequency: 'monthly'
      });

      expect(schedule.slice(0, 3).map(p => p.date)).toEqual(['2027-11-30', '2027-12-31', '2028-01-31']);
    });
  });
});
