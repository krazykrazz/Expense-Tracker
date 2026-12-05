import { formatCAD as formatCurrency } from '../../utils/formatters';

/**
 * Text for the credit card balance check (bank vs tracker), shared by the card table mark and the
 * detail view panel. `card` is one entry of GET /api/plaid/card-balances.
 */

const formatTime = (iso) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/** "Tracker is $50.00 higher than the bank" (difference = bank − tracker). */
export function describeDifference(difference) {
  if (difference == null || Math.abs(difference) < 0.005) return 'Matches the bank';
  return difference < 0
    ? `Tracker is ${formatCurrency(-difference)} higher than the bank`
    : `Tracker is ${formatCurrency(difference)} lower than the bank`;
}

/** "Tracker $50.00 higher than the bank": the visible short form of the difference the pill colours (null when it matches). */
export function describeDifferenceShort(difference) {
  if (difference == null || Math.abs(difference) < 0.005) return null;
  return difference < 0
    ? `Tracker ${formatCurrency(-difference)} higher than bank`
    : `Tracker ${formatCurrency(difference)} lower than bank`;
}

export function bankBalanceLabel(card) {
  if (!card.bank) return 'Bank balance not received yet';
  const when = formatTime(card.bank.asOf);
  return `Bank: ${formatCurrency(card.bank.owed)}${card.bank.includesPending ? ' incl. pending' : ''}${when ? ` (as of ${when})` : ''}`;
}

/** Plaid's copy of the bank's balance is at least this much older than when we received it: say so. */
const LAG_NOTE_MS = 60 * 60 * 1000;

/**
 * "the bank's balance is from 3:51 PM; it may have settled since", when Plaid last fetched the bank's figures well
 * before we received them, so a charge named as still pending may already have posted. Null otherwise.
 */
export function bankLagNote(card) {
  const bank = card && card.bank;
  if (!bank || !bank.asOf || !bank.receivedAt) return null;
  if (new Date(bank.receivedAt).getTime() - new Date(bank.asOf).getTime() < LAG_NOTE_MS) return null;
  const when = formatTime(bank.asOf);
  return when ? `the bank's balance is from ${when}; it may have settled since` : null;
}

const PENDING_CAUSES = new Set(['settling', 'likely_pending']);

/** Causes that are the normal state of a card, not something to act on: pending charges, a bank file, a fixed expense, credit. */
const NORMAL_CAUSES = new Set(['settling', 'likely_pending', 'from_file', 'fixed_expense', 'credit_balance']);
/** An entry in the tracker the bank hasn't posted is expected for this many days. */
const POSTING_GRACE_DAYS = 3;

/**
 * Whether a card's difference from the bank is worth the user's attention, for a crowded list where colouring every card
 * that differs says nothing (a card almost always differs by a pending charge or something entered today). True when part
 * of the difference is unexplained, or when a cause is not the normal state: a charge at the bank that is not in the
 * tracker (and not pending), a cancelled pending charge, or an entry in the tracker that the bank still hasn't posted
 * after a few days.
 * @param {object|undefined} check one card from GET /api/plaid/card-balances
 * @param {string} [today] 'YYYY-MM-DD', for tests
 */
export function balanceNeedsAttention(check, today) {
  if (!check || check.status !== 'differs') return false;
  if (Math.abs(check.unexplained || 0) >= 0.005) return true;
  const cutoff = today ? new Date(`${today}T00:00:00`) : new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - POSTING_GRACE_DAYS);
  return (check.causes || []).some((cause) => {
    if (NORMAL_CAUSES.has(cause.type)) return false;
    if (cause.type === 'bank_only') return !cause.pending;
    if (cause.type === 'tracker_only') return !cause.date || new Date(`${cause.date}T00:00:00`) < cutoff;
    return true;
  });
}

/** One line per likely cause of a difference; `card` adds the lag note to charges named as still pending. */
export function describeCause(cause, card = null) {
  const text = describeCauseText(cause);
  const note = PENDING_CAUSES.has(cause.type) ? bankLagNote(card) : null;
  return note ? `${text} (${note})` : text;
}

function describeCauseText(cause) {
  const what = `${cause.name || 'Unnamed'} ${formatCurrency(Math.abs(cause.amount))} (${cause.date})`;
  switch (cause.type) {
    case 'bank_only':
      if (cause.amount < 0) {
        return cause.inboxStatus === 'ignored'
          ? `Credit at the bank, ignored in the Inbox: ${what}. A refund or payment not recorded in the tracker?`
          : `Credit at the bank, not recorded yet: ${what}. Review it in the Inbox`;
      }
      return cause.inboxStatus === 'ignored'
        ? `Charge at the bank, ignored in the Inbox: ${what}`
        : `Charge at the bank, not in the tracker yet: ${what}${cause.pending ? ' (pending)' : ''}. Review it in the Inbox`;
    case 'tracker_only':
      return cause.kind === 'payment'
        ? `Payment in the tracker, not at the bank: ${formatCurrency(cause.amount)} (${cause.date})`
        : `In the tracker, not at the bank: ${what}. A typo, the wrong card, a duplicate, or not posted yet?`;
    case 'settling':
      return `Still pending at the bank, which leaves pending charges out of its balance: ${what}`;
    case 'likely_pending':
      return `Probably still pending at the bank, which leaves pending charges out of its balance (it doesn't tell Plaid which are pending): ${what}`;
    case 'from_file':
      return `From a bank file, not in the bank's balance yet (Plaid hasn't sent it): ${what}`;
    case 'cancelled':
      return `Pending charge the bank cancelled, still an expense in the tracker: ${what}. Review it in the Inbox`;
    case 'fixed_expense':
      return `Confirmed as a fixed expense, which the card balance doesn't include: ${what}`;
    case 'credit_balance':
      return `The card is ${formatCurrency(Math.abs(cause.amount))} in credit at the bank; the tracker's balance stops at $0.00`;
    default:
      return what;
  }
}

/**
 * Props that colour a card's Current balance by its bank check, like the expense list's payment pill:
 * green when it matches the bank, red-orange when it differs; details in the hover text and, for screen
 * readers, in `srText`. Nothing for cards not linked to a bank or before the bank has sent a balance.
 * @param {object|undefined} check one card from GET /api/plaid/card-balances
 */
export function cardBalanceProps(check) {
  if (!check || check.status === 'unknown') return { className: '', attrs: {}, srText: null };
  const state = check.status === 'match' ? 'confirmed' : 'differs';
  return {
    className: ` bank-pill-${state}${check.bankError ? ' bank-pill-stale' : ''}`,
    attrs: { title: balanceCheckTitle(check), 'data-testid': 'card-balance-check', 'data-bank-state': state },
    srText: ` (${describeDifference(check.difference).toLowerCase()}${check.bankError ? '; bank not syncing' : ''})`
  };
}

/** Hover text for the card table: the numbers, then the causes. */
export function balanceCheckTitle(card) {
  const lines = [describeDifference(card.difference), bankBalanceLabel(card), `Tracker: ${formatCurrency(card.tracker)} as of today`];
  if (card.bankError) lines.push(card.bankError);
  if (card.status === 'differs') {
    for (const cause of card.causes || []) lines.push(`• ${describeCause(cause, card)}`);
    if (Math.abs(card.unexplained || 0) >= 0.005) lines.push(`• ${formatCurrency(Math.abs(card.unexplained))} not explained by the bank's recent history`);
  }
  if (card.futureDated?.count > 0) {
    lines.push(`Not counted: ${formatCurrency(card.futureDated.amount)} dated after today (${card.futureDated.count})`);
  }
  if (card.awaitingMatch > 0) {
    lines.push(`${card.awaitingMatch} Inbox ${card.awaitingMatch === 1 ? 'transaction matches an entry' : 'transactions match entries'} already in the tracker: Match in Bank Import`);
  }
  return lines.join('\n');
}

/**
 * The Inbox filter "Open Inbox" should land on for these causes (balance check `inboxStatus`/`inboxBucket`, statement
 * check `status`/`bucket`): To review when any cause is there (or is a dropped pending charge, shown at its top),
 * else Not expenses (an unrecorded card payment), else Ignored.
 * @returns {'spending'|'not_expense'|'ignored'}
 */
export function inboxViewFor(causes) {
  const views = (causes || []).flatMap((cause) => {
    if (cause.type === 'cancelled') return ['spending'];
    if (cause.type !== 'bank_only') return [];
    if ((cause.inboxStatus ?? cause.status) === 'ignored') return ['ignored'];
    return [(cause.inboxBucket ?? cause.bucket) === 'not_expense' ? 'not_expense' : 'spending'];
  });
  return ['spending', 'not_expense', 'ignored'].find(view => views.includes(view)) || 'spending';
}
