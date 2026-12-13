const { asyncHandler } = require('../middleware/errorHandler');
const plaidService = require('../services/plaidService');
const plaidInboxService = require('../services/plaidInboxService');
const plaidReviewService = require('../services/plaidReviewService');
const plaidSettlementService = require('../services/plaidSettlementService');
const plaidCardPaymentService = require('../services/plaidCardPaymentService');
const plaidContributionService = require('../services/plaidContributionService');
const plaidLoanBalanceService = require('../services/plaidLoanBalanceService');
const plaidInsuranceService = require('../services/plaidInsuranceService');
const plaidReimbursementService = require('../services/plaidReimbursementService');
const plaidSplitService = require('../services/plaidSplitService');
const plaidCardBalanceService = require('../services/plaidCardBalanceService');
const plaidCycleCheckService = require('../services/plaidCycleCheckService');
const plaidFileImportService = require('../services/plaidFileImportService');
const plaidSettingsService = require('../services/plaidSettingsService');
const plaidSyncSchedulerService = require('../services/plaidSyncSchedulerService');
const { runWithTabId } = require('../utils/requestContext');
const { fail } = require('../utils/httpError');

const tabIdOf = (req) => req.headers['x-tab-id'] ?? null;
/**
 * A positive integer id (a bank connection, account, card or bank transaction): parseInt would read "12abc" as 12
 * and act on another row.
 * @throws 400 otherwise
 */
const positiveId = (value, name = 'id') => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw fail(`${name} must be a positive integer`, 400);
  }
  return id;
};

/** The route's :id. */
const idParam = (req) => positiveId(req.params.id);

/** GET /api/plaid/status */
const getStatus = asyncHandler(async (req, res) => {
  res.json(await plaidService.getStatus());
});

/** GET /api/plaid/settings (secrets are only ever returned as masked hints) */
const getSettings = asyncHandler(async (req, res) => {
  res.json(await plaidSettingsService.getSettings());
});

/**
 * PUT /api/plaid/settings
 * Body: { clientId?, secret?, environment? } (blank fields keep the saved value)
 */
const saveSettings = asyncHandler(async (req, res) => {
  res.json(await plaidSettingsService.saveSettings(req.body || {}, tabIdOf(req)));
});

/**
 * POST /api/plaid/settings/test
 * Body: same as PUT; nothing is saved
 */
const testSettings = asyncHandler(async (req, res) => {
  res.json(await plaidSettingsService.testSettings(req.body || {}));
});

/** DELETE /api/plaid/settings */
const clearSettings = asyncHandler(async (req, res) => {
  res.json(await plaidSettingsService.clearSettings(tabIdOf(req)));
});

/**
 * POST /api/plaid/link-token
 * Body: { itemId? } — with itemId, a token to repair that connection (Plaid update mode);
 * { itemId, selectAccounts: true } also lets the user choose which accounts to share (adding a new one)
 */
const createLinkToken = asyncHandler(async (req, res) => {
  const { itemId, selectAccounts } = req.body || {};
  res.json(await plaidService.createLinkToken({
    itemId: itemId === undefined || itemId === null ? undefined : positiveId(itemId, 'itemId'),
    ...(selectAccounts === true ? { selectAccounts: true } : {})
  }));
});

/** POST /api/plaid/items/:id/reconnected — the user logged in again through update mode */
const reconnectedItem = asyncHandler(async (req, res) => {
  res.json(await plaidService.markReconnected(idParam(req)));
});

/**
 * POST /api/plaid/items/:id/refresh
 * Ask Plaid to fetch from the bank now. `{ status: 'needs_login' }` when the bank needs a login first.
 */
const refreshItem = asyncHandler(async (req, res) => {
  res.json(await plaidService.requestRefresh(idParam(req)));
});

/**
 * GET /api/plaid/card-balances
 * Bank vs tracker balance for every credit card mapped to a bank account, with likely causes of a difference.
 */
const getCardBalances = asyncHandler(async (req, res) => {
  res.json(await plaidCardBalanceService.getCardBalances());
});

/**
 * GET /api/plaid/card-cycles/:id
 * Bank vs tracker for the card's last closed statement cycles the bank history covers, with what explains each difference.
 */
const getCardCycleChecks = asyncHandler(async (req, res) => {
  res.json(await plaidCycleCheckService.getCycleChecks(idParam(req)));
});

/**
 * POST /api/plaid/card-balances/:id/use-bank-limit
 * Set the credit card's limit (payment method :id) to the one the bank reports.
 */
const useBankCreditLimit = asyncHandler(async (req, res) => {
  res.json(await plaidCardBalanceService.applyBankCreditLimit(idParam(req)));
});

/**
 * POST /api/plaid/accounts/:id/import-file
 * Body: { csv, fromDate?, dryRun? } — a CSV exported from the bank's website (fallback when Plaid can't fetch).
 */
const importBankFile = asyncHandler(async (req, res) => {
  const { csv, fromDate, dryRun } = req.body || {};
  res.json(await plaidFileImportService.importFile(idParam(req), { csv, fromDate, dryRun: dryRun === true }));
});

/**
 * POST /api/plaid/payment-methods/:id/import-file
 * Body: { csv, fromDate?, dryRun? } — a CSV from a bank Plaid doesn't connect, imported into a payment method (spec 2.9).
 */
const importPaymentMethodFile = asyncHandler(async (req, res) => {
  const { csv, fromDate, dryRun } = req.body || {};
  res.json(await plaidFileImportService.importFileForPaymentMethod(idParam(req), { csv, fromDate, dryRun: dryRun === true }));
});

/** GET /api/plaid/file-accounts — payment methods imported from files only, with their row counts */
const listFileAccounts = asyncHandler(async (req, res) => {
  res.json({ accounts: await plaidFileImportService.listFileAccounts() });
});

/**
 * POST /api/plaid/items
 * Body: { publicToken, institutionName? }
 */
const connectItem = asyncHandler(async (req, res) => {
  res.status(201).json(await plaidService.connectItem(req.body || {}));
});

/** GET /api/plaid/items */
const listItems = asyncHandler(async (req, res) => {
  res.json({ items: await plaidService.listItems() });
});

/** DELETE /api/plaid/items/:id */
const disconnectItem = asyncHandler(async (req, res) => {
  await plaidService.disconnectItem(idParam(req));
  res.status(204).send();
});

/**
 * PUT /api/plaid/accounts/:id
 * Body: { paymentMethodId: number|null } maps the account to a payment method (null = don't import);
 * { investmentId: number|null } links an investment account to an investment (null = unlink);
 * { showBalance: boolean } shows a deposit account's balance on the Financial Overview and in net worth.
 */
const updateAccount = asyncHandler(async (req, res) => {
  const { paymentMethodId, investmentId, showBalance } = req.body || {};
  if (showBalance !== undefined) {
    res.json(await plaidService.setAccountShowBalance(idParam(req), showBalance));
    return;
  }
  res.json(investmentId !== undefined
    ? await plaidService.linkAccountInvestment(idParam(req), investmentId)
    : await plaidService.updateAccountMapping(idParam(req), paymentMethodId ?? null));
});

/**
 * POST /api/plaid/sync — Sync now.
 * POST /api/plaid/sync?ifStaleMinutes=N — automatic sync when the app is opened: syncs, in the background,
 * only banks not synced in the last N minutes (5-1440) and answers at once with `{ started, banks }`.
 */
const sync = asyncHandler(async (req, res) => {
  if (req.query.ifStaleMinutes === undefined) {
    return res.json(await plaidService.syncAll());
  }
  const minutes = parseInt(req.query.ifStaleMinutes, 10);
  if (Number.isNaN(minutes) || minutes < 5 || minutes > 1440) {
    return res.status(400).json({ error: 'ifStaleMinutes must be between 5 and 1440' });
  }
  const stale = await plaidService.findStaleItems(minutes);
  if (stale.length > 0) {
    // Outside the request's tab context: the opening tab must also receive the resulting sync event
    runWithTabId(null, () => plaidService.syncItems(stale, 'on_open'));
  }
  res.json({ started: stale.length > 0, banks: stale.length });
});

/** GET /api/plaid/sync-settings */
const getSyncSettings = asyncHandler(async (req, res) => {
  res.json(await plaidSyncSchedulerService.getSettings());
});

/**
 * PUT /api/plaid/sync-settings
 * Body: { enabled?, intervalMinutes? (30|60|120), startHour? (0-23), endHour? (1-24) }
 */
const saveSyncSettings = asyncHandler(async (req, res) => {
  res.json(await plaidSyncSchedulerService.saveSettings(req.body || {}, tabIdOf(req)));
});

/** GET /api/plaid/inbox?status=new|ignored&bucket=spending|not_expense (bucket: the tab of 'new' rows) */
const getInbox = asyncHandler(async (req, res) => {
  res.json(await plaidInboxService.listInbox(req.query.status || 'new', req.query.bucket || 'spending'));
});

/**
 * POST /api/plaid/inbox/:id/add
 * Body: { type, place?, date?, notes? }
 */
const addAsExpense = asyncHandler(async (req, res) => {
  res.status(201).json(await plaidReviewService.addAsExpense(idParam(req), req.body || {}, tabIdOf(req)));
});

/**
 * POST /api/plaid/inbox/:id/add-split
 * Body: { parts: [{ type, amount, notes? }] (at least two, adding up to the charge), place?, date? }
 */
const addAsSplit = asyncHandler(async (req, res) => {
  res.status(201).json(await plaidSplitService.addAsSplit(idParam(req), req.body || {}, tabIdOf(req)));
});

/**
 * POST /api/plaid/inbox/:id/match
 * Body: { expenseId, updateAmount? } (updateAmount: also set a plain expense's amount to the bank's)
 */
const matchToExpense = asyncHandler(async (req, res) => {
  const { expenseId, updateAmount } = req.body || {};
  res.json(await plaidReviewService.matchToExpense(idParam(req), expenseId, { updateAmount: updateAmount === true }));
});

/**
 * POST /api/plaid/inbox/:id/match-fixed
 * Body: { fixedExpenseId, loanPayment?: 'log'|'link'|'none', loanPaymentId? }
 */
const matchToFixedExpense = asyncHandler(async (req, res) => {
  const { fixedExpenseId, loanPayment, loanPaymentId, updateAmount } = req.body || {};
  res.json(await plaidReviewService.matchToFixedExpense(idParam(req), fixedExpenseId, tabIdOf(req), { loanPayment, loanPaymentId, updateAmount }));
});

/**
 * POST /api/plaid/inbox/:id/match-income
 * Body: { incomeSourceId, updateAmount? = true }
 */
const matchToIncome = asyncHandler(async (req, res) => {
  const { incomeSourceId, updateAmount } = req.body || {};
  res.json(await plaidReviewService.matchToIncome(idParam(req), incomeSourceId, { updateAmount: updateAmount !== false }, tabIdOf(req)));
});

/**
 * POST /api/plaid/inbox/:id/add-income
 * Body: { name?, category? }
 */
const addAsIncome = asyncHandler(async (req, res) => {
  res.status(201).json(await plaidReviewService.addAsIncome(idParam(req), req.body || {}, tabIdOf(req)));
});

/**
 * POST /api/plaid/inbox/:id/card-payment
 * Body (the row's side decides): { creditCardPaymentId } links to a recorded payment; { alsoLinkId? } on a card
 * credit records the payment (and links the paying debit); { paymentMethodId } on a debit records it to a card
 * with no bank connection. 201 when a payment was recorded, 200 when linked.
 */
const cardPayment = asyncHandler(async (req, res) => {
  const result = await plaidCardPaymentService.act(idParam(req), req.body || {});
  res.status(result.created ? 201 : 200).json(result);
});

/**
 * POST /api/plaid/inbox/:id/contribution
 * Body: { investmentId } — record a transfer out of a bank account as a contribution to that investment (spec 3.3)
 */
const recordContribution = asyncHandler(async (req, res) => {
  res.status(201).json(await plaidContributionService.record(idParam(req), req.body || {}));
});

/**
 * POST /api/plaid/inbox/:id/cancelled
 * Body: { action: 'keep'|'delete_expense'|'link', postedId? } — review a pending charge the bank dropped
 */
const resolveCancelled = asyncHandler(async (req, res) => {
  const { action, postedId } = req.body || {};
  res.json(await plaidSettlementService.resolveCancelled(idParam(req), { action, postedId }, tabIdOf(req)));
});

/** The :id of an inbox row (see idParam). */
const inboxIdParam = (req) => idParam(req);

/** GET /api/plaid/inbox/:id/insurance-candidates?includePaid=true — insurance claims a deposit can reimburse */
const getInsuranceCandidates = asyncHandler(async (req, res) => {
  res.json(await plaidInsuranceService.candidates(inboxIdParam(req), { includePaid: req.query.includePaid === 'true' }));
});

/**
 * POST /api/plaid/inbox/:id/insurance
 * Body: { claims: [{ expenseId, amount }] } — amounts add up to the deposit
 */
const applyInsurance = asyncHandler(async (req, res) => {
  res.json(await plaidInsuranceService.apply(inboxIdParam(req), (req.body || {}).claims, tabIdOf(req)));
});

/** DELETE /api/plaid/inbox/:id/insurance — undo: the deposit returns to the Inbox and the claims are recomputed */
const unlinkInsurance = asyncHandler(async (req, res) => {
  res.json(await plaidInsuranceService.unlink(inboxIdParam(req), tabIdOf(req)));
});

/** GET /api/plaid/inbox/:id/loan-balance-candidates — lines of credit with their recent balance entries (spec 3.10) */
const getLoanBalanceCandidates = asyncHandler(async (req, res) => {
  res.json(await plaidLoanBalanceService.candidates(inboxIdParam(req)));
});

/**
 * POST /api/plaid/inbox/:id/loan-balance
 * Body: { loanBalanceId } — link a lender's deposit to the balance entry it explains; the balance is not changed
 */
const linkLoanBalance = asyncHandler(async (req, res) => {
  res.status(201).json(await plaidLoanBalanceService.link(inboxIdParam(req), req.body || {}));
});

/** DELETE /api/plaid/inbox/:id/loan-balance — undo: the deposit returns to the Inbox */
const unlinkLoanBalance = asyncHandler(async (req, res) => {
  res.json(await plaidLoanBalanceService.unlink(inboxIdParam(req)));
});

/** GET /api/plaid/loans/:id/draws — the deposits linked to a loan's balance entries */
const getLoanDraws = asyncHandler(async (req, res) => {
  res.json({ draws: await plaidLoanBalanceService.drawsForLoan(idParam(req)) });
});

/** GET /api/plaid/inbox/:id/reimbursement-candidates?all=true — expenses a card refund or a deposit could repay */
const getReimbursementCandidates = asyncHandler(async (req, res) => {
  res.json(await plaidReimbursementService.candidates(inboxIdParam(req), { all: req.query.all === 'true' }));
});

/**
 * POST /api/plaid/inbox/:id/reimbursement
 * Body: { expenses: [{ expenseId, amount, alreadyEntered? }] } — a refund repays one purchase, a deposit's amounts add up to it
 */
const applyReimbursement = asyncHandler(async (req, res) => {
  res.json(await plaidReimbursementService.apply(inboxIdParam(req), (req.body || {}).expenses, tabIdOf(req)));
});

/** DELETE /api/plaid/inbox/:id/reimbursement — undo: the expenses are restored and the row returns to the Inbox */
const unlinkReimbursement = asyncHandler(async (req, res) => {
  res.json(await plaidReimbursementService.unlink(inboxIdParam(req), tabIdOf(req)));
});

/** GET /api/plaid/transactions/:id/split-candidates — expenses a settled charge could be split across (spec 3.9) */
const getSplitCandidates = asyncHandler(async (req, res) => {
  res.json(await plaidSplitService.candidates(inboxIdParam(req)));
});

/**
 * POST /api/plaid/transactions/:id/split
 * Body: { expenseIds: [number] } — a charge to review is matched to a complete set of at least two expenses; a charge
 * already linked to an expense takes more expenses, within the charge
 */
const splitTransaction = asyncHandler(async (req, res) => {
  res.json(await plaidSplitService.apply(inboxIdParam(req), (req.body || {}).expenseIds));
});

/** DELETE /api/plaid/transactions/:id/split/:expenseId — take an expense out of a split charge */
const removeSplitExpense = asyncHandler(async (req, res) => {
  const expenseId = Number(req.params.expenseId);
  if (!Number.isInteger(expenseId) || expenseId <= 0) {
    throw fail('Expense id must be a positive integer', 400);
  }
  res.json(await plaidSplitService.remove(inboxIdParam(req), expenseId));
});

/** POST /api/plaid/inbox/:id/ignore */
const ignore = asyncHandler(async (req, res) => {
  res.json(await plaidReviewService.ignore(idParam(req)));
});

/**
 * POST /api/plaid/inbox/:id/bucket
 * Body: { bucket: 'spending'|'not_expense' } — move a row between To review and Not expenses
 */
const setBucket = asyncHandler(async (req, res) => {
  res.json(await plaidReviewService.setBucket(inboxIdParam(req), (req.body || {}).bucket));
});

/** POST /api/plaid/transactions/:id/unlink: return a reviewed bank row to the Inbox, keeping what it was linked to */
const unlinkTransaction = asyncHandler(async (req, res) => {
  res.json(await plaidReviewService.unlinkFromBank(idParam(req)));
});

/** POST /api/plaid/inbox/not-expenses/done: mark every row filed under Not expenses as done */
const markAllNotExpensesDone = asyncHandler(async (req, res) => {
  res.json(await plaidReviewService.markAllNotExpensesDone());
});

/** POST /api/plaid/inbox/:id/unignore */
const unignore = asyncHandler(async (req, res) => {
  res.json(await plaidReviewService.unignore(idParam(req)));
});

module.exports = {
  getCardBalances,
  markAllNotExpensesDone,
  unlinkTransaction,
  getCardCycleChecks,
  useBankCreditLimit,
  importBankFile,
  importPaymentMethodFile,
  listFileAccounts,
  getStatus,
  getSettings,
  saveSettings,
  testSettings,
  clearSettings,
  createLinkToken,
  reconnectedItem,
  refreshItem,
  connectItem,
  listItems,
  disconnectItem,
  updateAccount,
  sync,
  getSyncSettings,
  saveSyncSettings,
  getInbox,
  addAsExpense,
  addAsSplit,
  matchToExpense,
  matchToFixedExpense,
  matchToIncome,
  addAsIncome,
  cardPayment,
  recordContribution,
  getInsuranceCandidates,
  applyInsurance,
  unlinkInsurance,
  getLoanBalanceCandidates,
  linkLoanBalance,
  unlinkLoanBalance,
  getLoanDraws,
  getReimbursementCandidates,
  applyReimbursement,
  unlinkReimbursement,
  getSplitCandidates,
  splitTransaction,
  removeSplitExpense,
  resolveCancelled,
  ignore,
  unignore,
  setBucket
};
