// The request and security log, and above all what must never be written to it.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { describe, test } from 'node:test';
import { sampleAppointment } from '../test-support/appointmentTestApp.js';
import { START, sampleBill } from '../test-support/billTestApp.js';
import { localStorageData } from '../test-support/dataTestApp.js';
import { sampleDocument } from '../test-support/documentTestApp.js';
import { declaredRoutes } from '../test-support/routeList.js';
import { sampleSubscription } from '../test-support/subscriptionTestApp.js';
import { sampleTask } from '../test-support/taskTestApp.js';
import { createApp } from '../src/app.js';
import { createMemoryStore } from '../src/data/memory/memoryStore.js';
import { ROUTE_WORDS, safePath } from '../src/utils/logPaths.js';
import { createEventLog, describeError } from '../src/utils/logger.js';
import { redact } from '../src/utils/redact.js';

const ALLOWED_FIELDS = [
  'time',
  'level',
  'event',
  'requestId',
  'method',
  'route',
  'status',
  'durationMs',
  'userId',
  'errorCode',
  'errorName',
  'limit',
  'detail',
  'stack',
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const generous = { windowMs: 60_000, limit: 100_000 };
const OPEN = {
  api: generous,
  loginAttempts: generous,
  login: generous,
  loginEmail: generous,
  register: generous,
  confirmPassword: generous,
  dataImport: generous,
};

// Starts the app with both logs captured. `lines` holds everything written to either of them.
async function start(t, { wrapStore = (store) => store, rateLimits, ...options } = {}) {
  const store = createMemoryStore();
  const time = { now: Date.parse(START) };
  const lines = [];
  const app = createApp({
    store: wrapStore(store),
    jwtSecret: randomBytes(32).toString('hex'),
    hashRounds: 4,
    clock: () => new Date(time.now),
    corsOrigins: ['http://localhost:5173'],
    logger: { error: (line) => lines.push(line) },
    eventSink: (line) => lines.push(line),
    rateLimits: { ...OPEN, ...rateLimits },
    ...options,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();

  async function call(method, path, { body, raw, token, headers = {} } = {}) {
    const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: {
        ...(sent === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: sent,
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ...(text ? JSON.parse(text) : {}) };
  }

  async function signUp(name = 'Asha', email = `${name.toLowerCase()}@example.test`) {
    const password = randomBytes(12).toString('base64url');
    const res = await call('POST', '/auth/register', { body: { name, email, password } });
    assert.equal(res.status, 201, res.text);
    const { token, user } = res.data;
    const as = (method, path, body) => call(method, path, { body, token });
    return { email, password, token, user, as };
  }

  const entries = () => lines.map((line) => JSON.parse(line));
  const forRequest = (res) =>
    entries().filter((entry) => entry.requestId === res.headers.get('x-request-id'));
  const events = (res) => forRequest(res).map((entry) => entry.event);

  return { app, store, time, lines, port, call, signUp, entries, forRequest, events };
}

describe('safe paths', () => {
  test('mask record IDs and drop the query', () => {
    assert.equal(safePath('/api/bills/abc123/pay?token=x'), '/api/bills/:id/pay');
    assert.equal(safePath('/api/reminders/snoozes/bill-1234'), '/api/reminders/snoozes/:id');
    assert.equal(safePath('/api/search?q=ABCDE1234F'), '/api/search');
  });

  test('mask anything unknown, whatever its shape', () => {
    assert.equal(safePath('/api/ABCDE1234F'), '/api/:id');
    assert.equal(safePath('/api/documents/1234%205678/x@example.test'), '/api/documents/:id/:id');
    assert.equal(safePath('http://example.test/api'), '/:id/:id/api');
    assert.equal(safePath('/API/Auth/Login/'), '/api/auth/login');
    assert.equal(safePath('/'), '/');
    assert.equal(safePath('/a'.repeat(5000)), `/${':id/'.repeat(8)}...`);
  });

  test('know every word the routes use', () => {
    const words = declaredRoutes()
      .flatMap((route) => route.split(' ')[1].split('/'))
      .filter((segment) => segment && !segment.startsWith(':'));

    assert.deepEqual([...new Set(words)].sort(), [...ROUTE_WORDS].sort());
  });
});

describe('log lines', () => {
  const write = () => {
    const lines = [];
    return { lines, log: createEventLog({ write: (line) => lines.push(line) }) };
  };

  test('hold only the listed fields, with values of the right kind', () => {
    const { lines, log } = write();

    log('info', 'test', { status: 200, password: 'x', email: 'a@example.test', userId: 7 });

    assert.deepEqual(Object.keys(JSON.parse(lines[0])), ['time', 'level', 'event', 'status']);
  });

  test('redact tokens and connection strings, and stay valid JSON', () => {
    const { lines, log } = write();

    log('info', 'test', {
      detail: 'Bearer abc.def and eyJhbGciOi.eyJzdWIiOi.sig-1 at mongodb://me:pw@host/db',
    });

    const { detail } = JSON.parse(lines[0]);
    assert.equal(detail, 'Bearer [redacted] and [redacted] at mongodb://[redacted]');
    assert.equal(redact('authorization: bearer xyz'), 'authorization: bearer [redacted]');
  });

  test('describe an error without its message', () => {
    const error = new TypeError('SECRET-ONE\n    at SECRET-TWO (file:///x.js:1:1)');

    const described = describeError(error, { stack: true });

    assert.equal(described.errorName, 'TypeError');
    assert.ok(described.stack.length > 0);
    assert.ok(described.stack.every((line) => line.startsWith('at ')));
    assert.ok(!JSON.stringify(described).includes('SECRET'));
    assert.equal(describeError(error).stack, undefined);
  });

  test('give no positions if the message was changed after the error was made', () => {
    const error = new Error('SECRET-BEFORE\n    at SECRET (file:///x.js:1:1)');
    assert.ok(error.stack.includes('SECRET-BEFORE')); // the stack is made from the first message
    error.message = 'something else';

    assert.deepEqual(describeError(error, { stack: true }).stack, []);
  });

  test('cope with anything that can be thrown, and with strange names', () => {
    for (const thrown of ['SECRET', 42, null, undefined, { name: 'SECRET a@example.test' }]) {
      const described = describeError(thrown, { stack: true });
      assert.deepEqual(described, { errorName: 'Error', stack: [] });
    }
  });
});

describe('request log', () => {
  test('writes one line per request, with the ID that the client receives', async (t) => {
    const { call, signUp, forRequest } = await start(t);
    const asha = await signUp();
    const bill = (await asha.as('POST', '/bills', sampleBill())).data.bill;

    const res = await asha.as('PATCH', `/bills/${bill.id}/pay`);
    const [line, ...others] = forRequest(res);

    assert.equal(others.length, 0);
    assert.match(res.headers.get('x-request-id'), UUID);
    assert.deepEqual(Object.keys(line), [
      'time',
      'level',
      'event',
      'requestId',
      'method',
      'route',
      'status',
      'durationMs',
      'userId',
    ]);
    assert.equal(line.event, 'request');
    assert.equal(line.level, 'info');
    assert.equal(line.method, 'PATCH');
    assert.equal(line.route, '/api/bills/:id/pay');
    assert.equal(line.status, 200);
    assert.equal(line.userId, asha.user.id);
    assert.ok(line.durationMs >= 0);
    assert.equal((await call('GET', '/nowhere')).status, 404);
  });

  test('ignores an ID sent by the client, and makes a new one each time', async (t) => {
    const { call, lines } = await start(t);
    const headers = { 'X-Request-Id': 'chosen-by-the-client' };

    const first = await call('GET', '/nowhere', { headers });
    const second = await call('GET', '/nowhere', { headers });

    assert.match(first.headers.get('x-request-id'), UUID);
    assert.notEqual(first.headers.get('x-request-id'), second.headers.get('x-request-id'));
    assert.ok(!lines.join('\n').includes('chosen-by-the-client'));
  });

  test('includes preflight requests, and lets a browser read the ID', async (t) => {
    const { call, forRequest } = await start(t);
    const origin = 'http://localhost:5173';

    const preflight = await call('OPTIONS', '/bills', {
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    });
    const real = await call('GET', '/health', { headers: { Origin: origin } });

    assert.equal(forRequest(preflight)[0].status, 204);
    assert.match(real.headers.get('access-control-expose-headers'), /X-Request-Id/);
  });

  test('leaves out successful health checks only', async (t) => {
    const control = { ready: true };
    const { call, events } = await start(t, {
      wrapStore: (store) => ({ ...store, isReady: async () => control.ready }),
    });

    const healthy = await call('GET', '/health');
    control.ready = false;
    const unhealthy = await call('GET', '/health');

    assert.deepEqual(events(healthy), []);
    assert.deepEqual(events(unhealthy), ['request']);
  });

  test('is off unless a sink is given, but every answer still has an ID', async (t) => {
    const written = [];
    for (const name of ['log', 'info', 'warn', 'error']) {
      t.mock.method(console, name, (...args) => written.push(args));
    }
    const { call, lines } = await start(t, { eventSink: undefined, logger: undefined });

    const res = await call('GET', '/bills');

    assert.match(res.headers.get('x-request-id'), UUID);
    assert.deepEqual(lines, []);
    assert.deepEqual(written, []);
  });

  test('never changes an answer when it cannot be written', async (t) => {
    const broken = () => {
      throw new Error('disk full');
    };
    const { call, signUp } = await start(t, { eventSink: broken, logger: { error: broken } });
    const asha = await signUp();

    assert.equal((await asha.as('GET', '/bills')).status, 200);
    assert.equal((await call('GET', '/bills')).status, 401);
  });
});

describe('security events', () => {
  test('record registration, sign-in, password change, sign-out and deletion', async (t) => {
    const { call, signUp, events, forRequest, entries } = await start(t);
    const asha = await signUp();
    const login = (password) =>
      call('POST', '/auth/login', { body: { email: asha.email, password } });

    const loggedIn = await login(asha.password);
    const out = await call('POST', '/auth/logout', { token: loggedIn.data.token });
    const token = (await login(asha.password)).data.token;
    const newPassword = randomBytes(12).toString('base64url');
    const changed = await call('PUT', '/auth/password', {
      token,
      body: { currentPassword: asha.password, newPassword },
    });
    const fresh = (await login(newPassword)).data.token;
    const deleted = await call('DELETE', '/auth/me', {
      token: fresh,
      body: { password: newPassword },
    });

    assert.equal(entries().filter((e) => e.event === 'registered').length, 1);
    assert.equal(entries().find((e) => e.event === 'registered').userId, asha.user.id);
    for (const [res, event] of [
      [loggedIn, 'login_succeeded'],
      [out, 'logged_out'],
      [changed, 'password_changed'],
      [deleted, 'account_deleted'],
    ]) {
      assert.deepEqual(events(res), [event, 'request']);
      assert.equal(forRequest(res)[0].userId, asha.user.id, event);
    }
  });

  test('record every failed login, without saying who was tried', async (t) => {
    const { call, signUp, forRequest } = await start(t);
    const asha = await signUp();

    const attempts = [
      { body: { email: asha.email, password: 'wrong-password' } },
      { body: { email: 'nobody@example.test', password: 'wrong-password' } },
      { body: { email: 'not-an-email' } },
      { raw: '{"email":' },
    ];
    for (const attempt of attempts) {
      const res = await call('POST', '/auth/login', attempt);
      const found = forRequest(res);
      assert.deepEqual(
        found.map((entry) => entry.event),
        ['login_failed', 'request'],
      );
      assert.equal(found[0].level, 'warn');
      assert.equal(found[0].userId, undefined);
    }
  });

  test('record a failed login even if the client hangs up first', async (t) => {
    let reached;
    let release;
    const arrived = new Promise((resolve) => (reached = resolve));
    const gate = new Promise((resolve) => (release = resolve));
    const { port, entries } = await start(t, {
      wrapStore: (store) => ({
        ...store,
        repos: {
          ...store.repos,
          users: {
            ...store.repos.users,
            findByEmail: async () => {
              reached();
              await gate;
              return null;
            },
          },
        },
      }),
    });
    const waitFor = async (event) => {
      for (let i = 0; i < 200; i += 1) {
        if (entries().some((entry) => entry.event === event)) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.fail(`no ${event} line`);
    };

    const req = httpRequest({
      port,
      host: '127.0.0.1',
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'Content-Type': 'application/json' },
    });
    req.on('error', () => {});
    req.end(JSON.stringify({ email: 'nobody@example.test', password: 'wrong-password' }));
    await arrived;
    req.destroy();
    await waitFor('request_aborted');
    release();

    await waitFor('login_failed');
  });

  test('record every rejected token', async (t) => {
    const { call, signUp, time, forRequest } = await start(t);
    const asha = await signUp();
    const rejected = [];
    rejected.push(await call('GET', '/bills'));
    rejected.push(await call('GET', '/bills', { token: 'not-a-token' }));
    rejected.push(await call('POST', '/data/reset', { token: `${asha.token}x`, body: {} }));
    await asha.as('POST', '/auth/logout');
    rejected.push(await asha.as('GET', '/auth/me'));
    time.now += 25 * 60 * 60 * 1000;
    rejected.push(await asha.as('GET', '/search?q=rent'));

    for (const res of rejected) {
      const found = forRequest(res);
      assert.equal(res.status, 401);
      assert.deepEqual(
        found.map((entry) => entry.event),
        ['token_rejected', 'request'],
      );
      assert.equal(found[0].userId, undefined);
    }
  });

  for (const [name, path] of [
    ['api', 'api'],
    ['loginAttempts', 'login-attempts'],
    ['login', 'login-failures'],
    ['loginEmail', 'login-email'],
  ]) {
    test(`name the rate limit that refused a request (${path})`, async (t) => {
      const { call, forRequest } = await start(t, {
        rateLimits: { [name]: { windowMs: 60_000, limit: 1 } },
      });
      const attempt = () =>
        call('POST', '/auth/login', {
          body: { email: 'nobody@example.test', password: 'wrong-password' },
        });

      await attempt();
      const res = await attempt();
      const refusal = forRequest(res).find((entry) => entry.event === 'rate_limited');

      assert.equal(res.status, 429);
      assert.equal(refusal.limit, path);
    });
  }

  test('record data actions, wrong confirmations and full lists', async (t) => {
    const { signUp, events, forRequest } = await start(t, { recordLimits: { tasks: 1 } });
    const asha = await signUp('Asha');
    const ben = await signUp('Ben');

    const sample = await asha.as('POST', '/data/sample');
    const wrong = await asha.as('POST', '/data/reset', { password: 'wrong-password' });
    const reset = await asha.as('POST', '/data/reset', { password: asha.password });
    const imported = await ben.as('POST', '/data/import', localStorageData());
    const full = await ben.as('POST', '/tasks', sampleTask());

    assert.deepEqual(events(sample), ['sample_loaded', 'request']);
    assert.deepEqual(events(wrong), ['password_confirmation_failed', 'request']);
    assert.deepEqual(events(reset), ['data_reset', 'request']);
    assert.deepEqual(events(imported), ['data_imported', 'request']);
    assert.deepEqual(events(full), ['record_limit_reached', 'request']);
    assert.equal(forRequest(wrong)[0].userId, asha.user.id);
  });
});

describe('what is never logged', () => {
  test('nothing a client sends or stores, through every module and kind of failure', async (t) => {
    const control = { fail: false };
    const marker = (name) => `MARKER${name}`;
    const { call, signUp, lines, entries } = await start(t, {
      showStack: true,
      wrapStore: (store) => ({
        ...store,
        repos: {
          ...store.repos,
          documents: {
            ...store.repos.documents,
            list: async (...args) => {
              if (control.fail) throw new Error(`${marker('Thrown')} in ${marker('Message')}`);
              return store.repos.documents.list(...args);
            },
          },
        },
      }),
    });
    const asha = await signUp(marker('Name'), 'marker.email@example.test');
    const hidden = [asha.password, asha.token, asha.email, 'marker.email', 'Bearer', 'MARKER'];

    const created = [];
    for (const [path, body] of [
      ['bills', sampleBill({ title: marker('Bill') })],
      [
        'documents',
        sampleDocument({
          holder: marker('Holder'),
          number: marker('Number'),
          notes: marker('Notes'),
        }),
      ],
      ['subscriptions', sampleSubscription({ name: marker('Plan') })],
      ['tasks', sampleTask({ title: marker('Task') })],
      ['appointments', sampleAppointment({ title: marker('Visit'), location: marker('Place') })],
    ]) {
      const res = await asha.as('POST', `/${path}`, body);
      assert.equal(res.status, 201, res.text);
      const record = Object.values(res.data)[0];
      created.push(record.id);
      await asha.as('GET', `/${path}/${record.id}`);
      await asha.as('PATCH', `/${path}/${record.id}`, { [marker('Field')]: marker('Value') });
      await asha.as('DELETE', `/${path}/${marker('Id')}`);
    }
    await asha.as('PUT', `/reminders/snoozes/bill-${created[0]}`, { days: 3 });
    await asha.as('GET', `/search?q=${marker('Number')}`);
    await asha.as('GET', `/dashboard?${marker('Key')}=${marker('Query')}`);
    await asha.as('GET', `/${marker('Path')}`);
    await asha.as('POST', '/data/reset', { password: marker('Password') });
    await asha.as('POST', '/data/import', { version: 1, [marker('Import')]: marker('Data') });
    await call('POST', '/auth/login', {
      body: { email: 'marker.email@example.test', password: marker('Guess') },
    });
    await call('POST', '/auth/login', { raw: `{"password":"${marker('Broken')}"` });
    await call('POST', '/auth/register', { body: { name: 'x'.repeat(110 * 1024) } });
    await call('GET', '/bills', {
      headers: { Authorization: `Bearer ${marker('Token')}`, 'User-Agent': marker('Agent') },
    });
    control.fail = true;
    const failed = await asha.as('GET', '/documents');

    assert.equal(failed.status, 500);
    assert.ok(entries().some((entry) => entry.event === 'unexpected_error' && entry.stack.length));
    const written = lines.join('\n');
    for (const secret of [...hidden, ...created, '127.0.0.1', '::1', '@example']) {
      assert.ok(!written.toLowerCase().includes(secret.toLowerCase()), `logged: ${secret}`);
    }
    for (const entry of entries()) {
      for (const field of Object.keys(entry)) assert.ok(ALLOWED_FIELDS.includes(field), field);
    }
  });

  test('not even by the rate limit library, which logs its own warnings', async (t) => {
    const { call, entries, lines } = await start(t);
    const written = [];
    for (const name of ['warn', 'error']) {
      t.mock.method(console, name, (...args) => written.push(args));
    }

    await call('GET', '/bills', { headers: { 'X-Forwarded-For': '203.0.113.9' } });

    const warning = entries().find((entry) => entry.event === 'rate_limit_warning');
    assert.equal(warning.errorCode, 'ERR_ERL_UNEXPECTED_X_FORWARDED_FOR');
    assert.deepEqual(written, []);
    assert.ok(!lines.join('\n').includes('203.0.113.9'));
    assert.ok(!lines.join('\n').includes('trust proxy'));
  });
});
