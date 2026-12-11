/**
 * Integration tests: plaidLoanBalanceService -> plaidLoanBalanceRepository -> real SQLite (spec 3.10, a lender's
 * deposit linked to the manual line-of-credit balance entry it explains), plus the Inbox listing's `loanBalance`
 * flag. The typed balance is never changed.
 */

const { createIsolatedTestDb, cleanupIsolatedTestDb } = require('../test/dbIsolation');
const { sqlHelpers, insertItem } = require('../test/plaidFixtures');

jest.mock('../database/db', () => ({
  ...jest.requireActual('../database/db'),
  getDatabase: jest.fn()
}));
jest.mock('./activityLogService');

const { getDatabase } = require('../database/db');
const activityLogService = require('./activityLogService');
const plaidLoanBalanceService = require('./plaidLoanBalanceService');
const plaidInboxService = require('./plaidInboxService');
const plaidReviewService = require('./plaidReviewService');
const plaidRepository = require('../repositories/plaidRepository');

const DEBIT = 2;

let db;
let debitAccountId;
let heloc;

const { run, get, all } = sqlHelpers(() => db);

/** A settled deposit into the mapped chequing account (Plaid amounts are negative for money in). */
const deposit = (transactionId, amount, { date = '2026-10-06', name = 'Poplar Canada Len - Direct deposit', pending = 0, accountId = debitAccountId } = {}) =>
  run(
    `INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, iso_currency_code, date, name, pending)
     VALUES (?, ?, ?, 'CAD', ?, ?, ?)`,
    [transactionId, accountId, -amount, date, name, pending]
  );

const addLoan = (name, { loanType = 'line_of_credit', paidOff = 0 } = {}) =>
  run('INSERT INTO loans (name, initial_balance, start_date, loan_type, is_paid_off) VALUES (?, 0, ?, ?, ?)', [name, '2026-01-01', loanType, paidOff]);

const addBalance = (loanId, year, month, balance) =>
  run('INSERT INTO loan_balances (loan_id, year, month, remaining_balance, rate, source) VALUES (?, ?, ?, ?, 5.2, ?)', [loanId, year, month, balance, 'manual']);

const statusOf = async (id) => (await get('SELECT status FROM plaid_transactions WHERE id = ?', [id])).status;
const balanceOf = async (id) => (await get('SELECT remaining_balance AS balance FROM loan_balances WHERE id = ?', [id])).balance;
const loggedEvents = () => activityLogService.logEvent.mock.calls.filter(call => call[0] === 'plaid_transaction_updated');

/** The Poplar HELOC's typed balances (production, 2026-12-11): the draws show in the entry typed after them. */
async function helocFixture() {
  heloc = await addLoan('Poplar HELOC');
  const entries = {};
  for (const [month, balance] of [[9, 4300], [10, 4575], [11, 8575], [12, 9225]]) {
    entries[month] = await addBalance(heloc, 2026, month, balance);
  }
  return entries;
}

beforeAll(async () => {
  db = await createIsolatedTestDb();
  getDatabase.mockResolvedValue(db);
});

afterAll(() => cleanupIsolatedTestDb(db));

beforeEach(async () => {
  activityLogService.logEvent.mockClear();
  await run('DELETE FROM plaid_loan_balance_links');
  await run('DELETE FROM plaid_transactions');
  await run('DELETE FROM plaid_accounts');
  await run('DELETE FROM plaid_items');
  await run('DELETE FROM loan_balances');
  await run('DELETE FROM loans');
  const itemId = await insertItem(run);
  debitAccountId = await run("INSERT INTO plaid_accounts (plaid_item_id, account_id, name, mask, payment_method_id) VALUES (?, 'acc-shared', 'Shared', '5070', ?)", [itemId, DEBIT]);
});

describe('plaidLoanBalanceService', () => {
  test('the $4,000 draw of Oct 6 is suggested for the November entry; linking leaves every balance as typed', async () => {
    const entries = await helocFixture();
    const depositId = await deposit('poplar-1', 4000);

    const listed = await plaidLoanBalanceService.candidates(depositId);
    expect(listed.deposit).toMatchObject({ amount: 4000, date: '2026-10-06' });
    expect(listed.loans).toHaveLength(1);
    expect(listed.loans[0].entries.map(e => [e.month, e.balance, e.increase])).toEqual([[12, 9225, 650], [11, 8575, 4000], [10, 4575, 275], [9, 4300, null]]);
    expect(listed.suggestion).toEqual({ loanId: heloc, entryId: entries[11], reason: 'exact' });

    const linked = await plaidLoanBalanceService.link(depositId, { loanBalanceId: entries[11] });

    expect(linked.link).toEqual({ loanId: heloc, loanBalanceId: entries[11] });
    expect(await statusOf(depositId)).toBe('matched');
    expect(await all('SELECT remaining_balance FROM loan_balances ORDER BY month')).toEqual([4300, 4575, 8575, 9225].map(remaining_balance => ({ remaining_balance })));
    expect(loggedEvents().map(call => [call[4].action, call[3]])).toEqual([
      ['loan_balance', expect.stringMatching(/to the Poplar HELOC balance for November 2026$/)]
    ]);
  });

  test('two draws can explain one entry, and a linked draw counts against the entry for the next suggestion', async () => {
    const entries = await helocFixture();
    const first = await deposit('poplar-a', 3000);
    const second = await deposit('poplar-b', 1000, { date: '2026-10-20' });

    await plaidLoanBalanceService.link(first, { loanBalanceId: entries[11] });
    const next = await plaidLoanBalanceService.candidates(second);
    expect(next.loans[0].entries.find(e => e.month === 11)).toMatchObject({ increase: 4000, drawn: 3000, drawCount: 1, remaining: 1000 });
    expect(next.suggestion).toMatchObject({ entryId: entries[11], reason: 'exact' });

    await plaidLoanBalanceService.link(second, { loanBalanceId: entries[11] });

    expect((await plaidLoanBalanceService.drawsForLoan(heloc)).map(d => [d.loanBalanceId, d.transactionId, d.amount, d.date])).toEqual([
      [entries[11], first, 3000, '2026-10-06'],
      [entries[11], second, 1000, '2026-10-20']
    ]);
  });

  test('unlinking returns the deposit to the Inbox and leaves the balance; deleting the entry (or its loan) does the same', async () => {
    const entries = await helocFixture();
    const a = await deposit('poplar-a', 4000);
    const b = await deposit('poplar-b', 650, { date: '2026-11-20' });
    await plaidLoanBalanceService.link(a, { loanBalanceId: entries[11] });
    await plaidLoanBalanceService.link(b, { loanBalanceId: entries[12] });

    await plaidLoanBalanceService.unlink(a);
    expect(await statusOf(a)).toBe('new');
    expect(await balanceOf(entries[11])).toBe(8575);
    expect(await plaidLoanBalanceService.drawsForLoan(heloc)).toHaveLength(1);
    await expect(plaidLoanBalanceService.unlink(a)).rejects.toMatchObject({ statusCode: 404 });

    // Deleting the entry the other draw explains returns it
    await run('DELETE FROM loan_balances WHERE id = ?', [entries[12]]);
    expect(await statusOf(b)).toBe('new');
    expect(await get('SELECT COUNT(*) AS n FROM plaid_loan_balance_links')).toEqual({ n: 0 });

    // So does deleting the whole loan
    await plaidLoanBalanceService.link(a, { loanBalanceId: entries[11] });
    await run('DELETE FROM loans WHERE id = ?', [heloc]);
    expect(await statusOf(a)).toBe('new');
  });

  test('editing the typed balance keeps the link (the entry keeps its id)', async () => {
    const entries = await helocFixture();
    const depositId = await deposit('poplar-1', 4000);
    await plaidLoanBalanceService.link(depositId, { loanBalanceId: entries[11] });

    await run('UPDATE loan_balances SET remaining_balance = 8600 WHERE id = ?', [entries[11]]);

    expect(await statusOf(depositId)).toBe('matched');
    expect((await plaidLoanBalanceService.drawsForLoan(heloc))).toHaveLength(1);
  });

  test('the Inbox flags deposits only when there is a line of credit, and suggests a loan a description was linked to before', async () => {
    const depositId = await deposit('poplar-1', 4000);
    const asRow = async (id) => plaidRepository.findTransactionById(id);

    expect((await plaidLoanBalanceService.describeRows([await asRow(depositId)])).size).toBe(0);

    const entries = await helocFixture();
    expect((await plaidLoanBalanceService.describeRows([await asRow(depositId)])).get(depositId)).toEqual({ suggested: false });

    await plaidLoanBalanceService.link(depositId, { loanBalanceId: entries[11] });
    const again = await deposit('poplar-2', 650, { date: '2026-11-20' });
    const other = await deposit('other-1', 50, { name: 'Interac e-Transfer from Sam' });
    const flags = await plaidLoanBalanceService.describeRows([await asRow(again), await asRow(other)]);

    expect(flags.get(again)).toEqual({ suggested: true });
    expect(flags.get(other)).toEqual({ suggested: false });
    expect((await plaidInboxService.listInbox('new', 'spending')).transactions.find(t => t.id === again).loanBalance).toEqual({ suggested: true });
  });

  test('with several lines of credit the loan an earlier draw went to is the one suggested', async () => {
    const entries = await helocFixture();
    const second = await addLoan('Other LOC');
    await addBalance(second, 2026, 10, 100);
    await addBalance(second, 2026, 11, 700);
    const a = await deposit('poplar-a', 4000);
    await plaidLoanBalanceService.link(a, { loanBalanceId: entries[11] });
    const b = await deposit('poplar-b', 650, { date: '2026-11-20' });

    const listed = await plaidLoanBalanceService.candidates(b);

    expect(listed.loans.map(l => l.name)).toEqual(['Other LOC', 'Poplar HELOC']);
    expect(listed.suggestion).toMatchObject({ loanId: heloc, entryId: entries[12] });
  });

  describe('refusals change nothing', () => {
    test.each([
      ['a charge, not a deposit', async () => run("INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, date, name, pending) VALUES ('charge-1', ?, 25, '2026-10-06', 'Shop', 0)", [debitAccountId]), 400],
      ['a pending deposit', async () => deposit('pend-1', 4000, { pending: 1 }), 400]
    ])('%s', async (_label, makeRow, statusCode) => {
      const entries = await helocFixture();
      const id = await makeRow();

      await expect(plaidLoanBalanceService.link(id, { loanBalanceId: entries[11] })).rejects.toMatchObject({ statusCode });
      expect(await statusOf(id)).toBe('new');
      expect(await get('SELECT COUNT(*) AS n FROM plaid_loan_balance_links')).toEqual({ n: 0 });
    });

    test('an unknown entry, a missing entry, a loan that is not a line of credit, a paid-off one, a deposit already reviewed', async () => {
      const entries = await helocFixture();
      const plain = await addLoan('Car loan', { loanType: 'loan' });
      const plainEntry = await addBalance(plain, 2026, 11, 9000);
      const paid = await addLoan('Old LOC', { paidOff: 1 });
      const paidEntry = await addBalance(paid, 2026, 11, 0);
      const id = await deposit('poplar-1', 4000);

      await expect(plaidLoanBalanceService.link(id, { loanBalanceId: 99999 })).rejects.toMatchObject({ statusCode: 404 });
      await expect(plaidLoanBalanceService.link(id, {})).rejects.toMatchObject({ statusCode: 400 });
      await expect(plaidLoanBalanceService.link(id, { loanBalanceId: 'abc' })).rejects.toMatchObject({ statusCode: 400 });
      await expect(plaidLoanBalanceService.link(id, { loanBalanceId: plainEntry })).rejects.toMatchObject({ statusCode: 400 });
      await expect(plaidLoanBalanceService.link(id, { loanBalanceId: paidEntry })).rejects.toMatchObject({ statusCode: 400 });
      expect(await statusOf(id)).toBe('new');

      await plaidLoanBalanceService.link(id, { loanBalanceId: entries[11] });
      await expect(plaidLoanBalanceService.link(id, { loanBalanceId: entries[12] })).rejects.toMatchObject({ statusCode: 409 });
      await expect(plaidLoanBalanceService.candidates(id)).rejects.toMatchObject({ statusCode: 409 });
    });

    test('Unlink from bank points to the loan balance history instead', async () => {
      const entries = await helocFixture();
      const id = await deposit('poplar-1', 4000);
      await plaidLoanBalanceService.link(id, { loanBalanceId: entries[11] });

      await expect(plaidReviewService.unlinkFromBank(id)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/loan's balance history/) });
      expect(await statusOf(id)).toBe('matched');
    });
  });
});
