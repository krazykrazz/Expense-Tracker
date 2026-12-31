const {
  hasAtMostTwoDecimals, hasCanonicalCents, round2, sumMoney, sumMoneyExact,
  subtractMoney, subtractMoneyExact, multiplyMoneyExact, divideMoneyToCents, divideMoneyToPrecision,
  minMoneyExact, toCents, toSafeCents
} = require('./money');

describe('money precision helpers', () => {
  test('rounds decimal half-cent values consistently', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2('.5')).toBe(0.5);
    expect(round2('2.')).toBe(2);
    expect(round2('1.005e0')).toBe(1.01);
    expect(round2('2e-2')).toBe(0.02);
    expect(round2(2.01 - 1.005)).toBe(1.01);
    expect(round2(-1.005)).toBe(-1.01);
    expect(subtractMoney(100, 99.995)).toBe(0.005);
    expect(round2(subtractMoney(100, 99.995))).toBe(0.01);
    expect(sumMoney([1.025, 0.01])).toBe(1.035);
    expect(sumMoney([1000, 1e-307])).toBe(1000);
    expect(sumMoney([1e-307, 1e-307])).toBe(2e-307);
    expect(sumMoney(['1.215', '18.48', '19.8'])).toBe(39.495);
    expect(multiplyMoneyExact('100.4999999999999999', '0.01')).toBe('1.004999999999999999');
    expect(divideMoneyToCents('600.03', 6)).toBe(100.01);
    expect(divideMoneyToCents('600.02', 6)).toBe(100);
    expect(divideMoneyToCents('-600.03', 6)).toBe(-100.01);
    expect(divideMoneyToPrecision('30', '1200', 24)).toBe('0.025');
    expect(divideMoneyToPrecision('1', '3', 24)).toBe('0.333333333333333333333333');
    expect(divideMoneyToPrecision('-1', '8', 3)).toBe('-0.125');
    const preciseTotal = sumMoneyExact(['1', '1.0050000000000001']);
    expect(preciseTotal).toBe('2.0050000000000001');
    expect(round2(subtractMoney(3, preciseTotal))).toBe(0.99);
    const cumulativeTotal = sumMoneyExact(['1', '5e-17', '1']);
    expect(cumulativeTotal).toBe('2.00000000000000005');
    expect(round2(subtractMoneyExact('2.005', cumulativeTotal))).toBe(0);
    expect(minMoneyExact('100.0049999999999999', '199.755')).toBe('100.0049999999999999');
    expect(toCents(1.005)).toBe(101);
    expect(toCents(null)).toBe(0);
    expect(toSafeCents('10.12')).toBe(1012);
    expect(toSafeCents('10.125')).toBeNull();
    expect(toSafeCents('90071992547409.92')).toBeNull();
  });

  test('accepts only values exactly representable in whole cents', () => {
    expect(hasCanonicalCents(10.12)).toBe(true);
    expect(hasCanonicalCents(0.3)).toBe(true);
    expect(hasCanonicalCents(10.125)).toBe(false);
    expect(hasCanonicalCents(0.000000000000000001)).toBe(false);
    expect(hasCanonicalCents(10.120000000000001)).toBe(false);
    expect(hasCanonicalCents('10.120000000000000001')).toBe(false);
    expect(hasCanonicalCents('10.1200')).toBe(true);
    expect(hasAtMostTwoDecimals(0.30000000000000004)).toBe(true);
  });

  test('rejects invalid values and handles long numeric strings', () => {
    expect(() => sumMoney([Infinity])).toThrow('sumMoney expects an array of finite amounts');
    expect(() => sumMoneyExact(['not-a-number'])).toThrow('sumMoney expects an array of finite amounts');
    expect(() => divideMoneyToCents(1, 0)).toThrow('Divisor must be a finite non-zero number');
    expect(round2(`${'0'.repeat(10000)}1`)).toBe(1);
  });
});
