const paymentMethodBillingCycleService = require('./paymentMethodBillingCycleService');

describe('getCycleWindow', () => {
  test.each([
    ['mid cycle', 13, '2026-12-11', { startDate: '2026-11-14', endDate: '2026-12-13' }],
    ['on the close day', 13, '2026-12-13', { startDate: '2026-11-14', endDate: '2026-12-13' }],
    ['the day after close', 13, '2026-12-14', { startDate: '2026-12-14', endDate: '2027-01-13' }],
    ['across the new year', 13, '2027-01-02', { startDate: '2026-12-14', endDate: '2027-01-13' }],
    ['close day missing in a short month', 31, '2027-02-10', { startDate: '2027-02-01', endDate: '2027-02-28' }]
  ])('%s', (_label, billingCycleDay, referenceDate, expected) => {
    expect(paymentMethodBillingCycleService.getCycleWindow({ billing_cycle_day: billingCycleDay }, referenceDate)).toEqual(expected);
  });

  it('falls back to the legacy start and end days when billing_cycle_day is not set', () => {
    expect(paymentMethodBillingCycleService.getCycleWindow(
      { billing_cycle_start: 14, billing_cycle_end: 13 },
      '2026-12-11'
    )).toEqual({ startDate: '2026-11-14', endDate: '2026-12-13' });
  });

  it('returns null when no cycle is configured', () => {
    expect(paymentMethodBillingCycleService.getCycleWindow({}, '2026-12-11')).toBeNull();
  });
});

describe('getPreviousBillingCycles', () => {
  const paymentMethodRepository = require('../repositories/paymentMethodRepository');

  afterEach(() => jest.restoreAllMocks());

  const run = async (paymentMethod) => {
    jest.spyOn(paymentMethodRepository, 'findById').mockResolvedValue({ type: 'credit_card', ...paymentMethod });
    jest.spyOn(paymentMethodBillingCycleService, 'getBillingCycleDetails')
      .mockImplementation(async (_id, start_date, end_date) => ({ start_date, end_date }));
    return paymentMethodBillingCycleService.getPreviousBillingCycles(1, 4);
  };

  it('lists contiguous cycles, newest first, for a card with a statement close day', async () => {
    const cycles = await run({ billing_cycle_day: 13 });

    expect(cycles).toHaveLength(4);
    for (let i = 0; i < cycles.length - 1; i++) {
      const dayBeforeNewer = new Date(`${cycles[i].start_date}T00:00:00Z`);
      dayBeforeNewer.setUTCDate(dayBeforeNewer.getUTCDate() - 1);
      expect(cycles[i + 1].end_date).toBe(dayBeforeNewer.toISOString().slice(0, 10));
    }
  });

  it('does not repeat a cycle when the legacy start/end days leave a gap', async () => {
    const cycles = await run({ billing_cycle_start: 1, billing_cycle_end: 28 });

    expect(new Set(cycles.map(c => c.start_date)).size).toBe(cycles.length);
  });
});
