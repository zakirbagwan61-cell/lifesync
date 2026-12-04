// HTTP behaviour of the app, using the temporary in-memory store.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { describe, test } from 'node:test';
import express from 'express';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';
import { createErrorHandler } from '../src/middleware/errorHandler.js';

const ALLOWED = 'http://localhost:5173';
const jwtSecret = randomBytes(32).toString('hex');

function silentLogger() {
  const lines = [];
  return { lines, error: (line) => lines.push(line), warn() {}, log() {} };
}

// Starts the app on a free port for one test and closes it afterwards.
async function serve(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

function startApp(t, options = {}) {
  return serve(
    t,
    createApp({
      store: createMemoryStore(),
      jwtSecret,
      hashRounds: 4,
      corsOrigins: [ALLOWED],
      ...options,
    }),
  );
}

// A memory store whose readiness check is replaced.
const storeWhere = (isReady) => ({ ...createMemoryStore(), isReady });

const postJson = (url, body, contentType = 'application/json') =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': contentType }, body });

describe('GET /api/health', () => {
  test('returns 200 and says the storage is temporary', async (t) => {
    const base = await startApp(t);
    const res = await fetch(`${base}/api/health`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(body.success, true);
    assert.deepEqual(Object.keys(body.data).sort(), [
      'notice',
      'persistent',
      'status',
      'storage',
      'timestamp',
      'uptime',
    ]);
    assert.equal(body.data.status, 'ok');
    assert.equal(body.data.storage, 'memory');
    assert.equal(body.data.persistent, false);
    assert.match(body.data.notice, /lost when the server restarts/);
    assert.ok(Number.isInteger(body.data.uptime));
    assert.ok(!Number.isNaN(Date.parse(body.data.timestamp)));
  });

  test('returns 503 when the storage is not ready', async (t) => {
    const logger = silentLogger();
    const base = await startApp(t, { store: storeWhere(async () => false), logger });
    const res = await fetch(`${base}/api/health`);

    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), {
      success: false,
      error: { code: 'STORAGE_UNAVAILABLE', message: 'Storage is not available' },
    });
    assert.equal(logger.lines.length, 0);
  });

  test('cannot be built without a store or a token secret', () => {
    assert.throws(() => createApp(), /needs a data store/);
    assert.throws(() => createApp({ store: createMemoryStore() }), /token secret/);
  });
});

describe('error handling', () => {
  test('unknown routes return 404', async (t) => {
    const base = await startApp(t);
    const res = await fetch(`${base}/api/nope`);

    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), {
      success: false,
      error: { code: 'NOT_FOUND', message: 'Route not found' },
    });
  });

  test('malformed JSON returns 400 without echoing the body', async (t) => {
    const logger = silentLogger();
    const base = await startApp(t, { logger });
    const res = await postJson(`${base}/api/health`, '{"password":"do-not-echo"');
    const text = await res.text();

    assert.equal(res.status, 400);
    assert.equal(JSON.parse(text).error.code, 'INVALID_JSON');
    assert.ok(!text.includes('do-not-echo'));
    assert.equal(logger.lines.length, 0);
  });

  test('a body over 100 KB returns 413', async (t) => {
    const base = await startApp(t);
    const res = await postJson(`${base}/api/health`, JSON.stringify({ a: 'x'.repeat(101 * 1024) }));

    assert.equal(res.status, 413);
    assert.equal((await res.json()).error.code, 'PAYLOAD_TOO_LARGE');
  });

  test('other client errors keep their status with a safe message', async (t) => {
    const base = await startApp(t);
    const res = await postJson(`${base}/api/health`, '{}', 'application/json; charset=latin9');

    assert.equal(res.status, 415);
    assert.deepEqual((await res.json()).error, {
      code: 'BAD_REQUEST',
      message: 'The request could not be processed',
    });
  });

  for (const showStack of [false, true]) {
    test(`unexpected errors are generic and logged safely (showStack: ${showStack})`, async (t) => {
      const logger = silentLogger();
      const app = express();
      app.get('/boom', async () => {
        throw new Error('failed for mongodb+srv://someone:fake-secret@host.example/lifesync');
      });
      app.use(createErrorHandler({ logger, showStack }));
      const base = await serve(t, app);

      const res = await fetch(`${base}/boom?token=query-secret`);
      const text = await res.text();

      assert.equal(res.status, 500);
      assert.deepEqual(JSON.parse(text), {
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' },
      });
      assert.equal(logger.lines.length, 1);
      const entry = JSON.parse(logger.lines[0]);
      assert.equal(entry.event, 'unexpected_error');
      assert.equal(entry.method, 'GET');
      assert.equal(entry.route, '/:id'); // "boom" is not a route word of the API
      assert.equal(entry.errorName, 'Error');
      for (const hidden of ['failed for', 'host.example', 'fake-secret', 'query-secret']) {
        assert.ok(!logger.lines[0].includes(hidden), hidden);
      }
      assert.equal(Array.isArray(entry.stack), showStack);
    });
  }

  test('a failing storage check becomes a generic 500', async (t) => {
    const logger = silentLogger();
    const base = await startApp(t, {
      logger,
      store: storeWhere(async () => {
        throw new Error('internal detail');
      }),
    });
    const res = await fetch(`${base}/api/health`);

    assert.equal(res.status, 500);
    assert.ok(!(await res.text()).includes('internal detail'));
  });
});

describe('CORS', () => {
  const allowOrigin = (res) => res.headers.get('access-control-allow-origin');

  test('allows a listed origin, without cookies', async (t) => {
    const base = await startApp(t);
    const res = await fetch(`${base}/api/health`, { headers: { Origin: ALLOWED } });

    assert.equal(allowOrigin(res), ALLOWED);
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
  });

  test('gives no permission header to other origins', async (t) => {
    const base = await startApp(t);
    const res = await fetch(`${base}/api/health`, { headers: { Origin: 'http://example.com' } });

    assert.equal(allowOrigin(res), null);
  });

  test('answers preflight requests for a listed origin only', async (t) => {
    const base = await startApp(t);
    const preflight = (origin) =>
      fetch(`${base}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
      });

    const allowed = await preflight(ALLOWED);
    assert.equal(allowed.status, 204);
    assert.equal(allowOrigin(allowed), ALLOWED);
    assert.equal(allowOrigin(await preflight('http://example.com')), null);
  });

  test('error responses also carry the header for a listed origin', async (t) => {
    const base = await startApp(t);
    const res = await fetch(`${base}/api/nope`, { headers: { Origin: ALLOWED } });

    assert.equal(allowOrigin(res), ALLOWED);
  });
});
