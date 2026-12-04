// Request limits: the general one, the two new login ones, and password confirmation per user.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';

const ALLOWED = 'http://localhost:5173';
const generous = { windowMs: 60_000, limit: 100_000 };
const small = { windowMs: 60_000, limit: 3 };
const newPassword = () => randomBytes(12).toString('base64url');

// Unlike the other test apps, every limit here is the real one unless a test replaces it.
async function startApp(t, { rateLimits, store = createMemoryStore() } = {}) {
  const app = createApp({
    store,
    jwtSecret: randomBytes(32).toString('hex'),
    hashRounds: 4,
    corsOrigins: [ALLOWED],
    logger: { error() {} },
    rateLimits,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { body, raw, token, headers = {} } = {}) {
    const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const all = { ...headers };
    if (sent !== undefined) all['Content-Type'] = 'application/json';
    if (token) all.Authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${path}`, { method, headers: all, body: sent });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ...(text ? JSON.parse(text) : {}) };
  }

  async function register(name = 'Asha') {
    const password = newPassword();
    const email = `${name.toLowerCase()}@example.test`;
    const res = await call('POST', '/api/auth/register', { body: { name, email, password } });
    assert.equal(res.status, 201, res.text);
    return { email, password, token: res.data.token };
  }

  const login = (email, password = 'wrong-password') =>
    call('POST', '/api/auth/login', { body: { email, password } });

  return { store, call, register, login };
}

const assertLimited = (res) => {
  assert.equal(res.status, 429, res.text);
  assert.equal(res.error.code, 'TOO_MANY_REQUESTS');
  assert.ok(Number(res.headers.get('retry-after')) >= 1);
};

const policies = (res) =>
  [...(res.headers.get('ratelimit') ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1]);

describe('general request limit', () => {
  test('allows 300 requests a minute and refuses the next one', async (t) => {
    const { call } = await startApp(t);

    for (let i = 0; i < 300; i += 1) assert.equal((await call('GET', '/api/bills')).status, 401);
    const res = await call('GET', '/api/bills');

    assertLimited(res);
    assert.deepEqual(policies(res), ['api']);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  test('counts every route under /api, including unknown ones and imports', async (t) => {
    const { call } = await startApp(t, { rateLimits: { api: small } });

    await call('GET', '/api/nothing');
    await call('POST', '/api/data/import', { body: {} });
    await call('GET', '/api/health/nothing');

    assertLimited(await call('GET', '/api/tasks'));
    assertLimited(await call('GET', '/API/Tasks'));
  });

  test('leaves health out', async (t) => {
    const { call } = await startApp(t, { rateLimits: { api: small } });

    for (const path of ['/api/health', '/api/health/', '/API/HEALTH']) {
      for (let i = 0; i < 3; i += 1) {
        const res = await call('GET', path);
        assert.equal(res.status, 200, path);
        assert.equal(res.headers.get('ratelimit'), null);
      }
    }
    for (let i = 0; i < 3; i += 1) assert.equal((await call('GET', '/api/bills')).status, 401);
    assertLimited(await call('GET', '/api/bills'));
    assert.equal((await call('GET', '/api/health')).status, 200);
  });

  test('does not count preflight requests, and refusals can be read by the frontend', async (t) => {
    const { call } = await startApp(t, { rateLimits: { api: small } });
    const headers = { Origin: ALLOWED, 'Access-Control-Request-Method': 'GET' };

    for (let i = 0; i < 6; i += 1) {
      assert.equal((await call('OPTIONS', '/api/bills', { headers })).status, 204);
    }
    for (let i = 0; i < 3; i += 1) await call('GET', '/api/bills');
    const res = await call('GET', '/api/bills', { headers: { Origin: ALLOWED } });

    assertLimited(res);
    assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED);
    assert.match(res.headers.get('access-control-expose-headers'), /Retry-After/);
    assert.equal((await call('OPTIONS', '/api/bills', { headers })).status, 204);
  });

  test('refuses before the body is read', async (t) => {
    const { call } = await startApp(t, { rateLimits: { api: small } });
    for (let i = 0; i < 3; i += 1) await call('GET', '/api/bills');

    assertLimited(await call('POST', '/api/auth/login', { raw: '{' }));
  });
});

describe('login attempts per IP', () => {
  test('are limited to 30, successful ones included', async (t) => {
    const { register, login } = await startApp(t);
    const asha = await register();

    for (let i = 0; i < 30; i += 1) {
      assert.equal((await login(asha.email, asha.password)).status, 200);
    }

    assertLimited(await login(asha.email, asha.password));
  });

  test('include invalid ones', async (t) => {
    const { call, login } = await startApp(t, { rateLimits: { loginAttempts: small } });

    for (let i = 0; i < 3; i += 1) {
      assert.equal((await call('POST', '/api/auth/login', { body: {} })).status, 400);
    }

    assertLimited(await login('a@example.test'));
  });
});

describe('failed logins per email', () => {
  // The per-IP limits are raised, so that only the email limit can refuse.
  const emailOnly = { loginAttempts: generous, login: generous };

  test('are limited to 20, even with the right password afterwards', async (t) => {
    const { register, login } = await startApp(t, { rateLimits: emailOnly });
    const asha = await register();

    for (let i = 0; i < 20; i += 1) assert.equal((await login(asha.email)).status, 401);

    assertLimited(await login(asha.email, asha.password));
  });

  test('treat capitals and spaces as the same email, and leave other emails alone', async (t) => {
    const { register, login } = await startApp(t, {
      rateLimits: { ...emailOnly, loginEmail: small },
    });
    const asha = await register('Asha');
    const ben = await register('Ben');

    await login('asha@example.test');
    await login('ASHA@Example.test');
    await login('  asha@EXAMPLE.TEST  ');

    assertLimited(await login(asha.email, asha.password));
    assert.equal((await login(ben.email, ben.password)).status, 200);
  });

  test('do not count successful logins or invalid requests', async (t) => {
    const { call, register, login } = await startApp(t, {
      rateLimits: { ...emailOnly, loginEmail: small },
    });
    const asha = await register();

    for (let i = 0; i < 6; i += 1) {
      assert.equal((await login(asha.email, asha.password)).status, 200);
      const invalid = await call('POST', '/api/auth/login', { body: { email: asha.email } });
      assert.equal(invalid.status, 400);
    }
  });

  test('answer the same way for an email with no account', async (t) => {
    const { register, login } = await startApp(t, {
      rateLimits: { ...emailOnly, loginEmail: small },
    });
    const asha = await register();
    const attempts = async (email) => {
      const results = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await login(email);
        results.push([res.status, res.text, policies(res)]);
      }
      return results;
    };

    assert.deepEqual(await attempts('nobody@example.test'), await attempts(asha.email));
  });

  test('stop a burst of simultaneous guesses', async (t) => {
    const { login } = await startApp(t, { rateLimits: { ...emailOnly, loginEmail: small } });

    const results = await Promise.all(Array.from({ length: 8 }, () => login('a@example.test')));

    assert.equal(results.filter((r) => r.status === 401).length, 3);
    assert.equal(results.filter((r) => r.status === 429).length, 5);
  });

  test('refuse before the password is checked', async (t) => {
    const store = createMemoryStore();
    const { login } = await startApp(t, {
      store,
      rateLimits: { ...emailOnly, loginEmail: small },
    });
    for (let i = 0; i < 3; i += 1) await login('a@example.test');
    // The password is only checked after the account has been looked up.
    const lookup = t.mock.method(store.repos.users, 'findByEmail');

    assertLimited(await login('a@example.test'));
    assert.equal(lookup.mock.callCount(), 0);
  });

  test('send only Retry-After, never their own count', async (t) => {
    const { call, login } = await startApp(t, { rateLimits: { loginEmail: small } });

    const allowed = await login('a@example.test');
    await login('a@example.test');
    await login('a@example.test');
    const refused = await login('a@example.test');

    assertLimited(refused);
    assert.ok(Number(refused.headers.get('retry-after')) <= 60);
    // Only the two per-IP limits describe themselves.
    for (const res of [allowed, refused]) {
      assert.deepEqual(policies(res), ['api', 'login-attempts', 'login-failures']);
      assert.ok(!res.headers.get('ratelimit-policy').includes('login-email'));
    }
    assert.equal(allowed.headers.get('retry-after'), null);
    assert.equal((await call('GET', '/api/health')).status, 200);
  });
});

describe('password confirmation per user', () => {
  test('keeps users on one address apart, across all three routes', async (t) => {
    const { call, register } = await startApp(t);
    const asha = await register('Asha');
    const ben = await register('Ben');
    const wrong = { password: 'wrong-password' };
    const reset = (user, body) => call('POST', '/api/data/reset', { token: user.token, body });
    const remove = (user, body) => call('DELETE', '/api/auth/me', { token: user.token, body });
    const change = (user, currentPassword) =>
      call('PUT', '/api/auth/password', {
        token: user.token,
        body: { currentPassword, newPassword: newPassword() },
      });

    assert.equal((await reset(asha, wrong)).status, 400);
    assert.equal((await remove(asha, wrong)).status, 400);
    assert.equal((await change(asha, 'wrong-password')).status, 400);
    assert.equal((await reset(asha, wrong)).status, 400);
    assert.equal((await remove(asha, wrong)).status, 400);

    assertLimited(await reset(asha, { password: asha.password }));
    assertLimited(await remove(asha, { password: asha.password }));
    assertLimited(await change(asha, asha.password));
    assert.equal((await reset(ben, { password: ben.password })).status, 200);
    assert.equal((await change(ben, ben.password)).status, 200);
  });

  test('stays with the user after signing in again', async (t) => {
    const { call, register, login } = await startApp(t, { rateLimits: { confirmPassword: small } });
    const asha = await register();
    const remove = (token, password) =>
      call('DELETE', '/api/auth/me', { token, body: { password } });

    for (let i = 0; i < 3; i += 1) await remove(asha.token, 'wrong-password');
    assert.equal((await call('POST', '/api/auth/logout', { token: asha.token })).status, 200);
    const again = await login(asha.email, asha.password);

    assertLimited(await remove(again.data.token, asha.password));
  });
});
