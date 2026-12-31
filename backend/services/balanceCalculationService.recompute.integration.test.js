/**
 * Integration tests for mortgage balance snapshot rebuilding
 *
 * Covers balanceCalculationService.recomputeMortgageSnapshots as driven by payment
 * create/update/delete, manual balance entries and rate updates, against the real test DB.
 * Dates are relative to the current month so the walk always ends "today".
 */

const request = require('supertest');
const app = require('../server');
const { getDatabase } = require('../database/db');
const { findActiveTransactionContext } = require('../database/connectionGate');
const balanceCalculationService = require('./balanceCalculationService');
const loanPaymentService = require('./loanPaymentService');
const loanBalanceService = require('./loanBalanceService');
const autoPaymentLoggerService = require('./autoPaymentLoggerService');
const activityLogService = require('./activityLogService');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const loanRepository = require('../repositories/loanRepository');
const { calculateMonthlyInterest } = require('../utils/interestCalculation');
const { runSql } = require('../test/activityLogTestHelpers');

const LOAN_NAME = 'Recompute Test Mortgage';
const RATE = 12; // variable: 1% nominal per month
const INITIAL = 100000;
const PAYMENT = 2000;
const REBUILD_FAILED = 'The mortgage balances could not be recalculated, so this change was not saved';

const round = (v) => Math.round(v * 100) / 100;

/** { year, month } for `offset` months from the current month */
function ym(offset) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

function dateAt(offset, day = 15) {
  const { year, month } = ym(offset);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Reference walk: opening balance at month -6, then each month to the current one adds
 * interest and subtracts that month's payments, rounded to cents.
 * @param {Object} paymentsByOffset - { offset: totalPaid }
 * @param {Object} [anchors] - { offset: balance } manual snapshots that replace the walk
 * @returns {Object} { offset: closingBalance } for offsets -5..0
 */
function expectedWalk(paymentsByOffset, anchors = {}, rateByOffset = {}) {
  const result = {};
  let balance = INITIAL;
  let rate = RATE;
  for (let offset = -5; offset <= 0; offset++) {
    if (rateByOffset[offset] != null) rate = rateByOffset[offset];
    if (anchors[offset] != null) {
      balance = anchors[offset];
    } else {
      balance = Math.max(0, balance + calculateMonthlyInterest(balance, rate, 'variable') - (paymentsByOffset[offset] || 0));
    }
    result[offset] = balance;
  }
  return result;
}

describe('Mortgage snapshot rebuild - Integration', () => {
  let db;
  let loanId;

  async function cleanup() {
    await runSql(db, `DELETE FROM loan_payments WHERE loan_id IN (SELECT id FROM loans WHERE name = ?)`, [LOAN_NAME]);
    await runSql(db, `DELETE FROM loan_balances WHERE loan_id IN (SELECT id FROM loans WHERE name = ?)`, [LOAN_NAME]);
    await runSql(db, `DELETE FROM loans WHERE name = ?`, [LOAN_NAME]);
  }

  function getRow(sql) {
    return new Promise((resolve, reject) => {
      db.get(sql, (err, row) => err ? reject(err) : resolve(row));
    });
  }

  async function snapshotAt(offset) {
    const { year, month } = ym(offset);
    return loanBalanceRepository.findByLoanAndMonth(loanId, year, month);
  }

  async function addPayments(offsets) {
    const created = {};
    for (const offset of offsets) {
      created[offset] = await loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(offset) });
    }
    return created;
  }

  /** Run a change and report its result with the rows, activity events and broadcasts it produced */
  async function effectsOf(change) {
    const broadcast = jest.fn().mockResolvedValue();
    const logEvent = jest.spyOn(activityLogService, 'logEvent');
    activityLogService.setSseService({ broadcast });
    try {
      const { total_changes: before } = await getRow('SELECT total_changes() AS total_changes');
      const result = await change();
      // Some events are logged without waiting for them
      await Promise.all(logEvent.mock.results.map(({ value }) => value));
      const { total_changes: after } = await getRow('SELECT total_changes() AS total_changes');
      return {
        result,
        rowsWritten: after - before,
        events: logEvent.mock.calls.map(([eventType]) => eventType),
        broadcasts: broadcast.mock.calls.map(([entityType]) => entityType)
      };
    } finally {
      logEvent.mockRestore();
      activityLogService.setSseService(null);
    }
  }

  /**
   * Start `first`, hold it at `repository[method]`, start `second`, then let `first` finish.
   * If the second change can overtake the first, it does. `hold: 'after'` holds a read once it has its answer;
   * by default the call itself, usually the write, has to wait.
   */
  async function overlap(repository, method, first, second, { hold = 'before' } = {}) {
    const call = repository[method].bind(repository);
    let release;
    const released = new Promise(resolve => { release = resolve; });
    let reachedCall;
    const firstAtCall = new Promise(resolve => { reachedCall = resolve; });
    const heldCall = jest.spyOn(repository, method).mockImplementationOnce(async (...args) => {
      const answer = hold === 'after' ? await call(...args) : undefined;
      reachedCall();
      await released;
      return hold === 'after' ? answer : call(...args);
    });

    try {
      const firstChange = first();
      await firstAtCall;
      const secondChange = second();
      await Promise.race([secondChange, new Promise(resolve => setTimeout(resolve, 250))]);
      release();
      await Promise.all([firstChange, secondChange]);
    } finally {
      release();
      heldCall.mockRestore();
    }
  }

  /** Run `action` while every update of the snapshot at `offset` fails */
  async function withFailingRebuild(offset, action) {
    const { year, month } = ym(offset);
    await runSql(db, `CREATE TRIGGER synthetic_rebuild_failure BEFORE UPDATE ON loan_balances
      WHEN NEW.year = ${year} AND NEW.month = ${month}
      BEGIN SELECT RAISE(ABORT, 'synthetic rebuild failure'); END`);
    try {
      return await action();
    } finally {
      await runSql(db, 'DROP TRIGGER synthetic_rebuild_failure');
    }
  }

  async function storedState() {
    return {
      loan: await loanRepository.findById(loanId),
      payments: await loanPaymentRepository.findByLoanOrdered(loanId),
      snapshots: await loanBalanceRepository.getBalanceHistory(loanId)
    };
  }

  beforeAll(async () => { db = await getDatabase(); });

  beforeEach(async () => {
    await cleanup();
    // Mortgage started 6 months ago; its start-month snapshot (manual) carries the rate
    const start = ym(-6);
    const result = await runSql(db, `
      INSERT INTO loans (name, initial_balance, start_date, loan_type, amortization_period, term_length,
                         renewal_date, rate_type, payment_frequency)
      VALUES (?, ?, ?, 'mortgage', 25, 5, '2099-01-01', 'variable', 'monthly')
    `, [LOAN_NAME, INITIAL, dateAt(-6, 1)]);
    loanId = result.lastID;
    await loanBalanceRepository.create({
      loan_id: loanId, year: start.year, month: start.month, remaining_balance: INITIAL, rate: RATE, source: 'manual'
    });
  });

  afterAll(() => cleanup());

  test('editing an old payment rebuilds later auto snapshots without writing today\'s balance into the edited month', async () => {
    const payments = await addPayments([-5, -4, -3, -2, -1]);
    const before = expectedWalk({ '-5': PAYMENT, '-4': PAYMENT, '-3': PAYMENT, '-2': PAYMENT, '-1': PAYMENT });
    expect((await snapshotAt(-4)).remaining_balance).toBeCloseTo(before[-4], 8);

    await loanPaymentService.updatePayment(payments[-4].id, { amount: 5000, payment_date: dateAt(-4) });

    const after = expectedWalk({ '-5': PAYMENT, '-4': 5000, '-3': PAYMENT, '-2': PAYMENT, '-1': PAYMENT });
    for (let offset = -5; offset <= 0; offset++) {
      const snap = await snapshotAt(offset);
      expect(snap.source).toBe('auto');
      expect(snap.remaining_balance).toBeCloseTo(after[offset], 8);
    }
    // The edited month holds its own closing balance, not the current balance
    const current = await balanceCalculationService.calculateBalance(loanId);
    expect(current.currentBalance).toBe(round(after[0]));
    expect((await snapshotAt(-4)).remaining_balance).not.toBe(current.currentBalance);
    // Month before the edit is untouched
    expect((await snapshotAt(-5)).remaining_balance).toBe(before[-5]);
  });

  test('rebuilds from a manual first-month anchor when the legacy opening balance is invalid', async () => {
    const current = ym(0);
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [
      'invalid legacy value', dateAt(0, 1), loanId
    ]);
    await loanBalanceRepository.create({
      loan_id: loanId,
      year: current.year,
      month: current.month,
      remaining_balance: 500,
      rate: RATE,
      source: 'manual'
    });

    await expect(
      balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(0, 1))
    ).resolves.toBe(500);
  });

  test('does not generate mortgage snapshots from an invalid pre-start legacy payment', async () => {
    const current = ym(0);
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [
      100, dateAt(0, 1), loanId
    ]);
    await loanBalanceRepository.upsertAuto({
      loan_id: loanId,
      year: current.year,
      month: current.month,
      remaining_balance: 98,
      exact_remaining_balance: '98.125',
      rate: RATE
    });
    await runSql(db, `
      INSERT INTO loan_payments (loan_id, amount, payment_date, notes)
      VALUES (?, ?, ?, ?)
    `, [loanId, 'unknown', dateAt(-1), 'Synthetic malformed legacy payment']);

    await expect(
      balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(0, 1))
    ).resolves.toBeNull();
    expect(await snapshotAt(0)).toEqual(expect.objectContaining({
      remaining_balance: 98,
      exact_remaining_balance: '98.125'
    }));
  });

  test('does not overwrite a corrupt auto snapshot during a mortgage rebuild', async () => {
    const current = ym(0);
    await loanBalanceRepository.upsertAuto({
      loan_id: loanId,
      year: current.year,
      month: current.month,
      remaining_balance: Infinity,
      exact_remaining_balance: 'Infinity',
      rate: RATE
    });

    await balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(0, 1));

    expect(await snapshotAt(0)).toEqual(expect.objectContaining({
      remaining_balance: Infinity,
      exact_remaining_balance: 'Infinity'
    }));
  });

  test('deleting a payment raises the current balance', async () => {
    const payments = await addPayments([-5, -4, -3, -2, -1]);
    const withAll = await balanceCalculationService.calculateBalance(loanId);
    expect(withAll.currentBalance).toBe(round(expectedWalk({ '-5': PAYMENT, '-4': PAYMENT, '-3': PAYMENT, '-2': PAYMENT, '-1': PAYMENT })[0]));

    await loanPaymentService.deletePayment(payments[-2].id);

    const expected = expectedWalk({ '-5': PAYMENT, '-4': PAYMENT, '-3': PAYMENT, '-1': PAYMENT });
    const afterDelete = await balanceCalculationService.calculateBalance(loanId);
    expect(afterDelete.currentBalance).toBe(round(expected[0]));
    // The removed payment plus the interest it would have saved
    expect(afterDelete.currentBalance).toBeGreaterThan(withAll.currentBalance + PAYMENT);
  });

  test('backfilling a payment in an older month rebuilds every later month', async () => {
    await addPayments([-2, -1]);
    const beforeBackfill = await balanceCalculationService.calculateBalance(loanId);

    await addPayments([-4]);

    const expected = expectedWalk({ '-4': PAYMENT, '-2': PAYMENT, '-1': PAYMENT });
    for (let offset = -4; offset <= 0; offset++) {
      expect((await snapshotAt(offset)).remaining_balance).toBeCloseTo(expected[offset], 8);
    }
    const afterBackfill = await balanceCalculationService.calculateBalance(loanId);
    expect(afterBackfill.currentBalance).toBe(round(expected[0]));
    expect(afterBackfill.currentBalance).toBeLessThan(beforeBackfill.currentBalance);
  });

  test('a manual snapshot is preserved and re-anchors later months', async () => {
    const payments = await addPayments([-5, -4, -3, -2, -1]);
    const anchor = ym(-3);
    await loanBalanceService.createOrUpdateBalance({
      loan_id: loanId, year: anchor.year, month: anchor.month, remaining_balance: 90000, rate: RATE
    });

    const paid = { '-5': PAYMENT, '-4': PAYMENT, '-3': PAYMENT, '-2': PAYMENT, '-1': PAYMENT };
    let expected = expectedWalk(paid, { '-3': 90000 });
    expect(await snapshotAt(-3)).toEqual(expect.objectContaining({ remaining_balance: 90000, source: 'manual' }));
    expect((await snapshotAt(-2)).remaining_balance).toBe(expected[-2]);
    expect((await balanceCalculationService.calculateBalance(loanId)).currentBalance).toBe(round(expected[0]));

    // Editing an earlier payment rebuilds up to the manual snapshot, which stays put
    await loanPaymentService.updatePayment(payments[-5].id, { amount: 4000, payment_date: dateAt(-5) });

    expected = expectedWalk({ ...paid, '-5': 4000 }, { '-3': 90000 });
    expect((await snapshotAt(-5)).remaining_balance).toBe(expected[-5]);
    expect((await snapshotAt(-4)).remaining_balance).toBe(expected[-4]);
    expect(await snapshotAt(-3)).toEqual(expect.objectContaining({ remaining_balance: 90000, source: 'manual' }));
    expect((await snapshotAt(-1)).remaining_balance).toBe(expected[-1]);
    expect((await balanceCalculationService.calculateBalance(loanId)).currentBalance).toBe(round(expected[0]));
  });

  test('opening-month auto snapshots and current balances include the same payments', async () => {
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [
      1000, dateAt(0, 1), loanId
    ]);
    await loanPaymentService.createPayment(loanId, { amount: 100, payment_date: dateAt(0, 1) });

    expect((await balanceCalculationService.calculateBalance(loanId)).currentBalance).toBe(900);
    expect((await balanceCalculationService.getBalanceHistory(loanId))[0].runningBalance).toBe(900);
    const now = new Date();
    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
      loanId, now.getFullYear(), now.getMonth() + 1
    );
    expect(Number(timeline.get(now.getFullYear() * 12 + now.getMonth()))).toBe(900);

    await loanBalanceService.updateCurrentRate(loanId, 0);

    expect(await snapshotAt(0)).toEqual(expect.objectContaining({ remaining_balance: 900, source: 'auto' }));
    expect((await balanceCalculationService.calculateBalance(loanId)).currentBalance).toBe(900);
    expect((await balanceCalculationService.getBalanceHistory(loanId))[0].runningBalance).toBe(900);
  });

  test('does not rewrite generated snapshots before the affected month', async () => {
    await loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(-4) });
    const unaffectedMonth = ym(-3);
    await loanBalanceRepository.upsertAuto({
      loan_id: loanId,
      year: unaffectedMonth.year,
      month: unaffectedMonth.month,
      remaining_balance: 89999.99,
      rate: RATE
    });
    const before = await snapshotAt(-3);

    await loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(-1) });

    expect(await snapshotAt(-3)).toEqual(before);
  });

  test('backfills missing generated snapshots before the affected month', async () => {
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [
      INITIAL, dateAt(-6, 1), loanId
    ]);
    const start = ym(-6);
    await loanBalanceRepository.create({
      loan_id: loanId,
      year: start.year,
      month: start.month,
      remaining_balance: INITIAL,
      rate: RATE,
      source: 'manual'
    });

    await loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(-1) });

    const expected = expectedWalk({ '-1': PAYMENT });
    for (let offset = -5; offset <= 0; offset++) {
      const snapshot = await snapshotAt(offset);
      expect(snapshot.source).toBe('auto');
      expect(snapshot.remaining_balance).toBeCloseTo(expected[offset], 8);
    }
  });

  test('does not apply the first recorded rate before its effective month', async () => {
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [
      100, dateAt(-1, 1), loanId
    ]);

    await loanBalanceService.updateCurrentRate(loanId, 12);

    expect(await snapshotAt(-1)).toEqual(expect.objectContaining({
      source: 'auto',
      remaining_balance: 100
    }));
    expect(await snapshotAt(0)).toEqual(expect.objectContaining({
      source: 'auto',
      rate: 12,
      remaining_balance: 101
    }));
  });

  test('rate updates do not restore a future auto snapshot rate after the update month', async () => {
    await loanPaymentRepository.create({
      loan_id: loanId,
      amount: PAYMENT,
      payment_date: dateAt(1)
    });
    await balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(1));

    await loanBalanceService.updateCurrentRate(loanId, 6);

    const currentSnapshot = await snapshotAt(0);
    const futureSnapshot = await snapshotAt(1);
    const expectedFutureBalance = Math.max(
      0,
      currentSnapshot.remaining_balance +
        calculateMonthlyInterest(currentSnapshot.remaining_balance, 6, 'variable') - PAYMENT
    );
    expect(currentSnapshot.rate).toBe(6);
    expect(futureSnapshot.rate).toBe(6);
    expect(futureSnapshot.remaining_balance).toBeCloseTo(expectedFutureBalance, 8);
  });

  test('keeps exact fractional cents when a monthly payment total rounds to whole cents as a Number', async () => {
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [
      101.5, dateAt(-1, 1), loanId
    ]);

    const start = ym(-1);
    const current = ym(0);
    await loanBalanceRepository.create({
      loan_id: loanId, year: start.year, month: start.month,
      remaining_balance: 101.5, rate: 0, source: 'auto'
    });
    await loanBalanceRepository.create({
      loan_id: loanId, year: current.year, month: current.month,
      remaining_balance: 0, rate: 12, source: 'auto'
    });
    await loanPaymentRepository.create({
      loan_id: loanId, amount: 0.1, payment_date: dateAt(-1)
    });
    await loanPaymentRepository.create({
      loan_id: loanId, amount: 0.9000000000000001, payment_date: dateAt(-1)
    });

    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
      loanId, current.year, current.month
    );

    expect(timeline.get(current.year * 12 + current.month - 1)).toBe('101.4999999999999999');
  });

  test('moving an auto snapshot while changing its rate preserves the submitted balance', async () => {
    await balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(-5, 1));
    const movedMonth = ym(1);
    const snapshot = await snapshotAt(-3);
    const exactBalance = snapshot.exact_remaining_balance ?? String(snapshot.remaining_balance);

    await loanBalanceService.updateBalance(snapshot.id, {
      loan_id: loanId,
      year: movedMonth.year,
      month: movedMonth.month,
      remaining_balance: round(Number(exactBalance)),
      rate: RATE + 1
    });

    const movedSnapshot = await loanBalanceRepository.findById(snapshot.id);
    expect(movedSnapshot).toEqual(expect.objectContaining({
      year: movedMonth.year,
      month: movedMonth.month,
      remaining_balance: round(Number(exactBalance)),
      exact_remaining_balance: exactBalance,
      source: 'manual'
    }));
  });

  test('preserves the first rate effective month when editing an earlier auto snapshot', async () => {
    await runSql(db, 'UPDATE loan_balances SET rate = 5 WHERE loan_id = ? AND year = ? AND month = ?', [
      loanId, ym(-6).year, ym(-6).month
    ]);
    for (let offset = -5; offset <= 0; offset++) {
      const { year, month } = ym(offset);
      await loanBalanceRepository.upsertAuto({
        loan_id: loanId,
        year,
        month,
        remaining_balance: INITIAL,
        rate: offset >= -2 ? 6 : 5
      });
    }

    const editedMonth = ym(-4);
    const editedSnapshot = await snapshotAt(-4);
    const before = await balanceCalculationService.getMortgageBalanceTimeline(
      loanId, editedMonth.year, editedMonth.month
    );
    const editedBalance = round(Number(before.get(editedMonth.year * 12 + editedMonth.month - 1)));

    await loanBalanceService.updateBalance(editedSnapshot.id, {
      loan_id: loanId,
      year: editedMonth.year,
      month: editedMonth.month,
      remaining_balance: editedBalance,
      rate: 7
    });

    const through = ym(-3);
    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
      loanId, through.year, through.month
    );
    let expected = INITIAL;
    for (let offset = -5; offset <= -3; offset++) {
      const rate = offset === -5 ? 5 : 7;
      expected += calculateMonthlyInterest(expected, rate, 'variable');
    }
    expect(Number(timeline.get(through.year * 12 + through.month - 1))).toBe(round(expected));

    const actualTransitionMonth = ym(-2);
    const afterTransition = await balanceCalculationService.getMortgageBalanceTimeline(
      loanId, actualTransitionMonth.year, actualTransitionMonth.month
    );
    expected += calculateMonthlyInterest(expected, 6, 'variable');
    expect(Number(afterTransition.get(actualTransitionMonth.year * 12 + actualTransitionMonth.month - 1)))
      .toBe(round(expected));
  });

  test('rate update without a current-month row creates it at the calculated balance; a later payment that month is subtracted', async () => {
    // Manual anchor last month, written directly so no rebuild has created the current month
    const last = ym(-1);
    await loanBalanceRepository.create({
      loan_id: loanId, year: last.year, month: last.month, remaining_balance: 80000, rate: RATE, source: 'manual'
    });
    expect(await snapshotAt(0)).toBeNull();

    const row = await loanBalanceService.updateCurrentRate(loanId, 6);

    // The new rate applies from this month
    const expectedOpening = round(80000 + calculateMonthlyInterest(80000, 6, 'variable'));
    expect(row).toEqual(expect.objectContaining({ remaining_balance: expectedOpening, rate: 6, source: 'auto' }));
    expect((await balanceCalculationService.calculateBalance(loanId)).currentBalance).toBe(expectedOpening);

    await loanPaymentService.createPayment(loanId, { amount: 1000, payment_date: dateAt(0, 1) });

    const updated = await snapshotAt(0);
    expect(updated).toEqual(expect.objectContaining({ remaining_balance: round(expectedOpening - 1000), rate: 6, source: 'auto' }));
    expect((await balanceCalculationService.calculateBalance(loanId)).currentBalance).toBe(round(expectedOpening - 1000));
  });

  test('each payment change rebuilds every later month and emits one event and one broadcast', async () => {
    const created = await effectsOf(() => loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(-5) }));
    const { id } = created.result;
    const updated = await effectsOf(() => loanPaymentService.updatePayment(id, { amount: 3000, payment_date: dateAt(-5) }));
    const deleted = await effectsOf(() => loanPaymentService.deletePayment(id));

    // The payment, its activity entry and one snapshot for each of the six months from -5 to now
    expect(created).toEqual(expect.objectContaining({ rowsWritten: 8, events: ['loan_payment_added'], broadcasts: ['loan_payment'] }));
    expect(updated).toEqual(expect.objectContaining({ rowsWritten: 8, events: ['loan_payment_updated'], broadcasts: ['loan_payment'] }));
    expect(deleted).toEqual(expect.objectContaining({ rowsWritten: 8, events: ['loan_payment_deleted'], broadcasts: ['loan_payment'] }));
  });

  test('a payment with a statement balance emits the balance, override and payment events in that order', async () => {
    const created = await effectsOf(() => loanPaymentService.createPayment(loanId, {
      amount: PAYMENT, payment_date: dateAt(-1), balanceOverride: 90000
    }));
    const updated = await effectsOf(() => loanPaymentService.updatePayment(created.result.id, {
      amount: PAYMENT, payment_date: dateAt(-1), balanceOverride: 80000
    }));

    expect(created.events).toEqual(['loan_balance_updated', 'balance_override_applied', 'loan_payment_added']);
    expect(created.broadcasts).toEqual(['loan_balance', 'loan_balance', 'loan_payment']);
    expect(updated.events).toEqual(['loan_balance_updated', 'balance_override_applied', 'loan_payment_updated']);
    expect(updated.broadcasts).toEqual(['loan_balance', 'loan_balance', 'loan_payment']);
    expect([created.rowsWritten, updated.rowsWritten]).toEqual([12, 6]);
    expect(await snapshotAt(-1)).toEqual(expect.objectContaining({ remaining_balance: 80000, source: 'manual' }));
    expect((await snapshotAt(0)).remaining_balance).toBeCloseTo(expectedWalk({}, { '-1': 80000 })[0], 8);
  });

  test('balance, rate and auto-logged payment changes each emit one event and one broadcast', async () => {
    await addPayments([-5]);
    const { year, month } = ym(-2);
    const entry = { loan_id: loanId, year, month, remaining_balance: 90000, rate: RATE };

    const saved = await effectsOf(() => loanBalanceService.createOrUpdateBalance(entry));
    const { id } = await snapshotAt(-2);
    const edited = await effectsOf(() => loanBalanceService.updateBalance(id, { ...entry, remaining_balance: 85000 }));
    const removed = await effectsOf(() => loanBalanceService.deleteBalance(id));
    const rate = await effectsOf(() => loanBalanceService.updateCurrentRate(loanId, 6));
    const autoLogged = await effectsOf(() => autoPaymentLoggerService.createPaymentFromFixedExpense(
      { linked_loan_id: loanId, amount: PAYMENT, name: 'Synthetic mortgage payment' }, dateAt(-1)
    ));

    // The changed row, its activity entry and each snapshot from the affected month to now
    const summary = ({ rowsWritten, events, broadcasts }) => ({ rowsWritten, events, broadcasts });
    expect([saved, edited, removed, rate, autoLogged].map(summary)).toEqual([
      { rowsWritten: 4, events: ['loan_balance_updated'], broadcasts: ['loan_balance'] },
      { rowsWritten: 4, events: ['loan_balance_updated'], broadcasts: ['loan_balance'] },
      { rowsWritten: 5, events: ['loan_balance_deleted'], broadcasts: ['loan_balance'] },
      { rowsWritten: 3, events: ['loan_rate_updated'], broadcasts: ['loan'] },
      { rowsWritten: 4, events: ['auto_payment_logged'], broadcasts: ['loan_payment'] }
    ]);
  });

  test('deleting or editing a payment whose stored amount is unreadable succeeds', async () => {
    const addUnreadable = async () => (await runSql(db,
      "INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, 'synthetic text', ?)", [loanId, dateAt(-2)])).lastID;
    const [edited, deleted] = [await addUnreadable(), await addUnreadable()];

    const deletion = await request(app).delete(`/api/loans/${loanId}/loan-payments/${deleted}`);
    const edit = await request(app).put(`/api/loans/${loanId}/loan-payments/${edited}`)
      .send({ amount: PAYMENT, payment_date: dateAt(-2) });

    expect([deletion.status, edit.status]).toEqual([200, 200]);
    expect((await snapshotAt(0)).remaining_balance).toBeCloseTo(expectedWalk({ '-2': PAYMENT })[0], 8);
  });

  test('the balance endpoints explain invalid input', async () => {
    const { year, month } = ym(-1);
    const entry = { loan_id: loanId, year, month, remaining_balance: 90000, rate: RATE };
    const { id } = await snapshotAt(-6);

    const badBalance = await request(app).post('/api/loan-balances').send({ ...entry, remaining_balance: -1 });
    const badRate = await request(app).put(`/api/loan-balances/${id}`).send({ ...entry, rate: 101 });
    const otherLoan = await request(app).put(`/api/loan-balances/${id}`).send({ ...entry, loan_id: loanId + 1 });
    const emptySave = await request(app).post('/api/loan-balances');
    const emptyEdit = await request(app).put(`/api/loan-balances/${id}`);

    expect([badBalance, badRate, otherLoan, emptySave, emptyEdit].map(({ status, body }) => [status, body])).toEqual([
      [400, { error: 'Remaining balance must be at least 0' }],
      [400, { error: 'Interest rate must be at most 100' }],
      [400, { error: 'Loan ID cannot be changed' }],
      [400, { error: 'loan_id, year, month, and remaining_balance are required' }],
      [400, { error: 'remaining_balance and rate are required' }]
    ]);
  });

  test('a rebuild reads the history and writes every snapshot in one transaction', async () => {
    const contexts = [];
    const recordContext = (repository, method) => {
      const original = repository[method].bind(repository);
      return jest.spyOn(repository, method).mockImplementation((...args) => {
        contexts.push(findActiveTransactionContext(db));
        return original(...args);
      });
    };
    const spies = [
      recordContext(loanPaymentRepository, 'findByLoanOrdered'),
      recordContext(loanBalanceRepository, 'getBalanceHistory'),
      recordContext(loanBalanceRepository, 'upsertAuto'),
      recordContext(loanBalanceRepository, 'deleteAutoAfter')
    ];

    try {
      await balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(-5));
      spies.forEach(spy => expect(spy).toHaveBeenCalled());
    } finally {
      spies.forEach(spy => spy.mockRestore());
    }

    expect(contexts[0]).toBeTruthy();
    expect(new Set(contexts).size).toBe(1);
  });

  test('overlapping payments are both in the stored snapshot', async () => {
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [1000, dateAt(0, 1), loanId]);

    await overlap(loanBalanceRepository, 'upsertAuto',
      () => loanPaymentService.createPayment(loanId, { amount: 100, payment_date: dateAt(0, 1) }),
      () => loanPaymentService.createPayment(loanId, { amount: 50, payment_date: dateAt(0, 1) }));

    expect((await snapshotAt(0)).remaining_balance).toBe(850);
  });

  test.each([
    ['saving', 'upsert', (entry) => loanBalanceService.createOrUpdateBalance(entry)],
    ['editing', 'update', async (entry) => loanBalanceService.updateBalance((await snapshotAt(-3)).id, entry)]
  ])('%s a balance does not put back the rate that an overlapping rate update replaced', async (_name, write, change) => {
    await addPayments([-5]);

    await overlap(loanBalanceRepository, write,
      () => change({ loan_id: loanId, ...ym(-3), remaining_balance: 90000, rate: 10 }),
      () => loanBalanceService.updateCurrentRate(loanId, 6));

    const current = await snapshotAt(0);
    expect(current.rate).toBe(6);
    expect(current.remaining_balance).toBeCloseTo(expectedWalk({}, { '-3': 90000 }, { '-3': 10, 0: 6 })[0], 8);
  });

  test('a rate update does not replace a balance entered while it was running', async () => {
    await addPayments([-5]);

    await overlap(loanBalanceRepository, 'update',
      () => loanBalanceService.updateCurrentRate(loanId, 6),
      () => loanBalanceService.createOrUpdateBalance({ loan_id: loanId, ...ym(0), remaining_balance: 70000, rate: RATE }));

    expect(await snapshotAt(0)).toEqual(expect.objectContaining({ remaining_balance: 70000, rate: RATE, source: 'manual' }));
  });

  test('deleting a payment while its date moves to an earlier month leaves no month reduced by it', async () => {
    const payments = await addPayments([-2]);

    await overlap(loanPaymentRepository, 'delete',
      () => loanPaymentService.deletePayment(payments[-2].id),
      () => loanPaymentService.updatePayment(payments[-2].id, { amount: PAYMENT, payment_date: dateAt(-5) }));

    expect(await loanPaymentRepository.findByLoanOrdered(loanId)).toEqual([]);
    const expected = expectedWalk({});
    for (let offset = -5; offset <= 0; offset++) {
      expect((await snapshotAt(offset)).remaining_balance).toBeCloseTo(expected[offset], 8);
    }
  });

  test('two overlapping edits of one payment leave the snapshots matching the stored payment', async () => {
    const payments = await addPayments([-2]);

    await overlap(loanPaymentRepository, 'update',
      () => loanPaymentService.updatePayment(payments[-2].id, { amount: 3000, payment_date: dateAt(-2) }),
      () => loanPaymentService.updatePayment(payments[-2].id, { amount: PAYMENT, payment_date: dateAt(-5) }));

    expect(await loanPaymentRepository.findById(payments[-2].id))
      .toEqual(expect.objectContaining({ amount: PAYMENT, payment_date: dateAt(-5) }));
    const expected = expectedWalk({ '-5': PAYMENT });
    for (let offset = -5; offset <= 0; offset++) {
      expect((await snapshotAt(offset)).remaining_balance).toBeCloseTo(expected[offset], 8);
    }
  });

  test('two overlapping requests to log one suggested payment log it once', async () => {
    const { year, month } = ym(-1);
    const { lastID: fixedExpenseId } = await runSql(db,
      `INSERT INTO fixed_expenses (year, month, name, amount, category, payment_type, payment_due_day, linked_loan_id)
       VALUES (?, ?, 'Synthetic mortgage payment', ?, 'Housing', 'Debit', 15, ?)`, [year, month, PAYMENT, loanId]);
    const logSuggestion = () => autoPaymentLoggerService.autoLogFromSuggestion(fixedExpenseId, year, month, loanId);
    let second;

    try {
      const { events } = await effectsOf(() => overlap(loanPaymentRepository, 'hasPaymentForMonth',
        logSuggestion,
        () => { second = Promise.allSettled([logSuggestion()]); return second; },
        { hold: 'after' }));

      const [{ reason }] = await second;
      expect(reason?.message).toBe('A payment already exists for this loan this month');
      expect(await loanPaymentRepository.findByLoanOrdered(loanId)).toHaveLength(1);
      expect(events).toEqual(['auto_payment_logged']);
    } finally {
      await runSql(db, 'DELETE FROM fixed_expenses WHERE id = ?', [fixedExpenseId]);
    }
  });

  const balanceEntry = () => ({ loan_id: loanId, ...ym(-4), remaining_balance: 90000, rate: RATE });
  test.each([
    ['adding a payment', () => loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(-3) })],
    ['adding a payment with a statement balance', () =>
      loanPaymentService.createPayment(loanId, { amount: PAYMENT, payment_date: dateAt(-3), balanceOverride: 0 })],
    ['editing a payment', ({ payment }) => loanPaymentService.updatePayment(payment.id, { amount: 5000, payment_date: dateAt(-2) })],
    ['deleting a payment', ({ payment }) => loanPaymentService.deletePayment(payment.id)],
    ['auto-logging a payment', () => autoPaymentLoggerService.createPaymentFromFixedExpense(
      { linked_loan_id: loanId, amount: PAYMENT, name: 'Synthetic mortgage payment' }, dateAt(-1)
    )],
    ['saving a balance', () => loanBalanceService.createOrUpdateBalance({ ...balanceEntry(), remaining_balance: 0 })],
    ['editing a balance', ({ balance }) => loanBalanceService.updateBalance(balance.id, { ...balanceEntry(), remaining_balance: 80000 })],
    ['deleting a balance', ({ balance }) => loanBalanceService.deleteBalance(balance.id, loanId)],
    ['updating the rate', () => loanBalanceService.updateCurrentRate(loanId, 6)]
  ])('%s is undone and not announced when the rebuild fails partway', async (_name, change) => {
    const { '-3': payment } = await addPayments([-3]);
    await loanBalanceService.createOrUpdateBalance(balanceEntry());
    // A later payment makes every rebuild end next month, so the failure comes after other snapshots were written
    await loanPaymentRepository.create({ loan_id: loanId, amount: PAYMENT, payment_date: dateAt(1) });
    await balanceCalculationService.recomputeMortgageSnapshots(loanId, dateAt(1));
    const balance = await snapshotAt(-4);
    const before = await storedState();

    const { events, broadcasts } = await withFailingRebuild(1, () =>
      effectsOf(() => expect(change({ payment, balance })).rejects.toThrow(REBUILD_FAILED)));

    expect(await storedState()).toEqual(before);
    expect([events, broadcasts]).toEqual([[], []]);
  });

  test('the endpoints explain a refused change and hide unexpected database errors', async () => {
    await addPayments([-5]);
    const payment = { amount: PAYMENT, payment_date: dateAt(-5) };
    const entry = { loan_id: loanId, ...ym(-1), remaining_balance: 90000, rate: RATE };

    const [refusedPayment, refusedBalance, brokenBalance] = await withFailingRebuild(0, async () => [
      await request(app).post(`/api/loans/${loanId}/loan-payments`).send(payment),
      await request(app).post('/api/loan-balances').send(entry),
      await request(app).post('/api/loan-balances').send({ ...entry, ...ym(0) })
    ]);
    const { id } = await snapshotAt(-1);
    const occupiedMonth = await request(app).put(`/api/loan-balances/${id}`).send({ ...entry, ...ym(-2) });

    expect([refusedPayment, refusedBalance, brokenBalance, occupiedMonth].map(({ status, body }) => [status, body])).toEqual([
      [500, { error: REBUILD_FAILED }],
      [500, { error: REBUILD_FAILED }],
      [500, { error: 'Internal server error' }],
      [409, { error: 'A matching record already exists.' }]
    ]);
  });

  test('a rebuild uses the stored loan when the caller\'s copy is out of date', async () => {
    await runSql(db, 'DELETE FROM loan_balances WHERE loan_id = ?', [loanId]);
    await runSql(db, 'UPDATE loans SET initial_balance = ?, start_date = ? WHERE id = ?', [1000, dateAt(0, 1), loanId]);
    const outdatedLoan = await loanRepository.findById(loanId);
    await runSql(db, 'UPDATE loans SET initial_balance = ? WHERE id = ?', [2000, loanId]);

    await balanceCalculationService.recomputeMortgageSnapshots(outdatedLoan, dateAt(0, 1));

    expect((await snapshotAt(0)).remaining_balance).toBe(2000);
  });
});
