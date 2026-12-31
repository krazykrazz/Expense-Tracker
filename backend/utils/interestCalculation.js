const { multiplyMoneyExact, round2 } = require('./money');

// Below this many cents the error of a few floating-point operations stays under HALF_CENT_MARGIN.
const MAX_FAST_CENTS = 1e8;
const HALF_CENT_MARGIN = 1e-6;

/**
 * Round an approximate cent amount when its error can't change the result.
 * Replaying a mortgage does this for every month, and exact arithmetic is much slower.
 * @returns {number|null} Dollars, or null when the amount is too close to a half cent (or too large) to tell
 */
function roundUnambiguousCents(approximateCents) {
  const distanceFromHalf = Math.abs(approximateCents - Math.floor(approximateCents) - 0.5);
  return approximateCents < MAX_FAST_CENTS && distanceFromHalf > HALF_CENT_MARGIN
    ? Math.round(approximateCents) / 100
    : null;
}

function nominalMonthlyInterest(balance, annualRate) {
  const product = multiplyMoneyExact(balance, annualRate);
  const [whole, fraction = ''] = String(product).split('.');
  const denominator = 1200n * (10n ** BigInt(fraction.length));
  const numerator = BigInt(`${whole}${fraction}`) * 100n;
  const cents = (numerator + denominator / 2n) / denominator;
  return Number(cents) / 100;
}

/**
 * Convert a quoted annual rate to the effective rate per payment period.
 *
 * Canadian fixed-rate mortgages are quoted with semi-annual compounding (Interest Act),
 * so the periodic rate is (1 + r/2)^(2/n) - 1. Variable-rate mortgages and other loans
 * use the nominal rate r/n.
 * @param {number} annualRate - Annual interest rate as percentage (e.g., 5.25 for 5.25%)
 * @param {number} [periodsPerYear=12] - Payment periods per year (12, 26, ...)
 * @param {string} [rateType] - 'fixed' applies semi-annual compounding; anything else is nominal
 * @returns {number} Periodic rate as a decimal (0 when the rate is missing or not positive)
 */
function periodicRate(annualRate, periodsPerYear = 12, rateType = null) {
  if (!annualRate || annualRate <= 0 || !periodsPerYear) {
    return 0;
  }
  const r = annualRate / 100;
  if (rateType === 'fixed') {
    return Math.pow(1 + r / 2, 2 / periodsPerYear) - 1;
  }
  return r / periodsPerYear;
}

/**
 * Calculate monthly interest on a balance.
 * @param {number} balance - Current balance (must be >= 0)
 * @param {number} annualRate - Annual interest rate as percentage (e.g., 5.25 for 5.25%)
 * @param {string} [rateType] - Mortgage rate type; 'fixed' uses semi-annual compounding
 * @returns {number} Monthly interest amount (rounded to 2 decimal places), or NaN when the rate isn't a number
 */
function calculateMonthlyInterest(balance, annualRate, rateType = null) {
  if (!balance || balance <= 0 || !annualRate || annualRate <= 0) {
    return 0;
  }
  if (!Number.isFinite(Number(annualRate))) return NaN;
  const monthlyRate = periodicRate(annualRate, 12, rateType);
  const roundedInterest = roundUnambiguousCents(Number(balance) * monthlyRate * 100);
  if (roundedInterest !== null) return roundedInterest;
  return rateType === 'fixed'
    ? round2(multiplyMoneyExact(balance, monthlyRate))
    : nominalMonthlyInterest(balance, annualRate);
}

module.exports = { calculateMonthlyInterest, periodicRate };
