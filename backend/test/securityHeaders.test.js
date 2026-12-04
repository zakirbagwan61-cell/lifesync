// The headers every answer carries.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';

const ALLOWED = 'http://localhost:5173';

async function startApp(t, options = {}) {
  const app = createApp({
    store: createMemoryStore(),
    jwtSecret: randomBytes(32).toString('hex'),
    hashRounds: 4,
    corsOrigins: [ALLOWED],
    logger: { error() {} },
    ...options,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

const badJson = {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{',
};

const ANSWERS = [
  ['a successful answer', '/api/health', undefined, 200],
  ['a missing login', '/api/bills', undefined, 401],
  ['a validation error', '/api/auth/login', { method: 'POST' }, 400],
  ['invalid JSON', '/api/auth/login', badJson, 400],
  ['an unknown route', '/api/nope', undefined, 404],
  ['an address outside the API', '/nope', undefined, 404],
  [
    'a preflight answer',
    '/api/bills',
    { method: 'OPTIONS', headers: { Origin: ALLOWED, 'Access-Control-Request-Method': 'GET' } },
    204,
  ],
];

describe('security headers', () => {
  for (const [name, path, options, status] of ANSWERS) {
    test(`are sent with ${name}`, async (t) => {
      const base = await startApp(t);
      const res = await fetch(`${base}${path}`, options);
      const header = (key) => res.headers.get(key);

      assert.equal(res.status, status);
      assert.equal(header('cache-control'), 'no-store');
      assert.equal(header('x-content-type-options'), 'nosniff');
      assert.equal(header('x-frame-options'), 'DENY');
      assert.equal(header('referrer-policy'), 'no-referrer');
      assert.equal(
        header('content-security-policy'),
        "default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'",
      );
      assert.equal(header('x-powered-by'), null);
      assert.equal(header('strict-transport-security'), null);
    });
  }

  test('include HSTS in production only', async (t) => {
    const base = await startApp(t, { production: true });
    const res = await fetch(`${base}/api/health`);

    assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000');
  });

  test('let a listed browser origin read the rate limit headers', async (t) => {
    const base = await startApp(t, { rateLimits: { login: { windowMs: 60_000, limit: 1 } } });
    const attempt = () =>
      fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ALLOWED },
        body: JSON.stringify({ email: 'nobody@example.test', password: 'wrong' }),
      });

    await attempt();
    const res = await attempt();

    assert.equal(res.status, 429);
    assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED);
    assert.deepEqual(res.headers.get('access-control-expose-headers').split(','), [
      'RateLimit',
      'RateLimit-Policy',
      'Retry-After',
      'X-Request-Id',
    ]);
    for (const name of ['ratelimit', 'ratelimit-policy', 'retry-after']) {
      assert.ok(res.headers.get(name), name);
    }
  });
});
