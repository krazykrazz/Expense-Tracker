/**
 * Fixture dates relative to today, as YYYY-MM-DD, for code that only reads a rolling window.
 * All arithmetic is UTC so daylight saving never shifts an interval by a day.
 */
const toDateString = (date) => date.toISOString().split('T')[0];

const addDays = (date, days) => {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return toDateString(result);
};

const daysAgo = (days) => addDays(new Date(), -days);

// Day 15 by default: exists in every month, and is in the past for any months >= 1
const monthsAgo = (months, day = 15) => {
  const now = new Date();
  return toDateString(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, day)));
};

// For services that build their month list from local time, which can be a month off UTC
const localMonthsAgo = (months) => {
  const now = new Date();
  return toDateString(new Date(Date.UTC(now.getFullYear(), now.getMonth() - months, 15)));
};

// The most recent Sunday that is at least `weeks` weeks old
const sundayWeeksAgo = (weeks) => daysAgo(new Date().getUTCDay() + weeks * 7);

module.exports = { addDays, daysAgo, monthsAgo, localMonthsAgo, sundayWeeksAgo };
