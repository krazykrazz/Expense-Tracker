/**
 * Plaid API Service
 * Bank connections (Plaid Link), account mapping, sync, and the Import Inbox.
 */

import { API_ENDPOINTS } from '../config.js';
import { apiGet, apiPost, apiPut, apiDelete, logApiError } from '../utils/apiClient.js';

const call = async (context, fn) => {
  try {
    return await fn();
  } catch (error) {
    if (error.name !== 'AbortError') logApiError(context, error);
    throw error;
  }
};

const abortError = () => (typeof DOMException === 'function'
  ? new DOMException('The operation was aborted.', 'AbortError')
  : Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));

/**
 * Wrap a GET so that callers in the same task share one request: the header button, the attention banner, the
 * Financial page's bank badges, balances and card checks all reload on the same `plaid` sync event. A request
 * started in an earlier task is never reused, since it may predate the change the caller is reacting to. Each
 * caller gets its own copy of the result, and aborting a caller's signal only rejects that caller (the shared
 * request itself is never cancelled).
 * @param {() => Promise<any>} start
 * @returns {(options?: {signal?: AbortSignal}) => Promise<any>}
 */
function sharedInTask(start) {
  let current = null;
  return ({ signal } = {}) => {
    if (signal?.aborted) return Promise.reject(abortError());
    if (!current) {
      const request = start();
      current = request;
      setTimeout(() => { if (current === request) current = null; }, 0);
    }
    const copy = current.then(result => (result === undefined ? result : structuredClone(result)));
    if (!signal) return copy;
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(abortError());
      signal.addEventListener('abort', onAbort, { once: true });
      copy.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  };
}

/**
 * Plaid status, shared by the callers in the current task (see sharedInTask).
 * @returns {Promise<{enabled: boolean, source: string, environment?: string, trial?: {limit: number, used: number}|null,
 *   toReview?: number, needsAttention?: Array, staleData?: Array}>}
 */
export const getPlaidStatus = sharedInTask(
  () => call('fetching Plaid status', () => apiGet(API_ENDPOINTS.PLAID_STATUS, 'fetch bank import status'))
);

/** Window event fired after Plaid settings change, so the header entry point can re-check status. */
export const PLAID_SETTINGS_CHANGED_EVENT = 'plaid-settings-changed';
const announceSettingsChange = (result) => {
  window.dispatchEvent(new CustomEvent(PLAID_SETTINGS_CHANGED_EVENT));
  return result;
};

/** Saved Plaid keys as masked hints, plus where they come from (`env` locks editing). */
export const getPlaidSettings = (options = {}) =>
  call('fetching Plaid settings', () => apiGet(API_ENDPOINTS.PLAID_SETTINGS, 'fetch bank import settings', options));

/** @param {{clientId?: string, secret?: string, environment?: string}} fields blank fields keep saved values */
export const savePlaidSettings = (fields) =>
  call('saving Plaid settings', () => apiPut(API_ENDPOINTS.PLAID_SETTINGS, fields, 'save bank import settings')).then(announceSettingsChange);

/** Checks keys with Plaid without saving: `{ ok, environment, message }`. */
export const testPlaidSettings = (fields) =>
  call('testing Plaid settings', () => apiPost(API_ENDPOINTS.PLAID_SETTINGS_TEST, fields, 'test bank import settings'));

export const clearPlaidSettings = () =>
  call('removing Plaid settings', () => apiDelete(API_ENDPOINTS.PLAID_SETTINGS, 'remove bank import settings')).then(announceSettingsChange);

/**
 * @param {number} [itemId] repair this connection (Plaid update mode: log in again, no new Trial slot)
 * @param {{selectAccounts?: boolean}} [options] selectAccounts: the update also lets the user choose which accounts to
 *   share, to add one opened since (a savings account)
 * @returns {Promise<{linkToken: string, expiration: string}>}
 */
export const createLinkToken = (itemId, { selectAccounts = false } = {}) =>
  call('creating Plaid link token', () => apiPost(
    API_ENDPOINTS.PLAID_LINK_TOKEN,
    itemId ? { itemId, ...(selectAccounts ? { selectAccounts: true } : {}) } : {},
    'start bank connection'
  ));

/** After logging in again through update mode: clears the error and syncs. */
export const reconnectBank = (id) =>
  call('reconnecting bank', () => apiPost(API_ENDPOINTS.PLAID_ITEM_RECONNECTED(id), {}, 'reconnect bank'));

/**
 * Ask Plaid to fetch from the bank now.
 * @returns {Promise<{status: 'refreshing'|'needs_login', item: object}>} needs_login: open Link update mode
 */
export const refreshBank = (id) =>
  call('refreshing bank', () => apiPost(API_ENDPOINTS.PLAID_ITEM_REFRESH(id), {}, 'refresh bank'));

/** Window event asking the header Bank Import button to open its modal, e.g. `{ detail: { tab: 'connections' } }`. */
export const OPEN_BANK_IMPORT_EVENT = 'open-bank-import';
/** @param {{inboxView?: 'spending'|'not_expense'|'ignored'}} [options] the Inbox filter to open on */
export const openBankImport = (tab = 'inbox', { inboxView } = {}) =>
  window.dispatchEvent(new CustomEvent(OPEN_BANK_IMPORT_EVENT, { detail: { tab, inboxView } }));

/**
 * Bank vs tracker balance for each credit card linked to a bank account, with likely causes of a difference.
 * @returns {Promise<{cards: Array<object>}>}
 */
export const getCardBalanceChecks = (options = {}) =>
  call('fetching card balance checks', () => apiGet(API_ENDPOINTS.PLAID_CARD_BALANCES, 'check card balances with the bank', options));

/**
 * Bank vs tracker for a card's last closed statement cycles that the bank's history fully covers.
 * @returns {Promise<{paymentMethodId: number, billingCycleDay: (number|null), cycles: Array<object>}>}
 */
export const getCardCycleChecks = (paymentMethodId, options = {}) =>
  call('fetching card cycle checks', () => apiGet(API_ENDPOINTS.PLAID_CARD_CYCLES(paymentMethodId), 'check statement cycles with the bank', options));

/** Set a credit card's limit to the one its bank reports. */
export const applyBankCreditLimit = (paymentMethodId) =>
  call('using bank credit limit', () => apiPost(API_ENDPOINTS.PLAID_CARD_USE_BANK_LIMIT(paymentMethodId), {}, 'use the bank credit limit'));

/** Exchange the Plaid Link public token; returns the stored item with its accounts. */
export const connectBank = (publicToken, institutionName) =>
  call('connecting bank', () => apiPost(API_ENDPOINTS.PLAID_ITEMS, { publicToken, institutionName }, 'connect bank'));

/**
 * The bank connections with their accounts, shared by the callers in the current task (see sharedInTask): the
 * Financial page's payment-method, investment and savings-account hooks each ask on open and on every sync event.
 * @returns {Promise<{items: Array}>}
 */
export const getBankConnections = sharedInTask(
  () => call('fetching bank connections', () => apiGet(API_ENDPOINTS.PLAID_ITEMS, 'fetch bank connections'))
);

export const disconnectBank = (id) =>
  call('disconnecting bank', () => apiDelete(API_ENDPOINTS.PLAID_ITEM_BY_ID(id), 'disconnect bank'));

/** @param {number|null} paymentMethodId null = don't import this account */
export const mapBankAccount = (accountId, paymentMethodId) =>
  call('mapping bank account', () => apiPut(API_ENDPOINTS.PLAID_ACCOUNT_BY_ID(accountId), { paymentMethodId }, 'update bank account'));

/**
 * Link an investment account to an investment, so the bank's balance shows next to it (nothing is imported).
 * @param {number|null} investmentId null = unlink
 */
export const linkBankAccountInvestment = (accountId, investmentId) =>
  call('linking bank account to investment', () => apiPut(API_ENDPOINTS.PLAID_ACCOUNT_BY_ID(accountId), { investmentId }, 'link bank account to investment'));

/**
 * Show (or stop showing) a deposit account's balance on the Financial Overview and in net worth, for a savings
 * account no payment method imports from. Nothing is imported.
 * @param {boolean} showBalance
 */
export const setBankAccountShowBalance = (accountId, showBalance) =>
  call('changing whether the bank balance shows', () => apiPut(API_ENDPOINTS.PLAID_ACCOUNT_BY_ID(accountId), { showBalance }, 'update bank account'));

/**
 * Import (or with `dryRun`, preview) a CSV exported from the bank's website into a connected bank account.
 * @param {number} accountId
 * @param {{csv: string, fromDate?: string, dryRun?: boolean}} options
 * @returns {Promise<{formatLabel: string, fromDate: string, defaultFromDate: string, total: number, beforeFrom: number,
 *   alreadyFromBank: number, unchanged: number, updated: number, added: number, pendingAdded: number, settled: number}>}
 */
export const importBankFile = (accountId, { csv, fromDate, dryRun = false }) =>
  call('importing bank file', () => apiPost(
    API_ENDPOINTS.PLAID_ACCOUNT_IMPORT_FILE(accountId),
    { csv, fromDate: fromDate || undefined, dryRun },
    dryRun ? 'preview bank file' : 'import bank file'
  ));

/**
 * Import (or with `dryRun`, preview) a bank CSV into a payment method that has no Plaid connection (spec 2.9).
 * Same result as {@link importBankFile}.
 * @param {number} paymentMethodId
 * @param {{csv: string, fromDate?: string, dryRun?: boolean}} options
 */
export const importPaymentMethodFile = (paymentMethodId, { csv, fromDate, dryRun = false }) =>
  call('importing bank file', () => apiPost(
    API_ENDPOINTS.PLAID_PAYMENT_METHOD_IMPORT_FILE(paymentMethodId),
    { csv, fromDate: fromDate || undefined, dryRun },
    dryRun ? 'preview bank file' : 'import bank file'
  ));

/** Payment methods imported from files only, with their staged row counts. @returns {Promise<{accounts: Array}>} */
export const getFileAccounts = (options = {}) =>
  call('fetching file-imported accounts', () => apiGet(API_ENDPOINTS.PLAID_FILE_ACCOUNTS, 'fetch file-imported accounts', options));

/** @returns {Promise<{results: Array, totals: {added: number, updated: number, removed: number}}>} */
export const syncBanks = () =>
  call('syncing banks', () => apiPost(API_ENDPOINTS.PLAID_SYNC, {}, 'sync banks'));

/**
 * Automatic sync when the app is opened: the server syncs, in the background, banks not synced in the last
 * `minutes`, and answers at once. Results arrive as a cross-tab `plaid` sync event.
 * @returns {Promise<{started: boolean, banks: number}>}
 */
export const syncBanksIfStale = (minutes = 30) =>
  call('starting automatic bank sync', () => apiPost(API_ENDPOINTS.PLAID_SYNC_IF_STALE(minutes), {}, 'sync banks'));

/** @returns {Promise<{enabled: boolean, intervalMinutes: number, startHour: number, endHour: number}>} */
export const getAutoSyncSettings = (options = {}) =>
  call('fetching auto sync settings', () => apiGet(API_ENDPOINTS.PLAID_SYNC_SETTINGS, 'fetch auto sync settings', options));

/** @param {{enabled?: boolean, intervalMinutes?: number, startHour?: number, endHour?: number}} fields */
export const saveAutoSyncSettings = (fields) =>
  call('saving auto sync settings', () => apiPut(API_ENDPOINTS.PLAID_SYNC_SETTINGS, fields, 'save auto sync settings'));

/**
 * @param {'new'|'ignored'} status
 * @param {'spending'|'not_expense'} bucket the tab of new rows: To review or Not expenses (ignored rows: any)
 * @returns {Promise<{transactions: Array, hiddenUnmapped: number, hiddenUnknown: number, counts: {toReview: number, notExpenses: number},
 *   cancelled: Array, creditCards: Array}>}
 */
export const getInbox = (status = 'new', bucket = 'spending', options = {}) =>
  call('fetching import inbox', () => apiGet(API_ENDPOINTS.PLAID_INBOX(status, bucket), 'fetch import inbox', options));

/** @param {{type: string, place?: string, date?: string, notes?: string}} fields */
export const addInboxTransaction = (id, fields) =>
  call('adding bank transaction', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'add'), fields, 'add expense'));

/** One new expense per category for a charge; the parts must add up to it. @param {{parts: Array<{type: string, amount: number, notes?: string}>, place?: string, date?: string}} fields */
export const addInboxTransactionAsSplit = (id, fields) =>
  call('adding bank transaction as a split', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'add-split'), fields, 'add split expense'));

/**
 * Link this transaction to an expense. `updateAmount`: also set the expense's amount to the bank's (a near-miss
 * amount; refused for a reimbursed or insurance-tracked expense).
 */
export const matchInboxTransaction = (id, expenseId, { updateAmount = false } = {}) =>
  call('matching bank transaction', () => apiPost(
    API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'match'),
    updateAmount ? { expenseId, updateAmount: true } : { expenseId },
    'match expense'
  ));

/**
 * Confirm a fixed expense with this transaction (updates its amount to the bank amount when they differ).
 * For a fixed expense linked to a loan, `loanPayment` also records the bank payment as a loan payment (`'log'`) or
 * links the one already logged (`'link'`, with `loanPaymentId`); omitted or `'none'`: no loan payment is touched.
 * @param {{loanPayment?: ('log'|'link'|'none'), loanPaymentId?: number}} [choice]
 */
export const matchInboxTransactionToFixed = (id, fixedExpenseId, { loanPayment, loanPaymentId, updateAmount } = {}) =>
  call('matching bank transaction to fixed expense', () => apiPost(
    API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'match-fixed'),
    {
      fixedExpenseId,
      ...(updateAmount === false ? { updateAmount: false } : {}),
      ...(loanPayment && loanPayment !== 'none' ? { loanPayment, ...(loanPaymentId != null ? { loanPaymentId } : {}) } : {})
    },
    'match fixed expense'
  ));

/** Confirm expected income with this deposit; `updateAmount` sets the income amount to the deposit amount. */
export const matchInboxTransactionToIncome = (id, { incomeSourceId, updateAmount = true }) =>
  call('matching bank deposit to income', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'match-income'), { incomeSourceId, updateAmount }, 'match income'));

/** @param {{name?: string, category?: string}} fields */
export const addInboxTransactionAsIncome = (id, fields) =>
  call('adding bank deposit as income', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'add-income'), fields, 'add income'));

/**
 * Card payments in the Inbox. The row's side decides what the body means:
 * - `{ creditCardPaymentId }`: link the row to a payment that is already recorded;
 * - `{ alsoLinkId? }` on a credit on a card: record the payment (and link the debit that paid it);
 * - `{ paymentMethodId }` on a debit: record the payment to a card that has no bank connection.
 * @returns {Promise<{created: boolean, payment: object, linkedTransactionIds: number[]}>}
 */
export const cardPaymentInboxTransaction = (id, body = {}) =>
  call('recording card payment', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'card-payment'), body, 'record card payment'));

/**
 * Record a transfer out of a bank account as a contribution to an investment (spec 3.3).
 * @returns {Promise<{contribution: object, transaction: object}>}
 */
export const contributionInboxTransaction = (id, investmentId) =>
  call('recording contribution', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'contribution'), { investmentId }, 'record contribution'));

/**
 * Insurance claims a deposit could reimburse, ranked, with the suggested split (null when none fits exactly).
 * @param {{includePaid?: boolean, signal?: AbortSignal}} [options] includePaid: also Paid claims (a second plan)
 * @returns {Promise<{deposit: object, candidates: Array, suggestion: (Array<{expenseId: number, amount: number}>|null),
 *   paidAvailable: number}>}
 */
export const getInsuranceCandidates = (id, { includePaid = false, signal } = {}) =>
  call('fetching insurance claims', () => apiGet(API_ENDPOINTS.PLAID_INBOX_INSURANCE_CANDIDATES(id, includePaid), 'fetch insurance claims', { signal }));

/** Apply a deposit to insurance claims; the amounts must add up to the deposit. @param {Array<{expenseId: number, amount: number}>} claims */
export const applyInsuranceToInboxTransaction = (id, claims) =>
  call('applying deposit to insurance claims', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'insurance'), { claims }, 'apply to insurance claims'));

/** Undo: the claims go back to what they were and the deposit returns to the Inbox. */
export const undoInsuranceReimbursement = (id) =>
  call('undoing insurance reimbursement', () => apiDelete(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'insurance'), 'undo insurance reimbursement'));

/**
 * Expenses a refund on a card or a deposit could repay, ranked, with the suggested one (null when none stands out).
 * @param {{all?: boolean, signal?: AbortSignal}} [options] all: more candidates (every purchase on the card; the whole window)
 * @returns {Promise<{kind: 'refund'|'deposit', row: object, candidates: Array, suggestion: (Array<{expenseId: number, amount: number, alreadyEntered: boolean}>|null),
 *   moreAvailable: boolean}>}
 */
export const getReimbursementCandidates = (id, { all = false, signal } = {}) =>
  call('fetching expenses to repay', () => apiGet(API_ENDPOINTS.PLAID_INBOX_REIMBURSEMENT_CANDIDATES(id, all), 'fetch expenses', { signal }));

/**
 * Apply a refund (one purchase, the whole credit) or a deposit (amounts adding up to it) to expenses.
 * @param {Array<{expenseId: number, amount: number, alreadyEntered?: boolean}>} expenses
 */
export const applyReimbursementToInboxTransaction = (id, expenses) =>
  call('applying to expenses', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'reimbursement'), { expenses }, 'apply to expenses'));

/** Undo: the expenses go back to what they were (a refund's card payment is deleted) and the row returns to the Inbox. */
export const undoReimbursement = (id) =>
  call('undoing reimbursement', () => apiDelete(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'reimbursement'), 'undo reimbursement'));

/**
 * The lines of credit with their recent balance entries, and the entry a lender's deposit most likely explains
 * (spec 3.10).
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<{deposit: {id: number, amount: number, date: string, name: string},
 *   loans: Array<{id: number, name: string, entries: Array<{id: number, year: number, month: number, balance: number,
 *     rate: number, increase: (number|null), drawn: number, drawCount: number, remaining: (number|null)}>}>,
 *   suggestion: ({loanId: number, entryId: number, reason: 'exact'|'room'|'next'}|null)}>}
 */
export const getLoanBalanceCandidates = (id, { signal } = {}) =>
  call('fetching loan balances', () => apiGet(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'loan-balance-candidates'), 'fetch loan balances', { signal }));

/** Link a lender's deposit to the balance entry it explains; the typed balance is not changed. */
export const linkLoanBalanceToInboxTransaction = (id, loanBalanceId) =>
  call('linking deposit to loan balance', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'loan-balance'), { loanBalanceId }, 'link deposit to loan balance'));

/** Undo: the deposit returns to the Inbox; the balance entry is untouched. */
export const unlinkLoanBalance = (id) =>
  call('unlinking deposit from loan balance', () => apiDelete(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'loan-balance'), 'unlink deposit from loan balance'));

/**
 * The deposits linked to a loan's balance entries.
 * @returns {Promise<{draws: Array<{loanBalanceId: number, transactionId: number, date: string, amount: number, name: string}>}>}
 */
export const getLoanDraws = (loanId, { signal } = {}) =>
  call('fetching loan draws', () => apiGet(API_ENDPOINTS.PLAID_LOAN_DRAWS(loanId), 'fetch loan draws', { signal }));

/**
 * The unlinked expenses a settled charge could be split across (spec 3.9), and what to pre-select. Works for a charge
 * still to review (`mode` 'match': a complete set of at least two) and for one already linked to an expense (`mode`
 * 'complete': more expenses, within what is left).
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<{mode: 'match'|'complete', row: object, bankAmount: number, partsTotal: number, remaining: number,
 *   minExpenses: number, parts: Array, candidates: Array, suggestion: (Array<number>|null)}>}
 */
export const getSplitCandidates = (id, { signal } = {}) =>
  call('fetching expenses to split a charge across', () => apiGet(API_ENDPOINTS.PLAID_TRANSACTION_SPLIT_CANDIDATES(id), 'fetch expenses', { signal }));

/** Link a charge to several expenses that add up to it (or, for one already linked, add more within what is left). */
export const splitBankTransaction = (id, expenseIds) =>
  call('splitting bank charge across expenses', () => apiPost(API_ENDPOINTS.PLAID_TRANSACTION_SPLIT(id), { expenseIds }, 'match expenses'));

/** Take an expense out of a split charge; the others stay linked. */
export const removeSplitExpense = (id, expenseId) =>
  call('removing expense from split charge', () => apiDelete(API_ENDPOINTS.PLAID_TRANSACTION_SPLIT_EXPENSE(id, expenseId), 'remove expense from charge'));

/**
 * Review a pending charge (added as an expense) that the bank dropped.
 * @param {{action: 'keep'|'delete_expense'|'link', postedId?: number}} decision
 */
export const resolveCancelledPending = (id, decision) =>
  call('reviewing cancelled pending charge', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'cancelled'), decision, 'review cancelled charge'));

export const ignoreInboxTransaction = (id) =>
  call('ignoring bank transaction', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'ignore'), {}, 'ignore transaction'));

/** Unlink a reviewed bank transaction from its expense, fixed expense or income; it goes back to the Inbox. */
export const unlinkBankTransaction = (id) =>
  call('unlinking bank transaction', () => apiPost(API_ENDPOINTS.PLAID_TRANSACTION_UNLINK(id), {}, 'unlink bank transaction'));

/** Mark every row filed under Not expenses (transfers between accounts) as done. @returns {Promise<{done: number}>} */
export const markAllNotExpensesDone = () =>
  call('marking not expenses done', () => apiPost(API_ENDPOINTS.PLAID_INBOX_NOT_EXPENSES_DONE, {}, 'mark not expenses done'));

/** 'spending' moves a row to To review; 'not_expense' marks it not an expense (done: it leaves the Inbox). */
export const setInboxTransactionBucket = (id, bucket) =>
  call('moving bank transaction', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'bucket'), { bucket }, 'move transaction'));

export const unignoreInboxTransaction = (id) =>
  call('restoring bank transaction', () => apiPost(API_ENDPOINTS.PLAID_INBOX_ACTION(id, 'unignore'), {}, 'restore transaction'));
