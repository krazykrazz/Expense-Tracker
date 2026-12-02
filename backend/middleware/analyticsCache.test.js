/**
 * analyticsCache middleware: caching, and sharing one computation between identical concurrent requests.
 */
const express = require('express');
const request = require('supertest');
const { analyticsCache, cacheMiddleware } = require('./analyticsCache');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** An app whose handler counts how often it runs; `behaviour` decides the response. */
function createApp(behaviour) {
  const calls = { count: 0 };
  const app = express();
  app.get('/slow', cacheMiddleware(), async (req, res) => {
    calls.count++;
    await behaviour(req, res, calls.count);
  });
  return { app, calls };
}

beforeEach(() => analyticsCache.invalidate());

describe('cacheMiddleware', () => {
  test('serves a repeat request from the cache', async () => {
    const { app, calls } = createApp(async (req, res, n) => res.json({ n }));

    await request(app).get('/slow?x=1').expect(200);
    const second = await request(app).get('/slow?x=1').expect(200);

    expect(calls.count).toBe(1);
    expect(second.body).toEqual({ n: 1 });
  });

  test('identical requests that overlap share one computation', async () => {
    const { app, calls } = createApp(async (req, res, n) => {
      await delay(100);
      res.json({ n });
    });

    const responses = await Promise.all([1, 2, 3].map(() => request(app).get('/slow?x=1')));

    expect(calls.count).toBe(1);
    expect(responses.map(r => r.status)).toEqual([200, 200, 200]);
    expect(responses.map(r => r.body)).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }]);
  });

  test('different URLs are computed separately', async () => {
    const { app, calls } = createApp(async (req, res) => {
      await delay(50);
      res.json({ x: req.query.x });
    });

    const [a, b] = await Promise.all([request(app).get('/slow?x=a'), request(app).get('/slow?x=b')]);

    expect(calls.count).toBe(2);
    expect([a.body.x, b.body.x]).toEqual(['a', 'b']);
  });

  test('when the computing request fails, a waiting request computes its own', async () => {
    const { app, calls } = createApp(async (req, res, n) => {
      await delay(50);
      if (n === 1) return res.status(500).json({ error: 'boom' });
      return res.json({ n });
    });

    const [first, second] = await Promise.all([request(app).get('/slow'), request(app).get('/slow')]);

    expect(first.status).toBe(500);
    expect(second.status).toBe(200);
    expect(calls.count).toBe(2);
  });

  test('a response computed before an invalidation is not cached', async () => {
    const { app, calls } = createApp(async (req, res, n) => {
      await delay(100);
      res.json({ n });
    });

    // supertest sends the request when .then() is called, so this one is in flight during the invalidation below
    const inFlight = request(app).get('/slow').then((response) => response);
    await delay(30);
    analyticsCache.invalidate(); // data changed while the response was being computed
    await inFlight;

    const next = await request(app).get('/slow').expect(200);
    expect(calls.count).toBe(2);
    expect(next.body).toEqual({ n: 2 });
  });
});
