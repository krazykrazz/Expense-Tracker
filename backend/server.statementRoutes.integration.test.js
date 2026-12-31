/**
 * Credit card statement routes through the real app (server.js): statuses, bodies and download headers, including the
 * ones an unexpected failure gets.
 */

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { Readable } = require('stream');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'statement-routes-'));
process.env.SKIP_TEST_DB = 'true';
process.env.CONFIG_DIR = sandbox;
// Uploads are rate limited per client; each request below is a new client
process.env.TRUST_PROXY = '1';
jest.resetModules();

const supertest = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const fileValidation = require('./utils/fileValidation');
const paymentMethodRepository = require('./repositories/paymentMethodRepository');
const statementRepository = require('./repositories/creditCardStatementRepository');
const { getStatementsPath } = require('./config/paths');
const { initializeDatabase, closeDatabase } = require('./database/db');

const PDF = Buffer.from([
  '%PDF-1.4', '1 0 obj', '<< /Type /Catalog /Pages 2 0 R >>', 'endobj', '2 0 obj',
  '<< /Type /Pages /Kids [] /Count 0 >>', 'endobj', 'xref', '0 3', 'trailer', '<< /Size 3 /Root 1 0 R >>',
  'startxref', '0', '%%EOF'
].join('\n'));

const DATES = {
  statement_date: '2025-06-14',
  statement_period_start: '2025-05-15',
  statement_period_end: '2025-06-14'
};

let clients = 0;
const send = (method, url) => supertest(app)[method](url).set('X-Forwarded-For', `203.0.113.${++clients}`);
const base = (paymentMethodId) => `/api/payment-methods/${paymentMethodId}/statements`;

function upload(paymentMethodId, fields = DATES, content = PDF) {
  const request = send('post', base(paymentMethodId));
  Object.entries(fields).forEach(([name, value]) => request.field(name, value));
  return content ? request.attach('statement', content, 'june.pdf') : request;
}

const refused = (error) => ({ success: false, error });
const systemError = (code, message) => Object.assign(new Error(`${code}: ${message}`), { code });
const expectResponse = (res, status, body) => expect([res.status, res.body]).toEqual([status, body]);
const statementFiles = () => fs.readdirSync(getStatementsPath(), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile());

let card;
let otherCard;
let cash;

/** Runs against a listening server, for what supertest hides: the connection. */
async function withServer(run) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`, server);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const createStatement = async (filePath, paymentMethodId = card.id) => statementRepository.create({
  payment_method_id: paymentMethodId,
  statement_date: '2025-06-14',
  statement_period_start: '2025-05-15',
  statement_period_end: '2025-06-14',
  filename: path.basename(filePath),
  original_filename: 'june.pdf',
  file_path: filePath,
  file_size: PDF.length,
  mime_type: 'application/pdf'
});

let stored = 0;
const createStoredStatement = async () => {
  const relativePath = path.join(String(card.id), '2025', `stored-${++stored}.pdf`);
  fs.mkdirSync(path.dirname(path.join(getStatementsPath(), relativePath)), { recursive: true });
  fs.writeFileSync(path.join(getStatementsPath(), relativePath), PDF);
  return createStatement(relativePath);
};

beforeAll(async () => {
  await initializeDatabase();
  await authService.initializeDefaultUser();
  const creditCard = { type: 'credit_card', credit_limit: 1000, current_balance: 0, payment_due_day: 15, billing_cycle_day: 20 };
  card = await paymentMethodRepository.create({ ...creditCard, display_name: 'Route Card', full_name: 'Route Card' });
  otherCard = await paymentMethodRepository.create({ ...creditCard, display_name: 'Other Card', full_name: 'Other Card' });
  cash = await paymentMethodRepository.create({ type: 'cash', display_name: 'Route Cash' });
});

afterEach(() => jest.restoreAllMocks());

afterAll(async () => {
  await closeDatabase();
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe('POST /api/payment-methods/:id/statements', () => {
  it('stores the file and returns the statement', async () => {
    const res = await upload(card.id);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      success: true,
      statement: {
        id: expect.any(Number),
        paymentMethodId: card.id,
        statementDate: '2025-06-14',
        statementPeriodStart: '2025-05-15',
        statementPeriodEnd: '2025-06-14',
        filename: expect.stringMatching(/^statement_\d+_202506_\d+\.pdf$/),
        originalFilename: 'june.pdf',
        fileSize: PDF.length
      }
    });
  });

  it('accepts camelCase field names', async () => {
    const res = await upload(card.id, {
      statementDate: '2025-07-14', statementPeriodStart: '2025-06-15', statementPeriodEnd: '2025-07-14'
    });

    expect(res.status).toBe(201);
  });

  it.each([
    ['a payment method ID that is not a number', () => 'abc', DATES, PDF, 400, 'Invalid payment method ID'],
    ['no file', () => card.id, DATES, null, 400, 'Statement file is required'],
    ['no statement date', () => card.id, { statement_period_start: '2025-05-15' }, PDF, 400, 'Statement date is required'],
    ['no period end', () => card.id, { statement_date: '2025-06-14', statement_period_start: '2025-05-15' }, PDF, 400,
      'Statement period start and end dates are required'],
    ['payment method 0', () => 0, DATES, PDF, 400, 'Payment method ID is required'],
    ['an unknown payment method', () => 999999, DATES, PDF, 404, 'Payment method not found'],
    ['a payment method that is not a card', () => cash.id, DATES, PDF, 400,
      'Statements can only be uploaded for credit card payment methods'],
    ['a date in another format', () => card.id, { ...DATES, statement_date: '14/06/2025' }, PDF, 400,
      'Dates must be in YYYY-MM-DD format'],
    ['a file that is not a PDF', () => card.id, DATES, Buffer.from('plain text '.repeat(20)), 400,
      expect.stringMatching(/^File validation failed: /)]
  ])('refuses %s', async (_case, id, fields, content, status, error) => {
    expectResponse(await upload(id(), fields, content), status, refused(error));
  });

  it('refuses stored content that fails validation and removes the file', async () => {
    jest.spyOn(fileValidation, 'validateFileContent').mockResolvedValue({ isValid: false, errors: ['Truncated'] });
    const before = statementFiles().length;

    expectResponse(await upload(card.id), 400, refused('File content validation failed: Truncated'));
    expect(statementFiles()).toHaveLength(before);
  });

  it('answers 507 without the server path when the disk is full', async () => {
    jest.spyOn(fs.promises, 'writeFile')
      .mockRejectedValue(systemError('ENOSPC', `no space left on device, open '${getStatementsPath()}'`));

    expectResponse(await upload(card.id), 507, refused('Not enough storage space to save the statement'));
  });

  it.each([
    ['the file cannot be written', () => jest.spyOn(fs.promises, 'writeFile')
      .mockRejectedValue(systemError('EACCES', 'permission denied, open'))],
    ['the record cannot be saved', () => jest.spyOn(statementRepository, 'create')
      .mockRejectedValue(systemError('SQLITE_BUSY', 'database is locked'))],
    ['the card lookup fails', () => jest.spyOn(paymentMethodRepository, 'findById')
      .mockRejectedValue(systemError('SQLITE_CONSTRAINT', 'CHECK constraint failed'))]
  ])('answers a fixed 500 when %s', async (_case, breakIt) => {
    breakIt();

    expectResponse(await upload(card.id), 500, refused('Internal server error during statement upload'));
  });

  it.each([
    ['a card', () => card.id],
    ['a payment method ID that is not a number', () => 'abc']
  ])('answers a fixed 500 to a request without a body for %s', async (_name, id) => {
    expectResponse(await send('post', base(id())), 500, refused('Internal server error during statement upload'));
  });

  it('leaves a malformed multipart body to the central error handler', async () => {
    const res = await send('post', base(card.id))
      .set('Content-Type', 'multipart/form-data; boundary=x')
      .send('--x\r\nContent-Disposition: form-data; name="statement_date"\r\n\r\n2025');

    expectResponse(res, 500, { error: 'Internal server error' });
  });
});

describe('GET /api/payment-methods/:id/statements', () => {
  it('lists the statements of the card', async () => {
    const statement = await createStatement('other/listed.pdf', otherCard.id);

    const res = await send('get', base(otherCard.id));

    expectResponse(res, 200, {
      success: true,
      count: 1,
      statements: [{
        id: statement.id,
        paymentMethodId: otherCard.id,
        statementDate: '2025-06-14',
        statementPeriodStart: '2025-05-15',
        statementPeriodEnd: '2025-06-14',
        filename: 'listed.pdf',
        originalFilename: 'june.pdf',
        fileSize: PDF.length,
        createdAt: expect.any(String)
      }]
    });
  });

  it.each([
    ['a payment method ID that is not a number', () => 'abc', 400, 'Invalid payment method ID'],
    ['payment method 0', () => 0, 500, 'Internal server error while retrieving statements'],
    ['an unknown payment method', () => 999999, 404, 'Payment method not found'],
    ['a payment method that is not a card', () => cash.id, 400,
      'Statements are only available for credit card payment methods']
  ])('refuses %s', async (_case, id, status, error) => {
    expectResponse(await send('get', base(id())), status, refused(error));
  });

  it('answers a fixed 500 when the statements cannot be read', async () => {
    jest.spyOn(statementRepository, 'findByPaymentMethodId').mockRejectedValue(systemError('SQLITE_IOERR', 'disk I/O error'));

    expectResponse(await send('get', base(card.id)), 500, refused('Internal server error while retrieving statements'));
  });
});

describe('GET /api/payment-methods/:id/statements/:statementId', () => {
  const unexpected = refused('Internal server error while retrieving statement');

  it('streams the file with its download headers', async () => {
    const statement = await createStoredStatement();

    const res = await send('get', `${base(card.id)}/${statement.id}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(PDF);
    expect(res.headers).toMatchObject({
      'content-type': 'application/pdf',
      'content-disposition': 'inline; filename="june.pdf"',
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; object-src 'none';"
    });
  });

  it.each([
    ['a payment method ID that is not a number', () => 'abc/statements/1', 400, 'Invalid payment method ID'],
    ['a statement ID that is not a number', () => `${card.id}/statements/abc`, 400, 'Invalid statement ID'],
    ['an unknown payment method', () => '999999/statements/1', 404, 'Payment method not found'],
    ['a payment method that is not a card', () => `${cash.id}/statements/1`, 400,
      'Statements are only available for credit card payment methods'],
    ['an unknown statement', () => `${card.id}/statements/999999`, 404, 'Statement not found'],
    ['statement 0', () => `${card.id}/statements/0`, 500, 'Internal server error while retrieving statement']
  ])('refuses %s', async (_case, url, status, error) => {
    expectResponse(await send('get', `/api/payment-methods/${url()}`), status, refused(error));
  });

  it('refuses a statement of another card', async () => {
    const statement = await createStoredStatement();

    expectResponse(await send('get', `${base(otherCard.id)}/${statement.id}`), 404,
      refused('Statement not found for this payment method'));
  });

  it.each([
    ['is missing', 'missing/gone.pdf', 'Statement file not found. The file may have been moved or deleted.'],
    ['is stored outside the statement directory', '../../outside.pdf', 'Stored file not found']
  ])('answers 404 when the file %s', async (_case, filePath, error) => {
    const statement = await createStatement(filePath);

    expectResponse(await send('get', `${base(card.id)}/${statement.id}`), 404, refused(error));
  });

  it('answers 404 when the file disappears before it is streamed', async () => {
    const statement = await createStoredStatement();
    const exists = fs.existsSync;
    jest.spyOn(fs, 'existsSync').mockImplementation((target) => !String(target).endsWith('.pdf') && exists(target));

    expectResponse(await send('get', `${base(card.id)}/${statement.id}`), 404, refused('Statement file not found'));
  });

  it('answers 403 when the file may not be read', async () => {
    const statement = await createStoredStatement();
    jest.spyOn(fs.promises, 'stat').mockRejectedValue(systemError('EACCES', 'permission denied, stat'));

    expectResponse(await send('get', `${base(card.id)}/${statement.id}`), 403,
      refused('You do not have permission to access this statement'));
  });

  it('answers a fixed 500 when the file cannot be inspected', async () => {
    const statement = await createStoredStatement();
    jest.spyOn(fs.promises, 'stat').mockRejectedValue(systemError('EIO', 'i/o error, stat'));

    expectResponse(await send('get', `${base(card.id)}/${statement.id}`), 500, unexpected);
  });

  it('answers 500 when the stream fails before any byte is sent', async () => {
    const statement = await createStoredStatement();
    jest.spyOn(fs, 'createReadStream').mockImplementation(() => new Readable({
      read() {
        this.destroy(systemError('EIO', 'i/o error, read'));
      }
    }));

    const res = await send('get', `${base(card.id)}/${statement.id}`).buffer(true).parse((response, done) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => done(null, text));
    });

    expect(res.status).toBe(500);
    expect(JSON.parse(res.body)).toEqual(refused('Error reading statement file'));
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers).not.toHaveProperty('content-disposition');
    expect(res.headers).not.toHaveProperty('cache-control');
  });

  it('cuts the connection when reading fails part way', async () => {
    const statement = await createStoredStatement();
    let sent = false;
    jest.spyOn(fs, 'createReadStream').mockImplementation(() => new Readable({
      read() {
        if (sent) return;
        sent = true;
        this.push(PDF.subarray(0, 10));
        setImmediate(() => this.destroy(systemError('EIO', 'i/o error, read')));
      }
    }));

    await expect(send('get', `${base(card.id)}/${statement.id}`).timeout(5000))
      .rejects.toMatchObject({ message: expect.stringMatching(/aborted|socket hang up|ECONNRESET/) });
  });

  it('closes the file when the client leaves during a download', async () => {
    const statement = await createStoredStatement();
    let stream;
    jest.spyOn(fs, 'createReadStream').mockImplementation(() => {
      stream = new Readable({ read() {} });
      stream.push(PDF.subarray(0, 10));
      return stream;
    });

    await withServer(async (origin) => {
      const request = http.get(`${origin}${base(card.id)}/${statement.id}`);
      const [response] = await once(request, 'response');
      await once(response, 'data');
      request.destroy();

      await once(stream, 'close', { signal: AbortSignal.timeout(5000) });
    });
  });

  it('keeps the connection when only closing the file fails', async () => {
    const statement = await createStoredStatement();
    let stream;
    jest.spyOn(fs, 'createReadStream').mockImplementation(() => {
      stream = new Readable({
        read() {},
        destroy: (_error, done) => done(systemError('EIO', 'i/o error, close'))
      });
      stream.push(PDF);
      stream.push(null);
      return stream;
    });

    await withServer(async (origin, server) => {
      const connected = once(server, 'connection');
      const request = http.get(`${origin}${base(card.id)}/${statement.id}`, { agent: new http.Agent({ keepAlive: true }) });
      const [response] = await once(request, 'response');
      response.resume();
      await once(response, 'end');
      const [socket] = await connected;

      expect(stream.errored).toMatchObject({ code: 'EIO' });
      expect(socket.destroyed).toBe(false);
    });
  });
});

describe('DELETE /api/payment-methods/:id/statements/:statementId', () => {
  it('deletes the record and the file', async () => {
    const statement = await createStoredStatement();

    expectResponse(await send('delete', `${base(card.id)}/${statement.id}`), 200,
      { success: true, message: 'Statement deleted successfully' });
    expect(await statementRepository.findById(statement.id)).toBeFalsy();
    expect(fs.existsSync(path.join(getStatementsPath(), statement.file_path))).toBe(false);
  });

  it.each([
    ['a payment method ID that is not a number', () => 'abc/statements/1', 400, 'Invalid payment method ID'],
    ['a statement ID that is not a number', () => `${card.id}/statements/abc`, 400, 'Invalid statement ID'],
    ['an unknown payment method', () => '999999/statements/1', 404, 'Payment method not found'],
    ['a payment method that is not a card', () => `${cash.id}/statements/1`, 400,
      'Statements can only be deleted for credit card payment methods'],
    ['an unknown statement', () => `${card.id}/statements/999999`, 404, 'Statement not found'],
    ['statement 0', () => `${card.id}/statements/0`, 500, 'Internal server error while deleting statement']
  ])('refuses %s', async (_case, url, status, error) => {
    expectResponse(await send('delete', `/api/payment-methods/${url()}`), status, refused(error));
  });

  it('refuses a statement of another card and keeps it', async () => {
    const statement = await createStoredStatement();

    expectResponse(await send('delete', `${base(otherCard.id)}/${statement.id}`), 404,
      refused('Statement not found for this payment method'));
    expect(await statementRepository.findById(statement.id)).toBeTruthy();
  });

  it('answers 404 when the record is gone by the time it is deleted', async () => {
    const statement = await createStoredStatement();
    jest.spyOn(statementRepository, 'delete').mockResolvedValue(false);

    expectResponse(await send('delete', `${base(card.id)}/${statement.id}`), 404, refused('Statement not found'));
  });

  it('answers a fixed 500 when the record cannot be deleted', async () => {
    const statement = await createStoredStatement();
    jest.spyOn(statementRepository, 'delete').mockRejectedValue(systemError('SQLITE_BUSY', 'database is locked'));

    expectResponse(await send('delete', `${base(card.id)}/${statement.id}`), 500,
      refused('Internal server error while deleting statement'));
  });
});
