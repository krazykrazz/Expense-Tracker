/**
 * The sync stream's ticket flow through the real app (server.js), including an actual SSE connection.
 */
const http = require('http');
const request = require('supertest');
const app = require('./server');
const authService = require('./services/authService');
const sseTicketService = require('./services/sseTicketService');

const PASSWORD = 'sync-ticket-password';

let server;
let port;

/** Open the stream and resolve with the response status/headers; the connection is closed by the caller. */
function openStream(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ port, path }, (res) => {
      resolve({ status: res.statusCode, headers: res.headers, close: () => req.destroy() });
      res.on('data', () => {});
    });
    req.on('error', (err) => { if (err.code !== 'ECONNRESET') reject(err); });
  });
}

beforeAll(async () => {
  await authService.initializeDefaultUser();
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  port = server.address().port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('open mode', () => {
  test('the stream needs no ticket', async () => {
    const stream = await openStream('/api/sync/events');

    expect(stream.status).toBe(200);
    expect(stream.headers['content-type']).toMatch(/text\/event-stream/);
    stream.close();
  });
});

describe('password gate', () => {
  let accessToken;

  beforeAll(async () => {
    await authService.setPassword(null, PASSWORD);
    accessToken = (await request(app).post('/api/auth/login').send({ password: PASSWORD }).expect(200)).body.accessToken;
  });

  afterAll(async () => {
    await authService.removePassword(PASSWORD);
  });

  const getTicket = async () => (await request(app).post('/api/sync/ticket').set('Authorization', `Bearer ${accessToken}`).expect(200)).body;

  test('a ticket needs the Bearer token', async () => {
    await request(app).post('/api/sync/ticket').expect(401);
    await request(app).post('/api/sync/ticket').set('Authorization', 'Bearer not-a-token').expect(401);
  });

  test('a ticket request refuses a cross-site browser request', async () => {
    await request(app).post('/api/sync/ticket').set('Sec-Fetch-Site', 'cross-site').set('Authorization', `Bearer ${accessToken}`).expect(403);
  });

  test('the ticket response is not cacheable and says how long it lives', async () => {
    const res = await request(app).post('/api/sync/ticket').set('Authorization', `Bearer ${accessToken}`).expect(200);

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.expiresInSeconds).toBe(30);
    expect(res.body.ticket).toMatch(/^[0-9a-f]{64}$/);
  });

  test('an unexpected ticket service failure returns a generic server error', async () => {
    const issue = jest.spyOn(sseTicketService, 'issue').mockImplementation(() => {
      throw new Error('internal ticket failure');
    });

    try {
      const res = await request(app).post('/api/sync/ticket')
        .set('Authorization', `Bearer ${accessToken}`).expect(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
    } finally {
      issue.mockRestore();
    }
  });

  test('the stream refuses a connection without a ticket', async () => {
    const stream = await openStream('/api/sync/events');

    expect(stream.status).toBe(401);
    stream.close();
  });

  test('the stream no longer accepts the access token in the URL', async () => {
    const stream = await openStream(`/api/sync/events?token=${accessToken}`);

    expect(stream.status).toBe(401);
    stream.close();
  });

  test('a ticket opens the stream once', async () => {
    const { ticket } = await getTicket();

    const first = await openStream(`/api/sync/events?ticket=${ticket}`);
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toMatch(/text\/event-stream/);
    first.close();

    const second = await openStream(`/api/sync/events?ticket=${ticket}`);
    expect(second.status).toBe(401);
    second.close();
  });
});
