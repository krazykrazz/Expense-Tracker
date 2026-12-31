/**
 * Credit card payment routes through the real app (server.js): statuses, bodies and what a recorded or deleted
 * payment sets off, including what an unexpected failure answers. Also the statuses the bank import callers of the
 * payment service get from its errors.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'payment-routes-'));
process.env.SKIP_TEST_DB = 'true';
process.env.CONFIG_DIR = sandbox;
jest.resetModules();

const supertest = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const sseService = require('./services/sseService');
const paymentService = require('./services/creditCardPaymentService');
const plaidCardPaymentService = require('./services/plaidCardPaymentService');
const paymentRepository = require('./repositories/creditCardPaymentRepository');
const paymentMethodRepository = require('./repositories/paymentMethodRepository');
const activityLogRepository = require('./repositories/activityLogRepository');
const { getTabId } = require('./utils/requestContext');
const { initializeDatabase, getDatabase, closeDatabase } = require('./database/db');
const { sqlHelpers, insertItem } = require('./test/plaidFixtures');

const PAYMENT = { amount: 125.5, payment_date: '2025-06-14', notes: '  June  ' };
const RANGE = 'startDate=2025-06-01&endDate=2025-06-30';

const base = (paymentMethodId) => `/api/payment-methods/${paymentMethodId}/payments`;
const get = (url) => supertest(app).get(url);
const record = (paymentMethodId, body = PAYMENT) =>
  supertest(app).post(base(paymentMethodId)).set('X-Tab-ID', 'tab-1').send(body);
const remove = (paymentMethodId, paymentId) => supertest(app).delete(`${base(paymentMethodId)}/${paymentId}`);

const refused = (error) => ({ success: false, error });
const expectResponse = (res, status, body) => expect([res.status, res.body]).toEqual([status, body]);
const failed = (action) => refused(`Internal server error while ${action}`);
/** An unexpected failure the route must not repeat, or take for a refusal by the words in its text. */
const boom = () => new Error('SQLITE_ERROR: table not found; a value is required and must be in another format');

const all = async (sql) => {
  const db = await getDatabase();
  return new Promise((resolve, reject) => db.all(sql, (err, rows) => (err ? reject(err) : resolve(rows))));
};
const paymentCount = async () => (await all('SELECT COUNT(*) AS n FROM credit_card_payments'))[0].n;
const activity = () => all(
  'SELECT event_type, entity_type, entity_id, user_action, metadata FROM activity_logs ORDER BY id'
).then((rows) => rows.map((row) => ({ ...row, metadata: JSON.parse(row.metadata) })));

let card;
let otherCard;
let cash;
let broadcast;
let autoLinkTabs;

const create = async (paymentMethodId = card.id, amount = 40, date = '2025-06-10') =>
  (await paymentRepository.create({ payment_method_id: paymentMethodId, amount, payment_date: date })).id;

beforeAll(async () => {
  await initializeDatabase();
  await authService.initializeDefaultUser();
  const creditCard = { type: 'credit_card', credit_limit: 1000, current_balance: 0, payment_due_day: 15, billing_cycle_day: 20 };
  card = await paymentMethodRepository.create({ ...creditCard, display_name: 'Route Card', full_name: 'Route Card' });
  otherCard = await paymentMethodRepository.create({ ...creditCard, display_name: 'Other Card', full_name: 'Other Card' });
  cash = await paymentMethodRepository.create({ type: 'cash', display_name: 'Route Cash' });
});

beforeEach(async () => {
  await all('DELETE FROM credit_card_payments');
  await all('DELETE FROM activity_logs');
  broadcast = jest.spyOn(sseService, 'broadcast').mockImplementation(() => {});
  autoLinkTabs = [];
  jest.spyOn(plaidCardPaymentService, 'autoLink').mockImplementation(async () => {
    autoLinkTabs.push(getTabId());
    return [];
  });
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  await closeDatabase();
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe('POST /api/payment-methods/:id/payments', () => {
  it('saves the payment, links bank rows outside the tab and logs both events', async () => {
    const res = await record(card.id);

    const id = expect.any(Number);
    expectResponse(res, 201, {
      success: true,
      payment: { id, payment_method_id: card.id, amount: 125.5, payment_date: '2025-06-14', notes: 'June' }
    });
    expect(autoLinkTabs).toEqual([null]);
    expect(await activity()).toEqual([
      {
        event_type: 'credit_card_payment_added',
        entity_type: 'credit_card_payment',
        entity_id: res.body.payment.id,
        user_action: 'Added credit card payment of $125.50 to Route Card',
        metadata: { paymentMethodId: card.id, amount: 125.5, payment_date: '2025-06-14', cardName: 'Route Card' }
      },
      {
        event_type: 'credit_card_payment_recorded',
        entity_type: 'credit_card_payment',
        entity_id: res.body.payment.id,
        user_action: 'Recorded payment of $125.50 on Route Card (2025-06-14)',
        metadata: { paymentMethodName: 'Route Card', amount: 125.5, paymentDate: '2025-06-14' }
      }
    ]);
    expect(broadcast.mock.calls).toEqual([['credit_card_payment', 'tab-1'], ['credit_card_payment', 'tab-1']]);
  });

  it('answers 201 for a saved payment when the activity log cannot be written', async () => {
    jest.spyOn(activityLogRepository, 'insert').mockRejectedValue(boom());

    const res = await record(card.id);

    expect(res.status).toBe(201);
    expect(await paymentCount()).toBe(1);
  });

  it.each([
    ['an ID that is not a number', () => 'abc', PAYMENT, 400, 'Invalid payment method ID'],
    ['payment method 0', () => 0, PAYMENT, 400, 'Payment method ID is required'],
    ['an unknown payment method', () => 999999, PAYMENT, 404, 'Payment method not found'],
    ['a payment method that is not a card', () => cash.id, PAYMENT, 400,
      'Payments can only be recorded for credit card payment methods'],
    ['a negative ID', () => -1, PAYMENT, 404, 'Payment method not found'],
    ['no amount', () => card.id, { payment_date: '2025-06-14' }, 400, 'Payment amount is required'],
    ['an amount of zero', () => card.id, { ...PAYMENT, amount: 0 }, 400, 'Payment amount must be greater than zero'],
    ['an amount sent as text', () => card.id, { ...PAYMENT, amount: '5' }, 400,
      'Payment amount must be greater than zero'],
    ['no date', () => card.id, { amount: 5 }, 400, 'Payment date is required'],
    ['a date in another format', () => card.id, { ...PAYMENT, payment_date: '14/06/2025' }, 400,
      'Payment date must be in YYYY-MM-DD format'],
    ['a date that does not exist', () => card.id, { ...PAYMENT, payment_date: '2025-02-30' }, 400,
      'Payment date must be a valid date'],
    ['notes that are not text', () => card.id, { ...PAYMENT, notes: 5 }, 400, 'Notes must be text'],
    ['notes over 500 characters', () => card.id, { ...PAYMENT, notes: 'n'.repeat(501) }, 400,
      'Notes must not exceed 500 characters'],
    ['several invalid fields', () => card.id, { amount: -1, notes: 'n'.repeat(501) }, 400,
      'Payment amount must be greater than zero; Payment date is required; Notes must not exceed 500 characters']
  ])('refuses %s', async (_case, id, body, status, error) => {
    expectResponse(await record(id(), body), status, refused(error));
    expect(await paymentCount()).toBe(0);
    expect(autoLinkTabs).toEqual([]);
  });

  it.each([['a valid ID', () => card.id], ['an ID that is not a number', () => 'abc']])(
    'answers 500 to a request without a body and %s',
    async (_case, id) => {
      expectResponse(await supertest(app).post(base(id())), 500, failed('recording payment'));
    }
  );

  it('answers 404 when the card is removed between the two lookups', async () => {
    jest.spyOn(paymentMethodRepository, 'findById').mockResolvedValueOnce(card).mockResolvedValueOnce(null);

    expectResponse(await record(card.id), 404, refused('Payment method not found'));
  });

  it('answers 400 when the card stops being a card between the two lookups', async () => {
    jest.spyOn(paymentMethodRepository, 'findById').mockResolvedValueOnce(card).mockResolvedValueOnce(cash);

    expectResponse(await record(card.id), 400,
      refused('Payments can only be recorded for credit card payment methods'));
  });

  it('answers 500 without the cause when saving fails', async () => {
    jest.spyOn(paymentService, 'recordPayment').mockRejectedValue(boom());

    expectResponse(await record(card.id), 500, failed('recording payment'));
  });
});

describe('GET /api/payment-methods/:id/payments', () => {
  it('returns every payment, newest first, without a total', async () => {
    const older = await create(card.id, 10, '2025-05-01');
    const newer = await create(card.id, 20, '2025-06-10');

    const res = await get(base(card.id));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, count: 2, total: null });
    expect(res.body.payments.map((payment) => payment.id)).toEqual([newer, older]);
  });

  it('returns the payments of a date range with their total', async () => {
    await create(card.id, 10, '2025-05-01');
    const inRange = await create(card.id, 20, '2025-06-10');

    const res = await get(`${base(card.id)}?${RANGE}`);

    expect(res.body).toMatchObject({ success: true, count: 1, total: 20 });
    expect(res.body.payments.map((payment) => payment.id)).toEqual([inRange]);
  });

  it('ignores a range with only one end', async () => {
    await create(card.id, 10, '2025-05-01');

    expect((await get(`${base(card.id)}?startDate=2025-06-01`)).body).toMatchObject({ count: 1, total: null });
  });

  it.each([
    ['an ID that is not a number', () => base('abc'), 400, 'Invalid payment method ID'],
    ['payment method 0', () => base(0), 400, 'Payment method ID is required'],
    ['an unknown payment method', () => base(999999), 404, 'Payment method not found'],
    ['a payment method that is not a card', () => base(cash.id), 400,
      'Payment history is only available for credit card payment methods'],
    ['a date in another format', () => `${base(card.id)}?startDate=June&endDate=2025-06-30`, 400,
      'Dates must be in YYYY-MM-DD format'],
    ['a repeated date', () => `${base(card.id)}?${RANGE}&startDate=2025-06-02`, 400, 'Dates must be in YYYY-MM-DD format']
  ])('refuses %s', async (_case, url, status, error) => {
    expectResponse(await get(url()), status, refused(error));
  });

  it.each([
    ['the history', ''],
    ['a date range', `?${RANGE}`]
  ])('answers 404 when the card is removed while %s is read', async (_case, query) => {
    jest.spyOn(paymentMethodRepository, 'findById').mockResolvedValueOnce(card).mockResolvedValueOnce(null);

    expectResponse(await get(`${base(card.id)}${query}`), 404, refused('Payment method not found'));
  });

  it('answers 500 when the card stops being a card while the history is read', async () => {
    jest.spyOn(paymentMethodRepository, 'findById').mockResolvedValueOnce(card).mockResolvedValueOnce(cash);

    expectResponse(await get(base(card.id)), 500, failed('retrieving payments'));
  });

  it('answers 500 without the cause when reading fails', async () => {
    jest.spyOn(paymentRepository, 'findByPaymentMethodId').mockRejectedValue(boom());

    expectResponse(await get(base(card.id)), 500, failed('retrieving payments'));
  });
});

describe('GET /api/payment-methods/:id/payments/total', () => {
  const total = (paymentMethodId, query = RANGE) => get(`${base(paymentMethodId)}/total?${query}`);

  it('returns the total of the range', async () => {
    await create(card.id, 10, '2025-05-01');
    await create(card.id, 20, '2025-06-10');

    expectResponse(await total(card.id), 200,
      { success: true, total: 20, startDate: '2025-06-01', endDate: '2025-06-30' });
  });

  it.each([
    ['an ID that is not a number', () => 'abc', '', 400, 'Invalid payment method ID'],
    ['missing dates, before the card is looked up', () => 999999, '', 400, 'Start date and end date are required'],
    ['one missing date', () => card.id, 'startDate=2025-06-01', 400, 'Start date and end date are required'],
    ['payment method 0', () => 0, RANGE, 400, 'Payment method ID is required'],
    ['an unknown payment method', () => 999999, RANGE, 404, 'Payment method not found'],
    ['a payment method that is not a card', () => cash.id, RANGE, 400,
      'Payment totals are only available for credit card payment methods'],
    ['a date in another format', () => card.id, 'startDate=June&endDate=2025-06-30', 400,
      'Dates must be in YYYY-MM-DD format']
  ])('refuses %s', async (_case, id, query, status, error) => {
    expectResponse(await total(id(), query), status, refused(error));
  });

  it('answers 404 when the card is removed while the total is calculated', async () => {
    jest.spyOn(paymentMethodRepository, 'findById').mockResolvedValueOnce(card).mockResolvedValueOnce(null);

    expectResponse(await total(card.id), 404, refused('Payment method not found'));
  });

  it('answers 500 without the cause when reading fails', async () => {
    jest.spyOn(paymentRepository, 'getTotalPayments').mockRejectedValue(boom());

    expectResponse(await total(card.id), 500, failed('calculating total payments'));
  });
});

describe('DELETE /api/payment-methods/:id/payments/:paymentId', () => {
  it('deletes the payment and logs it', async () => {
    const paymentId = await create();

    expectResponse(await remove(card.id, paymentId), 200, { success: true, message: 'Payment deleted successfully' });
    expect(await paymentCount()).toBe(0);
    expect((await activity()).map((event) => event.event_type)).toEqual(['credit_card_payment_deleted']);
    expect(broadcast.mock.calls).toEqual([['credit_card_payment', null]]);
  });

  it.each([
    ['a payment method ID that is not a number', () => 'abc', () => 1, 400, 'Invalid payment method ID'],
    ['a payment ID that is not a number', () => card.id, () => 'abc', 400, 'Invalid payment ID'],
    ['an unknown payment method', () => 999999, () => 1, 404, 'Payment method not found'],
    ['a payment method that is not a card', () => cash.id, () => 1, 400,
      'Payments can only be deleted for credit card payment methods'],
    ['an unknown payment', () => card.id, () => 999999, 404, 'Payment record not found'],
    ['a payment of another card', () => otherCard.id, (id) => id, 404,
      'Payment record not found for this payment method']
  ])('refuses %s', async (_case, methodId, paymentId, status, error) => {
    const existing = await create();

    expectResponse(await remove(methodId(), paymentId(existing)), status, refused(error));
    expect(await paymentCount()).toBe(1);
  });

  // Unlike the other routes, which answer 400 for ID 0
  it.each([['payment method 0', () => 0, 1], ['payment 0', () => card.id, 0]])(
    'answers 500 for %s',
    async (_case, methodId, paymentId) => {
      expectResponse(await remove(methodId(), paymentId), 500, failed('deleting payment'));
    }
  );

  it('answers 404 when the payment disappears before it is deleted', async () => {
    const paymentId = await create();
    jest.spyOn(paymentService, 'deletePayment').mockResolvedValue(false);

    expectResponse(await remove(card.id, paymentId), 404, refused('Payment record not found'));
  });

  it('answers 500 without the cause when deleting fails', async () => {
    const paymentId = await create();
    jest.spyOn(paymentService, 'deletePayment').mockRejectedValue(boom());

    expectResponse(await remove(card.id, paymentId), 500, failed('deleting payment'));
  });
});

// The bank import records through the same service and answers with the status its error carries
describe('payment service errors seen by the bank import', () => {
  let creditRowId;
  let expenseId;

  beforeAll(async () => {
    const db = await getDatabase();
    const { run } = sqlHelpers(() => db);
    const itemId = await insertItem(run);
    const accountId = await run(
      "INSERT INTO plaid_accounts (plaid_item_id, account_id, name, type, payment_method_id) VALUES (?, 'acc', 'Card', 'credit', ?)",
      [itemId, card.id]
    );
    creditRowId = await run(
      "INSERT INTO plaid_transactions (transaction_id, plaid_account_id, amount, date, name) VALUES ('credit', ?, -10, '2025-06-14', 'Made up credit')",
      [accountId]
    );
    expenseId = await run(
      "INSERT INTO expenses (date, place, amount, type, week, method, payment_method_id) VALUES ('2025-06-10', 'Made Up Shop', 25, 'Other', 2, 'Credit Card', ?)",
      [card.id]
    );
  });

  const notACard = 'Payments can only be recorded for credit card payment methods';
  const recordCredit = () => supertest(app).post(`/api/plaid/inbox/${creditRowId}/card-payment`).send({});
  const refundExpense = () => supertest(app).post(`/api/plaid/inbox/${creditRowId}/reimbursement`)
    .send({ expenses: [{ expenseId, amount: 10 }] });
  // The card payment import looks the card up once before the payment service does; the refund doesn't
  const imports = [
    ['a card payment', recordCredit, () => [card]],
    ['a refund', refundExpense, () => []]
  ];
  const lookups = (results) => results.reduce(
    (spy, result) => spy.mockResolvedValueOnce(result),
    jest.spyOn(paymentMethodRepository, 'findById')
  );

  describe.each(imports)('recording %s', (_case, send, earlierLookups) => {
    it.each([
      ['the card is gone', () => null, 404, 'Payment method not found'],
      ['the payment method is not a card', () => cash, 400, notACard]
    ])('answers for itself when %s', async (_reason, found, status, error) => {
      lookups([...earlierLookups(), found()]);

      const res = await send();

      expect([res.status, res.body.error]).toEqual([status, error]);
      expect(await paymentCount()).toBe(0);
    });
  });
});
