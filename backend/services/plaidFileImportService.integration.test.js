/**
 * Integration tests: plaidFileImportService -> plaidRepository / plaidInboxService -> real SQLite.
 * Covers importing a bank CSV export next to what Plaid already sent: preview, de-duplication, re-import,
 * pending charges completing, account checks and the activity log.
 */

const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');
const { sqlHelpers, insertItem } = require('../test/plaidFixtures');

jest.mock('../database/db', () => ({
  ...jest.requireActual('../database/db'),
  getDatabase: jest.fn()
}));
jest.mock('./activityLogService');
jest.mock('../config/plaid', () => ({
  ...jest.requireActual('../config/plaid'),
  getPlaidConfig: jest.fn(() => ({ environment: 'sandbox' }))
}));

const { getDatabase } = require('../database/db');
const activityLogService = require('./activityLogService');
const plaidFileImportService = require('./plaidFileImportService');
const plaidFileImportRepository = require('../repositories/plaidFileImportRepository');
const plaidInboxService = require('./plaidInboxService');
const plaidReviewService = require('./plaidReviewService');

const DEBIT = 2;
const CREDIT_CARD = 4;
const CARD_HEADER = 'transaction_date,transaction_type,status,merchant,amount,currency,notes,category';
const CHEQUING_HEADER = 'transaction_date,transaction_time,account_number,account_type,transaction_type,transaction_sub_type,status,payee,payee_email,amount,currency,notes';
const cardCsv = (...lines) => [CARD_HEADER, ...lines].join('\n');

let db;
let cardAccountId;
let chequingAccountId;
let unmappedAccountId;

const { run, all, get } = sqlHelpers(() => db);

const stagePlaid = (transactionId, accountId, amount, date, extra = {}) =>
  run(
    `INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, date, authorized_date, name, merchant_name, status, expense_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [transactionId, accountId, amount, date, extra.authorizedDate ?? date, extra.name || 'BANK ROW', extra.merchantName ?? 'Bank Merchant', extra.status || 'matched', extra.expenseId ?? null]
  );
const fileRows = () => all("SELECT transaction_id AS tid, amount, date, name, pending, status, expense_id AS expenseId FROM plaid_transactions WHERE transaction_id LIKE 'file:%' ORDER BY date, id");

beforeAll(async () => {
  db = await createIsolatedTestDb();
  getDatabase.mockResolvedValue(db);
});

afterAll(() => cleanupIsolatedTestDb(db));

beforeEach(async () => {
  activityLogService.logEvent.mockClear();
  await run('DELETE FROM plaid_transactions');
  await run('DELETE FROM plaid_accounts');
  await run('DELETE FROM plaid_items');
  await run('DELETE FROM expenses');
  const itemId = await insertItem(run);
  cardAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type, payment_method_id) VALUES (?, 'acc-card', 'Visa', 'KL54', 'credit', ?)", [itemId, CREDIT_CARD]);
  chequingAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type, payment_method_id) VALUES (?, 'acc-chq', 'Chequing', '5678', 'depository', ?)", [itemId, DEBIT]);
  unmappedAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type) VALUES (?, 'acc-sav', 'Savings', '9999', 'depository')", [itemId]);
});

describe('plaidFileImportService', () => {
  test('previews without writing, skips history before Plaid\'s first date, and leaves what Plaid already sent', async () => {
    await stagePlaid('plaid-1', cardAccountId, 20, '2026-10-10');
    await stagePlaid('plaid-2', cardAccountId, 33.5, '2026-10-20');
    const csv = cardCsv(
      '2026-11-04,Purchase,Pending,Corner Cafe,-10.40,CAD,,',
      '2026-11-03,Purchase,Completed,Grocer,-44.57,CAD,,',
      '2026-10-21,Purchase,Completed,Hardware,-33.50,CAD,,',
      '2026-10-10,Purchase,Completed,Pharmacy,-20.00,CAD,,',
      '2026-09-15,Purchase,Completed,Old Store,-99.00,CAD,,'
    );

    const preview = await plaidFileImportService.importFile(cardAccountId, { csv, dryRun: true });

    expect(preview).toMatchObject({
      format: 'wealthsimple_credit_card', fromDate: '2026-10-10', defaultFromDate: '2026-10-10', dryRun: true,
      total: 5, beforeFrom: 1, alreadyFromBank: 2, added: 2, pendingAdded: 1, updated: 0, unchanged: 0
    });
    expect(await fileRows()).toEqual([]);
    expect(activityLogService.logEvent).not.toHaveBeenCalled();
  });

  test('stages new rows for review in the Inbox, tagged as from a file; importing again changes nothing', async () => {
    await stagePlaid('plaid-1', cardAccountId, 20, '2026-10-10');
    const csv = cardCsv(
      '2026-11-04,Purchase,Pending,Corner Cafe,-10.40,CAD,,',
      '2026-11-03,Purchase,Completed,Grocer,-44.57,CAD,,'
    );

    const imported = await plaidFileImportService.importFile(cardAccountId, { csv });
    const again = await plaidFileImportService.importFile(cardAccountId, { csv });

    expect(imported).toMatchObject({ added: 2, updated: 0 });
    expect(again).toMatchObject({ added: 0, updated: 0, unchanged: 2 });
    const { transactions } = await plaidInboxService.listInbox('new');
    expect(transactions.map(t => [t.place, t.amount, t.pending, t.source, t.paymentMethodId])).toEqual([
      ['Corner Cafe', 10.4, true, 'file', CREDIT_CARD],
      ['Grocer', 44.57, false, 'file', CREDIT_CARD]
    ]);
    expect(activityLogService.logEvent).toHaveBeenCalledTimes(1);
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'plaid_file_imported', 'plaid_transaction', null,
      'Imported Wealthsimple credit card file into Test Bank Visa: 2 new, 0 updated',
      expect.objectContaining({ added: 2, updated: 0, alreadyFromBank: 0 })
    );
  });

  test('a later export settles a pending charge already added as an expense', async () => {
    await plaidFileImportService.importFile(cardAccountId, { csv: cardCsv('2026-11-04,Purchase,Pending,Corner Cafe,-10.40,CAD,,'), fromDate: '2026-11-01' });
    const [row] = await all("SELECT id FROM plaid_transactions WHERE transaction_id LIKE 'file:%'");
    await plaidReviewService.addAsExpense(row.id, { type: 'Dining Out' });

    const result = await plaidFileImportService.importFile(cardAccountId, {
      csv: cardCsv('2026-11-04,Purchase,Completed,Corner Cafe,-10.40,CAD,,'), fromDate: '2026-11-01'
    });

    expect(result).toMatchObject({ updated: 1, settled: 1, added: 0 });
    const [settled] = await fileRows();
    expect(settled).toMatchObject({ pending: 0, status: 'added' });
    // A Wealthsimple export has one date per row, so there's no later posting date to record
    expect(await get('SELECT amount, posted_date AS postedDate FROM expenses WHERE id = ?', [settled.expenseId]))
      .toEqual({ amount: 10.4, postedDate: null });
    expect(activityLogService.logEvent).toHaveBeenCalledWith(
      'plaid_transaction_updated', 'plaid_transaction', expect.any(Number),
      expect.stringContaining('settled'), expect.objectContaining({ action: 'settled' })
    );
  });

  test('reads chequing exports and checks the file belongs to the account', async () => {
    const csv = [
      CHEQUING_HEADER,
      '2026-11-04,09:10:39,12345678,Chequing,Withdrawal,E Transfer,Completed,A Friend,,-80.00,CAD,',
      '2026-11-03,17:00:00,12345678,Chequing,Deposit,Aft,Completed,Employer,,1500.00,CAD,'
    ].join('\n');

    const result = await plaidFileImportService.importFile(chequingAccountId, { csv, fromDate: '2026-11-01' });

    expect(result).toMatchObject({ format: 'wealthsimple_chequing', added: 2 });
    expect((await fileRows()).map(r => [r.name, r.amount])).toEqual([['Employer - Aft', -1500], ['A Friend - E Transfer', 80]]);
    await expect(plaidFileImportService.importFile(cardAccountId, { csv })).rejects
      .toMatchObject({ statusCode: 400, message: 'This is a Wealthsimple chequing file, but Visa is a credit card account.' });
  });

  test.each([
    ['the account is not mapped to a payment method', () => unmappedAccountId, cardCsv('2026-11-04,Purchase,Completed,X,-1.00,CAD,,'), 400, /Choose a payment method for Savings/],
    ['the account number does not match', () => chequingAccountId,
      [CHEQUING_HEADER, '2026-11-04,09:10:39,87654321,Chequing,Withdrawal,E Transfer,Completed,X,,-1.00,CAD,'].join('\n'), 400, 'This file is for ••4321, not Chequing ••5678.'],
    ['the from date is invalid', () => cardAccountId, cardCsv('2026-11-04,Purchase,Completed,X,-1.00,CAD,,'), 400, 'From date must be YYYY-MM-DD'],
    ['the account does not exist', () => 99999, cardCsv('2026-11-04,Purchase,Completed,X,-1.00,CAD,,'), 404, 'Bank account not found']
  ])('refuses when %s', async (_, accountId, csv, statusCode, message) => {
    const fromDate = /from date/i.test(String(message)) ? '04/11/2026' : undefined;
    await expect(plaidFileImportService.importFile(accountId(), { csv, fromDate })).rejects
      .toMatchObject({ statusCode, message: expect.stringMatching(message instanceof RegExp ? message : new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))) });
  });

  test('refuses a bank connected in the other environment', async () => {
    await run("UPDATE plaid_items SET environment = 'production'");
    await expect(plaidFileImportService.importFile(cardAccountId, { csv: cardCsv('2026-11-04,Purchase,Completed,X,-1.00,CAD,,') }))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  describe('a payment method with no Plaid connection (RBC, spec 2.9)', () => {
    const RBC_HEADER = 'Account Type,Account Number,Transaction Date,Cheque Number,Description 1,Description 2,CAD$,USD$';
    const rbcCsv = (...lines) => [RBC_HEADER, ...lines].join('\n');
    const FIRST_FILE = rbcCsv(
      'Visa,4512000000001234,10/6/2026,,PAYMENT - THANK YOU,,67.4,',
      'Visa,4512000000001234,11/17/2026,,PET FOOD STORE,Hamilton,-39.49,',
      'Visa,4512000000001234,11/20/2026,,BAKERY,,-4.5,'
    );
    let rbcId;

    beforeAll(async () => {
      rbcId = await run("INSERT INTO payment_methods (type, display_name, full_name, is_active) VALUES ('credit_card', 'RBC VISA', 'RBC VISA', 1)");
    });

    beforeEach(() => run('DELETE FROM plaid_accounts WHERE source = ?', ['file']));

    test('a preview writes nothing, not even the stand-in account', async () => {
      const preview = await plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: FIRST_FILE, fromDate: '2026-10-01', dryRun: true });

      expect(preview).toMatchObject({ format: 'rbc_credit_card', accountName: 'RBC VISA', fromDate: '2026-10-01', total: 3, added: 3, dryRun: true });
      expect(await all("SELECT id FROM plaid_accounts WHERE source = 'file'")).toEqual([]);
      expect(await fileRows()).toEqual([]);
      expect(activityLogService.logEvent).not.toHaveBeenCalled();
    });

    test('the first import creates the stand-in account and stages the rows in the Inbox; importing again changes nothing', async () => {
      const imported = await plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: FIRST_FILE, fromDate: '2026-10-01' });
      const again = await plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: FIRST_FILE, fromDate: '2026-10-01' });

      expect(imported).toMatchObject({ added: 3, updated: 0 });
      expect(again).toMatchObject({ added: 0, updated: 0, unchanged: 3 });
      expect(await all("SELECT plaid_item_id AS itemId, account_id AS accountId, name, mask, type, payment_method_id AS paymentMethodId FROM plaid_accounts WHERE source = 'file'"))
        .toEqual([{ itemId: null, accountId: `file:pm:${rbcId}`, name: 'RBC VISA', mask: '1234', type: 'credit', paymentMethodId: rbcId }]);
      const { transactions } = await plaidInboxService.listInbox('new');
      expect(transactions.map(t => [t.place, t.amount, t.source, t.paymentMethodId])).toEqual([
        ['BAKERY', 4.5, 'file', rbcId],
        ['PET FOOD STORE Hamilton', 39.49, 'file', rbcId],
        ['PAYMENT - THANK YOU', -67.4, 'file', rbcId]
      ]);
      expect(activityLogService.logEvent).toHaveBeenCalledTimes(1);
      expect(activityLogService.logEvent).toHaveBeenCalledWith(
        'plaid_file_imported', 'plaid_transaction', null,
        'Imported RBC credit card file into RBC VISA: 3 new, 0 updated',
        expect.objectContaining({ institutionName: null, accountName: 'RBC VISA', added: 3 })
      );
    });

    test('a later file for another card is refused once the first one named the card', async () => {
      await plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: FIRST_FILE, fromDate: '2026-10-01' });

      await expect(plaidFileImportService.importFileForPaymentMethod(rbcId, {
        csv: rbcCsv('Visa,4512000000009999,11/20/2026,,BAKERY,,-4.5,'), fromDate: '2026-10-01'
      })).rejects.toMatchObject({ statusCode: 400, message: 'This file is for ••9999, not RBC VISA ••1234.' });
    });

    test.each([
      ['a payment method that imports from a connected bank', () => CREDIT_CARD, 409, /imports from a connected bank/],
      ['cash', () => 1, 400, /a bank file can't be imported into it/],
      ['a payment method that does not exist', () => 99999, 404, /not found or inactive/]
    ])('refuses %s', async (_, paymentMethodId, statusCode, message) => {
      await expect(plaidFileImportService.importFileForPaymentMethod(paymentMethodId(), { csv: FIRST_FILE })).rejects
        .toMatchObject({ statusCode, message: expect.stringMatching(message) });
    });

    test('refuses a file of another account type', async () => {
      const chequing = [CHEQUING_HEADER, '2026-11-04,09:10:39,12345678,Chequing,Withdrawal,E Transfer,Completed,X,,-1.00,CAD,'].join('\n');

      await expect(plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: chequing })).rejects
        .toMatchObject({ statusCode: 400, message: 'This is a Wealthsimple chequing file, but RBC VISA is a credit card account.' });
    });

    test('lists the stand-in accounts with their rows, and the Inbox does not need them to be Plaid accounts', async () => {
      await plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: FIRST_FILE, fromDate: '2026-10-01' });

      expect(await plaidFileImportService.listFileAccounts()).toEqual([
        expect.objectContaining({ name: 'RBC VISA', mask: '1234', paymentMethodId: rbcId, rowCount: 3 })
      ]);
    });

    test('when the bank is later connected through Plaid, its rows move to the Plaid account', async () => {
      await plaidFileImportService.importFileForPaymentMethod(rbcId, { csv: FIRST_FILE, fromDate: '2026-10-01' });
      const plaidAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, type) VALUES ((SELECT id FROM plaid_items LIMIT 1), 'acc-rbc', 'Visa', '1234', 'credit')");

      const moved = await plaidFileImportRepository.adoptFileAccount(rbcId, plaidAccountId);

      expect(moved).toBe(3);
      expect(await all("SELECT id FROM plaid_accounts WHERE source = 'file'")).toEqual([]);
      expect(await all('SELECT COUNT(*) AS n FROM plaid_transactions WHERE plaid_account_id = ?', [plaidAccountId])).toEqual([{ n: 3 }]);
      expect(await plaidFileImportRepository.adoptFileAccount(rbcId, plaidAccountId)).toBe(0);
    });
  });
});
