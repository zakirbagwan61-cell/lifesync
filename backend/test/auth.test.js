// Account routes over HTTP, using the temporary in-memory store. All accounts here are throwaway.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { COLLECTIONS } from '../src/data/collections.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';
import { DEFAULT_RATE_LIMITS } from '../src/middleware/rateLimits.js';
import { TOKEN_LIFETIME_SECONDS, createTokenService } from '../src/utils/tokens.js';

const jwtSecret = randomBytes(32).toString('hex');
const newPassword = () => randomBytes(12).toString('base64url');
const generous = { windowMs: 60_000, limit: 1000 };

async function setup(t, options = {}) {
  const store = options.store ?? createMemoryStore();
  const logs = [];
  const app = createApp({
    store,
    jwtSecret,
    hashRounds: 4,
    logger: { error: (line) => logs.push(line) },
    ...options,
    rateLimits: {
      api: generous,
      loginAttempts: generous,
      login: generous,
      loginEmail: generous,
      register: generous,
      confirmPassword: generous,
      ...options.rateLimits,
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/auth`;

  async function call(method, path, { body, token, authorization } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (authorization !== undefined) headers.Authorization = authorization;
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ...JSON.parse(text) };
  }

  // Registers a user and returns what a test needs to act as them.
  async function register(name = 'Asha', email = `${name.toLowerCase()}@example.test`) {
    const password = newPassword();
    const res = await call('POST', '/register', { body: { name, email, password } });
    assert.equal(res.status, 201, res.text);
    return { email, password, ...res.data };
  }

  const login = (email, password) => call('POST', '/login', { body: { email, password } });

  return { store, logs, call, register, login };
}

const assertUnauthorized = (res) => {
  assert.equal(res.status, 401);
  assert.deepEqual(res.error, { code: 'UNAUTHORIZED', message: 'Please sign in again' });
  assert.equal(res.headers.get('www-authenticate'), 'Bearer');
};

const PUBLIC_FIELDS = ['createdAt', 'email', 'id', 'name', 'timeZone'];

describe('POST /api/auth/register', () => {
  test('creates an account, signs in and returns only safe fields', async (t) => {
    const { call, store } = await setup(t);
    const password = newPassword();

    const res = await call('POST', '/register', {
      body: { name: '  Asha ', email: '  Asha@Example.TEST ', password },
    });

    assert.equal(res.status, 201);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(res.data).sort(), ['expiresAt', 'token', 'user']);
    assert.deepEqual(Object.keys(res.data.user).sort(), PUBLIC_FIELDS);
    assert.equal(res.data.user.name, 'Asha');
    assert.equal(res.data.user.email, 'asha@example.test');
    assert.equal(res.data.user.timeZone, 'Asia/Kolkata');
    assert.ok(!res.text.includes(password));

    const stored = await store.repos.users.findByEmail('asha@example.test');
    assert.match(stored.passwordHash, /^\$2/);
    assert.ok(!JSON.stringify(stored).includes(password));
    assert.ok(!res.text.includes(stored.passwordHash));
  });

  test('does not add any sample data', async (t) => {
    const { register, store } = await setup(t);
    const { user } = await register();

    for (const name of COLLECTIONS) assert.equal(await store.repos[name].count(user.id), 0);
  });

  test('refuses an email that is already used, whatever its capitals', async (t) => {
    const { call, register } = await setup(t);
    await register('Asha', 'asha@example.test');

    const res = await call('POST', '/register', {
      body: { name: 'Other', email: 'ASHA@example.test', password: newPassword() },
    });

    assert.equal(res.status, 409);
    assert.equal(res.error.code, 'EMAIL_TAKEN');
    assert.equal(res.error.fields.email, 'This email is already registered');
  });

  test('creates only one account for simultaneous requests', async (t) => {
    const { call } = await setup(t);
    const body = { name: 'Asha', email: 'twice@example.test', password: newPassword() };

    const results = await Promise.all([
      call('POST', '/register', { body }),
      call('POST', '/register', { body }),
    ]);

    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  });

  test('checks every field', async (t) => {
    const { call } = await setup(t);

    const res = await call('POST', '/register', {
      body: { name: ' ', email: 'not-an-email', password: 'short' },
    });
    const missing = await call('POST', '/register', { body: {} });

    assert.equal(res.status, 400);
    assert.deepEqual(res.error.fields, {
      name: 'Name is required',
      email: 'Email must be a valid email address',
      password: 'Password must be at least 8 characters',
    });
    assert.deepEqual(missing.error.fields, {
      name: 'Name is required',
      email: 'Email is required',
      password: 'Password is required',
    });
  });

  test('measures the password in characters and bytes', async (t) => {
    const { call } = await setup(t);
    const attempt = (password, n) =>
      call('POST', '/register', {
        body: { name: 'A', email: `p${n}@example.test`, password },
      });

    assert.equal((await attempt('12345678', 1)).status, 201);
    assert.equal((await attempt('é'.repeat(36), 2)).status, 201);
    assert.match((await attempt('é'.repeat(37), 3)).error.fields.password, /72 bytes/);
    // Four emoji are eight UTF-16 units but only four characters.
    assert.match((await attempt('🔑'.repeat(4), 4)).error.fields.password, /at least 8/);
  });

  test('refuses fields that only the server may set', async (t) => {
    const { call, store } = await setup(t);

    const res = await call('POST', '/register', {
      body: {
        name: 'A',
        email: 'a@example.test',
        password: newPassword(),
        id: 'chosen',
        tokenVersion: 9,
        passwordHash: 'x',
        timeZone: 'UTC',
      },
    });

    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.error.fields).sort(), [
      'id',
      'passwordHash',
      'timeZone',
      'tokenVersion',
    ]);
    assert.equal(await store.repos.users.findByEmail('a@example.test'), null);
  });
});

describe('POST /api/auth/login', () => {
  test('returns a working token', async (t) => {
    const { call, register, login } = await setup(t);
    const asha = await register();

    const res = await login(' ASHA@example.test ', asha.password);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal((await call('GET', '/me', { token: res.data.token })).data.user.id, asha.user.id);
  });

  test('answers a wrong password and an unknown email identically', async (t) => {
    const { register, login } = await setup(t);
    const asha = await register();

    const wrong = await login(asha.email, 'not-the-password');
    const unknown = await login('nobody@example.test', 'not-the-password');

    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.text, unknown.text);
    assert.equal(wrong.error.code, 'INVALID_CREDENTIALS');
  });

  test('rejects missing and unknown fields', async (t) => {
    const { call } = await setup(t);

    const res = await call('POST', '/login', { body: { email: 'a@example.test', admin: true } });

    assert.equal(res.status, 400);
    assert.deepEqual(res.error.fields, { password: 'Password is required', admin: 'Unknown field' });
  });
});

describe('protected routes', () => {
  const PROTECTED = [
    ['GET', '/me'],
    ['PATCH', '/me'],
    ['DELETE', '/me'],
    ['PUT', '/password'],
    ['POST', '/logout'],
  ];

  test('reject requests without a token', async (t) => {
    const { call } = await setup(t);
    for (const [method, path] of PROTECTED) assertUnauthorized(await call(method, path));
  });

  test('reject malformed authorization headers', async (t) => {
    const { call, register } = await setup(t);
    const { token } = await register();

    for (const authorization of [
      '',
      token,
      `Basic ${token}`,
      'Bearer',
      'Bearer not-a-token',
      `Bearer ${token} extra`,
      `Bearer ${token}x`,
    ]) {
      assertUnauthorized(await call('GET', '/me', { authorization }));
    }
  });

  test('reject expired tokens', async (t) => {
    const time = { now: Date.parse('2026-12-01T10:00:00Z') };
    const { call, register } = await setup(t, { clock: () => new Date(time.now) });
    const { token } = await register();

    assert.equal((await call('GET', '/me', { token })).status, 200);
    time.now += TOKEN_LIFETIME_SECONDS * 1000;
    for (const [method, path] of PROTECTED) {
      assertUnauthorized(await call(method, path, { token }));
    }
  });

  test('reject a genuine token for a user who does not exist', async (t) => {
    const { call } = await setup(t);
    const { token } = createTokenService({ secret: jwtSecret }).issue({
      id: 'ghost',
      tokenVersion: 0,
    });

    assertUnauthorized(await call('GET', '/me', { token }));
  });

  test('reject a token signed with another secret', async (t) => {
    const { call, register } = await setup(t);
    const { user } = await register();
    const forger = createTokenService({ secret: randomBytes(32).toString('hex') });

    const { token } = forger.issue({ id: user.id, tokenVersion: 0 });

    assertUnauthorized(await call('GET', '/me', { token }));
  });
});

describe('POST /api/auth/logout', () => {
  test('cancels every earlier token, and a new sign-in works', async (t) => {
    const { call, register, login } = await setup(t);
    const asha = await register();
    const secondDevice = (await login(asha.email, asha.password)).data.token;

    const res = await call('POST', '/logout', { token: asha.token });

    assert.equal(res.status, 200);
    assertUnauthorized(await call('GET', '/me', { token: asha.token }));
    assertUnauthorized(await call('GET', '/me', { token: secondDevice }));
    assertUnauthorized(await call('POST', '/logout', { token: asha.token }));
    const fresh = (await login(asha.email, asha.password)).data.token;
    assert.equal((await call('GET', '/me', { token: fresh })).status, 200);
  });

  test('does not sign out anyone else', async (t) => {
    const { call, register } = await setup(t);
    const asha = await register('Asha');
    const ben = await register('Ben');

    await call('POST', '/logout', { token: asha.token });

    assert.equal((await call('GET', '/me', { token: ben.token })).status, 200);
  });
});

describe('profile', () => {
  test('updates the name and time zone', async (t) => {
    const { call, register } = await setup(t);
    const { token, user } = await register();

    const named = await call('PATCH', '/me', { token, body: { name: ' Asha K ' } });
    const zoned = await call('PATCH', '/me', { token, body: { timeZone: 'Europe/Stockholm' } });

    assert.equal(named.data.user.name, 'Asha K');
    assert.equal(zoned.data.user.name, 'Asha K');
    assert.equal(zoned.data.user.timeZone, 'Europe/Stockholm');
    assert.equal(zoned.data.user.id, user.id);
    assert.deepEqual(Object.keys(zoned.data.user).sort(), PUBLIC_FIELDS);
    assert.deepEqual((await call('GET', '/me', { token })).data.user, zoned.data.user);
  });

  test('accepts time zone names but not offsets', async (t) => {
    const { call, register } = await setup(t);
    const { token } = await register();
    const patch = (timeZone) => call('PATCH', '/me', { token, body: { timeZone } });

    for (const name of ['UTC', 'Etc/GMT+5', 'America/Port-au-Prince']) {
      assert.equal((await patch(name)).status, 200, name);
    }
    for (const offset of ['+05:30', '-08:00', '+0530', '-08', '\u221205:00']) {
      const res = await patch(offset);
      assert.equal(res.status, 400, offset);
      assert.match(res.error.fields.timeZone, /Asia\/Kolkata/);
    }
    assert.equal((await call('GET', '/me', { token })).data.user.timeZone, 'America/Port-au-Prince');
  });

  test('rejects bad values, empty updates and fields that cannot change', async (t) => {
    const { call, register } = await setup(t);
    const { token, user } = await register();
    const patch = (body) => call('PATCH', '/me', { token, body });

    assert.match((await patch({ timeZone: 'Mars/Base' })).error.fields.timeZone, /Asia\/Kolkata/);
    assert.equal((await patch({ name: '' })).error.fields.name, 'Name is required');
    assert.equal((await patch({ name: 'x'.repeat(61) })).status, 400);
    assert.equal((await patch({})).error.fields.body, 'Send a name or a time zone');
    for (const body of [{ email: 'new@example.test' }, { tokenVersion: 5 }, { password: 'x' }]) {
      assert.equal((await patch(body)).status, 400);
    }
    assert.deepEqual((await call('GET', '/me', { token })).data.user, user);
  });
});

describe('PUT /api/auth/password', () => {
  test('changes the password and ends every session', async (t) => {
    const { call, register, login } = await setup(t);
    const asha = await register();
    const next = newPassword();

    const res = await call('PUT', '/password', {
      token: asha.token,
      body: { currentPassword: asha.password, newPassword: next },
    });

    assert.equal(res.status, 200);
    assert.ok(!res.text.includes(next));
    assertUnauthorized(await call('GET', '/me', { token: asha.token }));
    assert.equal((await login(asha.email, asha.password)).status, 401);
    assert.equal((await login(asha.email, next)).status, 200);
  });

  test('requires the correct current password and a valid new one', async (t) => {
    const { call, register, login } = await setup(t);
    const asha = await register();
    const change = (body) => call('PUT', '/password', { token: asha.token, body });

    const wrong = await change({ currentPassword: 'not-it-at-all', newPassword: newPassword() });
    const weak = await change({ currentPassword: asha.password, newPassword: 'short' });

    assert.equal(wrong.status, 400);
    assert.equal(wrong.error.code, 'INCORRECT_PASSWORD');
    assert.ok(wrong.error.fields.currentPassword);
    assert.match(weak.error.fields.newPassword, /at least 8/);
    // Nothing changed, and the session is still open.
    assert.equal((await call('GET', '/me', { token: asha.token })).status, 200);
    assert.equal((await login(asha.email, asha.password)).status, 200);
  });

  test('lets only one of two simultaneous changes succeed', async (t) => {
    const { call, register } = await setup(t);
    const asha = await register();
    const change = () =>
      call('PUT', '/password', {
        token: asha.token,
        body: { currentPassword: asha.password, newPassword: newPassword() },
      });

    const results = await Promise.all([change(), change()]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  });
});

describe('DELETE /api/auth/me', () => {
  const seed = async (store, userId) => {
    for (const name of COLLECTIONS) await store.repos[name].create(userId, { title: name });
  };
  const countAll = async (store, userId) => {
    let total = 0;
    for (const name of COLLECTIONS) total += await store.repos[name].count(userId);
    return total;
  };

  test('removes the account and only that user’s data', async (t) => {
    const { call, register, login, store } = await setup(t);
    const asha = await register('Asha');
    const ben = await register('Ben');
    await seed(store, asha.user.id);
    await seed(store, ben.user.id);

    const res = await call('DELETE', '/me', {
      token: asha.token,
      body: { password: asha.password },
    });

    assert.equal(res.status, 200);
    assert.equal(await countAll(store, asha.user.id), 0);
    assert.equal(await store.repos.users.findById(asha.user.id), null);
    assertUnauthorized(await call('GET', '/me', { token: asha.token }));
    assert.equal((await login(asha.email, asha.password)).status, 401);

    assert.equal(await countAll(store, ben.user.id), COLLECTIONS.length);
    assert.equal((await call('GET', '/me', { token: ben.token })).status, 200);

    // The email can be used again, and the new account sees nothing from the old one.
    const again = await register('Asha');
    assert.notEqual(again.user.id, asha.user.id);
    assert.equal(await countAll(store, again.user.id), 0);
    assertUnauthorized(await call('GET', '/me', { token: asha.token }));
  });

  test('requires the correct password', async (t) => {
    const { call, register, store } = await setup(t);
    const asha = await register();
    await seed(store, asha.user.id);

    const wrong = await call('DELETE', '/me', {
      token: asha.token,
      body: { password: 'not-it-at-all' },
    });
    const missing = await call('DELETE', '/me', { token: asha.token });

    assert.equal(wrong.error.code, 'INCORRECT_PASSWORD');
    assert.equal(missing.status, 400);
    assert.equal(await countAll(store, asha.user.id), COLLECTIONS.length);
  });

  test('changes nothing if any part of the deletion fails', async (t) => {
    const store = createMemoryStore();
    const failing = {
      ...store,
      transaction: (work) =>
        store.transaction((repos) =>
          work({
            ...repos,
            users: {
              ...repos.users,
              delete: async () => {
                throw new Error('storage failed');
              },
            },
          }),
        ),
    };
    const { call, register } = await setup(t, { store: failing });
    const asha = await register();
    await seed(store, asha.user.id);

    const res = await call('DELETE', '/me', {
      token: asha.token,
      body: { password: asha.password },
    });

    assert.equal(res.status, 500);
    assert.equal(await countAll(store, asha.user.id), COLLECTIONS.length);
    assert.equal((await call('GET', '/me', { token: asha.token })).status, 200);
  });
});

describe('keeping users apart', () => {
  test('each token reaches only its own account', async (t) => {
    const { call, register } = await setup(t);
    const asha = await register('Asha');
    const ben = await register('Ben');

    // Naming another user in the request changes nothing: the owner comes from the token.
    const sneaky = await call('PATCH', '/me', {
      token: asha.token,
      body: { name: 'Hacked', id: ben.user.id, userId: ben.user.id },
    });
    const byAddress = await call('GET', `/me?userId=${ben.user.id}`, { token: asha.token });

    assert.equal(sneaky.status, 400);
    assert.equal(byAddress.status, 400);
    assert.equal((await call('GET', '/me', { token: asha.token })).data.user.id, asha.user.id);
    await call('PATCH', '/me', { token: asha.token, body: { name: 'Asha Two' } });
    assert.equal((await call('GET', '/me', { token: ben.token })).data.user.name, 'Ben');
  });
});

describe('rate limits', () => {
  const small = { windowMs: 60_000, limit: 3 };
  const assertLimited = (res) => {
    assert.equal(res.status, 429);
    assert.equal(res.error.code, 'TOO_MANY_REQUESTS');
    assert.ok(res.headers.get('ratelimit'));
  };

  test('have the agreed defaults', () => {
    const minutes = 60_000;
    assert.deepEqual(DEFAULT_RATE_LIMITS, {
      api: { windowMs: minutes, limit: 300 },
      loginAttempts: { windowMs: 15 * minutes, limit: 30 },
      login: { windowMs: 15 * minutes, limit: 10 },
      loginEmail: { windowMs: 15 * minutes, limit: 20 },
      register: { windowMs: 60 * minutes, limit: 10 },
      confirmPassword: { windowMs: 15 * minutes, limit: 5 },
      dataImport: { windowMs: 15 * minutes, limit: 10 },
    });
  });

  test('block repeated failed logins, even with the right password afterwards', async (t) => {
    const { register, login } = await setup(t, {
      rateLimits: { login: small, register: generous },
    });
    const asha = await register();

    for (let i = 0; i < 3; i += 1) {
      assert.equal((await login(asha.email, 'wrong-password')).status, 401);
    }

    assertLimited(await login(asha.email, asha.password));
  });

  test('do not count successful logins', async (t) => {
    const { register, login } = await setup(t, {
      rateLimits: { login: small, register: generous },
    });
    const asha = await register();

    for (let i = 0; i < 6; i += 1) {
      assert.equal((await login(asha.email, asha.password)).status, 200);
    }
  });

  test('stop a burst of simultaneous guesses', async (t) => {
    const { login } = await setup(t, { rateLimits: { login: small } });

    const results = await Promise.all(
      Array.from({ length: 8 }, () => login('a@example.test', 'wrong-password')),
    );

    assert.equal(results.filter((r) => r.status === 401).length, 3);
    assert.equal(results.filter((r) => r.status === 429).length, 5);
  });

  test('limit registrations', async (t) => {
    const { call, register } = await setup(t, { rateLimits: { register: small } });
    for (const name of ['One', 'Two', 'Three']) await register(name);

    assertLimited(
      await call('POST', '/register', {
        body: { name: 'Four', email: 'four@example.test', password: newPassword() },
      }),
    );
  });

  test('share one limit between password changes and account deletion', async (t) => {
    const { call, register } = await setup(t, {
      rateLimits: { register: generous, confirmPassword: small },
    });
    const asha = await register();
    const guessDelete = () =>
      call('DELETE', '/me', { token: asha.token, body: { password: 'wrong-password' } });
    const change = (currentPassword) =>
      call('PUT', '/password', {
        token: asha.token,
        body: { currentPassword, newPassword: newPassword() },
      });

    assert.equal((await guessDelete()).status, 400);
    assert.equal((await change('wrong-password')).status, 400);
    assert.equal((await guessDelete()).status, 400);

    assertLimited(await change(asha.password));
    assertLimited(await guessDelete());
    // Other signed-in actions still work.
    assert.equal((await call('GET', '/me', { token: asha.token })).status, 200);
  });

  test('requests without a valid token do not use up the password limit', async (t) => {
    const { call, register } = await setup(t, {
      rateLimits: { register: generous, confirmPassword: small },
    });
    const asha = await register();
    for (let i = 0; i < 6; i += 1) assertUnauthorized(await call('DELETE', '/me'));

    const res = await call('DELETE', '/me', {
      token: asha.token,
      body: { password: asha.password },
    });

    assert.equal(res.status, 200);
  });
});

describe('secrets in logs and errors', () => {
  test('never include passwords, tokens or hashes', async (t) => {
    const written = [];
    for (const method of ['log', 'info', 'warn', 'error']) {
      t.mock.method(console, method, (...args) => written.push(args.join(' ')));
    }
    const store = createMemoryStore();
    const { call, register, login, logs } = await setup(t, { store, showStack: true });
    const asha = await register();
    const { passwordHash } = await store.repos.users.findById(asha.user.id);

    await login(asha.email, 'a-wrong-password');
    await call('GET', '/me', { authorization: `Bearer ${asha.token}x` });
    // Force an unexpected failure while a password is being handled.
    t.mock.method(store.repos.users, 'findByEmail', async () => {
      throw new Error('storage failed');
    });
    const failed = await login(asha.email, asha.password);

    assert.equal(failed.status, 500);
    assert.equal(failed.error.message, 'Something went wrong');
    assert.equal(logs.length, 1);
    const everything = [...written, ...logs, failed.text].join('\n');
    for (const secret of [asha.password, asha.token, passwordHash, jwtSecret]) {
      assert.ok(!everything.includes(secret));
    }
  });
});
