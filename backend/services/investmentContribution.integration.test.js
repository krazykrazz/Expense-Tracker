/**
 * Integration tests: investment contributions (spec 3.3), by hand and from bank transfers in the Import Inbox ->
 * investmentContributionService / plaidContributionService -> real SQLite. Fixtures follow production: two identical
 * "Transfer out" $75.00 debits on the 27th fund two RESPs.
 */

const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');
const { sqlHelpers, insertItem } = require('../test/plaidFixtures');

jest.mock('../database/db', () => ({
  ...jest.requireActual('../database/db'),
  getDatabase: jest.fn()
}));
jest.mock('./activityLogService');
jest.mock('../config/plaid', () => ({ ...jest.requireActual('../config/plaid'), isEnabled: jest.fn(() => true) }));

const { getDatabase } = require('../database/db');
const activityLogService = require('./activityLogService');
const plaidInboxService = require('./plaidInboxService');
const plaidReviewService = require('./plaidReviewService');
const plaidContributionService = require('./plaidContributionService');
const investmentContributionService = require('./investmentContributionService');
const investmentService = require('./investmentService');

const DEBIT = 2;
const WS_VISA = 4;

let db;
let chequingAccountId;
let visaAccountId;
let joliet;
let amara;
let rrsp;

const { run, get, all } = sqlHelpers(() => db);

const stageTransfer = (transactionId, { date = '2026-11-27', amount = 75, name = 'Transfer out', accountId = chequingAccountId, pending = 0 } = {}) =>
  run(
    `INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, iso_currency_code, date, name, pending, pfc_primary, pfc_detailed, review_bucket)
     VALUES (?, ?, ?, 'CAD', ?, ?, ?, 'TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER', 'not_expense')`,
    [transactionId, accountId, amount, date, name, pending]
  );

const notExpenses = async () => plaidInboxService.listInbox('new', 'not_expense');
const offerFor = async (id) => (await notExpenses()).transactions.find(t => t.id === id).contribution;
const rejectsWith = async (promise, statusCode, message) => {
  await expect(promise).rejects.toMatchObject({ statusCode, ...(message ? { message: expect.stringMatching(message) } : {}) });
};

beforeAll(async () => {
  db = await createIsolatedTestDb();
  getDatabase.mockResolvedValue(db);
});

afterAll(() => cleanupIsolatedTestDb(db));

beforeEach(async () => {
  activityLogService.logEvent.mockClear();
  await run('DELETE FROM plaid_contribution_links');
  await run('DELETE FROM investment_contributions');
  await run('DELETE FROM plaid_transactions');
  await run('DELETE FROM plaid_accounts');
  await run('DELETE FROM plaid_items');
  await run('DELETE FROM investments');
  const itemId = await insertItem(run);
  chequingAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type, payment_method_id) VALUES (?, 'acc-chq', 'Chequing', '5070', 'depository', ?)", [itemId, DEBIT]);
  visaAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type, payment_method_id) VALUES (?, 'acc-visa', 'Visa', 'KL54', 'credit', ?)", [itemId, WS_VISA]);
  joliet = await run("INSERT INTO investments (name, type, initial_value) VALUES ('Joliet RESP WS', 'RESP', 0)");
  amara = await run("INSERT INTO investments (name, type, initial_value) VALUES ('Amara RESP WS', 'RESP', 0)");
  rrsp = await run("INSERT INTO investments (name, type, initial_value) VALUES ('Kevin RRSP', 'RRSP', 0)");
});

describe('contributions entered by hand', () => {
  test('adds, lists newest first with this year and all-time totals, and deletes', async () => {
    const year = Number((await investmentContributionService.list(joliet)).totals.year);
    await investmentContributionService.create({ investment_id: joliet, date: `${year - 1}-12-27`, amount: 75 });
    const added = await investmentContributionService.create({ investment_id: joliet, date: `${year}-01-27`, amount: '75.10', notes: ' January ' });
    expect(added).toMatchObject({ investmentId: joliet, amount: 75.1, notes: 'January', bank: null });
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'investment_contribution_added', 'investment_contribution', added.id,
      `Added a $75.10 contribution to Joliet RESP WS on ${year}-01-27`,
      { investmentId: joliet, investmentName: 'Joliet RESP WS', amount: 75.1, date: `${year}-01-27`, notes: 'January', source: 'manual', plaidTransactionId: null }
    );

    const listed = await investmentContributionService.list(joliet);
    expect(listed.contributions.map(c => c.date)).toEqual([`${year}-01-27`, `${year - 1}-12-27`]);
    expect(listed.totals).toEqual({ year, thisYear: 75.1, allTime: 150.1 });

    await investmentContributionService.delete(added.id);
    expect((await investmentContributionService.list(joliet)).contributions).toHaveLength(1);
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'investment_contribution_deleted', 'investment_contribution', added.id,
      `Deleted the $75.10 contribution to Joliet RESP WS on ${year}-01-27`,
      expect.objectContaining({ investmentName: 'Joliet RESP WS', amount: 75.1, source: 'manual' })
    );
    // A contribution entered by hand returns nothing to the Inbox
    expect(activityLogService.logEvent).not.toHaveBeenCalledWith('plaid_transaction_updated', expect.anything(), expect.anything(), expect.anything(), expect.anything());
  });

  test.each([
    [{ investment_id: 'x', date: '2026-11-27', amount: 75 }, 400, /Choose an investment/],
    [{ investment_id: 999, date: '2026-11-27', amount: 75 }, 404, /Investment not found/],
    [{ investment_id: 1, date: '2026-02-31', amount: 75 }, 400, /valid date/],
    [{ investment_id: 1, date: '2026-11-27', amount: 0 }, 400, /greater than 0/],
    [{ investment_id: 1, date: '2026-11-27', amount: '' }, 400, /greater than 0/],
    [{ investment_id: 1, date: '2026-11-27', amount: 75.123 }, 400, /2 decimal places/]
  ])('refuses %o', async (data, statusCode, message) => {
    const body = { ...data, investment_id: data.investment_id === 1 ? joliet : data.investment_id };
    await rejectsWith(investmentContributionService.create(body), statusCode, message);
    expect(await all('SELECT id FROM investment_contributions')).toHaveLength(0);
  });

  test('deleting the investment deletes its contributions', async () => {
    await investmentContributionService.create({ investment_id: joliet, date: '2026-11-27', amount: 75 });
    await run('DELETE FROM investments WHERE id = ?', [joliet]);
    expect(await all('SELECT id FROM investment_contributions')).toHaveLength(0);
  });
});

describe('contributions from the Import Inbox', () => {
  test('a transfer out is offered, recorded at the bank amount and date, linked, and leaves the Inbox', async () => {
    const id = await stageTransfer('t1');
    const listing = await notExpenses();
    expect(listing.investments.map(i => i.name).sort()).toEqual(['Amara RESP WS', 'Joliet RESP WS', 'Kevin RRSP']);
    expect(listing.transactions[0].contribution).toEqual({ suggestedInvestmentId: null });

    const { contribution, transaction } = await plaidContributionService.record(id, { investmentId: joliet });
    expect(contribution).toMatchObject({ investmentId: joliet, date: '2026-11-27', amount: 75, notes: 'Bank: Transfer out', bank: expect.objectContaining({ transactionId: id, name: 'Transfer out' }) });
    expect(transaction.status).toBe('matched');
    expect((await notExpenses()).transactions).toHaveLength(0);
    expect(activityLogService.logEvent).toHaveBeenCalledWith('plaid_transaction_updated', 'plaid_transaction', id, expect.stringMatching(/contribution to Joliet RESP WS/), expect.objectContaining({ action: 'contribution' }));
  });

  test('two identical transfers in a month suggest the two investments they went to last time, one each', async () => {
    const octJoliet = await stageTransfer('oct-1', { date: '2026-10-27' });
    const octAmara = await stageTransfer('oct-2', { date: '2026-10-27' });
    await plaidContributionService.record(octJoliet, { investmentId: joliet });
    await plaidContributionService.record(octAmara, { investmentId: amara });

    const first = await stageTransfer('nov-1');
    const second = await stageTransfer('nov-2');
    expect((await offerFor(first)).suggestedInvestmentId).toBe(amara);
    expect((await offerFor(second)).suggestedInvestmentId).toBe(joliet);

    // Once Amara's November contribution is recorded, the other transfer still suggests Joliet
    await plaidContributionService.record(first, { investmentId: amara });
    expect((await offerFor(second)).suggestedInvestmentId).toBe(joliet);
  });

  test('the two transfers get one investment each even when they sit in different Inbox tabs', async () => {
    await plaidContributionService.record(await stageTransfer('oct-1', { date: '2026-10-27' }), { investmentId: joliet });
    await plaidContributionService.record(await stageTransfer('oct-2', { date: '2026-10-27' }), { investmentId: amara });
    const inNotExpenses = await stageTransfer('nov-1');
    const inToReview = await stageTransfer('nov-2');
    await run("UPDATE plaid_transactions SET review_bucket = 'spending', bucket_overridden = 1 WHERE id = ?", [inToReview]);

    const fromNotExpenses = (await offerFor(inNotExpenses)).suggestedInvestmentId;
    const fromToReview = (await plaidInboxService.listInbox('new', 'spending')).transactions.find(t => t.id === inToReview).contribution.suggestedInvestmentId;
    expect([fromNotExpenses, fromToReview].sort()).toEqual([joliet, amara].sort());
  });

  test('a learned description is offered even when Plaid gives it no transfer category', async () => {
    const before = await stageTransfer('before', { date: '2026-10-15', name: 'WS RRSP top-up' });
    await plaidContributionService.record(before, { investmentId: rrsp });
    const id = await run(
      `INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, iso_currency_code, date, name, review_bucket)
       VALUES ('later', ?, 500, 'CAD', '2026-11-15', 'WS RRSP top-up', 'spending')`,
      [chequingAccountId]
    );
    const row = (await plaidInboxService.listInbox('new', 'spending')).transactions.find(t => t.id === id);
    expect(row.contribution).toEqual({ suggestedInvestmentId: rrsp });
  });

  test('with no history, a transfer naming one investment type suggests it; e-Transfers, card rows and pending rows get no offer', async () => {
    const named = await stageTransfer('named', { name: 'RRSP contribution' });
    const eTransfer = await run(
      `INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, iso_currency_code, date, name, pfc_primary, review_bucket)
       VALUES ('etr', ?, 40, 'CAD', '2026-11-27', 'Barbara Coady - INTERAC e-Transfer', 'TRANSFER_OUT', 'not_expense')`,
      [chequingAccountId]
    );
    const card = await stageTransfer('card', { accountId: visaAccountId });
    const pending = await stageTransfer('pending', { pending: 1 });

    expect((await offerFor(named)).suggestedInvestmentId).toBe(rrsp);
    expect(await offerFor(eTransfer)).toBeNull();
    expect(await offerFor(card)).toBeNull();
    expect(await offerFor(pending)).toBeNull();
  });

  test('refuses card rows, pending rows, rows already reviewed and unknown investments, changing nothing', async () => {
    const card = await stageTransfer('card', { accountId: visaAccountId, amount: -75 });
    const pending = await stageTransfer('pending', { pending: 1 });
    const done = await stageTransfer('done');
    await run("UPDATE plaid_transactions SET status = 'ignored' WHERE id = ?", [done]);
    const fine = await stageTransfer('fine');

    await rejectsWith(plaidContributionService.record(card, { investmentId: joliet }), 400, /leaving a bank account/);
    await rejectsWith(plaidContributionService.record(pending, { investmentId: joliet }), 400, /pending/);
    await rejectsWith(plaidContributionService.record(done, { investmentId: joliet }), 409);
    await rejectsWith(plaidContributionService.record(fine, { investmentId: 999 }), 404, /Investment not found/);
    await rejectsWith(plaidContributionService.record(fine, {}), 400, /Choose an investment/);
    expect(await all('SELECT id FROM investment_contributions')).toHaveLength(0);
    expect(await all('SELECT id FROM plaid_contribution_links')).toHaveLength(0);
  });

  test('deleting the contribution, or its investment, returns the transfer to the Inbox and tells other tabs; Unlink points there', async () => {
    const id = await stageTransfer('t1');
    const { contribution } = await plaidContributionService.record(id, { investmentId: joliet });
    await rejectsWith(plaidReviewService.unlinkFromBank(id), 409, /contribution/);
    const returned = () => activityLogService.logEvent.mock.calls.filter(([type, entity, entityId, , meta]) =>
      type === 'plaid_transaction_updated' && entity === 'plaid_transaction' && entityId === id && meta.action === 'contribution_undone');

    activityLogService.logEvent.mockClear();
    const deleted = await investmentContributionService.delete(contribution.id);
    expect(deleted.bank).toMatchObject({ transactionId: id });
    expect((await get('SELECT status FROM plaid_transactions WHERE id = ?', [id])).status).toBe('new');
    expect(await all('SELECT id FROM plaid_contribution_links')).toHaveLength(0);
    expect(returned()).toHaveLength(1);
    expect(returned()[0][3]).toBe('Bank transaction "Transfer out" ($75.00, 2026-11-27) is back in the Import Inbox: its contribution to Joliet RESP WS was deleted');
    expect(returned()[0][4]).toEqual({ action: 'contribution_undone', place: 'Transfer out', amount: 75, date: '2026-11-27' });

    await plaidContributionService.record(id, { investmentId: amara });
    await investmentContributionService.create({ investment_id: amara, date: '2026-11-01', amount: 20 });
    activityLogService.logEvent.mockClear();
    await investmentService.deleteInvestment(amara);
    expect((await get('SELECT status FROM plaid_transactions WHERE id = ?', [id])).status).toBe('new');
    expect(returned()).toHaveLength(1);
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'investment_deleted', 'investment', amara,
      'Deleted investment: Amara RESP WS and its 2 contributions (1 bank transfer back in the Import Inbox)',
      expect.objectContaining({ contributionsDeleted: 2, transfersReturned: 1 })
    );
  });
});
