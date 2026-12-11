/**
 * Route + controller wiring for the Plaid endpoints, including the disabled (503) gate.
 */

const request = require('supertest');
const express = require('express');

jest.mock('../services/plaidService');
jest.mock('../services/plaidInboxService');
jest.mock('../services/plaidReviewService');
jest.mock('../services/plaidSettlementService');
jest.mock('../services/plaidCardPaymentService');
jest.mock('../services/plaidInsuranceService');
jest.mock('../services/plaidReimbursementService');
jest.mock('../services/plaidSplitService');
jest.mock('../services/plaidSettingsService');
jest.mock('../services/plaidSyncSchedulerService');
jest.mock('../services/plaidCardBalanceService');
jest.mock('../services/plaidFileImportService');
jest.mock('../config/plaid', () => ({ isEnabled: jest.fn() }));

const plaidService = require('../services/plaidService');
const plaidInboxService = require('../services/plaidInboxService');
const plaidReviewService = require('../services/plaidReviewService');
const plaidSettlementService = require('../services/plaidSettlementService');
const plaidCardPaymentService = require('../services/plaidCardPaymentService');
const plaidInsuranceService = require('../services/plaidInsuranceService');
const plaidReimbursementService = require('../services/plaidReimbursementService');
const plaidSplitService = require('../services/plaidSplitService');
const plaidCardBalanceService = require('../services/plaidCardBalanceService');
const plaidFileImportService = require('../services/plaidFileImportService');
const plaidSettingsService = require('../services/plaidSettingsService');
const plaidSyncSchedulerService = require('../services/plaidSyncSchedulerService');
const { isEnabled } = require('../config/plaid');
const plaidRoutes = require('./plaidRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api/plaid', plaidRoutes);
app.use(errorHandler);

describe('plaid routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isEnabled.mockReturnValue(true);
  });

  test('GET /status answers even when disabled', async () => {
    isEnabled.mockReturnValue(false);
    plaidService.getStatus.mockResolvedValue({ enabled: false });

    const res = await request(app).get('/api/plaid/status');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: false });
  });

  test.each([
    ['post', '/api/plaid/link-token'],
    ['get', '/api/plaid/items'],
    ['post', '/api/plaid/sync'],
    ['post', '/api/plaid/accounts/1/import-file'],
  ])('%s %s returns 503 when disabled', async (method, url) => {
    isEnabled.mockReturnValue(false);

    const res = await request(app)[method](url);

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/Settings → Bank Import/);
  });

  describe('the Inbox and file imports never contact Plaid (available while disabled, spec 2.9)', () => {
    beforeEach(() => isEnabled.mockReturnValue(false));

    test.each([
      ['get', '/api/plaid/inbox'],
      ['post', '/api/plaid/inbox/1/ignore'],
      ['post', '/api/plaid/inbox/1/card-payment'],
      ['get', '/api/plaid/inbox/1/insurance-candidates'],
      ['get', '/api/plaid/inbox/1/reimbursement-candidates'],
      ['get', '/api/plaid/transactions/1/split-candidates'],
      ['get', '/api/plaid/file-accounts'],
      ['post', '/api/plaid/payment-methods/1/import-file']
    ])('%s %s is not blocked', async (method, url) => {
      const res = await request(app)[method](url);

      expect(res.status).not.toBe(503);
    });

    test('POST /payment-methods/:id/import-file passes the CSV, from date and dry-run flag', async () => {
      plaidFileImportService.importFileForPaymentMethod.mockResolvedValue({ added: 2 });

      const res = await request(app).post('/api/plaid/payment-methods/9/import-file').send({ csv: 'a,b', fromDate: '2026-10-03', dryRun: true });

      expect(res.status).toBe(200);
      expect(plaidFileImportService.importFileForPaymentMethod).toHaveBeenCalledWith(9, { csv: 'a,b', fromDate: '2026-10-03', dryRun: true });
    });

    test('GET /file-accounts lists the payment methods imported from files only', async () => {
      plaidFileImportService.listFileAccounts.mockResolvedValue([{ id: 1, name: 'RBC VISA' }]);

      const res = await request(app).get('/api/plaid/file-accounts');

      expect(res.body).toEqual({ accounts: [{ id: 1, name: 'RBC VISA' }] });
    });
  });

  describe('settings (available while disabled)', () => {
    beforeEach(() => isEnabled.mockReturnValue(false));

    test('GET /settings', async () => {
      plaidSettingsService.getSettings.mockResolvedValue({ source: 'none', editable: true });

      const res = await request(app).get('/api/plaid/settings');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ source: 'none', editable: true });
    });

    test('PUT /settings passes the body and tab id', async () => {
      plaidSettingsService.saveSettings.mockResolvedValue({ enabled: true });
      const body = { clientId: 'abc', secret: 'def', environment: 'sandbox' };

      const res = await request(app).put('/api/plaid/settings').set('X-Tab-ID', 'tab-1').send(body);

      expect(res.status).toBe(200);
      expect(plaidSettingsService.saveSettings).toHaveBeenCalledWith(body, 'tab-1');
    });

    test('POST /settings/test', async () => {
      plaidSettingsService.testSettings.mockResolvedValue({ ok: false, message: 'Plaid rejected these keys' });

      const res = await request(app).post('/api/plaid/settings/test').send({ environment: 'production' });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(false);
      expect(plaidSettingsService.testSettings).toHaveBeenCalledWith({ environment: 'production' });
    });

    test('DELETE /settings honours the service statusCode', async () => {
      plaidSettingsService.clearSettings.mockRejectedValue(Object.assign(new Error('Disconnect your banks first'), { statusCode: 409 }));

      const res = await request(app).delete('/api/plaid/settings');

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('Disconnect your banks first');
    });
  });

  test('POST /items connects a bank and returns 201', async () => {
    plaidService.connectItem.mockResolvedValue({ id: 1, institutionName: 'Bank', accounts: [] });

    const res = await request(app).post('/api/plaid/items').send({ publicToken: 'public-x', institutionName: 'Bank' });

    expect(res.status).toBe(201);
    expect(plaidService.connectItem).toHaveBeenCalledWith({ publicToken: 'public-x', institutionName: 'Bank' });
  });

  test('PUT /accounts/:id passes the payment method (null clears it)', async () => {
    plaidService.updateAccountMapping.mockResolvedValue({ id: 5, paymentMethodId: null });

    const res = await request(app).put('/api/plaid/accounts/5').send({ paymentMethodId: null });

    expect(res.status).toBe(200);
    expect(plaidService.updateAccountMapping).toHaveBeenCalledWith(5, null);
    expect(plaidService.linkAccountInvestment).not.toHaveBeenCalled();
  });

  test('PUT /accounts/:id with investmentId links the investment (null unlinks) and leaves the payment method alone', async () => {
    plaidService.linkAccountInvestment.mockResolvedValue({ id: 5, investmentId: 3 });

    const linked = await request(app).put('/api/plaid/accounts/5').send({ investmentId: 3 });
    const unlinked = await request(app).put('/api/plaid/accounts/5').send({ investmentId: null });

    expect(linked.status).toBe(200);
    expect(linked.body).toEqual({ id: 5, investmentId: 3 });
    expect(unlinked.status).toBe(200);
    expect(plaidService.linkAccountInvestment.mock.calls).toEqual([[5, 3], [5, null]]);
    expect(plaidService.updateAccountMapping).not.toHaveBeenCalled();
  });

  test('PUT /accounts/:id with showBalance only changes whether the balance shows', async () => {
    plaidService.setAccountShowBalance.mockResolvedValue({ id: 5, showBalance: 1 });

    const res = await request(app).put('/api/plaid/accounts/5').send({ showBalance: true });

    expect(res.status).toBe(200);
    expect(plaidService.setAccountShowBalance).toHaveBeenCalledWith(5, true);
    expect(plaidService.updateAccountMapping).not.toHaveBeenCalled();
    expect(plaidService.linkAccountInvestment).not.toHaveBeenCalled();
  });

  test('GET /inbox defaults to new / To review and forwards the status and bucket filters', async () => {
    plaidInboxService.listInbox.mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });

    await request(app).get('/api/plaid/inbox');
    await request(app).get('/api/plaid/inbox?status=ignored');
    await request(app).get('/api/plaid/inbox?status=new&bucket=not_expense');

    expect(plaidInboxService.listInbox.mock.calls).toEqual([['new', 'spending'], ['ignored', 'spending'], ['new', 'not_expense']]);
  });

  test('POST /inbox/:id/bucket passes the bucket and honours the service statusCode', async () => {
    plaidReviewService.setBucket.mockResolvedValueOnce({ transaction: { id: 3, bucket: 'not_expense' } });
    const ok = await request(app).post('/api/plaid/inbox/3/bucket').send({ bucket: 'not_expense' });
    expect(ok.status).toBe(200);
    expect(plaidReviewService.setBucket).toHaveBeenCalledWith(3, 'not_expense');

    plaidReviewService.setBucket.mockRejectedValueOnce(Object.assign(new Error('Bank transaction was already added'), { statusCode: 409 }));
    expect((await request(app).post('/api/plaid/inbox/3/bucket').send({ bucket: 'spending' })).status).toBe(409);
    expect((await request(app).post('/api/plaid/inbox/abc/bucket').send({ bucket: 'spending' })).status).toBe(400);
  });

  test('POST /inbox/:id/add passes the edits and the tab id', async () => {
    plaidReviewService.addAsExpense.mockResolvedValue({ transaction: {}, expense: { id: 9 } });

    const res = await request(app).post('/api/plaid/inbox/3/add').set('X-Tab-ID', 'tab-7').send({ type: 'Groceries' });

    expect(res.status).toBe(201);
    expect(plaidReviewService.addAsExpense).toHaveBeenCalledWith(3, { type: 'Groceries' }, 'tab-7');
  });

  test('POST /inbox/:id/match honours the service statusCode', async () => {
    plaidReviewService.matchToExpense.mockRejectedValue(Object.assign(new Error('already linked'), { statusCode: 409 }));

    const res = await request(app).post('/api/plaid/inbox/3/match').send({ expenseId: 4 });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('already linked');
    expect(plaidReviewService.matchToExpense).toHaveBeenCalledWith(3, 4, { updateAmount: false });
  });

  test('POST /inbox/:id/match passes updateAmount only when it is exactly true', async () => {
    plaidReviewService.matchToExpense.mockResolvedValue({ transaction: {} });

    await request(app).post('/api/plaid/inbox/3/match').send({ expenseId: 4, updateAmount: true });
    await request(app).post('/api/plaid/inbox/3/match').send({ expenseId: 4, updateAmount: 'yes' });

    expect(plaidReviewService.matchToExpense).toHaveBeenNthCalledWith(1, 3, 4, { updateAmount: true });
    expect(plaidReviewService.matchToExpense).toHaveBeenNthCalledWith(2, 3, 4, { updateAmount: false });
  });

  test('POST /inbox/:id/match-fixed passes the fixed expense, the loan payment choice and the tab id', async () => {
    plaidReviewService.matchToFixedExpense.mockResolvedValue({ transaction: {}, fixedExpense: { id: 8 } });

    const res = await request(app).post('/api/plaid/inbox/3/match-fixed').set('X-Tab-ID', 'tab-2').send({ fixedExpenseId: 8 });
    await request(app).post('/api/plaid/inbox/3/match-fixed').send({ fixedExpenseId: 8, loanPayment: 'link', loanPaymentId: 5 });

    expect(res.status).toBe(200);
    expect(plaidReviewService.matchToFixedExpense).toHaveBeenNthCalledWith(1, 3, 8, 'tab-2', { loanPayment: undefined, loanPaymentId: undefined });
    expect(plaidReviewService.matchToFixedExpense).toHaveBeenNthCalledWith(2, 3, 8, null, { loanPayment: 'link', loanPaymentId: 5 });
  });

  test('POST /inbox/:id/match-income passes the income source, updateAmount and tab id', async () => {
    plaidReviewService.matchToIncome.mockResolvedValue({ transaction: {}, incomeSource: { id: 9 } });

    const kept = await request(app).post('/api/plaid/inbox/3/match-income').set('X-Tab-ID', 'tab-2').send({ incomeSourceId: 9 });
    const declined = await request(app).post('/api/plaid/inbox/3/match-income').send({ incomeSourceId: 9, updateAmount: false });

    expect(kept.status).toBe(200);
    expect(declined.status).toBe(200);
    expect(plaidReviewService.matchToIncome).toHaveBeenNthCalledWith(1, 3, 9, { updateAmount: true }, 'tab-2');
    expect(plaidReviewService.matchToIncome).toHaveBeenNthCalledWith(2, 3, 9, { updateAmount: false }, null);
  });

  test('POST /sync?ifStaleMinutes starts only stale banks in the background and answers at once', async () => {
    plaidService.findStaleItems.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    plaidService.syncItems.mockReturnValue(new Promise(() => {}));

    const res = await request(app).post('/api/plaid/sync?ifStaleMinutes=30');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ started: true, banks: 2 });
    expect(plaidService.findStaleItems).toHaveBeenCalledWith(30);
    expect(plaidService.syncItems).toHaveBeenCalledWith([{ id: 1 }, { id: 2 }], 'on_open');
    expect(plaidService.syncAll).not.toHaveBeenCalled();
  });

  test('POST /sync?ifStaleMinutes does nothing when every bank is fresh, and validates the window', async () => {
    plaidService.findStaleItems.mockResolvedValue([]);

    const fresh = await request(app).post('/api/plaid/sync?ifStaleMinutes=30');
    const invalid = await request(app).post('/api/plaid/sync?ifStaleMinutes=1');

    expect(fresh.body).toEqual({ started: false, banks: 0 });
    expect(plaidService.syncItems).not.toHaveBeenCalled();
    expect(invalid.status).toBe(400);
  });

  test('GET and PUT /sync-settings', async () => {
    plaidSyncSchedulerService.getSettings.mockResolvedValue({ enabled: true, intervalMinutes: 30, startHour: 6, endHour: 23 });
    plaidSyncSchedulerService.saveSettings.mockResolvedValue({ enabled: false, intervalMinutes: 30, startHour: 6, endHour: 23 });

    const got = await request(app).get('/api/plaid/sync-settings');
    const saved = await request(app).put('/api/plaid/sync-settings').set('X-Tab-ID', 'tab-3').send({ enabled: false });

    expect(got.body.intervalMinutes).toBe(30);
    expect(saved.body.enabled).toBe(false);
    expect(plaidSyncSchedulerService.saveSettings).toHaveBeenCalledWith({ enabled: false }, 'tab-3');
  });

  test('POST /link-token passes an itemId for update mode, none for a new bank', async () => {
    plaidService.createLinkToken.mockResolvedValue({ linkToken: 'link-x' });

    await request(app).post('/api/plaid/link-token').send({});
    await request(app).post('/api/plaid/link-token').send({ itemId: 2 });
    const loose = await request(app).post('/api/plaid/link-token').send({ itemId: '2abc' });

    expect(plaidService.createLinkToken).toHaveBeenNthCalledWith(1, { itemId: undefined });
    expect(plaidService.createLinkToken).toHaveBeenNthCalledWith(2, { itemId: 2 });
    // "2abc" must not be read as connection 2
    expect(loose.status).toBe(400);
    expect(plaidService.createLinkToken).toHaveBeenCalledTimes(2);
  });

  test('POST /link-token passes selectAccounts only when it is exactly true', async () => {
    plaidService.createLinkToken.mockResolvedValue({ linkToken: 'link-x' });

    await request(app).post('/api/plaid/link-token').send({ itemId: 2, selectAccounts: true });
    await request(app).post('/api/plaid/link-token').send({ itemId: 2, selectAccounts: 'yes' });

    expect(plaidService.createLinkToken).toHaveBeenNthCalledWith(1, { itemId: 2, selectAccounts: true });
    expect(plaidService.createLinkToken).toHaveBeenNthCalledWith(2, { itemId: 2 });
  });

  test('POST /items/:id/reconnected', async () => {
    plaidService.markReconnected.mockResolvedValue({ item: { id: 2, status: 'ok' }, sync: { added: 0 } });

    const res = await request(app).post('/api/plaid/items/2/reconnected');

    expect(res.status).toBe(200);
    expect(plaidService.markReconnected).toHaveBeenCalledWith(2);
  });

  test('POST /items/:id/refresh', async () => {
    plaidService.requestRefresh.mockResolvedValue({ status: 'needs_login', item: { id: 2, status: 'needs_login' } });

    const res = await request(app).post('/api/plaid/items/2/refresh');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('needs_login');
    expect(plaidService.requestRefresh).toHaveBeenCalledWith(2);
  });

  test('GET /card-balances and POST /card-balances/:id/use-bank-limit', async () => {
    plaidCardBalanceService.getCardBalances.mockResolvedValue({ cards: [{ paymentMethodId: 4, status: 'match' }] });
    plaidCardBalanceService.applyBankCreditLimit.mockResolvedValue({ id: 4, credit_limit: 12000 });

    const list = await request(app).get('/api/plaid/card-balances');
    const limit = await request(app).post('/api/plaid/card-balances/4/use-bank-limit');

    expect(list.body).toEqual({ cards: [{ paymentMethodId: 4, status: 'match' }] });
    expect(limit.body).toEqual({ id: 4, credit_limit: 12000 });
    expect(plaidCardBalanceService.applyBankCreditLimit).toHaveBeenCalledWith(4);
  });

  test('POST /accounts/:id/import-file passes the CSV, from date and dry-run flag', async () => {
    plaidFileImportService.importFile.mockResolvedValue({ added: 4, dryRun: true });

    const res = await request(app).post('/api/plaid/accounts/7/import-file').send({ csv: 'a,b', fromDate: '2026-10-03', dryRun: true });

    expect(res.body).toEqual({ added: 4, dryRun: true });
    expect(plaidFileImportService.importFile).toHaveBeenCalledWith(7, { csv: 'a,b', fromDate: '2026-10-03', dryRun: true });
  });

  test('card balances are behind the 503 gate', async () => {
    isEnabled.mockReturnValue(false);
    expect((await request(app).get('/api/plaid/card-balances')).status).toBe(503);
    expect(plaidCardBalanceService.getCardBalances).not.toHaveBeenCalled();
  });

  test('POST /inbox/:id/add-income returns 201', async () => {
    plaidReviewService.addAsIncome.mockResolvedValue({ transaction: {}, incomeSource: { id: 10 } });

    const res = await request(app).post('/api/plaid/inbox/3/add-income').send({ name: 'Gift', category: 'Gifts' });

    expect(res.status).toBe(201);
    expect(plaidReviewService.addAsIncome).toHaveBeenCalledWith(3, { name: 'Gift', category: 'Gifts' }, null);
  });

  test('POST /inbox/:id/card-payment returns 201 when a payment was recorded and 200 when linked', async () => {
    plaidCardPaymentService.act.mockResolvedValueOnce({ created: true, payment: { id: 5 }, linkedTransactionIds: [3, 4] });
    plaidCardPaymentService.act.mockResolvedValueOnce({ created: false, payment: { id: 5 }, linkedTransactionIds: [4] });

    const recorded = await request(app).post('/api/plaid/inbox/3/card-payment').send({ alsoLinkId: 4 });
    const linked = await request(app).post('/api/plaid/inbox/4/card-payment').send({ creditCardPaymentId: 5 });

    expect(recorded.status).toBe(201);
    expect(linked.status).toBe(200);
    expect(plaidCardPaymentService.act).toHaveBeenNthCalledWith(1, 3, { alsoLinkId: 4 });
    expect(plaidCardPaymentService.act).toHaveBeenNthCalledWith(2, 4, { creditCardPaymentId: 5 });
  });

  test('POST /inbox/:id/card-payment passes service errors with their status', async () => {
    plaidCardPaymentService.act.mockRejectedValue(Object.assign(new Error('That payment already has a bank transaction'), { statusCode: 409 }));

    const res = await request(app).post('/api/plaid/inbox/3/card-payment').send({ creditCardPaymentId: 5 });

    expect(res.status).toBe(409);
  });

  test('POST /inbox/:id/cancelled passes the action, settled row and tab id', async () => {
    plaidSettlementService.resolveCancelled.mockResolvedValue({ action: 'link' });

    const res = await request(app).post('/api/plaid/inbox/3/cancelled').set('X-Tab-ID', 'tab-4').send({ action: 'link', postedId: 9 });

    expect(res.status).toBe(200);
    expect(plaidSettlementService.resolveCancelled).toHaveBeenCalledWith(3, { action: 'link', postedId: 9 }, 'tab-4');
  });

  test('insurance endpoints pass the row, includePaid, claims and tab id, and reject a non-integer id', async () => {
    plaidInsuranceService.candidates.mockResolvedValue({ candidates: [] });
    plaidInsuranceService.apply.mockResolvedValue({ claims: [] });
    plaidInsuranceService.unlink.mockRejectedValue(Object.assign(new Error('not applied'), { statusCode: 404 }));
    const claims = [{ expenseId: 8, amount: 105.3 }];

    const listed = await request(app).get('/api/plaid/inbox/3/insurance-candidates?includePaid=true');
    const applied = await request(app).post('/api/plaid/inbox/3/insurance').set('X-Tab-ID', 'tab-5').send({ claims });
    const undone = await request(app).delete('/api/plaid/inbox/3/insurance').set('X-Tab-ID', 'tab-5');
    const invalid = await request(app).post('/api/plaid/inbox/3x/insurance').send({ claims });

    expect([listed.status, applied.status, undone.status, invalid.status]).toEqual([200, 200, 404, 400]);
    expect(plaidInsuranceService.candidates).toHaveBeenCalledWith(3, { includePaid: true });
    expect(plaidInsuranceService.apply).toHaveBeenCalledTimes(1);
    expect(plaidInsuranceService.apply).toHaveBeenCalledWith(3, claims, 'tab-5');
    expect(plaidInsuranceService.unlink).toHaveBeenCalledWith(3, 'tab-5');
  });

  test('reimbursement endpoints pass the row, all, expenses and tab id, and reject a non-integer id', async () => {
    plaidReimbursementService.candidates.mockResolvedValue({ candidates: [] });
    plaidReimbursementService.apply.mockResolvedValue({ expenses: [] });
    plaidReimbursementService.unlink.mockRejectedValue(Object.assign(new Error('not applied'), { statusCode: 404 }));
    const expenses = [{ expenseId: 8, amount: 13.74, alreadyEntered: true }];

    const listed = await request(app).get('/api/plaid/inbox/3/reimbursement-candidates?all=true');
    const applied = await request(app).post('/api/plaid/inbox/3/reimbursement').set('X-Tab-ID', 'tab-5').send({ expenses });
    const undone = await request(app).delete('/api/plaid/inbox/3/reimbursement').set('X-Tab-ID', 'tab-5');
    const invalid = await request(app).post('/api/plaid/inbox/3x/reimbursement').send({ expenses });

    expect([listed.status, applied.status, undone.status, invalid.status]).toEqual([200, 200, 404, 400]);
    expect(plaidReimbursementService.candidates).toHaveBeenCalledWith(3, { all: true });
    expect(plaidReimbursementService.apply).toHaveBeenCalledTimes(1);
    expect(plaidReimbursementService.apply).toHaveBeenCalledWith(3, expenses, 'tab-5');
    expect(plaidReimbursementService.unlink).toHaveBeenCalledWith(3, 'tab-5');
  });

  test.each([
    ['post', '/api/plaid/inbox/12abc/ignore'],
    ['post', '/api/plaid/inbox/0/add'],
    ['put', '/api/plaid/accounts/-3'],
    ['delete', '/api/plaid/items/1.5'],
    ['post', '/api/plaid/card-balances/abc/use-bank-limit']
  ])('%s %s rejects an id that is not a positive integer without calling a service', async (method, url) => {
    const res = await request(app)[method](url).send({});

    expect(res.status).toBe(400);
    expect(plaidReviewService.ignore).not.toHaveBeenCalled();
    expect(plaidReviewService.addAsExpense).not.toHaveBeenCalled();
    expect(plaidService.updateAccountMapping).not.toHaveBeenCalled();
    expect(plaidService.disconnectItem).not.toHaveBeenCalled();
  });

  test('split endpoints (spec 3.9) pass the row and expenses, and reject non-integer ids', async () => {
    plaidSplitService.candidates.mockResolvedValue({ candidates: [] });
    plaidSplitService.apply.mockResolvedValue({ expenseIds: [8, 9] });
    plaidSplitService.remove.mockRejectedValue(Object.assign(new Error('not part'), { statusCode: 404 }));

    const listed = await request(app).get('/api/plaid/transactions/3/split-candidates');
    const applied = await request(app).post('/api/plaid/transactions/3/split').send({ expenseIds: [8, 9] });
    const removed = await request(app).delete('/api/plaid/transactions/3/split/8');
    const badRow = await request(app).post('/api/plaid/transactions/3x/split').send({ expenseIds: [8, 9] });
    const badExpense = await request(app).delete('/api/plaid/transactions/3/split/x');

    expect([listed.status, applied.status, removed.status, badRow.status, badExpense.status]).toEqual([200, 200, 404, 400, 400]);
    expect(plaidSplitService.candidates).toHaveBeenCalledWith(3);
    expect(plaidSplitService.apply).toHaveBeenCalledTimes(1);
    expect(plaidSplitService.apply).toHaveBeenCalledWith(3, [8, 9]);
    expect(plaidSplitService.remove).toHaveBeenCalledTimes(1);
    expect(plaidSplitService.remove).toHaveBeenCalledWith(3, 8);
  });

  test('DELETE /items/:id returns 204', async () => {
    plaidService.disconnectItem.mockResolvedValue();

    const res = await request(app).delete('/api/plaid/items/2');

    expect(res.status).toBe(204);
    expect(plaidService.disconnectItem).toHaveBeenCalledWith(2);
  });
});
