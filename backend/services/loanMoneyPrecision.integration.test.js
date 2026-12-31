const request = require('supertest');
const app = require('../server');
const { getDatabase } = require('../database/db');
const loanRepository = require('../repositories/loanRepository');
const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const investmentRepository = require('../repositories/investmentRepository');
const investmentValueRepository = require('../repositories/investmentValueRepository');
const fixedExpenseRepository = require('../repositories/fixedExpenseRepository');
const migrationService = require('./migrationService');
const balanceCalculationService = require('./balanceCalculationService');
const loanService = require('./loanService');
const loanPaymentService = require('./loanPaymentService');
const loanBalanceService = require('./loanBalanceService');

describe('loan money precision through SQLite and HTTP', () => {
  const loanIds = [];
  const fixedExpenseIds = [];
  const investmentIds = [];

  beforeAll(async () => {
    await getDatabase();
  });

  afterEach(async () => {
    for (const id of fixedExpenseIds) await fixedExpenseRepository.deleteFixedExpense(id);
    fixedExpenseIds.length = 0;
    for (const id of investmentIds) await investmentRepository.delete(id);
    investmentIds.length = 0;
    for (const id of loanIds) await loanRepository.delete(id);
    loanIds.length = 0;
  });

  async function createLoan(name, initialBalance = 100) {
    const response = await request(app).post('/api/loans')
      .send({ name, initial_balance: initialBalance, start_date: '2024-01-01' })
      .expect(201);
    loanIds.push(response.body.id);
    return response.body.id;
  }

  async function createMortgage(name, initialBalance = 100, startDate = '2024-01-01', fixedRate = 0, rateType = null) {
    const loan = await loanRepository.create({
      name, initial_balance: initialBalance, start_date: startDate, loan_type: 'mortgage',
      amortization_period: 25, term_length: 5, fixed_interest_rate: fixedRate, rate_type: rateType
    });
    loanIds.push(loan.id);
    return loan.id;
  }

  function monthAtOffset(offset) {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() + offset);
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    return {
      year,
      month,
      date: `${year}-${String(month).padStart(2, '0')}-01`
    };
  }

  test('monthly summary accrues mortgage interest after its last manual snapshot', async () => {
    const start = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic summary opening interest', 100, start.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: 100,
      rate: 12,
      source: 'manual'
    });

    expect(await loanBalanceRepository.findByLoanAndMonth(id, current.year, current.month)).toBeNull();
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(101);
    expect(listedLoan.currentBalance).toBe(101);
  });

  test('monthly summary uses earlier positive variable-rate history when the current rate is zero', async () => {
    const firstRateMonth = monthAtOffset(-3);
    const zeroRateMonth = monthAtOffset(-2);
    const id = await createMortgage(
      'Synthetic earlier positive mortgage rate', 100, firstRateMonth.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: firstRateMonth.year,
      month: firstRateMonth.month,
      remaining_balance: 100,
      rate: 12,
      source: 'auto'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: zeroRateMonth.year,
      month: zeroRateMonth.month,
      remaining_balance: 100,
      rate: 0,
      source: 'auto'
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${zeroRateMonth.year}&month=${zeroRateMonth.month}`)
      .expect(200)).body;

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(101);
  });

  test('monthly loans do not expose the balance calculation inputs', async () => {
    const current = monthAtOffset(0);
    const id = await createLoan('Synthetic response shape loan', 100);
    await loanPaymentRepository.create({ loan_id: id, amount: 10.125, payment_date: current.date });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;

    const loan = summary.loans.find(candidate => candidate.id === id);
    expect(loan.currentBalance).toBe(89.88);
    expect(Object.keys(loan).filter(key => /anchor/i.test(key))).toEqual([]);
  });

  test('monthly summary skips mortgage history reads when the current exact anchor is sufficient', async () => {
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic exact current mortgage anchor', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 100.01,
      exact_remaining_balance: '100.005',
      rate: 0
    });
    const snapshotHistory = jest.spyOn(loanBalanceRepository, 'getMortgageReplaySnapshots');

    try {
      const summary = (await request(app)
        .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
        .expect(200)).body;

      expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(100.01);
      expect(snapshotHistory).not.toHaveBeenCalled();
    } finally {
      snapshotHistory.mockRestore();
    }
  });

  test.each([
    ['non-numeric amount', 'not-a-number', null],
    ['non-finite amount', Infinity, null],
    ['malformed date', 5, '2024-01-05,2024-01-06']
  ])('monthly loans still detect a %s from before the exact anchor', async (_label, amount, paymentDate) => {
    const start = monthAtOffset(-3);
    const anchor = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage('Synthetic early invalid payment', 100, start.date);
    await loanBalanceRepository.upsertAuto({
      loan_id: id, year: anchor.year, month: anchor.month,
      remaining_balance: 80, exact_remaining_balance: '80', rate: 0
    });
    const currentBalance = async () => (await loanService.getLoansForMonth(current.year, current.month))
      .find(loan => loan.id === id).currentBalance;
    const db = await getDatabase();
    const addPayment = (value, date) => new Promise((resolve, reject) => db.run(
      'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [id, value, date], error => (error ? reject(error) : resolve())
    ));

    await addPayment(20, start.date);
    await addPayment(5.125, current.date);
    expect(await currentBalance()).toBe('74.875');

    await addPayment(amount, paymentDate || start.date);
    expect(await currentBalance()).toBeNull();
  });

  test('monthly loans for a future month count payments after both balance anchors only', async () => {
    const start = monthAtOffset(-3);
    const anchor = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const future = monthAtOffset(2);
    const id = await createLoan('Synthetic future-month loan');
    await loanBalanceRepository.create({
      loan_id: id, year: anchor.year, month: anchor.month, remaining_balance: 80, rate: 0
    });
    for (const [amount, { date }] of [[20, start], [5.125, current], [3, future]]) {
      await loanPaymentRepository.create({ loan_id: id, amount, payment_date: date });
    }

    const [loan] = (await loanRepository.getLoansForMonth(
      future.year, future.month, current.year, current.month
    )).filter(row => row.id === id);
    expect(loan.currentBalance).toBe(71.875);
    expect(loan.calculationPaymentsAfterAnchor).toEqual([{ amount: '5.125', payment_date: current.date }]);
  });

  test('payments that add up to more than a number can hold leave a zero balance on every read', async () => {
    const current = monthAtOffset(0);
    const loanId = await createLoan('Synthetic oversized payments');
    const mortgageId = await createMortgage('Synthetic oversized mortgage payments');
    for (const id of [loanId, mortgageId]) {
      await loanPaymentRepository.create({ loan_id: id, amount: 1e308, payment_date: current.date });
      await loanPaymentRepository.create({ loan_id: id, amount: 1e308, payment_date: current.date });
    }

    const listed = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    for (const id of [loanId, mortgageId]) {
      expect(listed.find(loan => loan.id === id).currentBalance).toBe(0);
      expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(0);
      const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
      expect(detail.currentBalance).toBe(0);
    }
  });

  test('a BLOB payment is unavailable in the monthly totals even when its bytes spell a number', async () => {
    const id = await createLoan('Synthetic BLOB payment');
    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      'INSERT INTO loan_payments (loan_id, amount, payment_date) VALUES (?, ?, ?)',
      [id, Buffer.from('10.125'), '2024-02-01'], error => (error ? reject(error) : resolve())
    ));

    expect(await loanPaymentRepository.getMonthlyTotalsByLoanForBalance({ loanIds: [id] }))
      .toEqual([expect.objectContaining({ hasNonFinitePaymentAmount: true })]);
  });

  test('stored snapshot text outside decimal notation is unavailable in detail and summary alike', async () => {
    const current = monthAtOffset(0);
    const id = await createMortgage('Synthetic malformed exact snapshot');
    await loanBalanceRepository.create({
      loan_id: id, year: current.year, month: current.month,
      remaining_balance: 90, exact_remaining_balance: '0x50', rate: 0, source: 'manual'
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBeNull();
    expect(detail.currentBalance).toBeNull();
  });

  test('mortgage insights show one rounded balance', async () => {
    const id = await createMortgage('Synthetic insights rounding');
    await loanPaymentRepository.create({ loan_id: id, amount: 98.995, payment_date: monthAtOffset(0).date });

    const insights = (await request(app).get(`/api/loans/${id}/insights`).expect(200)).body;
    expect(insights.currentStatus.balance).toBe(1.01);
    expect(insights.currentStatus.interestBreakdown.balance).toBe(1.01);
  });

  test('the loan list does not expose balance calculation flags', async () => {
    const id = await createLoan('Synthetic list shape loan');

    const listed = (await request(app).get('/api/loans').expect(200)).body.find(loan => loan.id === id);
    expect(Object.keys(listed).filter(key => /calculation|anchor|nonfinite/i.test(key))).toEqual([]);
  });

  test('mortgage replay gives the same balances from the reduced snapshot read', async () => {
    const rows = [
      // month, balance, exact balance, rate, source; months before 2024 precede the loan start
      [2023, 11, Infinity, null, 4, 'auto'],
      [2023, 12, 990, null, 4, 'auto'],
      [2024, 1, 980, null, 4, 'auto'],
      [2024, 2, 970, null, 6, 'auto'],
      [2024, 3, 960, null, 6, 'auto'],
      [2024, 4, 950, null, 4, 'auto'],
      [2024, 5, 900.01, '900.005', 4, 'auto'],
      [2024, 6, 890, null, 4, 'auto'],
      [2024, 7, 880, null, 5, 'manual'],
      [2024, 8, 870, null, 5, 'auto'],
      [2024, 9, 860, null, 0, 'auto'],
      [2024, 10, 850, null, 0, 'auto']
    ];
    const subsets = [
      rows, rows.slice(1), rows.slice(1, 6), rows.slice(2, 8), rows.slice(1).filter(row => row[5] === 'auto')
    ];

    for (const rateType of ['fixed', 'variable']) {
      for (const [index, subset] of subsets.entries()) {
        const id = await createMortgage(
          `Synthetic replay ${rateType} ${index}`, 1000, '2024-01-01', 3, rateType
        );
        for (const [year, month, balance, exactBalance, rate, source] of subset) {
          await loanBalanceRepository.create({
            loan_id: id, year, month, remaining_balance: balance,
            exact_remaining_balance: exactBalance, rate, source
          });
        }
        const loan = await loanRepository.findById(id);
        const range = { loanIds: [id], throughYear: 2024, throughMonth: 12 };
        const full = await loanBalanceRepository.getAllSnapshotsWithLoanStatus(range);
        const reduced = await loanBalanceRepository.getMortgageReplaySnapshots(range);
        const monthlyPayments = [
          { year: 2023, month: 12, total: '10' },
          { year: 2024, month: 3, total: '10.125' },
          { year: 2024, month: 8, total: '20' }
        ];
        for (const targetOnly of [true, false]) {
          const replay = snapshots => balanceCalculationService.getMortgageBalanceTimeline(
            id, 2024, 12, { loan, snapshots, monthlyPayments, targetOnly }
          );
          expect(await replay(reduced)).toEqual(await replay(full));
        }
        expect(reduced.length).toBeLessThan(full.length);
      }
    }
  });

  test('annual summary excludes and flags non-finite legacy net-worth values', async () => {
    const invalidLoan = await createMortgage(
      'Synthetic non-finite annual mortgage balance', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: invalidLoan,
      year: 2024,
      month: 12,
      remaining_balance: Infinity,
      rate: 0,
      source: 'auto'
    });
    const healthyLoan = await createLoan('Synthetic healthy annual loan', 80);
    await loanBalanceRepository.create({
      loan_id: healthyLoan,
      year: 2024,
      month: 12,
      remaining_balance: 50,
      rate: 0,
      source: 'manual'
    });

    const invalidInvestment = await investmentRepository.create({
      name: 'Synthetic invalid annual investment',
      type: 'TFSA',
      initial_value: 0
    });
    investmentIds.push(invalidInvestment.id);
    await investmentValueRepository.create({
      investment_id: invalidInvestment.id,
      year: 2024,
      month: 12,
      value: Infinity
    });
    const healthyInvestment = await investmentRepository.create({
      name: 'Synthetic healthy annual investment',
      type: 'TFSA',
      initial_value: 0
    });
    investmentIds.push(healthyInvestment.id);
    await investmentValueRepository.create({
      investment_id: healthyInvestment.id,
      year: 2024,
      month: 12,
      value: 200
    });

    const summary = (await request(app)
      .get('/api/expenses/annual-summary?year=2024')
      .expect(200)).body;

    expect(summary).toMatchObject({
      totalAssets: 200,
      totalLiabilities: 50,
      netWorth: 150,
      hasNonFiniteNetWorthValue: true
    });
  });

  test('annual summary ignores a corrupt snapshot superseded by a valid exact anchor', async () => {
    const id = await createMortgage(
      'Synthetic superseded corrupt mortgage snapshot', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 3,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 11,
      remaining_balance: 90,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 12,
      remaining_balance: 85,
      exact_remaining_balance: '85.005',
      rate: 0,
      source: 'auto'
    });

    const summary = (await request(app)
      .get('/api/expenses/annual-summary?year=2024')
      .expect(200)).body;

    expect(summary.totalLiabilities).toBe(85.01);
    expect(summary.hasNonFiniteNetWorthValue).not.toBe(true);
  });

  test('annual summary rejects exact auto snapshots after invalid payments since the manual anchor', async () => {
    const id = await createMortgage(
      'Synthetic annual invalid payment history', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 10,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: Infinity, payment_date: '2024-11-15'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 12,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0,
      source: 'auto'
    });

    const summary = (await request(app)
      .get('/api/expenses/annual-summary?year=2024')
      .expect(200)).body;

    expect(summary.hasNonFiniteNetWorthValue).toBe(true);
  });

  test('annual summary rejects exact auto snapshots after invalid snapshots since the manual anchor', async () => {
    const id = await createMortgage(
      'Synthetic annual invalid snapshot history', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 10,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 11,
      remaining_balance: Infinity,
      rate: 0,
      source: 'auto'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 12,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0,
      source: 'auto'
    });

    const summary = (await request(app)
      .get('/api/expenses/annual-summary?year=2024')
      .expect(200)).body;

    expect(summary.hasNonFiniteNetWorthValue).toBe(true);
  });

  test('annual summary rejects exact auto snapshots when the opening balance is invalid', async () => {
    const id = await createMortgage(
      'Synthetic invalid mortgage opening balance', Infinity, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 12,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0,
      source: 'auto'
    });

    const summary = (await request(app)
      .get('/api/expenses/annual-summary?year=2024')
      .expect(200)).body;

    expect(summary.hasNonFiniteNetWorthValue).toBe(true);
    expect(summary.totalLiabilities).toBe(0);
  });

  test('balance history keeps a non-finite legacy snapshot identifiable and removable', async () => {
    const id = await createLoan('Synthetic non-finite balance history', 100);
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 1,
      remaining_balance: 90,
      rate: 0,
      source: 'manual'
    });
    const invalidBalance = await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 2,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });

    const history = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;

    expect(history[0]).toMatchObject({
      id: invalidBalance.id,
      remaining_balance: null,
      hasNonFiniteBalance: true,
      balanceChange: null
    });
    expect(history[1]).toMatchObject({ remaining_balance: 90, balanceChange: null });
  });

  test('a valid later mortgage anchor reconstructs history after a corrupt older snapshot', async () => {
    const start = monthAtOffset(-2);
    const anchor = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic superseded invalid history', 100, start.date, 0, 'variable'
    );
    const invalidSnapshot = await loanBalanceRepository.create({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: anchor.year,
      month: anchor.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id,
      amount: 0.2450000000000001,
      payment_date: current.date
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 99.755,
      rate: 0,
      source: 'auto'
    });

    const history = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;

    expect(history.find(balance => balance.id === invalidSnapshot.id)).toMatchObject({
      remaining_balance: null,
      hasNonFiniteBalance: true
    });
    const reconstructed = history.find(balance =>
      balance.year === current.year && balance.month === current.month
    );
    expect(reconstructed.remaining_balance).toBe(99.75);
    expect(reconstructed).not.toHaveProperty('hasNonFiniteBalance');
  });

  test('mortgage balance history keeps later exact auto snapshots unavailable after a corrupt manual anchor', async () => {
    const manual = monthAtOffset(-2);
    const corrupt = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic corrupt manual snapshot with later auto', 100, manual.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: manual.year,
      month: manual.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    const invalidSnapshot = await loanBalanceRepository.create({
      loan_id: id,
      year: corrupt.year,
      month: corrupt.month,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0,
      source: 'auto'
    });

    const history = (await request(app)
      .get(`/api/loan-balances/${id}`).expect(200)).body;
    const currentEntry = history.find(balance =>
      balance.year === current.year && balance.month === current.month
    );

    expect(history.find(balance => balance.id === invalidSnapshot.id)).toMatchObject({
      remaining_balance: null,
      hasNonFiniteBalance: true
    });
    expect(currentEntry).toMatchObject({
      remaining_balance: null,
      hasNonFiniteBalance: true
    });
  });

  test('mortgage balance history rejects legacy auto snapshots when the opening balance is invalid', async () => {
    const first = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic invalid opening with legacy auto snapshots', Infinity, first.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: first.year,
      month: first.month,
      remaining_balance: 90,
      rate: 0,
      source: 'auto'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 80,
      rate: 0,
      source: 'auto'
    });

    const history = (await request(app)
      .get(`/api/loan-balances/${id}`).expect(200)).body;

    const autoBalances = history.filter(balance => balance.source === 'auto');
    expect(autoBalances).toHaveLength(2);
    expect(autoBalances.every(balance =>
      balance.remaining_balance === null && balance.hasNonFiniteBalance === true
    )).toBe(true);
  });

  test('mortgage history applies payments made before the start month', async () => {
    const preStart = monthAtOffset(-2);
    const start = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic pre-start mortgage payment', 100, start.date, 0, 'variable'
    );
    await loanPaymentRepository.create({
      loan_id: id,
      amount: 10.125,
      payment_date: `${preStart.year}-${String(preStart.month).padStart(2, '0')}-15`
    });
    await loanPaymentRepository.create({
      loan_id: id,
      amount: 10,
      payment_date: `${current.year}-${String(current.month).padStart(2, '0')}-15`
    });

    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const detail = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    const history = (await request(app)
      .get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;

    expect(listedLoan.currentBalance).toBe(79.88);
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(79.88);
    expect(detail.currentBalance).toBe(79.88);
    expect(history).toEqual([
      expect.objectContaining({ date: `${current.year}-${String(current.month).padStart(2, '0')}-15`, runningBalance: 79.88 }),
      expect.objectContaining({ date: `${preStart.year}-${String(preStart.month).padStart(2, '0')}-15`, runningBalance: 89.88 })
    ]);
  });

  test('list, detail, and monthly summary agree when the first rate is recorded after the loan starts', async () => {
    const start = monthAtOffset(-4);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic first recorded rate', 100, start.date, 0, 'variable'
    );
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 100,
      rate: 12
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const detailBalance = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`)
      .expect(200)).body.currentBalance;

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(101);
    expect(listedLoan.currentBalance).toBe(101);
    expect(detailBalance).toBe(101);
  });

  test('keeps an invalid legacy payment isolated from unrelated list and summary results', async () => {
    const anchor = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const paymentDate = `${current.year}-${String(current.month).padStart(2, '0')}-15`;
    const invalidLoanId = await createMortgage(
      'Synthetic non-finite legacy payment', 100, anchor.date, 0, 'variable'
    );
    const healthyLoanId = await createLoan('Synthetic healthy loan beside invalid payment', 80);
    await loanBalanceRepository.create({
      loan_id: invalidLoanId,
      year: anchor.year,
      month: anchor.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: invalidLoanId, amount: Infinity, payment_date: paymentDate
    });
    await loanPaymentRepository.create({
      loan_id: healthyLoanId, amount: 10, payment_date: paymentDate
    });

    const invalidPayments = (await request(app)
      .get(`/api/loans/${invalidLoanId}/loan-payments`).expect(200)).body;
    const invalidBalance = (await request(app)
      .get(`/api/loans/${invalidLoanId}/calculated-balance`).expect(200)).body;
    const invalidBalanceHistory = (await request(app)
      .get(`/api/loans/${invalidLoanId}/payment-balance-history`).expect(200)).body;
    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;

    expect(invalidPayments).toEqual([
      expect.objectContaining({
        amount: null,
        hasNonFinitePaymentAmount: true,
        payment_date: paymentDate
      })
    ]);
    expect(invalidBalance).toMatchObject({
      currentBalance: null,
      totalPayments: null,
      hasNonFinitePaymentAmount: true
    });
    expect(invalidBalanceHistory).toEqual([
      expect.objectContaining({
        payment: null,
        runningBalance: null,
        hasNonFinitePaymentAmount: true
      })
    ]);
    expect(loans.find(loan => loan.id === invalidLoanId)).toMatchObject({
      currentBalance: null,
      hasNonFinitePaymentAmount: true
    });
    expect(summary.loans.find(loan => loan.id === invalidLoanId)).toMatchObject({
      currentBalance: null,
      hasNonFinitePaymentAmount: true
    });
    expect(summary.totalOutstandingDebt).toBeNull();
    expect(loans.find(loan => loan.id === healthyLoanId).currentBalance).toBe(70);
    expect(summary.loans.find(loan => loan.id === healthyLoanId).currentBalance).toBe(70);
  });

  test('ordinary loan detail endpoints return unavailable balances for non-finite legacy payments', async () => {
    const id = await createLoan('Synthetic ordinary loan with invalid payment', 100);
    await loanPaymentRepository.create({
      loan_id: id, amount: Infinity, payment_date: '2024-02-15'
    });

    const balance = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    const history = (await request(app)
      .get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;

    expect(balance).toMatchObject({
      currentBalance: null,
      calculatedBalance: null,
      totalPayments: null,
      hasNonFinitePaymentAmount: true
    });
    expect(history).toEqual([
      expect.objectContaining({
        payment: null,
        runningBalance: null,
        hasNonFinitePaymentAmount: true
      })
    ]);
  });

  test('ordinary loan detail preserves a valid zero balance anchor', async () => {
    const id = await createLoan('Synthetic paid-off loan', 100);
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 2,
      remaining_balance: 0,
      rate: 0,
      source: 'manual'
    });

    const balance = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`).expect(200)).body;

    expect(balance).toMatchObject({
      actualBalance: 0,
      currentBalance: 0,
      anchorBased: true
    });
  });

  test('detail balance remains available from a later valid manual anchor after invalid history', async () => {
    const id = await createMortgage(
      'Synthetic invalid payment before anchor', Infinity, '2024-01-01', 0, 'variable'
    );
    await loanPaymentRepository.create({
      loan_id: id, amount: Infinity, payment_date: '2024-02-15'
    });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 3, remaining_balance: 90, rate: 0, source: 'manual'
    });

    const balance = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    const history = (await request(app)
      .get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;

    expect(balance).toMatchObject({
      currentBalance: 90,
      totalPayments: null,
      hasNonFinitePaymentAmount: true
    });
    expect(history).toEqual([
      expect.objectContaining({
        payment: null,
        runningBalance: null,
        hasNonFinitePaymentAmount: true
      })
    ]);
  });

  test('isolates non-finite legacy snapshot balances in lists, summaries, and debt history', async () => {
    const invalidLoanId = await createMortgage(
      'Synthetic non-finite legacy snapshot', 100, '2024-01-01', 0, 'variable'
    );
    const healthyLoanId = await createLoan('Synthetic healthy loan beside invalid snapshot', 80);
    await loanBalanceRepository.create({
      loan_id: invalidLoanId,
      year: 2024,
      month: 2,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: healthyLoanId,
      year: 2024,
      month: 2,
      remaining_balance: 80,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: invalidLoanId, amount: 10, payment_date: '2024-03-15'
    });

    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app)
      .get('/api/expenses/summary?year=2024&month=2')
      .expect(200)).body;
    const debtHistory = (await request(app)
      .get('/api/loan-balances/total/history').expect(200)).body;
    const invalidPaymentHistory = (await request(app)
      .get(`/api/loans/${invalidLoanId}/payment-balance-history`).expect(200)).body;
    const februaryDebt = debtHistory.find(row => row.year === 2024 && row.month === 2);

    expect(loans.find(loan => loan.id === invalidLoanId)).toMatchObject({
      currentBalance: null,
      hasNonFiniteAnchorBalance: true
    });
    expect(summary.loans.find(loan => loan.id === invalidLoanId)).toMatchObject({
      currentBalance: null,
      hasNonFiniteAnchorBalance: true
    });
    expect(summary.totalOutstandingDebt).toBeNull();
    expect(loans.find(loan => loan.id === healthyLoanId).currentBalance).toBe(80);
    expect(summary.loans.find(loan => loan.id === healthyLoanId).currentBalance).toBe(80);
    expect(februaryDebt).toEqual(expect.objectContaining({ total_debt: null, loan_count: null }));
    expect(invalidPaymentHistory).toEqual([
      expect.objectContaining({ runningBalance: null, payment: 10 })
    ]);
  });

  test('treats an empty-text legacy payment as unavailable in the loan list', async () => {
    const id = await createLoan('Synthetic empty-text legacy payment', 100);
    await loanPaymentRepository.create({
      loan_id: id,
      amount: '',
      payment_date: monthAtOffset(0).date
    });

    const loans = (await request(app).get('/api/loans').expect(200)).body;

    expect(loans.find(loan => loan.id === id)).toMatchObject({
      currentBalance: null,
      hasNonFinitePaymentAmount: true
    });
  });

  test('does not trust malformed exact mortgage snapshot text as a valid manual anchor', async () => {
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic malformed exact balance', 100, current.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 90,
      exact_remaining_balance: '1.2.3',
      rate: 0,
      source: 'manual'
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const loan = summary.loans.find(entry => entry.id === id);

    expect(loan.currentBalance).toBeNull();
    expect(loan.hasNonFiniteAnchorBalance).toBe(true);
  });

  test('debt history uses a valid start-month manual anchor when the opening balance is invalid', async () => {
    const id = await createMortgage(
      'Synthetic valid opening anchor', Infinity, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 1,
      remaining_balance: 90,
      rate: 0,
      source: 'manual'
    });

    const debtHistory = (await request(app)
      .get('/api/loan-balances/total/history')
      .expect(200)).body;
    const detail = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`)
      .expect(200)).body;

    expect(debtHistory.find(row => row.year === 2024 && row.month === 1))
      .toEqual(expect.objectContaining({ total_debt: 90, loan_count: 1 }));
    expect(detail).toMatchObject({
      currentBalance: 90,
      calculatedBalance: null,
      actualBalance: 90,
      hasDiscrepancy: false,
      anchorBased: true
    });
  });

  test('monthly list and summary mark balances unavailable after corrupt auto snapshots', async () => {
    const anchor = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic corrupt auto snapshot', 100, anchor.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: anchor.year,
      month: anchor.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: Infinity,
      rate: 0
    });

    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;

    expect(listedLoan.currentBalance).toBeNull();
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBeNull();
  });

  test('monthly list and summary reject exact auto snapshots when the opening balance is invalid', async () => {
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic invalid opening with exact snapshot', Infinity, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0
    });

    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;

    expect(listedLoan.currentBalance).toBeNull();
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBeNull();
  });

  test('monthly list and summary reject exact auto snapshots after invalid pre-anchor payments', async () => {
    const manual = monthAtOffset(-3);
    const invalidPaymentMonth = monthAtOffset(-2);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic exact snapshot after invalid history', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: manual.year,
      month: manual.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id,
      amount: Infinity,
      payment_date: `${invalidPaymentMonth.year}-${String(invalidPaymentMonth.month).padStart(2, '0')}-15`
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0
    });

    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;

    expect(listedLoan.currentBalance).toBeNull();
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBeNull();
  });

  test('equity history and amortization preserve unavailable mortgage balances', async () => {
    const anchor = monthAtOffset(-2);
    const invalidMonth = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic unavailable mortgage display', 100, anchor.date, 0, 'variable'
    );
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 200 });
    await loanBalanceRepository.create({
      loan_id: id,
      year: anchor.year,
      month: anchor.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id,
      amount: Infinity,
      payment_date: `${invalidMonth.year}-${String(invalidMonth.month).padStart(2, '0')}-15`
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: 90,
      exact_remaining_balance: '90',
      rate: 0
    });

    const balanceHistory = await loanBalanceService.getBalanceHistory(id);
    const currentHistory = balanceHistory.find(entry =>
      entry.year === current.year && entry.month === current.month
    );
    const equity = (await request(app)
      .get(`/api/loans/${id}/equity-history`).expect(200)).body;
    const amortization = (await request(app)
      .get(`/api/loans/${id}/amortization`).expect(200)).body;
    const currentEquity = equity.history.find(entry =>
      entry.year === current.year && entry.month === current.month
    );

    expect(currentHistory).toMatchObject({
      remaining_balance: null,
      hasNonFiniteBalance: true
    });
    expect(currentEquity).toMatchObject({ balance: null, equityAmount: null });
    expect(amortization).toMatchObject({ currentBalance: null, paymentAmount: null, schedule: [] });
  });

  test('current mortgage rates ignore snapshots dated after the current month', async () => {
    const current = monthAtOffset(0);
    const future = monthAtOffset(1);
    const id = await createMortgage(
      'Synthetic future rate snapshot', 100, monthAtOffset(-1).date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id, year: current.year, month: current.month,
      remaining_balance: 100, rate: 5, source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id, year: future.year, month: future.month,
      remaining_balance: 90, rate: 7, source: 'manual'
    });

    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const insights = (await request(app).get(`/api/loans/${id}/insights`).expect(200)).body;
    const amortization = (await request(app).get(`/api/loans/${id}/amortization`).expect(200)).body;
    const currentRate = await loanService.getCurrentRate(id);
    const futureSummary = (await request(app)
      .get(`/api/expenses/summary?year=${future.year}&month=${future.month}`).expect(200)).body;

    expect(listedLoan.currentRate).toBe(5);
    expect(insights.currentStatus.rate).toBe(5);
    expect(amortization.currentRate).toBe(5);
    expect(currentRate).toBe(5);
    expect(futureSummary.loans.find(loan => loan.id === id).currentRate).toBe(7);
  });

  test('amortization calculations retain exact legacy balance before rounding the payment', async () => {
    const start = monthAtOffset(-298);
    const id = await createMortgage(
      'Synthetic exact amortization balance', 100.009, start.date, 0, 'variable'
    );

    const amortization = (await request(app)
      .get(`/api/loans/${id}/amortization`).expect(200)).body;

    expect(amortization.currentBalance).toBe(100.01);
    expect(amortization.paymentAmount).toBe(50);
    expect(amortization.schedule[0].payment).toBe(50);
  });

  test('monthly mortgage interest compounds by exact cents across balance surfaces', async () => {
    const start = monthAtOffset(-3);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic exact monthly interest', 100, start.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: 100,
      rate: 12,
      source: 'manual'
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const detail = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`)
      .expect(200)).body;

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(103.03);
    expect(listedLoan.currentBalance).toBe(103.03);
    expect(detail).toMatchObject({ currentBalance: 103.03, totalInterestAccrued: 3.03 });
  });

  test('a generated start-month snapshot accrues exact interest consistently across balance surfaces', async () => {
    const start = monthAtOffset(-3);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic generated start month', 100, start.date, 0, 'variable'
    );
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: 100,
      rate: 12
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const detail = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`)
      .expect(200)).body;

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(104.06);
    expect(listedLoan.currentBalance).toBe(104.06);
    expect(detail).toMatchObject({ currentBalance: 104.06, totalInterestAccrued: 4.06 });
  });

  test('monthly summary rounds the reconstructed balance, not a prior auto snapshot', async () => {
    const start = monthAtOffset(-2);
    const previous = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic summary fractional precision', 100, start.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id,
      amount: 0.2450000000000001,
      payment_date: previous.date
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: previous.year,
      month: previous.month,
      remaining_balance: 99.755,
      rate: 0
    });

    expect(await loanBalanceRepository.findByLoanAndMonth(id, current.year, current.month)).toBeNull();
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;
    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);

    expect(Number(summary.loans.find(loan => loan.id === id).currentBalance)).toBeCloseTo(99.75, 12);
    expect(listedLoan.currentBalance).toBe(99.75);
  });

  test('confirming an auto snapshot balance anchors it while preserving reconstructed precision', async () => {
    const id = await createMortgage('Synthetic unchanged auto balance');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0, source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.2450000000000001, payment_date: '2024-02-01'
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-02-01');
    const snapshot = await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2);

    await request(app).put(`/api/loan-balances/${snapshot.id}`)
      .send({
        loan_id: id,
        year: 2024,
        month: 2,
        remaining_balance: 99.75,
        rate: 0
      })
      .expect(200)
      .expect(response => {
        expect(response.body.remaining_balance).toBe(99.75);
        expect(response.body).not.toHaveProperty('exact_remaining_balance');
      });

    expect((await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2)).source).toBe('manual');
    const confirmedSnapshot = await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2);
    expect(typeof confirmedSnapshot.exact_remaining_balance).toBe('string');
    expect(Number(confirmedSnapshot.exact_remaining_balance)).toBeCloseTo(99.755, 12);
    const migrationLoanId = await createMortgage('Synthetic exact migration');
    await loanBalanceRepository.create({
      loan_id: migrationLoanId, year: 2024, month: 1,
      remaining_balance: 100.01, exact_remaining_balance: '100.005', rate: 0, source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: migrationLoanId, year: 2024, month: 2,
      remaining_balance: 100, exact_remaining_balance: '100.004', rate: 0, source: 'manual'
    });
    const migrationPreview = await migrationService.previewMigration(migrationLoanId);
    expect(migrationPreview.converted).toEqual([]);
    expect(migrationPreview.skipped).toEqual([]);
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 200 });
    const equityHistory = (await request(app)
      .get(`/api/loans/${id}/equity-history`)
      .expect(200)).body;
    expect(equityHistory.history.find(entry => entry.year === 2024 && entry.month === 2))
      .toEqual(expect.objectContaining({ balance: 99.75, equityAmount: 100.25 }));

    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 0.1, payment_date: '2024-01-15' }).expect(201);
    expect(await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2))
      .toEqual(expect.objectContaining({
        exact_remaining_balance: confirmedSnapshot.exact_remaining_balance,
        source: 'manual'
      }));
    expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200))
      .body.currentBalance).toBe(99.75);
  });

  test('posting the displayed auto balance preserves its exact mortgage anchor', async () => {
    const id = await createMortgage('Synthetic posted auto balance');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0, source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.2450000000000001, payment_date: '2024-02-01'
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-02-01');

    await request(app).post('/api/loan-balances')
      .send({
        loan_id: id, year: 2024, month: 2, remaining_balance: 99.75, rate: 0
      })
      .expect(201)
      .expect(response => expect(response.body.remaining_balance).toBe(99.75));

    const snapshot = await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2);
    expect(snapshot.source).toBe('manual');
    expect(Number(snapshot.exact_remaining_balance)).toBeCloseTo(99.755, 12);
  });

  test('posting a rate update keeps later generated snapshots on the new rate', async () => {
    const start = monthAtOffset(-2);
    const edited = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage('Synthetic POST rate history', 100, start.date, 0, 'variable');
    await loanBalanceRepository.create({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: 100,
      rate: 5,
      source: 'manual'
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id, year: edited.year, month: edited.month, remaining_balance: 100, rate: 5
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id, year: current.year, month: current.month, remaining_balance: 100, rate: 5
    });

    await request(app).post('/api/loan-balances')
      .send({
        loan_id: id, year: edited.year, month: edited.month, remaining_balance: 100, rate: 6
      })
      .expect(201);

    const rebuilt = await loanBalanceRepository.findByLoanAndMonth(id, current.year, current.month);
    expect(rebuilt.source).toBe('auto');
    expect(rebuilt.rate).toBe(6);
    expect(rebuilt.remaining_balance).toBeCloseTo(100.5, 10);
  });

  test('moving a snapshot preserves its unrounded balance when the displayed amount is unchanged', async () => {
    const id = await createMortgage('Synthetic moved exact snapshot');
    const snapshot = await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 1,
      remaining_balance: 100.005,
      exact_remaining_balance: '100.005',
      rate: 0,
      source: 'manual'
    });

    await request(app).put(`/api/loan-balances/${snapshot.id}`)
      .send({
        loan_id: id,
        year: 2024,
        month: 2,
        remaining_balance: 100.01,
        rate: 0
      })
      .expect(200)
      .expect(response => expect(response.body.remaining_balance).toBe(100.01));

    expect(await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2))
      .toEqual(expect.objectContaining({
        remaining_balance: 100.005,
        exact_remaining_balance: '100.005',
        source: 'manual'
      }));
  });

  test('a notes-only update cannot restore a stale legacy sub-cent payment', async () => {
    const id = await createLoan('Synthetic concurrent legacy payment', 10);
    const payment = await loanPaymentRepository.create({
      loan_id: id, amount: 1.015, payment_date: '2024-02-01'
    });
    const originalFindById = loanPaymentRepository.findById.bind(loanPaymentRepository);
    const originalUpdate = loanPaymentRepository.update.bind(loanPaymentRepository);
    let resumeRead;
    let notifyRead;
    const readStarted = new Promise(resolve => { notifyRead = resolve; });
    const resume = new Promise(resolve => { resumeRead = resolve; });
    let paused = false;
    const findSpy = jest.spyOn(loanPaymentRepository, 'findById').mockImplementation(async paymentId => {
      const current = await originalFindById(paymentId);
      if (paymentId === payment.id && !paused) {
        paused = true;
        notifyRead();
        await resume;
      }
      return current;
    });

    try {
      const notesUpdate = loanPaymentService.updatePayment(payment.id, {
        amount: 1.015, payment_date: '2024-02-01', notes: 'notes-only edit'
      });
      await readStarted;
      const amountUpdate = originalUpdate(payment.id, {
        amount: 1.02, payment_date: '2024-02-01', notes: 'concurrent amount edit'
      });
      resumeRead();
      await Promise.all([notesUpdate, amountUpdate]);
      expect(await originalFindById(payment.id)).toEqual(expect.objectContaining({ amount: 1.02 }));
    } finally {
      resumeRead();
      findSpy.mockRestore();
    }
  });

  test('rate update response matches the reconstructed balance at a fractional-cent boundary', async () => {
    const previous = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic rate response precision', 100.005, previous.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: previous.year,
      month: previous.month,
      remaining_balance: 100.005,
      rate: 0,
      source: 'manual'
    });

    const response = await request(app).put(`/api/loans/${id}/rate`)
      .send({ rate: 6 })
      .expect(200);
    const currentSnapshot = await loanBalanceRepository.findByLoanAndMonth(id, current.year, current.month);

    expect(response.body.balanceEntry.remaining_balance).toBe(response.body.currentStatus.balance);
    expect(response.body.balanceEntry.remaining_balance).toBe(100.51);
    expect(currentSnapshot.remaining_balance).toBeCloseTo(100.505, 12);
  });

  test('rate update response uses the reconstructed balance at a rounding boundary', async () => {
    const previous = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic rate rounding response', 100, previous.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: previous.year,
      month: previous.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.2450000000000001, payment_date: current.date
    });

    const response = await request(app).put(`/api/loans/${id}/rate`)
      .send({ rate: 12 })
      .expect(200);

    expect(response.body.balanceEntry.remaining_balance).toBe(100.75);
    expect(response.body.balanceEntry.remaining_balance).toBe(response.body.currentStatus.balance);
  });

  test('migration skips a mortgage payment change below half a cent in an auto snapshot', async () => {
    const id = await createMortgage(
      'Synthetic sub-cent migration', 100.005, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100.005, rate: 0, source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.0049999999999999, payment_date: '2024-02-01'
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-02-01');

    expect((await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2)).source).toBe('auto');
    expect((await migrationService.previewMigration(id)).converted).toEqual([]);

    const before = await loanPaymentRepository.findByLoan(id);
    await expect(migrationService.migrateBalanceEntries(id))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(await loanPaymentRepository.findByLoan(id)).toHaveLength(before.length);
  });

  test('migration blocks mortgage auto snapshots when their balance change is already a payment', async () => {
    const id = await createMortgage(
      'Synthetic duplicate migration prevention', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0, source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 10, payment_date: '2024-02-15'
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-02-01');

    const preview = (await request(app)
      .get(`/api/loans/${id}/migrate-balances/preview`).expect(200)).body;
    expect(preview.canMigrate).toBe(false);
    expect(preview.converted).toEqual([]);
    expect(preview.message).toMatch(/payment entries already exist/i);

    const before = await loanPaymentRepository.findByLoan(id);
    await request(app).post(`/api/loans/${id}/migrate-balances`)
      .expect(409);
    expect(await loanPaymentRepository.findByLoan(id)).toHaveLength(before.length);
  });

  test('migration uses manual mortgage anchors and ignores generated snapshots', async () => {
    const id = await createMortgage(
      'Synthetic manual mortgage migration', 100, '2024-01-01', 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0, source: 'manual'
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id, year: 2024, month: 2, remaining_balance: 95, rate: 0
    });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 3, remaining_balance: 80, rate: 0, source: 'manual'
    });

    const preview = await migrationService.previewMigration(id);
    expect(preview.canMigrate).toBe(true);
    expect(preview.converted).toEqual([
      expect.objectContaining({ paymentAmount: 20, paymentDate: '2024-03-01' })
    ]);

    const result = await migrationService.migrateBalanceEntries(id);
    expect(result.summary.totalPaymentAmount).toBe(20);
    expect(await loanPaymentRepository.findByLoan(id)).toHaveLength(1);
  });

  test('keeps legacy fractional-cent payments precise and returns consistent rounded balances', async () => {
    const unanchored = await createLoan('Synthetic unanchored loan');
    const anchored = await createLoan('Synthetic anchored loan');
    const unanchoredMortgage = await createMortgage('Synthetic unanchored mortgage');
    const anchoredMortgage = await createMortgage('Synthetic anchored mortgage');
    for (const id of [unanchored, anchored, unanchoredMortgage, anchoredMortgage]) {
      await loanPaymentRepository.create({ loan_id: id, amount: 10.125, payment_date: '2024-02-01' });
    }
    for (const id of [anchored, anchoredMortgage]) {
      await loanBalanceRepository.create({ loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0 });
    }

    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body;
    for (const id of [unanchored, anchored, unanchoredMortgage, anchoredMortgage]) {
      expect(loans.find(loan => loan.id === id).currentBalance).toBe(89.88);
      expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(89.88);

      const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
      expect(detail).toMatchObject({ totalPayments: 10.13, calculatedBalance: 89.88, currentBalance: 89.88 });
      expect(detail.actualBalance).toBe([anchored, anchoredMortgage].includes(id) ? 100 : null);

      const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
      expect(history[0].runningBalance).toBe(89.88);
    }
    expect(summary.totalOutstandingDebt).toBe(359.5);
  });

  test('current debt total rounds once after summing exact per-loan balances', async () => {
    const firstId = await createLoan('Synthetic half-cent loan one', 0.005);
    const secondId = await createLoan('Synthetic half-cent loan two', 0.005);

    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const total = (await request(app).get('/api/loans/current-debt-total').expect(200)).body;

    expect(loans.find(loan => loan.id === firstId).currentBalance).toBe(0.01);
    expect(loans.find(loan => loan.id === secondId).currentBalance).toBe(0.01);
    expect(total).toEqual({ totalOutstandingDebt: 0.01 });
  });

  test('non-mortgage payment history respects manual balance anchors', async () => {
    const id = await createLoan('Synthetic anchored history', 100);
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 80, rate: 0, source: 'manual'
    });
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: '2024-01-15' });
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: '2024-01-20' });
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: '2024-02-15' });

    const list = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body;
    const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;

    expect(list.find(loan => loan.id === id).currentBalance).toBe(70);
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(70);
    expect(history).toEqual([
      expect.objectContaining({ date: '2024-02-15', runningBalance: 70 }),
      expect.objectContaining({ date: '2024-01-20', runningBalance: 80 }),
      expect.objectContaining({ date: '2024-01-15', runningBalance: 90 })
    ]);
  });

  test('sums multiple legacy fractional-cent payments consistently across balance surfaces', async () => {
    const unanchored = await createLoan('Synthetic mixed fractional unanchored');
    const anchored = await createLoan('Synthetic mixed fractional anchored');
    for (const id of [unanchored, anchored]) {
      await loanPaymentRepository.create({ loan_id: id, amount: 1.215, payment_date: '2024-02-01' });
      await loanPaymentRepository.create({ loan_id: id, amount: 18.48, payment_date: '2024-02-15' });
      await loanPaymentRepository.create({ loan_id: id, amount: 19.8, payment_date: '2024-03-01' });
    }
    await loanBalanceRepository.create({
      loan_id: anchored, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });

    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app).get('/api/expenses/summary?year=2024&month=3').expect(200)).body;
    for (const id of [unanchored, anchored]) {
      expect(loans.find(loan => loan.id === id).currentBalance).toBe(60.51);
      expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(60.51);
      const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
      expect(detail).toMatchObject({ totalPayments: 39.5, currentBalance: 60.51 });
      expect((await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body[0].runningBalance)
        .toBe(60.51);
    }
    expect(await loanPaymentRepository.getTotalPaymentsForBalance(unanchored)).toBe('39.495');
    expect((await loanPaymentRepository.getMonthlyTotalsByLoanForBalance())
      .filter(row => row.loan_id === anchored)
      .map(row => row.total).sort((a, b) => a - b)).toEqual(['19.695', '19.8']);

    const debtHistory = (await request(app).get('/api/loan-balances/total/history').expect(200)).body;
    expect(debtHistory.find(row => row.year === 2024 && row.month === 3))
      .toEqual(expect.objectContaining({ total_debt: 60.51, loan_count: 1 }));
  });

  test('round-trips 17-digit legacy payments through grouped SQLite balance queries', async () => {
    const id = await createLoan('Synthetic 17-digit payment', 2);
    await loanPaymentRepository.create({
      loan_id: id, amount: 1.0050000000000001, payment_date: '2024-02-01'
    });

    expect((await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id).currentBalance).toBe(0.99);
    expect((await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body
      .loans.find(loan => loan.id === id).currentBalance).toBe(0.99);
    expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body.currentBalance)
      .toBe(0.99);
    expect((await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body[0].runningBalance)
      .toBe(0.99);
  });

  test('uses the same JavaScript REAL values in grouped totals and payment history', async () => {
    const id = await createLoan('Synthetic SQLite decimal canonicalization', 2.01);
    await loanPaymentRepository.create({ loan_id: id, amount: 1.000000000000003, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: id, amount: 0.004999999999997, payment_date: '2024-02-02' });

    expect(await loanPaymentRepository.getTotalPaymentsForBalance(id)).toBe('1.005');
    expect((await loanPaymentRepository.getMonthlyTotalsByLoanForBalance())
      .find(row => row.loan_id === id).total).toBe('1.005');
    expect((await request(app).get('/api/loans').expect(200))
      .body.find(loan => loan.id === id).currentBalance).toBe(1.01);
    expect((await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200))
      .body.loans.find(loan => loan.id === id).currentBalance).toBe(1.01);
    expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body.currentBalance)
      .toBe(1.01);
    const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
    expect(history[0].runningBalance).toBe(1.01);
  });

  test('preserves exact totals across multiple legacy payments at a half-cent boundary', async () => {
    const unanchored = await createLoan('Synthetic multi-payment precision', 3);
    const anchored = await createLoan('Synthetic anchored multi-payment precision', 3);
    for (const id of [unanchored, anchored]) {
      await loanPaymentRepository.create({ loan_id: id, amount: 1, payment_date: '2024-02-01' });
      await loanPaymentRepository.create({
        loan_id: id, amount: 1.0050000000000001, payment_date: '2024-02-02'
      });
    }
    await loanBalanceRepository.create({
      loan_id: anchored, year: 2024, month: 1, remaining_balance: 3, rate: 0
    });

    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body;
    for (const id of [unanchored, anchored]) {
      expect(loans.find(loan => loan.id === id).currentBalance).toBe(0.99);
      expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(0.99);
      expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body)
        .toMatchObject({ totalPayments: 2.01, calculatedBalance: 0.99, currentBalance: 0.99 });
      expect((await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body[0].runningBalance)
        .toBe(0.99);
    }

    const debtHistory = (await request(app).get('/api/loan-balances/total/history').expect(200)).body;
    expect(debtHistory.find(row => row.year === 2024 && row.month === 2))
      .toEqual(expect.objectContaining({ total_debt: 0.99, loan_count: 1 }));
  });

  test('keeps tiny legacy amounts in cumulative payment history', async () => {
    const id = await createLoan('Synthetic tiny legacy payment', 2.005);
    for (const [amount, payment_date] of [
      [1, '2024-02-01'],
      [5e-17, '2024-02-02'],
      [1, '2024-02-03']
    ]) {
      await loanPaymentRepository.create({ loan_id: id, amount, payment_date });
    }

    expect((await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id).currentBalance).toBe(0);
    expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body.currentBalance)
      .toBe(0);
    expect((await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body[0].runningBalance)
      .toBe(0);
  });

  test('non-finite balance and payment override inputs are rejected before corrupting financial records', async () => {
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic non-finite mortgage input', 100, current.date, 0, 'variable'
    );

    await request(app).post('/api/loan-balances')
      .set('Content-Type', 'application/json')
      .send(`{"loan_id":${id},"year":${current.year},"month":${current.month},"remaining_balance":1e309,"rate":0}`)
      .expect(400);

    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 1, payment_date: current.date, balanceOverride: '1e309' })
      .expect(400);

    expect(await loanBalanceRepository.findByLoanAndMonth(id, current.year, current.month)).toBeNull();
    expect(await loanPaymentRepository.findByLoan(id)).toEqual([]);

    const loanId = await createLoan('Synthetic non-finite override update');
    const payment = await loanPaymentRepository.create({
      loan_id: loanId,
      amount: 1,
      payment_date: current.date
    });
    await request(app).put(`/api/loans/${loanId}/loan-payments/${payment.id}`)
      .send({ amount: 1, payment_date: current.date, balanceOverride: '1e309' })
      .expect(400);
    expect(await loanPaymentRepository.findById(payment.id))
      .toEqual(expect.objectContaining({ amount: 1, payment_date: current.date }));
  });

  test('payment balance overrides reject sub-cent and partially parsed values on create and update', async () => {
    const current = monthAtOffset(0);
    const loanId = await createMortgage(
      'Synthetic precise balance override', 100, current.date, 0, 'variable'
    );

    for (const balanceOverride of [
      10.125, '10.125', '10.12suffix', '10.120000000000000001'
    ]) {
      await request(app).post(`/api/loans/${loanId}/loan-payments`)
        .send({ amount: 1, payment_date: current.date, balanceOverride })
        .expect(400);
    }
    expect(await loanPaymentRepository.findByLoan(loanId)).toEqual([]);
    expect(await loanBalanceRepository.findByLoanAndMonth(
      loanId, current.year, current.month
    )).toBeNull();

    const payment = await loanPaymentRepository.create({
      loan_id: loanId,
      amount: 1,
      payment_date: current.date
    });
    for (const balanceOverride of [10.125, '10.120000000000000001']) {
      await request(app).put(`/api/loans/${loanId}/loan-payments/${payment.id}`)
        .send({ amount: 1, payment_date: current.date, balanceOverride })
        .expect(400);
    }
    expect(await loanPaymentRepository.findById(payment.id))
      .toEqual(expect.objectContaining({ amount: 1, payment_date: current.date }));
  });

  test('rejects new sub-cent payment creates and updates without changing stored payments', async () => {
    const id = await createLoan('Synthetic payment validation');
    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 10.125, payment_date: '2024-02-01' })
      .expect(400)
      .expect(response => expect(response.body.error).toMatch(/at most two decimal places/));
    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 0.000000001, payment_date: '2024-02-01' })
      .expect(400)
      .expect(response => expect(response.body.error).toMatch(/at most two decimal places/));
    for (const amount of [0.000000000000000001, 10.120000000000001]) {
      await request(app).post(`/api/loans/${id}/loan-payments`)
        .send({ amount, payment_date: '2024-02-01' })
        .expect(400)
        .expect(response => expect(response.body.error).toMatch(/at most two decimal places/));
    }

    const created = await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 10.12, payment_date: '2024-02-01' }).expect(201);
    await request(app).put(`/api/loans/${id}/loan-payments/${created.body.id}`)
      .send({ amount: 10.125, payment_date: '2024-02-01' })
      .expect(400)
      .expect(response => expect(response.body.error).toMatch(/at most two decimal places/));

    const payments = (await request(app).get(`/api/loans/${id}/loan-payments`).expect(200)).body;
    expect(payments.map(payment => payment.amount)).toEqual([10.12]);

    const legacy = await loanPaymentRepository.create({
      loan_id: id, amount: 10.125, payment_date: '2024-03-01', notes: 'Synthetic legacy note'
    });
    const edited = await request(app).put(`/api/loans/${id}/loan-payments/${legacy.id}`)
      .send({ amount: 10.125, payment_date: '2024-03-02', notes: 'Edited without changing legacy amount' })
      .expect(200);
    expect(edited.body.amount).toBe(10.125);
    expect(edited.body.payment_date).toBe('2024-03-02');

    await request(app).put(`/api/loans/${id}/loan-payments/${legacy.id}`)
      .send({ amount: 10.126, payment_date: '2024-03-02', notes: 'Attempt to alter legacy amount' })
      .expect(400)
      .expect(response => expect(response.body.error).toMatch(/at most two decimal places/));
    expect((await loanPaymentRepository.findById(legacy.id)).amount).toBe(10.125);
  });

  test('returns validation responses and writes no payment for invalid auto-logs', async () => {
    const id = await createLoan('Synthetic auto-payment validation');
    for (const [amount, expectedMessage] of [
      [10.125, /at most two decimal places/],
      [0, /must be a positive number/]
    ]) {
      const fixedExpense = await fixedExpenseRepository.createFixedExpense({
        year: 2024,
        month: 2,
        name: `Synthetic invalid linked expense ${amount}`,
        amount,
        category: 'Housing',
        payment_type: 'Fixed',
        payment_due_day: 1,
        linked_loan_id: id
      });

      fixedExpenseIds.push(fixedExpense.id);

      await request(app).post(`/api/loans/${id}/loan-payments/auto-log`)
        .send({ fixed_expense_id: fixedExpense.id, year: 2024, month: 2 })
        .expect(400)
        .expect(response => expect(response.body.error).toMatch(expectedMessage));
    }
    expect(await loanPaymentRepository.findByLoan(id)).toEqual([]);
  });

  test('preserves a displayed zero snapshot without marking its stored sub-cent balance paid off', async () => {
    const id = await createLoan('Synthetic sub-cent zero snapshot');
    const secondId = await createLoan('Synthetic second sub-cent zero snapshot');
    const original = await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 0.004, rate: 0
    });
    await loanBalanceRepository.create({
      loan_id: secondId, year: 2024, month: 1, remaining_balance: 0.004, rate: 0
    });

    await request(app).post('/api/loan-balances')
      .send({ loan_id: id, year: 2024, month: 1, remaining_balance: 0, rate: 0 })
      .expect(201);

    expect(await loanBalanceRepository.findById(original.id))
      .toEqual(expect.objectContaining({ remaining_balance: 0.004, source: 'manual' }));
    expect((await loanRepository.findById(id)).is_paid_off).toBe(0);

    const now = new Date();
    const debtHistory = (await request(app).get('/api/loan-balances/total/history').expect(200)).body;
    expect(debtHistory.find(row => row.year === now.getUTCFullYear() && row.month === now.getUTCMonth() + 1))
      .toEqual(expect.objectContaining({ total_debt: 0.01, loan_count: 2 }));
  });

  test('rounds snapshot deltas using exact decimal subtraction', async () => {
    const id = await createLoan('Synthetic snapshot delta boundary');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 2, remaining_balance: 99.995, rate: 0
    });

    const history = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;
    expect(history[0]).toMatchObject({ remaining_balance: 100, balanceChange: -0.01 });
  });

  test('rounds a mortgage payment principal difference at a half-cent boundary', async () => {
    const id = await createMortgage('Synthetic mortgage principal boundary');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });
    await loanPaymentRepository.create({ loan_id: id, amount: 100, payment_date: '2024-02-01' });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 2, remaining_balance: 99.995, rate: 0
    });

    const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
    expect(history[0].principalPaid).toBe(0.01);
  });

  test('rounds list, summary, calculated balance and history consistently at a half-cent boundary', async () => {
    const unanchored = await createLoan('Synthetic half-cent unanchored');
    const anchored = await createLoan('Synthetic half-cent anchored');
    const subDollar = await createLoan('Synthetic exact half-cent boundary', 2.01);
    const cumulative = await createLoan('Synthetic cumulative half-cent history');
    const subtractionBoundary = await createLoan('Synthetic subtraction half-cent boundary', 100);
    await loanPaymentRepository.create({ loan_id: unanchored, amount: 1.015, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: anchored, amount: 1.015, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: subDollar, amount: 1.005, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: cumulative, amount: 1.025, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: cumulative, amount: 0.01, payment_date: '2024-03-01' });
    await loanPaymentRepository.create({ loan_id: subtractionBoundary, amount: 99.995, payment_date: '2024-02-01' });
    await loanBalanceRepository.create({
      loan_id: anchored, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });

    const loans = (await request(app).get('/api/loans').expect(200)).body;
    const summary = (await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body;
    for (const id of [unanchored, anchored]) {
      expect(loans.find(loan => loan.id === id).currentBalance).toBe(98.99);
      expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(98.99);
      const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
      expect(detail.currentBalance).toBe(98.99);
      const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
      expect(history[0].runningBalance).toBe(98.99);
    }
    const loansWithBoundary = (await request(app).get('/api/loans').expect(200)).body;
    const summaryWithBoundary = (await request(app).get('/api/expenses/summary?year=2024&month=3').expect(200)).body;
    expect(loansWithBoundary.find(loan => loan.id === subDollar).currentBalance).toBe(1.01);
    expect(summaryWithBoundary.loans.find(loan => loan.id === subDollar).currentBalance).toBe(1.01);
    const boundaryDetail = (await request(app).get(`/api/loans/${subDollar}/calculated-balance`).expect(200)).body;
    expect(boundaryDetail.currentBalance).toBe(1.01);
    const boundaryHistory = (await request(app).get(`/api/loans/${subDollar}/payment-balance-history`).expect(200)).body;
    expect(boundaryHistory[0].runningBalance).toBe(1.01);
    const cumulativeHistory = (await request(app).get(`/api/loans/${cumulative}/payment-balance-history`).expect(200)).body;
    expect(cumulativeHistory[0].runningBalance).toBe(98.97);
    const cumulativeDetail = (await request(app).get(`/api/loans/${cumulative}/calculated-balance`).expect(200)).body;
    expect(cumulativeDetail.currentBalance).toBe(98.97);
    expect(loansWithBoundary.find(loan => loan.id === subtractionBoundary).currentBalance).toBe(0.01);
    expect(summaryWithBoundary.loans.find(loan => loan.id === subtractionBoundary).currentBalance).toBe(0.01);
    expect((await request(app).get(`/api/loans/${subtractionBoundary}/calculated-balance`).expect(200)).body.currentBalance)
      .toBe(0.01);
    expect((await request(app).get(`/api/loans/${subtractionBoundary}/payment-balance-history`).expect(200)).body[0].runningBalance)
      .toBe(0.01);
  });

  test('keeps mortgage precision when a payment rebuilds multiple monthly snapshots', async () => {
    const id = await createMortgage('Synthetic mortgage rebuild precision');
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 200 });
    await loanBalanceRepository.create({ loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0 });
    await loanPaymentRepository.create({ loan_id: id, amount: 10.126, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: id, amount: 10.126, payment_date: '2024-03-01' });

    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 0.01, payment_date: '2024-02-15' }).expect(201);

    const snapshots = await loanBalanceRepository.getBalanceHistory(id);
    expect(snapshots.find(snapshot => snapshot.year === 2024 && snapshot.month === 2).remaining_balance)
      .toBeCloseTo(89.864, 9);
    expect(snapshots.find(snapshot => snapshot.year === 2024 && snapshot.month === 3).remaining_balance)
      .toBeCloseTo(79.738, 9);
    const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    expect(detail.currentBalance).toBe(79.74);

    const apiHistory = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;
    const marchSnapshot = apiHistory.find(snapshot => snapshot.year === 2024 && snapshot.month === 3);
    expect(marchSnapshot.remaining_balance).toBe(79.74);
    expect(marchSnapshot.balanceChange).toBe(-10.13);

    await request(app).post('/api/loan-balances')
      .send({ loan_id: id, year: 2024, month: 3, remaining_balance: 79.74, rate: 0 })
      .expect(201)
      .expect(response => expect(response.body.remaining_balance).toBe(79.74));
    const unchangedSnapshot = await loanBalanceRepository.findById(marchSnapshot.id);
    expect(unchangedSnapshot.remaining_balance).toBeCloseTo(79.738, 9);
    expect(unchangedSnapshot.source).toBe('manual');

    const equityHistory = (await request(app).get(`/api/loans/${id}/equity-history`).expect(200)).body;
    const marchEquity = equityHistory.history.find(entry => entry.year === 2024 && entry.month === 3);
    expect(marchEquity.balance).toBe(79.74);
    expect(marchEquity.equityAmount).toBe(120.26);

    await loanBalanceRepository.delete(marchSnapshot.id);
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-03-01');
    const rateOnlySnapshot = await loanBalanceRepository.findByLoanAndMonth(id, 2024, 3);
    expect(rateOnlySnapshot.source).toBe('auto');
    await request(app).put(`/api/loan-balances/${rateOnlySnapshot.id}`)
      .send({ loan_id: id, year: 2024, month: 3, remaining_balance: 79.74, rate: 1, source: 'auto' })
      .expect(200)
      .expect(response => expect(response.body.remaining_balance).toBe(79.81));
    expect(await loanBalanceRepository.findById(rateOnlySnapshot.id))
      .toEqual(expect.objectContaining({ remaining_balance: 79.808, rate: 1, source: 'auto' }));

    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 0.01, payment_date: '2024-02-20' }).expect(201);
    expect(await loanBalanceRepository.findById(rateOnlySnapshot.id))
      .toEqual(expect.objectContaining({ remaining_balance: 79.798, rate: 1, source: 'auto' }));
  });

  test('saves an explicit balance override even when it matches the auto balance rounded for display', async () => {
    const id = await createMortgage('Synthetic explicit mortgage override');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 10.126, payment_date: '2024-02-01'
    });

    await request(app).post(`/api/loans/${id}/loan-payments`)
      .send({ amount: 0.01, payment_date: '2024-02-15', balanceOverride: 89.86 })
      .expect(201);

    expect(await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2))
      .toEqual(expect.objectContaining({ remaining_balance: 89.86, source: 'manual' }));
    expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body.currentBalance)
      .toBe(89.86);
  });

  test('reconstructs precise mortgage balances instead of anchoring on rounded auto snapshots', async () => {
    const id = await createMortgage('Synthetic auto snapshot precision', 100.005);
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 200 });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100.005, rate: 0
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.2500000000000001, payment_date: '2024-02-01'
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-02-01');

    const autoSnapshot = await loanBalanceRepository.findByLoanAndMonth(id, 2024, 2);
    expect(autoSnapshot.source).toBe('auto');
    expect(autoSnapshot.exact_remaining_balance).toBe('99.7549999999999999');
    expect(autoSnapshot.remaining_balance).toBeCloseTo(99.755, 10);
    const snapshotHistory = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;
    expect(snapshotHistory.find(row => row.year === 2024 && row.month === 2).remaining_balance).toBe(99.75);
    const equityHistory = (await request(app).get(`/api/loans/${id}/equity-history`).expect(200)).body;
    expect(equityHistory.history.find(row => row.year === 2024 && row.month === 2))
      .toMatchObject({ balance: 99.75, equityAmount: 100.25 });
    expect((await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body.currentBalance)
      .toBe(99.75);
    const debtHistory = (await request(app).get('/api/loan-balances/total/history').expect(200)).body;
    expect(debtHistory.find(row => row.year === 2024 && row.month === 2))
      .toEqual(expect.objectContaining({ total_debt: 99.75, loan_count: 1 }));
    const monthlySummary = (await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body;
    expect(monthlySummary.loans.find(row => row.id === id).currentBalance).toBe(99.75);

    const updated = await request(app).put(`/api/loan-balances/${autoSnapshot.id}`)
      .send({ loan_id: id, year: 2024, month: 2, remaining_balance: 99.75, rate: 0 })
      .expect(200);
    expect(updated.body.remaining_balance).toBe(99.75);
  });

  test('legacy rounded auto snapshots do not replace exact reconstructed balances', async () => {
    const id = await createMortgage('Synthetic legacy rounded snapshot', 100.005);
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100.005, rate: 0
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.25, payment_date: '2024-02-01'
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: id, year: 2024, month: 2, remaining_balance: 99.76, rate: 0
    });

    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(id, 2024, 2);
    expect(timeline.get(2024 * 12 + 1)).toBe('99.755');
  });

  test('full mortgage timelines include the exact opening manual anchor', async () => {
    const id = await createMortgage('Synthetic exact opening timeline anchor', 100.005);
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 1,
      remaining_balance: 100.005,
      rate: 0,
      source: 'manual'
    });

    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(id, 2024, 2);

    expect(timeline.get(2024 * 12)).toBeCloseTo(100.005, 12);
  });

  test('balance history reconstructs legacy auto snapshots before a later manual anchor', async () => {
    const id = await createMortgage('Synthetic pre-anchor history', 100);
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.245, payment_date: '2024-02-01'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: 2024,
      month: 2,
      remaining_balance: 99.75,
      rate: 0,
      source: 'auto'
    });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 3, remaining_balance: 90, rate: 0
    });

    const history = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;

    expect(history.find(entry => entry.year === 2024 && entry.month === 2).remaining_balance)
      .toBe(99.76);
  });

  test('rate-only auto snapshot edits decide payoff status after rebuilding the balance', async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
    const id = await createMortgage('Synthetic rate edit payoff', 100, monthStart, 0, 'variable');
    await loanPaymentRepository.create({
      loan_id: id, amount: 100, payment_date: `${year}-${String(month).padStart(2, '0')}-15`
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, monthStart);
    const autoSnapshot = await loanBalanceRepository.findByLoanAndMonth(id, year, month);
    expect(autoSnapshot).toEqual(expect.objectContaining({ source: 'auto', remaining_balance: 0 }));

    const updated = await request(app).put(`/api/loan-balances/${autoSnapshot.id}`)
      .send({ loan_id: id, year, month, remaining_balance: 0, rate: 12 })
      .expect(200);

    expect(updated.body.remaining_balance).toBe(1);
    expect((await loanRepository.findById(id)).is_paid_off).toBe(0);
    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${year}&month=${month}`).expect(200)).body;
    expect(summary.loans.find(row => row.id === id).currentBalance).toBe(1);
  });

  test('bounds batch timeline inputs to selected mortgages and the selected month', async () => {
    const selected = await createMortgage('Synthetic scoped timeline mortgage');
    const unrelated = await createMortgage('Synthetic unrelated timeline mortgage');
    await loanBalanceRepository.create({
      loan_id: selected, year: 2023, month: 12, remaining_balance: 100, rate: 0
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: selected, year: 2024, month: 2, remaining_balance: 90, rate: 0
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: selected, year: 2024, month: 3, remaining_balance: 80, rate: 0
    });
    await loanBalanceRepository.upsertAuto({
      loan_id: unrelated, year: 2024, month: 2, remaining_balance: 50, rate: 0
    });
    await loanPaymentRepository.create({ loan_id: selected, amount: 1.125, payment_date: '2024-01-15' });
    await loanPaymentRepository.create({ loan_id: selected, amount: 2.25, payment_date: '2024-02-15' });
    await loanPaymentRepository.create({ loan_id: selected, amount: 100, payment_date: '2024-03-15' });
    await loanPaymentRepository.create({ loan_id: unrelated, amount: 500, payment_date: '2024-02-15' });

    const snapshots = await loanBalanceRepository.getAllSnapshotsWithLoanStatus({
      loanIds: [selected], throughYear: 2024, throughMonth: 2
    });
    const payments = await loanPaymentRepository.getMonthlyTotalsByLoanForBalance({
      loanIds: [selected], throughYear: 2024, throughMonth: 2
    });

    expect(snapshots.map(({ loan_id, year, month }) => [loan_id, year, month]))
      .toEqual([[selected, 2023, 12], [selected, 2024, 2]]);
    expect(payments.map(({ loan_id, year, month, total }) => [loan_id, year, month, total]))
      .toEqual([[selected, 2024, 1, '1.125'], [selected, 2024, 2, '2.25']]);
  });

  test('uses a manual mortgage anchor before the loan start for reconstructed history', async () => {
    const id = await createMortgage('Synthetic pre-start anchor', 200, '2024-03-01');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 2, remaining_balance: 100.005, rate: 0
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.2500000000000001, payment_date: '2024-03-01'
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, '2024-03-01');

    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(id, 2024, 3);
    expect(Number(timeline.get(2024 * 12 + 2))).toBeCloseTo(99.755, 10);
    const snapshotHistory = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;
    expect(snapshotHistory.find(row => row.year === 2024 && row.month === 3).remaining_balance).toBe(99.75);
    const paymentHistory = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
    expect(paymentHistory[0].runningBalance).toBe(99.75);
  });

  test('monthly mortgage summaries exclude payments after the selected month', async () => {
    const id = await createMortgage('Synthetic historical mortgage summary', 100);
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: '2024-02-01' });
    await loanPaymentRepository.create({ loan_id: id, amount: 20, payment_date: '2024-03-01' });

    const summary = (await request(app).get('/api/expenses/summary?year=2024&month=2').expect(200)).body;
    expect(summary.loans.find(row => row.id === id).currentBalance).toBe(90);
  });

  test('monthly loan summaries show the balance at the end of each month, not today', async () => {
    const anchored = await createLoan('Synthetic month-end loan with a snapshot', 1000);
    await loanBalanceRepository.create({
      loan_id: anchored, year: 2024, month: 3, remaining_balance: 900, rate: 5
    });
    const unanchored = await createLoan('Synthetic month-end loan without a snapshot', 900);
    for (const id of [anchored, unanchored]) {
      for (const date of ['2024-04-15', '2024-05-15', '2024-06-15']) {
        await loanPaymentRepository.create({ loan_id: id, amount: 100, payment_date: date });
      }
    }

    for (const [month, expected] of [[3, 900], [4, 800], [5, 700], [6, 600]]) {
      const summary = (await request(app)
        .get(`/api/expenses/summary?year=2024&month=${month}`).expect(200)).body;
      const balanceOf = id => summary.loans.find(row => row.id === id).currentBalance;
      expect([month, balanceOf(anchored), balanceOf(unanchored)]).toEqual([month, expected, expected]);
    }
  });
  test('monthly mortgage summaries do not project outside recorded months', async () => {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const beforeAnchor = await createMortgage(
      'Synthetic summary before anchor', 100, '2020-01-01', 12
    );
    await loanBalanceRepository.create({
      loan_id: beforeAnchor, year: 2024, month: 2, remaining_balance: 100, rate: 12
    });

    const nextMonth = new Date(currentYear, now.getMonth() + 1, 1);
    const future = await createMortgage(
      'Synthetic future mortgage summary',
      100,
      `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`,
      12
    );
    await loanBalanceRepository.create({
      loan_id: future, year: currentYear, month: currentMonth, remaining_balance: 100, rate: 12
    });

    const pastSummary = (await request(app)
      .get('/api/expenses/summary?year=2024&month=1').expect(200)).body;
    const futureSummary = (await request(app)
      .get(`/api/expenses/summary?year=${nextMonth.getFullYear()}&month=${nextMonth.getMonth() + 1}`)
      .expect(200)).body;
    expect(pastSummary.loans.find(row => row.id === beforeAnchor).currentBalance).toBe(100);
    expect(futureSummary.loans.find(row => row.id === future).currentBalance).toBe(100);
  });

  test('future mortgage summaries carry the exact last known balance without interest projection', async () => {
    const start = monthAtOffset(-2);
    const current = monthAtOffset(0);
    const future = monthAtOffset(1);
    const id = await createMortgage(
      'Synthetic exact future mortgage summary', 100, start.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: start.year,
      month: start.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanPaymentRepository.create({
      loan_id: id, amount: 0.2450000000000001, payment_date: current.date
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, current.date);
    const recordedFuture = await createMortgage(
      'Synthetic recorded future mortgage summary', 100, current.date, 12, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: recordedFuture,
      year: future.year,
      month: future.month,
      remaining_balance: 80,
      rate: 12,
      source: 'manual'
    });

    const currentSummary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`).expect(200)).body;
    const futureSummary = (await request(app)
      .get(`/api/expenses/summary?year=${future.year}&month=${future.month}`).expect(200)).body;

    expect(currentSummary.loans.find(loan => loan.id === id).currentBalance).toBe(99.75);
    expect(futureSummary.loans.find(loan => loan.id === id).currentBalance).toBe(99.75);
    expect(futureSummary.loans.find(loan => loan.id === recordedFuture).currentBalance).toBe(80);
  });

  test('a valid future manual anchor is not blocked by an invalid earlier calculation anchor', async () => {
    const current = monthAtOffset(0);
    const future = monthAtOffset(1);
    const id = await createMortgage(
      'Synthetic future anchor after invalid history', 200, current.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: future.year,
      month: future.month,
      remaining_balance: 80,
      rate: 0,
      source: 'manual'
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${future.year}&month=${future.month}`)
      .expect(200)).body;

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(80);
  });

  test('an invalid generated snapshot before the loan start does not invalidate its opening balance', async () => {
    const previous = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic pre-start invalid generated snapshot', 100, current.date, 0, 'variable'
    );
    await loanBalanceRepository.upsertAuto({
      loan_id: id,
      year: previous.year,
      month: previous.month,
      remaining_balance: Infinity,
      rate: 0
    });

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`)
      .expect(200)).body;

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(100);
  });

  test('future summary display rates do not affect the balance calculation through the current month', async () => {
    const previous = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const future = monthAtOffset(1);
    const id = await createMortgage(
      'Synthetic future displayed rate', 100, previous.date, 0, 'variable'
    );
    await loanBalanceRepository.create({
      loan_id: id,
      year: previous.year,
      month: previous.month,
      remaining_balance: 100,
      rate: 0,
      source: 'manual'
    });
    await loanBalanceRepository.create({
      loan_id: id,
      year: future.year,
      month: future.month,
      remaining_balance: 100,
      rate: 12,
      source: 'auto'
    });

    const futureSummary = (await request(app)
      .get(`/api/expenses/summary?year=${future.year}&month=${future.month}`)
      .expect(200)).body;
    const mortgage = futureSummary.loans.find(loan => loan.id === id);

    expect(mortgage.currentRate).toBe(12);
    expect(mortgage.currentBalance).toBe(100);
  });

  test('rounds current equity from the exact mortgage balance', async () => {
    const id = await createMortgage('Synthetic equity rounding', 200);
    const now = new Date();
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 200 });
    await loanBalanceRepository.create({
      loan_id: id,
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      remaining_balance: 199.995,
      rate: 0
    });

    const equity = (await request(app).get(`/api/loans/${id}/equity-history`).expect(200)).body;
    expect(equity.currentBalance).toBe(200);
    expect(equity.currentEquity.equityAmount).toBe(0.01);
  });

  test('unavailable mortgage balances do not fabricate equity or fail a property-value update', async () => {
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic unavailable mortgage equity', 100, current.date, 0, 'variable'
    );
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 200 });
    await loanBalanceRepository.create({
      loan_id: id,
      year: current.year,
      month: current.month,
      remaining_balance: Infinity,
      rate: 0,
      source: 'manual'
    });

    const history = (await request(app)
      .get(`/api/loans/${id}/equity-history`).expect(200)).body;
    expect(history.currentBalance).toBeNull();
    expect(history.currentEquity).toBeNull();
    expect(history.history.at(-1)).toMatchObject({ equityAmount: null, equityPercentage: null });

    const updated = await request(app)
      .put(`/api/loans/${id}/property-value`)
      .send({ estimated_property_value: 250 })
      .expect(200);
    expect(updated.body.estimated_property_value).toBe(250);
    expect(updated.body.equity).toBeNull();
  });

  test('pre-start legacy payments produce the same mortgage balance and equity on every surface', async () => {
    const start = monthAtOffset(0);
    const prior = monthAtOffset(-1);
    const current = monthAtOffset(0);
    const id = await createMortgage(
      'Synthetic pre-start legacy payment', 100, start.date, 0, 'variable'
    );
    await loanRepository.updateMortgageFields(id, { estimated_property_value: 150 });
    await loanPaymentRepository.create({
      loan_id: id, amount: 10.125, payment_date: prior.date
    });
    await balanceCalculationService.recomputeMortgageSnapshots(id, prior.date);

    const summary = (await request(app)
      .get(`/api/expenses/summary?year=${current.year}&month=${current.month}`).expect(200)).body;
    const listedLoan = (await request(app).get('/api/loans').expect(200)).body
      .find(loan => loan.id === id);
    const detail = (await request(app)
      .get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    const equity = (await request(app)
      .get(`/api/loans/${id}/equity-history`).expect(200)).body;
    const timeline = await balanceCalculationService.getMortgageBalanceTimeline(
      id, current.year, current.month
    );

    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(89.88);
    expect(listedLoan.currentBalance).toBe(89.88);
    expect(detail.currentBalance).toBe(89.88);
    expect(listedLoan.currentEquity).toMatchObject({ equityAmount: 60.13 });
    expect(summary.loans.find(loan => loan.id === id).currentEquity)
      .toMatchObject({ equityAmount: 60.13 });
    expect(equity).toMatchObject({
      currentBalance: 89.88,
      currentEquity: expect.objectContaining({ equityAmount: 60.13 })
    });
    expect(timeline.get(current.year * 12 + current.month - 1)).toBe('89.875');
  });

  test('allocates mortgage interest using its exact inferred amount before rounding', async () => {
    const id = await createMortgage('Synthetic exact mortgage interest');
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100, rate: 0
    });
    await loanPaymentRepository.create({ loan_id: id, amount: 199.755, payment_date: '2024-02-01' });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 2, remaining_balance: 0.2499999999999999, rate: 0
    });

    const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
    expect(history[0]).toMatchObject({ interestAccrued: 100, principalPaid: 99.75, runningBalance: 0.25 });
  });

  test('migration rounds derived payment amounts and skips sub-cent differences', () => {
    const result = migrationService.calculatePaymentsFromBalances([
      { id: 1, year: 2024, month: 1, remaining_balance: 100 },
      { id: 2, year: 2024, month: 2, remaining_balance: 89.874 },
      { id: 3, year: 2024, month: 3, remaining_balance: 89.87 }
    ]);

    expect(result.payments.map(payment => payment.paymentAmount)).toEqual([10.13]);
    expect(result.payments[0].previousBalance).toBe(100);
    expect(result.payments[0].currentBalance).toBe(89.874);

    const halfCentDifference = migrationService.calculatePaymentsFromBalances([
      { id: 1, year: 2024, month: 1, remaining_balance: 100 },
      { id: 2, year: 2024, month: 2, remaining_balance: 99.995 }
    ]);
    expect(halfCentDifference.payments[0].paymentAmount).toBe(0.01);

    const preciseDifference = migrationService.calculatePaymentsFromBalances([
      { id: 1, year: 2024, month: 1, remaining_balance: 100.005 },
      { id: 2, year: 2024, month: 2, remaining_balance: 0.2500000000000001 }
    ]);
    expect(preciseDifference.payments[0].paymentAmount).toBe(99.75);
  });

  test('migration notes use rounded balances rather than stored fractional precision', async () => {
    const id = await createLoan('Synthetic migration note', 100);
    const first = await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 1, remaining_balance: 100.005, rate: 0
    });
    await loanBalanceRepository.create({
      loan_id: id, year: 2024, month: 2, remaining_balance: 89.874, rate: 0
    });

    const migrated = await migrationService.migrateBalanceEntries(id);
    const payment = await loanPaymentRepository.findById(migrated.converted[0].paymentId);
    expect(migrated.converted[0].balanceEntryId).not.toBe(first.id);
    expect(payment.notes).toBe('Migrated from balance entry (100.01 → 89.87)');
  });

  async function readBalances(id, { year, month } = monthAtOffset(0)) {
    const summary = (await request(app).get(`/api/expenses/summary?year=${year}&month=${month}`).expect(200)).body;
    const list = (await request(app).get('/api/loans').expect(200)).body;
    const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    return {
      summary: summary.loans.find(loan => loan.id === id).currentBalance,
      list: list.find(loan => loan.id === id).currentBalance,
      detail: detail.currentBalance
    };
  }

  test.each(['2024-02-30', 'bad-date'])('a payment stored with the date %s counts in every balance', async (date) => {
    const id = await createLoan('Synthetic impossible payment date', 100);
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: date });

    expect(await readBalances(id, { year: 2024, month: 2 })).toEqual({ summary: 90, list: 90, detail: 90 });
    expect(await readBalances(id)).toEqual({ summary: 90, list: 90, detail: 90 });
  });

  test('a payment dated 30 February does not count in January', async () => {
    const id = await createLoan('Synthetic impossible later date', 100);
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: '2024-02-30' });

    expect((await readBalances(id, { year: 2024, month: 1 })).summary).toBe(100);
  });

  test.each(['2024-03-15Z', '2024-03-31 12:00', '2024-03-5', '2024-03'])(
    'a payment stored with the date %s counts from its own month', async (date) => {
      const id = await createLoan('Synthetic loosely formatted payment date', 100);
      await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: date });

      expect((await readBalances(id, { year: 2024, month: 2 })).summary).toBe(100);
      expect(await readBalances(id, { year: 2024, month: 3 })).toEqual({ summary: 90, list: 90, detail: 90 });
    }
  );

  async function storeSnapshot(id, offset, { source, rate, balance = 100 }) {
    const { year, month } = monthAtOffset(offset);
    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      `INSERT INTO loan_balances
        (loan_id, year, month, remaining_balance, rate, source, exact_remaining_balance)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, year, month, balance, rate, source, source === 'auto' ? String(balance) : null],
      err => err ? reject(err) : resolve()
    ));
  }

  test.each([
    ['an auto snapshot', [[-1, { source: 'auto', rate: 'bad rate' }]]],
    ['a manual snapshot from last month', [[-1, { source: 'manual', rate: 'bad rate' }]]],
    ['an auto snapshot with later exact snapshots', [
      [-2, { source: 'auto', rate: 'bad rate' }], [-1, { source: 'auto', rate: 0 }], [0, { source: 'auto', rate: 0 }]
    ]]
  ])('a mortgage rate that is not a number in %s hides only that balance', async (_label, snapshots) => {
    const id = await createMortgage('Synthetic unusable rate', 100, monthAtOffset(-3).date);
    const otherId = await createLoan('Synthetic unaffected loan', 50);
    for (const [offset, snapshot] of snapshots) await storeSnapshot(id, offset, snapshot);
    await loanPaymentRepository.create({ loan_id: id, amount: 10, payment_date: monthAtOffset(0).date });

    expect(await readBalances(id)).toEqual({ summary: null, list: null, detail: null });
    expect(await readBalances(otherId)).toEqual({ summary: 50, list: 50, detail: 50 });
    const history = (await request(app).get(`/api/loans/${id}/payment-balance-history`).expect(200)).body;
    expect(history[0]).toMatchObject({ payment: 10, runningBalance: null, interestAccrued: null });
    await request(app).get(`/api/loans/${id}/insights`).expect(200);
  });

  test('a fixed mortgage rate that is not a number leaves the balance unavailable until a manual one', async () => {
    const id = await createMortgage('Synthetic unusable fixed rate', 100, monthAtOffset(-2).date);
    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      "UPDATE loans SET fixed_interest_rate = 'bad rate' WHERE id = ?", [id], err => err ? reject(err) : resolve()
    ));
    expect(await readBalances(id)).toEqual({ summary: null, list: null, detail: null });

    await storeSnapshot(id, -1, { source: 'manual', rate: 0, balance: 80 });
    expect(await readBalances(id)).toEqual({ summary: 80, list: 80, detail: 80 });
  });

  test('every payment with an unreadable date counts in an interest-bearing mortgage', async () => {
    const id = await createMortgage('Synthetic unreadable payment dates', 1000, monthAtOffset(0).date);
    await setVariableRate(id);
    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      'UPDATE loans SET fixed_interest_rate = 12 WHERE id = ?', [id], err => err ? reject(err) : resolve()
    ));
    await loanPaymentRepository.create({ loan_id: id, amount: 100, payment_date: 'bad-date' });
    await loanPaymentRepository.create({ loan_id: id, amount: 50, payment_date: 'abc' });

    expect(await readBalances(id)).toEqual({ summary: 858.5, list: 858.5, detail: 858.5 });
  });

  async function setVariableRate(id) {
    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      "UPDATE loans SET rate_type = 'variable' WHERE id = ?", [id], err => err ? reject(err) : resolve()
    ));
  }

  test('a manual rate that is not a number does not matter once the next month records its own', async () => {
    const id = await createMortgage('Synthetic replaced manual rate', 1000, monthAtOffset(-1).date);
    await setVariableRate(id);
    await storeSnapshot(id, -1, { source: 'manual', rate: 'bad rate', balance: 1000 });
    await storeSnapshot(id, 0, { source: 'auto', rate: 12, balance: 1010 });
    expect(await readBalances(id)).toEqual({ summary: 1010, list: 1010, detail: 1010 });

    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      'UPDATE loan_balances SET exact_remaining_balance = NULL WHERE loan_id = ?', [id],
      err => err ? reject(err) : resolve()
    ));
    expect(await readBalances(id)).toEqual({ summary: 1010, list: 1010, detail: 1010 });
  });

  test('a rate from before the start month is used there, so one that is not a number hides the balance', async () => {
    const id = await createMortgage('Synthetic unusable opening rate', 1000, monthAtOffset(0).date);
    await setVariableRate(id);
    await storeSnapshot(id, -1, { source: 'auto', rate: 'bad rate', balance: 1000 });
    expect(await readBalances(id)).toEqual({ summary: null, list: null, detail: null });

    await storeSnapshot(id, 0, { source: 'auto', rate: 12, balance: 1010 });
    expect(await readBalances(id)).toEqual({ summary: 1010, list: 1010, detail: 1010 });
  });

  test('a start-month rate that is not a number does not matter before the mortgage starts', async () => {
    const { year, month, date } = monthAtOffset(1);
    const id = await createMortgage('Synthetic future mortgage', 1000, date);
    await setVariableRate(id);
    const db = await getDatabase();
    await new Promise((resolve, reject) => db.run(
      'UPDATE loans SET fixed_interest_rate = 12 WHERE id = ?', [id], err => err ? reject(err) : resolve()
    ));
    await storeSnapshot(id, 1, { source: 'auto', rate: 'bad rate', balance: 1000 });

    const detail = (await request(app).get(`/api/loans/${id}/calculated-balance`).expect(200)).body;
    const summary = (await request(app).get(`/api/expenses/summary?year=${year}&month=${month}`).expect(200)).body;
    expect(detail.currentBalance).toBe(1000);
    expect(summary.loans.find(loan => loan.id === id).currentBalance).toBe(1000);
  });

  test('a manual mortgage balance stays usable when a rate stored for its month or earlier is not a number', async () => {
    const id = await createMortgage('Synthetic usable manual balance', 100, monthAtOffset(-3).date);
    await storeSnapshot(id, -1, { source: 'auto', rate: 'bad rate' });
    await storeSnapshot(id, 0, { source: 'manual', rate: 'bad rate', balance: 80 });

    expect(await readBalances(id)).toEqual({ summary: 80, list: 80, detail: 80 });
  });

  test('a blank stored balance is unavailable and can be replaced by zero', async () => {
    const id = await createLoan('Synthetic blank balance', 100);
    await storeSnapshot(id, 0, { source: 'manual', rate: 0, balance: '' });
    const { year, month } = monthAtOffset(0);

    const history = (await request(app).get(`/api/loan-balances/${id}`).expect(200)).body;
    expect(history).toEqual([
      expect.objectContaining({ id: expect.any(Number), remaining_balance: null, hasNonFiniteBalance: true })
    ]);

    await request(app).post('/api/loan-balances')
      .send({ loan_id: id, year, month, remaining_balance: 0, rate: 0 }).expect(201);
    const stored = await loanBalanceRepository.findByLoanAndMonth(id, year, month);
    expect(stored.remaining_balance).toBe(0);
  });

  test('a balance override may only have two decimals, and only mortgages use it', async () => {
    const loanId = await createLoan('Synthetic ignored override', 100);
    const mortgageId = await createMortgage('Synthetic checked override');
    const payment = { amount: 10, payment_date: monthAtOffset(0).date, balanceOverride: 80.125 };

    const created = await request(app).post(`/api/loans/${loanId}/loan-payments`).send(payment).expect(201);
    await request(app).put(`/api/loans/${loanId}/loan-payments/${created.body.id}`).send(payment).expect(200);
    expect((await readBalances(loanId)).detail).toBe(90);
    await request(app).post(`/api/loans/${mortgageId}/loan-payments`).send(payment).expect(400);
  });
});
