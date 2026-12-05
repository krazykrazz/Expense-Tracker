import { formatCAD } from '../../utils/formatters';

/**
 * Bank balance of a payment method or an investment linked to bank accounts (Plaid): the balance each account
 * reported on the last sync, summed when several accounts link to one. Only what the bank said: nothing is
 * calculated from the tracker's own entries.
 */

/** Our last stored balance counts as old after this long (the same 12 hours as the "Not updating" status). */
const STALE_HOURS = 12;
const EXPECTED_CURRENCY = 'CAD';
/** Plaid's account types that hold money or investments (a balance owed on a card or loan is not shown). */
const ASSET_TYPES = ['depository', 'investment'];

const round2 = (n) => Math.round(n * 100) / 100;

const formatDateTime = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/** "6:40 am" for today, "Nov 7, 6:40 am" this year, "Sep 22, 2025, 6:40 am" before. */
export function formatBankTime(iso, now = Date.now()) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return date.getFullYear() === today.getFullYear()
    ? formatDateTime(iso)
    : date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/**
 * Why a bank connection may be giving old figures, worst first: the bank needs a login, the last sync failed, or Plaid
 * has no new data from the bank (the connection's own status). Null when the connection is fine.
 * @returns {'login'|'error'|'plaid'|null}
 */
export function connectionProblem(accounts) {
  const statuses = (accounts || []).map(account => account.bankStatus || 'ok');
  if (statuses.some(status => status === 'needs_login' || status === 'gone')) return 'login';
  if (statuses.some(status => status === 'error')) return 'error';
  if (statuses.some(status => status === 'stale')) return 'plaid';
  return null;
}

/**
 * Why a balance may be out of date, worst first: the connection's problem (see connectionProblem), or our last stored
 * balance is simply old.
 * @returns {'login'|'error'|'plaid'|'old'|null}
 */
function staleReason(accounts, asOf, now) {
  const problem = connectionProblem(accounts);
  if (problem) return problem;
  if (!asOf || now - new Date(asOf).getTime() > STALE_HOURS * 3600 * 1000) return 'old';
  return null;
}

/**
 * @param {Array<{accountType?: string|null, currentBalance?: number|null, availableBalance?: number|null,
 *   balanceCurrency?: string|null, balanceAsOf?: string|null, bankStatus?: string, bankUpdatedAt?: string|null}>|undefined} accounts
 *   the bank accounts mapped to one payment method
 * @param {number} [now] epoch ms, for tests
 * @returns {{total: number, available: (number|null), asOf: (string|null), receivedAt: (string|null), stale: boolean,
 *   staleReason: ('login'|'error'|'plaid'|'old'|null), bankUpdatedAt: (string|null), currency: (string|null)}|null}
 *   `asOf`: how new the bank's figures are (the earlier of when we received them and Plaid's last fetch from the bank)
 *   null without accounts, or when a sum would mislead: an account has no balance yet, they differ in currency, or one
 *   isn't a deposit or investment account (a card or loan balance is an amount owed, not money in the bank)
 */
export function bankBalanceOf(accounts, now = Date.now()) {
  if (!accounts || accounts.length === 0) return null;
  if (accounts.some(account => !ASSET_TYPES.includes(account.accountType) || typeof account.currentBalance !== 'number')) return null;

  const currencies = [...new Set(accounts.map(account => account.balanceCurrency || EXPECTED_CURRENCY))];
  // Different currencies can't be added up
  if (currencies.length > 1) return null;

  const total = round2(accounts.reduce((sum, account) => sum + account.currentBalance, 0));
  const available = accounts.every(account => typeof account.availableBalance === 'number')
    ? round2(accounts.reduce((sum, account) => sum + account.availableBalance, 0))
    : null;
  // How new the figures are: Plaid's balance is only as new as its last fetch from the bank (bankUpdatedAt),
  // which can be hours before we asked for it (receivedAt)
  const asOf = accounts.map(account => [account.balanceAsOf, account.bankUpdatedAt].filter(Boolean).sort()[0]).filter(Boolean).sort()[0] ?? null;
  const receivedAt = accounts.map(account => account.balanceAsOf).filter(Boolean).sort()[0] ?? null;
  const bankUpdatedAt = accounts.map(account => account.bankUpdatedAt).filter(Boolean).sort()[0] ?? null;
  const reason = staleReason(accounts, asOf, now);
  return { total, available, asOf, receivedAt, stale: reason !== null, staleReason: reason, bankUpdatedAt, currency: currencies[0] };
}

const hasDifferentAvailable = (balance) => balance.available != null && Math.abs(balance.available - balance.total) >= 0.005;

/** The line shown in the row: "Bank $700.52 · as of 6:40 am", with the available amount when it differs.
 *  `shared`: the block above says when (and that it may be out of date), so the row leaves both out. */
export function bankBalanceText(balance, now = Date.now(), { shared = false } = {}) {
  const when = balance.asOf ? formatBankTime(balance.asOf, now) : null;
  const parts = [`Bank ${formatCAD(balance.total)}`];
  if (hasDifferentAvailable(balance)) parts.push(`${formatCAD(balance.available)} available`);
  if (when && !shared) parts.push(`as of ${when}`);
  return parts.join(' · ') + (balance.stale && !shared ? ' (may be out of date)' : '');
}

/**
 * When two or more rows' balances are from the same minute and are all current (or all possibly old), that is said once
 * for the block instead of on every row. Anything less uniform stays on its own rows.
 * @param {Array<object|null>} balances results of bankBalanceOf; rows without a balance are ignored
 * @returns {{when: string, stale: boolean}|null}
 */
export function sharedBankTime(balances, now = Date.now()) {
  const list = (balances || []).filter(Boolean);
  if (list.length < 2) return null;
  const when = list[0].asOf ? formatBankTime(list[0].asOf, now) : null;
  if (!when) return null;
  const same = list.every(balance => balance.asOf && formatBankTime(balance.asOf, now) === when && balance.stale === list[0].stale);
  return same ? { when, stale: list[0].stale } : null;
}

/** "Bank balances as of 5:06 PM (may be out of date)" for a block whose rows share a time (see sharedBankTime). */
export const sharedBankNote = ({ when, stale }) => `Bank balances as of ${when}${stale ? ' (may be out of date)' : ''}`;

/** One sentence for each reason a balance (or a card's bank figures) may be old; shared by the hover texts. */
export const STALE_EXPLANATIONS = {
  login: 'The bank needs you to log in again (Bank Import → Connections), so this balance may be out of date.',
  error: 'The last sync with the bank failed, so this balance may be out of date.',
  plaid: "Plaid hasn't had new data from the bank for over 12 hours, so this balance may be out of date.",
  old: 'This balance is over 12 hours old: the bank may not be updating.'
};

/** Hover text: the balance, the available amount when it differs, when it was received and why it may be old. */
export function bankBalanceTitle(balance) {
  const lines = [`Bank balance: ${formatCAD(balance.total)}${balance.currency && balance.currency !== EXPECTED_CURRENCY ? ` ${balance.currency}` : ''}`];
  if (hasDifferentAvailable(balance)) lines.push(`Available: ${formatCAD(balance.available)}`);
  const when = balance.asOf ? formatDateTime(balance.asOf) : null;
  if (when) lines.push(`Bank's figures from ${when}`);
  const received = balance.receivedAt && balance.receivedAt !== balance.asOf ? formatDateTime(balance.receivedAt) : null;
  if (received) lines.push(`Received ${received} (Plaid hadn't fetched newer figures from the bank)`);
  if (balance.staleReason === 'plaid' && balance.bankUpdatedAt) {
    const since = formatDateTime(balance.bankUpdatedAt);
    if (since) lines.push(`Plaid last had data from the bank ${since}`);
  }
  if (balance.staleReason) lines.push(STALE_EXPLANATIONS[balance.staleReason]);
  return lines.join('\n');
}
