/**
 * Pure helpers for linking a lender's deposit (a line-of-credit draw) to a manual loan balance entry (spec 3.10).
 * Money is compared in whole cents. An entry here: { id, year, month, balance, drawn } where `drawn` is what the
 * deposits already linked to it add up to.
 */

const { toCents } = require('./money');

/** Entries from the deposit's month up to this many months later are the ones a suggestion looks at. */
const SUGGESTION_MONTHS = 2;

const monthIndex = (entry) => entry.year * 12 + entry.month - 1;

/**
 * Each entry's increase over the entry before it (null for the first), newest first in and out.
 * @param {Array<{id: number, year: number, month: number, balance: number}>} entries newest first
 * @returns {Array<object>} the entries with `increase` (dollars) and `remaining`: what the increase leaves unexplained
 *   by the deposits linked so far (dollars; null without an earlier entry)
 */
function withIncreases(entries) {
  const ascending = [...entries].sort((a, b) => monthIndex(a) - monthIndex(b));
  const byId = new Map();
  ascending.forEach((entry, i) => {
    const increase = i === 0 ? null : (toCents(entry.balance) - toCents(ascending[i - 1].balance)) / 100;
    const remaining = increase === null ? null : (toCents(increase) - toCents(entry.drawn || 0)) / 100;
    byId.set(entry.id, { increase, remaining });
  });
  return entries.map(entry => ({ ...entry, ...byId.get(entry.id) }));
}

/**
 * The balance entry a deposit most likely explains, among the entries from its month to two months later: one
 * whose increase over the previous entry, less what linked deposits already explain, equals the deposit
 * ('exact'); else the first with at least that much left ('room'); else the first entry after the deposit's month
 * ('next'). A draw is usually seen in the entry typed after it, so entries before the deposit's month never count.
 * @param {Array<object>} entries withIncreases output (any order)
 * @param {{date: string, amount: number}} deposit positive dollars, date YYYY-MM-DD
 * @returns {{entryId: number, reason: 'exact'|'room'|'next'}|null}
 */
function suggestEntry(entries, deposit) {
  const [year, month] = deposit.date.split('-').map(Number);
  const from = year * 12 + month - 1;
  const window = entries
    .filter(entry => monthIndex(entry) >= from && monthIndex(entry) <= from + SUGGESTION_MONTHS)
    .sort((a, b) => monthIndex(a) - monthIndex(b));
  const cents = toCents(deposit.amount);
  const withRoom = window.filter(entry => entry.remaining !== null && entry.remaining !== undefined);

  const exact = withRoom.find(entry => toCents(entry.remaining) === cents);
  if (exact) return { entryId: exact.id, reason: 'exact' };
  const room = withRoom.find(entry => toCents(entry.remaining) > cents);
  if (room) return { entryId: room.id, reason: 'room' };
  const next = window.find(entry => monthIndex(entry) > from);
  return next ? { entryId: next.id, reason: 'next' } : null;
}

module.exports = { withIncreases, suggestEntry, monthIndex, SUGGESTION_MONTHS };
